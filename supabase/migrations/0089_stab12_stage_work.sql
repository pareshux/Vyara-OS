-- Capability: Revenue (projects) + Platform (pipelines, tasks) — STAB-12
--
-- Stage people, work status, sub-stage editing and stage history.
-- Edge cases agreed in the STAB-12 doc (15 Dec 2026).
--
-- Before: a project had only a current stage. Sub-stages were read-only
-- signals; nobody was assigned per stage; there was no per-stage status;
-- the only history was the stage move itself.
--
-- After:
--   * pipeline_stage / pipeline_substage carry default people (project
--     owner, a named person, or a department), and a stage says whether its
--     sub-stages run in order and what happens if the project leaves with
--     sub-stages open (block / remind / none).
--   * pipeline_substage: is_active (retire) and is_auto (worked out from
--     orders/dispatch/invoices — quote, order, reserve_stock, ready, dispatch
--     — nobody sets those by hand).
--   * project_stage_work — one row per project × stage (and × worked
--     sub-stage): status (not_started, in_progress, blocked, done, skipped,
--     reopened), one responsible person (or a department waiting for someone
--     to take it), block reason/date, timings, version for "changed a moment
--     ago" checks.
--   * project_stage_helper — helpers on a stage.
--   * project_stage_event — append-only history with names as they were.
--   * A trigger on project opens the stage's work (and its worked
--     sub-stages) when a project arrives, marks jumped-over stages Skipped,
--     flags later work "before rework" when a project moves back, finishes a
--     final stage, and closes tasks for stages the project has left.
--   * stab12_act() — the one place status, people, helpers, notes and
--     corrections change; server code only (service role), after the app has
--     checked the stage's checks. Permissions are checked again inside.
--   * One open 'stage_work' task per person per stage, never duplicated.
--   * Files uploaded to a stage and completed site visits on a project land
--     in that stage's history.
--   * Existing projects: current stage In progress under the project owner;
--     earlier stages in their history Done "before stage tracking"; no tasks
--     created; dealer-portal projects left out.

BEGIN;

-- ─── 1. Setup columns ───────────────────────────────────────────────
ALTER TABLE public.pipeline_stage
  ADD COLUMN IF NOT EXISTS substages_in_order BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS substage_rule TEXT NOT NULL DEFAULT 'remind',
  ADD COLUMN IF NOT EXISTS default_mode TEXT NOT NULL DEFAULT 'project_owner',
  ADD COLUMN IF NOT EXISTS default_user_id UUID REFERENCES public.user_profile(id),
  ADD COLUMN IF NOT EXISTS default_department TEXT;
ALTER TABLE public.pipeline_substage
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS is_auto BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS default_mode TEXT NOT NULL DEFAULT 'stage',   -- 'stage' = same people as its stage
  ADD COLUMN IF NOT EXISTS default_user_id UUID REFERENCES public.user_profile(id),
  ADD COLUMN IF NOT EXISTS default_department TEXT;

ALTER TABLE public.pipeline_stage DROP CONSTRAINT IF EXISTS pipeline_stage_substage_rule_chk;
ALTER TABLE public.pipeline_stage ADD CONSTRAINT pipeline_stage_substage_rule_chk CHECK (substage_rule IN ('block','remind','none'));
ALTER TABLE public.pipeline_stage DROP CONSTRAINT IF EXISTS pipeline_stage_default_people_chk;
ALTER TABLE public.pipeline_stage ADD CONSTRAINT pipeline_stage_default_people_chk CHECK (
  (default_mode = 'project_owner')
  OR (default_mode = 'user' AND default_user_id IS NOT NULL)
  OR (default_mode = 'department' AND default_department IS NOT NULL));
ALTER TABLE public.pipeline_substage DROP CONSTRAINT IF EXISTS pipeline_substage_default_people_chk;
ALTER TABLE public.pipeline_substage ADD CONSTRAINT pipeline_substage_default_people_chk CHECK (
  (default_mode IN ('stage','project_owner'))
  OR (default_mode = 'user' AND default_user_id IS NOT NULL)
  OR (default_mode = 'department' AND default_department IS NOT NULL));

UPDATE public.pipeline_substage
   SET is_auto = substage_key IN ('quote','order','reserve_stock','ready','dispatch');

-- ─── 2. Work, helpers, history ──────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.project_stage_work (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            UUID NOT NULL REFERENCES public.tenant(id),
  project_id           UUID NOT NULL REFERENCES public.project(id) ON DELETE CASCADE,
  pipeline_stage_id    UUID NOT NULL REFERENCES public.pipeline_stage(id),
  pipeline_substage_id UUID REFERENCES public.pipeline_substage(id),
  status               TEXT NOT NULL DEFAULT 'not_started'
                       CHECK (status IN ('not_started','in_progress','blocked','done','skipped','reopened')),
  responsible_id       UUID REFERENCES public.user_profile(id),
  department           TEXT,               -- waiting for someone in this department to take it
  block_reason         TEXT CHECK (block_reason IN ('customer','material','drawings','payment','other')),
  block_note           TEXT,
  blocked_since        TIMESTAMPTZ,
  blocked_until        DATE,
  blocked_minutes      INT NOT NULL DEFAULT 0,
  arrived_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at           TIMESTAMPTZ,
  done_at              TIMESTAMPTZ,
  done_by              UUID REFERENCES public.user_profile(id),
  before_tracking      BOOLEAN NOT NULL DEFAULT false,
  before_rework        BOOLEAN NOT NULL DEFAULT false,
  overdue_notified_at  TIMESTAMPTZ,
  manager_notified_at  TIMESTAMPTZ,
  version              INT NOT NULL DEFAULT 1,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status <> 'blocked' OR (block_reason IS NOT NULL AND blocked_since IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS project_stage_work_one
  ON public.project_stage_work (project_id, pipeline_stage_id, COALESCE(pipeline_substage_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE INDEX IF NOT EXISTS project_stage_work_people ON public.project_stage_work (tenant_id, responsible_id) WHERE status IN ('not_started','in_progress','blocked','reopened');
CREATE INDEX IF NOT EXISTS project_stage_work_open ON public.project_stage_work (tenant_id, status);

CREATE TABLE IF NOT EXISTS public.project_stage_helper (
  work_id   UUID NOT NULL REFERENCES public.project_stage_work(id) ON DELETE CASCADE,
  user_id   UUID NOT NULL REFERENCES public.user_profile(id),
  tenant_id UUID NOT NULL REFERENCES public.tenant(id),
  added_by  UUID,
  added_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (work_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.project_stage_event (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            UUID NOT NULL REFERENCES public.tenant(id),
  project_id           UUID NOT NULL REFERENCES public.project(id) ON DELETE CASCADE,
  work_id              UUID REFERENCES public.project_stage_work(id) ON DELETE CASCADE,
  pipeline_stage_id    UUID,
  pipeline_substage_id UUID,
  stage_label          TEXT,             -- names as they were at the time
  substage_label       TEXT,
  kind                 TEXT NOT NULL CHECK (kind IN ('arrived','status','assigned','helper_added','helper_removed',
                         'note','file','file_removed','visit','skipped','reopened','moved_pipeline','correction','tracking_started')),
  from_status          TEXT,
  to_status            TEXT,
  from_user_id         UUID,
  from_user_name       TEXT,
  to_user_id           UUID,
  to_user_name         TEXT,
  block_reason         TEXT,
  note                 TEXT,
  attachment_id        UUID,
  field_visit_id       UUID,
  corrects_event_id    UUID REFERENCES public.project_stage_event(id),
  client_ref           TEXT,             -- set by the phone's retry queue: the same action is applied once
  actor_id             UUID,
  actor_name           TEXT,
  occurred_at          TIMESTAMPTZ NOT NULL DEFAULT now(),   -- when it happened (offline: on the phone)
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()    -- when it reached the server
);
CREATE INDEX IF NOT EXISTS project_stage_event_project ON public.project_stage_event (project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS project_stage_event_work ON public.project_stage_event (work_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS project_stage_event_client_ref ON public.project_stage_event (work_id, client_ref) WHERE client_ref IS NOT NULL;

-- History is never edited; only removed with its project.
CREATE OR REPLACE FUNCTION public.stab12_event_immutable()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'Stage history can''t be changed — add a correction instead' USING ERRCODE = '42501';
END $$;
DROP TRIGGER IF EXISTS trg_stage_event_immutable ON public.project_stage_event;
CREATE TRIGGER trg_stage_event_immutable BEFORE UPDATE OR DELETE ON public.project_stage_event
  FOR EACH ROW EXECUTE FUNCTION public.stab12_event_immutable();

-- Read: the whole company. Write: only the functions below (no write policies).
ALTER TABLE public.project_stage_work   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_stage_helper ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_stage_event  ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS stage_work_read ON public.project_stage_work;
CREATE POLICY stage_work_read ON public.project_stage_work FOR SELECT USING (tenant_id = current_tenant_id());
DROP POLICY IF EXISTS stage_helper_read ON public.project_stage_helper;
CREATE POLICY stage_helper_read ON public.project_stage_helper FOR SELECT USING (tenant_id = current_tenant_id());
DROP POLICY IF EXISTS stage_event_read ON public.project_stage_event;
CREATE POLICY stage_event_read ON public.project_stage_event FOR SELECT USING (tenant_id = current_tenant_id());
REVOKE ALL ON public.project_stage_work, public.project_stage_helper, public.project_stage_event FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.project_stage_work, public.project_stage_helper, public.project_stage_event FROM authenticated;
GRANT SELECT ON public.project_stage_work, public.project_stage_helper, public.project_stage_event TO authenticated;
SELECT stab_dealer_lockout('project_stage_work');
SELECT stab_dealer_lockout('project_stage_helper');
SELECT stab_dealer_lockout('project_stage_event');

-- Sub-stage guards: key and stage fixed; a used sub-stage can't be deleted.
CREATE OR REPLACE FUNCTION public.stab12_substage_guard()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.pipeline_stage_id <> OLD.pipeline_stage_id OR NEW.substage_key <> OLD.substage_key THEN
      RAISE EXCEPTION 'A sub-stage''s stage and key can''t be changed — add a new one instead' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM project_stage_work WHERE pipeline_substage_id = OLD.id) THEN
    RAISE EXCEPTION 'Sub-stage "%" has been used by projects — retire it instead of deleting', OLD.label USING ERRCODE = '23503';
  END IF;
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS trg_substage_guard ON public.pipeline_substage;
CREATE TRIGGER trg_substage_guard BEFORE UPDATE OR DELETE ON public.pipeline_substage
  FOR EACH ROW EXECUTE FUNCTION public.stab12_substage_guard();

-- ─── 3. Task type ───────────────────────────────────────────────────
INSERT INTO public.task_type_master (tenant_id, code, label, category, is_active, sort_order)
SELECT NULL, 'stage_work', 'Stage work', 'system', true, 200
WHERE NOT EXISTS (SELECT 1 FROM public.task_type_master WHERE tenant_id IS NULL AND code = 'stage_work');

-- One open stage task per person per stage.
CREATE UNIQUE INDEX IF NOT EXISTS task_stage_work_one_open
  ON public.task (source_entity_id, assignee_id)
  WHERE type = 'stage_work' AND is_done = false AND deleted_at IS NULL;

-- ─── 4. Helpers ─────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.stab12_name(p_user UUID)
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT full_name FROM user_profile WHERE id = p_user
$$;

-- Who works a stage: OUT responsible, department (one of the two).
CREATE OR REPLACE FUNCTION public.stab12_people(p_project UUID, p_stage UUID, p_sub UUID,
  OUT responsible UUID, OUT department TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_column
DECLARE
  v_mode TEXT; v_user UUID; v_dept TEXT; v_owner UUID; v_tenant UUID; v_name TEXT;
BEGIN
  SELECT owner_id, tenant_id, name INTO v_owner, v_tenant, v_name FROM project WHERE id = p_project;
  IF p_sub IS NOT NULL THEN
    SELECT default_mode, default_user_id, default_department INTO v_mode, v_user, v_dept FROM pipeline_substage WHERE id = p_sub;
  END IF;
  IF p_sub IS NULL OR v_mode = 'stage' THEN
    SELECT default_mode, default_user_id, default_department INTO v_mode, v_user, v_dept FROM pipeline_stage WHERE id = p_stage;
  END IF;
  IF v_mode = 'user' AND EXISTS (SELECT 1 FROM user_profile WHERE id = v_user AND is_active AND tenant_id = v_tenant AND role <> 'dealer') THEN
    responsible := v_user; RETURN;
  END IF;
  IF v_mode = 'department' THEN
    IF EXISTS (SELECT 1 FROM user_profile WHERE tenant_id = v_tenant AND is_active AND role <> 'dealer' AND department = v_dept) THEN
      department := v_dept; RETURN;
    END IF;
    IF v_owner IS NOT NULL THEN
      INSERT INTO notification (tenant_id, user_id, type, title, body, project_id, entity_type, entity_id)
      VALUES (v_tenant, v_owner, 'stage_work', 'Nobody in ' || v_dept || ' to take a stage',
              v_name || ': the stage went to you because nobody active is in ' || v_dept || '.', p_project, 'project', p_project);
    END IF;
  END IF;
  responsible := v_owner;
END $$;

CREATE OR REPLACE FUNCTION public.stab12_log(p_work UUID, p_kind TEXT, p_actor UUID, p JSONB DEFAULT '{}'::jsonb)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  w project_stage_work; v_id UUID;
BEGIN
  SELECT * INTO w FROM project_stage_work WHERE id = p_work;
  INSERT INTO project_stage_event (tenant_id, project_id, work_id, pipeline_stage_id, pipeline_substage_id,
    stage_label, substage_label, kind, from_status, to_status, from_user_id, from_user_name, to_user_id, to_user_name,
    block_reason, note, attachment_id, field_visit_id, corrects_event_id, actor_id, actor_name, occurred_at, client_ref)
  VALUES (w.tenant_id, w.project_id, w.id, w.pipeline_stage_id, w.pipeline_substage_id,
    (SELECT label FROM pipeline_stage WHERE id = w.pipeline_stage_id),
    (SELECT label FROM pipeline_substage WHERE id = w.pipeline_substage_id),
    p_kind, p->>'from_status', p->>'to_status',
    NULLIF(p->>'from_user','')::uuid, stab12_name(NULLIF(p->>'from_user','')::uuid),
    NULLIF(p->>'to_user','')::uuid, stab12_name(NULLIF(p->>'to_user','')::uuid),
    p->>'block_reason', p->>'note', NULLIF(p->>'attachment_id','')::uuid, NULLIF(p->>'field_visit_id','')::uuid,
    NULLIF(p->>'corrects','')::uuid, p_actor, stab12_name(p_actor),
    LEAST(COALESCE(NULLIF(p->>'occurred_at','')::timestamptz, now()), now()), NULLIF(p->>'client_ref',''))
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.stab12_notify(p_work UUID, p_user UUID, p_title TEXT, p_body TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE w project_stage_work;
BEGIN
  IF p_user IS NULL THEN RETURN; END IF;
  SELECT * INTO w FROM project_stage_work WHERE id = p_work;
  INSERT INTO notification (tenant_id, user_id, type, title, body, project_id, entity_type, entity_id)
  VALUES (w.tenant_id, p_user, 'stage_work', p_title, p_body, w.project_id, 'project', w.project_id);
END $$;

-- "<Stage> · <Sub-stage> — <Project>"
CREATE OR REPLACE FUNCTION public.stab12_title(p_work UUID)
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.label || COALESCE(' · ' || ss.label, '') || ' — ' || p.name
    FROM project_stage_work w JOIN pipeline_stage s ON s.id = w.pipeline_stage_id
    JOIN project p ON p.id = w.project_id
    LEFT JOIN pipeline_substage ss ON ss.id = w.pipeline_substage_id
   WHERE w.id = p_work
$$;

CREATE OR REPLACE FUNCTION public.stab12_open_task(p_work UUID, p_assignee UUID, p_actor UUID, p_notify BOOLEAN DEFAULT true)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  w project_stage_work; v_sla INT; v_title TEXT;
BEGIN
  IF p_assignee IS NULL THEN RETURN; END IF;
  SELECT * INTO w FROM project_stage_work WHERE id = p_work;
  IF EXISTS (SELECT 1 FROM task WHERE source_entity_id = p_work AND assignee_id = p_assignee
               AND type = 'stage_work' AND NOT is_done AND deleted_at IS NULL) THEN RETURN; END IF;
  SELECT COALESCE(ss.sla_days, s.sla_days) INTO v_sla FROM pipeline_stage s
    LEFT JOIN pipeline_substage ss ON ss.id = w.pipeline_substage_id WHERE s.id = w.pipeline_stage_id;
  v_title := stab12_title(p_work);
  INSERT INTO task (tenant_id, project_id, type, title, due_at, priority, is_done, assignee_id, created_by_id,
                    source_entity_type, source_entity_id)
  VALUES (w.tenant_id, w.project_id, 'stage_work', v_title,
          CASE WHEN v_sla IS NOT NULL THEN w.arrived_at + make_interval(days => v_sla) END,
          'medium', false, p_assignee, p_actor, 'project_stage_work', p_work)
  ON CONFLICT DO NOTHING;
  IF p_notify AND p_assignee IS DISTINCT FROM p_actor THEN
    PERFORM stab12_notify(p_work, p_assignee, 'Stage for you: ' || v_title, 'You are responsible for this stage.');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.stab12_close_tasks(p_work UUID, p_except UUID DEFAULT NULL)
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE task SET is_done = true, done_at = now(), updated_at = now()
   WHERE source_entity_id = p_work AND type = 'stage_work' AND NOT is_done AND deleted_at IS NULL
     AND (p_except IS NULL OR assignee_id <> p_except)
$$;

-- Open (or reopen) the work for a stage / worked sub-stage.
CREATE OR REPLACE FUNCTION public.stab12_open_work(p_project UUID, p_stage UUID, p_sub UUID, p_actor UUID)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  w project_stage_work; ppl RECORD; v_id UUID; v_tenant UUID; v_owner UUID; r RECORD;
BEGIN
  SELECT tenant_id, owner_id INTO v_tenant, v_owner FROM project WHERE id = p_project;
  SELECT * INTO w FROM project_stage_work
   WHERE project_id = p_project AND pipeline_stage_id = p_stage AND pipeline_substage_id IS NOT DISTINCT FROM p_sub;
  IF FOUND THEN
    IF w.status IN ('done','skipped') THEN
      UPDATE project_stage_work SET status = 'reopened', arrived_at = now(), done_at = NULL, done_by = NULL,
             before_rework = false, overdue_notified_at = NULL, manager_notified_at = NULL,
             version = version + 1, updated_at = now()
       WHERE id = w.id;
      PERFORM stab12_log(w.id, 'reopened', p_actor, jsonb_build_object('from_status', w.status, 'to_status', 'reopened'));
    END IF;
    PERFORM stab12_open_task(w.id, COALESCE(w.responsible_id, CASE WHEN w.department IS NULL THEN v_owner END), p_actor);
    RETURN w.id;
  END IF;

  ppl := stab12_people(p_project, p_stage, p_sub);
  INSERT INTO project_stage_work (tenant_id, project_id, pipeline_stage_id, pipeline_substage_id, status, responsible_id, department)
  VALUES (v_tenant, p_project, p_stage, p_sub, 'not_started', ppl.responsible, ppl.department)
  RETURNING id INTO v_id;
  PERFORM stab12_log(v_id, 'arrived', p_actor, jsonb_build_object('to_status', 'not_started', 'to_user', ppl.responsible,
    'note', CASE WHEN ppl.department IS NOT NULL THEN 'Waiting for someone in ' || ppl.department || ' to take it' END));
  IF ppl.responsible IS NOT NULL THEN
    -- One "Stage for you" per arrival: a sub-stage going to the same person
    -- as its stage gets a task but no second notification.
    PERFORM stab12_open_task(v_id, ppl.responsible, p_actor,
      p_sub IS NULL OR NOT EXISTS (SELECT 1 FROM project_stage_work m WHERE m.project_id = p_project
        AND m.pipeline_stage_id = p_stage AND m.pipeline_substage_id IS NULL AND m.responsible_id = ppl.responsible));
  ELSE
    FOR r IN SELECT id FROM user_profile WHERE tenant_id = v_tenant AND is_active AND role <> 'dealer' AND department = ppl.department
               AND (p_sub IS NULL OR NOT EXISTS (SELECT 1 FROM project_stage_work m WHERE m.project_id = p_project
                    AND m.pipeline_stage_id = p_stage AND m.pipeline_substage_id IS NULL AND m.department = ppl.department)) LOOP
      PERFORM stab12_notify(v_id, r.id, 'Stage to take: ' || stab12_title(v_id), 'Anyone in ' || ppl.department || ' can take this stage.');
    END LOOP;
  END IF;
  RETURN v_id;
END $$;

-- ─── 5. Project moves ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.stab12_on_project_move()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_actor UUID := COALESCE(auth.uid(), NEW.updated_by, NEW.created_by, NEW.owner_id);
  new_st pipeline_stage; old_st pipeline_stage; r RECORD; v_id UUID;
BEGIN
  -- Archived: nobody is chased for its stages.
  IF TG_OP = 'UPDATE' AND NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
    FOR r IN SELECT id FROM project_stage_work WHERE project_id = NEW.id LOOP PERFORM stab12_close_tasks(r.id); END LOOP;
    RETURN NEW;
  END IF;
  IF NEW.current_stage_id IS NULL OR NEW.segment = 'dealer' OR NEW.deleted_at IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.current_stage_id IS NOT DISTINCT FROM OLD.current_stage_id THEN RETURN NEW; END IF;

  SELECT * INTO new_st FROM pipeline_stage WHERE id = NEW.current_stage_id;

  IF TG_OP = 'UPDATE' AND OLD.current_stage_id IS NOT NULL THEN
    SELECT * INTO old_st FROM pipeline_stage WHERE id = OLD.current_stage_id;
    -- Stages left behind: close their tasks.
    FOR r IN SELECT id FROM project_stage_work WHERE project_id = NEW.id AND pipeline_stage_id <> NEW.current_stage_id LOOP
      PERFORM stab12_close_tasks(r.id);
    END LOOP;
    IF old_st.segment IS DISTINCT FROM new_st.segment THEN
      FOR r IN SELECT id FROM project_stage_work WHERE project_id = NEW.id AND pipeline_stage_id = OLD.current_stage_id
                 AND status NOT IN ('done','skipped') LOOP
        PERFORM stab12_log(r.id, 'moved_pipeline', v_actor, jsonb_build_object('note', 'Project moved to another pipeline'));
      END LOOP;
    ELSIF new_st.order_index > old_st.order_index THEN
      -- Jumped over: Skipped (never invented for stages that already have work).
      FOR r IN SELECT s.id FROM pipeline_stage s
                WHERE s.segment = new_st.segment AND s.tenant_id IS NOT DISTINCT FROM new_st.tenant_id
                  AND s.is_active AND s.stage_key <> 'lost'
                  AND s.order_index > old_st.order_index AND s.order_index < new_st.order_index LOOP
        SELECT id INTO v_id FROM project_stage_work WHERE project_id = NEW.id AND pipeline_stage_id = r.id AND pipeline_substage_id IS NULL;
        IF v_id IS NULL THEN
          INSERT INTO project_stage_work (tenant_id, project_id, pipeline_stage_id, status)
          VALUES (NEW.tenant_id, NEW.id, r.id, 'skipped') RETURNING id INTO v_id;
          PERFORM stab12_log(v_id, 'skipped', v_actor, jsonb_build_object('to_status', 'skipped'));
        ELSIF EXISTS (SELECT 1 FROM project_stage_work WHERE id = v_id AND status IN ('not_started','reopened')) THEN
          UPDATE project_stage_work SET status = 'skipped', version = version + 1, updated_at = now() WHERE id = v_id;
          PERFORM stab12_log(v_id, 'skipped', v_actor, jsonb_build_object('to_status', 'skipped'));
        END IF;
        v_id := NULL;
      END LOOP;
    ELSE
      -- Moved back: later work is kept, marked "before rework".
      UPDATE project_stage_work SET before_rework = true, updated_at = now()
       WHERE project_id = NEW.id AND pipeline_stage_id <> NEW.current_stage_id
         AND pipeline_stage_id IN (SELECT s.id FROM pipeline_stage s
                                    WHERE s.segment = new_st.segment AND s.tenant_id IS NOT DISTINCT FROM new_st.tenant_id
                                      AND s.order_index > new_st.order_index AND s.order_index <= old_st.order_index);
    END IF;
  END IF;

  IF new_st.is_terminal THEN
    -- A final stage: arriving finishes it; nothing left to chase.
    SELECT id INTO v_id FROM project_stage_work WHERE project_id = NEW.id AND pipeline_stage_id = new_st.id AND pipeline_substage_id IS NULL;
    IF v_id IS NULL THEN
      INSERT INTO project_stage_work (tenant_id, project_id, pipeline_stage_id, status, responsible_id, done_at, done_by)
      VALUES (NEW.tenant_id, NEW.id, new_st.id, 'done', NEW.owner_id, now(), v_actor) RETURNING id INTO v_id;
    ELSE
      UPDATE project_stage_work SET status = 'done', done_at = now(), done_by = v_actor, version = version + 1, updated_at = now() WHERE id = v_id;
    END IF;
    PERFORM stab12_log(v_id, 'arrived', v_actor, jsonb_build_object('to_status', 'done', 'note', 'Final stage reached'));
    FOR r IN SELECT id FROM project_stage_work WHERE project_id = NEW.id LOOP PERFORM stab12_close_tasks(r.id); END LOOP;
  ELSE
    PERFORM stab12_open_work(NEW.id, new_st.id, NULL, v_actor);
    FOR r IN SELECT id FROM pipeline_substage WHERE pipeline_stage_id = new_st.id AND is_active AND NOT is_auto ORDER BY order_index LOOP
      PERFORM stab12_open_work(NEW.id, new_st.id, r.id, v_actor);
    END LOOP;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_stage_work_on_move ON public.project;
CREATE TRIGGER trg_stage_work_on_move
  AFTER INSERT OR UPDATE OF current_stage_id, segment, deleted_at ON public.project
  FOR EACH ROW EXECUTE FUNCTION public.stab12_on_project_move();

-- ─── 6. The one place stage work changes ────────────────────────────
-- Called by server code (service role) after it has checked the stage's
-- checks; the actor is passed in and checked again here.
-- Raises 'STALE:<status>' when p_expected_version is out of date.
CREATE OR REPLACE FUNCTION public.stab12_act(p_actor UUID, p_work UUID, p_action TEXT, p_args JSONB DEFAULT '{}'::jsonb,
                                             p_expected_version INT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  w project_stage_work; pr project; prof user_profile; cur pipeline_stage; st pipeline_stage; sub pipeline_substage;
  is_mgr BOOLEAN; is_resp BOOLEAN; is_helper BOOLEAN; eff_resp UUID; moved BOOLEAN; closed BOOLEAN;
  v_new TEXT; v_note TEXT := NULLIF(btrim(p_args->>'note'), ''); v_reason TEXT; v_target UUID; v_open TEXT; v_ev project_stage_event;
  v_at TEXT := p_args->>'occurred_at';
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
    v_new := 'blocked';
    UPDATE project_stage_work SET status = v_new, block_reason = v_reason, block_note = v_note, blocked_since = now(),
           blocked_until = NULLIF(p_args->>'until','')::date, started_at = COALESCE(started_at, now()) WHERE id = w.id;
    IF pr.owner_id IS DISTINCT FROM p_actor THEN
      PERFORM stab12_notify(w.id, pr.owner_id, 'Blocked: ' || stab12_title(w.id),
        'Waiting for ' || v_reason || COALESCE(' — ' || v_note, '') || '.');
    END IF;
  WHEN 'unblock' THEN
    IF w.status <> 'blocked' THEN RAISE EXCEPTION 'This stage isn''t blocked' USING ERRCODE = '22023'; END IF;
    v_new := 'in_progress';
    UPDATE project_stage_work SET status = v_new,
           blocked_minutes = blocked_minutes + GREATEST(0, (extract(epoch FROM now() - blocked_since) / 60)::int),
           block_reason = NULL, block_note = NULL, blocked_since = NULL, blocked_until = NULL WHERE id = w.id;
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
    'client_ref', p_args->>'client_ref'));
  RETURN jsonb_build_object('status', v_new, 'version', w.version + 1);
END $$;

-- ─── 7. Files and site visits feed the history ──────────────────────
CREATE OR REPLACE FUNCTION public.stab12_on_attachment()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE w project_stage_work; pr project; v_work UUID;
BEGIN
  IF NEW.entity_type <> 'project' OR NOT (COALESCE(NEW.metadata, '{}'::jsonb) ? 'stage_work_id') THEN RETURN NEW; END IF;
  BEGIN v_work := (NEW.metadata->>'stage_work_id')::uuid; EXCEPTION WHEN others THEN RETURN NEW; END;
  SELECT * INTO w FROM project_stage_work WHERE id = v_work AND project_id = NEW.entity_id AND tenant_id = NEW.tenant_id;
  IF w.id IS NULL THEN RETURN NEW; END IF;
  PERFORM stab12_log(w.id, 'file', NEW.created_by, jsonb_build_object('attachment_id', NEW.id, 'note', NEW.title));
  -- First upload by someone on the stage starts the work.
  SELECT * INTO pr FROM project WHERE id = w.project_id;
  IF w.status IN ('not_started','reopened') AND pr.current_stage_id = w.pipeline_stage_id AND pr.deleted_at IS NULL
     AND (NEW.created_by = COALESCE(w.responsible_id, pr.owner_id)
          OR EXISTS (SELECT 1 FROM project_stage_helper WHERE work_id = w.id AND user_id = NEW.created_by)) THEN
    UPDATE project_stage_work SET status = 'in_progress', started_at = COALESCE(started_at, now()), version = version + 1, updated_at = now() WHERE id = w.id;
    PERFORM stab12_log(w.id, 'status', NEW.created_by, jsonb_build_object('from_status', w.status, 'to_status', 'in_progress', 'note', 'Started with a file'));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_stage_work_attachment ON public.attachment;
CREATE TRIGGER trg_stage_work_attachment AFTER INSERT ON public.attachment
  FOR EACH ROW EXECUTE FUNCTION public.stab12_on_attachment();

-- File removed: logged by the server (it knows who), through this.
CREATE OR REPLACE FUNCTION public.stab12_log_file_removed(p_actor UUID, p_attachment UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a attachment; w project_stage_work;
BEGIN
  SELECT * INTO a FROM attachment WHERE id = p_attachment;
  IF a.id IS NULL OR NOT (COALESCE(a.metadata, '{}'::jsonb) ? 'stage_work_id') THEN RETURN; END IF;
  SELECT * INTO w FROM project_stage_work WHERE id = (a.metadata->>'stage_work_id')::uuid AND project_id = a.entity_id;
  IF w.id IS NULL THEN RETURN; END IF;
  PERFORM stab12_log(w.id, 'file_removed', p_actor, jsonb_build_object('attachment_id', a.id, 'note', a.title));
END $$;

CREATE OR REPLACE FUNCTION public.stab12_on_visit_done()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_work UUID;
BEGIN
  IF NEW.project_id IS NULL OR NEW.state <> 'completed' OR OLD.state = 'completed' THEN RETURN NEW; END IF;
  SELECT w.id INTO v_work FROM project_stage_work w JOIN project p ON p.id = w.project_id
   WHERE w.project_id = NEW.project_id AND w.pipeline_stage_id = p.current_stage_id AND w.pipeline_substage_id IS NULL;
  IF v_work IS NOT NULL THEN
    PERFORM stab12_log(v_work, 'visit', NEW.user_id, jsonb_build_object('field_visit_id', NEW.id,
      'note', left(COALESCE(NULLIF(NEW.notes_text, ''), 'Site visit completed'), 500)));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_stage_work_visit ON public.field_visit;
CREATE TRIGGER trg_stage_work_visit AFTER UPDATE OF state ON public.field_visit
  FOR EACH ROW EXECUTE FUNCTION public.stab12_on_visit_done();

-- ─── 8. Daily: overdue once, then the project owner after 3 days ─────
CREATE OR REPLACE FUNCTION public.stab12_daily_check()
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r RECORD; n INT := 0; v_resp UUID;
BEGIN
  FOR r IN
    SELECT w.*, p.owner_id, COALESCE(ss.sla_days, s.sla_days) AS sla
      FROM project_stage_work w
      JOIN project p ON p.id = w.project_id AND p.deleted_at IS NULL AND p.current_stage_id = w.pipeline_stage_id
      JOIN pipeline_stage s ON s.id = w.pipeline_stage_id
      LEFT JOIN pipeline_substage ss ON ss.id = w.pipeline_substage_id
     WHERE w.status IN ('not_started','in_progress','reopened')       -- not while blocked
       AND COALESCE(ss.sla_days, s.sla_days) IS NOT NULL
       AND w.arrived_at + make_interval(days => COALESCE(ss.sla_days, s.sla_days)) < now()
     FOR UPDATE OF w SKIP LOCKED
  LOOP
    v_resp := COALESCE((SELECT id FROM user_profile WHERE id = r.responsible_id AND is_active), r.owner_id);
    IF r.overdue_notified_at IS NULL THEN
      PERFORM stab12_notify(r.id, v_resp, 'Overdue: ' || stab12_title(r.id), 'This stage is past its ' || r.sla || ' days.');
      UPDATE project_stage_work SET overdue_notified_at = now() WHERE id = r.id;
      n := n + 1;
    ELSIF r.manager_notified_at IS NULL AND r.overdue_notified_at < now() - interval '3 days' THEN
      PERFORM stab12_notify(r.id, r.owner_id, 'Still overdue: ' || stab12_title(r.id),
        'Overdue for more than 3 days' || COALESCE(' — with ' || stab12_name(v_resp), '') || '.');
      UPDATE project_stage_work SET manager_notified_at = now() WHERE id = r.id;
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;

-- Server-only functions.
DO $$
DECLARE f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'stab12_act(uuid, uuid, text, jsonb, integer)', 'stab12_log_file_removed(uuid, uuid)', 'stab12_daily_check()',
    'stab12_people(uuid, uuid, uuid)', 'stab12_log(uuid, text, uuid, jsonb)', 'stab12_notify(uuid, uuid, text, text)',
    'stab12_open_task(uuid, uuid, uuid, boolean)', 'stab12_close_tasks(uuid, uuid)', 'stab12_open_work(uuid, uuid, uuid, uuid)',
    'stab12_title(uuid)', 'stab12_name(uuid)']
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;

-- ─── 9. Existing projects ───────────────────────────────────────────
-- Current stage: In progress under the project owner (a final stage: Done).
INSERT INTO project_stage_work (tenant_id, project_id, pipeline_stage_id, status, responsible_id, arrived_at, started_at, done_at)
SELECT p.tenant_id, p.id, p.current_stage_id,
       CASE WHEN s.is_terminal THEN 'done' ELSE 'in_progress' END,
       p.owner_id,
       COALESCE((SELECT max(h.created_at) FROM project_stage_history h WHERE h.project_id = p.id AND h.to_stage_id = p.current_stage_id), p.created_at),
       COALESCE((SELECT max(h.created_at) FROM project_stage_history h WHERE h.project_id = p.id AND h.to_stage_id = p.current_stage_id), p.created_at),
       CASE WHEN s.is_terminal THEN COALESCE((SELECT max(h.created_at) FROM project_stage_history h WHERE h.project_id = p.id AND h.to_stage_id = p.current_stage_id), p.created_at) END
  FROM project p JOIN pipeline_stage s ON s.id = p.current_stage_id
 WHERE p.deleted_at IS NULL AND p.segment <> 'dealer'
ON CONFLICT DO NOTHING;

-- Earlier stages in their history: Done "before stage tracking".
INSERT INTO project_stage_work (tenant_id, project_id, pipeline_stage_id, status, responsible_id, arrived_at, done_at, before_tracking)
SELECT DISTINCT ON (p.id, s.id) p.tenant_id, p.id, s.id, 'done', NULL,
       COALESCE((SELECT min(h2.created_at) FROM project_stage_history h2 WHERE h2.project_id = p.id AND h2.to_stage_id = s.id), p.created_at),
       (SELECT max(h3.created_at) FROM project_stage_history h3 WHERE h3.project_id = p.id AND h3.from_stage_id = s.id),
       true
  FROM project p
  JOIN project_stage_history h ON h.project_id = p.id
  JOIN pipeline_stage s ON s.id IN (h.from_stage_id, h.to_stage_id)
 WHERE p.deleted_at IS NULL AND p.segment <> 'dealer'
   AND s.id <> p.current_stage_id AND s.segment = p.segment
ON CONFLICT DO NOTHING;

-- Worked sub-stages of the current stage: Not started under the project owner.
INSERT INTO project_stage_work (tenant_id, project_id, pipeline_stage_id, pipeline_substage_id, status, responsible_id)
SELECT p.tenant_id, p.id, p.current_stage_id, ss.id, 'not_started', p.owner_id
  FROM project p
  JOIN pipeline_stage s ON s.id = p.current_stage_id AND NOT s.is_terminal
  JOIN pipeline_substage ss ON ss.pipeline_stage_id = p.current_stage_id AND ss.is_active AND NOT ss.is_auto
 WHERE p.deleted_at IS NULL AND p.segment <> 'dealer'
ON CONFLICT DO NOTHING;

-- One history line per row so the panel explains where it came from.
INSERT INTO project_stage_event (tenant_id, project_id, work_id, pipeline_stage_id, pipeline_substage_id, stage_label, substage_label,
                                 kind, to_status, to_user_id, to_user_name, note, occurred_at)
SELECT w.tenant_id, w.project_id, w.id, w.pipeline_stage_id, w.pipeline_substage_id, s.label, ss.label,
       'tracking_started', w.status, w.responsible_id, (SELECT full_name FROM user_profile WHERE id = w.responsible_id),
       CASE WHEN w.before_tracking THEN 'Done before stage tracking' ELSE 'Stage tracking started' END, now()
  FROM project_stage_work w
  JOIN pipeline_stage s ON s.id = w.pipeline_stage_id
  LEFT JOIN pipeline_substage ss ON ss.id = w.pipeline_substage_id
 WHERE NOT EXISTS (SELECT 1 FROM project_stage_event e WHERE e.work_id = w.id);

COMMIT;

NOTIFY pgrst, 'reload schema';
