-- Demo / seed data moved out of supabase/migrations/0015_vendor_tier_territory.sql (STAB-08, F-02).
-- Needs the Vyara Tiles (a1111111-…) and/or Raj Avinsys demo companies to exist.
-- Applied by scripts/seed-demo.sh; never by migrations.

-- ─── 5. SEED: dealer_tier (Vyara — Bronze/Silver/Gold/Platinum) ─────────────
-- Colors match the hardcoded TIER_STYLES that currently lives in
-- app/(app)/dealers/page.tsx + [id]/page.tsx so the migration is visually
-- a no-op for the Vyara tenant. Customer #2 changes these via the admin UI.

INSERT INTO dealer_tier (id, tenant_id, code, label, color, bg_color, sort_order) VALUES
  ('aa000000-0000-0000-0000-000000000001'::uuid,
   'a1111111-1111-1111-1111-111111111111'::uuid,
   'BRONZE',   'Bronze',   '#C2410C', '#FFEDD5', 10),
  ('aa000000-0000-0000-0000-000000000002'::uuid,
   'a1111111-1111-1111-1111-111111111111'::uuid,
   'SILVER',   'Silver',   '#475569', '#F1F5F9', 20),
  ('aa000000-0000-0000-0000-000000000003'::uuid,
   'a1111111-1111-1111-1111-111111111111'::uuid,
   'GOLD',     'Gold',     '#B45309', '#FEF3C7', 30),
  ('aa000000-0000-0000-0000-000000000004'::uuid,
   'a1111111-1111-1111-1111-111111111111'::uuid,
   'PLATINUM', 'Platinum', '#374151', '#E5E7EB', 40);


-- ─── 6. SEED: territory (Gujarat hierarchy for Vyara) ───────────────────────
INSERT INTO territory (id, tenant_id, code, label, parent_id, level, sort_order) VALUES
  ('ab000000-0000-0000-0000-000000000001'::uuid,
   'a1111111-1111-1111-1111-111111111111'::uuid,
   'GJ', 'Gujarat', NULL, 0, 0),
  ('ab000000-0000-0000-0000-000000000010'::uuid,
   'a1111111-1111-1111-1111-111111111111'::uuid,
   'SUR-N', 'Surat North',
   'ab000000-0000-0000-0000-000000000001'::uuid, 1, 10),
  ('ab000000-0000-0000-0000-000000000011'::uuid,
   'a1111111-1111-1111-1111-111111111111'::uuid,
   'SUR-S', 'Surat South',
   'ab000000-0000-0000-0000-000000000001'::uuid, 1, 20),
  ('ab000000-0000-0000-0000-000000000012'::uuid,
   'a1111111-1111-1111-1111-111111111111'::uuid,
   'AHM', 'Ahmedabad',
   'ab000000-0000-0000-0000-000000000001'::uuid, 1, 30);


-- ─── 7. SEED: a couple of vendors for Vyara ─────────────────────────────────
-- Just enough to populate the admin list on first load. CSV importer is
-- planned for the readiness sprint.

INSERT INTO vendor (id, tenant_id, code, name, vendor_type, gstin, contact_name, phone, email, address, notes) VALUES
  ('ac000000-0000-0000-0000-000000000001'::uuid,
   'a1111111-1111-1111-1111-111111111111'::uuid,
   'V-CEM-01', 'Ambuja Cement (Surat depot)', 'supplier',
   '24AAACA1234B1Z5', 'Pradeep Sharma', '+919825110011', 'pradeep@ambuja.example',
   'GIDC Industrial Estate, Surat, Gujarat',
   'Primary cement supplier; OPC 53 grade.'),
  ('ac000000-0000-0000-0000-000000000002'::uuid,
   'a1111111-1111-1111-1111-111111111111'::uuid,
   'V-AGG-01', 'Sai Stone Crushers', 'supplier',
   '24AAACS5678C1Z6', 'Bhavesh Patel', '+919825220022', 'sales@saicrushers.example',
   'Hazira Road, Surat, Gujarat',
   'Aggregates — 6mm, 10mm, 20mm; 2hr delivery window.'),
  ('ac000000-0000-0000-0000-000000000003'::uuid,
   'a1111111-1111-1111-1111-111111111111'::uuid,
   'V-CON-01', 'Mehul Civil Works', 'contractor',
   '24AAACM9012D1Z7', 'Mehul Rana', '+919898330033', 'mehul@civilworks.example',
   'Adajan, Surat, Gujarat',
   'On-call paving + ground prep contractor.'),
  ('ac000000-0000-0000-0000-000000000004'::uuid,
   'a1111111-1111-1111-1111-111111111111'::uuid,
   'V-SVC-01', 'UPL Power Solutions', 'service',
   '24AAACU3456E1Z8', 'Service desk', '+912614001500', 'service@uplpower.example',
   'GIDC Surat',
   'DG set + factory electrical AMC.');


-- ─── 8. BACKFILL dealer.tier_id from existing tier text ─────────────────────
-- Case-insensitive match against the seeded labels above. Free-text values
-- that don't match any seeded tier are left as NULL (the deprecated text
-- column still holds the original value).

UPDATE dealer d
SET tier_id = dt.id, updated_at = now()
FROM dealer_tier dt
WHERE d.tenant_id = dt.tenant_id
  AND dt.deleted_at IS NULL
  AND d.tier IS NOT NULL
  AND lower(d.tier) = lower(dt.label)
  AND d.tier_id IS NULL;


-- ─── 9. BACKFILL dealer.territory_id from existing territory text ───────────
-- Case-insensitive match against territory labels (Surat North / Surat South / Ahmedabad).
-- Anything else stays NULL.

UPDATE dealer d
SET territory_id = t.id, updated_at = now()
FROM territory t
WHERE d.tenant_id = t.tenant_id
  AND t.deleted_at IS NULL
  AND d.territory IS NOT NULL
  AND lower(d.territory) = lower(t.label)
  AND d.territory_id IS NULL;
