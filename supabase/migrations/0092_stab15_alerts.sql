-- Capability: Platform (notifications) — STAB-15 / PLAT-012
--
-- Alerts that reach people. Decisions ticked in the STAB-15/16 edge-case doc
-- (15 Dec 2026): WhatsApp plus in-app, each company's own WhatsApp sender,
-- off until the owner switches it on; working hours and holidays; consent per
-- person; mute for non-urgent events; morning summary.
--
--   * notification.event — which kind of alert this is (registry in
--     lib/alerts/events.ts). Existing inserts are classified on the way in.
--   * alert_delivery — the WhatsApp outbox: one row per alert per channel,
--     with its status (queued, held, sent, failed, skipped, summarised) and
--     the reason. Queued for every alert while the company's WhatsApp is on;
--     the sender (server code) decides what actually goes, and when.
--   * tenant_secret — the company's AiSensy key, readable only by server code.
--   * company_holiday — days treated like Sundays (alerts, payment reminders).
--   * user_profile.whatsapp_alerts / alert_mute — consent and mutes.
--   * stab15_alert(...) and triggers raise the events nothing sent before:
--     approvals waiting / decided, complaints assigned / urgent / reopened,
--     quote won, payment received, stage unblocked, helper added.

BEGIN;

-- ─── 1. Notification kind ──────────────────────────────────────────
ALTER TABLE public.notification ADD COLUMN IF NOT EXISTS event TEXT;
ALTER TABLE public.notification ADD COLUMN IF NOT EXISTS urgent BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS notification_user_recent_idx ON public.notification (user_id, created_at DESC);

-- Existing notices carry a type (and, for stage work, a title prefix).
CREATE OR REPLACE FUNCTION public.stab15_event_of(p_type TEXT, p_title TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN p_type = 'stage_work' THEN CASE
      WHEN p_title LIKE 'Stage for you:%' THEN 'stage_assigned'
      WHEN p_title LIKE 'Stage to take:%' THEN 'stage_to_take'
      WHEN p_title LIKE 'Blocked:%' THEN 'stage_blocked'
      WHEN p_title LIKE 'Stage moved to %' THEN 'stage_moved'
      WHEN p_title LIKE 'Overdue:%' OR p_title LIKE 'Still overdue:%' THEN 'stage_overdue'
      WHEN p_title LIKE 'Nobody in %' THEN 'stage_nobody'
      ELSE 'stage_other' END
    WHEN p_type = 'paving_stage_alert' THEN 'project_followup'
    ELSE p_type
  END
$$;

UPDATE public.notification SET event = public.stab15_event_of(type, title) WHERE event IS NULL;

-- ─── 2. Person settings ────────────────────────────────────────────
ALTER TABLE public.user_profile ADD COLUMN IF NOT EXISTS whatsapp_alerts BOOLEAN;          -- NULL = not asked yet
ALTER TABLE public.user_profile ADD COLUMN IF NOT EXISTS whatsapp_alerts_at TIMESTAMPTZ;
ALTER TABLE public.user_profile ADD COLUMN IF NOT EXISTS alert_mute TEXT[] NOT NULL DEFAULT '{}';

-- ─── 3. Holidays ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.company_holiday (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES public.tenant(id),
  holiday_date  DATE NOT NULL,
  name          TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by    UUID,
  UNIQUE (tenant_id, holiday_date)
);
ALTER TABLE public.company_holiday ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_holiday_read ON public.company_holiday;
CREATE POLICY company_holiday_read ON public.company_holiday FOR SELECT USING (tenant_id = current_tenant_id());
DROP POLICY IF EXISTS company_holiday_owner_write ON public.company_holiday;
CREATE POLICY company_holiday_owner_write ON public.company_holiday FOR ALL
  USING (tenant_id = current_tenant_id() AND is_tenant_admin())
  WITH CHECK (tenant_id = current_tenant_id() AND is_tenant_admin());
REVOKE ALL ON public.company_holiday FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.company_holiday TO authenticated;
SELECT stab_dealer_lockout('company_holiday');

-- ─── 4. Company secrets (server only) ──────────────────────────────
CREATE TABLE IF NOT EXISTS public.tenant_secret (
  tenant_id   UUID NOT NULL REFERENCES public.tenant(id),
  kind        TEXT NOT NULL CHECK (kind IN ('aisensy_api_key')),
  value       TEXT NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  UUID,
  PRIMARY KEY (tenant_id, kind)
);
ALTER TABLE public.tenant_secret ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tenant_secret FROM PUBLIC, anon, authenticated;
SELECT stab_dealer_lockout('tenant_secret');

-- ─── 5. WhatsApp outbox ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.alert_delivery (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES public.tenant(id),
  notification_id  UUID REFERENCES public.notification(id) ON DELETE CASCADE,
  user_id          UUID NOT NULL,
  event            TEXT NOT NULL,
  channel          TEXT NOT NULL DEFAULT 'whatsapp' CHECK (channel IN ('whatsapp')),
  status           TEXT NOT NULL DEFAULT 'queued'
                     CHECK (status IN ('queued', 'held', 'sending', 'sent', 'failed', 'skipped', 'summarised')),
  reason           TEXT,
  urgent           BOOLEAN NOT NULL DEFAULT false,
  send_after       TIMESTAMPTZ NOT NULL DEFAULT now(),
  attempts         INT NOT NULL DEFAULT 0,
  sent_at          TIMESTAMPTZ,
  provider_id      TEXT,
  bundle_id        UUID,
  summary_date     DATE,             -- morning summaries: one per person per day
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.alert_delivery DROP CONSTRAINT IF EXISTS alert_delivery_status_check;
ALTER TABLE public.alert_delivery ADD CONSTRAINT alert_delivery_status_check
  CHECK (status IN ('queued', 'held', 'sending', 'sent', 'failed', 'skipped', 'summarised'));
CREATE INDEX IF NOT EXISTS alert_delivery_due_idx ON public.alert_delivery (status, send_after) WHERE status IN ('queued', 'held');
CREATE INDEX IF NOT EXISTS alert_delivery_user_idx ON public.alert_delivery (tenant_id, user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS alert_delivery_notification_idx ON public.alert_delivery (notification_id);
CREATE UNIQUE INDEX IF NOT EXISTS alert_delivery_summary_uniq ON public.alert_delivery (tenant_id, user_id, summary_date)
  WHERE event = 'morning_summary';

ALTER TABLE public.alert_delivery ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS alert_delivery_read ON public.alert_delivery;
CREATE POLICY alert_delivery_read ON public.alert_delivery FOR SELECT
  USING (tenant_id = current_tenant_id() AND (user_id = auth.uid() OR is_tenant_admin()));
REVOKE ALL ON public.alert_delivery FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.alert_delivery FROM authenticated;
GRANT SELECT ON public.alert_delivery TO authenticated;
SELECT stab_dealer_lockout('alert_delivery');

-- Classify on the way in; queue WhatsApp while the company has it on.
CREATE OR REPLACE FUNCTION public.stab15_notification_classify()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.event := coalesce(NEW.event, public.stab15_event_of(NEW.type, NEW.title));
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_stab15_notification_classify ON public.notification;
CREATE TRIGGER trg_stab15_notification_classify BEFORE INSERT ON public.notification
  FOR EACH ROW EXECUTE FUNCTION public.stab15_notification_classify();

CREATE OR REPLACE FUNCTION public.stab15_notification_queue()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF coalesce((SELECT (settings #>> '{alerts,enabled}')::boolean FROM tenant WHERE id = NEW.tenant_id), false) THEN
    INSERT INTO alert_delivery (tenant_id, notification_id, user_id, event, urgent)
    VALUES (NEW.tenant_id, NEW.id, NEW.user_id, NEW.event, NEW.urgent);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_stab15_notification_queue ON public.notification;
CREATE TRIGGER trg_stab15_notification_queue AFTER INSERT ON public.notification
  FOR EACH ROW EXECUTE FUNCTION public.stab15_notification_queue();

-- ─── 6. Raising an alert ───────────────────────────────────────────
-- ₹ with Indian grouping (12,34,567).
CREATE OR REPLACE FUNCTION public.stab15_inr(p NUMERIC)
RETURNS TEXT LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE s TEXT := floor(abs(coalesce(p, 0)))::bigint::text; head TEXT; tail TEXT;
BEGIN
  IF length(s) > 3 THEN
    tail := right(s, 3);
    head := regexp_replace(left(s, length(s) - 3), '(\d)(?=(\d\d)+$)', '\1,', 'g');
    s := head || ',' || tail;
  END IF;
  RETURN '₹' || s;
END $$;

-- Never to the person who did it, to someone inactive, outside the company, or a dealer login.
CREATE OR REPLACE FUNCTION public.stab15_alert(
  p_tenant UUID, p_user UUID, p_event TEXT, p_title TEXT, p_body TEXT,
  p_project UUID, p_entity_type TEXT, p_entity_id UUID, p_actor UUID, p_urgent BOOLEAN DEFAULT false)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_user IS NULL OR p_user IS NOT DISTINCT FROM p_actor THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM user_profile WHERE id = p_user AND tenant_id = p_tenant AND is_active AND role <> 'dealer') THEN
    RETURN;
  END IF;
  INSERT INTO notification (tenant_id, user_id, type, event, urgent, title, body, project_id, entity_type, entity_id)
  VALUES (p_tenant, p_user, 'alert', p_event, coalesce(p_urgent, false), left(p_title, 200), left(coalesce(p_body, ''), 1000),
          p_project, p_entity_type, p_entity_id);
END $$;

-- Who handles service: managers in the "service" department, else managers, else owners.
CREATE OR REPLACE FUNCTION public.stab15_service_managers(p_tenant UUID)
RETURNS SETOF UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH m AS (SELECT id, department FROM user_profile WHERE tenant_id = p_tenant AND is_active AND role = 'manager'),
       a AS (SELECT id FROM user_profile WHERE tenant_id = p_tenant AND is_active AND role = 'admin')
  SELECT id FROM m WHERE department = 'service'
  UNION ALL SELECT id FROM m WHERE NOT EXISTS (SELECT 1 FROM m WHERE department = 'service')
  UNION ALL SELECT id FROM a WHERE NOT EXISTS (SELECT 1 FROM m)
$$;

CREATE OR REPLACE FUNCTION public.stab15_owners(p_tenant UUID)
RETURNS SETOF UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT id FROM user_profile WHERE tenant_id = p_tenant AND is_active AND role = 'admin'
$$;

-- ─── 7. Approvals ──────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.stab15_on_approval()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE pol approval_policy; st approval_policy_step; u UUID; v_label TEXT; v_title TEXT;
BEGIN
  v_label := initcap(replace(NEW.entity_type, '_', ' ')) || CASE WHEN NEW.amount IS NOT NULL THEN ' ' || stab15_inr(NEW.amount) ELSE '' END;
  -- A step opened: tell its approvers (not the person asking).
  IF NEW.status = 'pending' AND (TG_OP = 'INSERT' OR NEW.current_step_order IS DISTINCT FROM OLD.current_step_order) THEN
    SELECT * INTO pol FROM approval_policy WHERE id = NEW.policy_id;
    FOR st IN SELECT * FROM approval_policy_step WHERE policy_id = NEW.policy_id
               AND (pol.mode = 'parallel' OR step_order = NEW.current_step_order) LOOP
      FOR u IN
        SELECT st.approver_user_id WHERE st.approver_via = 'specific_user'
        UNION SELECT id FROM user_profile WHERE st.approver_via = 'role' AND tenant_id = NEW.tenant_id
                                           AND role = st.approver_role AND is_active
      LOOP
        PERFORM stab15_alert(NEW.tenant_id, u, 'approval_waiting', 'Approval waiting: ' || v_label,
          coalesce(st.label || ' — ', '') || 'Approve or reject it in Approvals.', NULL, 'approval_request', NEW.id, NEW.subject_user_id);
      END LOOP;
    END LOOP;
  END IF;
  -- Decided: tell the person who asked.
  IF TG_OP = 'UPDATE' AND OLD.status = 'pending' AND NEW.status IN ('approved', 'rejected') THEN
    v_title := CASE NEW.status WHEN 'approved' THEN 'Approved: ' ELSE 'Rejected: ' END || v_label;
    PERFORM stab15_alert(NEW.tenant_id, NEW.subject_user_id, 'approval_decided', v_title,
      coalesce(NEW.decided_by_summary, ''), NULL, 'approval_request', NEW.id, NULL);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_stab15_approval ON public.approval_request;
CREATE TRIGGER trg_stab15_approval AFTER INSERT OR UPDATE OF status, current_step_order ON public.approval_request
  FOR EACH ROW EXECUTE FUNCTION public.stab15_on_approval();

-- ─── 8. Complaints ─────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.stab15_on_complaint()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_rank INT; v_sev TEXT; v_from TEXT; v_to TEXT; u UUID; v_label TEXT;
BEGIN
  SELECT rank, label INTO v_rank, v_sev FROM severity_master WHERE id = NEW.severity_id;
  v_label := coalesce(NEW.complaint_number || ' ', '') || coalesce(NEW.title, '');
  IF TG_OP = 'INSERT' THEN
    IF coalesce(v_rank, 0) >= 3 THEN
      FOR u IN SELECT stab15_service_managers(NEW.tenant_id) LOOP
        PERFORM stab15_alert(NEW.tenant_id, u, 'complaint_urgent', v_sev || ' complaint: ' || v_label,
          'Assign an engineer.', NEW.project_id, 'complaint', NEW.id, NEW.created_by, coalesce(v_rank, 0) >= 4);
      END LOOP;
    END IF;
    IF NEW.assignee_id IS NOT NULL THEN
      PERFORM stab15_alert(NEW.tenant_id, NEW.assignee_id, 'complaint_assigned', 'Complaint for you: ' || v_label,
        coalesce(v_sev, '') || ' — start work when you take it.', NEW.project_id, 'complaint', NEW.id,
        coalesce(NEW.assigned_by, NEW.created_by), coalesce(v_rank, 0) >= 4);
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.assignee_id IS NOT NULL AND NEW.assignee_id IS DISTINCT FROM OLD.assignee_id THEN
    PERFORM stab15_alert(NEW.tenant_id, NEW.assignee_id, 'complaint_assigned', 'Complaint for you: ' || v_label,
      coalesce(v_sev, '') || ' — start work when you take it.', NEW.project_id, 'complaint', NEW.id,
      coalesce(NEW.assigned_by, NEW.updated_by), coalesce(v_rank, 0) >= 4);
  END IF;
  IF NEW.current_stage_id IS DISTINCT FROM OLD.current_stage_id THEN
    SELECT stage_key INTO v_from FROM complaint_stage WHERE id = OLD.current_stage_id;
    SELECT stage_key INTO v_to FROM complaint_stage WHERE id = NEW.current_stage_id;
    IF v_from IN ('resolved', 'closed') AND v_to NOT IN ('resolved', 'closed', 'rejected') THEN
      FOR u IN SELECT NEW.assignee_id UNION SELECT stab15_service_managers(NEW.tenant_id) LOOP
        PERFORM stab15_alert(NEW.tenant_id, u, 'complaint_reopened', 'Complaint reopened: ' || v_label,
          'The fix did not hold — it is open again.', NEW.project_id, 'complaint', NEW.id, NEW.updated_by);
      END LOOP;
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_stab15_complaint ON public.complaint;
CREATE TRIGGER trg_stab15_complaint AFTER INSERT OR UPDATE OF assignee_id, current_stage_id ON public.complaint
  FOR EACH ROW EXECUTE FUNCTION public.stab15_on_complaint();

-- ─── 9. Quote won ──────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.stab15_on_quote()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE u UUID; v_proj TEXT;
BEGIN
  IF NEW.status = 'accepted' AND OLD.status IS DISTINCT FROM 'accepted' THEN
    SELECT name INTO v_proj FROM project WHERE id = NEW.project_id;
    FOR u IN SELECT NEW.created_by UNION SELECT stab15_owners(NEW.tenant_id) LOOP
      PERFORM stab15_alert(NEW.tenant_id, u, 'quote_won', 'Quote won: ' || coalesce(NEW.quotation_number, '') ||
        coalesce(' — ' || v_proj, ''), 'Create the order when ready.', NEW.project_id, 'project', NEW.project_id, NEW.updated_by);
    END LOOP;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_stab15_quote ON public.quotation;
CREATE TRIGGER trg_stab15_quote AFTER UPDATE OF status ON public.quotation
  FOR EACH ROW EXECUTE FUNCTION public.stab15_on_quote();

-- ─── 10. Payment received (amount only for owners and managers) ───
CREATE OR REPLACE FUNCTION public.stab15_on_receipt()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE inv RECORD; u UUID; v_role TEXT; v_who TEXT;
BEGIN
  SELECT i.invoice_number, i.project_id, f.name AS buyer, p.owner_id
    INTO inv FROM invoice i LEFT JOIN firm f ON f.id = i.buyer_firm_id LEFT JOIN project p ON p.id = i.project_id
   WHERE i.id = NEW.invoice_id;
  v_who := coalesce(inv.buyer, 'a customer');
  FOR u IN SELECT inv.owner_id UNION SELECT stab15_owners(NEW.tenant_id) LOOP
    SELECT role INTO v_role FROM user_profile WHERE id = u;
    PERFORM stab15_alert(NEW.tenant_id, u, 'payment_received', 'Payment received from ' || v_who,
      CASE WHEN v_role IN ('admin', 'manager') THEN stab15_inr(NEW.amount) || ' against ' ELSE 'Against ' END ||
      coalesce(inv.invoice_number, 'an invoice') || '.', inv.project_id, 'invoice', NEW.invoice_id, NEW.created_by);
  END LOOP;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_stab15_receipt ON public.receipt;
CREATE TRIGGER trg_stab15_receipt AFTER INSERT ON public.receipt
  FOR EACH ROW EXECUTE FUNCTION public.stab15_on_receipt();

-- ─── 11. Stage unblocked, helper added ─────────────────────────────
CREATE OR REPLACE FUNCTION public.stab15_on_stage_event()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE w project_stage_work; v_owner UUID; v_name TEXT; v_title TEXT; u UUID;
BEGIN
  SELECT * INTO w FROM project_stage_work WHERE id = NEW.work_id;
  SELECT owner_id, name INTO v_owner, v_name FROM project WHERE id = NEW.project_id;
  v_title := coalesce(NEW.substage_label, NEW.stage_label, 'stage') || ' — ' || coalesce(v_name, 'project');
  IF NEW.kind = 'status' AND NEW.from_status = 'blocked' AND NEW.to_status IS DISTINCT FROM 'blocked' AND NEW.corrects_event_id IS NULL THEN
    FOR u IN SELECT w.responsible_id UNION SELECT v_owner LOOP
      PERFORM stab15_alert(NEW.tenant_id, u, 'stage_unblocked', 'Unblocked: ' || v_title,
        'Work can carry on.', NEW.project_id, 'project', NEW.project_id, NEW.actor_id);
    END LOOP;
  ELSIF NEW.kind = 'helper_added' AND NEW.to_user_id IS NOT NULL THEN
    PERFORM stab15_alert(NEW.tenant_id, NEW.to_user_id, 'stage_helper', 'You are helping on: ' || v_title,
      'Added by ' || coalesce(NEW.actor_name, 'a colleague') || '.', NEW.project_id, 'project', NEW.project_id, NEW.actor_id);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_stab15_stage_event ON public.project_stage_event;
CREATE TRIGGER trg_stab15_stage_event AFTER INSERT ON public.project_stage_event
  FOR EACH ROW EXECUTE FUNCTION public.stab15_on_stage_event();

-- ─── 12. Owner saves the alerts section like company details (audited) ───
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
  IF p_section NOT IN ('company', 'codes', 'alerts') OR jsonb_typeof(p_value) <> 'object' THEN
    RAISE EXCEPTION 'Unknown settings section %', p_section;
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
          CASE p_section WHEN 'company' THEN 'company_details_updated' WHEN 'alerts' THEN 'alert_settings_updated' ELSE 'numbering_updated' END,
          auth.uid(), 'admin', v_old, v_new);

  RETURN v_new;
END;
$$;


-- ─── 13. Sender helpers (server only) ──────────────────────────────
-- Claim due WhatsApp alerts so two runs never send the same one. Rows stuck
-- in 'sending' for 10 minutes (a run that died) are picked up again.
CREATE OR REPLACE FUNCTION public.stab15_claim_outbox(p_limit INT DEFAULT 200)
RETURNS SETOF public.alert_delivery LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN QUERY
  UPDATE alert_delivery d SET status = 'sending', attempts = d.attempts + 1, updated_at = now()
   WHERE d.id IN (
     SELECT id FROM alert_delivery
      WHERE event <> 'morning_summary'
        AND ((status IN ('queued', 'held') AND send_after <= now())
          OR (status = 'sending' AND updated_at < now() - interval '10 minutes'))
      ORDER BY urgent DESC, created_at
      LIMIT greatest(1, least(p_limit, 500))
      FOR UPDATE SKIP LOCKED)
  RETURNING d.*;
END $$;

-- What is on someone's plate this morning (counts only; nothing private).
CREATE OR REPLACE FUNCTION public.stab15_summary_counts(p_user UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE u user_profile; r JSONB;
BEGIN
  SELECT * INTO u FROM user_profile WHERE id = p_user;
  IF u.id IS NULL THEN RETURN '{}'::jsonb; END IF;
  r := jsonb_build_object(
    'my_stages', (SELECT count(*) FROM project_stage_work w JOIN project p ON p.id = w.project_id
                   WHERE w.tenant_id = u.tenant_id AND w.responsible_id = u.id AND p.deleted_at IS NULL
                     AND w.status IN ('not_started', 'in_progress', 'reopened')),
    'my_blocked', (SELECT count(*) FROM project_stage_work w JOIN project p ON p.id = w.project_id
                   WHERE w.tenant_id = u.tenant_id AND w.responsible_id = u.id AND p.deleted_at IS NULL AND w.status = 'blocked'),
    'to_take', CASE WHEN u.department IS NULL THEN 0 ELSE
                 (SELECT count(*) FROM project_stage_work w JOIN project p ON p.id = w.project_id
                   WHERE w.tenant_id = u.tenant_id AND w.responsible_id IS NULL AND w.department = u.department
                     AND p.deleted_at IS NULL AND w.status = 'not_started') END,
    'complaints', (SELECT count(*) FROM complaint c JOIN complaint_stage s ON s.id = c.current_stage_id
                   WHERE c.tenant_id = u.tenant_id AND c.assignee_id = u.id AND c.deleted_at IS NULL AND s.is_open),
    'approvals', (SELECT count(DISTINCT n.entity_id) FROM notification n JOIN approval_request a ON a.id = n.entity_id
                   WHERE n.user_id = u.id AND n.event = 'approval_waiting' AND a.status = 'pending'),
    'held', (SELECT count(*) FROM alert_delivery d WHERE d.user_id = u.id AND d.status = 'held'));
  IF u.role = 'admin' THEN
    r := r || jsonb_build_object(
      'co_blocked', (SELECT count(*) FROM project_stage_work w JOIN project p ON p.id = w.project_id
                      WHERE w.tenant_id = u.tenant_id AND w.status = 'blocked' AND p.deleted_at IS NULL),
      'co_unassigned_complaints', (SELECT count(*) FROM complaint c JOIN complaint_stage s ON s.id = c.current_stage_id
                      WHERE c.tenant_id = u.tenant_id AND c.assignee_id IS NULL AND c.deleted_at IS NULL AND s.is_open),
      'co_approvals', (SELECT count(*) FROM approval_request a WHERE a.tenant_id = u.tenant_id AND a.status = 'pending'));
  END IF;
  RETURN r;
END $$;

-- Functions are for triggers and server code only.
DO $$
DECLARE f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY['stab15_alert(uuid, uuid, text, text, text, uuid, text, uuid, uuid, boolean)',
                           'stab15_service_managers(uuid)', 'stab15_owners(uuid)',
                           'stab15_claim_outbox(integer)', 'stab15_summary_counts(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;

COMMIT;

NOTIFY pgrst, 'reload schema';
