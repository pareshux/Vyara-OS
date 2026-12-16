-- Capability: Revenue (projects) — STAB-21 drawing register
--
-- Raised 16 Dec by Paresh: "where can I see the designs or plans in the
-- project … and the history of the design file, what is approved, who
-- approved". Drawings were plain files on a stage; "approved by Prism MEP"
-- lived only in the file's name.
--
-- Now each project keeps a drawing register:
--   * project_drawing           — one row per drawing (number, title, discipline)
--   * project_drawing_revision  — R0, R1, … each with its file and where it stands:
--       draft (not sent) → submitted (sent to whom, when) →
--       approved / approved with comments / rejected (by whom at the customer or
--       consultant, on which date, their comments, and the signed copy if any).
--       A new revision replaces the old one as current; the old one keeps its
--       decision.
--   * project_drawing_event     — append-only history, names as they were.
-- All writes go through stab21_drawing_act (server only), like stage work.
-- The "approved drawings" checks on a stage are met when the project has at
-- least one drawing and every current revision is approved (with or without
-- comments) — or, as before, when a file was uploaded with that type.

-- ─── 1. Tables ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.project_drawing (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES public.tenant(id),
  project_id  UUID NOT NULL REFERENCES public.project(id),
  number      TEXT CHECK (number IS NULL OR length(number) BETWEEN 1 AND 60),
  title       TEXT NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  discipline  TEXT CHECK (discipline IS NULL OR length(discipline) <= 60),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by  UUID REFERENCES auth.users(id),
  deleted_at  TIMESTAMPTZ,
  deleted_by  UUID REFERENCES auth.users(id)
);
CREATE INDEX IF NOT EXISTS project_drawing_project_idx ON public.project_drawing (project_id) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS project_drawing_number_uq
  ON public.project_drawing (project_id, lower(number)) WHERE number IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.project_drawing_revision (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              UUID NOT NULL REFERENCES public.tenant(id),
  drawing_id             UUID NOT NULL REFERENCES public.project_drawing(id),
  rev                    TEXT NOT NULL CHECK (length(rev) BETWEEN 1 AND 20),
  rev_no                 INT  NOT NULL,
  attachment_id          UUID REFERENCES public.attachment(id),
  status                 TEXT NOT NULL DEFAULT 'draft'
                         CHECK (status IN ('draft','submitted','approved','approved_with_comments','rejected')),
  note                   TEXT,
  submitted_at           TIMESTAMPTZ,
  submitted_to           TEXT,
  submitted_by           UUID REFERENCES auth.users(id),
  decided_on             DATE,
  decided_by_name        TEXT,
  decided_by_org         TEXT,
  decision_note          TEXT,
  decision_attachment_id UUID REFERENCES public.attachment(id),
  decision_recorded_by   UUID REFERENCES auth.users(id),
  superseded_at          TIMESTAMPTZ,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by             UUID REFERENCES auth.users(id),
  UNIQUE (drawing_id, rev_no)
);
CREATE INDEX IF NOT EXISTS project_drawing_revision_drawing_idx ON public.project_drawing_revision (drawing_id, rev_no DESC);

CREATE TABLE IF NOT EXISTS public.project_drawing_event (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES public.tenant(id),
  project_id   UUID NOT NULL REFERENCES public.project(id),
  drawing_id   UUID NOT NULL REFERENCES public.project_drawing(id),
  revision_id  UUID REFERENCES public.project_drawing_revision(id),
  kind         TEXT NOT NULL CHECK (kind IN ('added','revised','submitted','approved','approved_with_comments',
                                              'rejected','decision_withdrawn','renamed','removed')),
  drawing_label TEXT NOT NULL,
  rev          TEXT,
  note         TEXT,
  approver     TEXT,
  actor_id     UUID REFERENCES auth.users(id),
  actor_name   TEXT,
  occurred_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS project_drawing_event_project_idx ON public.project_drawing_event (project_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS project_drawing_event_tenant_idx ON public.project_drawing_event (tenant_id, occurred_at DESC);

CREATE OR REPLACE FUNCTION public.stab21_event_immutable()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Drawing history can''t be changed' USING ERRCODE = '42501';
END $$;
DROP TRIGGER IF EXISTS trg_drawing_event_immutable ON public.project_drawing_event;
CREATE TRIGGER trg_drawing_event_immutable BEFORE UPDATE OR DELETE ON public.project_drawing_event
  FOR EACH ROW EXECUTE FUNCTION public.stab21_event_immutable();

-- ─── 2. Access: read within the company, write only through the function ─
ALTER TABLE public.project_drawing          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_drawing_revision ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_drawing_event    ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS drawing_read ON public.project_drawing;
CREATE POLICY drawing_read ON public.project_drawing FOR SELECT USING (tenant_id = current_tenant_id() AND NOT is_dealer_login());
DROP POLICY IF EXISTS drawing_rev_read ON public.project_drawing_revision;
CREATE POLICY drawing_rev_read ON public.project_drawing_revision FOR SELECT USING (tenant_id = current_tenant_id() AND NOT is_dealer_login());
DROP POLICY IF EXISTS drawing_event_read ON public.project_drawing_event;
CREATE POLICY drawing_event_read ON public.project_drawing_event FOR SELECT USING (tenant_id = current_tenant_id() AND NOT is_dealer_login());
REVOKE ALL ON public.project_drawing, public.project_drawing_revision, public.project_drawing_event FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.project_drawing, public.project_drawing_revision, public.project_drawing_event FROM authenticated;
GRANT SELECT ON public.project_drawing, public.project_drawing_revision, public.project_drawing_event TO authenticated;

-- ─── 3. The one write path ───────────────────────────────────────────
-- p_action: add | revise | submit | decide | withdraw | rename | remove
CREATE OR REPLACE FUNCTION public.stab21_drawing_act(p_actor UUID, p_project UUID, p_action TEXT, p_args JSONB DEFAULT '{}'::jsonb)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  prof user_profile; pr project; d project_drawing; r project_drawing_revision; v_rev project_drawing_revision;
  v_label TEXT; v_note TEXT := NULLIF(btrim(p_args->>'note'), ''); v_att UUID; v_att2 UUID; v_no INT; v_rev_txt TEXT;
  v_kind TEXT; v_on DATE; v_by TEXT; v_org TEXT; v_num TEXT; v_title TEXT; v_disc TEXT; u UUID;
BEGIN
  SELECT * INTO prof FROM user_profile WHERE id = p_actor;
  SELECT * INTO pr FROM project WHERE id = p_project;
  IF prof.id IS NULL OR NOT prof.is_active OR prof.role = 'dealer' OR pr.id IS NULL OR pr.tenant_id <> prof.tenant_id
     OR pr.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;

  IF p_action <> 'add' THEN
    SELECT * INTO d FROM project_drawing WHERE id = NULLIF(p_args->>'drawing_id','')::uuid AND project_id = pr.id FOR UPDATE;
    IF d.id IS NULL OR d.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'Drawing not found' USING ERRCODE = 'P0002'; END IF;
    SELECT * INTO r FROM project_drawing_revision WHERE drawing_id = d.id ORDER BY rev_no DESC LIMIT 1 FOR UPDATE;
    v_label := COALESCE(d.number || ' ', '') || d.title;
  END IF;

  -- A file given must be this project's.
  v_att := NULLIF(p_args->>'attachment_id','')::uuid;
  IF v_att IS NOT NULL AND NOT EXISTS (SELECT 1 FROM attachment WHERE id = v_att AND tenant_id = pr.tenant_id
       AND entity_type = 'project' AND entity_id = pr.id AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'That file isn''t on this project' USING ERRCODE = '22023';
  END IF;

  CASE p_action
  WHEN 'add' THEN
    v_num := NULLIF(btrim(p_args->>'number'), ''); v_title := NULLIF(btrim(p_args->>'title'), '');
    v_disc := NULLIF(btrim(p_args->>'discipline'), '');
    IF v_title IS NULL THEN RAISE EXCEPTION 'Give the drawing a title' USING ERRCODE = '22023'; END IF;
    IF v_att IS NULL THEN RAISE EXCEPTION 'Attach the drawing file' USING ERRCODE = '22023'; END IF;
    IF v_num IS NOT NULL AND EXISTS (SELECT 1 FROM project_drawing WHERE project_id = pr.id AND lower(number) = lower(v_num) AND deleted_at IS NULL) THEN
      RAISE EXCEPTION 'Drawing % is already in the register — add a new revision to it instead', v_num USING ERRCODE = '23505';
    END IF;
    INSERT INTO project_drawing (tenant_id, project_id, number, title, discipline, created_by)
    VALUES (pr.tenant_id, pr.id, v_num, v_title, v_disc, p_actor) RETURNING * INTO d;
    v_rev_txt := COALESCE(NULLIF(btrim(p_args->>'rev'), ''), 'R0');
    INSERT INTO project_drawing_revision (tenant_id, drawing_id, rev, rev_no, attachment_id, note, created_by)
    VALUES (pr.tenant_id, d.id, v_rev_txt, 0, v_att, v_note, p_actor) RETURNING * INTO r;
    v_label := COALESCE(d.number || ' ', '') || d.title;
    INSERT INTO project_drawing_event (tenant_id, project_id, drawing_id, revision_id, kind, drawing_label, rev, note, actor_id, actor_name)
    VALUES (pr.tenant_id, pr.id, d.id, r.id, 'added', v_label, r.rev, v_note, p_actor, prof.full_name);

  WHEN 'revise' THEN
    IF v_att IS NULL THEN RAISE EXCEPTION 'Attach the new revision' USING ERRCODE = '22023'; END IF;
    v_no := COALESCE(r.rev_no, -1) + 1;
    v_rev_txt := COALESCE(NULLIF(btrim(p_args->>'rev'), ''), 'R' || v_no);
    IF EXISTS (SELECT 1 FROM project_drawing_revision WHERE drawing_id = d.id AND lower(rev) = lower(v_rev_txt)) THEN
      RAISE EXCEPTION 'Revision % is already there', v_rev_txt USING ERRCODE = '23505';
    END IF;
    UPDATE project_drawing_revision SET superseded_at = now() WHERE drawing_id = d.id AND superseded_at IS NULL;
    INSERT INTO project_drawing_revision (tenant_id, drawing_id, rev, rev_no, attachment_id, note, created_by)
    VALUES (pr.tenant_id, d.id, v_rev_txt, v_no, v_att, v_note, p_actor) RETURNING * INTO v_rev;
    INSERT INTO project_drawing_event (tenant_id, project_id, drawing_id, revision_id, kind, drawing_label, rev, note, actor_id, actor_name)
    VALUES (pr.tenant_id, pr.id, d.id, v_rev.id, 'revised', v_label, v_rev.rev,
            COALESCE(v_note, CASE WHEN r.id IS NOT NULL THEN 'Replaces ' || r.rev END), p_actor, prof.full_name);
    r := v_rev;

  WHEN 'submit' THEN
    IF r.status <> 'draft' THEN RAISE EXCEPTION '% has already been sent', r.rev USING ERRCODE = '22023'; END IF;
    v_by := NULLIF(btrim(p_args->>'submitted_to'), '');
    IF v_by IS NULL THEN RAISE EXCEPTION 'Say who it was sent to' USING ERRCODE = '22023'; END IF;
    UPDATE project_drawing_revision SET status = 'submitted', submitted_to = left(v_by, 120), submitted_by = p_actor,
           submitted_at = now() WHERE id = r.id RETURNING * INTO r;
    INSERT INTO project_drawing_event (tenant_id, project_id, drawing_id, revision_id, kind, drawing_label, rev, note, approver, actor_id, actor_name)
    VALUES (pr.tenant_id, pr.id, d.id, r.id, 'submitted', v_label, r.rev, v_note, r.submitted_to, p_actor, prof.full_name);

  WHEN 'decide' THEN
    v_kind := p_args->>'decision';
    IF v_kind NOT IN ('approved','approved_with_comments','rejected') THEN RAISE EXCEPTION 'Choose approved, approved with comments or rejected' USING ERRCODE = '22023'; END IF;
    IF r.status NOT IN ('draft','submitted') THEN RAISE EXCEPTION '% already has a decision — withdraw it first', r.rev USING ERRCODE = '22023'; END IF;
    v_by := NULLIF(btrim(p_args->>'by_name'), ''); v_org := NULLIF(btrim(p_args->>'by_org'), '');
    IF v_by IS NULL THEN RAISE EXCEPTION 'Say who approved or rejected it' USING ERRCODE = '22023'; END IF;
    IF v_kind <> 'approved' AND v_note IS NULL THEN RAISE EXCEPTION 'Add their comments' USING ERRCODE = '22023'; END IF;
    v_on := COALESCE(NULLIF(p_args->>'on','')::date, (now() AT TIME ZONE 'Asia/Kolkata')::date);
    IF v_on > (now() AT TIME ZONE 'Asia/Kolkata')::date THEN RAISE EXCEPTION 'The date can''t be in the future' USING ERRCODE = '22023'; END IF;
    v_att2 := NULLIF(p_args->>'decision_attachment_id','')::uuid;
    IF v_att2 IS NOT NULL AND NOT EXISTS (SELECT 1 FROM attachment WHERE id = v_att2 AND tenant_id = pr.tenant_id
         AND entity_type = 'project' AND entity_id = pr.id AND deleted_at IS NULL) THEN
      RAISE EXCEPTION 'That file isn''t on this project' USING ERRCODE = '22023';
    END IF;
    UPDATE project_drawing_revision SET status = v_kind, decided_on = v_on, decided_by_name = left(v_by, 120),
           decided_by_org = left(v_org, 120), decision_note = left(v_note, 2000), decision_attachment_id = v_att2,
           decision_recorded_by = p_actor WHERE id = r.id RETURNING * INTO r;
    INSERT INTO project_drawing_event (tenant_id, project_id, drawing_id, revision_id, kind, drawing_label, rev, note, approver, actor_id, actor_name)
    VALUES (pr.tenant_id, pr.id, d.id, r.id, v_kind, v_label, r.rev, v_note, v_by || COALESCE(' (' || v_org || ')', ''), p_actor, prof.full_name);
    -- Tell whoever sent it and the project owner.
    FOR u IN SELECT DISTINCT x FROM unnest(ARRAY[r.submitted_by, r.created_by, pr.owner_id]) x WHERE x IS NOT NULL LOOP
      PERFORM stab15_alert(pr.tenant_id, u, 'drawing_decided',
        v_label || ' ' || r.rev || ' ' || replace(v_kind, '_', ' ') || ' by ' || v_by || ' — ' || pr.name,
        v_note, pr.id, 'project', pr.id, p_actor, v_kind = 'rejected');
    END LOOP;

  WHEN 'withdraw' THEN
    IF r.status NOT IN ('approved','approved_with_comments','rejected') THEN RAISE EXCEPTION 'There is no decision to withdraw' USING ERRCODE = '22023'; END IF;
    IF v_note IS NULL THEN RAISE EXCEPTION 'Say why the decision is being withdrawn' USING ERRCODE = '22023'; END IF;
    UPDATE project_drawing_revision SET status = CASE WHEN submitted_at IS NULL THEN 'draft' ELSE 'submitted' END,
           decided_on = NULL, decided_by_name = NULL, decided_by_org = NULL, decision_note = NULL,
           decision_attachment_id = NULL, decision_recorded_by = NULL WHERE id = r.id RETURNING * INTO r;
    INSERT INTO project_drawing_event (tenant_id, project_id, drawing_id, revision_id, kind, drawing_label, rev, note, actor_id, actor_name)
    VALUES (pr.tenant_id, pr.id, d.id, r.id, 'decision_withdrawn', v_label, r.rev, v_note, p_actor, prof.full_name);

  WHEN 'rename' THEN
    v_num := NULLIF(btrim(p_args->>'number'), ''); v_title := NULLIF(btrim(p_args->>'title'), '');
    v_disc := NULLIF(btrim(p_args->>'discipline'), '');
    IF v_title IS NULL THEN RAISE EXCEPTION 'Give the drawing a title' USING ERRCODE = '22023'; END IF;
    IF v_num IS NOT NULL AND EXISTS (SELECT 1 FROM project_drawing WHERE project_id = pr.id AND lower(number) = lower(v_num)
         AND deleted_at IS NULL AND id <> d.id) THEN
      RAISE EXCEPTION 'Drawing % is already in the register', v_num USING ERRCODE = '23505';
    END IF;
    UPDATE project_drawing SET number = v_num, title = v_title, discipline = v_disc WHERE id = d.id;
    INSERT INTO project_drawing_event (tenant_id, project_id, drawing_id, revision_id, kind, drawing_label, note, actor_id, actor_name)
    VALUES (pr.tenant_id, pr.id, d.id, r.id, 'renamed', COALESCE(v_num || ' ', '') || v_title, 'Was ' || v_label, p_actor, prof.full_name);

  WHEN 'remove' THEN
    IF NOT (prof.role IN ('admin','manager') OR d.created_by = p_actor) THEN
      RAISE EXCEPTION 'Only a manager or the person who added it can remove a drawing' USING ERRCODE = '42501';
    END IF;
    IF v_note IS NULL THEN RAISE EXCEPTION 'Say why it''s being removed' USING ERRCODE = '22023'; END IF;
    UPDATE project_drawing SET deleted_at = now(), deleted_by = p_actor WHERE id = d.id;
    INSERT INTO project_drawing_event (tenant_id, project_id, drawing_id, revision_id, kind, drawing_label, rev, note, actor_id, actor_name)
    VALUES (pr.tenant_id, pr.id, d.id, r.id, 'removed', v_label, r.rev, v_note, p_actor, prof.full_name);

  ELSE
    RAISE EXCEPTION 'Unknown action' USING ERRCODE = '22023';
  END CASE;

  RETURN jsonb_build_object('drawing_id', d.id, 'revision_id', r.id, 'status', r.status);
END $$;
REVOKE ALL ON FUNCTION public.stab21_drawing_act(uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stab21_drawing_act(uuid, uuid, text, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.stab21_event_immutable() FROM PUBLIC, anon, authenticated;

-- The API picks up the new tables and their links straight away.
NOTIFY pgrst, 'reload schema';
