-- Capability: Relationship + Field Operations (demo data) — ARCH-008
-- Leads at every step, the small job won from a lead (P6), and the field team's
-- days: attendance, visits, calls, km claims and expenses.

CREATE TEMP TABLE demo_lead (k text PRIMARY KEY, id uuid) ON COMMIT DROP;
CREATE OR REPLACE FUNCTION pg_temp.lead(k text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT id FROM demo_lead WHERE demo_lead.k = $1 $$;
CREATE OR REPLACE FUNCTION pg_temp.lstage(k text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT id FROM lead_stage WHERE tenant_id IS NULL AND stage_key = k $$;

CREATE OR REPLACE FUNCTION pg_temp.mklead(k text, p_title text, p_seg text, p_source text, p_owner text, at timestamptz,
    p_name text, p_phone text, p_city text, p_est numeric, p_notes text, p_firm text DEFAULT NULL, p_by text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE l uuid; own uuid := pg_temp.u(p_owner); v_by uuid := COALESCE(pg_temp.u(p_by), own);
BEGIN
  INSERT INTO lead (tenant_id, title, segment, source_id, current_stage_id, owner_id, buyer_firm_id, contact_name_raw, contact_phone_raw,
                    city, state, estimated_value, notes, created_at, created_by, updated_at, updated_by, last_activity_at, assigned_at)
  VALUES (pg_temp.tid(), p_title, p_seg, pg_temp.code_id('lead_source', p_source), pg_temp.lstage('new'), own, pg_temp.firm(p_firm),
          p_name, p_phone, p_city, 'Gujarat', p_est, p_notes, at, v_by, at, v_by, at, at)
  RETURNING id INTO l;
  INSERT INTO demo_lead VALUES (k, l);
  INSERT INTO lead_stage_history (tenant_id, lead_id, from_stage_id, to_stage_id, actor_id, remark, created_at)
  VALUES (pg_temp.tid(), l, NULL, pg_temp.lstage('new'), v_by, 'Lead captured', at);
  IF own <> v_by THEN
    INSERT INTO notification (tenant_id, user_id, type, title, body, entity_type, entity_id, created_at)
    SELECT pg_temp.tid(), own, 'lead_assigned', 'New lead: ' || lead_number, p_title || ' — ' || (SELECT full_name FROM user_profile WHERE id = v_by) || ' assigned this to you.',
           'lead', l, now() FROM lead WHERE id = l;
  END IF;
  PERFORM pg_temp.stamp_entity(l, at, v_by);
  RETURN l;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.lmove(l uuid, sk text, by text, at timestamptz, remark text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE from_id uuid;
BEGIN
  SELECT current_stage_id INTO from_id FROM lead WHERE id = l;
  UPDATE lead SET current_stage_id = pg_temp.lstage(sk), updated_at = at, updated_by = pg_temp.u(by), last_activity_at = at WHERE id = l;
  INSERT INTO lead_stage_history (tenant_id, lead_id, from_stage_id, to_stage_id, actor_id, remark, created_at)
  VALUES (pg_temp.tid(), l, from_id, pg_temp.lstage(sk), pg_temp.u(by), remark, at);
  INSERT INTO activity (tenant_id, entity_type, entity_id, type, actor_id, content, created_at)
  VALUES (pg_temp.tid(), 'lead', l, 'stage_changed', pg_temp.u(by),
          jsonb_build_object('note', 'Stage advanced to ' || (SELECT label FROM lead_stage WHERE id = pg_temp.lstage(sk)), 'remark', remark), at);
END $$;

-- A call / meeting / note on a lead (as "Log activity" does).
CREATE OR REPLACE FUNCTION pg_temp.llog(l uuid, typ text, by text, at timestamptz, txt text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO activity (tenant_id, entity_type, entity_id, type, actor_id, content, created_at)
  VALUES (pg_temp.tid(), 'lead', l, typ, pg_temp.u(by), jsonb_build_object('note', txt), at);
  UPDATE lead SET last_activity_at = GREATEST(last_activity_at, at) WHERE id = l;
  IF typ <> 'note' AND (SELECT current_stage_id FROM lead WHERE id = l) = pg_temp.lstage('new') THEN
    PERFORM pg_temp.lmove(l, 'contacted', by, at + interval '1 minute',
      'First ' || CASE typ WHEN 'lead_meeting' THEN 'meeting' ELSE typ END || ' logged');
  END IF;
END $$;

-- ── Field days ─────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION pg_temp.day_att(p_email text, days_ago int) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT id FROM field_attendance WHERE user_id = pg_temp.u(p_email) AND attendance_date = pg_temp.d(days_ago)
$$;

-- A finished visit (or one still going if p_mins is NULL).
CREATE OR REPLACE FUNCTION pg_temp.visit(p_email text, days_ago int, hhmm text, p_mins int, p_purpose text, p_outcome text,
    p_project uuid, p_lead uuid, p_firm uuid, p_contact uuid, p_place text, p_notes text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid; who uuid := pg_temp.u(p_email); t0 timestamptz := pg_temp.t(days_ago, hhmm); t1 timestamptz;
BEGIN
  INSERT INTO field_visit (tenant_id, attendance_id, user_id, started_at, visited_at, state, visit_purpose_id, project_id, lead_id, firm_id, contact_id,
                           location_label, lat, lng, created_at, created_by, updated_at, updated_by)
  VALUES (pg_temp.tid(), pg_temp.day_att(p_email, days_ago), who, t0, t0, 'in_progress', pg_temp.code_id('visit_purpose', p_purpose),
          p_project, p_lead, p_firm, p_contact, p_place, 21.17 + random() * 0.05, 72.80 + random() * 0.05, t0, who, t0, who)
  RETURNING id INTO v;
  IF p_mins IS NOT NULL THEN
    t1 := t0 + make_interval(mins => p_mins);
    UPDATE field_visit SET state = 'completed', visited_at = t1, duration_minutes = p_mins, notes_text = p_notes,
           visit_outcome_id = CASE WHEN p_outcome IS NOT NULL THEN pg_temp.code_id('visit_outcome', p_outcome) END,
           updated_at = t1, locked_at = t1 + interval '24 hours'
     WHERE id = v;
    INSERT INTO activity (tenant_id, entity_type, entity_id, project_id, type, actor_id, content, created_at)
    VALUES (pg_temp.tid(), CASE WHEN p_project IS NOT NULL THEN 'project' WHEN p_lead IS NOT NULL THEN 'lead' ELSE 'firm' END,
            COALESCE(p_project, p_lead, p_firm), p_project, 'visit', who,
            jsonb_build_object('visit_id', v, 'actor_name', (SELECT full_name FROM user_profile WHERE id = who), 'duration_minutes', p_mins, 'notes', p_notes),
            t1);
    IF p_project IS NOT NULL THEN PERFORM pg_temp.stamp(p_project, t1, who); END IF;
    IF p_lead IS NOT NULL THEN
      UPDATE lead SET last_activity_at = GREATEST(last_activity_at, t1) WHERE id = p_lead;
      IF (SELECT current_stage_id FROM lead WHERE id = p_lead) = pg_temp.lstage('new') THEN
        PERFORM pg_temp.lmove(p_lead, 'contacted', p_email, t1 + interval '1 minute', 'Visited');
      END IF;
    END IF;
  END IF;
  RETURN v;
END $$;

-- ════════════════════════════════════════════════════════════════════════
-- Leads
-- ════════════════════════════════════════════════════════════════════════
DO $$
DECLARE l uuid; q uuid; p uuid; amit text := 'amit@sheetalam.demo'; kav text := 'sales@sheetalam.demo';
BEGIN
  -- New, not contacted yet (came in yesterday from the website).
  l := pg_temp.mklead('l_new', 'Textile mill office block — VRF, approx 30 HP', 'corporate', 'website', amit, pg_temp.t(1, '16:40'),
       'Paresh Gajera', '+91 98251 40512', 'Surat', 1800000, 'Website form: "Need AC for our new 3-floor office at Kadodara, please call."', NULL, kav);

  -- Contacted: first call done, follow-up tomorrow.
  l := pg_temp.mklead('l_diamond', 'Diamond polishing unit, Varachha — 80 TR precision cooling', 'corporate', 'referral', amit, pg_temp.t(9, '11:10'),
       'Hitesh Dhameliya', '+91 99133 20871', 'Surat', 6500000, 'Referred by Kiran Bhatt (Vatsalya). Needs 22–24 °C round the clock for polishing halls.', NULL, kav);
  PERFORM pg_temp.llog(l, 'call', amit, pg_temp.t(8, '12:20'), 'Spoke to Hitesh bhai. 2 halls, 600 workers, existing splits can''t hold temperature. Site visit on Thursday.');
  PERFORM pg_temp.visit(amit, 6, '15:30', 55, 'site_survey', 'SURVEY_DONE', NULL, l, NULL, NULL, 'Varachha, Surat',
       'Two halls of 9,000 sq ft each. Roof can take air-cooled units. They want a budget figure first.');
  UPDATE lead SET next_follow_up_on = pg_temp.d(-1) WHERE id = l;

  -- Qualified, follow-up date already passed (shows up as past target).
  l := pg_temp.mklead('l_cold', 'Shree Ram Cold Storage — expansion chamber', 'corporate', 'exhibition', kav, pg_temp.t(21, '18:00'),
       'Mahendra Patel', '+91 98795 11420', 'Bardoli', 4200000, 'Met at the ACREX stall. Wants a 4th chamber for potatoes at 2–4 °C.');
  PERFORM pg_temp.llog(l, 'call', kav, pg_temp.t(20, '11:00'), 'Called to fix a visit. Chamber civil work starts next month.');
  PERFORM pg_temp.visit(kav, 16, '11:30', 70, 'sales_visit', 'FOLLOWUP', NULL, l, NULL, NULL, 'Bardoli',
       'Saw the existing 3 chambers. Needs our refrigeration partner for the evaporators; HVAC scope is the ante-room and office.');
  PERFORM pg_temp.lmove(l, 'qualified', kav, pg_temp.t(16, '13:00'), 'Budget and timeline confirmed');
  UPDATE lead SET next_follow_up_on = pg_temp.d(3), expected_close_at = pg_temp.d(-30) WHERE id = l;

  -- Quoted: a quote on the lead, sent by the rep.
  l := pg_temp.mklead('l_office', 'CA firm office, Adajan — VRF 46 HP', 'corporate', 'online', amit, pg_temp.t(17, '10:20'),
       'CA Nirav Shah', '+91 98250 63390', 'Surat', 2900000, 'IndiaMART enquiry. 6,000 sq ft office, false ceiling already done.', NULL, kav);
  PERFORM pg_temp.llog(l, 'call', amit, pg_temp.t(16, '17:05'), 'Discussed VRF vs ductable. He prefers VRF for zoning.');
  PERFORM pg_temp.visit(amit, 13, '11:00', 45, 'site_survey', 'QUOTE', NULL, l, NULL, NULL, 'Adajan, Surat', 'Measured the office; 18 cassettes, 2 ODUs.');
  q := pg_temp.quote(NULL, l, '[["VRF-ODU-20",2,620000],["VRF-CS-2",18,72000],["SVC-ITC",1,350000]]', pg_temp.u(amit), pg_temp.t(9, '16:00'),
       'VRF with 18 cassettes; copper piping and drain included in installation.');
  PERFORM pg_temp.quote_to(q, 'sent', pg_temp.t(8, '11:30'), pg_temp.u(amit));
  PERFORM pg_temp.lmove(l, 'quoted', amit, pg_temp.t(8, '11:31'), 'Quote sent');
  UPDATE lead SET next_follow_up_on = pg_temp.d(-2) WHERE id = l;

  -- Negotiation.
  l := pg_temp.mklead('l_banquet', 'Banquet hall, Piplod — 4 × 11 TR ductables', 'corporate', 'repeat', kav, pg_temp.t(31, '12:00'),
       'Rajiv Kapadia', '+91 98242 87001', 'Surat', 3600000, 'Existing customer (we did his restaurant in 2023).');
  PERFORM pg_temp.llog(l, 'lead_meeting', kav, pg_temp.t(29, '17:00'), 'Met at the hall. Wants it running before the wedding season.');
  q := pg_temp.quote(NULL, l, '[["DCT-GI",900,1450],["SVC-ITC",1,1800000]]', pg_temp.u(kav), pg_temp.t(24, '15:00'), 'Ductable units with GI ducting and diffusers.');
  PERFORM pg_temp.quote_to(q, 'sent', pg_temp.t(23, '12:00'), pg_temp.u(kav));
  PERFORM pg_temp.lmove(l, 'quoted', kav, pg_temp.t(23, '12:01'), 'Quote sent');
  PERFORM pg_temp.llog(l, 'call', kav, pg_temp.t(12, '18:30'), 'He has another quote 8% lower. Asked for our best price by Monday.');
  PERFORM pg_temp.lmove(l, 'negotiation', kav, pg_temp.t(12, '18:35'), 'Price discussion');
  UPDATE lead SET next_follow_up_on = pg_temp.d(0) WHERE id = l;

  -- Lost on price.
  l := pg_temp.mklead('l_lost', 'Restaurant chain — kitchen ventilation, 3 outlets', 'corporate', 'cold_call', amit, pg_temp.t(48, '11:00'),
       'Sameer Merchant', '+91 98980 77113', 'Surat', 1500000, NULL, NULL, kav);
  PERFORM pg_temp.llog(l, 'call', amit, pg_temp.t(47, '12:00'), 'Interested; send a budgetary offer.');
  q := pg_temp.quote(NULL, l, '[["DCT-GI",600,1450],["SVC-ITC",1,560000]]', pg_temp.u(amit), pg_temp.t(42, '15:00'), NULL);
  PERFORM pg_temp.quote_to(q, 'sent', pg_temp.t(41, '11:00'), pg_temp.u(amit));
  PERFORM pg_temp.lmove(l, 'quoted', amit, pg_temp.t(41, '11:01'), 'Quote sent');
  PERFORM pg_temp.quote_to(q, 'rejected', pg_temp.t(19, '17:00'), pg_temp.u(amit));
  UPDATE lead SET current_stage_id = pg_temp.lstage('lost'), lost_at = pg_temp.t(19, '17:05'), lost_reason_id = pg_temp.code_id('lead_loss_reason', 'price'),
         lost_remark = 'Went with a local fabricator about 20% cheaper.', updated_at = pg_temp.t(19, '17:05') WHERE id = l;
  INSERT INTO lead_stage_history (tenant_id, lead_id, from_stage_id, to_stage_id, actor_id, remark, created_at)
  VALUES (pg_temp.tid(), l, pg_temp.lstage('quoted'), pg_temp.lstage('lost'), pg_temp.u(amit), 'Lost — price', pg_temp.t(19, '17:05'));

  -- Won → becomes project P6 on the short "Small jobs" flow.
  l := pg_temp.mklead('l_smile', 'Smile Care Dental Clinic — 6 cassettes + 4 splits', 'retail', 'referral', amit, pg_temp.t(26, '10:30'),
       'Dr. Mehul Shah', '+91 98251 77310', 'Surat', 750000, 'Clinic moving to a bigger place on Ghod Dod Road.', 'smile', kav);
  UPDATE lead SET primary_contact_id = pg_temp.contact('smile') WHERE id = l;
  PERFORM pg_temp.visit(amit, 24, '13:00', 40, 'site_survey', 'QUOTE', NULL, l, NULL, pg_temp.contact('smile'), 'Ghod Dod Road, Surat',
       'Ground floor: 4 operatories + waiting; first floor: 2 cabins + lab. Cassettes downstairs, splits upstairs.');
  q := pg_temp.quote(NULL, l, '[["CAS-2",6,76000],["SPL-15",4,45000],["SVC-ITC",1,65000]]', pg_temp.u(amit), pg_temp.t(20, '16:00'),
       'Supply, installation and gas charging. 1-year comprehensive warranty.', pg_temp.contact('smile'));
  PERFORM pg_temp.quote_to(q, 'sent', pg_temp.t(19, '10:30'), pg_temp.u(amit));
  PERFORM pg_temp.lmove(l, 'quoted', amit, pg_temp.t(19, '10:31'), 'Quote sent');
  PERFORM pg_temp.quote_to(q, 'accepted', pg_temp.t(12, '12:00'), pg_temp.u(amit));
  INSERT INTO demo_quote VALUES ('p6', q);

  -- Win: project on the Small jobs flow, starting at "Order received".
  p := pg_temp.mkproject('p6', 'Smile Care Dental Clinic — 6 cassettes + 4 splits', 'small_jobs', 'order_won', 'smile', NULL,
       amit, 'Surat', 'Gujarat', 750000, pg_temp.t(12, '12:10'), 'smile');
  INSERT INTO project_stage_history (tenant_id, project_id, from_stage_id, to_stage_id, actor_id, remark, created_at)
  VALUES (pg_temp.tid(), p, NULL, pg_temp.stage('small_jobs', 'order_won'), pg_temp.u(amit),
          'Converted from won lead ' || (SELECT lead_number FROM lead WHERE id = l) || ' — Enquiry, Site survey, Quotation done as a lead', pg_temp.t(12, '12:10'));
  UPDATE quotation SET project_id = p WHERE lead_id = l;
  PERFORM pg_temp.won(p, 'p6', pg_temp.t(12, '12:10'), amit);
  UPDATE lead SET current_stage_id = pg_temp.lstage('won'), won_at = pg_temp.t(12, '12:10'), won_project_id = p,
         next_follow_up_on = NULL, updated_at = pg_temp.t(12, '12:10'), last_activity_at = pg_temp.t(12, '12:10') WHERE id = l;
  INSERT INTO lead_stage_history (tenant_id, lead_id, from_stage_id, to_stage_id, actor_id, remark, created_at)
  VALUES (pg_temp.tid(), l, pg_temp.lstage('quoted'), pg_temp.lstage('won'), pg_temp.u(amit), 'Won — Dr. Shah confirmed on the phone', pg_temp.t(12, '12:10'));
  INSERT INTO activity (tenant_id, entity_type, entity_id, project_id, type, actor_id, content, created_at)
  VALUES (pg_temp.tid(), 'lead', l, p, 'lead_won', pg_temp.u(amit), jsonb_build_object('note', 'Won — project created', 'project_id', p), pg_temp.t(12, '12:10'));

  PERFORM pg_temp.walk(p, '[{"s":"order_won","from":12,"to":5,"by":"pm@sheetalam.demo","note":"50% advance received. Units delivered to the clinic on the 7th day; ceiling work by the interior contractor finishing."}]', 'installation');
  PERFORM pg_temp.take(p, 'installation', NULL, pg_temp.u('site@sheetalam.demo'), pg_temp.t(5, '18:00'));
  PERFORM pg_temp.act(p, 'installation', NULL, pg_temp.u('site@sheetalam.demo'), 'start', '{}', pg_temp.t(4, '10:00'));
  PERFORM pg_temp.take(p, 'installation', 'units_delivered', pg_temp.u('site@sheetalam.demo'), pg_temp.t(4, '10:05'));
  PERFORM pg_temp.act(p, 'installation', 'units_delivered', pg_temp.u('site@sheetalam.demo'), 'start', '{}', pg_temp.t(4, '10:10'));
  PERFORM pg_temp.act(p, 'installation', 'units_delivered', pg_temp.u('site@sheetalam.demo'), 'done', '{}', pg_temp.t(4, '11:00'));
  PERFORM pg_temp.take(p, 'installation', 'install', pg_temp.u('site@sheetalam.demo'), pg_temp.t(3, '09:30'));
  PERFORM pg_temp.act(p, 'installation', 'install', pg_temp.u('site@sheetalam.demo'), 'start', '{}', pg_temp.t(3, '09:35'));
  PERFORM pg_temp.note(p, 'installation', NULL, pg_temp.u('site@sheetalam.demo'), '4 of 6 cassettes mounted; splits on the first floor tomorrow.', pg_temp.t(2, '18:15'));
END $$;

-- ════════════════════════════════════════════════════════════════════════
-- Field days — the last two weeks for the people who travel, and today.
-- ════════════════════════════════════════════════════════════════════════
DO $$
DECLARE d int; who text; odo int; km int; rate numeric := 3.50; att uuid; veh uuid; t_in timestamptz; t_out timestamptz;
BEGIN
  FOREACH who IN ARRAY ARRAY['amit@sheetalam.demo', 'site@sheetalam.demo'] LOOP
    SELECT id INTO veh FROM vehicle WHERE assigned_user_id = pg_temp.u(who);
    odo := CASE WHEN who LIKE 'amit%' THEN 41200 ELSE 23850 END;
    FOR d IN REVERSE 14 .. 1 LOOP
      CONTINUE WHEN extract(isodow FROM pg_temp.d(d)) = 7;  -- Sunday off
      km := CASE WHEN who LIKE 'amit%' THEN 38 + (d * 7) % 41 ELSE 22 + (d * 5) % 19 END;
      t_in := pg_temp.t(d, CASE WHEN d % 3 = 0 THEN '09:05' ELSE '09:20' END);
      t_out := pg_temp.t(d, CASE WHEN d % 2 = 0 THEN '18:40' ELSE '19:10' END);
      INSERT INTO field_attendance (tenant_id, user_id, attendance_date, status_for_day, check_in_at, check_in_odometer_km, check_in_location_label,
             check_out_at, check_out_odometer_km, check_out_location_label, vehicle_id, rate_applied, reimbursement_amount,
             claim_status, submitted_at, approved_at, approved_by, created_at, created_by, updated_at, updated_by)
      VALUES (pg_temp.tid(), pg_temp.u(who), pg_temp.d(d), 'on_duty', t_in, odo, 'Home — Surat', t_out, odo + km, 'Home — Surat',
              veh, rate, km * rate,
              CASE WHEN km * rate <= 500 THEN 'approved' ELSE 'submitted' END, t_out, CASE WHEN km * rate <= 500 THEN t_out END, NULL,
              t_in, pg_temp.u(who), t_out, pg_temp.u(who))
      RETURNING id INTO att;
      odo := odo + km + 3;
    END LOOP;
    -- Today: checked in, still on duty.
    INSERT INTO field_attendance (tenant_id, user_id, attendance_date, status_for_day, check_in_at, check_in_odometer_km, check_in_location_label,
           vehicle_id, claim_status, created_at, created_by, updated_at, updated_by)
    VALUES (pg_temp.tid(), pg_temp.u(who), pg_temp.d(0), 'on_duty', LEAST(now() - interval '10 minutes', pg_temp.t(0, '09:15')), odo, 'Home — Surat',
            veh, 'draft', LEAST(now() - interval '10 minutes', pg_temp.t(0, '09:15')), pg_temp.u(who), now(), pg_temp.u(who));
  END LOOP;
  -- Office and site staff without a company vehicle: a check-in each working day, and today.
  FOREACH who IN ARRAY ARRAY['pm@sheetalam.demo', 'design@sheetalam.demo', 'purchase@sheetalam.demo', 'accounts@sheetalam.demo', 'service@sheetalam.demo'] LOOP
    FOR d IN REVERSE 14 .. 0 LOOP
      CONTINUE WHEN extract(isodow FROM pg_temp.d(d)) = 7;
      CONTINUE WHEN who = 'design@sheetalam.demo' AND d = 9;
      INSERT INTO field_attendance (tenant_id, user_id, attendance_date, status_for_day, check_in_at, check_in_location_label,
             check_out_at, check_out_location_label, claim_status, created_at, created_by, updated_at, updated_by)
      VALUES (pg_temp.tid(), pg_temp.u(who), pg_temp.d(d), 'on_duty',
              LEAST(pg_temp.t(d, CASE WHEN d % 2 = 0 THEN '09:35' ELSE '09:50' END), now() - interval '30 minutes'),
              CASE WHEN who = 'service@sheetalam.demo' THEN 'Home — Surat' ELSE 'Office — Majura Gate' END,
              CASE WHEN d > 0 THEN pg_temp.t(d, '18:45') END, CASE WHEN d > 0 THEN 'Office — Majura Gate' END,
              'draft', LEAST(pg_temp.t(d, '09:35'), now() - interval '30 minutes'), pg_temp.u(who), LEAST(pg_temp.t(d, '18:45'), now()), pg_temp.u(who));
    END LOOP;
    INSERT INTO field_attendance (tenant_id, user_id, attendance_date, status_for_day, created_at, created_by, updated_at, updated_by)
    SELECT pg_temp.tid(), pg_temp.u(who), pg_temp.d(9), 'leave', pg_temp.t(10, '18:00'), pg_temp.u(who), pg_temp.t(10, '18:00'), pg_temp.u(who)
     WHERE who = 'design@sheetalam.demo';
  END LOOP;
  -- Kavita (sales head, no company vehicle) — office and client meetings.
  FOR d IN REVERSE 14 .. 1 LOOP
    CONTINUE WHEN extract(isodow FROM pg_temp.d(d)) = 7;
    INSERT INTO field_attendance (tenant_id, user_id, attendance_date, status_for_day, check_in_at, check_in_location_label,
           check_out_at, check_out_location_label, claim_status, created_at, created_by, updated_at, updated_by)
    VALUES (pg_temp.tid(), pg_temp.u('sales@sheetalam.demo'), pg_temp.d(d), CASE WHEN d = 11 THEN 'leave' ELSE 'on_duty' END,
            CASE WHEN d <> 11 THEN pg_temp.t(d, '09:40') END, CASE WHEN d <> 11 THEN 'Office — Majura Gate' END,
            CASE WHEN d <> 11 THEN pg_temp.t(d, '19:00') END, CASE WHEN d <> 11 THEN 'Office — Majura Gate' END,
            'draft', pg_temp.t(d, '09:40'), pg_temp.u('sales@sheetalam.demo'), pg_temp.t(d, '19:00'), pg_temp.u('sales@sheetalam.demo'));
  END LOOP;
  INSERT INTO field_attendance (tenant_id, user_id, attendance_date, status_for_day, check_in_at, check_in_location_label, claim_status, created_at, created_by, updated_at, updated_by)
  VALUES (pg_temp.tid(), pg_temp.u('sales@sheetalam.demo'), pg_temp.d(0), 'on_duty', LEAST(pg_temp.t(0, '09:45'), now() - interval '20 minutes'), 'Office — Majura Gate',
          'draft', LEAST(pg_temp.t(0, '09:45'), now() - interval '20 minutes'), pg_temp.u('sales@sheetalam.demo'), now(), pg_temp.u('sales@sheetalam.demo'));
END $$;

-- Re-attach the lead visits written above to their day's attendance.
UPDATE field_visit v SET attendance_id = a.id
  FROM field_attendance a
 WHERE v.tenant_id = pg_temp.tid() AND v.attendance_id IS NULL AND a.user_id = v.user_id
   AND a.attendance_date = (v.started_at AT TIME ZONE 'Asia/Kolkata')::date;

-- Site visits by the site supervisor and the project manager, and sales calls on projects.
DO $$
DECLARE d int;
BEGIN
  FOR d IN REVERSE 14 .. 1 LOOP
    CONTINUE WHEN extract(isodow FROM pg_temp.d(d)) = 7;
    PERFORM pg_temp.visit('site@sheetalam.demo', d, '09:50', 230 + (d % 4) * 20, 'installation', 'POSITIVE', pg_temp.proj('p1'), NULL, NULL, NULL,
      'Vatsalya Hospital site, Athwa', CASE d % 4
        WHEN 0 THEN 'Ducting gang on floor ' || (5 - d % 5) || '. Checked hangers and supports.'
        WHEN 1 THEN 'Plant-room piping: headers welded; valve station in progress.'
        WHEN 2 THEN 'FCU hanging on floor 2. Material reconciled with the site store.'
        ELSE 'Coordination meeting with the civil contractor on shaft openings.' END);
    IF d % 3 = 0 THEN
      PERFORM pg_temp.visit('site@sheetalam.demo', d, '14:45', 95, 'commissioning', 'POSITIVE', pg_temp.proj('p3'), NULL, NULL, NULL,
        'Orbit Corporate Park, Ahmedabad', CASE WHEN d <= 8 THEN 'Balancing with the TAB technician; readings logged floor-wise.' ELSE 'Hydro test and flushing on the riser; duct leak test floors 7–12.' END);
    END IF;
  END LOOP;
  PERFORM pg_temp.visit('pm@sheetalam.demo', 5, '11:00', 120, 'drawing_review_meeting', 'FOLLOWUP', pg_temp.proj('p1'), NULL, NULL, pg_temp.contact('vatsalya_eng'),
    'Vatsalya Hospital site, Athwa', 'Panel room handover discussed with Kiran Bhatt; civil contractor to finish plaster and door by Saturday.');
  PERFORM pg_temp.visit('amit@sheetalam.demo', 4, '12:00', 60, 'negotiation', 'FOLLOWUP', pg_temp.proj('p5'), NULL, NULL, pg_temp.contact('saffron'),
    'Hotel Saffron Grand, Athwa Lines', 'Walked the GM through the revised offer and the VRF demo at our office project. Board decides next week.');
  -- Today: Imran is on site right now.
  PERFORM pg_temp.visit('site@sheetalam.demo', 0, '09:40', NULL, 'installation', NULL, pg_temp.proj('p1'), NULL, NULL, NULL, 'Vatsalya Hospital site, Athwa', NULL);
  UPDATE field_visit SET started_at = LEAST(started_at, now() - interval '5 minutes'), visited_at = LEAST(visited_at, now() - interval '5 minutes')
   WHERE tenant_id = pg_temp.tid() AND state = 'in_progress';

  -- Calls logged against projects (sales follow-ups).
  INSERT INTO field_call (tenant_id, user_id, called_at, channel, direction, duration_seconds, project_id, lead_id, contact_id, notes_text, created_at, created_by, updated_at, updated_by)
  VALUES
    (pg_temp.tid(), pg_temp.u('amit@sheetalam.demo'), pg_temp.t(3, '17:10'), 'call', 'outbound', 340, pg_temp.proj('p5'), NULL, pg_temp.contact('saffron'), 'GM asked for two hotel references; sent Vatsalya and Orbit.', pg_temp.t(3, '17:10'), pg_temp.u('amit@sheetalam.demo'), pg_temp.t(3, '17:10'), pg_temp.u('amit@sheetalam.demo')),
    (pg_temp.tid(), pg_temp.u('amit@sheetalam.demo'), pg_temp.t(8, '12:20'), 'call', 'outbound', 410, NULL, pg_temp.lead('l_diamond'), NULL, 'First call — visit fixed.', pg_temp.t(8, '12:20'), pg_temp.u('amit@sheetalam.demo'), pg_temp.t(8, '12:20'), pg_temp.u('amit@sheetalam.demo')),
    (pg_temp.tid(), pg_temp.u('sales@sheetalam.demo'), pg_temp.t(12, '18:30'), 'whatsapp', 'inbound', NULL, NULL, pg_temp.lead('l_banquet'), NULL, 'Customer shared the competitor''s price.', pg_temp.t(12, '18:30'), pg_temp.u('sales@sheetalam.demo'), pg_temp.t(12, '18:30'), pg_temp.u('sales@sheetalam.demo')),
    (pg_temp.tid(), pg_temp.u('sales@sheetalam.demo'), pg_temp.t(2, '11:15'), 'call', 'outbound', 260, pg_temp.proj('p2'), NULL, pg_temp.contact('prism_lead'), 'Chased Ar. Kothari for Riverfront drawing comments.', pg_temp.t(2, '11:15'), pg_temp.u('sales@sheetalam.demo'), pg_temp.t(2, '11:15'), pg_temp.u('sales@sheetalam.demo'));
  UPDATE field_call c SET attendance_id = a.id FROM field_attendance a
   WHERE c.tenant_id = pg_temp.tid() AND a.user_id = c.user_id AND a.attendance_date = (c.called_at AT TIME ZONE 'Asia/Kolkata')::date;
END $$;

-- Expenses: approved, waiting for the manager, and a draft.
INSERT INTO expense (tenant_id, user_id, expense_date, category_id, amount, notes, subject_type, subject_id, status, submitted_at, approved_at, created_at, created_by, updated_at, updated_by)
SELECT pg_temp.tid(), pg_temp.u(x.who), pg_temp.d(x.d), pg_temp.code_id('expense_category', x.cat), x.amt, x.notes, x.st_type,
       CASE x.st_type WHEN 'project' THEN pg_temp.proj(x.subj) WHEN 'lead' THEN pg_temp.lead(x.subj) END,
       x.status, CASE WHEN x.status <> 'draft' THEN pg_temp.t(x.d, '19:30') END, CASE WHEN x.status = 'approved' THEN pg_temp.t(x.d - 1, '11:00') END,
       pg_temp.t(x.d, '19:20'), pg_temp.u(x.who), pg_temp.t(x.d, '19:30'), pg_temp.u(x.who)
  FROM (VALUES
    ('amit@sheetalam.demo', 13, 'food_client', 640,  'Lunch with CA Nirav Shah after the site survey', 'lead', 'l_office', 'approved'),
    ('amit@sheetalam.demo', 4,  'tolls',       180,  'Parking at Athwa Lines',                         'project', 'p5',     'approved'),
    ('site@sheetalam.demo', 9,  'site_supplies', 2350, 'Anchor fasteners and threaded rods (urgent, local purchase)', 'project', 'p1', 'submitted'),
    ('site@sheetalam.demo', 3,  'food_self',   220,  'Late shift at Vatsalya',                         'project', 'p1',     'approved'),
    ('sales@sheetalam.demo', 16, 'taxi',       1450, 'Cab to Bardoli and back',                        'lead', 'l_cold',    'approved'),
    ('amit@sheetalam.demo', 1,  'fuel',        300,  'Extra trip to Kadodara',                         NULL, NULL,          'draft')
  ) AS x(who, d, cat, amt, notes, st_type, subj, status);
