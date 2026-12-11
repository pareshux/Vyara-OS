-- Demo / seed data moved out of supabase/migrations/0011_dealer.sql (STAB-08, F-02).
-- Needs the Vyara Tiles (a1111111-…) and/or Raj Avinsys demo companies to exist.
-- Applied by scripts/seed-demo.sh; never by migrations.

-- ─── 8. SEED: 2 ADDITIONAL DEALER FIRMS + 3 DEALER ROWS ──────────────────────
-- Vyara has 1 firm of type='dealer' today (Shree Constructions). Add 2 more
-- so the dealer-performance dashboard has comparison data. No fake auth
-- users — operator invites real users via the Step 2 UI when ready.

INSERT INTO firm (id, tenant_id, name, type, city, state, gstin, phone, email, notes) VALUES
  ('d0000000-0000-0000-0000-000000000006'::uuid,
   'a1111111-1111-1111-1111-111111111111'::uuid,
   'Surat Pavers Distributors',  'dealer', 'Surat',  'Gujarat',
   '24AAACS1234D1Z5', '+912614001001', 'sales@suratpavers.example', 'Tier 1 dealer; south-Surat territory'),
  ('d0000000-0000-0000-0000-000000000007'::uuid,
   'a1111111-1111-1111-1111-111111111111'::uuid,
   'Gujarat Tile Mart',          'dealer', 'Ahmedabad', 'Gujarat',
   '24AAACG5678E1Z2', '+917912002002', 'orders@gujarattilemart.example', 'Tier 2 dealer; Ahmedabad corridor');

-- Promote 3 dealer-type firms to dealer records.
-- Shree Constructions is a contractor too in spirit, but here we model it
-- as a contractor-turned-dealer (a real Vyara pattern).
INSERT INTO dealer (tenant_id, firm_id, tier, territory, credit_limit, credit_period_days, onboarded_at, notes) VALUES
  ('a1111111-1111-1111-1111-111111111111'::uuid,
   'd0000000-0000-0000-0000-000000000004'::uuid,   -- Shree Constructions
   'silver', 'Surat North', 500000, 30, '2026-01-15',
   'Long-standing dealer; converted from contractor account in 2026.'),
  ('a1111111-1111-1111-1111-111111111111'::uuid,
   'd0000000-0000-0000-0000-000000000006'::uuid,   -- Surat Pavers Distributors
   'gold',   'Surat South', 1000000, 45, '2026-03-01',
   'Top dealer by volume in south Surat.'),
  ('a1111111-1111-1111-1111-111111111111'::uuid,
   'd0000000-0000-0000-0000-000000000007'::uuid,   -- Gujarat Tile Mart
   'bronze', 'Ahmedabad',  300000, 30, '2026-05-20',
   'New dealer; ramping up in Ahmedabad region.');
