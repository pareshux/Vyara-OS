-- ============================================================
-- 0028_tenant_features.sql — Sprint 1.1 (Platform foundations)
--
-- Per-tenant feature toggles. The smallest abstraction that
-- unblocks Customer #2 differentiation without paying for a
-- full Module Registry.
--
-- Semantics:
--   - Absence of a row → use the code-level default (FEATURE_DEFAULTS
--     in lib/auth/features.ts). Default is "enabled" so an
--     un-configured tenant gets all features (backwards-compat).
--   - Row with is_enabled=false → explicit OFF for this tenant.
--   - config JSONB → per-tenant tuning beyond the on/off bit
--     (e.g. {"auto_approve_threshold": 1000} for field_sales).
--
-- Not a "master" in the classic sense (no CRUD lifecycle, no
-- soft-delete). Pure config. Admin UI lands when Customer #2
-- onboarding actually needs it.
-- ============================================================

CREATE TABLE tenant_feature (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenant(id),
  code        TEXT NOT NULL,
  is_enabled  BOOLEAN NOT NULL DEFAULT true,
  config      JSONB NOT NULL DEFAULT '{}',
  notes       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by  UUID REFERENCES auth.users(id),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  UUID REFERENCES auth.users(id)
);

ALTER TABLE tenant_feature ENABLE ROW LEVEL SECURITY;

CREATE POLICY "tenant_isolation" ON tenant_feature
  FOR ALL
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

CREATE UNIQUE INDEX tenant_feature_code_uniq
  ON tenant_feature (tenant_id, code);

-- STAB-08 (F-02): the company-specific demo / seed data that was here moved to
-- supabase/seed/demo/0028_tenant_features.sql. It inserted rows for the Vyara Tiles / Raj Avinsys demo
-- companies, which made this migration fail on any fresh database. Databases
-- that already ran this migration are unaffected. Load demo data with
-- scripts/seed-demo.sh after those companies exist.
