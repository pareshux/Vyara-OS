-- Capability: Platform (pipelines) + Revenue (projects) — STAB-17b
--
-- A project made from a won lead started on the pipeline's first stage
-- (Enquiry), so the sales stages the lead had already been through had to be
-- skipped one by one. Each pipeline can now mark the stage that projects from
-- won leads start on ("Order won" in the HVAC pack). Data-driven: the owner
-- sets it in Settings → Pipelines and stages; no stage key is hardcoded.

ALTER TABLE public.pipeline_stage
  ADD COLUMN IF NOT EXISTS starts_won_projects BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN public.pipeline_stage.starts_won_projects IS
  'Projects created from a won lead start on this stage (at most one active stage per pipeline). None set = the first stage.';

-- At most one per company pipeline.
CREATE UNIQUE INDEX IF NOT EXISTS pipeline_stage_one_won_entry
  ON public.pipeline_stage (tenant_id, segment)
  WHERE starts_won_projects AND tenant_id IS NOT NULL;

-- Pipelines made from the HVAC / General starter packs have an "Order won"
-- stage; start won projects there.
UPDATE public.pipeline_stage s
   SET starts_won_projects = true
 WHERE s.stage_key = 'order_won'
   AND s.tenant_id IS NOT NULL
   AND s.is_active
   AND NOT EXISTS (SELECT 1 FROM public.pipeline_stage o
                    WHERE o.tenant_id = s.tenant_id AND o.segment = s.segment AND o.starts_won_projects);
