-- Capability: Customer Success (demo data) — ARCH-008
-- Service contracts (one in the defect liability period, one paid AMC) and
-- complaints at different steps.

CREATE OR REPLACE FUNCTION pg_temp.kstage(k text) RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT id FROM complaint_stage WHERE (tenant_id IS NULL OR tenant_id = pg_temp.tid()) AND stage_key = k ORDER BY tenant_id NULLS LAST LIMIT 1 $$;

CREATE OR REPLACE FUNCTION pg_temp.kmove(c uuid, sk text, at timestamptz, by text, remark text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE f uuid;
BEGIN
  SELECT current_stage_id INTO f FROM complaint WHERE id = c;
  UPDATE complaint SET current_stage_id = pg_temp.kstage(sk), updated_at = at, updated_by = pg_temp.u(by),
         triaged_at  = CASE WHEN sk = 'triaged' THEN at ELSE triaged_at END,
         resolved_at = CASE WHEN sk = 'resolved' THEN at ELSE resolved_at END,
         resolved_by = CASE WHEN sk = 'resolved' THEN pg_temp.u(by) ELSE resolved_by END,
         closed_at   = CASE WHEN sk = 'closed' THEN at ELSE closed_at END,
         closed_by   = CASE WHEN sk = 'closed' THEN pg_temp.u(by) ELSE closed_by END
   WHERE id = c;
  INSERT INTO complaint_stage_history (tenant_id, complaint_id, from_stage_id, to_stage_id, actor_id, remark, created_at)
  VALUES (pg_temp.tid(), c, f, pg_temp.kstage(sk), pg_temp.u(by), remark, at);
  PERFORM pg_temp.stamp_entity(c, at, pg_temp.u(by));
END $$;

CREATE OR REPLACE FUNCTION pg_temp.mkcomplaint(p_title text, p_desc text, p_type text, p_sev text, p_firm text, p_contact text, p uuid, amc uuid,
    at timestamptz, by text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE c uuid;
BEGIN
  INSERT INTO complaint (tenant_id, title, description, type_id, severity_id, current_stage_id, firm_id, reported_by_contact_id, project_id,
                         amc_contract_id, logged_at, created_at, created_by, updated_at, updated_by)
  VALUES (pg_temp.tid(), p_title, p_desc, pg_temp.code_id('complaint_type_master', p_type), pg_temp.code_id('severity_master', p_sev),
          pg_temp.kstage('logged'), pg_temp.firm(p_firm), pg_temp.contact(p_contact), p, amc, at, at, pg_temp.u(by), at, pg_temp.u(by))
  RETURNING id INTO c;
  INSERT INTO complaint_stage_history (tenant_id, complaint_id, from_stage_id, to_stage_id, actor_id, remark, created_at)
  VALUES (pg_temp.tid(), c, NULL, pg_temp.kstage('logged'), pg_temp.u(by), 'Complaint logged', at);
  PERFORM pg_temp.stamp_entity(c, at, pg_temp.u(by));
  RETURN c;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.kassign(c uuid, who text, at timestamptz, by text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  UPDATE complaint SET assignee_id = pg_temp.u(who), assigned_at = at, assigned_by = pg_temp.u(by), updated_at = at WHERE id = c;
  PERFORM pg_temp.kmove(c, 'assigned', at, by, 'Assigned to ' || (SELECT full_name FROM user_profile WHERE id = pg_temp.u(who)));
END $$;

DO $$
DECLARE amc1 uuid; amc2 uuid; c uuid; v uuid; ravi text := 'service@sheetalam.demo'; pm text := 'pm@sheetalam.demo'; i int;
BEGIN
  -- ── Aaroha: preventive maintenance during the defect liability period ──
  INSERT INTO amc_contract (tenant_id, title, scope, firm_id, project_id, source_sales_order_id, start_date, end_date, value, visit_frequency,
                            visits_per_year, status, activated_at, activated_by, created_at, created_by, updated_at, updated_by)
  VALUES (pg_temp.tid(), 'Aaroha — preventive maintenance during defect liability period',
          'Quarterly preventive maintenance of chillers, cleanroom AHUs, pumps and BMS; breakdown calls within 4 hours. Free during the 12-month DLP. Comprehensive AMC to be offered before it ends.',
          pg_temp.firm('aaroha'), pg_temp.proj('p4'), pg_temp.ord('p4'), pg_temp.d(60), pg_temp.d(60) + 365, 0, 'quarterly', 4, 'active',
          pg_temp.t(60, '11:00'), pg_temp.u(pm), pg_temp.t(60, '10:40'), pg_temp.u(pm), pg_temp.t(60, '11:00'), pg_temp.u(pm))
  RETURNING id INTO amc1;
  PERFORM pg_temp.stamp_entity(amc1, pg_temp.t(60, '11:00'), pg_temp.u(pm));
  FOR i IN 1 .. 4 LOOP
    INSERT INTO amc_visit_schedule (tenant_id, amc_contract_id, visit_number, scheduled_date, scheduled_window, status, created_at, updated_at)
    VALUES (pg_temp.tid(), amc1, i, pg_temp.d(60) + 30 + (i - 1) * 91, 'Morning', 'scheduled', pg_temp.t(60, '11:00'), pg_temp.t(60, '11:00'));
  END LOOP;
  v := pg_temp.visit(ravi, 30, '10:00', 210, 'amc_visit', 'POSITIVE', pg_temp.proj('p4'), NULL, NULL, pg_temp.contact('aaroha'), 'Aaroha Life Sciences, Ankleshwar',
       'PM visit 1: chiller log readings normal, AHU pre-filters replaced, HEPA ΔP within limits, BMS alarms reviewed with operators.');
  UPDATE amc_visit_schedule SET status = 'done', done_at = pg_temp.t(30, '13:30'), done_by = pg_temp.u(ravi), field_visit_id = v,
         notes = 'All OK. Pre-filters for AHU-1 to 6 replaced.', confirmed_by_contact_id = pg_temp.contact('aaroha'), updated_at = pg_temp.t(30, '13:30')
   WHERE amc_contract_id = amc1 AND visit_number = 1;

  -- ── Vatsalya: paid AMC on the existing OPD block (split units) ──
  INSERT INTO amc_contract (tenant_id, title, scope, firm_id, start_date, end_date, value, visit_frequency, visits_per_year, status,
                            activated_at, activated_by, created_at, created_by, updated_at, updated_by)
  VALUES (pg_temp.tid(), 'Vatsalya Hospital — OPD block split ACs (48 units), comprehensive AMC',
          'Comprehensive AMC including gas top-up and spares (compressor excluded). Quarterly service; breakdown calls within 8 hours.',
          pg_temp.firm('vatsalya'), pg_temp.d(200), pg_temp.d(200) + 365, 185000, 'quarterly', 4, 'active',
          pg_temp.t(200, '12:00'), pg_temp.u('owner@sheetalam.demo'), pg_temp.t(201, '15:00'), pg_temp.u('sales@sheetalam.demo'), pg_temp.t(200, '12:00'), pg_temp.u('owner@sheetalam.demo'))
  RETURNING id INTO amc2;
  PERFORM pg_temp.stamp_entity(amc2, pg_temp.t(200, '12:00'), pg_temp.u('owner@sheetalam.demo'));
  FOR i IN 1 .. 4 LOOP
    INSERT INTO amc_visit_schedule (tenant_id, amc_contract_id, visit_number, scheduled_date, scheduled_window, status, done_at, done_by, notes, created_at, updated_at)
    VALUES (pg_temp.tid(), amc2, i, pg_temp.d(200) + 15 + (i - 1) * 91, 'Morning',
            CASE WHEN i <= 2 THEN 'done' ELSE 'scheduled' END,
            CASE WHEN i <= 2 THEN pg_temp.t(200 - 15 - (i - 1) * 91, '13:00') END, CASE WHEN i <= 2 THEN pg_temp.u(ravi) END,
            CASE i WHEN 1 THEN 'All 48 units serviced; 3 needed gas top-up.' WHEN 2 THEN 'Serviced; OPD room 7 indoor fan motor replaced.' END,
            pg_temp.t(200, '12:00'), pg_temp.t(200, '12:00'));
  END LOOP;
  -- Visit 3 fell due 3 days ago and hasn't happened yet (shows as overdue).
  UPDATE amc_visit_schedule SET scheduled_date = pg_temp.d(3) WHERE amc_contract_id = amc2 AND visit_number = 3;

  -- ── Complaints ──
  -- Closed last month.
  c := pg_temp.mkcomplaint('Cleanroom 4 — pressure dropping below +10 Pa',
       'Room 4 differential pressure drifting to +6 Pa in the afternoons; QA flagged it in the daily log.', 'performance_below_spec', 'medium',
       'aaroha', 'aaroha', pg_temp.proj('p4'), amc1, pg_temp.t(41, '10:20'), ravi);
  PERFORM pg_temp.kassign(c, ravi, pg_temp.t(41, '10:30'), pm);
  PERFORM pg_temp.kmove(c, 'in_progress', pg_temp.t(41, '11:00'), ravi, 'Started work');
  PERFORM pg_temp.visit(ravi, 40, '10:30', 150, 'complaint_visit', 'POSITIVE', pg_temp.proj('p4'), NULL, NULL, pg_temp.contact('aaroha'), 'Aaroha Life Sciences, Ankleshwar',
       'Return-air damper of room 4 had slipped on its shaft. Re-set and locked; pressure back to +12 Pa.');
  UPDATE complaint SET resolution_notes = 'Return-air damper re-set and locked; pressure stable at +12 Pa for 48 hours.', root_cause = 'Damper linkage loose' WHERE id = c;
  PERFORM pg_temp.kmove(c, 'resolved', pg_temp.t(40, '13:15'), ravi, 'Fixed');
  PERFORM pg_temp.kmove(c, 'closed', pg_temp.t(37, '12:00'), pm, 'Customer confirmed after 48 hours');

  -- In progress: AHU tripping (high).
  c := pg_temp.mkcomplaint('AHU-3 tripping on overload',
       'AHU-3 (tablet compression) trips 2–3 times a day since Monday. Production is running with the door closed.', 'breakdown', 'high',
       'aaroha', 'aaroha', pg_temp.proj('p4'), amc1, pg_temp.t(3, '09:40'), pm);
  PERFORM pg_temp.kassign(c, ravi, pg_temp.t(3, '09:55'), pm);
  PERFORM pg_temp.kmove(c, 'in_progress', pg_temp.t(3, '11:30'), ravi, 'Started work');
  PERFORM pg_temp.visit(ravi, 2, '10:15', 180, 'breakdown_response', 'FOLLOWUP', pg_temp.proj('p4'), NULL, NULL, pg_temp.contact('aaroha'), 'Aaroha Life Sciences, Ankleshwar',
       'Motor drawing 14.8 A against 12.5 A rated. Belt over-tensioned and fine filter choked. Belt re-tensioned, filter to be replaced — spare ordered.');
  INSERT INTO activity (tenant_id, entity_type, entity_id, type, actor_id, content, created_at)
  VALUES (pg_temp.tid(), 'complaint', c, 'note', pg_temp.u(ravi), jsonb_build_object('note', 'Fine filter for AHU-3 arriving tomorrow; will replace and monitor current for a day.'), pg_temp.t(1, '17:20'));

  -- Just logged this morning: not picked up yet.
  c := pg_temp.mkcomplaint('OPD room 12 split AC not cooling',
       'Doctor reports the room stays at 29 °C. Indoor unit running, outdoor fan not starting.', 'breakdown', 'medium',
       'vatsalya', 'vatsalya_eng', NULL, amc2, LEAST(now() - interval '20 minutes', pg_temp.t(0, '09:50')), 'sales@sheetalam.demo');
END $$;
