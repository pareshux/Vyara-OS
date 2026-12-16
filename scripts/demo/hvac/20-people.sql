-- Capability: Platform (demo data) — ARCH-008
-- The demo company's team (one login per role), their reporting lines and
-- vehicles. Logins are created the way Supabase Auth stores them, so the
-- normal sign-in works. Skips anyone who already exists.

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

  -- Who reports to whom (used by reminders and escalation).
  UPDATE user_profile SET reports_to = kavita WHERE id = pg_temp.u('amit@sheetalam.demo');
  UPDATE user_profile SET reports_to = sanjay WHERE id IN (pg_temp.u('site@sheetalam.demo'), pg_temp.u('purchase@sheetalam.demo'), pg_temp.u('service@sheetalam.demo'), pg_temp.u('design@sheetalam.demo'));
  UPDATE user_profile SET reports_to = owner  WHERE id IN (kavita, sanjay, pg_temp.u('accounts@sheetalam.demo'));

  -- Bikes for the two people who travel most, on the company's km rates.
  INSERT INTO vehicle (tenant_id, vehicle_number, vehicle_type_id, fuel_type_id, ownership, assigned_user_id, make_model, created_by, created_at)
  SELECT pg_temp.tid(), x.num, (SELECT id FROM vehicle_type WHERE tenant_id = pg_temp.tid() AND code = 'BIKE'),
         (SELECT id FROM fuel_type WHERE tenant_id = pg_temp.tid() AND code = 'PETROL'), 'personal', pg_temp.u(x.em), x.mm, owner, now() - interval '200 days'
    FROM (VALUES ('GJ05 KL 4821', 'amit@sheetalam.demo', 'Honda Shine'),
                 ('GJ05 MN 7310', 'site@sheetalam.demo', 'Hero Splendor+')) AS x(num, em, mm);
  INSERT INTO vehicle_assignment_history (tenant_id, vehicle_id, user_id, assigned_at, assigned_by, reason)
  SELECT pg_temp.tid(), id, assigned_user_id, now() - interval '200 days', owner, 'Own vehicle'
    FROM vehicle WHERE tenant_id = pg_temp.tid();
END $$;

-- No dealers in this demo.
UPDATE tenant_feature SET is_enabled = false WHERE tenant_id = pg_temp.tid() AND code = 'enable_dealer_portal';
