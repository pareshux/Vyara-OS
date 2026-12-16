-- Capability: Revenue (projects) + Field Operations — STAB-24/25/26 site reporting
--
-- Raised 16 Dec for the Jayair demo: "they have a site, multiple people
-- working on the site, they need a way to update what has been worked upon
-- every single day, and the owner gets an update on everything — what made
-- the project stop, what was the blocker, how many parts were ordered …
-- reporting is their core problem".
--
--   * site_report           — one per person per site per day: work done
--                             (required), people on site (optional),
--                             tomorrow's plan, hold-ups, photos.
--   * site_report_material  — material received at site / used that day.
--   * site_day_summary      — one evening summary per company per day.
-- Writes go through stab24_site_report_save (server only). The evening
-- summary is an ordinary alert ('site_day_summary') to the owners, so the
-- WhatsApp outbox, mutes and working hours apply to it like any other alert.

-- ─── 1. Tables ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.site_report (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL REFERENCES public.tenant(id),
  project_id     UUID NOT NULL REFERENCES public.project(id),
  report_date    DATE NOT NULL,
  reporter_id    UUID NOT NULL REFERENCES auth.users(id),
  reporter_name  TEXT,
  work_done      TEXT NOT NULL CHECK (length(btrim(work_done)) BETWEEN 1 AND 2000),
  people_on_site INT CHECK (people_on_site IS NULL OR people_on_site BETWEEN 0 AND 500),
  tomorrow_plan  TEXT CHECK (tomorrow_plan IS NULL OR length(tomorrow_plan) <= 1000),
  holdup         TEXT CHECK (holdup IS NULL OR length(holdup) <= 1000),
  photo_ids      UUID[] NOT NULL DEFAULT '{}',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (project_id, reporter_id, report_date)
);
CREATE INDEX IF NOT EXISTS site_report_tenant_day_idx ON public.site_report (tenant_id, report_date DESC);
CREATE INDEX IF NOT EXISTS site_report_project_day_idx ON public.site_report (project_id, report_date DESC);

CREATE TABLE IF NOT EXISTS public.site_report_material (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES public.tenant(id),
  report_id    UUID NOT NULL REFERENCES public.site_report(id) ON DELETE CASCADE,
  project_id   UUID NOT NULL REFERENCES public.project(id),
  report_date  DATE NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('received', 'used')),
  product_id   UUID REFERENCES public.product(id),
  item         TEXT NOT NULL CHECK (length(btrim(item)) BETWEEN 1 AND 160),
  qty          NUMERIC NOT NULL CHECK (qty > 0 AND qty <= 1000000),
  unit         TEXT CHECK (unit IS NULL OR length(unit) <= 20),
  sort_order   INT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS site_report_material_project_idx ON public.site_report_material (project_id, report_date DESC);
CREATE INDEX IF NOT EXISTS site_report_material_report_idx ON public.site_report_material (report_id);

CREATE TABLE IF NOT EXISTS public.site_day_summary (
  tenant_id    UUID NOT NULL REFERENCES public.tenant(id),
  summary_date DATE NOT NULL,
  title        TEXT NOT NULL,
  body         TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, summary_date)
);

ALTER TABLE public.site_report          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_report_material ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_day_summary     ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS site_report_read ON public.site_report;
CREATE POLICY site_report_read ON public.site_report FOR SELECT USING (tenant_id = current_tenant_id() AND NOT is_dealer_login());
DROP POLICY IF EXISTS site_report_material_read ON public.site_report_material;
CREATE POLICY site_report_material_read ON public.site_report_material FOR SELECT USING (tenant_id = current_tenant_id() AND NOT is_dealer_login());
DROP POLICY IF EXISTS site_day_summary_read ON public.site_day_summary;
CREATE POLICY site_day_summary_read ON public.site_day_summary FOR SELECT USING (tenant_id = current_tenant_id() AND NOT is_dealer_login());
REVOKE ALL ON public.site_report, public.site_report_material, public.site_day_summary FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.site_report, public.site_report_material, public.site_day_summary FROM authenticated;
GRANT SELECT ON public.site_report, public.site_report_material, public.site_day_summary TO authenticated;
-- STAB-05 rule for new company tables (also the 0099 drawing tables, which missed it).
SELECT stab_dealer_lockout('site_report');
SELECT stab_dealer_lockout('site_report_material');
SELECT stab_dealer_lockout('site_day_summary');
SELECT stab_dealer_lockout('project_drawing');
SELECT stab_dealer_lockout('project_drawing_revision');
SELECT stab_dealer_lockout('project_drawing_event');

-- ─── 2. Saving a report ──────────────────────────────────────────────
-- p_args: { date?, work_done, people_on_site?, tomorrow_plan?, holdup?,
--           photo_ids?: uuid[], materials?: [{kind, item, qty, unit?, product_id?}] }
-- Saving again on the same day replaces that person's report for the site.
CREATE OR REPLACE FUNCTION public.stab24_site_report_save(p_actor UUID, p_project UUID, p_args JSONB DEFAULT '{}'::jsonb)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  prof user_profile; pr project; r site_report; m JSONB; i INT := 0;
  v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_date DATE; v_work TEXT; v_people INT; v_plan TEXT; v_hold TEXT; v_photos UUID[] := '{}';
  v_kind TEXT; v_item TEXT; v_qty NUMERIC; v_unit TEXT; v_prod UUID; v_back INT;
BEGIN
  SELECT * INTO prof FROM user_profile WHERE id = p_actor;
  SELECT * INTO pr FROM project WHERE id = p_project;
  IF prof.id IS NULL OR NOT prof.is_active OR prof.role = 'dealer' OR pr.id IS NULL OR pr.tenant_id <> prof.tenant_id
     OR pr.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;

  v_date := COALESCE(NULLIF(p_args->>'date', '')::date, v_today);
  v_back := CASE WHEN prof.role IN ('admin', 'manager') THEN 14 ELSE 3 END;
  IF v_date > v_today THEN RAISE EXCEPTION 'The date can''t be in the future' USING ERRCODE = '22023'; END IF;
  IF v_date < v_today - v_back THEN
    RAISE EXCEPTION 'Reports can be written up to % days back', v_back USING ERRCODE = '22023';
  END IF;

  v_work := NULLIF(btrim(p_args->>'work_done'), '');
  IF v_work IS NULL THEN RAISE EXCEPTION 'Say what was done on site' USING ERRCODE = '22023'; END IF;
  IF length(v_work) > 2000 THEN RAISE EXCEPTION 'Work done is too long (2000 characters at most)' USING ERRCODE = '22023'; END IF;
  IF NULLIF(p_args->>'people_on_site', '') IS NOT NULL THEN
    IF (p_args->>'people_on_site') !~ '^\d{1,3}$' OR (p_args->>'people_on_site')::int > 500 THEN
      RAISE EXCEPTION 'People on site must be a number from 0 to 500' USING ERRCODE = '22023';
    END IF;
    v_people := (p_args->>'people_on_site')::int;
  END IF;
  v_plan := left(NULLIF(btrim(p_args->>'tomorrow_plan'), ''), 1000);
  v_hold := left(NULLIF(btrim(p_args->>'holdup'), ''), 1000);

  -- Photos: this project's own files, still there, at most 12.
  IF jsonb_typeof(p_args->'photo_ids') = 'array' THEN
    SELECT COALESCE(array_agg(DISTINCT x::uuid), '{}') INTO v_photos FROM jsonb_array_elements_text(p_args->'photo_ids') x;
  END IF;
  IF cardinality(v_photos) > 12 THEN RAISE EXCEPTION 'At most 12 photos per report' USING ERRCODE = '22023'; END IF;
  IF cardinality(v_photos) > 0 AND (SELECT count(*) FROM attachment WHERE id = ANY (v_photos) AND tenant_id = pr.tenant_id
        AND entity_type = 'project' AND entity_id = pr.id AND deleted_at IS NULL) <> cardinality(v_photos) THEN
    RAISE EXCEPTION 'A photo isn''t on this project' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_args->'materials') = 'array' AND jsonb_array_length(p_args->'materials') > 40 THEN
    RAISE EXCEPTION 'At most 40 material lines per report' USING ERRCODE = '22023';
  END IF;

  INSERT INTO site_report (tenant_id, project_id, report_date, reporter_id, reporter_name, work_done, people_on_site,
                           tomorrow_plan, holdup, photo_ids)
  VALUES (pr.tenant_id, pr.id, v_date, p_actor, prof.full_name, v_work, v_people, v_plan, v_hold, v_photos)
  ON CONFLICT (project_id, reporter_id, report_date) DO UPDATE
    SET work_done = EXCLUDED.work_done, people_on_site = EXCLUDED.people_on_site, tomorrow_plan = EXCLUDED.tomorrow_plan,
        holdup = EXCLUDED.holdup, photo_ids = EXCLUDED.photo_ids, reporter_name = EXCLUDED.reporter_name, updated_at = now()
  RETURNING * INTO r;

  DELETE FROM site_report_material WHERE report_id = r.id;
  IF jsonb_typeof(p_args->'materials') = 'array' THEN
    FOR m IN SELECT * FROM jsonb_array_elements(p_args->'materials') LOOP
      i := i + 1;
      v_kind := m->>'kind';
      v_item := NULLIF(btrim(m->>'item'), '');
      v_unit := left(NULLIF(btrim(m->>'unit'), ''), 20);
      v_prod := NULLIF(m->>'product_id', '')::uuid;
      IF v_kind NOT IN ('received', 'used') THEN RAISE EXCEPTION 'Material line %: choose received or used', i USING ERRCODE = '22023'; END IF;
      IF v_item IS NULL OR length(v_item) > 160 THEN RAISE EXCEPTION 'Material line %: name the item', i USING ERRCODE = '22023'; END IF;
      IF NULLIF(m->>'qty', '') IS NULL OR (m->>'qty') !~ '^\d+(\.\d+)?$' THEN
        RAISE EXCEPTION 'Material line %: give a quantity', i USING ERRCODE = '22023';
      END IF;
      v_qty := (m->>'qty')::numeric;
      IF v_qty <= 0 OR v_qty > 1000000 THEN RAISE EXCEPTION 'Material line %: quantity must be more than 0', i USING ERRCODE = '22023'; END IF;
      IF v_prod IS NOT NULL AND NOT EXISTS (SELECT 1 FROM product WHERE id = v_prod AND tenant_id = pr.tenant_id) THEN
        RAISE EXCEPTION 'Material line %: unknown item', i USING ERRCODE = '22023';
      END IF;
      INSERT INTO site_report_material (tenant_id, report_id, project_id, report_date, kind, product_id, item, qty, unit, sort_order)
      VALUES (pr.tenant_id, r.id, pr.id, r.report_date, v_kind, v_prod, v_item, v_qty, v_unit, i);
    END LOOP;
  END IF;

  RETURN jsonb_build_object('id', r.id, 'report_date', r.report_date);
END $$;
REVOKE ALL ON FUNCTION public.stab24_site_report_save(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stab24_site_report_save(uuid, uuid, jsonb) TO service_role;

-- ─── 3. Running sites ────────────────────────────────────────────────
-- A site is running when its project is won and not finished: it has an
-- order (value or a sales order) and its stage is not a final one — or
-- someone reported on it in the last 7 days. A dealer's order book (the
-- 'dealer' pipeline) is not a site.
CREATE OR REPLACE FUNCTION public.stab24_running_sites(p_tenant UUID, p_day DATE)
RETURNS SETOF UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id FROM project p LEFT JOIN pipeline_stage s ON s.id = p.current_stage_id
   WHERE p.tenant_id = p_tenant AND p.deleted_at IS NULL AND p.segment <> 'dealer'
     AND (
       (COALESCE(s.is_terminal, false) = false
        AND (COALESCE(p.order_value, 0) > 0
             OR EXISTS (SELECT 1 FROM sales_order so WHERE so.project_id = p.id AND so.deleted_at IS NULL)))
       OR EXISTS (SELECT 1 FROM site_report r WHERE r.project_id = p.id AND r.report_date BETWEEN p_day - 6 AND p_day)
     )
$$;
REVOKE ALL ON FUNCTION public.stab24_running_sites(uuid, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.stab24_running_sites(uuid, date) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.stab24_running_sites(uuid, date) TO service_role;

-- ─── 4. Evening summary ──────────────────────────────────────────────
-- Called by the scheduler at the end of the working day. Once per company
-- per day (the summary row is the claim); alerts every active owner with
-- 'site_day_summary', which the WhatsApp outbox handles like any alert.
-- Only for companies whose people send site reports (one in the last 30
-- days), so a company that doesn't use them isn't told "0 of 6" every night.
CREATE OR REPLACE FUNCTION public.stab24_block_lines(p_project UUID, p_day DATE)
RETURNS TABLE (n INT, txt TEXT) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*)::int,
         string_agg(coalesce(sub.label, st.label, 'A stage')
           || coalesce(' — waiting on ' || CASE w.waiting_on_kind
                WHEN 'colleague' THEN wu.full_name
                WHEN 'department' THEN coalesce(dep.name, w.waiting_on_department)
                WHEN 'customer' THEN 'the customer'
                WHEN 'supplier' THEN 'a supplier' END, '')
           || ', ' || greatest(0, p_day - (coalesce(w.blocked_since, now()) AT TIME ZONE 'Asia/Kolkata')::date)::text || ' days',
           '; ' ORDER BY w.blocked_since)
    FROM project_stage_work w
    LEFT JOIN pipeline_stage st ON st.id = w.pipeline_stage_id
    LEFT JOIN pipeline_substage sub ON sub.id = w.pipeline_substage_id
    LEFT JOIN user_profile wu ON wu.id = w.waiting_on_user_id
    LEFT JOIN department dep ON dep.tenant_id = w.tenant_id AND dep.key = w.waiting_on_department
   WHERE w.project_id = p_project AND w.status = 'blocked'
     -- A stage blocked because one of its sub-stages is blocked shows once, as the sub-stage.
     AND NOT (w.pipeline_substage_id IS NULL AND EXISTS (
           SELECT 1 FROM project_stage_work w2 WHERE w2.project_id = w.project_id AND w2.pipeline_stage_id = w.pipeline_stage_id
              AND w2.pipeline_substage_id IS NOT NULL AND w2.status = 'blocked'))
$$;
REVOKE ALL ON FUNCTION public.stab24_block_lines(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stab24_block_lines(uuid, date) TO service_role;

CREATE OR REPLACE FUNCTION public.stab24_evening_summary(p_tenant UUID, p_day DATE)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s RECORD; v_sites INT := 0; v_reported INT := 0; v_blocked INT := 0;
  v_quiet TEXT[] := '{}'; v_done TEXT[] := '{}'; v_quiet_names TEXT[] := '{}';
  v_title TEXT; v_body TEXT; v_line TEXT; u UUID; v_owners INT := 0;
  v_reports INT; v_people INT; v_names TEXT; v_work TEXT; v_bn INT; v_bt TEXT; v_short TEXT; v_ins INT;
BEGIN
  IF EXISTS (SELECT 1 FROM site_day_summary WHERE tenant_id = p_tenant AND summary_date = p_day) THEN
    RETURN jsonb_build_object('sent', false, 'reason', 'already sent');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM site_report WHERE tenant_id = p_tenant AND report_date BETWEEN p_day - 30 AND p_day) THEN
    RETURN jsonb_build_object('sent', false, 'reason', 'no site reports in the last 30 days');
  END IF;

  FOR s IN SELECT p.id, p.name FROM project p WHERE p.id IN (SELECT stab24_running_sites(p_tenant, p_day)) ORDER BY p.name LOOP
    v_sites := v_sites + 1;
    v_short := split_part(split_part(s.name, ' — ', 1), ', ', 1);
    SELECT count(*), sum(r.people_on_site),
           string_agg(split_part(coalesce(r.reporter_name, 'Someone'), ' ', 1), ', ' ORDER BY r.updated_at),
           (array_agg(r.work_done ORDER BY r.updated_at DESC))[1]
      INTO v_reports, v_people, v_names, v_work
      FROM site_report r WHERE r.project_id = s.id AND r.report_date = p_day;
    SELECT b.n, b.txt INTO v_bn, v_bt FROM stab24_block_lines(s.id, p_day) b;
    IF coalesce(v_bn, 0) > 0 THEN v_blocked := v_blocked + 1; END IF;

    IF v_reports > 0 THEN
      v_reported := v_reported + 1;
      v_line := '• ' || v_short || ' — ' || v_names || coalesce(' (' || v_people || ' on site)', '') || ': '
                || CASE WHEN length(v_work) > 110 THEN left(v_work, 107) || '…' ELSE v_work END;
    ELSE
      v_quiet_names := v_quiet_names || v_short;
      v_line := '• ' || v_short || ' — no report today.';
    END IF;
    IF coalesce(v_bn, 0) > 0 THEN v_line := v_line || ' Blocked: ' || v_bt || '.'; END IF;
    IF v_reports > 0 THEN v_done := v_done || v_line; ELSE v_quiet := v_quiet || v_line; END IF;
  END LOOP;

  IF v_sites = 0 THEN RETURN jsonb_build_object('sent', false, 'reason', 'no running sites'); END IF;

  v_title := 'Sites today: ' || v_reported || ' of ' || v_sites || ' reported'
    || CASE WHEN cardinality(v_quiet_names) > 0
         THEN ' · no report from ' || array_to_string(v_quiet_names[1:3], ', ')
              || CASE WHEN cardinality(v_quiet_names) > 3 THEN ' and ' || (cardinality(v_quiet_names) - 3) || ' more' ELSE '' END
         ELSE '' END
    || CASE WHEN v_blocked > 0 THEN ' · ' || v_blocked || CASE WHEN v_blocked = 1 THEN ' site' ELSE ' sites' END || ' blocked' ELSE '' END;
  v_body := array_to_string(v_quiet || v_done, E'\n');

  INSERT INTO site_day_summary (tenant_id, summary_date, title, body) VALUES (p_tenant, p_day, left(v_title, 200), v_body)
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_ins = ROW_COUNT;
  IF v_ins = 0 THEN RETURN jsonb_build_object('sent', false, 'reason', 'already sent'); END IF;

  FOR u IN SELECT stab15_owners(p_tenant) LOOP
    PERFORM stab15_alert(p_tenant, u, 'site_day_summary', v_title, v_body, NULL, 'site_summary', NULL, NULL, false);
    v_owners := v_owners + 1;
  END LOOP;
  RETURN jsonb_build_object('sent', true, 'sites', v_sites, 'reported', v_reported, 'blocked', v_blocked, 'owners', v_owners);
END $$;
REVOKE ALL ON FUNCTION public.stab24_evening_summary(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stab24_evening_summary(uuid, date) TO service_role;

NOTIFY pgrst, 'reload schema';
