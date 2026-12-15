-- Capability: Platform (notifications) + Revenue (stages, leads) + Customer Success (complaints) + Finance (approvals, promises) — STAB-16
--
-- Response-time targets and escalation. Built to the decisions ticked in the
-- STAB-15/16 edge-case doc (15 Dec 2026):
--   * every waiting item has a target (owner-editable defaults in
--     tenant.settings.targets), counted in working time (the company's hours
--     and holidays from STAB-15), critical complaints in clock hours;
--   * at the target the person holding it is reminded; one working day later
--     the person they report to; two working days later the owner (critical
--     complaints: 2 and 4 clock hours). Each step is recorded in `escalation`
--     and shown on the item ("Escalated to Kiran, 2 hours ago");
--   * user_profile.reports_to (set by the owner in Team; fallback: project
--     owner for stage work, service manager for complaints, then the owner);
--   * blocking a stage says what it is waiting on — a colleague, a department,
--     the customer or a supplier; a colleague or department is told and chased;
--   * an "On hold" step on complaints (waiting for the customer) that stops the
--     complaint's clock; blocked stages already stop theirs;
--   * a follow-up date on leads; leads not contacted within a working day;
--   * promises to pay that pass their date are flagged to the owner once.
-- stab12_daily_check (the old overdue notice) now runs this ladder instead.

BEGIN;

-- ─── 1. Who someone reports to ──────────────────────────────────────
ALTER TABLE public.user_profile ADD COLUMN IF NOT EXISTS reports_to UUID REFERENCES public.user_profile(id);

CREATE OR REPLACE FUNCTION public.stab16_reports_to_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v UUID; n INT := 0;
BEGIN
  IF NEW.reports_to IS NOT DISTINCT FROM OLD.reports_to THEN RETURN NEW; END IF;
  IF auth.uid() IS NOT NULL AND public.current_profile_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only the owner can change who someone reports to' USING ERRCODE = '42501';
  END IF;
  IF NEW.reports_to IS NULL THEN RETURN NEW; END IF;
  IF NEW.reports_to = NEW.id THEN RAISE EXCEPTION 'Someone can''t report to themselves' USING ERRCODE = '22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM user_profile WHERE id = NEW.reports_to AND tenant_id = NEW.tenant_id AND is_active AND role <> 'dealer') THEN
    RAISE EXCEPTION 'Choose an active person in the company' USING ERRCODE = '22023';
  END IF;
  -- No loops (A → B → A).
  v := NEW.reports_to;
  WHILE v IS NOT NULL AND n < 50 LOOP
    IF v = NEW.id THEN RAISE EXCEPTION 'That would make a loop — % already reports up to this person', stab12_name(NEW.reports_to) USING ERRCODE = '22023'; END IF;
    SELECT reports_to INTO v FROM user_profile WHERE id = v;
    n := n + 1;
  END LOOP;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_stab16_reports_to ON public.user_profile;
CREATE TRIGGER trg_stab16_reports_to BEFORE UPDATE OF reports_to ON public.user_profile
  FOR EACH ROW EXECUTE FUNCTION public.stab16_reports_to_guard();

-- ─── 2. Targets (owner-editable; working days unless *_hours) ───────
CREATE OR REPLACE FUNCTION public.stab16_target_defaults()
RETURNS JSONB LANGUAGE sql IMMUTABLE AS $$
  SELECT '{
    "stage_take_days": 1,
    "blocked_days_customer": 3, "blocked_days_material": 2, "blocked_days_drawings": 2,
    "blocked_days_payment": 2, "blocked_days_other": 2,
    "complaint_response_critical_hours": 4, "complaint_response_high_days": 1,
    "complaint_response_medium_days": 2, "complaint_response_low_days": 3,
    "complaint_fix_critical_days": 1, "complaint_fix_high_days": 3,
    "complaint_fix_medium_days": 5, "complaint_fix_low_days": 10,
    "approval_days": 1, "lead_contact_days": 1,
    "escalate_manager_days": 1, "escalate_owner_days": 2,
    "critical_manager_hours": 2, "critical_owner_hours": 4
  }'::jsonb
$$;

CREATE OR REPLACE FUNCTION public.stab16_targets(p_tenant UUID)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT stab16_target_defaults() || COALESCE((SELECT settings -> 'targets' FROM tenant WHERE id = p_tenant), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION public.stab16_num(p_t JSONB, p_key TEXT)
RETURNS NUMERIC LANGUAGE sql IMMUTABLE AS $$
  SELECT GREATEST(0, LEAST(365, COALESCE(NULLIF(p_t ->> p_key, '')::numeric, (stab16_target_defaults() ->> p_key)::numeric, 1)))
$$;

-- ─── 3. Working time: add N working days to a moment ────────────────
-- A working day is the company's working hours (STAB-15 alerts hours,
-- default 09:00–19:00 Mon–Sat, India time) on a day that isn't a holiday.
-- 1.5 working days = one and a half of those windows.
CREATE OR REPLACE FUNCTION public.stab16_add_working(p_tenant UUID, p_from TIMESTAMPTZ, p_days NUMERIC)
RETURNS TIMESTAMPTZ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  h JSONB; s_min INT; e_min INT; days INT[]; remaining NUMERIC; d DATE; cur TIMESTAMPTZ;
  w_start TIMESTAMPTZ; w_end TIMESTAMPTZ; seg TIMESTAMPTZ; avail NUMERIC; i INT := 0;
BEGIN
  IF p_from IS NULL THEN RETURN NULL; END IF;
  IF COALESCE(p_days, 0) <= 0 THEN RETURN p_from; END IF;
  SELECT settings #> '{alerts,hours}' INTO h FROM tenant WHERE id = p_tenant;
  BEGIN
    s_min := split_part(h->>'start', ':', 1)::int * 60 + split_part(h->>'start', ':', 2)::int;
    e_min := split_part(h->>'end', ':', 1)::int * 60 + split_part(h->>'end', ':', 2)::int;
    days := ARRAY(SELECT jsonb_array_elements_text(h->'days')::int);
  EXCEPTION WHEN others THEN s_min := NULL;
  END;
  IF s_min IS NULL OR e_min IS NULL OR e_min <= s_min OR COALESCE(array_length(days, 1), 0) = 0 THEN
    s_min := 540; e_min := 1140; days := ARRAY[1,2,3,4,5,6];
  END IF;
  remaining := p_days * (e_min - s_min);              -- minutes of work
  cur := p_from;
  d := (p_from AT TIME ZONE 'Asia/Kolkata')::date;
  WHILE i < 800 LOOP
    IF extract(isodow FROM d)::int = ANY (days)
       AND NOT EXISTS (SELECT 1 FROM company_holiday WHERE tenant_id = p_tenant AND holiday_date = d) THEN
      w_start := (d::timestamp + make_interval(mins => s_min)) AT TIME ZONE 'Asia/Kolkata';
      w_end   := (d::timestamp + make_interval(mins => e_min)) AT TIME ZONE 'Asia/Kolkata';
      seg := GREATEST(cur, w_start);
      IF seg < w_end THEN
        avail := extract(epoch FROM (w_end - seg)) / 60;
        IF remaining <= avail THEN RETURN seg + make_interval(secs => remaining * 60); END IF;
        remaining := remaining - avail;
      END IF;
    END IF;
    d := d + 1; i := i + 1;
  END LOOP;
  RETURN p_from + make_interval(days => ceil(p_days)::int);
END $$;

-- ─── 4. Waiting on whom (blocked stages) ────────────────────────────
ALTER TABLE public.project_stage_work ADD COLUMN IF NOT EXISTS waiting_on_kind TEXT
  CHECK (waiting_on_kind IN ('colleague', 'department', 'customer', 'supplier'));
ALTER TABLE public.project_stage_work ADD COLUMN IF NOT EXISTS waiting_on_user_id UUID REFERENCES public.user_profile(id);
ALTER TABLE public.project_stage_work ADD COLUMN IF NOT EXISTS waiting_on_department TEXT;
ALTER TABLE public.project_stage_event ADD COLUMN IF NOT EXISTS waiting_on TEXT;   -- as written at the time

-- ─── 5. Complaints: "On hold" (waiting for the customer) ────────────
INSERT INTO public.complaint_stage (id, tenant_id, stage_key, label, color, order_index, is_terminal, is_open)
SELECT 'b0000000-0000-0000-0000-000000000008', NULL, 'on_hold', 'On hold', 'amber', 5, false, true
WHERE NOT EXISTS (SELECT 1 FROM public.complaint_stage WHERE tenant_id IS NULL AND stage_key = 'on_hold');
UPDATE public.complaint_stage SET order_index = CASE stage_key WHEN 'resolved' THEN 6 WHEN 'closed' THEN 7 WHEN 'rejected' THEN 8 ELSE order_index END
 WHERE tenant_id IS NULL AND stage_key IN ('resolved', 'closed', 'rejected');

ALTER TABLE public.complaint ADD COLUMN IF NOT EXISTS on_hold_since TIMESTAMPTZ;
ALTER TABLE public.complaint ADD COLUMN IF NOT EXISTS on_hold_minutes INT NOT NULL DEFAULT 0;
ALTER TABLE public.complaint ADD COLUMN IF NOT EXISTS on_hold_reason TEXT;

CREATE OR REPLACE FUNCTION public.guard_complaint_write()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  old_key TEXT;
  new_key TEXT;
  is_mgr  BOOLEAN;
BEGIN
  -- STAB-16: the on-hold clock is kept here for every writer (server code too).
  IF TG_OP = 'UPDATE' THEN
    SELECT stage_key INTO new_key FROM public.complaint_stage WHERE id = NEW.current_stage_id;
    SELECT stage_key INTO old_key FROM public.complaint_stage WHERE id = OLD.current_stage_id;
    NEW.on_hold_minutes := OLD.on_hold_minutes;
    IF new_key = 'on_hold' AND old_key IS DISTINCT FROM 'on_hold' THEN
      NEW.on_hold_since := now();
      NEW.on_hold_reason := NULLIF(btrim(NEW.on_hold_reason), '');
    ELSIF old_key = 'on_hold' AND new_key IS DISTINCT FROM 'on_hold' THEN
      NEW.on_hold_minutes := OLD.on_hold_minutes + GREATEST(0, (extract(epoch FROM now() - COALESCE(OLD.on_hold_since, now())) / 60)::int);
      NEW.on_hold_since := NULL;
      NEW.on_hold_reason := NULL;
    ELSE
      NEW.on_hold_since := OLD.on_hold_since;
      IF new_key IS DISTINCT FROM 'on_hold' THEN NEW.on_hold_reason := OLD.on_hold_reason; END IF;
    END IF;
  ELSE
    NEW.on_hold_since := NULL; NEW.on_hold_minutes := 0; NEW.on_hold_reason := NULL;
  END IF;

  IF auth.uid() IS NULL THEN RETURN NEW; END IF;  -- checked server code

  SELECT stage_key INTO new_key FROM public.complaint_stage WHERE id = NEW.current_stage_id;

  IF TG_OP = 'INSERT' THEN
    IF new_key IS DISTINCT FROM 'logged'
       OR NEW.resolved_at IS NOT NULL OR NEW.resolved_by IS NOT NULL
       OR NEW.closed_at IS NOT NULL OR NEW.closed_by IS NOT NULL THEN
      RAISE EXCEPTION 'A new complaint must start as logged' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  SELECT stage_key INTO old_key FROM public.complaint_stage WHERE id = OLD.current_stage_id;
  is_mgr := public.is_tenant_manager();

  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    RAISE EXCEPTION 'A complaint cannot move to another company' USING ERRCODE = '42501';
  END IF;

  IF old_key IN ('closed', 'rejected') THEN
    RAISE EXCEPTION 'A % complaint cannot be changed', old_key USING ERRCODE = '42501';
  END IF;

  IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at AND NOT is_mgr THEN
    RAISE EXCEPTION 'Only a manager can delete a complaint' USING ERRCODE = '42501';
  END IF;

  IF new_key IS DISTINCT FROM old_key THEN
    IF NOT (
         (old_key = 'logged'      AND new_key IN ('triaged', 'assigned', 'rejected'))
      OR (old_key = 'triaged'     AND new_key IN ('assigned', 'rejected'))
      OR (old_key = 'assigned'    AND new_key IN ('in_progress', 'resolved', 'rejected'))
      OR (old_key = 'in_progress' AND new_key IN ('resolved', 'rejected', 'on_hold'))
      OR (old_key = 'on_hold'     AND new_key IN ('in_progress', 'rejected'))
      OR (old_key = 'resolved'    AND new_key IN ('closed', 'in_progress'))) THEN
      RAISE EXCEPTION 'A complaint cannot move from % to %', old_key, new_key USING ERRCODE = '42501';
    END IF;
    IF new_key IN ('closed', 'rejected') AND NOT is_mgr THEN
      RAISE EXCEPTION 'Only a manager can % a complaint',
        CASE new_key WHEN 'closed' THEN 'close' ELSE 'reject' END USING ERRCODE = '42501';
    END IF;
    IF new_key = 'closed' AND COALESCE(btrim(NEW.resolution_notes), '') = '' THEN
      RAISE EXCEPTION 'A complaint cannot be closed without resolution notes' USING ERRCODE = '42501';
    END IF;
  END IF;

  -- who resolved / closed it is recorded only on that step, as the person doing it
  IF (NEW.resolved_at IS DISTINCT FROM OLD.resolved_at OR NEW.resolved_by IS DISTINCT FROM OLD.resolved_by)
     AND NOT (new_key = 'resolved' AND old_key IS DISTINCT FROM 'resolved'
              AND NEW.resolved_by = auth.uid()) THEN
    RAISE EXCEPTION 'Resolved-by is set only when the complaint is marked resolved' USING ERRCODE = '42501';
  END IF;
  IF (NEW.closed_at IS DISTINCT FROM OLD.closed_at OR NEW.closed_by IS DISTINCT FROM OLD.closed_by)
     AND NOT (new_key = 'closed' AND NEW.closed_by = auth.uid()) THEN
    RAISE EXCEPTION 'Closed-by is set only when the complaint is closed' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END $$;

-- ─── 6. Leads: when assigned, and a follow-up date ──────────────────
ALTER TABLE public.lead ADD COLUMN IF NOT EXISTS assigned_at TIMESTAMPTZ;
ALTER TABLE public.lead ADD COLUMN IF NOT EXISTS next_follow_up_on DATE;
UPDATE public.lead SET assigned_at = created_at WHERE assigned_at IS NULL;
ALTER TABLE public.lead ALTER COLUMN assigned_at SET DEFAULT now();

CREATE OR REPLACE FUNCTION public.stab16_lead_assigned()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN NEW.assigned_at := COALESCE(NEW.assigned_at, now());
  ELSIF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN NEW.assigned_at := now();
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_stab16_lead_assigned ON public.lead;
CREATE TRIGGER trg_stab16_lead_assigned BEFORE INSERT OR UPDATE OF owner_id ON public.lead
  FOR EACH ROW EXECUTE FUNCTION public.stab16_lead_assigned();

-- ─── 7. The escalation record ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.escalation (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES public.tenant(id),
  item_type           TEXT NOT NULL CHECK (item_type IN ('stage_take', 'stage_progress', 'stage_blocked',
                        'complaint_response', 'complaint_fix', 'approval', 'lead_contact', 'lead_followup', 'ptp')),
  item_id             UUID NOT NULL,
  cycle_key           TEXT NOT NULL,       -- changes when the clock restarts (reassigned, reopened, next step…)
  title               TEXT NOT NULL,
  entity_type         TEXT,
  entity_id           UUID,
  project_id          UUID,
  urgent              BOOLEAN NOT NULL DEFAULT false,
  holder_ids          UUID[] NOT NULL DEFAULT '{}',
  started_at          TIMESTAMPTZ NOT NULL,
  target_at           TIMESTAMPTZ NOT NULL,
  manager_at          TIMESTAMPTZ,
  owner_at            TIMESTAMPTZ,
  level               INT NOT NULL DEFAULT 0 CHECK (level BETWEEN 0 AND 3),  -- 1 holder reminded, 2 manager told, 3 owner told
  holder_notified_at  TIMESTAMPTZ,
  manager_id          UUID,
  manager_notified_at TIMESTAMPTZ,
  owner_notified_at   TIMESTAMPTZ,
  last_to             UUID[] NOT NULL DEFAULT '{}',
  last_at             TIMESTAMPTZ,
  closed_at           TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (item_type, item_id, cycle_key)
);
CREATE INDEX IF NOT EXISTS escalation_open_idx ON public.escalation (tenant_id, item_type) WHERE closed_at IS NULL;
CREATE INDEX IF NOT EXISTS escalation_item_idx ON public.escalation (item_id);
CREATE INDEX IF NOT EXISTS escalation_entity_idx ON public.escalation (entity_type, entity_id);
ALTER TABLE public.escalation ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS escalation_read ON public.escalation;
CREATE POLICY escalation_read ON public.escalation FOR SELECT USING (tenant_id = current_tenant_id());
REVOKE ALL ON public.escalation FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.escalation FROM authenticated;
GRANT SELECT ON public.escalation TO authenticated;
SELECT stab_dealer_lockout('escalation');

-- ─── 8. People helpers ──────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.stab16_active(p_user UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM user_profile WHERE id = p_user AND is_active AND role <> 'dealer')
$$;

-- The person someone reports to, else the fallback, else an owner.
CREATE OR REPLACE FUNCTION public.stab16_manager_of(p_tenant UUID, p_user UUID, p_fallback UUID)
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(
    (SELECT u.reports_to FROM user_profile u JOIN user_profile m ON m.id = u.reports_to
      WHERE u.id = p_user AND m.is_active AND m.tenant_id = p_tenant AND m.id <> p_user),
    (SELECT id FROM user_profile WHERE id = p_fallback AND is_active AND tenant_id = p_tenant AND id IS DISTINCT FROM p_user),
    (SELECT id FROM user_profile WHERE tenant_id = p_tenant AND role = 'admin' AND is_active AND id IS DISTINCT FROM p_user
      ORDER BY created_at LIMIT 1))
$$;

CREATE OR REPLACE FUNCTION public.stab16_dept_members(p_tenant UUID, p_dept TEXT)
RETURNS UUID[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(array_agg(id ORDER BY full_name), '{}') FROM user_profile
   WHERE tenant_id = p_tenant AND department = p_dept AND is_active AND role <> 'dealer'
$$;

CREATE OR REPLACE FUNCTION public.stab16_dept_manager(p_tenant UUID, p_dept TEXT, p_fallback UUID)
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(
    (SELECT id FROM user_profile WHERE tenant_id = p_tenant AND department = p_dept AND role = 'manager' AND is_active
      ORDER BY created_at LIMIT 1),
    (SELECT id FROM user_profile WHERE id = p_fallback AND is_active),
    (SELECT id FROM user_profile WHERE tenant_id = p_tenant AND role = 'admin' AND is_active ORDER BY created_at LIMIT 1))
$$;

CREATE OR REPLACE FUNCTION public.stab16_on_leave(p_user UUID, p_day DATE)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM field_attendance WHERE user_id = p_user AND attendance_date = p_day
                   AND status_for_day = 'leave' AND deleted_at IS NULL)
$$;

-- Approvers of a request's open step(s).
CREATE OR REPLACE FUNCTION public.stab16_approvers(p_request UUID)
RETURNS UUID[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(array_agg(DISTINCT x.id), '{}') FROM (
    SELECT st.approver_user_id AS id
      FROM approval_request r JOIN approval_policy p ON p.id = r.policy_id
      JOIN approval_policy_step st ON st.policy_id = r.policy_id AND (p.mode = 'parallel' OR st.step_order = r.current_step_order)
     WHERE r.id = p_request AND st.approver_via = 'specific_user'
    UNION
    SELECT u.id
      FROM approval_request r JOIN approval_policy p ON p.id = r.policy_id
      JOIN approval_policy_step st ON st.policy_id = r.policy_id AND (p.mode = 'parallel' OR st.step_order = r.current_step_order)
      JOIN user_profile u ON u.tenant_id = r.tenant_id AND u.role = st.approver_role AND u.is_active
     WHERE r.id = p_request AND st.approver_via = 'role'
  ) x WHERE x.id IS NOT NULL AND stab16_active(x.id)
    -- the person who asked never approves their own request
    AND x.id <> (SELECT subject_user_id FROM approval_request WHERE id = p_request)
$$;

-- ─── 9. Blocking says who it waits on (stab12_act + history) ───────
CREATE OR REPLACE FUNCTION public.stab12_log(p_work UUID, p_kind TEXT, p_actor UUID, p JSONB DEFAULT '{}'::jsonb)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  w project_stage_work; v_id UUID;
BEGIN
  SELECT * INTO w FROM project_stage_work WHERE id = p_work;
  INSERT INTO project_stage_event (tenant_id, project_id, work_id, pipeline_stage_id, pipeline_substage_id,
    stage_label, substage_label, kind, from_status, to_status, from_user_id, from_user_name, to_user_id, to_user_name,
    block_reason, note, attachment_id, field_visit_id, corrects_event_id, actor_id, actor_name, occurred_at, client_ref, waiting_on)
  VALUES (w.tenant_id, w.project_id, w.id, w.pipeline_stage_id, w.pipeline_substage_id,
    (SELECT label FROM pipeline_stage WHERE id = w.pipeline_stage_id),
    (SELECT label FROM pipeline_substage WHERE id = w.pipeline_substage_id),
    p_kind, p->>'from_status', p->>'to_status',
    NULLIF(p->>'from_user','')::uuid, stab12_name(NULLIF(p->>'from_user','')::uuid),
    NULLIF(p->>'to_user','')::uuid, stab12_name(NULLIF(p->>'to_user','')::uuid),
    p->>'block_reason', p->>'note', NULLIF(p->>'attachment_id','')::uuid, NULLIF(p->>'field_visit_id','')::uuid,
    NULLIF(p->>'corrects','')::uuid, p_actor, stab12_name(p_actor),
    LEAST(COALESCE(NULLIF(p->>'occurred_at','')::timestamptz, now()), now()), NULLIF(p->>'client_ref',''), NULLIF(p->>'waiting_on',''))
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.stab12_act(p_actor UUID, p_work UUID, p_action TEXT, p_args JSONB DEFAULT '{}'::jsonb,
                                             p_expected_version INT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  w project_stage_work; pr project; prof user_profile; cur pipeline_stage; st pipeline_stage; sub pipeline_substage;
  is_mgr BOOLEAN; is_resp BOOLEAN; is_helper BOOLEAN; eff_resp UUID; moved BOOLEAN; closed BOOLEAN;
  v_new TEXT; v_note TEXT := NULLIF(btrim(p_args->>'note'), ''); v_reason TEXT; v_target UUID; v_open TEXT; v_ev project_stage_event;
  v_at TEXT := p_args->>'occurred_at';
  v_wkind TEXT; v_wuser UUID; v_wdept TEXT; v_wtext TEXT; v_dname TEXT; u UUID;
BEGIN
  SELECT * INTO w FROM project_stage_work WHERE id = p_work FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stage work not found' USING ERRCODE = 'P0002'; END IF;
  -- A retry of an action that already went through (phone lost the reply): no-op.
  IF NULLIF(p_args->>'client_ref','') IS NOT NULL
     AND EXISTS (SELECT 1 FROM project_stage_event WHERE work_id = w.id AND client_ref = p_args->>'client_ref') THEN
    RETURN jsonb_build_object('status', w.status, 'version', w.version, 'repeat', true);
  END IF;
  SELECT * INTO prof FROM user_profile WHERE id = p_actor;
  IF prof.id IS NULL OR NOT prof.is_active OR prof.tenant_id <> w.tenant_id OR prof.role = 'dealer' THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO pr FROM project WHERE id = w.project_id;
  SELECT * INTO cur FROM pipeline_stage WHERE id = pr.current_stage_id;
  SELECT * INTO st FROM pipeline_stage WHERE id = w.pipeline_stage_id;
  IF w.pipeline_substage_id IS NOT NULL THEN SELECT * INTO sub FROM pipeline_substage WHERE id = w.pipeline_substage_id; END IF;

  is_mgr := prof.role IN ('admin','manager');
  eff_resp := CASE
    WHEN w.responsible_id IS NOT NULL AND EXISTS (SELECT 1 FROM user_profile WHERE id = w.responsible_id AND is_active) THEN w.responsible_id
    WHEN w.department IS NULL THEN pr.owner_id END;            -- deactivated → project owner until reassigned
  is_resp := p_actor = eff_resp;
  is_helper := EXISTS (SELECT 1 FROM project_stage_helper WHERE work_id = w.id AND user_id = p_actor);
  moved := pr.current_stage_id IS DISTINCT FROM w.pipeline_stage_id;
  closed := pr.deleted_at IS NOT NULL OR COALESCE(cur.is_terminal, false);

  IF p_expected_version IS NOT NULL AND p_expected_version <> w.version THEN
    RAISE EXCEPTION 'STALE:%', w.status;  -- not 40001: the API retries those
  END IF;

  IF p_action IN ('start','block','unblock','done','undo_done','skip') THEN
    IF closed THEN RAISE EXCEPTION 'This project is closed' USING ERRCODE = '42501'; END IF;
    IF moved THEN RAISE EXCEPTION 'The project has moved on from this stage' USING ERRCODE = '42501'; END IF;
    IF p_action = 'skip' AND NOT is_mgr THEN RAISE EXCEPTION 'Only a manager can skip a stage' USING ERRCODE = '42501'; END IF;
    IF p_action = 'undo_done' AND NOT (is_mgr OR is_resp) THEN
      RAISE EXCEPTION 'Only the person responsible or a manager can undo Done' USING ERRCODE = '42501';
    END IF;
    IF NOT (is_mgr OR is_resp OR is_helper) THEN
      IF w.department IS NOT NULL AND w.responsible_id IS NULL THEN
        RAISE EXCEPTION 'Take this stage first' USING ERRCODE = '42501';
      END IF;
      RAISE EXCEPTION 'Only the people on this stage or a manager can change its status' USING ERRCODE = '42501';
    END IF;
  END IF;

  CASE p_action
  WHEN 'start' THEN
    IF w.status NOT IN ('not_started','reopened') THEN RAISE EXCEPTION 'This stage has already started' USING ERRCODE = '22023'; END IF;
    IF sub.id IS NOT NULL AND st.substages_in_order THEN
      SELECT ss.label INTO v_open FROM project_stage_work x JOIN pipeline_substage ss ON ss.id = x.pipeline_substage_id
       WHERE x.project_id = w.project_id AND x.pipeline_stage_id = w.pipeline_stage_id
         AND ss.order_index < sub.order_index AND ss.is_active AND NOT ss.is_auto AND x.status NOT IN ('done','skipped')
       ORDER BY ss.order_index LIMIT 1;
      IF v_open IS NOT NULL THEN RAISE EXCEPTION 'Finish "%" first — this stage''s sub-stages go in order', v_open USING ERRCODE = '22023'; END IF;
    END IF;
    v_new := 'in_progress';
    UPDATE project_stage_work SET status = v_new, started_at = COALESCE(started_at, now()) WHERE id = w.id;
  WHEN 'block' THEN
    IF w.status NOT IN ('not_started','in_progress','reopened') THEN RAISE EXCEPTION 'Only open work can be blocked' USING ERRCODE = '22023'; END IF;
    v_reason := p_args->>'reason';
    IF v_reason IS NULL OR v_reason NOT IN ('customer','material','drawings','payment','other') THEN
      RAISE EXCEPTION 'Choose why it is blocked' USING ERRCODE = '22023';
    END IF;
    IF v_reason = 'other' AND v_note IS NULL THEN RAISE EXCEPTION 'Say what it is waiting for' USING ERRCODE = '22023'; END IF;
    -- STAB-16: who it is waiting on (required).
    v_wkind := p_args->>'waiting_kind';
    IF v_wkind IS NULL OR v_wkind NOT IN ('colleague','department','customer','supplier') THEN
      RAISE EXCEPTION 'Choose who it is waiting on' USING ERRCODE = '22023';
    END IF;
    IF v_wkind = 'colleague' THEN
      v_wuser := NULLIF(p_args->>'waiting_user','')::uuid;
      IF v_wuser IS NULL OR NOT EXISTS (SELECT 1 FROM user_profile WHERE id = v_wuser AND tenant_id = w.tenant_id AND is_active AND role <> 'dealer') THEN
        RAISE EXCEPTION 'Choose the colleague it is waiting on' USING ERRCODE = '22023';
      END IF;
      IF v_wuser = p_actor THEN RAISE EXCEPTION 'It can''t be waiting on you — choose someone else' USING ERRCODE = '22023'; END IF;
      v_wtext := stab12_name(v_wuser);
    ELSIF v_wkind = 'department' THEN
      v_wdept := NULLIF(p_args->>'waiting_department','');
      SELECT name INTO v_dname FROM department WHERE tenant_id = w.tenant_id AND key = v_wdept AND is_active;
      IF v_dname IS NULL THEN RAISE EXCEPTION 'Choose the department it is waiting on' USING ERRCODE = '22023'; END IF;
      v_wtext := v_dname;
    ELSE
      v_wtext := 'the ' || v_wkind;
    END IF;
    v_new := 'blocked';
    UPDATE project_stage_work SET status = v_new, block_reason = v_reason, block_note = v_note, blocked_since = now(),
           blocked_until = NULLIF(p_args->>'until','')::date, started_at = COALESCE(started_at, now()),
           waiting_on_kind = v_wkind, waiting_on_user_id = v_wuser, waiting_on_department = v_wdept WHERE id = w.id;
    IF pr.owner_id IS DISTINCT FROM p_actor THEN
      PERFORM stab12_notify(w.id, pr.owner_id, 'Blocked: ' || stab12_title(w.id),
        'Waiting on ' || v_wtext || ' — ' || v_reason || COALESCE(' — ' || v_note, '') || '.');
    END IF;
    -- The colleague or department it waits on is told.
    FOR u IN SELECT v_wuser WHERE v_wuser IS NOT NULL
             UNION SELECT unnest(stab16_dept_members(w.tenant_id, v_wdept)) WHERE v_wdept IS NOT NULL LOOP
      IF u IS DISTINCT FROM pr.owner_id OR v_wuser IS NOT NULL THEN
        PERFORM stab15_alert(w.tenant_id, u, 'stage_waiting_on_you', 'Waiting on you: ' || stab12_title(w.id),
          stab12_name(p_actor) || ' is waiting on ' || CASE WHEN v_wdept IS NOT NULL THEN v_dname ELSE 'you' END
            || ' — ' || v_reason || COALESCE(' — ' || v_note, '') || '.',
          w.project_id, 'project', w.project_id, p_actor);
      END IF;
    END LOOP;
  WHEN 'unblock' THEN
    IF w.status <> 'blocked' THEN RAISE EXCEPTION 'This stage isn''t blocked' USING ERRCODE = '22023'; END IF;
    v_new := 'in_progress';
    UPDATE project_stage_work SET status = v_new,
           blocked_minutes = blocked_minutes + GREATEST(0, (extract(epoch FROM now() - blocked_since) / 60)::int),
           block_reason = NULL, block_note = NULL, blocked_since = NULL, blocked_until = NULL,
           waiting_on_kind = NULL, waiting_on_user_id = NULL, waiting_on_department = NULL WHERE id = w.id;
  WHEN 'done' THEN
    IF w.status = 'blocked' THEN RAISE EXCEPTION 'Unblock it first' USING ERRCODE = '22023'; END IF;
    IF w.status NOT IN ('not_started','in_progress','reopened') THEN RAISE EXCEPTION 'This stage is already %', w.status USING ERRCODE = '22023'; END IF;
    IF COALESCE(p_args->>'checks_ok','') <> 'true' THEN RAISE EXCEPTION 'The stage''s checks haven''t been confirmed' USING ERRCODE = '22023'; END IF;
    IF sub.id IS NULL AND st.substage_rule = 'block' THEN
      SELECT string_agg(ss.label, ', ' ORDER BY ss.order_index) INTO v_open
        FROM project_stage_work x JOIN pipeline_substage ss ON ss.id = x.pipeline_substage_id
       WHERE x.project_id = w.project_id AND x.pipeline_stage_id = w.pipeline_stage_id AND x.status NOT IN ('done','skipped');
      IF v_open IS NOT NULL THEN RAISE EXCEPTION 'Finish the sub-stages first: %', v_open USING ERRCODE = '22023'; END IF;
    END IF;
    v_new := 'done';
    UPDATE project_stage_work SET status = v_new, done_at = now(), done_by = p_actor, before_rework = false,
           started_at = COALESCE(started_at, now()) WHERE id = w.id;
    PERFORM stab12_close_tasks(w.id);
  WHEN 'undo_done' THEN
    IF w.status <> 'done' THEN RAISE EXCEPTION 'This stage isn''t Done' USING ERRCODE = '22023'; END IF;
    v_new := 'in_progress';
    UPDATE project_stage_work SET status = v_new, done_at = NULL, done_by = NULL WHERE id = w.id;
    PERFORM stab12_open_task(w.id, eff_resp, p_actor);
  WHEN 'skip' THEN
    IF w.status IN ('done','skipped') THEN RAISE EXCEPTION 'This stage is already %', w.status USING ERRCODE = '22023'; END IF;
    v_new := 'skipped';
    UPDATE project_stage_work SET status = v_new WHERE id = w.id;
    PERFORM stab12_close_tasks(w.id);
  WHEN 'note' THEN
    IF v_note IS NULL OR length(v_note) > 2000 THEN RAISE EXCEPTION 'Write a note (up to 2,000 characters)' USING ERRCODE = '22023'; END IF;
    PERFORM stab12_log(w.id, 'note', p_actor, jsonb_build_object('note', v_note, 'occurred_at', v_at, 'client_ref', p_args->>'client_ref'));
    -- First note by someone on the stage starts the work.
    IF NOT moved AND NOT closed AND (is_resp OR is_helper) AND w.status IN ('not_started','reopened') THEN
      UPDATE project_stage_work SET status = 'in_progress', started_at = COALESCE(started_at, now()), version = version + 1, updated_at = now() WHERE id = w.id;
      PERFORM stab12_log(w.id, 'status', p_actor, jsonb_build_object('from_status', w.status, 'to_status', 'in_progress', 'note', 'Started with a note'));
    END IF;
    RETURN jsonb_build_object('status', (SELECT status FROM project_stage_work WHERE id = w.id), 'version', (SELECT version FROM project_stage_work WHERE id = w.id));
  WHEN 'assign' THEN
    IF NOT is_mgr THEN RAISE EXCEPTION 'Only a manager can change who is responsible' USING ERRCODE = '42501'; END IF;
    v_target := NULLIF(p_args->>'user_id','')::uuid;
    IF NOT EXISTS (SELECT 1 FROM user_profile WHERE id = v_target AND tenant_id = w.tenant_id AND is_active AND role <> 'dealer') THEN
      RAISE EXCEPTION 'Choose an active person in the company' USING ERRCODE = '22023';
    END IF;
    IF v_target = w.responsible_id THEN RETURN jsonb_build_object('status', w.status, 'version', w.version); END IF;
    PERFORM stab12_close_tasks(w.id, v_target);
    UPDATE project_stage_work SET responsible_id = v_target, department = NULL, version = version + 1, updated_at = now() WHERE id = w.id;
    PERFORM stab12_log(w.id, 'assigned', p_actor, jsonb_build_object('from_user', eff_resp, 'to_user', v_target, 'note', v_note));
    IF w.status NOT IN ('done','skipped') AND NOT moved AND NOT closed THEN PERFORM stab12_open_task(w.id, v_target, p_actor); END IF;
    IF eff_resp IS NOT NULL AND eff_resp <> v_target AND eff_resp <> p_actor THEN
      PERFORM stab12_notify(w.id, eff_resp, 'Stage moved to ' || stab12_name(v_target) || ': ' || stab12_title(w.id), 'You are no longer responsible for it.');
    END IF;
    RETURN jsonb_build_object('status', w.status, 'version', w.version + 1);
  WHEN 'claim' THEN
    IF w.responsible_id IS NOT NULL OR w.department IS NULL THEN RAISE EXCEPTION 'Someone already has this stage' USING ERRCODE = '22023'; END IF;
    IF NOT is_mgr AND prof.department IS DISTINCT FROM w.department THEN
      RAISE EXCEPTION 'Only someone in % can take this stage', w.department USING ERRCODE = '42501';
    END IF;
    UPDATE project_stage_work SET responsible_id = p_actor, department = NULL, version = version + 1, updated_at = now() WHERE id = w.id;
    PERFORM stab12_log(w.id, 'assigned', p_actor, jsonb_build_object('to_user', p_actor, 'note', 'Took the stage'));
    IF w.status NOT IN ('done','skipped') AND NOT moved AND NOT closed THEN PERFORM stab12_open_task(w.id, p_actor, p_actor); END IF;
    RETURN jsonb_build_object('status', w.status, 'version', w.version + 1);
  WHEN 'helper_add', 'helper_remove' THEN
    v_target := COALESCE(NULLIF(p_args->>'user_id','')::uuid, p_actor);
    IF v_target <> p_actor AND NOT is_mgr THEN RAISE EXCEPTION 'Only a manager can add or remove other people' USING ERRCODE = '42501'; END IF;
    IF NOT EXISTS (SELECT 1 FROM user_profile WHERE id = v_target AND tenant_id = w.tenant_id AND role <> 'dealer'
                     AND (is_active OR p_action = 'helper_remove')) THEN
      RAISE EXCEPTION 'Choose an active person in the company' USING ERRCODE = '22023';
    END IF;
    IF p_action = 'helper_add' THEN
      INSERT INTO project_stage_helper (work_id, user_id, tenant_id, added_by) VALUES (w.id, v_target, w.tenant_id, p_actor)
      ON CONFLICT DO NOTHING;
      IF FOUND THEN PERFORM stab12_log(w.id, 'helper_added', p_actor, jsonb_build_object('to_user', v_target)); END IF;
    ELSE
      DELETE FROM project_stage_helper WHERE work_id = w.id AND user_id = v_target;
      IF FOUND THEN PERFORM stab12_log(w.id, 'helper_removed', p_actor, jsonb_build_object('from_user', v_target)); END IF;
    END IF;
    RETURN jsonb_build_object('status', w.status, 'version', w.version);
  WHEN 'correct' THEN
    SELECT * INTO v_ev FROM project_stage_event WHERE id = NULLIF(p_args->>'event_id','')::uuid AND work_id = w.id;
    IF v_ev.id IS NULL THEN RAISE EXCEPTION 'History entry not found' USING ERRCODE = 'P0002'; END IF;
    IF v_ev.kind NOT IN ('note','status') THEN RAISE EXCEPTION 'Only notes and status changes can be corrected' USING ERRCODE = '22023'; END IF;
    IF NOT is_mgr AND v_ev.actor_id IS DISTINCT FROM p_actor THEN RAISE EXCEPTION 'Only the person who wrote it or a manager can correct it' USING ERRCODE = '42501'; END IF;
    IF v_note IS NULL THEN RAISE EXCEPTION 'Say what the correction is' USING ERRCODE = '22023'; END IF;
    PERFORM stab12_log(w.id, 'correction', p_actor, jsonb_build_object('corrects', v_ev.id, 'note', v_note));
    RETURN jsonb_build_object('status', w.status, 'version', w.version);
  ELSE
    RAISE EXCEPTION 'Unknown action %', p_action USING ERRCODE = '22023';
  END CASE;

  -- Status actions land here.
  UPDATE project_stage_work SET version = version + 1, updated_at = now() WHERE id = w.id;
  PERFORM stab12_log(w.id, 'status', p_actor, jsonb_build_object('from_status', w.status, 'to_status', v_new,
    'block_reason', CASE WHEN v_new = 'blocked' THEN v_reason END, 'note', v_note, 'occurred_at', v_at,
    'waiting_on', CASE WHEN v_new = 'blocked' THEN v_wtext END,
    'client_ref', p_args->>'client_ref'));
  RETURN jsonb_build_object('status', v_new, 'version', w.version + 1);
END $$;

-- ─── 10. The ladder ─────────────────────────────────────────────────
-- Everything that is waiting on someone, with who holds it and its target.
CREATE OR REPLACE FUNCTION public.stab16_items(p_now TIMESTAMPTZ)
RETURNS TABLE (tenant_id UUID, item_type TEXT, item_id UUID, cycle_key TEXT, title TEXT, entity_type TEXT,
               entity_id UUID, project_id UUID, urgent BOOLEAN, holders UUID[], manager UUID,
               started_at TIMESTAMPTZ, target_at TIMESTAMPTZ)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  -- A. a department hasn't taken a stage
  SELECT w.tenant_id, 'stage_take', w.id, 'take:' || w.arrived_at::text,
         'Waiting to be taken: ' || stab12_title(w.id), 'project', w.project_id, w.project_id, false,
         CASE WHEN cardinality(stab16_dept_members(w.tenant_id, w.department)) > 0
              THEN stab16_dept_members(w.tenant_id, w.department) ELSE ARRAY[p.owner_id] END,
         stab16_dept_manager(w.tenant_id, w.department, p.owner_id),
         w.arrived_at,
         stab16_add_working(w.tenant_id, w.arrived_at, stab16_num(stab16_targets(w.tenant_id), 'stage_take_days'))
    FROM project_stage_work w
    JOIN project p ON p.id = w.project_id AND p.deleted_at IS NULL AND p.current_stage_id = w.pipeline_stage_id
    JOIN pipeline_stage s ON s.id = w.pipeline_stage_id AND NOT COALESCE(s.is_terminal, false)
   WHERE w.status = 'not_started' AND w.responsible_id IS NULL AND w.department IS NOT NULL
  UNION ALL
  -- B. a stage or sub-stage past its own days (blocked time doesn't count)
  SELECT x.tenant_id, 'stage_progress', x.id,
         'prog:' || x.start_at::text || ':' || x.arrived_at::text || ':' || x.holder::text,
         'Past its days: ' || stab12_title(x.id), 'project', x.project_id, x.project_id, false,
         ARRAY[x.holder], stab16_manager_of(x.tenant_id, x.holder, x.owner_id), x.start_at,
         -- blocked time is added back as working time (600 min ≈ one working day)
         stab16_add_working(x.tenant_id, stab16_add_working(x.tenant_id, x.start_at, x.sla), x.blocked_minutes / 600.0)
    FROM (SELECT w.*, p.owner_id,
                 -- reassigned or taken: the clock restarts for the new person
                 GREATEST(COALESCE(w.started_at, w.arrived_at),
                          COALESCE((SELECT max(e.created_at) FROM project_stage_event e WHERE e.work_id = w.id AND e.kind = 'assigned'),
                                   COALESCE(w.started_at, w.arrived_at))) AS start_at,
                 COALESCE(ss.sla_days, s.sla_days)::numeric AS sla,
                 CASE WHEN stab16_active(w.responsible_id) THEN w.responsible_id ELSE p.owner_id END AS holder
            FROM project_stage_work w
            JOIN project p ON p.id = w.project_id AND p.deleted_at IS NULL AND p.current_stage_id = w.pipeline_stage_id
            JOIN pipeline_stage s ON s.id = w.pipeline_stage_id AND NOT COALESCE(s.is_terminal, false)
            LEFT JOIN pipeline_substage ss ON ss.id = w.pipeline_substage_id
           WHERE w.status IN ('not_started', 'in_progress', 'reopened')
             AND NOT (w.responsible_id IS NULL AND w.department IS NOT NULL)
             AND COALESCE(ss.sla_days, s.sla_days) > 0) x
   WHERE x.holder IS NOT NULL
  UNION ALL
  -- C. a blocked stage: chase whoever it waits on
  SELECT x.tenant_id, 'stage_blocked', x.id,
         'blk:' || x.blocked_since::text || ':' || COALESCE(x.waiting_on_kind, '') || ':'
           || COALESCE(x.waiting_on_user_id::text, x.waiting_on_department, ''),
         CASE WHEN x.waiting_on_kind IN ('colleague', 'department') THEN 'Still waiting on you: '
              WHEN x.waiting_on_kind IN ('customer', 'supplier') THEN 'Still blocked — chase the ' || x.waiting_on_kind || ': '
              ELSE 'Still blocked: ' END || stab12_title(x.id),
         'project', x.project_id, x.project_id, false,
         x.holders,
         CASE x.waiting_on_kind
           WHEN 'department' THEN stab16_dept_manager(x.tenant_id, x.waiting_on_department, x.owner_id)
           ELSE stab16_manager_of(x.tenant_id, x.holders[1], x.owner_id) END,
         x.blocked_since,
         stab16_add_working(x.tenant_id, x.blocked_since,
           stab16_num(stab16_targets(x.tenant_id), 'blocked_days_' || COALESCE(x.block_reason, 'other')))
    FROM (SELECT w.*, p.owner_id,
                 CASE w.waiting_on_kind
                   WHEN 'colleague' THEN ARRAY[CASE WHEN stab16_active(w.waiting_on_user_id) THEN w.waiting_on_user_id
                                                    ELSE stab16_manager_of(w.tenant_id, w.waiting_on_user_id, p.owner_id) END]
                   WHEN 'department' THEN CASE WHEN cardinality(stab16_dept_members(w.tenant_id, w.waiting_on_department)) > 0
                                               THEN stab16_dept_members(w.tenant_id, w.waiting_on_department)
                                               ELSE ARRAY[p.owner_id] END
                   ELSE ARRAY[CASE WHEN stab16_active(w.responsible_id) THEN w.responsible_id ELSE p.owner_id END]
                 END AS holders
            FROM project_stage_work w
            JOIN project p ON p.id = w.project_id AND p.deleted_at IS NULL AND p.current_stage_id = w.pipeline_stage_id
           WHERE w.status = 'blocked' AND w.blocked_since IS NOT NULL) x
   WHERE x.holders[1] IS NOT NULL
  UNION ALL
  -- D. complaint not yet started on; E. complaint not yet fixed (on hold doesn't count)
  SELECT c.tenant_id, k.kind, c.id,
         CASE k.kind WHEN 'complaint_response' THEN 'resp:' || c.logged_at::text
                     ELSE 'fix:' || COALESCE(c.resolved_at, c.logged_at)::text END,
         CASE k.kind WHEN 'complaint_response' THEN 'Not started yet: ' ELSE 'Not fixed yet: ' END
           || COALESCE(c.complaint_number || ' ', '') || c.title,
         'complaint', c.id, c.project_id, c.sev = 'critical',
         CASE WHEN stab16_active(c.assignee_id) THEN ARRAY[c.assignee_id]
              ELSE (SELECT COALESCE(array_agg(m), '{}') FROM stab15_service_managers(c.tenant_id) m) END,
         stab16_manager_of(c.tenant_id,
           CASE WHEN stab16_active(c.assignee_id) THEN c.assignee_id ELSE (SELECT m FROM stab15_service_managers(c.tenant_id) m LIMIT 1) END,
           (SELECT m FROM stab15_service_managers(c.tenant_id) m LIMIT 1)),
         CASE k.kind WHEN 'complaint_response' THEN c.logged_at ELSE COALESCE(c.resolved_at, c.logged_at) END,
         CASE
           WHEN k.kind = 'complaint_response' AND c.sev = 'critical'
             THEN c.logged_at + make_interval(hours => stab16_num(stab16_targets(c.tenant_id), 'complaint_response_critical_hours')::int)
           WHEN k.kind = 'complaint_response'
             THEN stab16_add_working(c.tenant_id, c.logged_at, stab16_num(stab16_targets(c.tenant_id), 'complaint_response_' || c.sev || '_days'))
           ELSE stab16_add_working(c.tenant_id,
                  stab16_add_working(c.tenant_id, COALESCE(c.resolved_at, c.logged_at),
                    stab16_num(stab16_targets(c.tenant_id), 'complaint_fix_' || c.sev || '_days')),
                  c.on_hold_minutes / 600.0)
         END
    FROM (SELECT c.*, cs.stage_key,
                 CASE WHEN sv.rank >= 4 THEN 'critical' WHEN sv.rank = 3 THEN 'high' WHEN sv.rank = 2 THEN 'medium' ELSE 'low' END AS sev
            FROM complaint c
            JOIN complaint_stage cs ON cs.id = c.current_stage_id
            LEFT JOIN severity_master sv ON sv.id = c.severity_id
           WHERE c.deleted_at IS NULL AND cs.stage_key NOT IN ('resolved', 'closed', 'rejected')) c
    CROSS JOIN LATERAL (VALUES ('complaint_response'), ('complaint_fix')) k(kind)
   WHERE (k.kind = 'complaint_response' AND c.stage_key IN ('logged', 'triaged', 'assigned'))
      OR (k.kind = 'complaint_fix' AND c.stage_key <> 'on_hold')
  UNION ALL
  -- F. approval waiting on its open step
  SELECT r.tenant_id, 'approval', r.id, 'appr:' || r.current_step_order || ':' || r.step_start::text,
         'Approval waiting: ' || initcap(replace(r.entity_type, '_', ' '))
           || CASE WHEN r.amount IS NOT NULL THEN ' ' || stab15_inr(r.amount) ELSE '' END,
         'approval_request', r.id, NULL::uuid, false,
         r.holders, stab16_manager_of(r.tenant_id, r.holders[1], NULL), r.step_start,
         stab16_add_working(r.tenant_id, r.step_start, stab16_num(stab16_targets(r.tenant_id), 'approval_days'))
    FROM (SELECT r.*, GREATEST(r.created_at, COALESCE((SELECT max(a.acted_at) FROM approval_step_action a WHERE a.request_id = r.id), r.created_at)) AS step_start,
                 stab16_approvers(r.id) AS holders
            FROM approval_request r WHERE r.status = 'pending') r
   WHERE cardinality(r.holders) > 0
  UNION ALL
  -- G. a new lead nobody has contacted yet
  SELECT l.tenant_id, 'lead_contact', l.id, 'lc:' || l.assigned_at::text,
         'Not contacted yet: ' || COALESCE(l.lead_number || ' ', '') || l.title, 'lead', l.id, NULL::uuid, false,
         ARRAY[CASE WHEN stab16_active(l.owner_id) THEN l.owner_id ELSE stab16_manager_of(l.tenant_id, l.owner_id, NULL) END],
         stab16_manager_of(l.tenant_id, l.owner_id, NULL), l.assigned_at,
         stab16_add_working(l.tenant_id, l.assigned_at, stab16_num(stab16_targets(l.tenant_id), 'lead_contact_days'))
    FROM lead l
   WHERE l.deleted_at IS NULL AND l.won_at IS NULL AND l.lost_at IS NULL AND l.owner_id IS NOT NULL
     AND l.assigned_at IS NOT NULL AND l.last_activity_at <= l.assigned_at + interval '2 minutes'
  UNION ALL
  -- H. a lead follow-up that is due (reminded that morning)
  SELECT l.tenant_id, 'lead_followup', l.id, 'fu:' || l.next_follow_up_on::text,
         'Follow up today: ' || COALESCE(l.lead_number || ' ', '') || l.title, 'lead', l.id, NULL::uuid, false,
         ARRAY[CASE WHEN stab16_active(l.owner_id) THEN l.owner_id ELSE stab16_manager_of(l.tenant_id, l.owner_id, NULL) END],
         stab16_manager_of(l.tenant_id, l.owner_id, NULL),
         (l.next_follow_up_on::timestamp AT TIME ZONE 'Asia/Kolkata'),
         (l.next_follow_up_on::timestamp AT TIME ZONE 'Asia/Kolkata') + interval '10 hours'
    FROM lead l
   WHERE l.deleted_at IS NULL AND l.won_at IS NULL AND l.lost_at IS NULL AND l.owner_id IS NOT NULL
     AND l.next_follow_up_on IS NOT NULL
     AND l.last_activity_at < (l.next_follow_up_on::timestamp AT TIME ZONE 'Asia/Kolkata')
  UNION ALL
  -- I. a promise to pay that has passed (owners told once)
  SELECT p.tenant_id, 'ptp', p.id, 'ptp:' || p.promise_date::text,
         'Promise to pay missed: ' || COALESCE(f.name, 'a customer') || ' — ' || stab15_inr(p.amount)
           || COALESCE(' on ' || i.invoice_number, ''),
         'invoice', p.invoice_id, i.project_id, false,
         (SELECT COALESCE(array_agg(o), '{}') FROM stab15_owners(p.tenant_id) o), NULL::uuid,
         (p.promise_date::timestamp AT TIME ZONE 'Asia/Kolkata'),
         ((p.promise_date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata') + interval '10 hours'
    FROM promise_to_pay p
    JOIN invoice i ON i.id = p.invoice_id AND i.status NOT IN ('paid', 'cancelled', 'written_off', 'draft')
    LEFT JOIN firm f ON f.id = i.buyer_firm_id
   WHERE p.is_honoured IS NULL AND p.promise_date < (p_now AT TIME ZONE 'Asia/Kolkata')::date
$$;

-- Send one step to people (system alert, no actor).
CREATE OR REPLACE FUNCTION public.stab16_tell(p_e public.escalation, p_to UUID[], p_event TEXT, p_title TEXT, p_body TEXT, p_urgent BOOLEAN)
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE u UUID; n INT := 0;
BEGIN
  FOREACH u IN ARRAY COALESCE(p_to, '{}') LOOP
    IF u IS NOT NULL THEN
      PERFORM stab15_alert(p_e.tenant_id, u, p_event, p_title, p_body, p_e.project_id, p_e.entity_type, p_e.entity_id, NULL, p_urgent);
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.stab16_names(p_ids UUID[])
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(string_agg(split_part(full_name, ' ', 1), ', ' ORDER BY full_name), 'nobody')
    FROM user_profile WHERE id = ANY (p_ids)
$$;

-- Run the ladder once. Safe to run often: each step happens once per cycle.
CREATE OR REPLACE FUNCTION public.stab16_check(p_now TIMESTAMPTZ DEFAULT now())
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r RECORD; e escalation; t JSONB; seen TEXT[] := '{}'; n INT := 0; inserted BOOLEAN;
  mgr_at TIMESTAMPTZ; own_at TIMESTAMPTZ; m UUID; owners UUID[]; gap INTERVAL;
  v_today DATE := (p_now AT TIME ZONE 'Asia/Kolkata')::date; all_away BOOLEAN; holder_event TEXT; who TEXT;
BEGIN
  -- one run at a time
  IF NOT pg_try_advisory_xact_lock(hashtext('stab16_check')) THEN RETURN 0; END IF;

  FOR r IN SELECT * FROM stab16_items(p_now) LOOP
    seen := seen || (r.item_type || '|' || r.item_id || '|' || r.cycle_key);
    t := stab16_targets(r.tenant_id);
    IF r.urgent THEN
      mgr_at := r.target_at + make_interval(hours => stab16_num(t, 'critical_manager_hours')::int);
      own_at := r.target_at + make_interval(hours => stab16_num(t, 'critical_owner_hours')::int);
    ELSE
      mgr_at := stab16_add_working(r.tenant_id, r.target_at, stab16_num(t, 'escalate_manager_days'));
      own_at := stab16_add_working(r.tenant_id, r.target_at, stab16_num(t, 'escalate_owner_days'));
    END IF;
    INSERT INTO escalation AS x (tenant_id, item_type, item_id, cycle_key, title, entity_type, entity_id, project_id,
                                 urgent, holder_ids, started_at, target_at, manager_at, owner_at)
    VALUES (r.tenant_id, r.item_type, r.item_id, r.cycle_key, r.title, r.entity_type, r.entity_id, r.project_id,
            r.urgent, r.holders, r.started_at, r.target_at, mgr_at, own_at)
    ON CONFLICT (item_type, item_id, cycle_key) DO UPDATE
       SET title = EXCLUDED.title, holder_ids = EXCLUDED.holder_ids, urgent = EXCLUDED.urgent,
           target_at = EXCLUDED.target_at, manager_at = EXCLUDED.manager_at, owner_at = EXCLUDED.owner_at,
           closed_at = NULL, updated_at = now()
    RETURNING (x.xmax = 0), x.id INTO inserted, e.id;
    SELECT * INTO e FROM escalation WHERE id = e.id;

    -- Already past every step when first seen (work from before this
    -- started, or a long outage): recorded, not sent — it shows in
    -- Needs attention and the morning summary instead of a flood.
    IF inserted AND p_now >= own_at THEN
      UPDATE escalation SET level = 3, updated_at = now() WHERE id = e.id;
      CONTINUE;
    END IF;

    gap := CASE WHEN r.urgent THEN interval '30 minutes' ELSE interval '2 hours' END;
    holder_event := CASE r.item_type WHEN 'stage_progress' THEN 'stage_overdue' WHEN 'lead_followup' THEN 'lead_followup'
                                     WHEN 'ptp' THEN 'ptp_missed' ELSE 'due_reminder' END;

    IF e.level = 0 AND p_now >= e.target_at THEN
      n := n + stab16_tell(e, r.holders, holder_event, r.title,
             CASE r.item_type WHEN 'ptp' THEN 'The promised date has passed.' ELSE 'Past its target.' END, r.urgent);
      UPDATE escalation SET level = CASE WHEN r.manager IS NULL AND r.item_type = 'ptp' THEN 3 ELSE 1 END,
             holder_notified_at = p_now, last_to = r.holders, last_at = p_now, updated_at = now() WHERE id = e.id;
      -- Everyone holding it is on leave today: their manager hears now.
      SELECT bool_and(stab16_on_leave(h, v_today)) INTO all_away FROM unnest(r.holders) h;
      IF NOT COALESCE(all_away, false) THEN CONTINUE; END IF;
      SELECT * INTO e FROM escalation WHERE id = e.id;
    END IF;

    IF e.level = 1 AND (p_now >= e.manager_at OR e.holder_notified_at = p_now)
       AND (p_now >= e.holder_notified_at + gap OR e.holder_notified_at = p_now) THEN
      m := r.manager;
      IF m IS NULL OR m = ANY (r.holders) THEN
        -- Nobody above them but the owner: wait for the owner step.
        UPDATE escalation SET level = 2, manager_notified_at = p_now, updated_at = now() WHERE id = e.id;
      ELSE
        who := stab16_names(r.holders);
        n := n + stab16_tell(e, ARRAY[m], 'escalation', 'Escalated to you: ' || r.title,
               'With ' || who || CASE WHEN COALESCE(all_away, false) THEN ' (on leave today)' ELSE '' END || '.', r.urgent);
        PERFORM stab16_tell(e, r.holders, 'escalation_note', 'Escalated to ' || stab16_names(ARRAY[m]) || ': ' || r.title,
               'Your manager has been told.', false);
        UPDATE escalation SET level = 2, manager_id = m, manager_notified_at = p_now, last_to = ARRAY[m], last_at = p_now,
               updated_at = now() WHERE id = e.id;
      END IF;
      CONTINUE;
    END IF;

    IF e.level = 2 AND p_now >= e.owner_at AND p_now >= COALESCE(e.manager_notified_at, e.holder_notified_at) + gap THEN
      SELECT COALESCE(array_agg(o), '{}') INTO owners FROM stab15_owners(r.tenant_id) o
       WHERE o <> ALL (r.holders) AND o IS DISTINCT FROM e.manager_id;
      IF cardinality(owners) > 0 THEN
        n := n + stab16_tell(e, owners, 'escalation', 'Escalated to you: ' || r.title,
               'With ' || stab16_names(r.holders) || COALESCE(' — ' || stab16_names(ARRAY[e.manager_id]) || ' was told', '') || '.', r.urgent);
        PERFORM stab16_tell(e, r.holders || CASE WHEN e.manager_id IS NULL THEN '{}'::uuid[] ELSE ARRAY[e.manager_id] END,
               'escalation_note', 'Escalated to ' || stab16_names(owners) || ': ' || r.title, 'The owner has been told.', false);
        UPDATE escalation SET level = 3, owner_notified_at = p_now, last_to = owners, last_at = p_now, updated_at = now() WHERE id = e.id;
      ELSE
        -- The owner holds it (or was the manager): remind them again; there is no one above.
        n := n + stab16_tell(e, r.holders, holder_event, 'Still waiting: ' || r.title, 'Still past its target.', r.urgent);
        UPDATE escalation SET level = 3, owner_notified_at = p_now, last_to = r.holders, last_at = p_now, updated_at = now() WHERE id = e.id;
      END IF;
    END IF;
  END LOOP;

  -- Done, decided, moved on or restarted: earlier escalations close.
  UPDATE escalation SET closed_at = p_now, updated_at = now()
   WHERE closed_at IS NULL AND NOT ((item_type || '|' || item_id || '|' || cycle_key) = ANY (seen));
  RETURN n;
END $$;

-- The old daily overdue notice is replaced by the ladder.
CREATE OR REPLACE FUNCTION public.stab12_daily_check()
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN stab16_check(now());
END $$;

-- ─── 11. Morning summary: follow-ups, promises, past target ────────
CREATE OR REPLACE FUNCTION public.stab15_summary_counts(p_user UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE u user_profile; r JSONB; v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  SELECT * INTO u FROM user_profile WHERE id = p_user;
  IF u.id IS NULL THEN RETURN '{}'::jsonb; END IF;
  r := jsonb_build_object(
    'my_stages', (SELECT count(*) FROM project_stage_work w JOIN project p ON p.id = w.project_id
                   WHERE w.tenant_id = u.tenant_id AND w.responsible_id = u.id AND p.deleted_at IS NULL
                     AND w.status IN ('not_started', 'in_progress', 'reopened')),
    'my_blocked', (SELECT count(*) FROM project_stage_work w JOIN project p ON p.id = w.project_id
                   WHERE w.tenant_id = u.tenant_id AND w.responsible_id = u.id AND p.deleted_at IS NULL AND w.status = 'blocked'),
    'waiting_on_me', (SELECT count(*) FROM project_stage_work w JOIN project p ON p.id = w.project_id
                   WHERE w.tenant_id = u.tenant_id AND w.status = 'blocked' AND p.deleted_at IS NULL
                     AND (w.waiting_on_user_id = u.id OR (w.waiting_on_kind = 'department' AND w.waiting_on_department = u.department))),
    'to_take', CASE WHEN u.department IS NULL THEN 0 ELSE
                 (SELECT count(*) FROM project_stage_work w JOIN project p ON p.id = w.project_id
                   WHERE w.tenant_id = u.tenant_id AND w.responsible_id IS NULL AND w.department = u.department
                     AND p.deleted_at IS NULL AND w.status = 'not_started') END,
    'complaints', (SELECT count(*) FROM complaint c JOIN complaint_stage s ON s.id = c.current_stage_id
                   WHERE c.tenant_id = u.tenant_id AND c.assignee_id = u.id AND c.deleted_at IS NULL AND s.is_open),
    'approvals', (SELECT count(DISTINCT n.entity_id) FROM notification n JOIN approval_request a ON a.id = n.entity_id
                   WHERE n.user_id = u.id AND n.event = 'approval_waiting' AND a.status = 'pending'),
    'followups', (SELECT count(*) FROM lead l WHERE l.tenant_id = u.tenant_id AND l.owner_id = u.id AND l.deleted_at IS NULL
                   AND l.won_at IS NULL AND l.lost_at IS NULL AND l.next_follow_up_on <= v_today
                   AND l.last_activity_at < (l.next_follow_up_on::timestamp AT TIME ZONE 'Asia/Kolkata')),
    'past_target', (SELECT count(*) FROM escalation e WHERE e.tenant_id = u.tenant_id AND e.closed_at IS NULL
                   AND e.level >= 1 AND u.id = ANY (e.holder_ids)),
    'held', (SELECT count(*) FROM alert_delivery d WHERE d.user_id = u.id AND d.status = 'held'));
  IF u.role IN ('admin', 'manager') THEN
    r := r || jsonb_build_object(
      'promises_today', (SELECT count(*) FROM promise_to_pay p JOIN invoice i ON i.id = p.invoice_id
                          WHERE p.tenant_id = u.tenant_id AND p.is_honoured IS NULL AND p.promise_date = v_today
                            AND i.status NOT IN ('paid', 'cancelled', 'written_off')));
  END IF;
  IF u.role = 'admin' THEN
    r := r || jsonb_build_object(
      'co_blocked', (SELECT count(*) FROM project_stage_work w JOIN project p ON p.id = w.project_id
                      WHERE w.tenant_id = u.tenant_id AND w.status = 'blocked' AND p.deleted_at IS NULL),
      'co_unassigned_complaints', (SELECT count(*) FROM complaint c JOIN complaint_stage s ON s.id = c.current_stage_id
                      WHERE c.tenant_id = u.tenant_id AND c.assignee_id IS NULL AND c.deleted_at IS NULL AND s.is_open),
      'co_approvals', (SELECT count(*) FROM approval_request a WHERE a.tenant_id = u.tenant_id AND a.status = 'pending'),
      'co_past_target', (SELECT count(*) FROM escalation e WHERE e.tenant_id = u.tenant_id AND e.closed_at IS NULL AND e.level >= 1));
  END IF;
  RETURN r;
END $$;

-- ─── 12. Owner saves targets like company details (audited) ─────────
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
  IF p_section NOT IN ('company', 'codes', 'alerts', 'targets') OR jsonb_typeof(p_value) <> 'object' THEN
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
          CASE p_section WHEN 'company' THEN 'company_details_updated' WHEN 'alerts' THEN 'alert_settings_updated' WHEN 'targets' THEN 'targets_updated' ELSE 'numbering_updated' END,
          auth.uid(), 'admin', v_old, v_new);

  RETURN v_new;
END;
$$;

-- ─── 13. Server-only functions ──────────────────────────────────────
DO $$
DECLARE f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'stab16_targets(uuid)', 'stab16_add_working(uuid, timestamptz, numeric)', 'stab16_active(uuid)',
    'stab16_manager_of(uuid, uuid, uuid)', 'stab16_dept_members(uuid, text)', 'stab16_dept_manager(uuid, text, uuid)',
    'stab16_on_leave(uuid, date)', 'stab16_approvers(uuid)', 'stab16_items(timestamptz)',
    'stab16_tell(public.escalation, uuid[], text, text, text, boolean)', 'stab16_names(uuid[])', 'stab16_check(timestamptz)',
    'stab12_daily_check()', 'stab12_log(uuid, text, uuid, jsonb)', 'stab12_act(uuid, uuid, text, jsonb, integer)',
    'stab15_summary_counts(uuid)']
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;

COMMIT;

NOTIFY pgrst, 'reload schema';
