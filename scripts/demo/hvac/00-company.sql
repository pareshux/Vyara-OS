-- Capability: Platform (demo data) — ARCH-008
-- Production only: creates the demo company and its owner login the way the
-- onboarding script does (locally, run scripts/onboard-tenant.ts instead).
-- Afterwards the owner applies the HVAC starter pack from Settings → Starter
-- pack, then 20-…90- are run. Needs 10-helpers.sql first in the same session.

INSERT INTO tenant (name, slug, plan, is_active, settings)
SELECT 'Sheetalam Climate Systems Pvt Ltd', 'hvac-demo', 'pilot', true,
       '{"codes": {}, "field": {"working_hours": {"end_ist": 19, "start_ist": 9}, "auto_approve_threshold_rupees": 500},
         "company": {"city": "Surat", "name": "Sheetalam Climate Systems Pvt Ltd", "state": "Gujarat", "state_code": "24"}}'::jsonb
WHERE NOT EXISTS (SELECT 1 FROM tenant WHERE slug = 'hvac-demo');

INSERT INTO demo_cfg VALUES ('tenant_id', (SELECT id::text FROM tenant WHERE slug = 'hvac-demo'))
ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v;

INSERT INTO tenant_feature (tenant_id, code, is_enabled)
SELECT pg_temp.tid(), x.code, x.on_ FROM (VALUES
  ('enable_field_sales', true), ('enable_dealer_portal', false), ('enable_collections', true), ('enable_tally_sync', true),
  ('enable_ai_surfaces', true), ('enable_inventory', true), ('enable_warehouse', true), ('enable_dispatches', true),
  ('enable_finance', true), ('enable_daily_digest', true), ('enable_whatsapp_reminders', false)) AS x(code, on_)
ON CONFLICT (tenant_id, code) DO NOTHING;

SELECT pg_temp.mkuser('owner@sheetalam.demo', 'Rajesh Patel', 'admin', NULL, 'Managing Director', '+91 98250 40001');
