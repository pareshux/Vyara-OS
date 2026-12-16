-- Capability: Revenue (demo data) — STAB-21
-- Drawing register for the HVAC demo company (Sheetalam Climate Systems).
-- Standalone: needs migration 0099 and the rest of the demo loaded. Runs once
-- (does nothing if the company already has drawings). Safe to paste into the
-- SQL editor as it is.
DO $$
DECLARE
  tid uuid; nidhi uuid; sanjay uuid; p uuid; d uuid; r uuid; a uuid;
  base timestamptz := date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata';
BEGIN
  SELECT id INTO tid FROM tenant WHERE slug = 'hvac-demo';
  IF tid IS NULL THEN RAISE NOTICE 'No HVAC demo company — skipped'; RETURN; END IF;
  IF EXISTS (SELECT 1 FROM project_drawing WHERE tenant_id = tid) THEN RAISE NOTICE 'Drawings already loaded — skipped'; RETURN; END IF;
  SELECT p2.id INTO nidhi  FROM user_profile p2 JOIN auth.users u ON u.id = p2.id WHERE u.email = 'design@sheetalam.demo';
  SELECT p2.id INTO sanjay FROM user_profile p2 JOIN auth.users u ON u.id = p2.id WHERE u.email = 'pm@sheetalam.demo';

  CREATE TEMP TABLE IF NOT EXISTS _dr (
    proj text, num text, title text, disc text, rev text, rev_no int, file text,
    added int, sent int, sent_to text, decided int, decision text, by_name text, by_org text, comments text, signed text
  ) ON COMMIT DROP;
  TRUNCATE _dr;
  INSERT INTO _dr VALUES
    -- Vatsalya Hospital: approved after two rounds of comments (installation is under way).
    ('Vatsalya%', 'SCS-VMH-M-101', 'Ducting layout — floors 1 to 4', 'Ducting', 'Rev-A', 0, 'vatsalya-m101-rev-a.pdf', 140, 139, 'Prism MEP Consultants', 132, 'rejected', 'Ar. Neeraj Kothari', 'Prism MEP Consultants', 'FCU positions in wards clash with the medical gas line. Shift FCUs to the corridor side and add access panels.', NULL),
    ('Vatsalya%', 'SCS-VMH-M-101', 'Ducting layout — floors 1 to 4', 'Ducting', 'Rev-B', 1, 'vatsalya-m101-rev-b.pdf', 128, 127, 'Prism MEP Consultants', 120, 'approved_with_comments', 'Ar. Neeraj Kothari', 'Prism MEP Consultants', 'OK. Increase OT supply diffusers to 6 per theatre and show the HEPA boxes.', NULL),
    ('Vatsalya%', 'SCS-VMH-M-101', 'Ducting layout — floors 1 to 4', 'Ducting', 'Rev-C', 2, 'vatsalya-shop-drawings-rev-c.pdf', 118, 117, 'Prism MEP Consultants', 114, 'approved', 'Ar. Neeraj Kothari', 'Prism MEP Consultants', NULL, 'vatsalya-m101-approval-mail.pdf'),
    ('Vatsalya%', 'SCS-VMH-M-201', 'Chilled water piping schematic', 'Piping', 'Rev-A', 0, 'vatsalya-m201-rev-a.pdf', 138, 137, 'Prism MEP Consultants', 129, 'approved_with_comments', 'Ar. Neeraj Kothari', 'Prism MEP Consultants', 'Add a bypass at the farthest AHU and show balancing valves on every riser.', NULL),
    ('Vatsalya%', 'SCS-VMH-M-201', 'Chilled water piping schematic', 'Piping', 'Rev-B', 1, 'vatsalya-m201-rev-b.pdf', 120, 119, 'Prism MEP Consultants', 114, 'approved', 'Ar. Neeraj Kothari', 'Prism MEP Consultants', NULL, NULL),
    ('Vatsalya%', 'SCS-VMH-M-301', 'Plant room layout (terrace)', 'Plant room', 'Rev-A', 0, 'vatsalya-m301-rev-a.pdf', 136, 135, 'Prism MEP Consultants', 116, 'approved', 'Ar. Neeraj Kothari', 'Prism MEP Consultants', NULL, NULL),
    -- Riverfront Square mall: Rev-B with the consultant, past target (the project is blocked on this).
    ('Riverfront%', 'SCS-RSM-M-101', 'Ducting layout — retail levels and food court', 'Ducting', 'Rev-A', 0, 'riverfront-m101-rev-a.pdf', 26, 25, 'Prism MEP Consultants', 22, 'rejected', 'Ar. Neeraj Kothari', 'Prism MEP Consultants', 'Food-court supply too low for kitchen make-up air. Recheck the heat load for the kitchens and resubmit.', NULL),
    ('Riverfront%', 'SCS-RSM-M-101', 'Ducting layout — retail levels and food court', 'Ducting', 'Rev-B', 1, 'riverfront-m101-rev-b.pdf', 20, 19, 'Prism MEP Consultants', NULL, NULL, NULL, NULL, NULL, NULL),
    ('Riverfront%', 'SCS-RSM-M-201', 'Refrigerant and drain piping', 'Piping', 'Rev-B', 1, 'riverfront-m201-rev-b.pdf', 20, 19, 'Prism MEP Consultants', NULL, NULL, NULL, NULL, NULL, NULL),
    ('Riverfront%', 'SCS-RSM-M-301', 'Roof chiller and AHU layout', 'Plant room', 'Rev-A', 0, 'riverfront-m301-rev-a.pdf', 20, 19, 'Prism MEP Consultants', 15, 'approved_with_comments', 'Ar. Neeraj Kothari', 'Prism MEP Consultants', 'OK subject to the structural consultant confirming the roof load.', NULL),
    -- Orbit Corporate Park: approved by the developer's MEP head.
    ('Orbit%', 'SCS-OCP-M-101', 'Typical floor ducting (floors 1–12)', 'Ducting', 'Rev-B', 1, 'orbit-shop-drawings.pdf', 205, 204, 'Orbit Infraspace LLP', 198, 'approved', 'Jignesh Parikh', 'Orbit Infraspace LLP', NULL, NULL),
    ('Orbit%', 'SCS-OCP-M-201', 'Chilled water riser', 'Piping', 'Rev-B', 1, 'orbit-m201-rev-b.pdf', 205, 204, 'Orbit Infraspace LLP', 198, 'approved', 'Jignesh Parikh', 'Orbit Infraspace LLP', NULL, NULL),
    -- Aaroha cleanroom: approved by the customer's engineering manager.
    ('Aaroha%', 'SCS-ALS-M-101', 'Cleanroom layout and ducting', 'Cleanroom', 'Rev-A', 0, 'aaroha-shop-drawings.pdf', 302, 301, 'Aaroha Life Sciences Pvt Ltd', 299, 'approved', 'Suresh Nair', 'Aaroha Life Sciences Pvt Ltd', NULL, NULL),
    -- Sunrise school: schematic in progress, not sent yet.
    ('Sunrise%', 'SCS-SIS-M-001', 'Auditorium schematic layout', 'Design', 'R0', 0, 'sunrise-m001-r0.pdf', 2, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL);

  DECLARE x record; cur_drawing uuid; cur_key text := ''; lbl text; by_who uuid := nidhi; first_rev boolean;
  BEGIN
    FOR x IN SELECT * FROM _dr ORDER BY proj, num, rev_no LOOP
      SELECT id INTO p FROM project WHERE tenant_id = tid AND name LIKE x.proj AND deleted_at IS NULL LIMIT 1;
      IF p IS NULL THEN CONTINUE; END IF;
      lbl := x.num || ' ' || x.title;
      IF x.proj || x.num <> cur_key THEN
        INSERT INTO project_drawing (tenant_id, project_id, number, title, discipline, created_at, created_by)
        VALUES (tid, p, x.num, x.title, x.disc, base - make_interval(days => x.added) + interval '11 hours', by_who)
        RETURNING id INTO cur_drawing;
        cur_key := x.proj || x.num;
        first_rev := true;
      ELSE
        first_rev := false;
        UPDATE project_drawing_revision SET superseded_at = base - make_interval(days => x.added) + interval '11 hours'
         WHERE drawing_id = cur_drawing AND superseded_at IS NULL;
      END IF;
      -- The drawing file (reuse the one already on the project when it exists).
      SELECT id INTO a FROM attachment WHERE tenant_id = tid AND entity_type = 'project' AND entity_id = p
         AND storage_path LIKE '%/' || x.file AND deleted_at IS NULL LIMIT 1;
      IF a IS NULL THEN
        INSERT INTO attachment (tenant_id, entity_type, entity_id, kind, storage_path, mime_type, size_bytes, title, metadata, created_at, created_by)
        VALUES (tid, 'project', p, 'document', tid || '/attachment/project/demo/' || x.file, 'application/pdf', 52000,
                x.num || ' ' || x.rev || '.pdf', '{"drawing": true}', base - make_interval(days => x.added) + interval '11 hours', by_who)
        RETURNING id INTO a;
      END IF;
      INSERT INTO project_drawing_revision (tenant_id, drawing_id, rev, rev_no, attachment_id, status, created_at, created_by)
      VALUES (tid, cur_drawing, x.rev, x.rev_no, a, 'draft', base - make_interval(days => x.added) + interval '11 hours', by_who)
      RETURNING id INTO r;
      INSERT INTO project_drawing_event (tenant_id, project_id, drawing_id, revision_id, kind, drawing_label, rev, note, actor_id, actor_name, occurred_at, created_at)
      VALUES (tid, p, cur_drawing, r, CASE WHEN first_rev THEN 'added' ELSE 'revised' END,
              lbl, x.rev, NULL, by_who, 'Nidhi Shah', base - make_interval(days => x.added) + interval '11 hours', base - make_interval(days => x.added) + interval '11 hours');
      IF x.sent IS NOT NULL THEN
        UPDATE project_drawing_revision SET status = 'submitted', submitted_to = x.sent_to, submitted_by = sanjay,
               submitted_at = base - make_interval(days => x.sent) + interval '11 hours' WHERE id = r;
        INSERT INTO project_drawing_event (tenant_id, project_id, drawing_id, revision_id, kind, drawing_label, rev, note, approver, actor_id, actor_name, occurred_at, created_at)
        VALUES (tid, p, cur_drawing, r, 'submitted', lbl, x.rev, 'Emailed with the transmittal.', x.sent_to, sanjay, 'Sanjay Mehta',
                base - make_interval(days => x.sent) + interval '11 hours', base - make_interval(days => x.sent) + interval '11 hours');
      END IF;
      IF x.decided IS NOT NULL THEN
        a := NULL;
        IF x.signed IS NOT NULL THEN
          INSERT INTO attachment (tenant_id, entity_type, entity_id, kind, storage_path, mime_type, size_bytes, title, metadata, created_at, created_by)
          VALUES (tid, 'project', p, 'document', tid || '/attachment/project/demo/' || x.signed, 'application/pdf', 21000,
                  'Approval mail — ' || x.num || ' ' || x.rev || '.pdf', '{"drawing": true}', base - make_interval(days => x.decided) + interval '16 hours', sanjay)
          RETURNING id INTO a;
        END IF;
        UPDATE project_drawing_revision SET status = x.decision, decided_on = (base - make_interval(days => x.decided))::date,
               decided_by_name = x.by_name, decided_by_org = x.by_org, decision_note = x.comments, decision_attachment_id = a,
               decision_recorded_by = sanjay WHERE id = r;
        INSERT INTO project_drawing_event (tenant_id, project_id, drawing_id, revision_id, kind, drawing_label, rev, note, approver, actor_id, actor_name, occurred_at, created_at)
        VALUES (tid, p, cur_drawing, r, x.decision, lbl, x.rev, x.comments, x.by_name || ' (' || x.by_org || ')', sanjay, 'Sanjay Mehta',
                base - make_interval(days => x.decided) + interval '16 hours', base - make_interval(days => x.decided) + interval '16 hours');
      END IF;
    END LOOP;
  END;
  RAISE NOTICE 'Drawings loaded: %', (SELECT count(*) FROM project_drawing WHERE tenant_id = tid);
END $$;
