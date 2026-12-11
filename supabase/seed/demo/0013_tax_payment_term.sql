-- Demo / seed data moved out of supabase/migrations/0013_tax_payment_term.sql (STAB-08, F-02).
-- Needs the Vyara Tiles (a1111111-…) and/or Raj Avinsys demo companies to exist.
-- Applied by scripts/seed-demo.sh; never by migrations.

-- ─── 4. SEED: Vyara defaults ────────────────────────────────────────────────
-- 3 Indian GST rates relevant to construction/concrete products; 18% as
-- tenant default. 3 standard payment terms; Net 30 as tenant default.
-- All labeled with VT- prefix for clarity (same convention as other codes).

INSERT INTO tax_rate (id, tenant_id, code, label, rate_pct, is_default, sort_order, notes) VALUES
  ('a8000000-0000-0000-0000-000000000001'::uuid,
   'a1111111-1111-1111-1111-111111111111'::uuid,
   'GST_5',   'GST 5%',   5.00,  false, 10,
   'For sand, aggregate, fly ash and select raw materials.'),
  ('a8000000-0000-0000-0000-000000000002'::uuid,
   'a1111111-1111-1111-1111-111111111111'::uuid,
   'GST_12',  'GST 12%',  12.00, false, 20,
   'For certain construction materials and reduced-rate items.'),
  ('a8000000-0000-0000-0000-000000000003'::uuid,
   'a1111111-1111-1111-1111-111111111111'::uuid,
   'GST_18',  'GST 18%',  18.00, true,  30,
   'Default for finished concrete products — pavers, kerbs, tiles.');

INSERT INTO payment_term (id, tenant_id, code, label, days, is_default, sort_order, description) VALUES
  ('a9000000-0000-0000-0000-000000000001'::uuid,
   'a1111111-1111-1111-1111-111111111111'::uuid,
   'NET_15',  'Net 15',  15, false, 10,
   'Payment due within 15 days of invoice date.'),
  ('a9000000-0000-0000-0000-000000000002'::uuid,
   'a1111111-1111-1111-1111-111111111111'::uuid,
   'NET_30',  'Net 30',  30, true,  20,
   'Default standard payment term: due within 30 days of invoice.'),
  ('a9000000-0000-0000-0000-000000000003'::uuid,
   'a1111111-1111-1111-1111-111111111111'::uuid,
   'NET_45',  'Net 45',  45, false, 30,
   'Extended terms for established large-volume buyers.');
