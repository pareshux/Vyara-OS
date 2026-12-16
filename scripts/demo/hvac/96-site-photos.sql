-- Capability: Revenue + Field Operations (demo data) — STAB-22
-- Photos with the HVAC demo company's site updates and site visits, so the
-- Site updates page and project Activity show what posting a photo looks
-- like. Standalone; runs once (skips if already loaded). Safe to paste into
-- the SQL editor as it is.
DO $$
DECLARE
  tid uuid; x record; e project_stage_event; v field_visit; a uuid;
BEGIN
  SELECT id INTO tid FROM tenant WHERE slug = 'hvac-demo';
  IF tid IS NULL THEN RAISE NOTICE 'No HVAC demo company — skipped'; RETURN; END IF;
  IF EXISTS (SELECT 1 FROM attachment WHERE tenant_id = tid AND storage_path LIKE '%/demo/smile-cassettes.jpg') THEN
    RAISE NOTICE 'Site photos already loaded — skipped'; RETURN;
  END IF;

  -- Photos posted with a stage update: same person, same stage, a minute or two before the update.
  FOR x IN SELECT * FROM (VALUES
      ('Vatsalya%', 'Ducting complete on all floors%', 'vatsalya-ducting-floor4.jpg', 'Ducting — floor 4 corridor', -4),
      ('Vatsalya%', 'Ducting complete on all floors%', 'vatsalya-plant-room.jpg', 'Plant room — chiller headers', -5),
      ('Smile Care%', '4 of 6 cassettes mounted%', 'smile-cassettes.jpg', 'Cassettes mounted — ground floor', -2),
      ('Orbit%', 'Air balancing done on all 12 floors%', 'orbit-balancing.jpg', 'Air balancing — floor 7 readings', -3),
      ('Vatsalya%', 'Raised with Kiran Bhatt%', 'vatsalya-panel-room.jpg', 'LT panel room — plaster and door pending', -6)
    ) AS t(proj, note_like, file, title, mins)
  LOOP
    SELECT ev.* INTO e FROM project_stage_event ev JOIN project p ON p.id = ev.project_id
     WHERE ev.tenant_id = tid AND p.name LIKE x.proj AND ev.kind = 'note' AND ev.note LIKE x.note_like
     ORDER BY ev.occurred_at DESC LIMIT 1;
    IF e.id IS NULL THEN CONTINUE; END IF;
    SELECT id INTO a FROM attachment WHERE tenant_id = tid AND entity_type = 'project' AND entity_id = e.project_id
       AND storage_path LIKE '%/demo/' || x.file AND deleted_at IS NULL LIMIT 1;
    IF a IS NULL THEN
      INSERT INTO attachment (tenant_id, entity_type, entity_id, kind, storage_path, mime_type, size_bytes, title, metadata, created_at, created_by)
      VALUES (tid, 'project', e.project_id, 'photo', tid || '/attachment/project/demo/' || x.file, 'image/jpeg', 180000, x.title,
              jsonb_build_object('work_id', e.work_id, 'stage_id', e.pipeline_stage_id),
              e.occurred_at + make_interval(mins => x.mins), e.actor_id)
      RETURNING id INTO a;
    END IF;
    INSERT INTO project_stage_event (tenant_id, project_id, work_id, pipeline_stage_id, pipeline_substage_id, stage_label, substage_label,
                                     kind, note, attachment_id, actor_id, actor_name, occurred_at, created_at)
    VALUES (tid, e.project_id, e.work_id, e.pipeline_stage_id, e.pipeline_substage_id, e.stage_label, e.substage_label,
            'file', x.title, a, e.actor_id, e.actor_name, e.occurred_at + make_interval(mins => x.mins), e.occurred_at + make_interval(mins => x.mins));
  END LOOP;

  -- Photos taken on the latest site visits.
  FOR x IN SELECT * FROM (VALUES
      ('Plant-room piping: headers welded%', 'visit-vatsalya-valves.jpg', 'Valve station — in progress'),
      ('Plant-room piping: headers welded%', 'visit-vatsalya-headers.jpg', 'Headers welded'),
      ('FCU hanging on floor 2%', 'visit-vatsalya-fcu.jpg', 'FCUs hung — floor 2'),
      ('Motor drawing 14.8 A%', 'visit-aaroha-ahu.jpg', 'AHU belt and filter')
    ) AS t(note_like, file, title)
  LOOP
    SELECT fv.* INTO v FROM field_visit fv WHERE fv.tenant_id = tid AND fv.state = 'completed' AND fv.notes_text LIKE x.note_like
     ORDER BY fv.visited_at DESC LIMIT 1;
    IF v.id IS NULL THEN CONTINUE; END IF;
    INSERT INTO attachment (tenant_id, entity_type, entity_id, kind, storage_path, mime_type, size_bytes, title, metadata, created_at, created_by)
    VALUES (tid, 'field_visit', v.id, 'photo', tid || '/attachment/field_visit/demo/' || x.file, 'image/jpeg', 180000, x.title, '{}',
            v.visited_at - interval '20 minutes', v.user_id);
  END LOOP;
  RAISE NOTICE 'Site photos loaded';
END $$;
