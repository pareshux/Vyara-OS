-- Capability: Platform (PLAT-030 company AI switch) + Intelligence (INT-016 AI privacy mode)
--
-- PLAT-030. One owner switch decides whether anything from the company is
-- sent to an AI model: the assistant, the summaries (daily digest, owner /
-- customer / visit / team briefs) and the readers (invoice, business-card,
-- odometer and dispatch-diary photos, voice notes, pasted WhatsApp text).
-- It lives in the existing tenant_feature row 'enable_ai_surfaces', which
-- only owners can write (0075). Its default changes from on to OFF: a company
-- with no row has AI off. So that this release changes nothing for companies
-- that already exist, each of them gets an explicit row that keeps AI on with
-- privacy mode off — the owner can change either.
--
-- INT-016. config.privacy_mode (default true once AI is switched on): the AI
-- sees placeholders instead of names, notes and amounts, and the app puts the
-- real values back in the answer. Readers need the real content, so they are
-- refused while privacy mode is on. The masking itself is in
-- lib/assistant/privacy.ts; the database keeps, per assistant message, what
-- the model saw and the placeholder map of the conversation, so follow-up
-- questions keep the same placeholders and history is sent masked.

-- ─── Existing companies keep AI on, privacy mode off ─────────────────────────
INSERT INTO public.tenant_feature (tenant_id, code, is_enabled, config, notes)
SELECT t.id, 'enable_ai_surfaces', true, '{"privacy_mode": false}'::jsonb,
       'PLAT-030: kept on for an existing company'
FROM public.tenant t
WHERE NOT EXISTS (
  SELECT 1 FROM public.tenant_feature f WHERE f.tenant_id = t.id AND f.code = 'enable_ai_surfaces'
);

UPDATE public.tenant_feature
SET config = config || '{"privacy_mode": false}'::jsonb
WHERE code = 'enable_ai_surfaces' AND NOT (config ? 'privacy_mode');

-- ─── Assistant: what the model saw, per message ──────────────────────────────
ALTER TABLE public.assistant_message
  ADD COLUMN IF NOT EXISTS privacy      BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS model_question TEXT,
  ADD COLUMN IF NOT EXISTS model_answer TEXT,
  ADD COLUMN IF NOT EXISTS vault        JSONB;

COMMENT ON COLUMN public.assistant_message.privacy IS 'INT-016: answered in privacy mode (the model saw placeholders)';
COMMENT ON COLUMN public.assistant_message.model_question IS 'INT-016: the question as the model saw it';
COMMENT ON COLUMN public.assistant_message.model_answer IS 'INT-016: the answer as the model wrote it, before placeholders were replaced';
COMMENT ON COLUMN public.assistant_message.vault IS 'INT-016: placeholder → value map for the conversation after this turn';

-- ─── Names in a question ─────────────────────────────────────────────────────
-- Which of the company's own names (customers, projects, contacts, team,
-- vendors, leads, transporters, warehouses) appear in a piece of text, so
-- they can be replaced before the question is sent. Runs as the caller, so
-- row security decides which names are visible. Company names are matched
-- with and without a legal suffix (Pvt Ltd, Limited, LLP…) and without a
-- tail after " · ", " - " or " ("; people also by first name. Longest names first, so "Patel Builders" wins over "Patel".
CREATE OR REPLACE FUNCTION public.assistant_names_in(p_text TEXT)
RETURNS TABLE (name TEXT)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public
AS $$
  WITH src AS (
    SELECT f.name AS n, true AS org FROM firm f WHERE f.deleted_at IS NULL
    UNION ALL SELECT p.name, true FROM project p WHERE p.deleted_at IS NULL
    UNION ALL SELECT v.name, true FROM vendor v WHERE v.deleted_at IS NULL
    UNION ALL SELECT l.title, true FROM lead l WHERE l.deleted_at IS NULL
    UNION ALL SELECT t.name, true FROM transporter t WHERE t.deleted_at IS NULL
    UNION ALL SELECT w.name, true FROM warehouse w WHERE w.deleted_at IS NULL
    UNION ALL SELECT c.full_name, false FROM contact c WHERE c.deleted_at IS NULL
    UNION ALL SELECT u.full_name, false FROM user_profile u WHERE u.tenant_id = public.current_tenant_id()
  ), variants AS (
    SELECT btrim(n) AS v FROM src WHERE n IS NOT NULL
    UNION
    SELECT btrim(regexp_replace(n, '[\s,]+(pvt\.?\s*ltd\.?|private\s+limited|ltd\.?|limited|llp|&\s*co\.?|and\s+co\.?)$', '', 'i'))
    FROM src WHERE org AND n IS NOT NULL
    UNION
    -- "Green Valley Towers · VRF" is also asked about as "Green Valley Towers"
    SELECT btrim(regexp_replace(n, '\s+[·|(–—-].*$', ''))
    FROM src WHERE org AND n IS NOT NULL
    UNION
    SELECT split_part(btrim(n), ' ', 1) FROM src WHERE NOT org AND n IS NOT NULL
  )
  SELECT v FROM variants
  WHERE length(v) >= 3
    AND p_text ~* ('(^|[^[:alnum:]])' || regexp_replace(v, '([.^$|()\[\]{}*+?\\])', '\\\1', 'g') || '($|[^[:alnum:]])')
  ORDER BY length(v) DESC
  LIMIT 50
$$;

REVOKE ALL ON FUNCTION public.assistant_names_in(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assistant_names_in(TEXT) TO authenticated;
