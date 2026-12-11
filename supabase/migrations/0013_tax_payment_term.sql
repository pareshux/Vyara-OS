-- ============================================================
-- 0013_tax_payment_term.sql — Slice 3.5 Step 1
--
-- Two foundational masters + nullable FK columns on product, dealer,
-- firm. Both masters enforce a single is_default per tenant via
-- partial unique indexes (Decision O1).
--
-- Wiring (lookups from these masters) lands in Step 5 of this slice
-- — the FK columns added here are nullable so existing rows are
-- unaffected until then.
-- ============================================================


-- ─── 1. TAX_RATE ─────────────────────────────────────────────────────────────
CREATE TABLE tax_rate (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenant(id),
  code        TEXT NOT NULL,
  label       TEXT NOT NULL,
  rate_pct    NUMERIC(5,2) NOT NULL CHECK (rate_pct >= 0 AND rate_pct <= 100),
  is_default  BOOLEAN NOT NULL DEFAULT false,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  notes       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by  UUID REFERENCES auth.users(id),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  UUID REFERENCES auth.users(id),
  deleted_at  TIMESTAMPTZ
);

ALTER TABLE tax_rate ENABLE ROW LEVEL SECURITY;

CREATE POLICY "tenant_isolation" ON tax_rate
  FOR ALL
  USING (tenant_id = current_tenant_id() AND deleted_at IS NULL)
  WITH CHECK (tenant_id = current_tenant_id());

-- Code unique per tenant (among active rows)
CREATE UNIQUE INDEX tax_rate_code_uniq
  ON tax_rate (tenant_id, code) WHERE deleted_at IS NULL;

-- O1: at most one default per tenant (among active rows)
CREATE UNIQUE INDEX tax_rate_default_uniq
  ON tax_rate (tenant_id) WHERE is_default = true AND is_active = true AND deleted_at IS NULL;

CREATE INDEX tax_rate_active_idx ON tax_rate (tenant_id, is_active, sort_order) WHERE deleted_at IS NULL;


-- ─── 2. PAYMENT_TERM ─────────────────────────────────────────────────────────
CREATE TABLE payment_term (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenant(id),
  code          TEXT NOT NULL,
  label         TEXT NOT NULL,
  days          INTEGER NOT NULL CHECK (days >= 0),
  description   TEXT,
  is_default    BOOLEAN NOT NULL DEFAULT false,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  is_active     BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by    UUID REFERENCES auth.users(id),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by    UUID REFERENCES auth.users(id),
  deleted_at    TIMESTAMPTZ
);

ALTER TABLE payment_term ENABLE ROW LEVEL SECURITY;

CREATE POLICY "tenant_isolation" ON payment_term
  FOR ALL
  USING (tenant_id = current_tenant_id() AND deleted_at IS NULL)
  WITH CHECK (tenant_id = current_tenant_id());

CREATE UNIQUE INDEX payment_term_code_uniq
  ON payment_term (tenant_id, code) WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX payment_term_default_uniq
  ON payment_term (tenant_id) WHERE is_default = true AND is_active = true AND deleted_at IS NULL;

CREATE INDEX payment_term_active_idx ON payment_term (tenant_id, is_active, sort_order) WHERE deleted_at IS NULL;


-- ─── 3. NULLABLE FK COLUMNS ──────────────────────────────────────────────────
-- These plug the masters into the consumers. Wiring (actually reading
-- from them at quote/invoice time) lands in Steps 4 + 5.

ALTER TABLE product
  ADD COLUMN IF NOT EXISTS default_tax_rate_id UUID REFERENCES tax_rate(id);

ALTER TABLE dealer
  ADD COLUMN IF NOT EXISTS default_payment_term_id UUID REFERENCES payment_term(id);

ALTER TABLE firm
  ADD COLUMN IF NOT EXISTS default_payment_term_id UUID REFERENCES payment_term(id);

-- STAB-08 (F-02): the company-specific demo / seed data that was here moved to
-- supabase/seed/demo/0013_tax_payment_term.sql. It inserted rows for the Vyara Tiles / Raj Avinsys demo
-- companies, which made this migration fail on any fresh database. Databases
-- that already ran this migration are unaffected. Load demo data with
-- scripts/seed-demo.sh after those companies exist.
