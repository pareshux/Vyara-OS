-- Capability: Revenue (demo data) — ARCH-008
-- Seven projects, each walked through its stages with the product's own stage
-- function, back-dated. P1 is the "every stage" showcase.

ALTER TABLE project_stage_event DISABLE TRIGGER trg_stage_event_immutable;

CREATE TEMP TABLE demo_proj (k text PRIMARY KEY, id uuid) ON COMMIT DROP;
CREATE OR REPLACE FUNCTION pg_temp.proj(k text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT id FROM demo_proj WHERE demo_proj.k = $1 $$;
CREATE TEMP TABLE demo_quote (k text PRIMARY KEY, id uuid) ON COMMIT DROP;
CREATE OR REPLACE FUNCTION pg_temp.q(k text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT id FROM demo_quote WHERE demo_quote.k = $1 $$;

CREATE OR REPLACE FUNCTION pg_temp.mkproject(k text, p_name text, p_seg text, p_stage text, p_buyer text, p_consultant text,
    p_owner text, p_city text, p_state text, p_est numeric, at timestamptz, p_buyer_contact text, p_spec_contact text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE p uuid; own uuid := pg_temp.u(p_owner);
BEGIN
  INSERT INTO project (tenant_id, name, segment, current_stage_id, buyer_firm_id, architect_firm_id, owner_id, city, state,
                       estimated_value, created_at, created_by, updated_at, updated_by)
  VALUES (pg_temp.tid(), p_name, p_seg, pg_temp.stage(p_seg, p_stage), pg_temp.firm(p_buyer), pg_temp.firm(p_consultant),
          own, p_city, p_state, p_est, at, own, at, own)
  RETURNING id INTO p;
  INSERT INTO demo_proj VALUES (k, p);
  INSERT INTO project_stakeholder (tenant_id, project_id, contact_id, role, is_primary, created_at)
  VALUES (pg_temp.tid(), p, pg_temp.contact(p_buyer_contact), 'buyer', true, at);
  IF p_spec_contact IS NOT NULL THEN
    INSERT INTO project_stakeholder (tenant_id, project_id, contact_id, role, is_primary, created_at)
    VALUES (pg_temp.tid(), p, pg_temp.contact(p_spec_contact), 'specifier', false, at);
  END IF;
  PERFORM pg_temp.stamp(p, at, own);
  RETURN p;
END $$;

-- Mark an order won: value + won quote on the project (as the win dialog does).
CREATE OR REPLACE FUNCTION pg_temp.won(p uuid, qk text, at timestamptz, by text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  UPDATE project SET order_value = (SELECT total FROM quotation WHERE id = pg_temp.q(qk)), won_quote_id = pg_temp.q(qk),
         updated_at = now(), updated_by = pg_temp.u(by) WHERE id = p;
  PERFORM pg_temp.stamp(p, at, pg_temp.u(by));
END $$;

-- ════════════════════════════════════════════════════════════════════════
-- P1 · Vatsalya Hospital — 600 TR central plant. Every stage, now in Installation.
-- ════════════════════════════════════════════════════════════════════════
DO $$
DECLARE p uuid; kav uuid := pg_temp.u('sales@sheetalam.demo'); imran uuid := pg_temp.u('site@sheetalam.demo');
BEGIN
  p := pg_temp.mkproject('p1', 'Vatsalya Hospital — new block, 600 TR central plant', 'projects', 'enquiry', 'vatsalya', 'prism',
       'sales@sheetalam.demo', 'Surat', 'Gujarat', 72000000, pg_temp.t(210, '11:20'), 'vatsalya_dr', 'prism_lead');

  PERFORM pg_temp.walk(p, '[
    {"s":"enquiry","from":210,"to":209,"note":"Enquiry through Prism MEP for the new 240-bed block. Tender drawings and the consultant''s HVAC spec received."},
    {"s":"site_survey","from":207,"to":203,"by":"amit@sheetalam.demo","note":"Plant room on the service-block terrace; space for 2 cooling towers confirmed. OT complex on 3rd floor needs its own AHUs."},
    {"s":"heat_load_design","from":202,"to":190,"note":"Peak load 585 TR. Going with 2 × 300 TR water-cooled screw chillers; OT and ICU on dedicated HEPA AHUs, wards on FCUs."},
    {"s":"boq_costing","from":189,"to":180,"note":"BOQ: 9,000 sqm ducting, 3,000 m CHW piping, 180 FCUs, 14 AHUs. Chiller rates from Polar, ducting from Shree Duct Fab."}
  ]', 'quotation');
  UPDATE project SET estimated_value = 71000000, updated_at = now() WHERE id = p;
  PERFORM pg_temp.stamp(p, pg_temp.t(179, '11:00'), kav);

  INSERT INTO demo_quote VALUES ('p1_v1', pg_temp.quote(p, NULL, '[
    ["CH-WS-300",2,6200000],["CT-350",2,950000],["PMP-CHW40",4,320000],["AHU-15K",12,480000],["AHU-CR-8K",2,720000],
    ["FCU-800",180,38000],["DCT-GI",9000,1450],["PIPE-150",1200,2800],["PIPE-100",1800,1900],["INS-NIT19",11000,950],
    ["BMS-PKG",1,1400000],["SVC-TAB",1,350000],["SVC-ITC",1,8500000]]', kav, pg_temp.t(176, '15:40'),
    'HVAC works for the new block as per Prism MEP specification. Chillers: Polar screw, R-134a.', pg_temp.contact('vatsalya_dr')));
  PERFORM pg_temp.quote_to(pg_temp.q('p1_v1'), 'sent', pg_temp.t(171, '12:10'), kav);

  PERFORM pg_temp.walk(p, '[
    {"s":"quotation","from":179,"to":171,"note":"Offer sent to Dr. Vyas and copied to Prism MEP."}
  ]', 'negotiation');

  -- Negotiation, worked by hand so the revised offer lands mid-stage.
  PERFORM pg_temp.take(p, 'negotiation', NULL, kav, pg_temp.t(170, '10:30'));
  PERFORM pg_temp.act(p, 'negotiation', NULL, kav, 'start', '{}', pg_temp.t(170, '10:40'));
  PERFORM pg_temp.take(p, 'negotiation', 'tech_clarification', kav, pg_temp.t(170, '11:00'));
  PERFORM pg_temp.act(p, 'negotiation', 'tech_clarification', kav, 'start', '{}', pg_temp.t(168, '11:00'));
  PERFORM pg_temp.note(p, 'negotiation', NULL, kav, 'Technical meeting with Prism MEP: they want IKW/TR ≤ 0.58 and a 2-year chiller warranty. Polar confirms both.', pg_temp.t(166, '16:30'));
  PERFORM pg_temp.act(p, 'negotiation', 'tech_clarification', kav, 'done', '{}', pg_temp.t(164, '17:00'));
  PERFORM pg_temp.take(p, 'negotiation', 'commercial', kav, pg_temp.t(163, '10:00'));
  PERFORM pg_temp.act(p, 'negotiation', 'commercial', kav, 'start', '{}', pg_temp.t(163, '10:05'));
  PERFORM pg_temp.note(p, 'negotiation', NULL, kav, 'Client asked to switch chillers to the cheaper approved make. Held the make and gave 4.5% on the package instead.', pg_temp.t(161, '18:10'));
  PERFORM pg_temp.act(p, 'negotiation', 'commercial', kav, 'done', '{}', pg_temp.t(160, '17:30'));
  PERFORM pg_temp.take(p, 'negotiation', 'revised_offer', kav, pg_temp.t(160, '17:40'));
  PERFORM pg_temp.act(p, 'negotiation', 'revised_offer', kav, 'start', '{}', pg_temp.t(160, '17:45'));

  INSERT INTO demo_quote VALUES ('p1_v2', pg_temp.quote(p, NULL, '[
    ["CH-WS-300",2,6050000],["CT-350",2,920000],["PMP-CHW40",4,310000],["AHU-15K",12,465000],["AHU-CR-8K",2,700000],
    ["FCU-800",180,36500],["DCT-GI",9000,1400],["PIPE-150",1200,2700],["PIPE-100",1800,1850],["INS-NIT19",11000,920],
    ["BMS-PKG",1,1350000],["SVC-TAB",1,340000],["SVC-ITC",1,8200000]]', kav, pg_temp.t(159, '12:30'),
    'Revised offer after the 2nd commercial meeting. Chiller make unchanged; 2-year chiller warranty included.', pg_temp.contact('vatsalya_dr')));
  PERFORM pg_temp.quote_to(pg_temp.q('p1_v1'), 'revised', pg_temp.t(158, '11:00'), kav);
  PERFORM pg_temp.quote_to(pg_temp.q('p1_v2'), 'sent', pg_temp.t(158, '11:05'), kav);
  PERFORM pg_temp.act(p, 'negotiation', 'revised_offer', kav, 'done', '{}', pg_temp.t(158, '11:10'));
  PERFORM pg_temp.quote_to(pg_temp.q('p1_v2'), 'accepted', pg_temp.t(151, '16:20'), kav);
  PERFORM pg_temp.note(p, 'negotiation', NULL, kav, 'LOI received from Vatsalya for ₹6.79 Cr. 🎉', pg_temp.t(151, '16:25'));
  PERFORM pg_temp.act(p, 'negotiation', NULL, kav, 'done', '{}', pg_temp.t(151, '16:30'));
  PERFORM pg_temp.won(p, 'p1_v2', pg_temp.t(151, '16:35'), 'sales@sheetalam.demo');
  PERFORM pg_temp.move(p, 'order_won', kav, pg_temp.t(151, '16:40'), 'LOI received');

  PERFORM pg_temp.walk(p, '[
    {"s":"order_won","from":150,"to":141,"by":"pm@sheetalam.demo","note":"PO received on 149. 10% advance in on 146. Kick-off meeting at site with Dr. Vyas, Prism MEP and the civil contractor."},
    {"s":"shop_drawings","from":140,"to":114,"note":"Rev-C ducting and piping drawings approved by Prism MEP after two rounds of comments (FCU positions in wards)."}
  ]', NULL);
  PERFORM pg_temp.file(p, 'document', 'approved_shop_drawings', 'Shop drawings Rev-C — approved by Prism MEP', 'vatsalya-shop-drawings-rev-c.pdf', 'application/pdf',
                       pg_temp.u('design@sheetalam.demo'), pg_temp.t(114, '17:15'), 'shop_drawings');
  PERFORM pg_temp.move(p, 'material_approvals', pg_temp.u('design@sheetalam.demo'), pg_temp.t(114, '17:30'));

  PERFORM pg_temp.walk(p, '[
    {"s":"material_approvals","from":113,"to":100,"note":"Makes approved: Polar chillers, nitrile insulation, Jindal MS pipes, BMS by Apex. Samples signed by Prism MEP."}
  ]', NULL);
  PERFORM pg_temp.file(p, 'document', 'material_approval_sheet', 'Material approval sheet — signed', 'vatsalya-material-approvals.pdf', 'application/pdf',
                       pg_temp.u('pm@sheetalam.demo'), pg_temp.t(100, '16:50'), 'material_approvals');
  PERFORM pg_temp.move(p, 'procurement', pg_temp.u('pm@sheetalam.demo'), pg_temp.t(100, '17:30'));

  PERFORM pg_temp.walk(p, '[
    {"s":"procurement","from":99,"to":72,"note":"Chillers ordered on Polar (10-week lead time). Duct fabrication released floor-wise to Shree Duct Fab."},
    {"s":"material_at_site","from":71,"to":33,"by":"site@sheetalam.demo","note":"Both chillers set on the plant-room plinth with a 25 T crane. Ducting, pipes, FCUs and AHUs delivered in three lots. Site store inspected."}
  ]', 'installation');

  -- Installation — in progress, one part held up by the customer.
  PERFORM pg_temp.take(p, 'installation', NULL, imran, pg_temp.t(33, '18:00'));
  PERFORM pg_temp.act(p, 'installation', NULL, imran, 'start', '{}', pg_temp.t(32, '09:30'));
  PERFORM pg_temp.take(p, 'installation', 'ducting', imran, pg_temp.t(32, '09:40'));
  PERFORM pg_temp.act(p, 'installation', 'ducting', imran, 'start', '{}', pg_temp.t(32, '09:45'));
  PERFORM pg_temp.take(p, 'installation', 'piping', imran, pg_temp.t(29, '10:00'));
  PERFORM pg_temp.act(p, 'installation', 'piping', imran, 'start', '{}', pg_temp.t(29, '10:05'));
  PERFORM pg_temp.note(p, 'installation', NULL, imran, 'Ducting 70% done on floors 1–4. Two gangs on site, third gang from Monday.', pg_temp.t(26, '18:20'));
  PERFORM pg_temp.take(p, 'installation', 'equipment_setting', imran, pg_temp.t(21, '10:00'));
  PERFORM pg_temp.act(p, 'installation', 'equipment_setting', imran, 'start', '{}', pg_temp.t(21, '10:05'));
  PERFORM pg_temp.take(p, 'installation', 'cabling', imran, pg_temp.t(18, '11:00'));
  PERFORM pg_temp.act(p, 'installation', 'cabling', imran, 'start', '{}', pg_temp.t(18, '11:05'));
  PERFORM pg_temp.take(p, 'installation', 'insulation', imran, pg_temp.t(15, '09:30'));
  PERFORM pg_temp.act(p, 'installation', 'insulation', imran, 'start', '{}', pg_temp.t(15, '09:35'));
  PERFORM pg_temp.act(p, 'installation', 'ducting', imran, 'done', '{}', pg_temp.t(12, '17:40'));
  PERFORM pg_temp.act(p, 'installation', 'cabling', imran, 'block',
    jsonb_build_object('reason', 'customer', 'waiting_kind', 'customer',
                       'note', 'LT panel room not handed over by the hospital''s civil contractor — can''t lay power cables to the chillers.'),
    pg_temp.t(9, '12:15'));
  PERFORM pg_temp.note(p, 'installation', 'cabling', pg_temp.u('pm@sheetalam.demo'), 'Raised with Kiran Bhatt; he says the panel room will be ready next week.', pg_temp.t(5, '16:00'));
  PERFORM pg_temp.note(p, 'installation', NULL, imran, 'Ducting complete on all floors. Plant-room piping about 60%, FCU connections on floors 1–2 started.', pg_temp.t(3, '18:05'));
  PERFORM pg_temp.file(p, 'photo', NULL, 'Plant room — chiller headers', 'vatsalya-plant-room.jpg', 'image/jpeg', imran, pg_temp.t(3, '18:00'), 'installation');
END $$;

-- ════════════════════════════════════════════════════════════════════════
-- P2 · Riverfront Square mall, Nashik — shop drawings stuck with the consultant.
-- ════════════════════════════════════════════════════════════════════════
DO $$
DECLARE p uuid; amit uuid := pg_temp.u('amit@sheetalam.demo'); nidhi uuid := pg_temp.u('design@sheetalam.demo'); sanjay uuid := pg_temp.u('pm@sheetalam.demo');
BEGIN
  p := pg_temp.mkproject('p2', 'Riverfront Square mall, Nashik — 375 TR', 'projects', 'enquiry', 'riverfront', 'prism',
       'amit@sheetalam.demo', 'Nashik', 'Maharashtra', 46000000, pg_temp.t(95, '12:05'), 'riverfront', 'prism_lead');
  PERFORM pg_temp.walk(p, '[
    {"s":"enquiry","from":95,"to":94,"note":"Referred by Prism MEP. Mall with 3 retail levels and a food court; developer wants air-cooled (no water on site)."},
    {"s":"site_survey","from":92,"to":88},
    {"s":"heat_load_design","from":87,"to":80,"note":"375 TR peak with food-court kitchens. 3 × 125 TR air-cooled scroll chillers on the roof."},
    {"s":"boq_costing","from":79,"to":74}
  ]', 'quotation');
  INSERT INTO demo_quote VALUES ('p2_v1', pg_temp.quote(p, NULL, '[
    ["CH-AC-125",3,3400000],["AHU-15K",10,480000],["FCU-800",40,38000],["DCT-GI",6500,1450],["PIPE-150",900,2800],
    ["PIPE-100",1100,1900],["INS-NIT19",7000,950],["PMP-CHW40",3,320000],["BMS-PKG",1,1300000],["SVC-ITC",1,6000000]]',
    amit, pg_temp.t(71, '16:00'), 'Air-cooled chilled-water system for the mall, as per the consultant''s layout.', pg_temp.contact('riverfront')));
  PERFORM pg_temp.quote_to(pg_temp.q('p2_v1'), 'sent', pg_temp.t(69, '11:30'), amit);
  PERFORM pg_temp.walk(p, '[{"s":"quotation","from":73,"to":68}]', 'negotiation');
  INSERT INTO demo_quote VALUES ('p2_v2', pg_temp.quote(p, NULL, '[
    ["CH-AC-125",3,3350000],["AHU-15K",10,470000],["FCU-800",40,37000],["DCT-GI",6500,1420],["PIPE-150",900,2750],
    ["PIPE-100",1100,1880],["INS-NIT19",7000,930],["PMP-CHW40",3,315000],["BMS-PKG",1,1200000],["SVC-ITC",1,5800000]]',
    amit, pg_temp.t(51, '15:10'), 'Revised after the meeting in Nashik. Payment terms 20 / 70 / 10.', pg_temp.contact('riverfront')));
  PERFORM pg_temp.quote_to(pg_temp.q('p2_v1'), 'revised', pg_temp.t(50, '10:00'), amit);
  PERFORM pg_temp.quote_to(pg_temp.q('p2_v2'), 'sent', pg_temp.t(50, '10:05'), amit);
  PERFORM pg_temp.walk(p, '[{"s":"negotiation","from":67,"to":43,"note":"Developer pushed for 30 days credit on supply bills; agreed 20/70/10 instead."}]', NULL);
  PERFORM pg_temp.quote_to(pg_temp.q('p2_v2'), 'accepted', pg_temp.t(43, '17:20'), amit);
  PERFORM pg_temp.won(p, 'p2_v2', pg_temp.t(43, '17:25'), 'amit@sheetalam.demo');
  PERFORM pg_temp.move(p, 'order_won', amit, pg_temp.t(43, '17:30'), 'Work order received');
  PERFORM pg_temp.walk(p, '[{"s":"order_won","from":42,"to":34,"note":"Work order signed. 20% advance received. Kick-off call with Prism MEP and the developer''s MEP team."}]', 'shop_drawings');

  PERFORM pg_temp.take(p, 'shop_drawings', NULL, nidhi, pg_temp.t(33, '10:00'));
  PERFORM pg_temp.act(p, 'shop_drawings', NULL, nidhi, 'start', '{}', pg_temp.t(33, '10:10'));
  PERFORM pg_temp.take(p, 'shop_drawings', 'duct_layout', nidhi, pg_temp.t(33, '10:20'));
  PERFORM pg_temp.act(p, 'shop_drawings', 'duct_layout', nidhi, 'start', '{}', pg_temp.t(33, '10:25'));
  PERFORM pg_temp.act(p, 'shop_drawings', 'duct_layout', nidhi, 'done', '{}', pg_temp.t(26, '18:00'));
  PERFORM pg_temp.take(p, 'shop_drawings', 'piping_layout', nidhi, pg_temp.t(26, '18:05'));
  PERFORM pg_temp.act(p, 'shop_drawings', 'piping_layout', nidhi, 'start', '{}', pg_temp.t(25, '10:00'));
  PERFORM pg_temp.act(p, 'shop_drawings', 'piping_layout', nidhi, 'done', '{}', pg_temp.t(22, '17:30'));
  PERFORM pg_temp.take(p, 'shop_drawings', 'plant_room', nidhi, pg_temp.t(22, '17:35'));
  PERFORM pg_temp.act(p, 'shop_drawings', 'plant_room', nidhi, 'start', '{}', pg_temp.t(21, '10:00'));
  PERFORM pg_temp.act(p, 'shop_drawings', 'plant_room', nidhi, 'done', '{}', pg_temp.t(20, '16:00'));
  PERFORM pg_temp.take(p, 'shop_drawings', 'consultant_approval', sanjay, pg_temp.t(20, '16:30'));
  PERFORM pg_temp.act(p, 'shop_drawings', 'consultant_approval', sanjay, 'start', '{}', pg_temp.t(20, '16:35'));
  PERFORM pg_temp.note(p, 'shop_drawings', 'consultant_approval', sanjay, 'Rev-B ducting, piping and plant-room drawings sent to Prism MEP for approval.', pg_temp.t(19, '11:00'));
  PERFORM pg_temp.act(p, 'shop_drawings', 'consultant_approval', sanjay, 'block',
    jsonb_build_object('reason', 'drawings', 'waiting_kind', 'customer', 'note', 'Prism MEP comments on Rev-B awaited — can''t release duct fabrication.'),
    pg_temp.t(17, '12:00'));
  PERFORM pg_temp.act(p, 'shop_drawings', NULL, nidhi, 'block',
    jsonb_build_object('reason', 'drawings', 'waiting_kind', 'customer', 'note', 'Consultant approval of Rev-B drawings.'),
    pg_temp.t(17, '12:10'));
  PERFORM pg_temp.note(p, 'shop_drawings', NULL, sanjay, 'Called Ar. Kothari — says comments by Friday. Escalated to Mahesh at the developer too.', pg_temp.t(6, '17:40'));
END $$;

-- ════════════════════════════════════════════════════════════════════════
-- P3 · Orbit Corporate Park, Tower B — in Commissioning & TAB.
-- ════════════════════════════════════════════════════════════════════════
DO $$
DECLARE p uuid; kav uuid := pg_temp.u('sales@sheetalam.demo'); imran uuid := pg_temp.u('site@sheetalam.demo'); ravi uuid := pg_temp.u('service@sheetalam.demo');
BEGIN
  p := pg_temp.mkproject('p3', 'Orbit Corporate Park, Tower B — 500 TR', 'projects', 'enquiry', 'orbit', NULL,
       'sales@sheetalam.demo', 'Ahmedabad', 'Gujarat', 58000000, pg_temp.t(300, '10:40'), 'orbit');
  PERFORM pg_temp.walk(p, '[
    {"s":"enquiry","from":300,"to":299},
    {"s":"site_survey","from":297,"to":292},
    {"s":"heat_load_design","from":291,"to":280,"note":"G+12 offices, 500 TR. 4 × 125 TR air-cooled chillers, floor-wise AHUs, FCUs for cabins."},
    {"s":"boq_costing","from":279,"to":271}
  ]', 'quotation');
  INSERT INTO demo_quote VALUES ('p3_v1', pg_temp.quote(p, NULL, '[
    ["CH-AC-125",4,3400000],["AHU-15K",14,480000],["FCU-800",96,38000],["DCT-GI",7800,1450],["PIPE-150",1000,2800],
    ["PIPE-100",1400,1900],["INS-NIT19",8500,950],["PMP-CHW40",4,320000],["BMS-PKG",1,1400000],["SVC-TAB",1,350000],["SVC-ITC",1,6600000]]',
    kav, pg_temp.t(266, '15:00'), NULL, pg_temp.contact('orbit')));
  PERFORM pg_temp.quote_to(pg_temp.q('p3_v1'), 'sent', pg_temp.t(263, '11:00'), kav);
  PERFORM pg_temp.walk(p, '[{"s":"quotation","from":270,"to":262}]', 'negotiation');
  INSERT INTO demo_quote VALUES ('p3_v2', pg_temp.quote(p, NULL, '[
    ["CH-AC-125",4,3300000],["AHU-15K",14,460000],["FCU-800",96,36000],["DCT-GI",7800,1400],["PIPE-150",1000,2700],
    ["PIPE-100",1400,1850],["INS-NIT19",8500,920],["PMP-CHW40",4,310000],["BMS-PKG",1,1300000],["SVC-TAB",1,340000],["SVC-ITC",1,6400000]]',
    kav, pg_temp.t(246, '16:30'), 'Final negotiated offer.', pg_temp.contact('orbit')));
  PERFORM pg_temp.quote_to(pg_temp.q('p3_v1'), 'revised', pg_temp.t(245, '10:00'), kav);
  PERFORM pg_temp.quote_to(pg_temp.q('p3_v2'), 'sent', pg_temp.t(245, '10:05'), kav);
  PERFORM pg_temp.walk(p, '[{"s":"negotiation","from":261,"to":237}]', NULL);
  PERFORM pg_temp.quote_to(pg_temp.q('p3_v2'), 'accepted', pg_temp.t(237, '15:00'), kav);
  PERFORM pg_temp.won(p, 'p3_v2', pg_temp.t(237, '15:05'), 'sales@sheetalam.demo');
  PERFORM pg_temp.move(p, 'order_won', kav, pg_temp.t(237, '15:10'), 'PO received');
  PERFORM pg_temp.walk(p, '[
    {"s":"order_won","from":236,"to":226},
    {"s":"shop_drawings","from":226,"to":200}
  ]', NULL);
  PERFORM pg_temp.file(p, 'document', 'approved_shop_drawings', 'Shop drawings — approved by Orbit''s MEP head', 'orbit-shop-drawings.pdf', 'application/pdf',
                       pg_temp.u('design@sheetalam.demo'), pg_temp.t(200, '17:10'), 'shop_drawings');
  PERFORM pg_temp.move(p, 'material_approvals', pg_temp.u('design@sheetalam.demo'), pg_temp.t(200, '17:30'));
  PERFORM pg_temp.walk(p, '[
    {"s":"material_approvals","from":199,"to":186},
    {"s":"procurement","from":186,"to":150},
    {"s":"material_at_site","from":150,"to":121,"by":"site@sheetalam.demo"},
    {"s":"installation","from":120,"to":22,"by":"site@sheetalam.demo","note":"Floors 1–6 handed over for ceiling closure; floors 7–12 ducting in progress."}
  ]', 'testing');
  PERFORM pg_temp.walk(p, '[{"s":"testing","from":21,"to":9,"by":"site@sheetalam.demo","note":"Hydro test at 10 bar held 24 hours — no drop. Duct leakage within SMACNA class B."}]', NULL);
  PERFORM pg_temp.file(p, 'document', 'pressure_test_report', 'Hydro-test and duct leakage report', 'orbit-pressure-test.pdf', 'application/pdf',
                       imran, pg_temp.t(9, '17:20'), 'testing');
  PERFORM pg_temp.move(p, 'commissioning', imran, pg_temp.t(8, '09:00'));

  PERFORM pg_temp.take(p, 'commissioning', NULL, imran, pg_temp.t(8, '09:10'));
  PERFORM pg_temp.act(p, 'commissioning', NULL, imran, 'start', '{}', pg_temp.t(8, '09:30'));
  PERFORM pg_temp.act(p, 'commissioning', NULL, pg_temp.u('pm@sheetalam.demo'), 'helper_add', jsonb_build_object('user_id', ravi), pg_temp.t(8, '09:40'));
  PERFORM pg_temp.take(p, 'commissioning', 'oem_startup', imran, pg_temp.t(8, '09:45'));
  PERFORM pg_temp.act(p, 'commissioning', 'oem_startup', imran, 'start', '{}', pg_temp.t(8, '10:00'));
  PERFORM pg_temp.note(p, 'commissioning', 'oem_startup', imran, 'Polar service engineer started all 4 chillers. Chiller 3 compressor B tripped on low oil pressure — sensor replaced, OK since.', pg_temp.t(7, '17:30'));
  PERFORM pg_temp.act(p, 'commissioning', 'oem_startup', imran, 'done', '{}', pg_temp.t(6, '17:00'));
  PERFORM pg_temp.take(p, 'commissioning', 'air_balancing', imran, pg_temp.t(5, '09:30'));
  PERFORM pg_temp.act(p, 'commissioning', 'air_balancing', imran, 'start', '{}', pg_temp.t(5, '09:35'));
  PERFORM pg_temp.act(p, 'commissioning', 'air_balancing', imran, 'done', '{}', pg_temp.t(2, '18:00'));
  PERFORM pg_temp.take(p, 'commissioning', 'water_balancing', imran, pg_temp.t(1, '09:30'));
  PERFORM pg_temp.act(p, 'commissioning', 'water_balancing', imran, 'start', '{}', pg_temp.t(1, '09:35'));
  PERFORM pg_temp.note(p, 'commissioning', NULL, ravi, 'Air balancing done on all 12 floors (within ±10%). Water balancing started floor-wise. BMS points list sent to Apex.', pg_temp.t(1, '18:10'));
END $$;

-- ════════════════════════════════════════════════════════════════════════
-- P4 · Aaroha Life Sciences — handed over, in the defect liability period.
-- ════════════════════════════════════════════════════════════════════════
DO $$
DECLARE p uuid; amit uuid := pg_temp.u('amit@sheetalam.demo'); imran uuid := pg_temp.u('site@sheetalam.demo'); ravi uuid := pg_temp.u('service@sheetalam.demo');
BEGIN
  p := pg_temp.mkproject('p4', 'Aaroha Life Sciences — cleanroom & process cooling', 'projects', 'enquiry', 'aaroha', NULL,
       'amit@sheetalam.demo', 'Ankleshwar', 'Gujarat', 26000000, pg_temp.t(380, '11:00'), 'aaroha');
  PERFORM pg_temp.walk(p, '[
    {"s":"enquiry","from":380,"to":379},
    {"s":"site_survey","from":377,"to":372},
    {"s":"heat_load_design","from":371,"to":360,"note":"ISO-8 cleanrooms for tablet section: 6 cleanroom AHUs with HEPA, 2 × 125 TR air-cooled chillers."},
    {"s":"boq_costing","from":359,"to":352}
  ]', 'quotation');
  INSERT INTO demo_quote VALUES ('p4_v1', pg_temp.quote(p, NULL, '[
    ["CH-AC-125",2,3300000],["AHU-CR-8K",6,710000],["AHU-15K",2,470000],["DCT-GI",3200,1450],["PIPE-100",800,1900],
    ["INS-NIT19",3500,950],["PMP-CHW40",2,320000],["BMS-PKG",1,900000],["SVC-TAB",1,350000],["SVC-ITC",1,2800000]]',
    amit, pg_temp.t(348, '14:00'), 'Cleanroom HVAC with validation support (DQ/IQ/OQ documents).', pg_temp.contact('aaroha')));
  PERFORM pg_temp.quote_to(pg_temp.q('p4_v1'), 'sent', pg_temp.t(346, '11:00'), amit);
  PERFORM pg_temp.walk(p, '[{"s":"quotation","from":351,"to":345},{"s":"negotiation","from":344,"to":331}]', NULL);
  PERFORM pg_temp.quote_to(pg_temp.q('p4_v1'), 'accepted', pg_temp.t(331, '16:00'), amit);
  PERFORM pg_temp.won(p, 'p4_v1', pg_temp.t(331, '16:05'), 'amit@sheetalam.demo');
  PERFORM pg_temp.move(p, 'order_won', amit, pg_temp.t(331, '16:10'), 'PO received');
  PERFORM pg_temp.walk(p, '[{"s":"order_won","from":330,"to":322},{"s":"shop_drawings","from":322,"to":301}]', NULL);
  PERFORM pg_temp.file(p, 'document', 'approved_shop_drawings', 'Cleanroom layout and ducting — approved', 'aaroha-shop-drawings.pdf', 'application/pdf',
                       pg_temp.u('design@sheetalam.demo'), pg_temp.t(301, '17:10'), 'shop_drawings');
  PERFORM pg_temp.move(p, 'material_approvals', pg_temp.u('design@sheetalam.demo'), pg_temp.t(300, '10:00'));
  PERFORM pg_temp.walk(p, '[
    {"s":"material_approvals","from":300,"to":290},
    {"s":"procurement","from":290,"to":262},
    {"s":"material_at_site","from":262,"to":241,"by":"site@sheetalam.demo"},
    {"s":"installation","from":240,"to":105,"by":"site@sheetalam.demo"},
    {"s":"testing","from":104,"to":96,"by":"site@sheetalam.demo"}
  ]', NULL);
  PERFORM pg_temp.file(p, 'document', 'pressure_test_report', 'Hydro-test and DOP test report', 'aaroha-pressure-test.pdf', 'application/pdf',
                       imran, pg_temp.t(96, '17:20'), 'testing');
  PERFORM pg_temp.move(p, 'commissioning', imran, pg_temp.t(95, '10:00'));
  PERFORM pg_temp.walk(p, '[{"s":"commissioning","from":95,"to":76,"by":"site@sheetalam.demo","note":"Room pressures +15/+10/+5 Pa achieved; particle counts within ISO-8."}]', NULL);
  PERFORM pg_temp.file(p, 'document', 'commissioning_report', 'TAB and cleanroom validation report', 'aaroha-tab-report.pdf', 'application/pdf',
                       imran, pg_temp.t(76, '17:30'), 'commissioning');
  PERFORM pg_temp.move(p, 'handover', imran, pg_temp.t(75, '10:00'));
  PERFORM pg_temp.walk(p, '[{"s":"handover","from":75,"to":61,"by":"pm@sheetalam.demo","note":"Snags closed. O&M manuals and as-built drawings handed over; operators trained on the BMS."}]', NULL);
  PERFORM pg_temp.file(p, 'document', 'handover_certificate', 'Handover certificate — signed by Suresh Nair', 'aaroha-handover-certificate.pdf', 'application/pdf',
                       pg_temp.u('pm@sheetalam.demo'), pg_temp.t(61, '17:30'), 'handover');
  PERFORM pg_temp.move(p, 'dlp', pg_temp.u('pm@sheetalam.demo'), pg_temp.t(60, '10:00'), 'Handed over; 12-month defect liability starts');
END $$;

-- ════════════════════════════════════════════════════════════════════════
-- P5 · Hotel Saffron Grand — still negotiating (VRF).
-- ════════════════════════════════════════════════════════════════════════
DO $$
DECLARE p uuid; amit uuid := pg_temp.u('amit@sheetalam.demo');
BEGIN
  p := pg_temp.mkproject('p5', 'Hotel Saffron Grand — VRF for 120 rooms & banquet', 'projects', 'enquiry', 'saffron', NULL,
       'amit@sheetalam.demo', 'Surat', 'Gujarat', 16000000, pg_temp.t(40, '12:30'), 'saffron');
  PERFORM pg_temp.walk(p, '[
    {"s":"enquiry","from":40,"to":39,"note":"GM wants to replace old window ACs with VRF before the wedding season."},
    {"s":"site_survey","from":37,"to":34},
    {"s":"heat_load_design","from":33,"to":28,"note":"12 × 20 HP VRF outdoor units on the terrace, cassettes in rooms and banquet."},
    {"s":"boq_costing","from":27,"to":24}
  ]', 'quotation');
  INSERT INTO demo_quote VALUES ('p5_v1', pg_temp.quote(p, NULL, '[
    ["VRF-ODU-20",12,620000],["VRF-CS-2",60,72000],["DCT-GI",1500,1450],["SVC-ITC",1,2200000]]',
    amit, pg_temp.t(21, '15:00'), 'VRF system with fresh-air ducting for corridors.', pg_temp.contact('saffron')));
  PERFORM pg_temp.quote_to(pg_temp.q('p5_v1'), 'sent', pg_temp.t(20, '11:00'), amit);
  PERFORM pg_temp.walk(p, '[{"s":"quotation","from":23,"to":12,"note":"GM wants a demo of a running VRF site before he decides."}]', 'negotiation');
  PERFORM pg_temp.take(p, 'negotiation', NULL, amit, pg_temp.t(12, '18:00'));
  PERFORM pg_temp.act(p, 'negotiation', NULL, amit, 'start', '{}', pg_temp.t(11, '10:00'));
  PERFORM pg_temp.take(p, 'negotiation', 'tech_clarification', amit, pg_temp.t(11, '10:05'));
  PERFORM pg_temp.act(p, 'negotiation', 'tech_clarification', amit, 'start', '{}', pg_temp.t(11, '10:10'));
  PERFORM pg_temp.act(p, 'negotiation', 'tech_clarification', amit, 'done', '{}', pg_temp.t(9, '17:00'));
  PERFORM pg_temp.take(p, 'negotiation', 'commercial', amit, pg_temp.t(8, '10:00'));
  PERFORM pg_temp.act(p, 'negotiation', 'commercial', amit, 'start', '{}', pg_temp.t(8, '10:05'));
  PERFORM pg_temp.note(p, 'negotiation', NULL, amit, 'GM compared with a competitor at ₹1.48 Cr. Offered revised rates on ODUs and cassettes; installation unchanged.', pg_temp.t(7, '18:30'));
  INSERT INTO demo_quote VALUES ('p5_v2', pg_temp.quote(p, NULL, '[
    ["VRF-ODU-20",12,590000],["VRF-CS-2",60,68000],["DCT-GI",1500,1450],["SVC-ITC",1,2000000]]',
    amit, pg_temp.t(6, '12:00'), 'Revised rates. Offer valid till the 31st.', pg_temp.contact('saffron')));
  PERFORM pg_temp.quote_to(pg_temp.q('p5_v1'), 'revised', pg_temp.t(6, '12:30'), amit);
  PERFORM pg_temp.quote_to(pg_temp.q('p5_v2'), 'sent', pg_temp.t(6, '12:35'), amit);
  PERFORM pg_temp.take(p, 'negotiation', 'revised_offer', amit, pg_temp.t(6, '12:36'));
  PERFORM pg_temp.act(p, 'negotiation', 'revised_offer', amit, 'start', '{}', pg_temp.t(6, '12:37'));
  PERFORM pg_temp.act(p, 'negotiation', 'revised_offer', amit, 'done', '{}', pg_temp.t(6, '12:38'));
  UPDATE project SET estimated_value = 15335000, updated_at = now() WHERE id = p;
  PERFORM pg_temp.stamp(p, pg_temp.t(6, '12:40'), amit);
END $$;

-- ════════════════════════════════════════════════════════════════════════
-- P7 · Sunrise International School auditorium — in heat-load design.
-- ════════════════════════════════════════════════════════════════════════
DO $$
DECLARE p uuid; nidhi uuid := pg_temp.u('design@sheetalam.demo');
BEGIN
  p := pg_temp.mkproject('p7', 'Sunrise International School — auditorium block', 'projects', 'enquiry', 'sunrise', NULL,
       'sales@sheetalam.demo', 'Surat', 'Gujarat', 14000000, pg_temp.t(13, '11:15'), 'sunrise');
  PERFORM pg_temp.walk(p, '[
    {"s":"enquiry","from":13,"to":12},
    {"s":"site_survey","from":11,"to":7,"by":"amit@sheetalam.demo","note":"650-seat auditorium with stage and two green rooms. AHU room behind the stage; noise is the client''s main worry."}
  ]', 'heat_load_design');
  PERFORM pg_temp.take(p, 'heat_load_design', NULL, nidhi, pg_temp.t(6, '10:00'));
  PERFORM pg_temp.act(p, 'heat_load_design', NULL, nidhi, 'start', '{}', pg_temp.t(6, '10:05'));
  PERFORM pg_temp.take(p, 'heat_load_design', 'heat_load', nidhi, pg_temp.t(6, '10:10'));
  PERFORM pg_temp.act(p, 'heat_load_design', 'heat_load', nidhi, 'start', '{}', pg_temp.t(6, '10:15'));
  PERFORM pg_temp.act(p, 'heat_load_design', 'heat_load', nidhi, 'done', '{}', pg_temp.t(3, '17:00'));
  PERFORM pg_temp.take(p, 'heat_load_design', 'system_selection', nidhi, pg_temp.t(2, '10:00'));
  PERFORM pg_temp.act(p, 'heat_load_design', 'system_selection', nidhi, 'start', '{}', pg_temp.t(2, '10:05'));
  PERFORM pg_temp.note(p, 'heat_load_design', NULL, nidhi, 'Load 118 TR at full occupancy. Comparing 2 × 60 TR air-cooled chillers vs VRF with DOAS; waiting for the acoustic consultant''s NC-25 limits.', pg_temp.t(1, '17:45'));
END $$;
