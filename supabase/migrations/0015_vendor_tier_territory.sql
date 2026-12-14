-- ============================================================
-- 0015_vendor_tier_territory.sql — Slice 3.5 Step 3
--
-- Three reference masters that close the customer-#2-readiness gap
-- around channel taxonomy + supplier records:
--
--   - vendor       :: thin supplier/contractor/service master
--                     (not a procurement suite; transporter stays
--                     separate, owned by dispatch).
--   - dealer_tier  :: replaces free-text dealer.tier; carries the
--                     badge color so TIER_STYLES hardcode goes away.
--   - territory    :: hierarchical (parent_id) so a tenant can nest
--                     Surat → Surat South etc.; replaces free-text
--                     dealer.territory.
--
-- Adds nullable FK columns on `dealer` (tier_id, territory_id) and
-- backfills from the existing text values. The TEXT columns stay
-- (deprecated) so any stale reads keep working; full cleanup happens
-- in the readiness sprint together with project.territory +
-- user_profile.territory migration.
-- ============================================================


-- ─── 1. VENDOR ────────────────────────────────────────────────────────────────
CREATE TABLE vendor (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenant(id),
  code          TEXT NOT NULL,
  name          TEXT NOT NULL,
  vendor_type   TEXT NOT NULL DEFAULT 'supplier'
                  CHECK (vendor_type IN ('supplier', 'contractor', 'service', 'other')),
  gstin         TEXT,
  contact_name  TEXT,
  phone         TEXT,
  email         TEXT,
  address       TEXT,
  notes         TEXT,
  is_active     BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by    UUID REFERENCES auth.users(id),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by    UUID REFERENCES auth.users(id),
  deleted_at    TIMESTAMPTZ
);

ALTER TABLE vendor ENABLE ROW LEVEL SECURITY;

CREATE POLICY "tenant_isolation" ON vendor
  FOR ALL
  USING (tenant_id = current_tenant_id() AND deleted_at IS NULL)
  WITH CHECK (tenant_id = current_tenant_id());

CREATE UNIQUE INDEX vendor_code_uniq
  ON vendor (tenant_id, code) WHERE deleted_at IS NULL;

CREATE INDEX vendor_active_idx ON vendor (tenant_id, is_active, vendor_type) WHERE deleted_at IS NULL;
CREATE INDEX vendor_name_trgm_idx ON vendor USING GIN (name gin_trgm_ops);


-- ─── 2. DEALER_TIER ──────────────────────────────────────────────────────────
-- `color` is a CSS hex used by the tier badge — moves the hardcoded
-- TIER_STYLES map out of code and into the tenant master so customer
-- #2 can have their own tier names + colors.

CREATE TABLE dealer_tier (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenant(id),
  code        TEXT NOT NULL,
  label       TEXT NOT NULL,
  color       TEXT NOT NULL DEFAULT '#6B7280',  -- CSS hex
  bg_color    TEXT NOT NULL DEFAULT '#F3F4F6',  -- CSS hex for badge bg
  sort_order  INTEGER NOT NULL DEFAULT 0,       -- higher = more senior tier
  is_active   BOOLEAN NOT NULL DEFAULT true,
  notes       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by  UUID REFERENCES auth.users(id),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  UUID REFERENCES auth.users(id),
  deleted_at  TIMESTAMPTZ
);

ALTER TABLE dealer_tier ENABLE ROW LEVEL SECURITY;

CREATE POLICY "tenant_isolation" ON dealer_tier
  FOR ALL
  USING (tenant_id = current_tenant_id() AND deleted_at IS NULL)
  WITH CHECK (tenant_id = current_tenant_id());

CREATE UNIQUE INDEX dealer_tier_code_uniq
  ON dealer_tier (tenant_id, code) WHERE deleted_at IS NULL;

CREATE INDEX dealer_tier_active_idx ON dealer_tier (tenant_id, is_active, sort_order) WHERE deleted_at IS NULL;


-- ─── 3. TERRITORY ────────────────────────────────────────────────────────────
-- Self-referencing parent_id allows nesting (Zone > State > City > Area).
-- For Vyara we seed two levels: Gujarat → Surat North / Surat South / Ahmedabad.

CREATE TABLE territory (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenant(id),
  code        TEXT NOT NULL,
  label       TEXT NOT NULL,
  parent_id   UUID REFERENCES territory(id),
  level       INTEGER NOT NULL DEFAULT 0,  -- 0=root, 1=child, etc.
  sort_order  INTEGER NOT NULL DEFAULT 0,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  notes       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by  UUID REFERENCES auth.users(id),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  UUID REFERENCES auth.users(id),
  deleted_at  TIMESTAMPTZ
);

ALTER TABLE territory ENABLE ROW LEVEL SECURITY;

CREATE POLICY "tenant_isolation" ON territory
  FOR ALL
  USING (tenant_id = current_tenant_id() AND deleted_at IS NULL)
  WITH CHECK (tenant_id = current_tenant_id());

CREATE UNIQUE INDEX territory_code_uniq
  ON territory (tenant_id, code) WHERE deleted_at IS NULL;

CREATE INDEX territory_parent_idx ON territory (tenant_id, parent_id, sort_order) WHERE deleted_at IS NULL;


-- ─── 4. NULLABLE FK COLUMNS ON DEALER ────────────────────────────────────────
-- Keeping the old TEXT columns (dealer.tier, dealer.territory) for now —
-- they become deprecated read-only fallbacks until the readiness sprint
-- migrates project.territory + user_profile.territory and we drop them
-- together.

ALTER TABLE dealer
  ADD COLUMN IF NOT EXISTS tier_id      UUID REFERENCES dealer_tier(id),
  ADD COLUMN IF NOT EXISTS territory_id UUID REFERENCES territory(id);

CREATE INDEX IF NOT EXISTS dealer_tier_id_idx      ON dealer (tenant_id, tier_id)      WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS dealer_territory_id_idx ON dealer (tenant_id, territory_id) WHERE deleted_at IS NULL;

-- STAB-08 (F-02): the company-specific demo / seed data that was here moved to
-- supabase/seed/demo/0015_vendor_tier_territory.sql. It inserted rows for the Vyara Tiles / Raj Avinsys demo
-- companies, which made this migration fail on any fresh database. Databases
-- that already ran this migration are unaffected. Load demo data with
-- scripts/seed-demo.sh after those companies exist.
