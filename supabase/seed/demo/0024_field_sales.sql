-- Demo / seed data moved out of supabase/migrations/0024_field_sales.sql (STAB-08, F-02).
-- Needs the Vyara Tiles (a1111111-…) and/or Raj Avinsys demo companies to exist.
-- Applied by scripts/seed-demo.sh; never by migrations.

-- SEED DATA (Vyara tenant)
-- ═══════════════════════════════════════════════════════════════════════════════

-- ─── visit_purpose ────────────────────────────────────────────────────────────
INSERT INTO visit_purpose (id, tenant_id, code, label, sort_order) VALUES
  ('ad000000-0000-0000-0000-000000000001'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'INTRO',    'Introduction / cold call', 10),
  ('ad000000-0000-0000-0000-000000000002'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'SITE',     'Site survey',              20),
  ('ad000000-0000-0000-0000-000000000003'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'DEMO',     'Product demo / showroom',  30),
  ('ad000000-0000-0000-0000-000000000004'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'NEGO',     'Negotiation / commercial', 40),
  ('ad000000-0000-0000-0000-000000000005'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'COLL',     'Collection follow-up',     50),
  ('ad000000-0000-0000-0000-000000000006'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'SVC',      'Service / complaint',      60);


-- ─── visit_outcome ────────────────────────────────────────────────────────────
INSERT INTO visit_outcome (id, tenant_id, code, label, is_positive, requires_followup, sort_order) VALUES
  ('ae000000-0000-0000-0000-000000000001'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'POSITIVE', 'Positive — proceed',      true,  false, 10),
  ('ae000000-0000-0000-0000-000000000002'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'FOLLOWUP', 'Follow-up needed',        false, true,  20),
  ('ae000000-0000-0000-0000-000000000003'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'SAMPLE',   'Sample requested',        true,  true,  30),
  ('ae000000-0000-0000-0000-000000000004'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'QUOTE',    'Quote requested',         true,  true,  40),
  ('ae000000-0000-0000-0000-000000000005'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'WON',      'Order won / verbal commit', true, false, 50),
  ('ae000000-0000-0000-0000-000000000006'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'LOST',     'Lost / no interest',      false, false, 60);


-- ─── vehicle_type ─────────────────────────────────────────────────────────────
INSERT INTO vehicle_type (id, tenant_id, code, label, sort_order) VALUES
  ('af000000-0000-0000-0000-000000000001'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'BIKE',   'Bike / Scooter',     10),
  ('af000000-0000-0000-0000-000000000002'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'CAR',    'Car',                20),
  ('af000000-0000-0000-0000-000000000003'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'AUTO',   'Auto rickshaw',      30),
  ('af000000-0000-0000-0000-000000000004'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'PICKUP', 'Pickup / small truck', 40),
  ('af000000-0000-0000-0000-000000000005'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'VAN',    'Van',                50);


-- ─── fuel_type ────────────────────────────────────────────────────────────────
INSERT INTO fuel_type (id, tenant_id, code, label, sort_order) VALUES
  ('b0000000-0000-0000-0000-000000000001'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'PETROL', 'Petrol',     10),
  ('b0000000-0000-0000-0000-000000000002'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'DIESEL', 'Diesel',     20),
  ('b0000000-0000-0000-0000-000000000003'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'CNG',    'CNG',        30),
  ('b0000000-0000-0000-0000-000000000004'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'EV',     'Electric',   40),
  ('b0000000-0000-0000-0000-000000000005'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'HYBRID', 'Hybrid',     50);


-- ─── vehicle_reimbursement_rate (current matrix) ──────────────────────────────
-- Rates picked as plausible mid-2026 India defaults. Tenant edits via /admin.
INSERT INTO vehicle_reimbursement_rate
  (id, tenant_id, vehicle_type_id, fuel_type_id, rate_per_km) VALUES
  -- Bike
  ('b1000000-0000-0000-0000-000000000001'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'af000000-0000-0000-0000-000000000001'::uuid, 'b0000000-0000-0000-0000-000000000001'::uuid, 4.50),  -- bike + petrol
  ('b1000000-0000-0000-0000-000000000002'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'af000000-0000-0000-0000-000000000001'::uuid, 'b0000000-0000-0000-0000-000000000004'::uuid, 2.50),  -- bike + EV
  -- Car
  ('b1000000-0000-0000-0000-000000000003'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'af000000-0000-0000-0000-000000000002'::uuid, 'b0000000-0000-0000-0000-000000000001'::uuid, 10.00), -- car + petrol
  ('b1000000-0000-0000-0000-000000000004'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'af000000-0000-0000-0000-000000000002'::uuid, 'b0000000-0000-0000-0000-000000000002'::uuid,  8.50), -- car + diesel
  ('b1000000-0000-0000-0000-000000000005'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'af000000-0000-0000-0000-000000000002'::uuid, 'b0000000-0000-0000-0000-000000000003'::uuid,  6.50), -- car + CNG
  ('b1000000-0000-0000-0000-000000000006'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'af000000-0000-0000-0000-000000000002'::uuid, 'b0000000-0000-0000-0000-000000000004'::uuid,  4.00), -- car + EV
  ('b1000000-0000-0000-0000-000000000007'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'af000000-0000-0000-0000-000000000002'::uuid, 'b0000000-0000-0000-0000-000000000005'::uuid,  7.00), -- car + hybrid
  -- Auto
  ('b1000000-0000-0000-0000-000000000008'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'af000000-0000-0000-0000-000000000003'::uuid, 'b0000000-0000-0000-0000-000000000003'::uuid,  5.50), -- auto + CNG
  -- Pickup / Van
  ('b1000000-0000-0000-0000-000000000009'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'af000000-0000-0000-0000-000000000004'::uuid, 'b0000000-0000-0000-0000-000000000002'::uuid, 12.00), -- pickup + diesel
  ('b1000000-0000-0000-0000-00000000000a'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
   'af000000-0000-0000-0000-000000000005'::uuid, 'b0000000-0000-0000-0000-000000000002'::uuid, 13.00); -- van + diesel


-- ─── vehicle (assigned to existing demo users by name) ───────────────────────
-- Wrapped in a DO block because the user_profile IDs aren't known at write
-- time; we look them up. If users aren't seeded yet (fresh deploys), exit
-- gracefully and the admin seeds vehicles via the UI.
DO $$
DECLARE
  v_tenant       UUID := 'a1111111-1111-1111-1111-111111111111';
  v_priya        UUID;
  v_mehul        UUID;
  v_nisha        UUID;
BEGIN
  SELECT id INTO v_priya FROM user_profile
    WHERE tenant_id = v_tenant AND full_name = 'Priya Shah' LIMIT 1;
  SELECT id INTO v_mehul FROM user_profile
    WHERE tenant_id = v_tenant AND full_name = 'Mehul Vora' LIMIT 1;
  SELECT id INTO v_nisha FROM user_profile
    WHERE tenant_id = v_tenant AND full_name = 'Nisha Kapoor' LIMIT 1;

  IF v_priya IS NULL THEN
    RAISE NOTICE 'Demo users not seeded — skipping vehicle seed.';
    RETURN;
  END IF;

  -- Priya (sales engineer) — petrol bike, matrix rate
  INSERT INTO vehicle
    (id, tenant_id, vehicle_number, vehicle_type_id, fuel_type_id, ownership,
     assigned_user_id, make_model, notes)
  VALUES
    ('b2000000-0000-0000-0000-000000000001'::uuid, v_tenant,
     'GJ-05-AB-1234',
     'af000000-0000-0000-0000-000000000001'::uuid,  -- bike
     'b0000000-0000-0000-0000-000000000001'::uuid,  -- petrol
     'personal', v_priya, 'Honda Activa 6G', 'Primary daily-use scooter.');

  -- Mehul (manager) — CNG car with custom rate override (₹7.50 vs matrix ₹6.50)
  IF v_mehul IS NOT NULL THEN
    INSERT INTO vehicle
      (id, tenant_id, vehicle_number, vehicle_type_id, fuel_type_id, ownership,
       assigned_user_id, custom_rate_per_km, make_model, notes)
    VALUES
      ('b2000000-0000-0000-0000-000000000002'::uuid, v_tenant,
       'GJ-05-CD-5678',
       'af000000-0000-0000-0000-000000000002'::uuid,  -- car
       'b0000000-0000-0000-0000-000000000003'::uuid,  -- CNG
       'personal', v_mehul, 7.50, 'Maruti Dzire CNG',
       'Custom rate ₹7.50/km (above matrix ₹6.50) — agreed at appointment.');
  END IF;

  -- Nisha (sales engineer) — diesel car, matrix rate
  IF v_nisha IS NOT NULL THEN
    INSERT INTO vehicle
      (id, tenant_id, vehicle_number, vehicle_type_id, fuel_type_id, ownership,
       assigned_user_id, make_model, notes)
    VALUES
      ('b2000000-0000-0000-0000-000000000003'::uuid, v_tenant,
       'GJ-01-EF-9012',
       'af000000-0000-0000-0000-000000000002'::uuid,  -- car
       'b0000000-0000-0000-0000-000000000002'::uuid,  -- diesel
       'personal', v_nisha, 'Hyundai i20 Diesel', 'Ahmedabad territory daily-use.');
  END IF;

  -- Mirror current assignments into history so the audit table isn't empty.
  INSERT INTO vehicle_assignment_history
    (tenant_id, vehicle_id, user_id, reason)
  SELECT tenant_id, id, assigned_user_id, 'Initial assignment (seed)'
  FROM vehicle
  WHERE tenant_id = v_tenant AND assigned_user_id IS NOT NULL;
END $$;
