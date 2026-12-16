-- Capability: Intelligence (assistant) — INT-009
--
-- Assistant v1: owners and managers ask questions in plain words and get
-- answers from a fixed set of read-only lookups that run as the signed-in
-- person (so RLS decides what they can see). This migration adds:
--   * assistant_message — every question and answer: the tools called with
--     their inputs and row counts, links shown, model, tokens, estimated cost,
--     latency, any error, and the person's thumbs up/down. It is the audit
--     log, the 5-minute answer cache and the source of the owner's usage page.
--     People read their own rows; the owner reads the company's. Only the
--     server writes (trusted client).
--   * tenant.settings.assistant — enabled, model ('fast' | 'strong'),
--     person_daily_limit, company_daily_limit; saved by the owner through
--     save_company_settings (audited as assistant_settings_updated).
--   assistant_message.tier / escalated_from record which model answered and,
--   when the fast model got into trouble, which one was tried first.

BEGIN;

CREATE TABLE IF NOT EXISTS public.assistant_message (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES public.tenant(id),
  user_id          UUID NOT NULL REFERENCES public.user_profile(id),
  conversation_id  UUID NOT NULL,
  turn             INT NOT NULL DEFAULT 1 CHECK (turn >= 1),
  question         TEXT NOT NULL CHECK (length(question) BETWEEN 1 AND 1000),
  question_key     TEXT NOT NULL,
  answer           TEXT,
  tools            JSONB NOT NULL DEFAULT '[]'::jsonb,
  links            JSONB NOT NULL DEFAULT '[]'::jsonb,
  model            TEXT,
  tier             TEXT CHECK (tier IN ('fast', 'strong')),
  escalated_from   TEXT,
  input_tokens     INT NOT NULL DEFAULT 0,
  output_tokens    INT NOT NULL DEFAULT 0,
  cost_paise       INT NOT NULL DEFAULT 0,
  latency_ms       INT NOT NULL DEFAULT 0,
  cached_from      UUID REFERENCES public.assistant_message(id),
  error            TEXT,
  feedback         SMALLINT CHECK (feedback IN (-1, 1)),
  feedback_note    TEXT CHECK (feedback_note IS NULL OR length(feedback_note) <= 500),
  feedback_at      TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assistant_message_tenant_idx ON public.assistant_message (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS assistant_message_user_idx ON public.assistant_message (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS assistant_message_cache_idx ON public.assistant_message (user_id, question_key, created_at DESC)
  WHERE turn = 1 AND error IS NULL AND cached_from IS NULL;

ALTER TABLE public.assistant_message ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS assistant_message_read ON public.assistant_message;
CREATE POLICY assistant_message_read ON public.assistant_message FOR SELECT
  USING (tenant_id = current_tenant_id() AND (user_id = auth.uid() OR current_profile_role() = 'admin'));
REVOKE ALL ON public.assistant_message FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.assistant_message FROM authenticated;
GRANT SELECT ON public.assistant_message TO authenticated;
SELECT stab_dealer_lockout('assistant_message');

-- Owner saves the assistant settings (on/off, daily limits). Same function as
-- 0093 with the 'assistant' section added.
CREATE OR REPLACE FUNCTION public.save_company_settings(p_section TEXT, p_value JSONB)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tenant UUID;
  v_old    JSONB;
  v_new    JSONB;
  v_key    TEXT;
  v_val    TEXT;
BEGIN
  SELECT p.tenant_id INTO v_tenant FROM user_profile p
   WHERE p.id = auth.uid() AND p.role = 'admin' AND p.is_active;
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'Only the owner can change company settings' USING ERRCODE = '42501';
  END IF;
  IF p_section NOT IN ('company', 'codes', 'alerts', 'targets', 'assistant') OR jsonb_typeof(p_value) <> 'object' THEN
    RAISE EXCEPTION 'Unknown settings section %', p_section;
  END IF;

  IF p_section = 'targets' THEN
    FOR v_key, v_val IN SELECT key, value #>> '{}' FROM jsonb_each(p_value) LOOP
      IF NOT (stab16_target_defaults() ? v_key) THEN RAISE EXCEPTION 'Unknown target %', v_key; END IF;
      IF v_val !~ '^[0-9]+(\.[0-9]+)?$' OR v_val::numeric < 0 OR v_val::numeric > 365 THEN
        RAISE EXCEPTION 'Targets must be numbers from 0 to 365' USING ERRCODE = '22023';
      END IF;
    END LOOP;
  END IF;

  IF p_section = 'assistant' THEN
    FOR v_key, v_val IN SELECT key, value #>> '{}' FROM jsonb_each(p_value) LOOP
      IF v_key = 'enabled' THEN
        IF v_val NOT IN ('true', 'false') THEN RAISE EXCEPTION 'Choose on or off' USING ERRCODE = '22023'; END IF;
      ELSIF v_key = 'model' THEN
        IF v_val NOT IN ('fast', 'strong') THEN RAISE EXCEPTION 'Choose the fast or the stronger model' USING ERRCODE = '22023'; END IF;
      ELSIF v_key IN ('person_daily_limit', 'company_daily_limit') THEN
        IF v_val !~ '^[0-9]+$' OR v_val::int > 5000 THEN
          RAISE EXCEPTION 'Daily limits must be whole numbers from 0 to 5,000' USING ERRCODE = '22023';
        END IF;
      ELSE
        RAISE EXCEPTION 'Unknown assistant setting %', v_key;
      END IF;
    END LOOP;
  END IF;

  IF p_section = 'codes' THEN
    FOR v_key, v_val IN SELECT key, value #>> '{}' FROM jsonb_each(p_value) LOOP
      IF NOT EXISTS (SELECT 1 FROM doc_number_kind(v_key)) THEN
        RAISE EXCEPTION 'Unknown document kind %', v_key;
      END IF;
      IF NOT doc_template_ok(v_val) THEN
        RAISE EXCEPTION 'The % pattern "%" can''t be used', v_key, v_val;
      END IF;
    END LOOP;
  END IF;

  SELECT COALESCE(settings -> p_section, '{}'::jsonb) INTO v_old FROM tenant WHERE id = v_tenant FOR UPDATE;
  v_new := v_old || p_value;

  UPDATE tenant
     SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), ARRAY[p_section], v_new)
   WHERE id = v_tenant;

  INSERT INTO audit_log (tenant_id, entity_type, entity_id, action, actor_id, actor_role, old_value, new_value)
  VALUES (v_tenant, 'tenant', v_tenant,
          CASE p_section WHEN 'company' THEN 'company_details_updated' WHEN 'alerts' THEN 'alert_settings_updated' WHEN 'targets' THEN 'targets_updated' WHEN 'assistant' THEN 'assistant_settings_updated' ELSE 'numbering_updated' END,
          auth.uid(), 'admin', v_old, v_new);

  RETURN v_new;
END;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
