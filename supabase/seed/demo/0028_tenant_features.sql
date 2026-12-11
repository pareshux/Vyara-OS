-- Demo / seed data moved out of supabase/migrations/0028_tenant_features.sql (STAB-08, F-02).
-- Needs the Vyara Tiles (a1111111-…) and/or Raj Avinsys demo companies to exist.
-- Applied by scripts/seed-demo.sh; never by migrations.

-- ─── Seed: Vyara tenant — everything ON ─────────────────────
-- Vyara uses every module today. We seed the rows explicitly so
-- admins see the known features in (the future) admin UI. The
-- helper would assume-enabled anyway if rows were missing, so
-- this is informational, not load-bearing.

INSERT INTO tenant_feature (tenant_id, code, is_enabled, notes) VALUES
  ('a1111111-1111-1111-1111-111111111111'::uuid, 'enable_field_sales',   true, 'Field sales / visit module'),
  ('a1111111-1111-1111-1111-111111111111'::uuid, 'enable_dealer_portal', true, 'Dealer-role portal + dealer orders'),
  ('a1111111-1111-1111-1111-111111111111'::uuid, 'enable_collections',   true, 'AR / collections / dunning'),
  ('a1111111-1111-1111-1111-111111111111'::uuid, 'enable_tally_sync',    true, 'Tally invoice + receipt sync'),
  ('a1111111-1111-1111-1111-111111111111'::uuid, 'enable_ai_surfaces',   true, 'Photo / voice extraction across modules'),
  ('a1111111-1111-1111-1111-111111111111'::uuid, 'enable_inventory',     true, 'Operational inventory (stock, reservations, transfers)'),
  ('a1111111-1111-1111-1111-111111111111'::uuid, 'enable_warehouse',     true, 'Warehouse tablet view'),
  ('a1111111-1111-1111-1111-111111111111'::uuid, 'enable_dispatches',    true, 'Dispatch / logistics module'),
  ('a1111111-1111-1111-1111-111111111111'::uuid, 'enable_finance',       true, 'Finance / Tally dashboards'),
  ('a1111111-1111-1111-1111-111111111111'::uuid, 'enable_daily_digest',  true, 'AI-generated daily digest on /dashboard');
