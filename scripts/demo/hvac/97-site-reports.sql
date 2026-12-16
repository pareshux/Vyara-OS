-- Capability: Revenue + Field Operations (demo data) — STAB-24/25/26
-- Two weeks of daily site reports for the HVAC demo company's running sites,
-- so the Sites page, the site diary and the evening summary have a story:
--   * Vatsalya Hospital — reported every working day by the site supervisor,
--     crew of 14–22, ducting / insulation / piping / FCUs used daily, the
--     LT panel room hold-up, today's FCU and insulation lorry received.
--   * Orbit Corporate Park — testing & balancing, reported by the PM.
--   * Smile Care — small job, reported until yesterday; nothing today.
--   * Riverfront Square — on hold for drawing approval; reports now and then,
--     nothing in the last 4 days.
-- Standalone; runs once (skips if the company already has site reports).
-- Dates are relative to the day it runs. Safe to paste into the SQL editor.
DO $$
DECLARE
  tid uuid; imran uuid; sanjay uuid; vat uuid; orb uuid; smi uuid; riv uuid;
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  d date; i int; r uuid; at timestamptz; k int;
  p_duct uuid; p_ins uuid; p_pipe uuid; p_fcu uuid; p_cas uuid; p_split uuid;
  ph_vat1 uuid; ph_vat2 uuid; ph_orb uuid; ph_smi uuid; ph_panel uuid;
  vat_work text[] := ARRAY[
    'GI ducting on floor 3 east wing — main trunk and branches up to grid 7. FCU hanging continued on floor 2.',
    'Insulation on floor 2 supply ducts done (corridor side). Chilled-water risers 1 and 2 clamped up to floor 4.',
    'FCUs hung on floor 3 west wing (12 nos). Drain piping for floor 2 FCUs with slope check.',
    'Plant room: chiller headers welded and supported; valve station fit-up started. Floor 4 ducting started.',
    'OT ducting with HEPA boxes on floor 1 — two theatres done. Insulation on floor 3 trunk.',
    'Pressure test of riser 1 (floors 1–2) held at 10 bar for 2 hours, no drop. FCU connections on floor 2.',
    'Floor 4 ducting branches and diffuser collars. Insulation touch-up on floor 1 after the electrician''s work.'];
  vat_plan text[] := ARRAY[
    'Floor 3 west wing ducting; start insulation of floor 3 trunk.',
    'Hang FCUs on floor 3 west; continue risers to the terrace.',
    'Floor 3 drain piping; plant room valve station.',
    'Finish valve station; floor 4 ducting west wing.',
    'Pressure test riser 1; OT theatre 3 ducting.',
    'Riser 2 pressure test; FCU connections floor 3.',
    'Floor 4 insulation; prepare for riser 3 test.'];
  orb_work text[] := ARRAY[
    'TAB on floors 5–6: air flow readings at every diffuser, 4 outlets adjusted. AHU-5 fan speed set.',
    'Chilled-water balancing on risers A and B; flow at AHU-7 low — strainer cleaned, now within 5%.',
    'TAB floors 7–8 done. Noise check in the conference rooms on floor 8 — within limits.',
    'BMS points checked for AHUs 1–6 with the BMS vendor; two sensors re-wired.',
    'Floors 9–10 air balancing. Insulation touch-ups on the floor 9 shaft (40 sqm).',
    'Floors 11–12 balancing done. Started the TAB report draft.'];
BEGIN
  SELECT id INTO tid FROM tenant WHERE slug = 'hvac-demo';
  IF tid IS NULL THEN RAISE NOTICE 'No HVAC demo company — skipped'; RETURN; END IF;
  IF EXISTS (SELECT 1 FROM site_report WHERE tenant_id = tid) THEN RAISE NOTICE 'Site reports already loaded — skipped'; RETURN; END IF;
  SELECT p.id INTO imran  FROM user_profile p JOIN auth.users u ON u.id = p.id WHERE u.email = 'site@sheetalam.demo';
  SELECT p.id INTO sanjay FROM user_profile p JOIN auth.users u ON u.id = p.id WHERE u.email = 'pm@sheetalam.demo';
  SELECT id INTO vat FROM project WHERE tenant_id = tid AND name LIKE 'Vatsalya%' AND deleted_at IS NULL LIMIT 1;
  SELECT id INTO orb FROM project WHERE tenant_id = tid AND name LIKE 'Orbit%' AND deleted_at IS NULL LIMIT 1;
  SELECT id INTO smi FROM project WHERE tenant_id = tid AND name LIKE 'Smile Care%' AND deleted_at IS NULL LIMIT 1;
  SELECT id INTO riv FROM project WHERE tenant_id = tid AND name LIKE 'Riverfront%' AND deleted_at IS NULL LIMIT 1;
  SELECT id INTO p_duct  FROM product WHERE tenant_id = tid AND name = 'GI ducting (fabricated)' LIMIT 1;
  SELECT id INTO p_ins   FROM product WHERE tenant_id = tid AND name = 'Nitrile rubber insulation 19 mm' LIMIT 1;
  SELECT id INTO p_pipe  FROM product WHERE tenant_id = tid AND name = 'MS chilled-water pipe 100 mm' LIMIT 1;
  SELECT id INTO p_fcu   FROM product WHERE tenant_id = tid AND name = 'Fan coil unit 800 CFM' LIMIT 1;
  SELECT id INTO p_cas   FROM product WHERE tenant_id = tid AND name = 'Cassette AC 2 TR' LIMIT 1;
  SELECT id INTO p_split FROM product WHERE tenant_id = tid AND name = 'Split AC 1.5 TR inverter' LIMIT 1;
  -- Photos already on the projects (from 96-site-photos.sql).
  SELECT id INTO ph_vat1  FROM attachment WHERE tenant_id = tid AND entity_id = vat AND storage_path LIKE '%/vatsalya-ducting-floor4.jpg' LIMIT 1;
  SELECT id INTO ph_vat2  FROM attachment WHERE tenant_id = tid AND entity_id = vat AND storage_path LIKE '%/vatsalya-plant-room.jpg' LIMIT 1;
  SELECT id INTO ph_panel FROM attachment WHERE tenant_id = tid AND entity_id = vat AND storage_path LIKE '%/vatsalya-panel-room.jpg' LIMIT 1;
  SELECT id INTO ph_orb   FROM attachment WHERE tenant_id = tid AND entity_id = orb AND storage_path LIKE '%/orbit-balancing.jpg' LIMIT 1;
  SELECT id INTO ph_smi   FROM attachment WHERE tenant_id = tid AND entity_id = smi AND storage_path LIKE '%/smile-cassettes.jpg' LIMIT 1;

  FOR i IN REVERSE 13..0 LOOP
    d := today - i;
    k := 13 - i;  -- 0 … 13, oldest first
    -- Sent in the evening; today's a little before now.
    at := least((d + time '18:20' + make_interval(mins => (k * 7) % 40)) AT TIME ZONE 'Asia/Kolkata', now() - interval '25 minutes');
    CONTINUE WHEN extract(isodow FROM d) = 7;  -- no work on Sundays

    -- Vatsalya Hospital: every working day.
    IF vat IS NOT NULL AND imran IS NOT NULL THEN
      INSERT INTO site_report (tenant_id, project_id, report_date, reporter_id, reporter_name, work_done, people_on_site,
                               tomorrow_plan, holdup, photo_ids, created_at, updated_at)
      VALUES (tid, vat, d, imran, 'Imran Shaikh',
              CASE WHEN i = 0 THEN 'FCU and insulation lorry (DC/2026-27/0007) unloaded and stacked in the basement store. Floor 3 east wing FCUs hung (14 nos); insulation on floor 3 trunk ducting.'
                   ELSE vat_work[1 + k % 7] END,
              14 + (k * 5) % 9,
              vat_plan[1 + k % 7],
              CASE WHEN i <= 9 THEN 'LT panel room still not handed over by the customer — power & control cabling can''t start. Raised again with Kiran Bhatt.' END,
              CASE WHEN i = 0 THEN array_remove(ARRAY[ph_vat1, ph_vat2], NULL)
                   WHEN i = 6 THEN array_remove(ARRAY[ph_panel], NULL) ELSE '{}' END,
              at, at)
      RETURNING id INTO r;
      INSERT INTO site_report_material (tenant_id, report_id, project_id, report_date, kind, product_id, item, qty, unit, sort_order)
      SELECT tid, r, vat, d, x.kind, x.pid, x.item, x.qty, x.unit, x.n FROM (VALUES
        ('used', p_duct, 'GI ducting (fabricated)', (110 + (k * 37) % 90)::numeric, 'sqm', 1),
        ('used', p_ins,  'Nitrile rubber insulation 19 mm', (220 + (k * 53) % 160)::numeric, 'sqm', 2),
        ('used', p_pipe, 'MS chilled-water pipe 100 mm', (24 + (k * 11) % 30)::numeric, 'mtr', 3),
        ('used', p_fcu,  'Fan coil unit 800 CFM', (8 + (k * 3) % 7)::numeric, 'nos', 4)
      ) AS x(kind, pid, item, qty, unit, n);
      IF i = 0 THEN
        INSERT INTO site_report_material (tenant_id, report_id, project_id, report_date, kind, product_id, item, qty, unit, sort_order) VALUES
          (tid, r, vat, d, 'received', p_fcu, 'Fan coil unit 800 CFM', 60, 'nos', 5),
          (tid, r, vat, d, 'received', p_ins, 'Nitrile rubber insulation 19 mm', 6000, 'sqm', 6);
      END IF;
    END IF;

    -- Orbit Corporate Park: testing & balancing, most working days.
    IF orb IS NOT NULL AND sanjay IS NOT NULL AND (i = 0 OR k % 4 <> 3) THEN
      INSERT INTO site_report (tenant_id, project_id, report_date, reporter_id, reporter_name, work_done, people_on_site,
                               tomorrow_plan, photo_ids, created_at, updated_at)
      VALUES (tid, orb, d, sanjay, 'Sanjay Mehta', orb_work[1 + k % 6], 6 + k % 4,
              CASE WHEN i = 0 THEN 'Walk-through with the client''s MEP head for the TAB report.' ELSE 'Continue balancing on the next two floors.' END,
              CASE WHEN i = 0 THEN array_remove(ARRAY[ph_orb], NULL) ELSE '{}' END, at, at)
      RETURNING id INTO r;
      IF orb_work[1 + k % 6] LIKE '%40 sqm%' THEN
        INSERT INTO site_report_material (tenant_id, report_id, project_id, report_date, kind, product_id, item, qty, unit, sort_order)
        VALUES (tid, r, orb, d, 'used', p_ins, 'Nitrile rubber insulation 19 mm', 40, 'sqm', 1);
      END IF;
    END IF;

    -- Smile Care: the small job, from the day the units arrived until yesterday.
    IF smi IS NOT NULL AND imran IS NOT NULL AND i BETWEEN 1 AND 6 THEN
      INSERT INTO site_report (tenant_id, project_id, report_date, reporter_id, reporter_name, work_done, people_on_site,
                               tomorrow_plan, holdup, photo_ids, created_at, updated_at)
      VALUES (tid, smi, d, imran, 'Imran Shaikh',
              CASE i WHEN 6 THEN 'Units received at the clinic. Marked cassette positions with the interior contractor.'
                     WHEN 5 THEN 'Copper piping and drain lines for cassettes 1–3 laid above the false ceiling grid.'
                     WHEN 4 THEN 'Cassettes 1 and 2 mounted in the waiting area.'
                     WHEN 3 THEN 'Cassette 3 mounted in operatory 1. Split units: brackets fixed in the doctors'' cabins.'
                     WHEN 2 THEN 'Cassette 4 mounted in operatory 2. Split unit 1 installed.'
                     ELSE 'Piping for cassettes 5 and 6 done; waiting for the false-ceiling openings in the X-ray room.' END,
              3 + i % 2,
              'Mount cassettes 5 and 6 once the openings are cut.',
              CASE WHEN i = 1 THEN 'Interior contractor hasn''t cut the false-ceiling openings in the X-ray room.' END,
              CASE WHEN i = 2 THEN array_remove(ARRAY[ph_smi], NULL) ELSE '{}' END,
              at, at)
      RETURNING id INTO r;
      IF i = 6 THEN
        INSERT INTO site_report_material (tenant_id, report_id, project_id, report_date, kind, product_id, item, qty, unit, sort_order) VALUES
          (tid, r, smi, d, 'received', p_cas, 'Cassette AC 2 TR', 6, 'nos', 1),
          (tid, r, smi, d, 'received', p_split, 'Split AC 1.5 TR inverter', 4, 'nos', 2);
      ELSIF i IN (4, 3, 2) THEN
        INSERT INTO site_report_material (tenant_id, report_id, project_id, report_date, kind, product_id, item, qty, unit, sort_order)
        VALUES (tid, r, smi, d, 'used', p_cas, 'Cassette AC 2 TR', CASE WHEN i = 4 THEN 2 ELSE 1 END, 'nos', 1);
        IF i = 2 THEN
          INSERT INTO site_report_material (tenant_id, report_id, project_id, report_date, kind, product_id, item, qty, unit, sort_order)
          VALUES (tid, r, smi, d, 'used', p_split, 'Split AC 1.5 TR inverter', 1, 'nos', 2);
        END IF;
      END IF;
    END IF;

    -- Riverfront Square: on hold for drawings; a report now and then.
    IF riv IS NOT NULL AND sanjay IS NOT NULL AND i IN (12, 9, 6, 4) THEN
      INSERT INTO site_report (tenant_id, project_id, report_date, reporter_id, reporter_name, work_done, people_on_site,
                               tomorrow_plan, holdup, created_at, updated_at)
      VALUES (tid, riv, d, sanjay, 'Sanjay Mehta',
              CASE i WHEN 12 THEN 'Joint survey of shaft openings with the civil contractor; 3 openings on level 2 undersized — marked.'
                     WHEN 9 THEN 'Checked the roof for the chiller and AHU plinths with the structural consultant.'
                     WHEN 6 THEN 'Site visit only — no HVAC work possible until the ducting layout is approved.'
                     ELSE 'Food-court kitchen exhaust routes walked with the mall''s fit-out team.' END,
              2,
              'Follow up with Prism MEP on Rev-B.',
              'Ducting layout Rev-B with Prism MEP for approval since ' || to_char(today - 19, 'DD Mon') || ' — no ducting or piping can start.',
              at, at);
    END IF;
  END LOOP;
  RAISE NOTICE 'Site reports loaded: %', (SELECT count(*) FROM site_report WHERE tenant_id = tid);
END $$;
