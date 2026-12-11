-- Demo / seed data moved out of supabase/migrations/0014_price_list.sql (STAB-08, F-02).
-- Needs the Vyara Tiles (a1111111-…) and/or Raj Avinsys demo companies to exist.
-- Applied by scripts/seed-demo.sh; never by migrations.

-- ─── 4. SEED — Vyara default price list with all 10 SKUs at MRP ─────────────
-- Tenant-default list (no segment, no region) so it acts as the fallback for
-- everyone until segment-specific lists are added.

INSERT INTO price_list (id, tenant_id, code, label, segment, region, is_default, notes) VALUES
  ('b1000000-0000-0000-0000-000000000001'::uuid,
   'a1111111-1111-1111-1111-111111111111'::uuid,
   'DEFAULT_2026', 'Default — 2026', NULL, NULL, true,
   'Tenant-default price list; covers all 10 SKUs at MRP. Add segment-specific or region-specific lists to override.');

-- Snapshot every active product's MRP into the default list
INSERT INTO price_list_entry (tenant_id, price_list_id, product_id, unit_price, min_qty, notes)
SELECT
  p.tenant_id,
  'b1000000-0000-0000-0000-000000000001'::uuid,
  p.id,
  COALESCE(p.mrp, p.base_price, 0),
  0,
  'Initial seed from product.mrp'
FROM product p
WHERE p.tenant_id = 'a1111111-1111-1111-1111-111111111111'::uuid
  AND p.deleted_at IS NULL
  AND p.is_active = true;
