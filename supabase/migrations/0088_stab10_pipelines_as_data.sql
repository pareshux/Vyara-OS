-- Capability: Platform (pipelines + stages) — STAB-10 (PRJ-01, PRJ-02, PRJ-03; PLAT-026)
--
-- Before: the list of pipelines ("segments") was fixed in a CHECK on
-- project; the new-project form offered only Architect / Generic; the
-- Architect pipeline was one shared set of system stages, so no owner
-- could rename or reorder it; stages could only be deleted, never
-- retired.
--
-- After:
--   * pipeline — each company's own list of pipelines (key, name, order,
--     active). Projects must use one of the company's active pipelines
--     (or 'dealer', the dealer-portal system pipeline).
--   * Any shared system pipeline a company already uses is copied into
--     the company's own stages (with its sub-stages and gates) and its
--     projects and stage history move onto the copy. Shared stages left
--     unused afterwards are removed — except dealer/active.
--   * pipeline_stage.is_active — a retired stage stays on old projects
--     and in history but can't be moved into.
--   * Guards: a stage's company, pipeline and key never change once
--     made; a stage in use can't be deleted; a project only moves to an
--     active stage of its own pipeline.

BEGIN;

-- ─── 1. Pipelines ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.pipeline (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  key         TEXT NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]{1,39}$'),
  name        TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 80),
  description TEXT,
  sort_order  INT  NOT NULL DEFAULT 0,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by  UUID,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  UUID,
  UNIQUE (tenant_id, key)
);
ALTER TABLE public.pipeline ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS pipeline_read ON public.pipeline;
CREATE POLICY pipeline_read ON public.pipeline FOR SELECT USING (tenant_id = current_tenant_id());
DROP POLICY IF EXISTS pipeline_admin_insert ON public.pipeline;
CREATE POLICY pipeline_admin_insert ON public.pipeline FOR INSERT WITH CHECK (tenant_id = current_tenant_id() AND is_tenant_admin());
DROP POLICY IF EXISTS pipeline_admin_update ON public.pipeline;
CREATE POLICY pipeline_admin_update ON public.pipeline FOR UPDATE
  USING (tenant_id = current_tenant_id() AND is_tenant_admin())
  WITH CHECK (tenant_id = current_tenant_id() AND is_tenant_admin());
-- No delete policy: pipelines are retired (is_active = false), not deleted.
GRANT SELECT, INSERT, UPDATE ON public.pipeline TO authenticated;
SELECT stab_dealer_lockout('pipeline');

-- ─── 2. Retired stages ──────────────────────────────────────────────
ALTER TABLE public.pipeline_stage ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;

-- ─── 3. Give each company its own copy of shared pipelines it uses ──
CREATE TEMP TABLE stab10_use ON COMMIT DROP AS
SELECT DISTINCT p.tenant_id, s.segment
  FROM project p JOIN pipeline_stage s ON s.id = p.current_stage_id
 WHERE s.tenant_id IS NULL AND s.segment <> 'dealer'
UNION
SELECT DISTINCT p.tenant_id, s.segment
  FROM project_stage_history h
  JOIN project p ON p.id = h.project_id
  JOIN pipeline_stage s ON s.id IN (h.from_stage_id, h.to_stage_id)
 WHERE s.tenant_id IS NULL AND s.segment <> 'dealer';

CREATE TEMP TABLE stab10_map ON COMMIT DROP AS
SELECT u.tenant_id, s.id AS old_id, gen_random_uuid() AS new_id
  FROM stab10_use u JOIN pipeline_stage s ON s.tenant_id IS NULL AND s.segment = u.segment
 -- A company that already has its own stages in that pipeline keeps them.
 WHERE NOT EXISTS (SELECT 1 FROM pipeline_stage o WHERE o.tenant_id = u.tenant_id AND o.segment = u.segment);

INSERT INTO pipeline_stage (id, tenant_id, segment, stage_key, label, order_index, color,
                            is_paving_stage, is_terminal, sla_days, is_active, created_at)
SELECT m.new_id, m.tenant_id, s.segment, s.stage_key, s.label, s.order_index, s.color,
       s.is_paving_stage, s.is_terminal, s.sla_days, true, now()
  FROM stab10_map m JOIN pipeline_stage s ON s.id = m.old_id;

CREATE TEMP TABLE stab10_submap ON COMMIT DROP AS
SELECT m.tenant_id, ss.id AS old_id, gen_random_uuid() AS new_id, m.new_id AS new_stage_id
  FROM stab10_map m JOIN pipeline_substage ss ON ss.pipeline_stage_id = m.old_id;

INSERT INTO pipeline_substage (id, tenant_id, pipeline_stage_id, substage_key, label, order_index,
                               color, is_watch_stage, sla_days, notes, created_at)
SELECT sm.new_id, sm.tenant_id, sm.new_stage_id, ss.substage_key, ss.label, ss.order_index,
       ss.color, ss.is_watch_stage, ss.sla_days, ss.notes, now()
  FROM stab10_submap sm JOIN pipeline_substage ss ON ss.id = sm.old_id;

INSERT INTO gate_requirement (tenant_id, pipeline_stage_id, pipeline_substage_id, required_document_type,
                              required_field_name, label, is_hard, sort_order, created_at)
SELECT m.tenant_id, m.new_id, NULL, g.required_document_type, g.required_field_name, g.label, g.is_hard, g.sort_order, now()
  FROM stab10_map m JOIN gate_requirement g ON g.pipeline_stage_id = m.old_id
UNION ALL
SELECT sm.tenant_id, NULL, sm.new_id, g.required_document_type, g.required_field_name, g.label, g.is_hard, g.sort_order, now()
  FROM stab10_submap sm JOIN gate_requirement g ON g.pipeline_substage_id = sm.old_id;

UPDATE project p SET current_stage_id = m.new_id
  FROM stab10_map m WHERE p.current_stage_id = m.old_id AND p.tenant_id = m.tenant_id;
UPDATE project_stage_history h SET from_stage_id = m.new_id
  FROM stab10_map m WHERE h.from_stage_id = m.old_id AND h.tenant_id = m.tenant_id;
UPDATE project_stage_history h SET to_stage_id = m.new_id
  FROM stab10_map m WHERE h.to_stage_id = m.old_id AND h.tenant_id = m.tenant_id;

-- Shared stages nobody uses any more (dealer/active stays).
DELETE FROM pipeline_stage s
 WHERE s.tenant_id IS NULL AND s.segment <> 'dealer'
   AND NOT EXISTS (SELECT 1 FROM project p WHERE p.current_stage_id = s.id)
   AND NOT EXISTS (SELECT 1 FROM project_stage_history h WHERE s.id IN (h.from_stage_id, h.to_stage_id));

-- ─── 4. One pipeline row per pipeline each company has ──────────────
INSERT INTO pipeline (tenant_id, key, name, sort_order)
SELECT x.tenant_id, x.segment,
       CASE x.segment
         WHEN 'architect'    THEN 'Architect-specified projects'
         WHEN 'generic'      THEN 'General projects'
         WHEN 'epc_project'  THEN 'EPC projects'
         WHEN 'panel_order'  THEN 'Panel orders'
         WHEN 'tender'       THEN 'Tenders'
         ELSE initcap(replace(x.segment, '_', ' '))
       END,
       (row_number() OVER (PARTITION BY x.tenant_id ORDER BY x.projects DESC, x.segment))::INT * 10
  FROM (
    SELECT k.tenant_id, k.segment,
           (SELECT count(*) FROM project p WHERE p.tenant_id = k.tenant_id AND p.segment = k.segment) AS projects
      FROM (SELECT tenant_id, segment FROM pipeline_stage WHERE tenant_id IS NOT NULL
            UNION SELECT tenant_id, segment FROM project WHERE segment <> 'dealer') k
     WHERE k.segment ~ '^[a-z][a-z0-9_]{1,39}$'
  ) x
ON CONFLICT (tenant_id, key) DO NOTHING;

-- ─── 5. Projects must use one of the company's pipelines ────────────
ALTER TABLE public.project DROP CONSTRAINT IF EXISTS project_segment_check;

CREATE OR REPLACE FUNCTION public.stab10_project_pipeline_check()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  st RECORD;
BEGIN
  IF TG_OP = 'INSERT' OR NEW.segment IS DISTINCT FROM OLD.segment THEN
    IF NEW.segment <> 'dealer' AND NOT EXISTS (
         SELECT 1 FROM pipeline WHERE tenant_id = NEW.tenant_id AND key = NEW.segment AND is_active) THEN
      RAISE EXCEPTION 'Pipeline "%" isn''t one of this company''s active pipelines', NEW.segment
        USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.current_stage_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.current_stage_id IS DISTINCT FROM OLD.current_stage_id
          OR NEW.segment IS DISTINCT FROM OLD.segment) THEN
    SELECT tenant_id, segment, is_active, label INTO st FROM pipeline_stage WHERE id = NEW.current_stage_id;
    IF NOT FOUND OR (st.tenant_id IS NOT NULL AND st.tenant_id <> NEW.tenant_id) THEN
      RAISE EXCEPTION 'Unknown stage' USING ERRCODE = '23514';
    END IF;
    IF st.segment <> NEW.segment THEN
      RAISE EXCEPTION 'Stage "%" belongs to a different pipeline', st.label USING ERRCODE = '23514';
    END IF;
    IF NOT st.is_active AND (TG_OP = 'INSERT' OR NEW.current_stage_id IS DISTINCT FROM OLD.current_stage_id) THEN
      RAISE EXCEPTION 'Stage "%" has been retired', st.label USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_project_pipeline_check ON public.project;
CREATE TRIGGER trg_project_pipeline_check
  BEFORE INSERT OR UPDATE OF segment, current_stage_id ON public.project
  FOR EACH ROW EXECUTE FUNCTION public.stab10_project_pipeline_check();

-- ─── 6. Stage guards ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.stab10_pipeline_stage_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.segment <> OLD.segment OR NEW.stage_key <> OLD.stage_key THEN
      RAISE EXCEPTION 'A stage''s company, pipeline and key can''t be changed — add a new stage instead'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- DELETE: only a stage nothing has ever used.
  IF EXISTS (SELECT 1 FROM project WHERE current_stage_id = OLD.id)
     OR EXISTS (SELECT 1 FROM project_stage_history WHERE OLD.id IN (from_stage_id, to_stage_id)) THEN
    RAISE EXCEPTION 'Stage "%" has been used by projects — retire it instead of deleting', OLD.label
      USING ERRCODE = '23503';
  END IF;
  RETURN OLD;
END;
$$;
DROP TRIGGER IF EXISTS trg_pipeline_stage_guard ON public.pipeline_stage;
CREATE TRIGGER trg_pipeline_stage_guard
  BEFORE UPDATE OR DELETE ON public.pipeline_stage
  FOR EACH ROW EXECUTE FUNCTION public.stab10_pipeline_stage_guard();

-- A stage must belong to one of the company's pipelines.
CREATE OR REPLACE FUNCTION public.stab10_stage_pipeline_exists()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.tenant_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM pipeline WHERE tenant_id = NEW.tenant_id AND key = NEW.segment) THEN
    RAISE EXCEPTION 'Add the pipeline "%" before its stages', NEW.segment USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_stage_pipeline_exists ON public.pipeline_stage;
CREATE TRIGGER trg_stage_pipeline_exists
  BEFORE INSERT ON public.pipeline_stage
  FOR EACH ROW EXECUTE FUNCTION public.stab10_stage_pipeline_exists();

-- A pipeline's key never changes (projects and stages point at it).
CREATE OR REPLACE FUNCTION public.stab10_pipeline_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.key <> OLD.key OR NEW.tenant_id <> OLD.tenant_id THEN
    RAISE EXCEPTION 'A pipeline''s key can''t be changed' USING ERRCODE = '42501';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_pipeline_guard ON public.pipeline;
CREATE TRIGGER trg_pipeline_guard BEFORE UPDATE ON public.pipeline
  FOR EACH ROW EXECUTE FUNCTION public.stab10_pipeline_guard();

COMMIT;

NOTIFY pgrst, 'reload schema';
