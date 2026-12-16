DO $$ BEGIN IF EXISTS (SELECT 1 FROM tenant WHERE slug='hvac-demo') OR EXISTS (SELECT 1 FROM auth.users WHERE email LIKE '%@sheetalam.demo') THEN RAISE EXCEPTION 'hvac-demo already exists'; END IF; END $$;
INSERT INTO tenant (id, name, slug, plan, is_active, settings) VALUES ('d137e0c1-63fd-47b2-a8e4-ba346b1d614d', 'Sheetalam Climate Systems Pvt Ltd', 'hvac-demo', 'pilot', true, '{"codes": {}, "field": {"working_hours": {"end_ist": 19, "start_ist": 9}, "auto_approve_threshold_rupees": 500}, "company": {"city": "Surat", "name": "Sheetalam Climate Systems Pvt Ltd", "state": "Gujarat", "state_code": "24"}}'::jsonb);
CREATE TEMP TABLE demo_cfg (k text PRIMARY KEY, v text) ON COMMIT DROP;
INSERT INTO demo_cfg VALUES ('tenant_id', 'd137e0c1-63fd-47b2-a8e4-ba346b1d614d');
INSERT INTO department (tenant_id, key, name, sort_order, is_active, menu, can_bill) SELECT 'd137e0c1-63fd-47b2-a8e4-ba346b1d614d', k, n, s, a, CASE WHEN m IS NULL THEN NULL ELSE ARRAY(SELECT jsonb_array_elements_text(m::jsonb)) END, b FROM (VALUES
('management', 'Management', 10, true, '["/owner", "/leads", "/firms", "/dealers", "/projects", "/quotes", "/orders", "/procurement", "/inventory", "/warehouses", "/dispatches", "/field", "/field/team/attendance", "/complaints", "/amc", "/invoices", "/collections", "/finance", "/approvals", "/admin"]', false),
('projects', 'Projects', 20, true, '["/leads", "/firms", "/dealers", "/projects", "/quotes", "/orders", "/procurement", "/inventory", "/dispatches", "/field", "/field/team/attendance", "/approvals"]', false),
('field_sales', 'Field sales', 30, true, '["/leads", "/firms", "/dealers", "/projects", "/quotes", "/field", "/complaints"]', false),
('procurement', 'Procurement', 40, true, '["/dealers", "/procurement", "/inventory", "/warehouses", "/dispatches", "/approvals"]', false),
('accounts', 'Accounts', 50, true, '["/firms", "/dealers", "/orders", "/procurement", "/invoices", "/collections", "/finance", "/approvals"]', true),
('service', 'Service', 60, true, '["/dealers", "/projects", "/field", "/complaints", "/amc"]', false),
('design', 'Design & estimation', 70, true, '["/leads", "/firms", "/projects", "/quotes"]', false)) x(k,n,s,a,m,b);
INSERT INTO tenant_feature (tenant_id, code, is_enabled) SELECT 'd137e0c1-63fd-47b2-a8e4-ba346b1d614d', * FROM (VALUES
('enable_field_sales', true),
('enable_dealer_portal', true),
('enable_collections', true),
('enable_tally_sync', true),
('enable_ai_surfaces', true),
('enable_inventory', true),
('enable_warehouse', true),
('enable_dispatches', true),
('enable_finance', true),
('enable_daily_digest', true),
('enable_whatsapp_reminders', false)) x(code, is_enabled);
INSERT INTO warehouse (tenant_id, code, name, type, city, state, is_active) SELECT 'd137e0c1-63fd-47b2-a8e4-ba346b1d614d', * FROM (VALUES
('MAIN', 'Main store', 'own_plant', 'Surat', 'Gujarat', true)) x(code, name, type, city, state, is_active);
INSERT INTO tax_rate (tenant_id, code, label, rate_pct, is_default, sort_order, is_active) SELECT 'd137e0c1-63fd-47b2-a8e4-ba346b1d614d', * FROM (VALUES
('GST_0', 'GST 0% (nil / exempt)', 0.0, false, 10, true),
('GST_5', 'GST 5%', 5.0, false, 20, true),
('GST_18', 'GST 18%', 18.0, true, 30, true),
('GST_40', 'GST 40%', 40.0, false, 40, true)) x(code, label, rate_pct, is_default, sort_order, is_active);
INSERT INTO payment_term (tenant_id, code, label, days, is_default, sort_order, is_active) SELECT 'd137e0c1-63fd-47b2-a8e4-ba346b1d614d', * FROM (VALUES
('ADVANCE', 'Advance', 0, false, 10, true),
('NET_15', 'Net 15', 15, false, 20, true),
('NET_30', 'Net 30', 30, true, 30, true),
('NET_45', 'Net 45', 45, false, 40, true),
('NET_60', 'Net 60', 60, false, 50, true)) x(code, label, days, is_default, sort_order, is_active);
INSERT INTO lead_source (tenant_id, code, label, is_active, sort_order) SELECT 'd137e0c1-63fd-47b2-a8e4-ba346b1d614d', * FROM (VALUES
('referral', 'Referral', true, 10),
('consultant', 'Consultant / architect', true, 20),
('builder', 'Builder / developer', true, 30),
('repeat', 'Existing customer', true, 40),
('website', 'Website', true, 50),
('online', 'IndiaMART / online', true, 60),
('exhibition', 'Exhibition', true, 70),
('cold_call', 'Cold call', true, 80),
('tender', 'Tender', true, 90)) x(code, label, is_active, sort_order);
INSERT INTO lead_loss_reason (tenant_id, code, label, is_active, sort_order) SELECT 'd137e0c1-63fd-47b2-a8e4-ba346b1d614d', * FROM (VALUES
('price', 'Price — competitor cheaper', true, 10),
('competitor_won', 'Competitor won the deal', true, 20),
('budget', 'Budget dropped or deferred', true, 30),
('timeline', 'Our timeline didn’t suit', true, 40),
('spec', 'Specification not met', true, 50),
('scope_changed', 'Scope changed / project cancelled', true, 60),
('no_response', 'Lead went silent', true, 70),
('other', 'Other', true, 80)) x(code, label, is_active, sort_order);
INSERT INTO visit_outcome (tenant_id, code, label, is_positive, requires_followup, sort_order, is_active) SELECT 'd137e0c1-63fd-47b2-a8e4-ba346b1d614d', * FROM (VALUES
('POSITIVE', 'Positive — proceed', true, false, 10, true),
('FOLLOWUP', 'Follow-up needed', false, true, 20, true),
('QUOTE', 'Quote requested', true, true, 30, true),
('WON', 'Order won / verbal commit', true, false, 40, true),
('LOST', 'Lost / no interest', false, false, 50, true),
('SURVEY_DONE', 'Site survey done', true, true, 60, true)) x(code, label, is_positive, requires_followup, sort_order, is_active);
INSERT INTO vehicle_type (tenant_id, code, label, sort_order, is_active) SELECT 'd137e0c1-63fd-47b2-a8e4-ba346b1d614d', * FROM (VALUES
('BIKE', 'Bike / Scooter', 10, true),
('CAR', 'Car', 20, true)) x(code, label, sort_order, is_active);
INSERT INTO fuel_type (tenant_id, code, label, sort_order, is_active) SELECT 'd137e0c1-63fd-47b2-a8e4-ba346b1d614d', * FROM (VALUES
('PETROL', 'Petrol', 10, true),
('DIESEL', 'Diesel', 20, true),
('CNG', 'CNG', 30, true),
('EV', 'Electric', 40, true)) x(code, label, sort_order, is_active);
INSERT INTO product_unit (tenant_id, code, sort_order, is_active) SELECT 'd137e0c1-63fd-47b2-a8e4-ba346b1d614d', * FROM (VALUES
('nos', 10, true),
('set', 20, true),
('mtr', 30, true),
('rmt', 40, true),
('sqm', 50, true),
('kg', 60, true),
('ltr', 70, true),
('TR', 80, true),
('lot', 90, true)) x(code, sort_order, is_active);
INSERT INTO vehicle_reimbursement_rate (tenant_id, vehicle_type_id, fuel_type_id, rate_per_km, effective_from, notes) SELECT 'd137e0c1-63fd-47b2-a8e4-ba346b1d614d', (SELECT id FROM vehicle_type WHERE tenant_id='d137e0c1-63fd-47b2-a8e4-ba346b1d614d' AND code=v), (SELECT id FROM fuel_type WHERE tenant_id='d137e0c1-63fd-47b2-a8e4-ba346b1d614d' AND code=f), r, current_date, n FROM (VALUES
('BIKE', 'PETROL', 3.5, 'Starter pack — change in Settings → Km rates'),
('BIKE', 'EV', 1.5, 'Starter pack — change in Settings → Km rates'),
('CAR', 'PETROL', 9.0, 'Starter pack — change in Settings → Km rates'),
('CAR', 'DIESEL', 8.0, 'Starter pack — change in Settings → Km rates'),
('CAR', 'CNG', 6.0, 'Starter pack — change in Settings → Km rates'),
('CAR', 'EV', 3.0, 'Starter pack — change in Settings → Km rates')) x(v,f,r,n);
INSERT INTO approval_policy (tenant_id, entity_type, name, min_amount, max_amount, mode, require_all_parallel, active, notes) SELECT 'd137e0c1-63fd-47b2-a8e4-ba346b1d614d', e, n, mi::numeric, ma::numeric, mo, r, a, no FROM (VALUES
('expense', 'Expense ₹2k–₹9,999 (manager)', 2000.0, 9999.99, 'sequential', true, true, 'Starter pack'),
('expense', 'Expense ₹10k and above (manager → owner)', 10000.0, NULL, 'sequential', true, true, 'Starter pack'),
('purchase_order', 'PO ₹50k–₹5L (manager)', 50000.0, 500000.0, 'sequential', true, true, 'Starter pack'),
('purchase_order', 'PO ₹5L–₹25L (manager → owner)', 500000.01, 2500000.0, 'sequential', true, true, 'Starter pack'),
('purchase_order', 'PO over ₹25L (owner)', 2500000.01, NULL, 'sequential', true, true, 'Starter pack'),
('purchase_requisition', 'Requisition ₹50k–₹5L (manager)', 50000.0, 500000.0, 'sequential', true, true, 'Starter pack'),
('purchase_requisition', 'Requisition ₹5L–₹25L (manager → owner)', 500000.01, 2500000.0, 'sequential', true, true, 'Starter pack'),
('purchase_requisition', 'Requisition over ₹25L (owner)', 2500000.01, NULL, 'sequential', true, true, 'Starter pack'),
('vendor_bill', 'Vendor bill ₹50k–₹5L (manager)', 50000.0, 500000.0, 'sequential', true, true, 'Starter pack'),
('vendor_bill', 'Vendor bill ₹5L–₹25L (manager → owner)', 500000.01, 2500000.0, 'sequential', true, true, 'Starter pack'),
('vendor_bill', 'Vendor bill over ₹25L (owner)', 2500000.01, NULL, 'sequential', true, true, 'Starter pack')) x(e,n,mi,ma,mo,r,a,no);
INSERT INTO approval_policy_step (tenant_id, policy_id, step_order, approver_via, approver_role, label) SELECT 'd137e0c1-63fd-47b2-a8e4-ba346b1d614d', (SELECT id FROM approval_policy WHERE tenant_id='d137e0c1-63fd-47b2-a8e4-ba346b1d614d' AND name=p), o, v, r, l FROM (VALUES
('PO ₹50k–₹5L (manager)', 1, 'role', 'manager', 'Manager'),
('PO ₹5L–₹25L (manager → owner)', 2, 'role', 'admin', 'Owner'),
('PO ₹5L–₹25L (manager → owner)', 1, 'role', 'manager', 'Manager'),
('PO over ₹25L (owner)', 1, 'role', 'admin', 'Owner'),
('Requisition ₹50k–₹5L (manager)', 1, 'role', 'manager', 'Manager'),
('Requisition ₹5L–₹25L (manager → owner)', 2, 'role', 'admin', 'Owner'),
('Requisition ₹5L–₹25L (manager → owner)', 1, 'role', 'manager', 'Manager'),
('Requisition over ₹25L (owner)', 1, 'role', 'admin', 'Owner'),
('Vendor bill ₹50k–₹5L (manager)', 1, 'role', 'manager', 'Manager'),
('Vendor bill ₹5L–₹25L (manager → owner)', 2, 'role', 'admin', 'Owner'),
('Vendor bill ₹5L–₹25L (manager → owner)', 1, 'role', 'manager', 'Manager'),
('Vendor bill over ₹25L (owner)', 1, 'role', 'admin', 'Owner'),
('Expense ₹2k–₹9,999 (manager)', 1, 'role', 'manager', 'Manager'),
('Expense ₹10k and above (manager → owner)', 2, 'role', 'admin', 'Owner'),
('Expense ₹10k and above (manager → owner)', 1, 'role', 'manager', 'Manager')) x(p,o,v,r,l);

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
SELECT pg_temp.mkuser('owner@sheetalam.demo', 'Rajesh Patel', 'admin', NULL, 'Managing Director', '+91 98250 40001');
INSERT INTO pipeline (tenant_id, key, name, sort_order, is_active, created_by, updated_by) SELECT 'd137e0c1-63fd-47b2-a8e4-ba346b1d614d', k, n, s, a, pg_temp.u('owner@sheetalam.demo'), pg_temp.u('owner@sheetalam.demo') FROM (VALUES
('projects', 'Projects — large / central plant', 10, true),
('small_jobs', 'Small jobs — split, cassette, VRF', 20, true)) x(k,n,s,a);
INSERT INTO pipeline_stage (tenant_id, segment, stage_key, label, order_index, color, is_paving_stage, is_terminal, sla_days, is_active, substages_in_order, substage_rule, default_mode, default_department, starts_won_projects) SELECT 'd137e0c1-63fd-47b2-a8e4-ba346b1d614d', segment, stage_key, label, order_index, color, is_paving_stage, is_terminal, sla_days::int, is_active, substages_in_order, substage_rule, default_mode, default_department, starts_won_projects FROM (VALUES
('projects', 'enquiry', 'Enquiry', 1, '#94a3b8', false, false, 2, true, false, 'remind', 'department', 'field_sales', false),
('projects', 'site_survey', 'Site survey', 2, '#94a3b8', false, false, 5, true, false, 'remind', 'department', 'field_sales', false),
('projects', 'heat_load_design', 'Heat load & system design', 3, '#94a3b8', false, false, 7, true, true, 'remind', 'department', 'design', false),
('projects', 'boq_costing', 'BOQ & costing', 4, '#94a3b8', false, false, 5, true, false, 'remind', 'department', 'design', false),
('projects', 'quotation', 'Quotation submitted', 5, '#94a3b8', false, false, 7, true, false, 'remind', 'department', 'field_sales', false),
('projects', 'negotiation', 'Negotiation & clarification', 6, '#94a3b8', false, false, 14, true, false, 'remind', 'department', 'field_sales', false),
('projects', 'order_won', 'Order / LOI received', 7, '#94a3b8', false, false, 7, true, false, 'block', 'department', 'projects', true),
('projects', 'shop_drawings', 'Shop drawings & approval', 8, '#94a3b8', false, false, 21, true, false, 'block', 'department', 'design', false),
('projects', 'material_approvals', 'Material approvals (makes)', 9, '#94a3b8', false, false, 14, true, false, 'remind', 'department', 'projects', false),
('projects', 'procurement', 'Procurement', 10, '#94a3b8', false, false, 30, true, false, 'remind', 'department', 'procurement', false),
('projects', 'material_at_site', 'Material at site', 11, '#94a3b8', false, false, 21, true, false, 'remind', 'department', 'projects', false),
('projects', 'installation', 'Installation', 12, '#94a3b8', false, false, 45, true, false, 'block', 'department', 'projects', false),
('projects', 'testing', 'Testing', 13, '#94a3b8', false, false, 10, true, true, 'remind', 'department', 'projects', false),
('projects', 'commissioning', 'Commissioning & TAB', 14, '#94a3b8', false, false, 10, true, false, 'block', 'department', 'projects', false),
('projects', 'handover', 'Handover', 15, '#94a3b8', false, false, 7, true, false, 'block', 'department', 'projects', false),
('projects', 'dlp', 'Defect liability period', 16, '#94a3b8', false, true, NULL, true, false, 'remind', 'department', 'service', false),
('projects', 'lost', 'Lost', 17, '#94a3b8', false, true, NULL, true, false, 'remind', 'project_owner', NULL, false),
('small_jobs', 'enquiry', 'Enquiry', 1, '#94a3b8', false, false, 2, true, false, 'remind', 'department', 'field_sales', false),
('small_jobs', 'site_survey', 'Site survey', 2, '#94a3b8', false, false, 3, true, false, 'remind', 'department', 'field_sales', false),
('small_jobs', 'quotation', 'Quotation', 3, '#94a3b8', false, false, 7, true, false, 'remind', 'department', 'field_sales', false),
('small_jobs', 'order_won', 'Order won', 4, '#94a3b8', false, false, NULL, true, false, 'remind', 'department', 'projects', true),
('small_jobs', 'installation', 'Installation', 5, '#94a3b8', false, false, 7, true, false, 'remind', 'department', 'projects', false),
('small_jobs', 'handover', 'Handover', 6, '#94a3b8', false, true, NULL, true, false, 'remind', 'department', 'projects', false),
('small_jobs', 'lost', 'Lost', 7, '#94a3b8', false, true, NULL, true, false, 'remind', 'project_owner', NULL, false)) x(segment, stage_key, label, order_index, color, is_paving_stage, is_terminal, sla_days, is_active, substages_in_order, substage_rule, default_mode, default_department, starts_won_projects);
INSERT INTO pipeline_substage (tenant_id, pipeline_stage_id, substage_key, label, order_index, color, is_watch_stage, is_active, is_auto, default_mode, default_department) SELECT 'd137e0c1-63fd-47b2-a8e4-ba346b1d614d', (SELECT id FROM pipeline_stage WHERE tenant_id='d137e0c1-63fd-47b2-a8e4-ba346b1d614d' AND segment=g AND stage_key=k), sk, l, o, c, w, a, au, m, dd FROM (VALUES
('projects', 'site_survey', 'site_visit', 'Site visit & measurements', 1, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'site_survey', 'client_brief', 'Client requirements noted', 2, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'heat_load_design', 'heat_load', 'Heat load calculation', 1, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'heat_load_design', 'system_selection', 'System & equipment selection', 2, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'heat_load_design', 'schematic', 'Schematic layout', 3, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'boq_costing', 'boq', 'BOQ prepared', 1, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'boq_costing', 'vendor_rates', 'OEM / vendor rates', 2, '#94a3b8', false, true, false, 'department', 'procurement'),
('projects', 'boq_costing', 'costing', 'Costing & margin sign-off', 3, '#94a3b8', false, true, false, 'department', 'management'),
('projects', 'negotiation', 'tech_clarification', 'Technical clarification with consultant', 1, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'negotiation', 'commercial', 'Commercial negotiation', 2, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'negotiation', 'revised_offer', 'Revised offer sent', 3, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'order_won', 'po_received', 'PO / LOI received', 1, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'order_won', 'advance', 'Advance received', 2, '#94a3b8', false, true, false, 'department', 'accounts'),
('projects', 'order_won', 'kickoff', 'Kick-off meeting & site team named', 3, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'shop_drawings', 'duct_layout', 'Ducting layout', 1, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'shop_drawings', 'piping_layout', 'Chilled-water piping layout', 2, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'shop_drawings', 'plant_room', 'Plant room & equipment layout', 3, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'shop_drawings', 'consultant_approval', 'Consultant / client approval', 4, '#94a3b8', false, true, false, 'department', 'projects'),
('projects', 'material_approvals', 'equipment_makes', 'Chiller / AHU make approval', 1, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'material_approvals', 'duct_insulation_samples', 'Ducting & insulation samples', 2, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'material_approvals', 'pipes_valves', 'Pipes, valves & fittings', 3, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'material_approvals', 'bms_controls', 'BMS / controls', 4, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'procurement', 'chiller_order', 'Chillers ordered (long lead)', 1, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'procurement', 'ahu_order', 'AHUs & FCUs ordered', 2, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'procurement', 'duct_fabrication', 'Duct fabrication', 3, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'procurement', 'pipe_insulation_order', 'Pipes, valves & insulation ordered', 4, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'material_at_site', 'equipment_delivered', 'Chillers, AHUs & pumps delivered', 1, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'material_at_site', 'bulk_delivered', 'Ducting, pipes & insulation delivered', 2, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'material_at_site', 'site_inspection', 'Material inspection at site', 3, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'installation', 'ducting', 'Ducting & supports', 1, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'installation', 'piping', 'Chilled & condenser water piping', 2, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'installation', 'equipment_setting', 'Chiller, AHU, pump & cooling tower setting', 3, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'installation', 'cabling', 'Power & control cabling', 4, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'installation', 'insulation', 'Insulation', 5, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'testing', 'duct_leak_test', 'Duct leak test', 1, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'testing', 'hydro_test', 'Hydro pressure test', 2, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'testing', 'flushing', 'Flushing & cleaning', 3, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'commissioning', 'oem_startup', 'OEM start-up (chillers)', 1, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'commissioning', 'air_balancing', 'Air balancing', 2, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'commissioning', 'water_balancing', 'Water balancing', 3, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'commissioning', 'bms_integration', 'BMS integration', 4, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'commissioning', 'trial_run', 'Performance trial run', 5, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'handover', 'snag_list', 'Snag list closed', 1, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'handover', 'as_built', 'As-built drawings', 2, '#94a3b8', false, true, false, 'department', 'design'),
('projects', 'handover', 'om_manuals', 'O&M manuals & warranties', 3, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'handover', 'training', 'Client operator training', 4, '#94a3b8', false, true, false, 'stage', NULL),
('projects', 'handover', 'handover_certificate', 'Handover certificate signed', 5, '#94a3b8', false, true, false, 'stage', NULL),
('small_jobs', 'installation', 'units_delivered', 'Units delivered', 1, '#94a3b8', false, true, false, 'stage', NULL),
('small_jobs', 'installation', 'install', 'Indoor & outdoor units installed', 2, '#94a3b8', false, true, false, 'stage', NULL),
('small_jobs', 'installation', 'gas_charging', 'Piping, gas charging & testing', 3, '#94a3b8', false, true, false, 'stage', NULL)) x(g,k,sk,l,o,c,w,a,au,m,dd);
INSERT INTO gate_requirement (tenant_id, pipeline_stage_id, required_document_type, required_field_name, label, is_hard, sort_order) SELECT 'd137e0c1-63fd-47b2-a8e4-ba346b1d614d', (SELECT id FROM pipeline_stage WHERE tenant_id='d137e0c1-63fd-47b2-a8e4-ba346b1d614d' AND segment=g AND stage_key=k), d, f, l, h, o FROM (VALUES
('projects', 'quotation', NULL, 'estimated_value', 'Estimated value entered', false, 1),
('projects', 'order_won', NULL, 'won_quote_id', 'Won quote linked', false, 2),
('projects', 'order_won', NULL, 'order_value', 'Order value entered', true, 1),
('projects', 'material_approvals', 'approved_shop_drawings', NULL, 'Approved shop drawings', true, 1),
('projects', 'procurement', 'material_approval_sheet', NULL, 'Material approval sheet', false, 1),
('projects', 'commissioning', 'pressure_test_report', NULL, 'Pressure test report', true, 1),
('projects', 'handover', 'commissioning_report', NULL, 'Testing & commissioning (TAB) report', true, 1),
('projects', 'dlp', 'final_ra_bill', NULL, 'Final bill raised', false, 2),
('projects', 'dlp', 'handover_certificate', NULL, 'Handover certificate', true, 1),
('small_jobs', 'order_won', NULL, 'order_value', 'Order value entered', true, 1)) x(g,k,d,f,l,h,o);
