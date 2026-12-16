CREATE TEMP TABLE IF NOT EXISTS demo_cfg (k text PRIMARY KEY, v text) ON COMMIT DROP;
CREATE OR REPLACE FUNCTION pg_temp.tid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT v::uuid FROM demo_cfg WHERE k = 'tenant_id' $$;
CREATE OR REPLACE FUNCTION pg_temp.t(days_ago numeric, hhmm text DEFAULT '11:00') RETURNS timestamptz LANGUAGE sql STABLE AS
$$ SELECT (((current_date - floor(days_ago)::int)::text || ' ' || hhmm)::timestamp AT TIME ZONE 'Asia/Kolkata') $$;
CREATE OR REPLACE FUNCTION pg_temp.d(days_ago int) RETURNS date LANGUAGE sql STABLE AS
$$ SELECT current_date - days_ago $$;
CREATE OR REPLACE FUNCTION pg_temp.u(p_email text) RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT id FROM auth.users WHERE lower(email) = lower(p_email) $$;
CREATE OR REPLACE FUNCTION pg_temp.dept_user(p_dept text) RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT id FROM user_profile WHERE tenant_id = pg_temp.tid() AND department = p_dept AND is_active
ORDER BY (role = 'admin'), created_at LIMIT 1 $$;
CREATE OR REPLACE FUNCTION pg_temp.stage(p_seg text, p_key text) RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT id FROM pipeline_stage WHERE tenant_id = pg_temp.tid() AND segment = p_seg AND stage_key = p_key $$;
CREATE OR REPLACE FUNCTION pg_temp.sysid(p_table text, p_key text) RETURNS uuid LANGUAGE plpgsql STABLE AS $$
DECLARE r uuid;
BEGIN
EXECUTE format('SELECT id FROM %I WHERE stage_key = $1 AND tenant_id IS NULL LIMIT 1', p_table) INTO r USING p_key;
IF r IS NULL THEN RAISE EXCEPTION 'no % %', p_table, p_key; END IF;
RETURN r;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.code_id(p_table text, p_code text) RETURNS uuid LANGUAGE plpgsql STABLE AS $$
DECLARE r uuid;
BEGIN
EXECUTE format('SELECT id FROM %I WHERE lower(code) = lower($1) AND (tenant_id = $2 OR tenant_id IS NULL)
ORDER BY tenant_id NULLS LAST LIMIT 1', p_table) INTO r USING p_code, pg_temp.tid();
IF r IS NULL THEN RAISE EXCEPTION 'no % %', p_table, p_code; END IF;
RETURN r;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.gstin(p_state text, p_pan text, p_entity text DEFAULT '1') RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE chars text := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'; base text := p_state || p_pan || p_entity || 'Z';
s int := 0; v int; prod int; i int;
BEGIN
FOR i IN 1..14 LOOP
v := position(substr(base, i, 1) IN chars) - 1;
prod := v * CASE WHEN i % 2 = 0 THEN 2 ELSE 1 END;
s := s + (prod / 36) + (prod % 36);
END LOOP;
RETURN base || substr(chars, ((36 - (s % 36)) % 36) + 1, 1);
END $$;
CREATE OR REPLACE FUNCTION pg_temp.stamp(p uuid, at timestamptz, p_actor uuid DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
UPDATE project_stage_history SET created_at = at WHERE project_id = p AND created_at = now();
UPDATE project_stage_work SET
created_at    = CASE WHEN created_at    = now() THEN at ELSE created_at END,
arrived_at    = CASE WHEN arrived_at    = now() THEN at ELSE arrived_at END,
started_at    = CASE WHEN started_at    = now() THEN at ELSE started_at END,
done_at       = CASE WHEN done_at       = now() THEN at ELSE done_at END,
blocked_since = CASE WHEN blocked_since = now() THEN at ELSE blocked_since END,
updated_at    = CASE WHEN updated_at    = now() THEN at ELSE updated_at END
WHERE project_id = p AND now() IN (created_at, arrived_at, started_at, done_at, blocked_since, updated_at);
UPDATE project_stage_event SET
occurred_at = CASE WHEN occurred_at = now() THEN at ELSE occurred_at END,
created_at  = CASE WHEN occurred_at = now() THEN at ELSE occurred_at END
WHERE project_id = p AND created_at = now();
UPDATE project_stage_helper h SET added_at = at
FROM project_stage_work w WHERE w.id = h.work_id AND w.project_id = p AND h.added_at = now();
UPDATE activity SET created_at = at, actor_id = COALESCE(actor_id, p_actor) WHERE project_id = p AND created_at = now();
UPDATE task SET
due_at     = CASE WHEN created_at = now() AND due_at IS NOT NULL AND type IS DISTINCT FROM 'stage_work' THEN at + (due_at - now()) ELSE due_at END,
created_at = CASE WHEN created_at = now() THEN at ELSE created_at END,
done_at    = CASE WHEN done_at    = now() THEN at ELSE done_at END,
updated_at = CASE WHEN updated_at = now() THEN at ELSE updated_at END
WHERE project_id = p AND now() IN (created_at, done_at, updated_at);
UPDATE notification SET created_at = at,
is_read = at < now() - interval '3 days',
read_at = CASE WHEN at < now() - interval '3 days' THEN at + interval '2 hours' END
WHERE project_id = p AND created_at = now();
UPDATE project SET updated_at = at WHERE id = p AND updated_at = now();
END $$;
CREATE OR REPLACE FUNCTION pg_temp.stamp_entity(e uuid, at timestamptz, p_actor uuid DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
UPDATE activity SET created_at = at, actor_id = COALESCE(actor_id, p_actor) WHERE entity_id = e AND created_at = now();
UPDATE notification SET created_at = at,
is_read = at < now() - interval '3 days',
read_at = CASE WHEN at < now() - interval '3 days' THEN at + interval '2 hours' END
WHERE entity_id = e AND created_at = now();
UPDATE task SET
due_at     = CASE WHEN created_at = now() AND due_at IS NOT NULL THEN at + (due_at - now()) ELSE due_at END,
created_at = CASE WHEN created_at = now() THEN at ELSE created_at END,
updated_at = CASE WHEN updated_at = now() THEN at ELSE updated_at END
WHERE source_entity_id = e AND created_at = now();
END $$;
CREATE OR REPLACE FUNCTION pg_temp.w(p uuid, sk text, subk text DEFAULT NULL) RETURNS uuid LANGUAGE sql STABLE AS $$
SELECT w.id FROM project_stage_work w
JOIN pipeline_stage s ON s.id = w.pipeline_stage_id
LEFT JOIN pipeline_substage ss ON ss.id = w.pipeline_substage_id
WHERE w.project_id = p AND s.stage_key = sk
AND ((subk IS NULL AND w.pipeline_substage_id IS NULL) OR ss.substage_key = subk)
ORDER BY w.created_at DESC LIMIT 1
$$;
CREATE OR REPLACE FUNCTION pg_temp.act(p uuid, sk text, subk text, actor uuid, action text, args jsonb, at timestamptz) RETURNS void LANGUAGE plpgsql AS $$
DECLARE wid uuid := pg_temp.w(p, sk, subk); bs timestamptz; bm int;
BEGIN
IF wid IS NULL THEN RAISE EXCEPTION 'No stage work %/% on project % (%)', sk, subk, p, action; END IF;
SELECT blocked_since, blocked_minutes INTO bs, bm FROM project_stage_work WHERE id = wid;
PERFORM stab12_act(actor, wid, action,
COALESCE(args, '{}'::jsonb) || jsonb_build_object('occurred_at', at)
|| CASE WHEN action = 'done' THEN '{"checks_ok":"true"}'::jsonb ELSE '{}'::jsonb END, NULL);
IF action = 'unblock' AND bs IS NOT NULL THEN
UPDATE project_stage_work SET blocked_minutes = COALESCE(bm, 0) + GREATEST(0, (extract(epoch FROM at - bs) / 60)::int) WHERE id = wid;
END IF;
PERFORM pg_temp.stamp(p, at, actor);
END $$;
CREATE OR REPLACE FUNCTION pg_temp.note(p uuid, sk text, subk text, actor uuid, txt text, at timestamptz) RETURNS void LANGUAGE sql AS
$$ SELECT pg_temp.act(p, sk, subk, actor, 'note', jsonb_build_object('note', txt), at) $$;
CREATE OR REPLACE FUNCTION pg_temp.take(p uuid, sk text, subk text, actor uuid, at timestamptz) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
IF (SELECT responsible_id IS NULL AND department IS NOT NULL FROM project_stage_work WHERE id = pg_temp.w(p, sk, subk)) THEN
PERFORM pg_temp.act(p, sk, subk, actor, 'claim', '{}', at);
END IF;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.sub_person(wid uuid, fallback uuid) RETURNS uuid LANGUAGE sql STABLE AS $$
SELECT COALESCE(w.responsible_id, CASE WHEN w.department IS NOT NULL THEN pg_temp.dept_user(w.department) END, fallback)
FROM project_stage_work w WHERE w.id = wid
$$;
CREATE OR REPLACE FUNCTION pg_temp.complete(p uuid, sk text, actor uuid, t0 timestamptz, t1 timestamptz, txt text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record; n int; i int := 0; step interval; who uuid; stage_id uuid;
BEGIN
SELECT pipeline_stage_id INTO stage_id FROM project_stage_work WHERE id = pg_temp.w(p, sk);
PERFORM pg_temp.take(p, sk, NULL, actor, t0);
PERFORM pg_temp.act(p, sk, NULL, actor, 'start', '{}', t0 + interval '10 minutes');
SELECT count(*) INTO n FROM project_stage_work WHERE project_id = p AND pipeline_stage_id = stage_id AND pipeline_substage_id IS NOT NULL;
step := (t1 - t0) / (n + 1);
FOR r IN SELECT ss.substage_key, w.id FROM project_stage_work w JOIN pipeline_substage ss ON ss.id = w.pipeline_substage_id
WHERE w.project_id = p AND w.pipeline_stage_id = stage_id ORDER BY ss.order_index LOOP
i := i + 1;
who := CASE WHEN (SELECT department FROM project_stage_work WHERE id = r.id)
= (SELECT department FROM user_profile WHERE id = actor)
THEN actor ELSE pg_temp.sub_person(r.id, actor) END;
PERFORM pg_temp.take(p, sk, r.substage_key, who, t0 + step * (i - 1) + interval '20 minutes');
PERFORM pg_temp.act(p, sk, r.substage_key, who, 'start', '{}', t0 + step * (i - 1) + interval '40 minutes');
PERFORM pg_temp.act(p, sk, r.substage_key, who, 'done', '{}', t0 + step * i);
END LOOP;
IF txt IS NOT NULL THEN PERFORM pg_temp.note(p, sk, NULL, actor, txt, t0 + (t1 - t0) * 0.6); END IF;
PERFORM pg_temp.act(p, sk, NULL, actor, 'done', '{}', t1);
END $$;
CREATE OR REPLACE FUNCTION pg_temp.move(p uuid, sk text, actor uuid, at timestamptz, remark text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE from_id uuid; to_id uuid; seg text;
BEGIN
SELECT current_stage_id, segment INTO from_id, seg FROM project WHERE id = p;
to_id := pg_temp.stage(seg, sk);
IF to_id IS NULL THEN RAISE EXCEPTION 'No stage % in %', sk, seg; END IF;
UPDATE project SET current_stage_id = to_id, updated_by = actor, updated_at = now() WHERE id = p;
INSERT INTO project_stage_history (tenant_id, project_id, from_stage_id, to_stage_id, actor_id, remark)
VALUES (pg_temp.tid(), p, from_id, to_id, actor, remark);
PERFORM pg_temp.stamp(p, at, actor);
END $$;
CREATE OR REPLACE FUNCTION pg_temp.file(p uuid, p_kind text, p_type_key text, p_title text, p_file text, p_mime text,
p_by uuid, at timestamptz, p_stage text DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE a uuid; st uuid;
BEGIN
IF p_stage IS NOT NULL THEN SELECT pipeline_stage_id INTO st FROM project_stage_work WHERE id = pg_temp.w(p, p_stage); END IF;
INSERT INTO attachment (tenant_id, entity_type, entity_id, kind, storage_path, mime_type, size_bytes, title, metadata, created_at, created_by)
VALUES (pg_temp.tid(), 'project', p, p_kind, pg_temp.tid() || '/attachment/project/demo/' || p_file, p_mime, 48000, p_title,
jsonb_strip_nulls(jsonb_build_object('type_key', p_type_key, 'stage_id', st, 'work_id', CASE WHEN p_stage IS NOT NULL THEN pg_temp.w(p, p_stage) END)),
at, p_by)
RETURNING id INTO a;
PERFORM pg_temp.stamp(p, at, p_by);
RETURN a;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.who(p uuid, sk text) RETURNS uuid LANGUAGE sql STABLE AS $$
SELECT COALESCE(w.responsible_id,
CASE WHEN w.department IS NULL THEN pr.owner_id
WHEN (SELECT department FROM user_profile WHERE id = pr.owner_id) = w.department THEN pr.owner_id
ELSE pg_temp.dept_user(w.department) END)
FROM project_stage_work w JOIN project pr ON pr.id = w.project_id
WHERE w.id = pg_temp.w(p, sk)
$$;
CREATE OR REPLACE FUNCTION pg_temp.walk(p uuid, plan jsonb, then_stage text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE n int := jsonb_array_length(plan); i int; e jsonb; actor uuid; t0 timestamptz; t1 timestamptz; arrived timestamptz; nxt text;
BEGIN
FOR i IN 0 .. n - 1 LOOP
e := plan -> i;
actor := COALESCE(pg_temp.u(e->>'by'), pg_temp.who(p, e->>'s'));
SELECT arrived_at INTO arrived FROM project_stage_work WHERE id = pg_temp.w(p, e->>'s');
t0 := GREATEST(pg_temp.t((e->>'from')::int, '10:15'), arrived + interval '15 minutes');
t1 := GREATEST(pg_temp.t((e->>'to')::int, '17:00'), t0 + interval '3 hours');
PERFORM pg_temp.complete(p, e->>'s', actor, t0, t1, e->>'note');
nxt := CASE WHEN i < n - 1 THEN plan -> (i + 1) ->> 's' ELSE then_stage END;
IF nxt IS NOT NULL THEN PERFORM pg_temp.move(p, nxt, actor, t1 + interval '30 minutes'); END IF;
END LOOP;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.quote(p uuid, l uuid, lines jsonb, by uuid, at timestamptz, notes text DEFAULT NULL, to_contact uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE q uuid; x jsonb; i int := 0; sub numeric := 0; pr record;
BEGIN
INSERT INTO quotation (tenant_id, project_id, lead_id, status, valid_until, notes, subtotal, discount_pct, total, created_at, created_by, updated_at, updated_by, sent_to_contact_id)
VALUES (pg_temp.tid(), p, l, 'draft', (at AT TIME ZONE 'Asia/Kolkata')::date + 30, notes, 0, 0, 0, at, by, at, by, to_contact)
RETURNING id INTO q;
FOR x IN SELECT * FROM jsonb_array_elements(lines) LOOP
i := i + 1;
SELECT * INTO pr FROM product WHERE tenant_id = pg_temp.tid() AND sku_code = x->>0;
IF pr.id IS NULL THEN RAISE EXCEPTION 'No product %', x->>0; END IF;
INSERT INTO quotation_line (tenant_id, quotation_id, product_id, product_name, sku_code, unit, quantity, unit_price, discount_pct, line_total, sort_order)
VALUES (pg_temp.tid(), q, pr.id, pr.name, pr.sku_code, pr.unit, (x->>1)::numeric, (x->>2)::numeric, 0, (x->>1)::numeric * (x->>2)::numeric, i);
sub := sub + (x->>1)::numeric * (x->>2)::numeric;
END LOOP;
UPDATE quotation SET subtotal = sub, total = sub WHERE id = q;
IF p IS NOT NULL THEN PERFORM pg_temp.stamp(p, at, by); END IF;
PERFORM pg_temp.stamp_entity(q, at, by);
RETURN q;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.quote_to(q uuid, st text, at timestamptz, by uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE p uuid;
BEGIN
UPDATE quotation SET status = st, updated_at = at, updated_by = by,
sent_at = CASE WHEN st = 'sent' THEN at ELSE sent_at END,
accepted_at = CASE WHEN st = 'accepted' THEN at ELSE accepted_at END
WHERE id = q RETURNING project_id INTO p;
IF p IS NOT NULL THEN PERFORM pg_temp.stamp(p, at, by); END IF;
PERFORM pg_temp.stamp_entity(q, at, by);
UPDATE notification SET created_at = at WHERE tenant_id = pg_temp.tid() AND created_at = now();
END $$;
CREATE OR REPLACE FUNCTION pg_temp.mkuser(p_email text, p_name text, p_role text, p_dept text, p_title text, p_phone text)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid := pg_temp.u(p_email);
BEGIN
IF v IS NULL THEN
v := gen_random_uuid();
INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current,
phone_change, phone_change_token, reauthentication_token, is_sso_user, is_anonymous)
VALUES ('00000000-0000-0000-0000-000000000000', v, 'authenticated', 'authenticated', lower(p_email),
extensions.crypt('Sheetalam@2026', extensions.gen_salt('bf')), now() - interval '240 days',
'{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', p_name),
now() - interval '240 days', now(), '', '', '', '', '', '', '', '', false, false);
INSERT INTO auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
VALUES (v::text, v, jsonb_build_object('sub', v::text, 'email', lower(p_email), 'email_verified', true),
'email', now(), now() - interval '240 days', now());
END IF;
INSERT INTO user_profile (id, tenant_id, role, full_name, phone, department, job_title, is_active, whatsapp_alerts, created_at)
VALUES (v, pg_temp.tid(), p_role, p_name, p_phone, p_dept, p_title, true, true, now() - interval '240 days')
ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name, phone = EXCLUDED.phone, role = EXCLUDED.role,
department = EXCLUDED.department, job_title = EXCLUDED.job_title;
RETURN v;
END $$;
INSERT INTO demo_cfg VALUES ('tenant_id', (SELECT id::text FROM tenant WHERE slug = 'hvac-demo'))
ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v;
DO $$ BEGIN
IF pg_temp.tid() IS NULL THEN RAISE EXCEPTION 'Demo company hvac-demo not found — run 00-company.sql (or the onboarding script) first'; END IF;
IF EXISTS (SELECT 1 FROM project WHERE tenant_id = pg_temp.tid()) THEN
RAISE EXCEPTION 'The demo company already has projects — the seed only runs once, on a fresh demo company';
END IF;
IF NOT EXISTS (SELECT 1 FROM pipeline_stage WHERE tenant_id = pg_temp.tid() AND segment = 'projects' AND stage_key = 'commissioning') THEN
RAISE EXCEPTION 'The HVAC starter pack is not applied (Settings → Starter pack → Add what''s missing)';
END IF;
END $$;
DO $$
DECLARE owner uuid; kavita uuid; sanjay uuid;
BEGIN
owner  := pg_temp.mkuser('owner@sheetalam.demo',   'Rajesh Patel',   'admin',          'management',  'Managing Director',          '+91 98250 40001');
kavita := pg_temp.mkuser('sales@sheetalam.demo',   'Kavita Desai',   'manager',        'field_sales', 'Sales head',                 '+91 98250 40002');
PERFORM   pg_temp.mkuser('amit@sheetalam.demo',    'Amit Joshi',     'sales_engineer', 'field_sales', 'Sales engineer',             '+91 98250 40003');
PERFORM   pg_temp.mkuser('design@sheetalam.demo',  'Nidhi Shah',     'sales_engineer', 'design',      'Design & estimation engineer','+91 98250 40004');
sanjay := pg_temp.mkuser('pm@sheetalam.demo',      'Sanjay Mehta',   'manager',        'projects',    'Project manager',            '+91 98250 40005');
PERFORM   pg_temp.mkuser('site@sheetalam.demo',    'Imran Shaikh',   'sales_engineer', 'projects',    'Site supervisor',            '+91 98250 40006');
PERFORM   pg_temp.mkuser('purchase@sheetalam.demo','Bhavesh Modi',   'sales_engineer', 'procurement', 'Purchase executive',         '+91 98250 40007');
PERFORM   pg_temp.mkuser('accounts@sheetalam.demo','Pooja Trivedi',  'sales_engineer', 'accounts',    'Accounts executive',         '+91 98250 40008');
PERFORM   pg_temp.mkuser('service@sheetalam.demo', 'Ravi Parmar',    'sales_engineer', 'service',     'Service engineer',           '+91 98250 40009');
UPDATE user_profile SET reports_to = kavita WHERE id = pg_temp.u('amit@sheetalam.demo');
UPDATE user_profile SET reports_to = sanjay WHERE id IN (pg_temp.u('site@sheetalam.demo'), pg_temp.u('purchase@sheetalam.demo'), pg_temp.u('service@sheetalam.demo'), pg_temp.u('design@sheetalam.demo'));
UPDATE user_profile SET reports_to = owner  WHERE id IN (kavita, sanjay, pg_temp.u('accounts@sheetalam.demo'));
INSERT INTO vehicle (tenant_id, vehicle_number, vehicle_type_id, fuel_type_id, ownership, assigned_user_id, make_model, created_by, created_at)
SELECT pg_temp.tid(), x.num, (SELECT id FROM vehicle_type WHERE tenant_id = pg_temp.tid() AND code = 'BIKE'),
(SELECT id FROM fuel_type WHERE tenant_id = pg_temp.tid() AND code = 'PETROL'), 'personal', pg_temp.u(x.em), x.mm, owner, now() - interval '200 days'
FROM (VALUES ('GJ05 KL 4821', 'amit@sheetalam.demo', 'Honda Shine'),
('GJ05 MN 7310', 'site@sheetalam.demo', 'Hero Splendor+')) AS x(num, em, mm);
INSERT INTO vehicle_assignment_history (tenant_id, vehicle_id, user_id, assigned_at, assigned_by, reason)
SELECT pg_temp.tid(), id, assigned_user_id, now() - interval '200 days', owner, 'Own vehicle'
FROM vehicle WHERE tenant_id = pg_temp.tid();
END $$;
UPDATE tenant_feature SET is_enabled = false WHERE tenant_id = pg_temp.tid() AND code = 'enable_dealer_portal';
UPDATE tenant SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), '{company}',
COALESCE(settings->'company', '{}'::jsonb) || jsonb_build_object(
'name', 'Sheetalam Climate Systems Pvt Ltd',
'gstin', pg_temp.gstin('24', 'AAQCS4417K'),
'pan', 'AAQCS4417K',
'address', '402, Shreeji Arcade, Ring Road, Majura Gate',
'city', 'Surat', 'state', 'Gujarat', 'state_code', '24', 'pincode', '395002',
'phone', '+91 261 245 7700', 'email', 'projects@sheetalam.demo',
'quote_terms', E'Prices are ex-works Surat; freight to site included within Gujarat.\nGST extra as applicable.\nPayment: 20% advance with order, 70% against supply on pro-rata basis, 10% after testing & commissioning.\nCivil work, electrical power up to our panel, and false-ceiling cutting by the client.\nDelivery: chillers 10–12 weeks from approved drawings; other material 4–6 weeks.\nOffer valid for 30 days.'))
WHERE id = pg_temp.tid();
UPDATE warehouse SET name = 'Main store — Sachin GIDC', city = 'Surat', state = 'Gujarat',
address = 'Plot 118, Sachin GIDC, Surat'
WHERE tenant_id = pg_temp.tid();
INSERT INTO product (tenant_id, sku_code, name, category, unit, base_price, mrp, hsn_code, is_stocked, description, default_tax_rate_id, created_at)
SELECT pg_temp.tid(), x.sku, x.name, x.cat, x.unit, x.price, round(x.price * 1.12), x.hsn, x.stocked, x.descr,
(SELECT id FROM tax_rate WHERE tenant_id = pg_temp.tid() AND code = 'GST_18'), now() - interval '230 days'
FROM (VALUES
('CH-WS-300',  'Water-cooled screw chiller 300 TR',      'Chillers',       'nos', 6200000, '8418', true,  'R-134a, twin screw, IKW/TR 0.56 at AHRI'),
('CH-AC-125',  'Air-cooled scroll chiller 125 TR',       'Chillers',       'nos', 3400000, '8418', true,  'R-410A, 4 scroll compressors'),
('AHU-15K',    'Air handling unit 15,000 CFM',           'AHUs & FCUs',    'nos',  480000, '8415', true,  'Double skin, 6-row coil, EC fan'),
('AHU-CR-8K',  'Cleanroom AHU 8,000 CFM (HEPA)',         'AHUs & FCUs',    'nos',  720000, '8415', true,  'With pre, fine and HEPA filtration'),
('FCU-800',    'Fan coil unit 800 CFM',                  'AHUs & FCUs',    'nos',   38000, '8415', true,  'Ceiling-concealed, 3-speed'),
('CT-350',     'Cooling tower 350 TR (FRP)',             'Cooling towers', 'nos',  950000, '8419', true,  'Induced draft, counter-flow'),
('PMP-CHW40',  'Chilled water pump set 40 HP',           'Pumps',          'nos',  320000, '8413', true,  'End-suction, with motor and base frame'),
('DCT-GI',     'GI ducting (fabricated)',                'Ducting',        'sqm',    1450, '7308', true,  '24/22/20 gauge as per SMACNA'),
('PIPE-150',   'MS chilled-water pipe 150 mm',           'Piping',         'mtr',    2800, '7306', true,  'C-class, with fittings and supports'),
('PIPE-100',   'MS chilled-water pipe 100 mm',           'Piping',         'mtr',    1900, '7306', true,  'C-class, with fittings and supports'),
('INS-NIT19',  'Nitrile rubber insulation 19 mm',        'Insulation',     'sqm',     950, '4016', true,  'Class O, with aluminium cladding where exposed'),
('BMS-PKG',    'BMS integration package',                'Controls',       'lot', 1400000, '8537', true,  'DDC controllers, sensors, head-end software'),
('VRF-ODU-20', 'VRF outdoor unit 20 HP',                 'VRF & split',    'nos',  620000, '8415', true,  'Inverter heat-pump'),
('VRF-CS-2',   'VRF cassette indoor unit 2 TR',          'VRF & split',    'nos',   72000, '8415', true,  '4-way cassette'),
('SPL-15',     'Split AC 1.5 TR inverter',               'VRF & split',    'nos',   46000, '8415', true,  '5-star, copper coil'),
('CAS-2',      'Cassette AC 2 TR',                       'VRF & split',    'nos',   78000, '8415', true,  'Inverter, with grille'),
('SVC-ITC',    'Installation, testing & commissioning',  'Services',       'lot',       0, '995461', false, 'Labour, tools, testing and commissioning'),
('SVC-TAB',    'Testing, adjusting & balancing (TAB)',   'Services',       'lot',  350000, '998346', false, 'Air and water balancing with report'),
('SVC-AMC',    'Comprehensive AMC (per year)',           'Services',       'lot',       0, '998719', false, 'Quarterly preventive visits and breakdown calls')
) AS x(sku, name, cat, unit, price, hsn, stocked, descr);
CREATE TEMP TABLE demo_firm (k text PRIMARY KEY, id uuid) ON COMMIT DROP;
CREATE OR REPLACE FUNCTION pg_temp.firm(k text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT id FROM demo_firm WHERE demo_firm.k = $1 $$;
WITH ins AS (
INSERT INTO firm (tenant_id, name, type, city, state, gstin, phone, email, notes, created_at, created_by)
SELECT pg_temp.tid(), x.name, x.type, x.city, x.state, CASE WHEN x.pan IS NOT NULL THEN pg_temp.gstin(x.sc, x.pan) END,
x.phone, x.email, x.notes, now() - (x.age || ' days')::interval, pg_temp.u('sales@sheetalam.demo')
FROM (VALUES
('vatsalya', 'Vatsalya Multispeciality Hospital', 'customer',   'Surat',      'Gujarat',     '24', 'AABTV2210C', '+91 261 270 1100', 'projects@vatsalyahospital.demo', '240-bed hospital, new block. Central plant with OT and ICU zones.', 215),
('prism',    'Prism MEP Consultants',             'consultant', 'Surat',      'Gujarat',     '24', 'AAKFP8812M', '+91 98240 66112', 'hvac@prismmep.demo',             'HVAC consultant on Vatsalya and Riverfront Square.', 400),
('riverfront','Riverfront Square Developers LLP', 'developer',  'Nashik',     'Maharashtra', '27', 'AAPFR3306Q', '+91 253 245 9090', 'mep@riverfrontsquare.demo',      'Mall, 3 levels of retail + food court.', 95),
('orbit',    'Orbit Infraspace LLP',              'developer',  'Ahmedabad',  'Gujarat',     '24', 'AAKFO7710H', '+91 79 4890 2200', 'tower.b@orbitinfra.demo',        'Orbit Corporate Park, Tower B (G+12 offices).', 300),
('aaroha',   'Aaroha Life Sciences Pvt Ltd',      'customer',   'Ankleshwar', 'Gujarat',     '24', 'AAMCA5521N', '+91 2646 221 400', 'engg@aarohalife.demo',           'Formulation plant: cleanroom AHUs and process cooling.', 380),
('saffron',  'Saffron Hospitality Pvt Ltd',       'customer',   'Surat',      'Gujarat',     '24', 'AAICS9024P', '+91 261 299 5500', 'gm@hotelsaffron.demo',           'Hotel Saffron Grand — 120 rooms, banquet and restaurant.', 40),
('sunrise',  'Sunrise International School',      'customer',   'Surat',      'Gujarat',     '24', NULL,         '+91 261 277 3344', 'admin@sunriseschool.demo',       'New auditorium block.', 25),
('smile',    'Smile Care Dental Clinic',          'customer',   'Surat',      'Gujarat',     '24', NULL,         '+91 98251 77310', NULL,                             'Clinic on Ghod Dod Road, ground + first floor.', 14)
) AS x(k, name, type, city, state, sc, pan, phone, email, notes, age)
RETURNING id, name
)
INSERT INTO demo_firm (k, id)
SELECT CASE name WHEN 'Vatsalya Multispeciality Hospital' THEN 'vatsalya' WHEN 'Prism MEP Consultants' THEN 'prism'
WHEN 'Riverfront Square Developers LLP' THEN 'riverfront' WHEN 'Orbit Infraspace LLP' THEN 'orbit'
WHEN 'Aaroha Life Sciences Pvt Ltd' THEN 'aaroha' WHEN 'Saffron Hospitality Pvt Ltd' THEN 'saffron'
WHEN 'Sunrise International School' THEN 'sunrise' ELSE 'smile' END, id FROM ins;
CREATE TEMP TABLE demo_contact (k text PRIMARY KEY, id uuid) ON COMMIT DROP;
CREATE OR REPLACE FUNCTION pg_temp.contact(k text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT id FROM demo_contact WHERE demo_contact.k = $1 $$;
DO $$
DECLARE r record; v uuid;
BEGIN
FOR r IN SELECT * FROM (VALUES
('vatsalya_dr',  'vatsalya',   'Dr. Hemant Vyas',      'Director — Projects',      '+91 98250 11021'),
('vatsalya_eng', 'vatsalya',   'Kiran Bhatt',          'Maintenance head',          '+91 98250 11022'),
('prism_lead',   'prism',      'Ar. Neeraj Kothari',   'Principal, HVAC',           '+91 98240 66113'),
('riverfront',   'riverfront', 'Mahesh Kulkarni',      'Project manager (MEP)',     '+91 98220 31440'),
('orbit',        'orbit',      'Jignesh Parikh',       'Head — Projects',           '+91 98980 22410'),
('orbit_acc',    'orbit',      'Farida Lokhandwala',   'Accounts',                  '+91 98980 22411'),
('aaroha',       'aaroha',     'Suresh Nair',          'Engineering manager',       '+91 99099 45120'),
('saffron',      'saffron',    'Vikram Rathod',        'General manager',           '+91 99250 88020'),
('sunrise',      'sunrise',    'Mrs. Anita Desai',     'Administrator',             '+91 98795 61200'),
('smile',        'smile',      'Dr. Mehul Shah',       'Owner',                     '+91 98251 77310')
) AS x(k, f, name, title, phone) LOOP
INSERT INTO contact (tenant_id, firm_id, full_name, role_title, phone, city, created_at, created_by)
SELECT pg_temp.tid(), pg_temp.firm(r.f), r.name, r.title, r.phone, f.city, f.created_at, f.created_by
FROM firm f WHERE f.id = pg_temp.firm(r.f)
RETURNING id INTO v;
INSERT INTO demo_contact VALUES (r.k, v);
END LOOP;
END $$;
INSERT INTO vendor (tenant_id, code, name, vendor_type, gstin, pan, gst_state_code, contact_name, phone, email, address,
msme_status, payment_terms_days, bank_name, bank_ifsc, bank_account_no, created_at, created_by)
SELECT pg_temp.tid(), x.code, x.name, x.vt, pg_temp.gstin(x.sc, x.pan), x.pan, x.sc, x.cn, x.ph, x.em, x.addr,
x.msme, x.days, x.bank, x.ifsc, x.acno, now() - interval '300 days', pg_temp.u('purchase@sheetalam.demo')
FROM (VALUES
('V-POLAR',  'Polar Chillers India Pvt Ltd',     'supplier',   '27', 'AAGCP6620B', 'Sameer Joshi',   '+91 20 6710 4400', 'orders@polarchillers.demo', 'Chakan MIDC, Pune',      'not_msme', 45, 'HDFC Bank', 'HDFC0000146', '50200011223344'),
('V-DUCT',   'Shree Duct Fab Industries',        'contractor', '24', 'ABAFS3318D', 'Hitesh Panchal', '+91 98252 41800', 'shreeductfab@demo.in',     'Pandesara GIDC, Surat',  'small',    30, 'Bank of Baroda', 'BARB0PANDES', '31180200001542'),
('V-PIPES',  'Mahalaxmi Pipes & Valves',         'supplier',   '24', 'AAJFM7740E', 'Rakesh Agarwal', '+91 98250 33911', 'sales@mahalaxmipipes.demo','Udhna, Surat',           'micro',    30, 'ICICI Bank', 'ICIC0001120', '112005004411'),
('V-INSUL',  'Coolseal Insulation Traders',      'supplier',   '24', 'AAPFC2290K', 'Naresh Shah',    '+91 99099 10440', 'coolseal@demo.in',         'Ring Road, Surat',       'small',    30, 'Axis Bank', 'UTIB0000081', '917020045566771'),
('V-APEX',   'Apex Building Controls',           'service',    '24', 'AAKCA9105L', 'Darshan Mehta',  '+91 79 4006 8811', 'apexbms@demo.in',          'SG Highway, Ahmedabad',  'not_msme', 30, 'Kotak Mahindra Bank', 'KKBK0002561', '8411992200')
) AS x(code, name, vt, sc, pan, cn, ph, em, addr, msme, days, bank, ifsc, acno);
INSERT INTO transporter (tenant_id, name, contact_name, phone, vehicle_count, notes, created_at)
VALUES (pg_temp.tid(), 'Gujarat Heavy Haulage', 'Salim Pathan', '+91 98250 90011', 14, 'Low-bed trailers and 25 T cranes for chillers', now() - interval '300 days'),
(pg_temp.tid(), 'Surat Roadlines',       'Bharat Solanki', '+91 98980 44120', 30, 'Tempo and 407 for small loads', now() - interval '300 days');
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
CREATE OR REPLACE FUNCTION pg_temp.won(p uuid, qk text, at timestamptz, by text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
UPDATE project SET order_value = (SELECT total FROM quotation WHERE id = pg_temp.q(qk)), won_quote_id = pg_temp.q(qk),
updated_at = now(), updated_by = pg_temp.u(by) WHERE id = p;
PERFORM pg_temp.stamp(p, at, pg_temp.u(by));
END $$;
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
CREATE OR REPLACE FUNCTION pg_temp.day_att(p_email text, days_ago int) RETURNS uuid LANGUAGE sql STABLE AS $$
SELECT id FROM field_attendance WHERE user_id = pg_temp.u(p_email) AND attendance_date = pg_temp.d(days_ago)
$$;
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
DO $$
DECLARE l uuid; q uuid; p uuid; amit text := 'amit@sheetalam.demo'; kav text := 'sales@sheetalam.demo';
BEGIN
l := pg_temp.mklead('l_new', 'Textile mill office block — VRF, approx 30 HP', 'corporate', 'website', amit, pg_temp.t(1, '16:40'),
'Paresh Gajera', '+91 98251 40512', 'Surat', 1800000, 'Website form: "Need AC for our new 3-floor office at Kadodara, please call."', NULL, kav);
l := pg_temp.mklead('l_diamond', 'Diamond polishing unit, Varachha — 80 TR precision cooling', 'corporate', 'referral', amit, pg_temp.t(9, '11:10'),
'Hitesh Dhameliya', '+91 99133 20871', 'Surat', 6500000, 'Referred by Kiran Bhatt (Vatsalya). Needs 22–24 °C round the clock for polishing halls.', NULL, kav);
PERFORM pg_temp.llog(l, 'call', amit, pg_temp.t(8, '12:20'), 'Spoke to Hitesh bhai. 2 halls, 600 workers, existing splits can''t hold temperature. Site visit on Thursday.');
PERFORM pg_temp.visit(amit, 6, '15:30', 55, 'site_survey', 'SURVEY_DONE', NULL, l, NULL, NULL, 'Varachha, Surat',
'Two halls of 9,000 sq ft each. Roof can take air-cooled units. They want a budget figure first.');
UPDATE lead SET next_follow_up_on = pg_temp.d(-1) WHERE id = l;
l := pg_temp.mklead('l_cold', 'Shree Ram Cold Storage — expansion chamber', 'corporate', 'exhibition', kav, pg_temp.t(21, '18:00'),
'Mahendra Patel', '+91 98795 11420', 'Bardoli', 4200000, 'Met at the ACREX stall. Wants a 4th chamber for potatoes at 2–4 °C.');
PERFORM pg_temp.llog(l, 'call', kav, pg_temp.t(20, '11:00'), 'Called to fix a visit. Chamber civil work starts next month.');
PERFORM pg_temp.visit(kav, 16, '11:30', 70, 'sales_visit', 'FOLLOWUP', NULL, l, NULL, NULL, 'Bardoli',
'Saw the existing 3 chambers. Needs our refrigeration partner for the evaporators; HVAC scope is the ante-room and office.');
PERFORM pg_temp.lmove(l, 'qualified', kav, pg_temp.t(16, '13:00'), 'Budget and timeline confirmed');
UPDATE lead SET next_follow_up_on = pg_temp.d(3), expected_close_at = pg_temp.d(-30) WHERE id = l;
l := pg_temp.mklead('l_office', 'CA firm office, Adajan — VRF 46 HP', 'corporate', 'online', amit, pg_temp.t(17, '10:20'),
'CA Nirav Shah', '+91 98250 63390', 'Surat', 2900000, 'IndiaMART enquiry. 6,000 sq ft office, false ceiling already done.', NULL, kav);
PERFORM pg_temp.llog(l, 'call', amit, pg_temp.t(16, '17:05'), 'Discussed VRF vs ductable. He prefers VRF for zoning.');
PERFORM pg_temp.visit(amit, 13, '11:00', 45, 'site_survey', 'QUOTE', NULL, l, NULL, NULL, 'Adajan, Surat', 'Measured the office; 18 cassettes, 2 ODUs.');
q := pg_temp.quote(NULL, l, '[["VRF-ODU-20",2,620000],["VRF-CS-2",18,72000],["SVC-ITC",1,350000]]', pg_temp.u(amit), pg_temp.t(9, '16:00'),
'VRF with 18 cassettes; copper piping and drain included in installation.');
PERFORM pg_temp.quote_to(q, 'sent', pg_temp.t(8, '11:30'), pg_temp.u(amit));
PERFORM pg_temp.lmove(l, 'quoted', amit, pg_temp.t(8, '11:31'), 'Quote sent');
UPDATE lead SET next_follow_up_on = pg_temp.d(-2) WHERE id = l;
l := pg_temp.mklead('l_banquet', 'Banquet hall, Piplod — 4 × 11 TR ductables', 'corporate', 'repeat', kav, pg_temp.t(31, '12:00'),
'Rajiv Kapadia', '+91 98242 87001', 'Surat', 3600000, 'Existing customer (we did his restaurant in 2023).');
PERFORM pg_temp.llog(l, 'lead_meeting', kav, pg_temp.t(29, '17:00'), 'Met at the hall. Wants it running before the wedding season.');
q := pg_temp.quote(NULL, l, '[["DCT-GI",900,1450],["SVC-ITC",1,1800000]]', pg_temp.u(kav), pg_temp.t(24, '15:00'), 'Ductable units with GI ducting and diffusers.');
PERFORM pg_temp.quote_to(q, 'sent', pg_temp.t(23, '12:00'), pg_temp.u(kav));
PERFORM pg_temp.lmove(l, 'quoted', kav, pg_temp.t(23, '12:01'), 'Quote sent');
PERFORM pg_temp.llog(l, 'call', kav, pg_temp.t(12, '18:30'), 'He has another quote 8% lower. Asked for our best price by Monday.');
PERFORM pg_temp.lmove(l, 'negotiation', kav, pg_temp.t(12, '18:35'), 'Price discussion');
UPDATE lead SET next_follow_up_on = pg_temp.d(0) WHERE id = l;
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
INSERT INTO field_attendance (tenant_id, user_id, attendance_date, status_for_day, check_in_at, check_in_odometer_km, check_in_location_label,
vehicle_id, claim_status, created_at, created_by, updated_at, updated_by)
VALUES (pg_temp.tid(), pg_temp.u(who), pg_temp.d(0), 'on_duty', LEAST(now() - interval '10 minutes', pg_temp.t(0, '09:15')), odo, 'Home — Surat',
veh, 'draft', LEAST(now() - interval '10 minutes', pg_temp.t(0, '09:15')), pg_temp.u(who), now(), pg_temp.u(who));
END LOOP;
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
UPDATE field_visit v SET attendance_id = a.id
FROM field_attendance a
WHERE v.tenant_id = pg_temp.tid() AND v.attendance_id IS NULL AND a.user_id = v.user_id
AND a.attendance_date = (v.started_at AT TIME ZONE 'Asia/Kolkata')::date;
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
PERFORM pg_temp.visit('site@sheetalam.demo', 0, '09:40', NULL, 'installation', NULL, pg_temp.proj('p1'), NULL, NULL, NULL, 'Vatsalya Hospital site, Athwa', NULL);
UPDATE field_visit SET started_at = LEAST(started_at, now() - interval '5 minutes'), visited_at = LEAST(visited_at, now() - interval '5 minutes')
WHERE tenant_id = pg_temp.tid() AND state = 'in_progress';
INSERT INTO field_call (tenant_id, user_id, called_at, channel, direction, duration_seconds, project_id, lead_id, contact_id, notes_text, created_at, created_by, updated_at, updated_by)
VALUES
(pg_temp.tid(), pg_temp.u('amit@sheetalam.demo'), pg_temp.t(3, '17:10'), 'call', 'outbound', 340, pg_temp.proj('p5'), NULL, pg_temp.contact('saffron'), 'GM asked for two hotel references; sent Vatsalya and Orbit.', pg_temp.t(3, '17:10'), pg_temp.u('amit@sheetalam.demo'), pg_temp.t(3, '17:10'), pg_temp.u('amit@sheetalam.demo')),
(pg_temp.tid(), pg_temp.u('amit@sheetalam.demo'), pg_temp.t(8, '12:20'), 'call', 'outbound', 410, NULL, pg_temp.lead('l_diamond'), NULL, 'First call — visit fixed.', pg_temp.t(8, '12:20'), pg_temp.u('amit@sheetalam.demo'), pg_temp.t(8, '12:20'), pg_temp.u('amit@sheetalam.demo')),
(pg_temp.tid(), pg_temp.u('sales@sheetalam.demo'), pg_temp.t(12, '18:30'), 'whatsapp', 'inbound', NULL, NULL, pg_temp.lead('l_banquet'), NULL, 'Customer shared the competitor''s price.', pg_temp.t(12, '18:30'), pg_temp.u('sales@sheetalam.demo'), pg_temp.t(12, '18:30'), pg_temp.u('sales@sheetalam.demo')),
(pg_temp.tid(), pg_temp.u('sales@sheetalam.demo'), pg_temp.t(2, '11:15'), 'call', 'outbound', 260, pg_temp.proj('p2'), NULL, pg_temp.contact('prism_lead'), 'Chased Ar. Kothari for Riverfront drawing comments.', pg_temp.t(2, '11:15'), pg_temp.u('sales@sheetalam.demo'), pg_temp.t(2, '11:15'), pg_temp.u('sales@sheetalam.demo'));
UPDATE field_call c SET attendance_id = a.id FROM field_attendance a
WHERE c.tenant_id = pg_temp.tid() AND a.user_id = c.user_id AND a.attendance_date = (c.called_at AT TIME ZONE 'Asia/Kolkata')::date;
END $$;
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
CREATE OR REPLACE FUNCTION pg_temp.wh() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT id FROM warehouse WHERE tenant_id = pg_temp.tid() ORDER BY created_at LIMIT 1 $$;
CREATE OR REPLACE FUNCTION pg_temp.prod(sku text) RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT id FROM product WHERE tenant_id = pg_temp.tid() AND sku_code = sku $$;
CREATE OR REPLACE FUNCTION pg_temp.ostage(k text) RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT id FROM order_stage WHERE tenant_id IS NULL AND stage_key = k $$;
CREATE OR REPLACE FUNCTION pg_temp.dstage(k text) RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT id FROM dispatch_stage WHERE tenant_id IS NULL AND stage_key = k $$;
CREATE OR REPLACE FUNCTION pg_temp.cstage(k text) RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT id FROM collection_stage WHERE tenant_id IS NULL AND stage_key = k $$;
CREATE OR REPLACE FUNCTION pg_temp.stamp_stock(at timestamptz) RETURNS void LANGUAGE sql AS $$
UPDATE stock_movement SET created_at = at WHERE tenant_id = pg_temp.tid() AND created_at = now();
UPDATE stock SET last_movement_at = at, updated_at = at WHERE tenant_id = pg_temp.tid() AND last_movement_at = now();
$$;
INSERT INTO stock_movement (tenant_id, warehouse_id, product_id, movement_type, quantity, reason_code, actor_id, remark)
SELECT pg_temp.tid(), pg_temp.wh(), pg_temp.prod(x.sku), 'receipt', x.qty, 'opening', pg_temp.u('purchase@sheetalam.demo'), 'Opening stock'
FROM (VALUES ('CH-AC-125', 8), ('AHU-15K', 30), ('AHU-CR-8K', 8), ('FCU-800', 320), ('CT-350', 4), ('PMP-CHW40', 12),
('DCT-GI', 26000), ('PIPE-150', 3500), ('PIPE-100', 5200), ('INS-NIT19', 24000), ('BMS-PKG', 3),
('VRF-ODU-20', 4), ('VRF-CS-2', 30), ('SPL-15', 20), ('CAS-2', 16)) AS x(sku, qty);
SELECT pg_temp.stamp_stock(pg_temp.t(240, '18:00'));
UPDATE stock SET min_level = CASE (SELECT sku_code FROM product WHERE id = stock.product_id)
WHEN 'FCU-800' THEN 40 WHEN 'DCT-GI' THEN 2000 WHEN 'INS-NIT19' THEN 2000 WHEN 'SPL-15' THEN 6 WHEN 'CAS-2' THEN 6 ELSE NULL END
WHERE tenant_id = pg_temp.tid();
DO $$
DECLARE po uuid; pol uuid; grn uuid; vb uuid; bh uuid := pg_temp.u('purchase@sheetalam.demo'); v uuid;
taxable numeric := 2 * 5200000; igst numeric := 2 * 5200000 * 0.18;
BEGIN
SELECT id INTO v FROM vendor WHERE tenant_id = pg_temp.tid() AND code = 'V-POLAR';
INSERT INTO purchase_order (tenant_id, vendor_id, project_id, ship_to_warehouse_id, po_date, expected_delivery_at, status,
vendor_address_snapshot, bill_to_snapshot, ship_to_snapshot, subtotal, discount_amount, tax_amount, total, payment_terms_days,
delivery_terms, warranty_terms, notes, submitted_at, approved_at, approved_by, sent_at, sent_by, created_at, created_by, updated_at, updated_by)
VALUES (pg_temp.tid(), v, pg_temp.proj('p1'), pg_temp.wh(), pg_temp.d(95), pg_temp.d(25), 'sent',
'Polar Chillers India Pvt Ltd, Chakan MIDC, Pune', 'Sheetalam Climate Systems Pvt Ltd, Surat', 'Main store — Sachin GIDC, Surat',
taxable, 0, igst, taxable + igst, 45, 'Ex-works Chakan; freight and unloading by us', '24 months from commissioning',
'For Vatsalya Hospital. Factory test witness before dispatch.', pg_temp.t(95, '12:00'), pg_temp.t(95, '17:00'), pg_temp.u('owner@sheetalam.demo'),
pg_temp.t(94, '10:30'), bh, pg_temp.t(95, '11:40'), bh, pg_temp.t(94, '10:30'), bh)
RETURNING id INTO po;
INSERT INTO purchase_order_line (tenant_id, po_id, line_no, product_id, description, hsn_code, unit, quantity, rate, discount_pct, taxable_value,
is_interstate, gst_rate_pct, igst_amount, cgst_amount, sgst_amount, amount_total, qty_received, qty_rejected, qty_billed, created_at, updated_at)
VALUES (pg_temp.tid(), po, 1, pg_temp.prod('CH-WS-300'), 'Water-cooled screw chiller 300 TR, R-134a', '8418', 'nos', 2, 5200000, 0, taxable,
true, 18, igst, 0, 0, taxable + igst, 2, 0, 2, pg_temp.t(95, '11:40'), pg_temp.t(63, '16:00'))
RETURNING id INTO pol;
INSERT INTO goods_receipt_note (tenant_id, po_id, vendor_id, warehouse_id, grn_date, vendor_challan_no, vendor_invoice_no, vehicle_no, transporter,
e_way_bill_no, qc_status, qc_notes, status, posted_at, posted_by, created_at, created_by, updated_at, updated_by)
VALUES (pg_temp.tid(), po, v, pg_temp.wh(), pg_temp.d(63), 'PCI/DC/4471', 'PCI/26-27/1182', 'MH12 TX 4410', 'Gujarat Heavy Haulage',
'3410 9922 1873', 'accepted', 'Both units checked against the FAT report; nitrogen holding charge intact.', 'posted',
pg_temp.t(63, '16:00'), bh, pg_temp.t(63, '15:20'), bh, pg_temp.t(63, '16:00'), bh)
RETURNING id INTO grn;
INSERT INTO goods_receipt_note_line (tenant_id, grn_id, po_line_id, product_id, description, unit, qty_received, qty_accepted, qty_rejected, created_at)
VALUES (pg_temp.tid(), grn, pol, pg_temp.prod('CH-WS-300'), 'Water-cooled screw chiller 300 TR, R-134a', 'nos', 2, 2, 0, pg_temp.t(63, '15:20'));
UPDATE purchase_order SET status = 'received', updated_at = pg_temp.t(63, '16:00') WHERE id = po;
INSERT INTO stock_movement (tenant_id, warehouse_id, product_id, movement_type, quantity, reason_code, related_entity_type, related_entity_id, actor_id)
VALUES (pg_temp.tid(), pg_temp.wh(), pg_temp.prod('CH-WS-300'), 'receipt', 2, 'purchase', 'goods_receipt_note', grn, bh);
PERFORM pg_temp.stamp_stock(pg_temp.t(63, '16:00'));
INSERT INTO vendor_bill (tenant_id, vendor_id, po_id, grn_id, vendor_invoice_no, vendor_invoice_date, bill_date, received_at, due_date, status,
match_status, match_run_at, subtotal, discount_amount, tax_amount, round_off, total, amount_paid, amount_outstanding,
vendor_address_snapshot, bill_to_snapshot, submitted_at, approved_at, approved_by, created_at, created_by, updated_at, updated_by, itc_eligible)
VALUES (pg_temp.tid(), v, po, grn, 'PCI/26-27/1182', pg_temp.d(64), pg_temp.d(61), pg_temp.d(63), pg_temp.d(18), 'approved',
'matched', pg_temp.t(61, '12:00'), taxable, 0, igst, 0, taxable + igst, 0, taxable + igst,
'Polar Chillers India Pvt Ltd, Chakan MIDC, Pune', 'Sheetalam Climate Systems Pvt Ltd, Surat',
pg_temp.t(61, '12:00'), pg_temp.t(60, '11:00'), pg_temp.u('owner@sheetalam.demo'), pg_temp.t(61, '11:30'), pg_temp.u('accounts@sheetalam.demo'),
pg_temp.t(60, '11:00'), pg_temp.u('owner@sheetalam.demo'), true)
RETURNING id INTO vb;
INSERT INTO vendor_bill_line (tenant_id, bill_id, line_no, po_line_id, product_id, description, hsn_code, unit, quantity, rate, discount_pct, taxable_value,
is_interstate, gst_rate_pct, igst_amount, cgst_amount, sgst_amount, amount_total, match_status, created_at, updated_at)
VALUES (pg_temp.tid(), vb, 1, pol, pg_temp.prod('CH-WS-300'), 'Water-cooled screw chiller 300 TR, R-134a', '8418', 'nos', 2, 5200000, 0, taxable,
true, 18, igst, 0, 0, taxable + igst, 'matched', pg_temp.t(61, '11:30'), pg_temp.t(61, '11:30'));
SELECT id INTO v FROM vendor WHERE tenant_id = pg_temp.tid() AND code = 'V-INSUL';
INSERT INTO purchase_order (tenant_id, vendor_id, project_id, ship_to_warehouse_id, po_date, expected_delivery_at, status,
vendor_address_snapshot, bill_to_snapshot, ship_to_snapshot, subtotal, discount_amount, tax_amount, total, payment_terms_days,
delivery_terms, notes, submitted_at, approved_at, approved_by, sent_at, sent_by, created_at, created_by, updated_at, updated_by)
VALUES (pg_temp.tid(), v, pg_temp.proj('p1'), pg_temp.wh(), pg_temp.d(6), pg_temp.d(-4), 'sent',
'Coolseal Insulation Traders, Ring Road, Surat', 'Sheetalam Climate Systems Pvt Ltd, Surat', 'Main store — Sachin GIDC, Surat',
5000 * 610, 0, 5000 * 610 * 0.18, 5000 * 610 * 1.18, 30, 'Door delivery at our store',
'Balance insulation for Vatsalya floors 5–7.', pg_temp.t(6, '12:00'), pg_temp.t(6, '15:00'), pg_temp.u('pm@sheetalam.demo'),
pg_temp.t(6, '16:00'), bh, pg_temp.t(6, '11:30'), bh, pg_temp.t(6, '16:00'), bh)
RETURNING id INTO po;
INSERT INTO purchase_order_line (tenant_id, po_id, line_no, product_id, description, hsn_code, unit, quantity, rate, discount_pct, taxable_value,
is_interstate, gst_rate_pct, igst_amount, cgst_amount, sgst_amount, amount_total, qty_received, qty_rejected, qty_billed, created_at, updated_at)
VALUES (pg_temp.tid(), po, 1, pg_temp.prod('INS-NIT19'), 'Nitrile rubber insulation 19 mm', '4016', 'sqm', 5000, 610, 0, 5000 * 610,
false, 18, 0, 5000 * 610 * 0.09, 5000 * 610 * 0.09, 5000 * 610 * 1.18, 0, 0, 0, pg_temp.t(6, '11:30'), pg_temp.t(6, '16:00'));
END $$;
CREATE TEMP TABLE demo_order (k text PRIMARY KEY, id uuid) ON COMMIT DROP;
CREATE OR REPLACE FUNCTION pg_temp.ord(k text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT id FROM demo_order WHERE demo_order.k = $1 $$;
CREATE OR REPLACE FUNCTION pg_temp.mkorder(k text, qk text, at timestamptz, by text, expected date, notes text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE o uuid; qq record;
BEGIN
SELECT q.*, p.buyer_firm_id, p.owner_id INTO qq FROM quotation q JOIN project p ON p.id = q.project_id WHERE q.id = pg_temp.q(qk);
INSERT INTO sales_order (tenant_id, project_id, quote_id, buyer_firm_id, current_stage_id, order_date, expected_delivery_at, value, notes, owner_id,
created_at, created_by, updated_at, updated_by, created_via)
VALUES (pg_temp.tid(), qq.project_id, qq.id, qq.buyer_firm_id, pg_temp.ostage('confirmed'), (at AT TIME ZONE 'Asia/Kolkata')::date, expected, qq.total, notes,
qq.owner_id, at, pg_temp.u(by), at, pg_temp.u(by), 'internal')
RETURNING id INTO o;
INSERT INTO sales_order_line (tenant_id, sales_order_id, product_id, product_name, sku_code, unit, quantity, unit_price, line_total, sort_order)
SELECT pg_temp.tid(), o, product_id, product_name, sku_code, unit, quantity, unit_price, line_total, sort_order FROM quotation_line WHERE quotation_id = qq.id;
INSERT INTO sales_order_stage_history (tenant_id, sales_order_id, from_stage_id, to_stage_id, actor_id, remark, created_at)
VALUES (pg_temp.tid(), o, NULL, pg_temp.ostage('confirmed'), pg_temp.u(by), 'Order created from ' || qq.quotation_number, at);
INSERT INTO demo_order VALUES (k, o);
PERFORM pg_temp.stamp(qq.project_id, at, pg_temp.u(by));
PERFORM pg_temp.stamp_entity(o, at, pg_temp.u(by));
RETURN o;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.omove(o uuid, sk text, at timestamptz, by text, remark text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE f uuid;
BEGIN
SELECT current_stage_id INTO f FROM sales_order WHERE id = o;
UPDATE sales_order SET current_stage_id = pg_temp.ostage(sk), updated_at = at, updated_by = pg_temp.u(by) WHERE id = o;
INSERT INTO sales_order_stage_history (tenant_id, sales_order_id, from_stage_id, to_stage_id, actor_id, remark, created_at)
VALUES (pg_temp.tid(), o, f, pg_temp.ostage(sk), pg_temp.u(by), remark, at);
PERFORM pg_temp.stamp((SELECT project_id FROM sales_order WHERE id = o), at, pg_temp.u(by));
PERFORM pg_temp.stamp_entity(o, at, pg_temp.u(by));
END $$;
CREATE OR REPLACE FUNCTION pg_temp.reserve(o uuid, at timestamptz, by text, skus text[] DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE l record; have numeric; free numeric; q numeric; r uuid;
BEGIN
FOR l IN SELECT sol.* FROM sales_order_line sol JOIN product p ON p.id = sol.product_id
WHERE sol.sales_order_id = o AND p.is_stocked AND (skus IS NULL OR sol.sku_code = ANY (skus)) ORDER BY sol.sort_order LOOP
SELECT COALESCE(sum(quantity), 0) INTO have FROM stock_reservation
WHERE related_entity_type = 'sales_order_line' AND related_entity_id = l.id AND status IN ('active', 'consumed');
SELECT COALESCE(available_qty, 0) INTO free FROM stock WHERE warehouse_id = pg_temp.wh() AND product_id = l.product_id;
q := LEAST(l.quantity - have, COALESCE(free, 0));
CONTINUE WHEN q <= 0;
INSERT INTO stock_reservation (tenant_id, warehouse_id, product_id, quantity, status, related_entity_type, related_entity_id, created_at, created_by)
VALUES (pg_temp.tid(), pg_temp.wh(), l.product_id, q, 'active', 'sales_order_line', l.id, at, pg_temp.u(by)) RETURNING id INTO r;
INSERT INTO stock_movement (tenant_id, warehouse_id, product_id, movement_type, quantity, reason_code, related_entity_type, related_entity_id, actor_id, remark)
VALUES (pg_temp.tid(), pg_temp.wh(), l.product_id, 'reservation_in', q, 'sales_order', 'stock_reservation', r, pg_temp.u(by), 'Reserved against sales order line');
END LOOP;
PERFORM pg_temp.stamp_stock(at);
END $$;
CREATE OR REPLACE FUNCTION pg_temp.mkdispatch(o uuid, lines jsonb, p_transporter text, p_vehicle text, p_lr text, at timestamptz, by text, p_notes text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE dsp uuid; x jsonb; i int := 0; sol record; so record;
BEGIN
SELECT * INTO so FROM sales_order WHERE id = o;
INSERT INTO dispatch (tenant_id, sales_order_id, project_id, transporter_id, current_stage_id, lr_number, vehicle_number, driver_phone,
scheduled_at, notes, owner_id, created_at, created_by, updated_at, updated_by)
VALUES (pg_temp.tid(), o, so.project_id, (SELECT id FROM transporter WHERE tenant_id = pg_temp.tid() AND name = p_transporter),
pg_temp.dstage('scheduled'), p_lr, p_vehicle, '+91 98250 5' || lpad((floor(random() * 9999))::int::text, 4, '0'),
at, p_notes, pg_temp.u(by), at, pg_temp.u(by), at, pg_temp.u(by))
RETURNING id INTO dsp;
INSERT INTO dispatch_stage_history (tenant_id, dispatch_id, from_stage_id, to_stage_id, actor_id, remark, created_at)
VALUES (pg_temp.tid(), dsp, NULL, pg_temp.dstage('scheduled'), pg_temp.u(by), 'Dispatch scheduled', at);
FOR x IN SELECT * FROM jsonb_array_elements(lines) LOOP
i := i + 1;
SELECT * INTO sol FROM sales_order_line WHERE sales_order_id = o AND sku_code = x->>0;
INSERT INTO dispatch_line (tenant_id, dispatch_id, sales_order_line_id, product_name, sku_code, unit, quantity, sort_order)
VALUES (pg_temp.tid(), dsp, sol.id, sol.product_name, sol.sku_code, sol.unit, (x->>1)::numeric, i);
END LOOP;
PERFORM pg_temp.stamp(so.project_id, at, pg_temp.u(by));
PERFORM pg_temp.stamp_entity(dsp, at, pg_temp.u(by));
RETURN dsp;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.dmove(dsp uuid, sk text, at timestamptz, by text, p_pod text DEFAULT NULL, p_sign text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d record; f text;
BEGIN
SELECT * INTO d FROM dispatch WHERE id = dsp;
SELECT stage_key INTO f FROM dispatch_stage WHERE id = d.current_stage_id;
IF f = 'scheduled' AND sk <> 'cancelled' AND d.stock_issued_at IS NULL THEN
PERFORM stab_dispatch_issue_stock(dsp, pg_temp.tid());
UPDATE dispatch SET stock_issued_at = at WHERE id = dsp;
UPDATE stock_reservation SET consumed_at = at WHERE tenant_id = pg_temp.tid() AND consumed_at = now();
PERFORM pg_temp.stamp_stock(at);
END IF;
UPDATE dispatch SET current_stage_id = pg_temp.dstage(sk), updated_at = at, updated_by = pg_temp.u(by),
dispatched_at = CASE WHEN sk IN ('in_transit', 'delivered', 'pod_uploaded') THEN COALESCE(dispatched_at, at) ELSE dispatched_at END,
delivered_at  = CASE WHEN sk IN ('delivered', 'pod_uploaded') THEN COALESCE(delivered_at, at) ELSE delivered_at END,
pod_url = CASE WHEN sk = 'pod_uploaded' THEN pg_temp.tid() || '/' || dsp || '/' || p_pod ELSE pod_url END,
pod_signature_name = CASE WHEN sk = 'pod_uploaded' THEN p_sign ELSE pod_signature_name END,
pod_uploaded_at = CASE WHEN sk = 'pod_uploaded' THEN at ELSE pod_uploaded_at END,
pod_uploaded_by = CASE WHEN sk = 'pod_uploaded' THEN pg_temp.u(by) ELSE pod_uploaded_by END
WHERE id = dsp;
INSERT INTO dispatch_stage_history (tenant_id, dispatch_id, from_stage_id, to_stage_id, actor_id, remark, created_at)
VALUES (pg_temp.tid(), dsp, d.current_stage_id, pg_temp.dstage(sk), pg_temp.u(by), CASE WHEN sk = 'pod_uploaded' THEN 'POD captured' END, at);
PERFORM pg_temp.stamp(d.project_id, at, pg_temp.u(by));
PERFORM pg_temp.stamp_entity(dsp, at, pg_temp.u(by));
END $$;
CREATE TEMP TABLE demo_inv (k text PRIMARY KEY, id uuid) ON COMMIT DROP;
CREATE OR REPLACE FUNCTION pg_temp.inv(k text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT id FROM demo_inv WHERE demo_inv.k = $1 $$;
CREATE OR REPLACE FUNCTION pg_temp.mkinvoice(k text, p uuid, o uuid, at timestamptz, terms int, lines jsonb, ra int, is_final boolean,
retention numeric, notes text, by text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE iv uuid; x jsonb; i int := 0; sub numeric := 0; gst numeric := 0; pos text; intra boolean; pr product%ROWTYPE; sol uuid; lt numeric; tot numeric; ret numeric;
BEGIN
SELECT CASE f.state WHEN 'Maharashtra' THEN '27' ELSE '24' END INTO pos FROM project pj JOIN firm f ON f.id = pj.buyer_firm_id WHERE pj.id = p;
intra := pos = '24';
INSERT INTO invoice (tenant_id, source, project_id, sales_order_id, buyer_firm_id, invoice_date, due_date, payment_terms_days, status, notes,
is_running_bill, running_bill_seq, is_final_bill, retention_pct, place_of_supply, tax_rate_id, created_at, created_by, updated_at, updated_by)
VALUES (pg_temp.tid(), 'manual', p, o, (SELECT buyer_firm_id FROM project WHERE id = p), (at AT TIME ZONE 'Asia/Kolkata')::date,
(at AT TIME ZONE 'Asia/Kolkata')::date + terms, terms, 'draft', notes, ra IS NOT NULL, ra, is_final, COALESCE(retention, 0), pos,
(SELECT id FROM tax_rate WHERE tenant_id = pg_temp.tid() AND code = 'GST_18'), at, pg_temp.u(by), at, pg_temp.u(by))
RETURNING id INTO iv;
FOR x IN SELECT * FROM jsonb_array_elements(lines) LOOP
i := i + 1;
pr := NULL; sol := NULL;
IF x->>0 IS NOT NULL THEN
SELECT * INTO pr FROM product WHERE tenant_id = pg_temp.tid() AND sku_code = x->>0;
SELECT id INTO sol FROM sales_order_line WHERE sales_order_id = o AND sku_code = x->>0;
END IF;
lt := round((x->>2)::numeric * (x->>3)::numeric, 2);
INSERT INTO invoice_line (tenant_id, invoice_id, description, sku_code, quantity, unit, unit_price, line_total, sort_order, product_id,
sales_order_line_id, hsn_code, gst_pct, gst_amount)
VALUES (pg_temp.tid(), iv, x->>1, x->>0, (x->>2)::numeric, COALESCE(pr.unit, 'lot'), (x->>3)::numeric, lt, i - 1, pr.id, sol,
COALESCE(x->>4, pr.hsn_code), 18, round(lt * 0.18, 2));
sub := sub + lt; gst := gst + round(lt * 0.18, 2);
END LOOP;
tot := sub + gst; ret := round(tot * COALESCE(retention, 0) / 100, 2);
UPDATE invoice SET subtotal = sub, gst_pct = 18, gst_amount = gst,
cgst_amount = CASE WHEN intra THEN round(gst / 2, 2) ELSE 0 END, sgst_amount = CASE WHEN intra THEN gst - round(gst / 2, 2) ELSE 0 END,
igst_amount = CASE WHEN intra THEN 0 ELSE gst END, total = tot, retention_amount = ret, billed_amount = tot - ret, paid_amount = 0
WHERE id = iv;
INSERT INTO demo_inv VALUES (k, iv);
PERFORM pg_temp.stamp(p, at, pg_temp.u(by));
PERFORM pg_temp.stamp_entity(iv, at, pg_temp.u(by));
RETURN iv;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.issue(iv uuid, at timestamptz, by text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c uuid;
BEGIN
UPDATE invoice SET status = 'sent', updated_at = at, updated_by = pg_temp.u(by) WHERE id = iv;
INSERT INTO collection (tenant_id, invoice_id, current_stage_id, created_at, updated_at)
VALUES (pg_temp.tid(), iv, pg_temp.cstage('due'), at, at) RETURNING id INTO c;
INSERT INTO collection_stage_history (tenant_id, collection_id, from_stage_id, to_stage_id, actor_id, remark, created_at)
VALUES (pg_temp.tid(), c, NULL, pg_temp.cstage('due'), pg_temp.u(by), 'Invoice issued', at);
PERFORM pg_temp.stamp((SELECT project_id FROM invoice WHERE id = iv), at, pg_temp.u(by));
PERFORM pg_temp.stamp_entity(iv, at, pg_temp.u(by));
END $$;
CREATE OR REPLACE FUNCTION pg_temp.receive(iv uuid, amt numeric, mode text, ref text, at timestamptz, by text, p_notes text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
INSERT INTO receipt (tenant_id, invoice_id, amount, payment_mode, payment_reference, received_at, bank_account, notes, source, created_at, created_by)
VALUES (pg_temp.tid(), iv, amt, mode, ref, (at AT TIME ZONE 'Asia/Kolkata')::date, 'HDFC Bank — current a/c ending 4471', p_notes, 'manual', at, pg_temp.u(by));
UPDATE invoice SET updated_at = at WHERE id = iv AND updated_at = now();
UPDATE collection SET closed_at = at, updated_at = at WHERE invoice_id = iv AND closed_at = now();
UPDATE promise_to_pay SET honoured_at = at WHERE invoice_id = iv AND honoured_at = now();
INSERT INTO collection_stage_history (tenant_id, collection_id, from_stage_id, to_stage_id, actor_id, remark, created_at)
SELECT pg_temp.tid(), c.id, NULL, pg_temp.cstage('paid'), pg_temp.u(by), 'Paid in full', at
FROM collection c WHERE c.invoice_id = iv AND c.closed_at = at;
UPDATE activity SET created_at = at WHERE entity_id = iv AND created_at = now();
PERFORM pg_temp.stamp((SELECT project_id FROM invoice WHERE id = iv), at, pg_temp.u(by));
PERFORM pg_temp.stamp_entity(iv, at, pg_temp.u(by));
END $$;
CREATE OR REPLACE FUNCTION pg_temp.cmove(iv uuid, sk text, at timestamptz, by text, remark text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c record;
BEGIN
SELECT * INTO c FROM collection WHERE invoice_id = iv AND deleted_at IS NULL;
UPDATE collection SET current_stage_id = pg_temp.cstage(sk), updated_at = at,
last_dunning_at = CASE WHEN sk = 'dunning_whatsapp' THEN at ELSE last_dunning_at END WHERE id = c.id;
INSERT INTO collection_stage_history (tenant_id, collection_id, from_stage_id, to_stage_id, actor_id, remark, created_at)
VALUES (pg_temp.tid(), c.id, c.current_stage_id, pg_temp.cstage(sk), pg_temp.u(by), remark, at);
END $$;
DO $$
DECLARE o uuid; dsp uuid; iv uuid; c uuid; pm text := 'pm@sheetalam.demo'; acc text := 'accounts@sheetalam.demo'; bh text := 'purchase@sheetalam.demo';
BEGIN
o := pg_temp.mkorder('p1', 'p1_v2', pg_temp.t(149, '12:00'), pm, pg_temp.d(20), 'PO VMH/PRJ/2026/118 dated 149 days ago. Supply in tranches as floors are ready.');
PERFORM pg_temp.reserve(o, pg_temp.t(147, '16:00'), bh, ARRAY['CT-350','PMP-CHW40','AHU-15K','AHU-CR-8K','FCU-800','DCT-GI','PIPE-150','PIPE-100','INS-NIT19','BMS-PKG']);
PERFORM pg_temp.omove(o, 'in_production', pg_temp.t(95, '12:30'), bh, 'Chillers ordered on Polar');
PERFORM pg_temp.reserve(o, pg_temp.t(63, '16:30'), bh, ARRAY['CH-WS-300']);
iv := pg_temp.mkinvoice('p1_adv', pg_temp.proj('p1'), o, pg_temp.t(148, '11:00'), 7,
'[[null,"Advance — 10% of order value against PO VMH/PRJ/2026/118",1,6791000,"995461"]]', NULL, false, NULL,
'Advance as per payment terms (10% with order). Adjusted against running bills.', acc);
PERFORM pg_temp.issue(iv, pg_temp.t(148, '11:30'), acc);
PERFORM pg_temp.receive(iv, 8013380, 'rtgs', 'UTR HDFCR52026071100412', pg_temp.t(146, '15:10'), acc);
dsp := pg_temp.mkdispatch(o, '[["CH-WS-300",2],["CT-350",2],["PMP-CHW40",4]]', 'Gujarat Heavy Haulage', 'GJ05 AZ 7711', 'GHH/26/0912', pg_temp.t(62, '09:00'), bh,
'Low-bed trailer + 25 T crane booked for unloading on the terrace.');
PERFORM pg_temp.dmove(dsp, 'in_transit', pg_temp.t(61, '07:30'), bh);
PERFORM pg_temp.dmove(dsp, 'delivered', pg_temp.t(61, '13:40'), 'site@sheetalam.demo');
PERFORM pg_temp.dmove(dsp, 'pod_uploaded', pg_temp.t(61, '14:10'), 'site@sheetalam.demo', 'pod-vatsalya-chillers.jpg', 'Kiran Bhatt');
PERFORM pg_temp.omove(o, 'dispatched', pg_temp.t(61, '07:30'), bh, 'First tranche — equipment');
iv := pg_temp.mkinvoice('p1_ra1', pg_temp.proj('p1'), o, pg_temp.t(58, '12:00'), 30,
'[["CH-WS-300","Water-cooled screw chiller 300 TR",2,6050000,null],["CT-350","Cooling tower 350 TR (FRP)",2,920000,null],["PMP-CHW40","Chilled water pump set 40 HP",4,310000,null]]',
1, false, NULL, 'RA bill 1 — equipment supplied (DC with POD attached).', acc);
PERFORM pg_temp.issue(iv, pg_temp.t(58, '12:30'), acc);
PERFORM pg_temp.receive(iv, 10000000, 'rtgs', 'UTR HDFCR52026101800233', pg_temp.t(30, '16:20'), acc);
PERFORM pg_temp.receive(iv, 7912400, 'neft', 'NEFT N3452026112900781', pg_temp.t(12, '11:05'), acc);
dsp := pg_temp.mkdispatch(o, '[["DCT-GI",6000],["PIPE-150",1200],["PIPE-100",1800]]', 'Surat Roadlines', 'GJ05 BX 2290', 'SRL/41722', pg_temp.t(51, '09:00'), bh);
PERFORM pg_temp.dmove(dsp, 'in_transit', pg_temp.t(50, '08:00'), bh);
PERFORM pg_temp.dmove(dsp, 'delivered', pg_temp.t(50, '12:30'), 'site@sheetalam.demo');
PERFORM pg_temp.dmove(dsp, 'pod_uploaded', pg_temp.t(50, '12:50'), 'site@sheetalam.demo', 'pod-vatsalya-ducting.jpg', 'Site store keeper');
dsp := pg_temp.mkdispatch(o, '[["FCU-800",120],["AHU-15K",12]]', 'Surat Roadlines', 'GJ05 CU 6618', 'SRL/42080', pg_temp.t(34, '09:00'), bh);
PERFORM pg_temp.dmove(dsp, 'in_transit', pg_temp.t(33, '08:15'), bh);
PERFORM pg_temp.dmove(dsp, 'delivered', pg_temp.t(33, '13:00'), 'site@sheetalam.demo');
PERFORM pg_temp.dmove(dsp, 'pod_uploaded', pg_temp.t(33, '13:20'), 'site@sheetalam.demo', 'pod-vatsalya-fcu.jpg', 'Site store keeper');
iv := pg_temp.mkinvoice('p1_ra2', pg_temp.proj('p1'), o, pg_temp.t(27, '12:00'), 30,
'[["DCT-GI","GI ducting (fabricated)",6000,1400,null],["PIPE-150","MS chilled-water pipe 150 mm",1200,2700,null],["PIPE-100","MS chilled-water pipe 100 mm",1800,1850,null],["FCU-800","Fan coil unit 800 CFM",120,36500,null],["AHU-15K","Air handling unit 15,000 CFM",12,465000,null]]',
2, false, NULL, 'RA bill 2 — ducting, piping, FCUs and AHUs supplied.', acc);
PERFORM pg_temp.issue(iv, pg_temp.t(27, '12:30'), acc);
PERFORM pg_temp.receive(iv, 15000000, 'rtgs', 'UTR HDFCR52026121000118', pg_temp.t(6, '15:45'), acc, 'Part payment; balance promised after their board meeting.');
dsp := pg_temp.mkdispatch(o, '[["INS-NIT19",6000],["FCU-800",60]]', 'Surat Roadlines', 'GJ05 BX 2290', 'SRL/42611', pg_temp.t(1, '16:00'), bh);
PERFORM pg_temp.dmove(dsp, 'in_transit', pg_temp.t(1, '18:30'), bh);
o := pg_temp.mkorder('p2', 'p2_v2', pg_temp.t(42, '12:00'), pm, pg_temp.d(-70), 'Work order RSD/WO/0031. Supply only after approved drawings.');
iv := pg_temp.mkinvoice('p2_adv', pg_temp.proj('p2'), o, pg_temp.t(41, '11:00'), 7,
'[[null,"Advance — 20% of order value against work order RSD/WO/0031",1,8891600,"995461"]]', NULL, false, NULL, 'Advance as per payment terms (20%).', acc);
PERFORM pg_temp.issue(iv, pg_temp.t(41, '11:30'), acc);
PERFORM pg_temp.receive(iv, 10492088, 'rtgs', 'UTR ICICR52026110500921', pg_temp.t(36, '14:00'), acc);
o := pg_temp.mkorder('p3', 'p3_v2', pg_temp.t(236, '11:00'), pm, pg_temp.d(130), 'PO OIL/TB/HVAC/07.');
PERFORM pg_temp.reserve(o, pg_temp.t(235, '12:00'), bh);
PERFORM pg_temp.omove(o, 'in_production', pg_temp.t(185, '12:00'), bh);
dsp := pg_temp.mkdispatch(o, '[["CH-AC-125",4],["PMP-CHW40",4],["BMS-PKG",1]]', 'Gujarat Heavy Haulage', 'GJ01 KT 3390', 'GHH/26/0611', pg_temp.t(146, '08:00'), bh);
PERFORM pg_temp.dmove(dsp, 'in_transit', pg_temp.t(146, '09:00'), bh);
PERFORM pg_temp.dmove(dsp, 'delivered', pg_temp.t(145, '15:00'), 'site@sheetalam.demo');
PERFORM pg_temp.dmove(dsp, 'pod_uploaded', pg_temp.t(145, '15:20'), 'site@sheetalam.demo', 'pod-orbit-chillers.jpg', 'Jignesh Parikh');
PERFORM pg_temp.omove(o, 'dispatched', pg_temp.t(146, '09:00'), bh);
iv := pg_temp.mkinvoice('p3_ra1', pg_temp.proj('p3'), o, pg_temp.t(140, '12:00'), 30,
'[["CH-AC-125","Air-cooled scroll chiller 125 TR",4,3300000,null],["PMP-CHW40","Chilled water pump set 40 HP",4,310000,null],["BMS-PKG","BMS integration package",1,1300000,null]]',
1, false, NULL, 'RA bill 1 — equipment.', acc);
PERFORM pg_temp.issue(iv, pg_temp.t(140, '12:30'), acc);
PERFORM pg_temp.receive(iv, 18573200, 'rtgs', 'UTR AXISR52026082400117', pg_temp.t(104, '16:00'), acc);
dsp := pg_temp.mkdispatch(o, '[["AHU-15K",14],["FCU-800",96],["DCT-GI",7800],["PIPE-150",1000],["PIPE-100",1400],["INS-NIT19",8500]]',
'Surat Roadlines', 'GJ05 CU 6618', 'SRL/38810', pg_temp.t(128, '07:30'), bh, 'Two trucks; second follows next morning.');
PERFORM pg_temp.dmove(dsp, 'in_transit', pg_temp.t(128, '08:30'), bh);
PERFORM pg_temp.dmove(dsp, 'delivered', pg_temp.t(127, '16:00'), 'site@sheetalam.demo');
PERFORM pg_temp.dmove(dsp, 'pod_uploaded', pg_temp.t(127, '16:30'), 'site@sheetalam.demo', 'pod-orbit-bulk.jpg', 'Jignesh Parikh');
PERFORM pg_temp.omove(o, 'delivered', pg_temp.t(127, '16:30'), bh, 'All supply delivered');
iv := pg_temp.mkinvoice('p3_ra2', pg_temp.proj('p3'), o, pg_temp.t(70, '12:00'), 30,
'[["AHU-15K","Air handling unit 15,000 CFM",14,460000,null],["FCU-800","Fan coil unit 800 CFM",96,36000,null],["DCT-GI","GI ducting (fabricated)",7800,1400,null],["PIPE-150","MS chilled-water pipe 150 mm",1000,2700,null],["PIPE-100","MS chilled-water pipe 100 mm",1400,1850,null],["INS-NIT19","Nitrile rubber insulation 19 mm",8500,920,null]]',
2, false, NULL, 'RA bill 2 — bulk material supplied and installed.', acc);
PERFORM pg_temp.issue(iv, pg_temp.t(70, '12:30'), acc);
PERFORM pg_temp.cmove(iv, 'overdue', pg_temp.t(39, '10:00'), acc, 'Past due date');
PERFORM pg_temp.cmove(iv, 'dunning_whatsapp', pg_temp.t(35, '10:00'), acc, 'Reminder sent on WhatsApp');
PERFORM pg_temp.receive(iv, 15000000, 'rtgs', 'UTR KKBKR52026111100340', pg_temp.t(33, '17:10'), acc, 'Part payment.');
SELECT id INTO c FROM collection WHERE invoice_id = iv;
INSERT INTO promise_to_pay (tenant_id, collection_id, invoice_id, amount, promise_date, contact_id, notes, created_at, created_by)
VALUES (pg_temp.tid(), c, iv, 10000000, pg_temp.d(-3), pg_temp.contact('orbit_acc'),
'Farida (accounts) promised ₹1 Cr after their tenant''s rent comes in; balance once commissioning is signed off.', pg_temp.t(4, '16:40'), pg_temp.u(acc));
PERFORM pg_temp.cmove(iv, 'promise_to_pay', pg_temp.t(4, '16:45'), acc, 'Promise to pay ₹1 Cr');
UPDATE activity SET created_at = pg_temp.t(4, '16:40') WHERE entity_id = c AND created_at = now();
PERFORM pg_temp.stamp(pg_temp.proj('p3'), pg_temp.t(4, '16:40'), pg_temp.u(acc));
o := pg_temp.mkorder('p4', 'p4_v1', pg_temp.t(330, '11:00'), pm, pg_temp.d(255), 'PO ALS/ENG/PO/2025/221.');
PERFORM pg_temp.reserve(o, pg_temp.t(329, '12:00'), bh);
dsp := pg_temp.mkdispatch(o, '[["CH-AC-125",2],["AHU-CR-8K",6],["AHU-15K",2],["DCT-GI",3200],["PIPE-100",800],["INS-NIT19",3500],["PMP-CHW40",2],["BMS-PKG",1]]',
'Gujarat Heavy Haulage', 'GJ16 AV 5002', 'GHH/25/2218', pg_temp.t(262, '07:00'), bh);
PERFORM pg_temp.dmove(dsp, 'in_transit', pg_temp.t(262, '08:00'), bh);
PERFORM pg_temp.dmove(dsp, 'delivered', pg_temp.t(262, '15:30'), 'site@sheetalam.demo');
PERFORM pg_temp.dmove(dsp, 'pod_uploaded', pg_temp.t(262, '16:00'), 'site@sheetalam.demo', 'pod-aaroha.jpg', 'Suresh Nair');
PERFORM pg_temp.omove(o, 'delivered', pg_temp.t(262, '16:00'), bh);
iv := pg_temp.mkinvoice('p4_ra1', pg_temp.proj('p4'), o, pg_temp.t(258, '12:00'), 30,
'[["CH-AC-125","Air-cooled scroll chiller 125 TR",2,3300000,null],["AHU-CR-8K","Cleanroom AHU 8,000 CFM (HEPA)",6,710000,null],["AHU-15K","Air handling unit 15,000 CFM",2,470000,null],["DCT-GI","GI ducting (fabricated)",3200,1450,null],["PIPE-100","MS chilled-water pipe 100 mm",800,1900,null],["INS-NIT19","Nitrile rubber insulation 19 mm",3500,950,null],["PMP-CHW40","Chilled water pump set 40 HP",2,320000,null],["BMS-PKG","BMS integration package",1,900000,null]]',
1, false, NULL, 'RA bill 1 — all supply.', acc);
PERFORM pg_temp.issue(iv, pg_temp.t(258, '12:30'), acc);
PERFORM pg_temp.receive(iv, 26933500, 'rtgs', 'UTR SBINR52026012000877', pg_temp.t(225, '15:00'), acc);
iv := pg_temp.mkinvoice('p4_final', pg_temp.proj('p4'), o, pg_temp.t(62, '12:00'), 30,
'[["SVC-ITC","Installation, testing & commissioning",1,2800000,null],["SVC-TAB","Testing, adjusting & balancing (TAB)",1,350000,null]]',
2, true, 5, 'Final bill. 5% retention held till the end of the defect liability period.', acc);
PERFORM pg_temp.issue(iv, pg_temp.t(62, '12:30'), acc);
PERFORM pg_temp.receive(iv, 3531150, 'neft', 'NEFT N3452026111800120', pg_temp.t(40, '11:00'), acc);
PERFORM pg_temp.omove(o, 'closed', pg_temp.t(40, '11:30'), pm, 'Final bill paid; retention due after DLP');
o := pg_temp.mkorder('p6', 'p6', pg_temp.t(11, '11:00'), pm, pg_temp.d(5), 'Clinic opening on the 25th — finish before that.');
PERFORM pg_temp.reserve(o, pg_temp.t(11, '11:30'), bh);
iv := pg_temp.mkinvoice('p6_supply', pg_temp.proj('p6'), o, pg_temp.t(11, '12:00'), 15,
'[["CAS-2","Cassette AC 2 TR",6,76000,null],["SPL-15","Split AC 1.5 TR inverter",4,45000,null]]', NULL, false, NULL,
'50% advance received with order; balance on installation.', acc);
PERFORM pg_temp.issue(iv, pg_temp.t(11, '12:15'), acc);
PERFORM pg_temp.receive(iv, 375000, 'upi', 'UPI 4421 0987 2231', pg_temp.t(11, '12:40'), acc, 'Advance');
dsp := pg_temp.mkdispatch(o, '[["CAS-2",6],["SPL-15",4]]', 'Surat Roadlines', 'GJ05 TT 1182', 'SRL/42410', pg_temp.t(8, '10:00'), bh);
PERFORM pg_temp.dmove(dsp, 'in_transit', pg_temp.t(7, '10:30'), bh);
PERFORM pg_temp.dmove(dsp, 'delivered', pg_temp.t(7, '14:30'), 'site@sheetalam.demo');
PERFORM pg_temp.dmove(dsp, 'pod_uploaded', pg_temp.t(7, '14:45'), 'site@sheetalam.demo', 'pod-smile.jpg', 'Dr. Mehul Shah');
PERFORM pg_temp.omove(o, 'delivered', pg_temp.t(7, '14:45'), bh);
END $$;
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
UPDATE amc_visit_schedule SET scheduled_date = pg_temp.d(3) WHERE amc_contract_id = amc2 AND visit_number = 3;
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
c := pg_temp.mkcomplaint('AHU-3 tripping on overload',
'AHU-3 (tablet compression) trips 2–3 times a day since Monday. Production is running with the door closed.', 'breakdown', 'high',
'aaroha', 'aaroha', pg_temp.proj('p4'), amc1, pg_temp.t(3, '09:40'), pm);
PERFORM pg_temp.kassign(c, ravi, pg_temp.t(3, '09:55'), pm);
PERFORM pg_temp.kmove(c, 'in_progress', pg_temp.t(3, '11:30'), ravi, 'Started work');
PERFORM pg_temp.visit(ravi, 2, '10:15', 180, 'breakdown_response', 'FOLLOWUP', pg_temp.proj('p4'), NULL, NULL, pg_temp.contact('aaroha'), 'Aaroha Life Sciences, Ankleshwar',
'Motor drawing 14.8 A against 12.5 A rated. Belt over-tensioned and fine filter choked. Belt re-tensioned, filter to be replaced — spare ordered.');
INSERT INTO activity (tenant_id, entity_type, entity_id, type, actor_id, content, created_at)
VALUES (pg_temp.tid(), 'complaint', c, 'note', pg_temp.u(ravi), jsonb_build_object('note', 'Fine filter for AHU-3 arriving tomorrow; will replace and monitor current for a day.'), pg_temp.t(1, '17:20'));
c := pg_temp.mkcomplaint('OPD room 12 split AC not cooling',
'Doctor reports the room stays at 29 °C. Indoor unit running, outdoor fan not starting.', 'breakdown', 'medium',
'vatsalya', 'vatsalya_eng', NULL, amc2, LEAST(now() - interval '20 minutes', pg_temp.t(0, '09:50')), 'sales@sheetalam.demo');
END $$;
INSERT INTO task (tenant_id, project_id, type, title, description, due_at, priority, is_done, done_at, assignee_id, created_by_id,
source_entity_type, source_entity_id, created_at, updated_at)
SELECT pg_temp.tid(), x.p, 'manual', x.title, x.descr, x.due, x.prio, x.done, CASE WHEN x.done THEN x.due - interval '2 hours' END,
pg_temp.u(x.who), pg_temp.u(x.by), x.src_type, x.src_id, x.created, COALESCE(CASE WHEN x.done THEN x.due - interval '2 hours' END, x.created)
FROM (VALUES
(pg_temp.proj('p3'), 'Call Farida at Orbit — ₹1 Cr promised', 'Promise to pay on RA bill 2. Call a day before and confirm the UTR.',
pg_temp.t(-2, '11:00'), 'high', false, 'accounts@sheetalam.demo', 'owner@sheetalam.demo', 'project', pg_temp.proj('p3'), pg_temp.t(4, '17:00')),
(pg_temp.proj('p2'), 'Get Prism MEP comments on Riverfront Rev-B', 'Duct fabrication can''t start without them. Meet Ar. Kothari in person if not by Friday.',
pg_temp.t(1, '18:00'), 'urgent', false, 'pm@sheetalam.demo', 'owner@sheetalam.demo', 'project', pg_temp.proj('p2'), pg_temp.t(6, '18:00')),
(pg_temp.proj('p1'), 'Panel room handover — Vatsalya', 'Confirm with Kiran Bhatt that the LT panel room is ready so cabling can restart.',
pg_temp.t(-1, '12:00'), 'high', false, 'site@sheetalam.demo', 'pm@sheetalam.demo', 'project', pg_temp.proj('p1'), pg_temp.t(5, '16:10')),
(pg_temp.proj('p5'), 'Hotel Saffron — send two hotel references', NULL,
pg_temp.t(3, '18:00'), 'medium', true, 'amit@sheetalam.demo', 'amit@sheetalam.demo', 'project', pg_temp.proj('p5'), pg_temp.t(3, '17:15')),
(pg_temp.proj('p4'), 'Offer comprehensive AMC to Aaroha', 'DLP ends in 10 months; offer the AMC at the 2nd PM visit.',
pg_temp.t(-60, '11:00'), 'low', false, 'sales@sheetalam.demo', 'owner@sheetalam.demo', 'project', pg_temp.proj('p4'), pg_temp.t(55, '10:00')),
(pg_temp.proj('p1'), 'Book 25 T crane for AHU lifting — floors 5–7', NULL,
pg_temp.t(-4, '10:00'), 'medium', false, 'purchase@sheetalam.demo', 'site@sheetalam.demo', 'project', pg_temp.proj('p1'), pg_temp.t(2, '12:30'))
) AS x(p, title, descr, due, prio, done, who, by, src_type, src_id, created);
UPDATE activity a SET created_at = CASE WHEN a.type = 'task_done' THEN COALESCE(t.done_at, t.created_at) ELSE t.created_at END
FROM task t
WHERE a.tenant_id = pg_temp.tid() AND a.entity_id = t.id AND a.created_at = now();
UPDATE task t SET due_at = w.arrived_at + make_interval(days => COALESCE(ss.sla_days, s.sla_days))
FROM project_stage_work w
JOIN pipeline_stage s ON s.id = w.pipeline_stage_id
LEFT JOIN pipeline_substage ss ON ss.id = w.pipeline_substage_id
WHERE t.tenant_id = pg_temp.tid() AND t.type = 'stage_work' AND t.source_entity_id = w.id
AND COALESCE(ss.sla_days, s.sla_days) IS NOT NULL;
CREATE TEMP TABLE demo_renum (old text, new text, tok text) ON COMMIT DROP;
DO $$
DECLARE kind text; k record; tpl text; r record; n int; pk text; prev text;
BEGIN
FOREACH kind IN ARRAY ARRAY['lead', 'quotation', 'sales_order', 'dispatch', 'invoice', 'purchase_order', 'goods_receipt_note',
'vendor_bill', 'complaint', 'amc'] LOOP
SELECT * INTO k FROM doc_number_kind(kind);
SELECT settings #>> ARRAY['codes', kind] INTO tpl FROM tenant WHERE id = pg_temp.tid();
IF NOT doc_template_ok(tpl) THEN tpl := k.default_template; END IF;
prev := NULL; n := 0;
FOR r IN EXECUTE format(
'SELECT id, %1$I AS num, COALESCE(%2$s, (created_at AT TIME ZONE ''Asia/Kolkata'')::date) AS d FROM %3$I
WHERE tenant_id = $1 ORDER BY 3, created_at, id',
k.num_col, CASE WHEN COALESCE(k.date_col, '') <> '' THEN quote_ident(k.date_col) ELSE 'NULL::date' END, k.tbl)
USING pg_temp.tid() LOOP
pk := render_doc_number(tpl, NULL, r.d);
IF pk IS DISTINCT FROM prev THEN n := 0; prev := pk; END IF;
n := n + 1;
INSERT INTO demo_renum VALUES (r.num, render_doc_number(tpl, n, r.d), '⟦' || kind || ':' || r.id || '⟧');
EXECUTE format('UPDATE %I SET %I = $1 WHERE id = $2', k.tbl, k.num_col) USING '⟦' || kind || ':' || r.id || '⟧', r.id;
END LOOP;
FOR r IN EXECUTE format('SELECT id, %1$I AS num FROM %2$I WHERE tenant_id = $1', k.num_col, k.tbl) USING pg_temp.tid() LOOP
EXECUTE format('UPDATE %I SET %I = $1 WHERE id = $2', k.tbl, k.num_col) USING (SELECT new FROM demo_renum WHERE tok = r.num), r.id;
END LOOP;
END LOOP;
END $$;
DELETE FROM doc_counter WHERE tenant_id = pg_temp.tid();
DO $$
DECLARE r record;
BEGIN
FOR r IN SELECT * FROM demo_renum WHERE old <> new LOOP
UPDATE activity SET content = replace(content::text, r.old, r.tok)::jsonb WHERE tenant_id = pg_temp.tid() AND content::text LIKE '%' || r.old || '%';
UPDATE notification SET title = replace(title, r.old, r.tok), body = replace(body, r.old, r.tok)
WHERE tenant_id = pg_temp.tid() AND (title LIKE '%' || r.old || '%' OR body LIKE '%' || r.old || '%');
UPDATE task SET title = replace(title, r.old, r.tok) WHERE tenant_id = pg_temp.tid() AND title LIKE '%' || r.old || '%';
UPDATE sales_order_stage_history SET remark = replace(remark, r.old, r.tok) WHERE tenant_id = pg_temp.tid() AND remark LIKE '%' || r.old || '%';
UPDATE project_stage_history SET remark = replace(remark, r.old, r.tok) WHERE tenant_id = pg_temp.tid() AND remark LIKE '%' || r.old || '%';
UPDATE lead_stage_history SET remark = replace(remark, r.old, r.tok) WHERE tenant_id = pg_temp.tid() AND remark LIKE '%' || r.old || '%';
END LOOP;
FOR r IN SELECT * FROM demo_renum WHERE old <> new LOOP
UPDATE activity SET content = replace(content::text, r.tok, r.new)::jsonb WHERE tenant_id = pg_temp.tid() AND content::text LIKE '%' || r.tok || '%';
UPDATE notification SET title = replace(title, r.tok, r.new), body = replace(body, r.tok, r.new)
WHERE tenant_id = pg_temp.tid() AND (title LIKE '%' || r.tok || '%' OR body LIKE '%' || r.tok || '%');
UPDATE task SET title = replace(title, r.tok, r.new) WHERE tenant_id = pg_temp.tid() AND title LIKE '%' || r.tok || '%';
UPDATE sales_order_stage_history SET remark = replace(remark, r.tok, r.new) WHERE tenant_id = pg_temp.tid() AND remark LIKE '%' || r.tok || '%';
UPDATE project_stage_history SET remark = replace(remark, r.tok, r.new) WHERE tenant_id = pg_temp.tid() AND remark LIKE '%' || r.tok || '%';
UPDATE lead_stage_history SET remark = replace(remark, r.tok, r.new) WHERE tenant_id = pg_temp.tid() AND remark LIKE '%' || r.tok || '%';
END LOOP;
END $$;
UPDATE notification SET is_read = created_at < now() - interval '3 days',
read_at = CASE WHEN created_at < now() - interval '3 days' THEN created_at + interval '2 hours' END
WHERE tenant_id = pg_temp.tid();
DELETE FROM alert_delivery WHERE tenant_id = pg_temp.tid();
ALTER TABLE project_stage_event ENABLE TRIGGER trg_stage_event_immutable;
DO $$
DECLARE bad text;
BEGIN
SELECT string_agg(x, ', ') INTO bad FROM (
SELECT 'activity' x FROM activity WHERE tenant_id = pg_temp.tid() AND created_at = now() HAVING count(*) > 0
UNION ALL SELECT 'project_stage_event' FROM project_stage_event WHERE tenant_id = pg_temp.tid() AND (created_at = now() OR occurred_at > now()) HAVING count(*) > 0
UNION ALL SELECT 'project_stage_work' FROM project_stage_work WHERE tenant_id = pg_temp.tid() AND now() IN (created_at, arrived_at, updated_at) HAVING count(*) > 0
UNION ALL SELECT 'task' FROM task WHERE tenant_id = pg_temp.tid() AND created_at = now() HAVING count(*) > 0
UNION ALL SELECT 'notification' FROM notification WHERE tenant_id = pg_temp.tid() AND created_at = now() HAVING count(*) > 0
UNION ALL SELECT 'stock_movement' FROM stock_movement WHERE tenant_id = pg_temp.tid() AND created_at = now() HAVING count(*) > 0
UNION ALL SELECT 'numbers' FROM demo_renum WHERE new IS NULL HAVING count(*) > 0
) z;
IF bad IS NOT NULL THEN RAISE WARNING 'Demo seed left rows dated now or unnumbered in: %', bad; END IF;
END $$;
SELECT 'Demo company ready' AS done,
(SELECT count(*) FROM project WHERE tenant_id = pg_temp.tid()) AS projects,
(SELECT count(*) FROM lead WHERE tenant_id = pg_temp.tid()) AS leads,
(SELECT count(*) FROM project_stage_event WHERE tenant_id = pg_temp.tid()) AS stage_events,
(SELECT count(*) FROM invoice WHERE tenant_id = pg_temp.tid()) AS invoices;