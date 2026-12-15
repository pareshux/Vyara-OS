-- Capability: Platform (people, roles, departments) — STAB-13 / PLAT-023
--
-- Team and people. Edge cases agreed in the STAB-13 doc (15 Dec 2026).
--
-- Before: staff were created by script; departments were free text while the
-- sidebar filtered by six fixed names; anyone could change their own
-- department, job title and territory through the API (so a rep could move
-- into another department and take its stages — the STAB-12 department pool);
-- nothing stopped the last owner being demoted or deactivated; deactivating
-- someone left all their open work on them.
--
-- After:
--   * department — the company's own list: key (fixed), name, order, retired,
--     and a menu (page list; NULL = whole menu). Owner-only writes. A
--     department in use can't be deleted; one that stage defaults point at
--     can't be retired.
--   * user_profile: department, job title, territory change only by an owner,
--     or a manager for a team member; a login can only pick an active
--     department of its own company.
--   * There is always at least one active owner per company.
--   * stab13_holdings(user) — what a person holds (counts per kind).
--   * stab13_deactivate(actor, user, plan) — hands over their open work and
--     deactivates them in one step: projects, stage work (or back to each
--     project's owner), helper places, open tasks, open leads, orders,
--     dispatches, complaints; vehicle and warehouse cleared; signed out
--     everywhere; audited. Server only.
--   * Existing companies: a department list made from the departments their
--     people already have, with the menus they have today.

BEGIN;

-- ─── 1. Departments ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.department (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES public.tenant(id),
  key         TEXT NOT NULL CHECK (key ~ '^[a-z0-9_]{2,40}$'),
  name        TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 60),
  sort_order  INT NOT NULL DEFAULT 0,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  menu        TEXT[],                       -- page hrefs; NULL = whole menu
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by  UUID,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  UUID,
  UNIQUE (tenant_id, key)
);

ALTER TABLE public.department ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS department_read ON public.department;
CREATE POLICY department_read ON public.department FOR SELECT USING (tenant_id = current_tenant_id());
DROP POLICY IF EXISTS department_owner_write ON public.department;
CREATE POLICY department_owner_write ON public.department FOR ALL
  USING (tenant_id = current_tenant_id() AND is_tenant_admin())
  WITH CHECK (tenant_id = current_tenant_id() AND is_tenant_admin());
REVOKE ALL ON public.department FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.department TO authenticated;
SELECT stab_dealer_lockout('department');

CREATE OR REPLACE FUNCTION public.stab13_department_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_stages TEXT;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.key <> OLD.key OR NEW.tenant_id <> OLD.tenant_id THEN
      RAISE EXCEPTION 'A department''s key can''t change — rename it instead' USING ERRCODE = '42501';
    END IF;
    IF OLD.is_active AND NOT NEW.is_active THEN
      SELECT string_agg(DISTINCT label, ', ') INTO v_stages FROM (
        SELECT s.label FROM pipeline_stage s WHERE s.tenant_id = OLD.tenant_id AND s.is_active
           AND s.default_mode = 'department' AND s.default_department = OLD.key
        UNION ALL
        SELECT s.label || ' · ' || ss.label FROM pipeline_substage ss JOIN pipeline_stage s ON s.id = ss.pipeline_stage_id
         WHERE ss.tenant_id = OLD.tenant_id AND ss.is_active AND ss.default_mode = 'department' AND ss.default_department = OLD.key) x;
      IF v_stages IS NOT NULL THEN
        RAISE EXCEPTION 'Stages still go to % by default: %. Change them first.', OLD.name, v_stages USING ERRCODE = '23503';
      END IF;
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
  END IF;
  -- DELETE
  IF EXISTS (SELECT 1 FROM user_profile WHERE tenant_id = OLD.tenant_id AND department = OLD.key)
     OR EXISTS (SELECT 1 FROM pipeline_stage WHERE tenant_id = OLD.tenant_id AND default_department = OLD.key)
     OR EXISTS (SELECT 1 FROM pipeline_substage WHERE tenant_id = OLD.tenant_id AND default_department = OLD.key)
     OR EXISTS (SELECT 1 FROM project_stage_work WHERE tenant_id = OLD.tenant_id AND department = OLD.key) THEN
    RAISE EXCEPTION '% is in use — retire it instead of deleting', OLD.name USING ERRCODE = '23503';
  END IF;
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS trg_department_guard ON public.department;
CREATE TRIGGER trg_department_guard BEFORE UPDATE OR DELETE ON public.department
  FOR EACH ROW EXECUTE FUNCTION public.stab13_department_guard();

-- ─── 2. Who may change a person's department, job title, territory ──
CREATE OR REPLACE FUNCTION public.guard_user_profile_update() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  actor_role TEXT;
BEGIN
  -- Server code (service key) and the token hook: checked in the app.
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  actor_role := public.current_profile_role();

  IF NEW.role IS DISTINCT FROM OLD.role
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    IF actor_role IS DISTINCT FROM 'admin' THEN
      RAISE EXCEPTION 'Only an admin can change a user''s role or company'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
    IF NOT (actor_role = 'admin'
            OR (actor_role = 'manager' AND OLD.role = 'dealer')) THEN
      RAISE EXCEPTION 'Only an admin can activate or deactivate this user'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- STAB-13: department, job title, territory — owner, or a manager for a team member.
  IF NEW.department IS DISTINCT FROM OLD.department
     OR NEW.job_title IS DISTINCT FROM OLD.job_title
     OR NEW.territory IS DISTINCT FROM OLD.territory THEN
    IF NOT (actor_role = 'admin' OR (actor_role = 'manager' AND OLD.role = 'sales_engineer')) THEN
      RAISE EXCEPTION 'Only an owner or manager can change department, job title or territory'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.department IS DISTINCT FROM OLD.department AND NEW.department IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM department d WHERE d.tenant_id = NEW.tenant_id AND d.key = NEW.department AND d.is_active) THEN
      RAISE EXCEPTION 'Choose one of the company''s departments' USING ERRCODE = '22023';
    END IF;
  END IF;

  RETURN NEW;
END $$;

-- ─── 3. Always one active owner ─────────────────────────────────────
CREATE OR REPLACE FUNCTION public.stab13_keep_an_owner()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF OLD.role = 'admin' AND OLD.is_active
     AND (TG_OP = 'DELETE' OR NEW.role IS DISTINCT FROM 'admin' OR NOT NEW.is_active OR NEW.tenant_id <> OLD.tenant_id)
     AND NOT EXISTS (SELECT 1 FROM user_profile u WHERE u.tenant_id = OLD.tenant_id AND u.id <> OLD.id
                       AND u.role = 'admin' AND u.is_active) THEN
    RAISE EXCEPTION 'A company needs at least one active owner — make someone else an owner first' USING ERRCODE = '23514';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
DROP TRIGGER IF EXISTS trg_keep_an_owner ON public.user_profile;
CREATE TRIGGER trg_keep_an_owner BEFORE UPDATE OF role, is_active, tenant_id OR DELETE ON public.user_profile
  FOR EACH ROW EXECUTE FUNCTION public.stab13_keep_an_owner();

-- ─── 4. What a person holds ─────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.stab13_holdings(p_user UUID)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'projects', (SELECT count(*) FROM project WHERE owner_id = p_user AND deleted_at IS NULL),
    'stage_work', (SELECT count(*) FROM project_stage_work w JOIN project p ON p.id = w.project_id
                    WHERE w.responsible_id = p_user AND w.status IN ('not_started','in_progress','blocked','reopened') AND p.deleted_at IS NULL),
    'helping', (SELECT count(*) FROM project_stage_helper h JOIN project_stage_work w ON w.id = h.work_id
                 WHERE h.user_id = p_user AND w.status IN ('not_started','in_progress','blocked','reopened')),
    'tasks', (SELECT count(*) FROM task WHERE assignee_id = p_user AND NOT is_done AND deleted_at IS NULL AND type <> 'stage_work'),
    'leads', (SELECT count(*) FROM lead l LEFT JOIN lead_stage s ON s.id = l.current_stage_id
               WHERE l.owner_id = p_user AND l.deleted_at IS NULL AND NOT COALESCE(s.is_terminal, false)),
    'orders', (SELECT count(*) FROM sales_order o LEFT JOIN order_stage s ON s.id = o.current_stage_id
                WHERE o.owner_id = p_user AND o.deleted_at IS NULL AND NOT COALESCE(s.is_terminal, false)),
    'dispatches', (SELECT count(*) FROM dispatch d LEFT JOIN dispatch_stage s ON s.id = d.current_stage_id
                    WHERE d.owner_id = p_user AND d.deleted_at IS NULL AND COALESCE(s.stage_key, '') NOT IN ('closed','cancelled')),
    'complaints', (SELECT count(*) FROM complaint c LEFT JOIN complaint_stage s ON s.id = c.current_stage_id
                    WHERE c.assignee_id = p_user AND c.deleted_at IS NULL AND NOT COALESCE(s.is_terminal, false)),
    'vehicles', (SELECT count(*) FROM vehicle WHERE assigned_user_id = p_user AND deleted_at IS NULL),
    'warehouses', (SELECT count(*) FROM warehouse WHERE manager_id = p_user AND deleted_at IS NULL),
    'approval_rules', (SELECT COALESCE(jsonb_agg(DISTINCT ap.name), '[]'::jsonb) FROM approval_policy_step st
                        JOIN approval_policy ap ON ap.id = st.policy_id WHERE st.approver_user_id = p_user),
    'stage_defaults', (SELECT COALESCE(jsonb_agg(x.label), '[]'::jsonb) FROM (
        SELECT s.label FROM pipeline_stage s WHERE s.default_user_id = p_user AND s.is_active
        UNION ALL
        SELECT s.label || ' · ' || ss.label FROM pipeline_substage ss JOIN pipeline_stage s ON s.id = ss.pipeline_stage_id
         WHERE ss.default_user_id = p_user AND ss.is_active) x)
  )
$$;

-- ─── 5. Hand over and deactivate, in one step ───────────────────────
-- p_plan: {"projects": uuid|null, "stage_work": uuid|"project_owner"|null,
--          "tasks", "leads", "orders", "dispatches", "complaints": uuid|null}
-- null / missing = leave with the person (shows under Needs attention).
CREATE OR REPLACE FUNCTION public.stab13_deactivate(p_actor UUID, p_user UUID, p_plan JSONB DEFAULT '{}'::jsonb)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  actor user_profile; who user_profile; k TEXT; v TEXT; tgt UUID; n INT; res JSONB := '{}'::jsonb; r RECORD;
  v_note TEXT;
BEGIN
  SELECT * INTO actor FROM user_profile WHERE id = p_actor;
  SELECT * INTO who FROM user_profile WHERE id = p_user FOR UPDATE;
  IF actor.id IS NULL OR actor.role <> 'admin' OR NOT actor.is_active THEN
    RAISE EXCEPTION 'Only an owner can deactivate people' USING ERRCODE = '42501';
  END IF;
  IF who.id IS NULL OR who.tenant_id <> actor.tenant_id OR who.role = 'dealer' THEN
    RAISE EXCEPTION 'Person not found' USING ERRCODE = 'P0002';
  END IF;
  IF who.id = actor.id THEN RAISE EXCEPTION 'You can''t deactivate yourself' USING ERRCODE = '42501'; END IF;
  IF NOT who.is_active THEN RAISE EXCEPTION '% is already deactivated', who.full_name USING ERRCODE = '22023'; END IF;

  -- Every chosen person must be active, in this company, not a dealer, not the person leaving.
  FOR k, v IN SELECT key, value #>> '{}' FROM jsonb_each(COALESCE(p_plan, '{}'::jsonb)) LOOP
    IF k NOT IN ('projects','stage_work','tasks','leads','orders','dispatches','complaints') THEN
      RAISE EXCEPTION 'Unknown handover kind %', k USING ERRCODE = '22023';
    END IF;
    CONTINUE WHEN v IS NULL OR (k = 'stage_work' AND v = 'project_owner');
    IF NOT EXISTS (SELECT 1 FROM user_profile u WHERE u.id = v::uuid AND u.tenant_id = who.tenant_id
                     AND u.is_active AND u.role <> 'dealer' AND u.id <> who.id) THEN
      RAISE EXCEPTION 'Choose an active person in the company to take the %', replace(k, '_', ' ') USING ERRCODE = '22023';
    END IF;
  END LOOP;
  v_note := 'Handover: ' || who.full_name || ' was deactivated';

  -- Projects first, so "back to each project's owner" sees the new owners.
  tgt := NULLIF(p_plan->>'projects', '')::uuid;
  IF tgt IS NOT NULL THEN
    UPDATE project SET owner_id = tgt, updated_by = p_actor, updated_at = now()
     WHERE owner_id = p_user AND deleted_at IS NULL;
    GET DIAGNOSTICS n = ROW_COUNT; res := res || jsonb_build_object('projects', n);
  END IF;

  -- Stage work: reassigned through stab12_act so tasks, history and notices follow.
  IF NULLIF(p_plan->>'stage_work', '') IS NOT NULL THEN
    n := 0;
    FOR r IN SELECT w.id, p.owner_id FROM project_stage_work w JOIN project p ON p.id = w.project_id
              WHERE w.responsible_id = p_user AND w.status IN ('not_started','in_progress','blocked','reopened')
                AND p.deleted_at IS NULL LOOP
      tgt := CASE WHEN p_plan->>'stage_work' = 'project_owner' THEN r.owner_id ELSE (p_plan->>'stage_work')::uuid END;
      CONTINUE WHEN tgt IS NULL OR tgt = p_user
        OR NOT EXISTS (SELECT 1 FROM user_profile u WHERE u.id = tgt AND u.is_active AND u.role <> 'dealer');
      PERFORM stab12_act(p_actor, r.id, 'assign', jsonb_build_object('user_id', tgt, 'note', v_note));
      n := n + 1;
    END LOOP;
    res := res || jsonb_build_object('stage_work', n);
  END IF;

  -- Helper places always end (logged in the stage history).
  n := 0;
  FOR r IN SELECT h.work_id FROM project_stage_helper h WHERE h.user_id = p_user LOOP
    PERFORM stab12_act(p_actor, r.work_id, 'helper_remove', jsonb_build_object('user_id', p_user));
    n := n + 1;
  END LOOP;
  IF n > 0 THEN res := res || jsonb_build_object('helping', n); END IF;

  -- Open tasks (stage tasks follow their stage work above).
  tgt := NULLIF(p_plan->>'tasks', '')::uuid;
  IF tgt IS NOT NULL THEN
    UPDATE task SET assignee_id = tgt, updated_at = now()
     WHERE assignee_id = p_user AND NOT is_done AND deleted_at IS NULL AND type <> 'stage_work';
    GET DIAGNOSTICS n = ROW_COUNT; res := res || jsonb_build_object('tasks', n);
  END IF;

  tgt := NULLIF(p_plan->>'leads', '')::uuid;
  IF tgt IS NOT NULL THEN
    UPDATE lead l SET owner_id = tgt, updated_at = now()
     WHERE l.owner_id = p_user AND l.deleted_at IS NULL
       AND NOT COALESCE((SELECT s.is_terminal FROM lead_stage s WHERE s.id = l.current_stage_id), false);
    GET DIAGNOSTICS n = ROW_COUNT; res := res || jsonb_build_object('leads', n);
  END IF;

  tgt := NULLIF(p_plan->>'orders', '')::uuid;
  IF tgt IS NOT NULL THEN
    UPDATE sales_order o SET owner_id = tgt, updated_at = now()
     WHERE o.owner_id = p_user AND o.deleted_at IS NULL
       AND NOT COALESCE((SELECT s.is_terminal FROM order_stage s WHERE s.id = o.current_stage_id), false);
    GET DIAGNOSTICS n = ROW_COUNT; res := res || jsonb_build_object('orders', n);
  END IF;

  tgt := NULLIF(p_plan->>'dispatches', '')::uuid;
  IF tgt IS NOT NULL THEN
    UPDATE dispatch d SET owner_id = tgt, updated_at = now()
     WHERE d.owner_id = p_user AND d.deleted_at IS NULL
       AND COALESCE((SELECT s.stage_key FROM dispatch_stage s WHERE s.id = d.current_stage_id), '') NOT IN ('closed','cancelled');
    GET DIAGNOSTICS n = ROW_COUNT; res := res || jsonb_build_object('dispatches', n);
  END IF;

  tgt := NULLIF(p_plan->>'complaints', '')::uuid;
  IF tgt IS NOT NULL THEN
    UPDATE complaint c SET assignee_id = tgt, assigned_at = now(), assigned_by = p_actor, updated_at = now()
     WHERE c.assignee_id = p_user AND c.deleted_at IS NULL
       AND NOT COALESCE((SELECT s.is_terminal FROM complaint_stage s WHERE s.id = c.current_stage_id), false);
    GET DIAGNOSTICS n = ROW_COUNT; res := res || jsonb_build_object('complaints', n);
  END IF;

  UPDATE vehicle SET assigned_user_id = NULL WHERE assigned_user_id = p_user AND deleted_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT; IF n > 0 THEN res := res || jsonb_build_object('vehicles', n); END IF;
  UPDATE warehouse SET manager_id = NULL WHERE manager_id = p_user AND deleted_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT; IF n > 0 THEN res := res || jsonb_build_object('warehouses', n); END IF;

  UPDATE user_profile SET is_active = false, updated_at = now() WHERE id = p_user;   -- last-owner rule applies
  PERFORM end_user_sessions(p_user);

  INSERT INTO audit_log (tenant_id, entity_type, entity_id, action, actor_id, actor_role, old_value, new_value)
  VALUES (who.tenant_id, 'user_profile', p_user, 'user_deactivated', p_actor, 'admin',
          jsonb_build_object('is_active', true, 'holdings', stab13_holdings(p_user)),
          jsonb_build_object('is_active', false, 'plan', p_plan, 'moved', res));
  RETURN res;
END $$;

-- Login email + whether the person has ever signed in (Team page). Server only.
CREATE OR REPLACE FUNCTION public.stab13_login_status(p_ids UUID[])
RETURNS TABLE (id UUID, email TEXT, last_sign_in_at TIMESTAMPTZ, invited_at TIMESTAMPTZ)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, auth AS $$
  SELECT u.id, u.email::text, u.last_sign_in_at, COALESCE(u.invited_at, u.created_at)
    FROM auth.users u WHERE u.id = ANY(p_ids)
$$;

DO $$
DECLARE f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY['stab13_holdings(uuid)', 'stab13_deactivate(uuid, uuid, jsonb)', 'stab13_login_status(uuid[])'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;

-- ─── 6. Existing companies: departments their people already have ───
-- The six original departments keep the menus the sidebar gave them.
WITH std(key, name, menu, ord) AS (VALUES
  ('management', 'Management', ARRAY['/owner','/leads','/firms','/dealers','/projects','/quotes','/orders','/procurement','/inventory','/warehouses','/dispatches','/field','/field/team/attendance','/complaints','/amc','/invoices','/collections','/finance','/approvals','/admin'], 10),
  ('projects', 'Projects', ARRAY['/leads','/firms','/dealers','/projects','/quotes','/orders','/procurement','/inventory','/dispatches','/field','/field/team/attendance','/approvals'], 20),
  ('field_sales', 'Field sales', ARRAY['/leads','/firms','/dealers','/projects','/quotes','/field','/complaints'], 30),
  ('procurement', 'Procurement', ARRAY['/dealers','/procurement','/inventory','/warehouses','/dispatches','/approvals'], 40),
  ('accounts', 'Accounts', ARRAY['/firms','/dealers','/orders','/procurement','/invoices','/collections','/finance','/approvals'], 50),
  ('service', 'Service', ARRAY['/dealers','/projects','/field','/complaints','/amc'], 60)
), used AS (
  SELECT DISTINCT tenant_id, department AS key FROM user_profile WHERE department IS NOT NULL AND role <> 'dealer'
  UNION SELECT DISTINCT tenant_id, default_department FROM pipeline_stage WHERE default_department IS NOT NULL AND tenant_id IS NOT NULL
  UNION SELECT DISTINCT tenant_id, default_department FROM pipeline_substage WHERE default_department IS NOT NULL AND tenant_id IS NOT NULL
)
INSERT INTO department (tenant_id, key, name, sort_order, menu)
SELECT u.tenant_id, u.key,
       COALESCE(std.name, initcap(replace(u.key, '_', ' '))),
       COALESCE(std.ord, 100),
       std.menu
  FROM used u LEFT JOIN std ON std.key = u.key
 WHERE u.key ~ '^[a-z0-9_]{2,40}$'
ON CONFLICT (tenant_id, key) DO NOTHING;

COMMIT;

NOTIFY pgrst, 'reload schema';
