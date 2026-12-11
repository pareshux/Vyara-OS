-- Demo / seed data moved out of supabase/migrations/0009_inventory.sql (STAB-08, F-02).
-- Needs the Vyara Tiles (a1111111-…) and/or Raj Avinsys demo companies to exist.
-- Applied by scripts/seed-demo.sh; never by migrations.

-- ─── 9. SEED warehouses for Vyara (the launch customer) ─────────────────────
-- Two seeds: a commercial plant + a sample warehouse. Tier-2 customers
-- will typically have just one own_plant warehouse to start.

INSERT INTO warehouse (id, tenant_id, code, name, type, city, state, notes) VALUES
  ('e0000000-0000-0000-0000-000000000001'::uuid,
   'a1111111-1111-1111-1111-111111111111'::uuid,
   'SURAT-PLANT-1', 'Surat Plant 1',     'own_plant', 'Surat', 'Gujarat',
   'Primary commercial production + stocking warehouse'),
  ('e0000000-0000-0000-0000-000000000002'::uuid,
   'a1111111-1111-1111-1111-111111111111'::uuid,
   'SAMPLES-SURAT', 'Samples - Surat',   'samples',   'Surat', 'Gujarat',
   'Dedicated sample-stock bucket. Sample requests draw from here so they cannot poison commercial availability.');


-- ─── 10. PER-TENANT SETTINGS: inventory adjustment approval threshold ───────
-- Stored on tenant.settings JSONB (already exists). Default = ₹10,000 worth
-- of stock requires manager approval; below the threshold, auto-approved.
-- This is read by the server action; not enforced by a constraint.

UPDATE tenant
SET settings = COALESCE(settings, '{}'::jsonb) || jsonb_build_object(
  'inventory', jsonb_build_object(
    'adjustment_approval_threshold_inr', 10000,
    'default_warehouse_code', 'SURAT-PLANT-1'
  )
)
WHERE id = 'a1111111-1111-1111-1111-111111111111'::uuid;
