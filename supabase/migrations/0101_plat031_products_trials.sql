-- 0101 — PLAT-031 products per company · PLAT-032 trials and the Mindbox staff console.
-- Capability: Platform (tenancy).
--
-- products: which MindboxOS products the company uses ('site', 'sales',
--   'procurement', 'field', 'service', 'finance'). NULL = every product, so
--   companies that existed before this migration see exactly what they saw.
--   The list decides which menu pages and which Settings masters show
--   (lib/products/catalog.ts). It hides links; it does not change what the
--   database lets anyone read or write.
-- account_type: 'trial' or 'customer'. A trial has an end time.
-- locked_at / lock_reason: when set, nobody in the company can sign in; their
--   data stays. 'trial_ended' is set by the hourly trial job, 'manual' by
--   Mindbox staff. A trial past its end time counts as locked even before the
--   job runs (lib/tenants/access.ts).
-- trial_end_emailed_at: when the "trial has ended" email went out, so it
--   goes once.
--
-- Nothing here is writable with a user's own login: tenant has no UPDATE
-- policy for users (0075), so only the service key (staff console, jobs)
-- can change these columns.

ALTER TABLE public.tenant
  ADD COLUMN IF NOT EXISTS products text[],
  ADD COLUMN IF NOT EXISTS account_type text NOT NULL DEFAULT 'customer',
  ADD COLUMN IF NOT EXISTS trial_ends_at timestamptz,
  ADD COLUMN IF NOT EXISTS locked_at timestamptz,
  ADD COLUMN IF NOT EXISTS lock_reason text,
  ADD COLUMN IF NOT EXISTS trial_end_emailed_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tenant_account_type_chk') THEN
    ALTER TABLE public.tenant ADD CONSTRAINT tenant_account_type_chk
      CHECK (account_type IN ('trial', 'customer'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tenant_trial_end_chk') THEN
    ALTER TABLE public.tenant ADD CONSTRAINT tenant_trial_end_chk
      CHECK (account_type <> 'trial' OR trial_ends_at IS NOT NULL);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tenant_lock_reason_chk') THEN
    ALTER TABLE public.tenant ADD CONSTRAINT tenant_lock_reason_chk
      CHECK ((locked_at IS NULL AND lock_reason IS NULL)
          OR (locked_at IS NOT NULL AND lock_reason IN ('trial_ended', 'manual')));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tenant_products_chk') THEN
    ALTER TABLE public.tenant ADD CONSTRAINT tenant_products_chk
      CHECK (products IS NULL OR (
        cardinality(products) > 0
        AND products <@ ARRAY['site', 'sales', 'procurement', 'field', 'service', 'finance']::text[]));
  END IF;
END $$;

-- The hourly job looks for trials that have run out and not been emailed.
CREATE INDEX IF NOT EXISTS tenant_trial_due_idx ON public.tenant (trial_ends_at)
  WHERE account_type = 'trial' AND trial_end_emailed_at IS NULL;

COMMENT ON COLUMN public.tenant.products IS 'PLAT-031: MindboxOS products this company uses; NULL = all.';
COMMENT ON COLUMN public.tenant.account_type IS 'PLAT-032: trial or customer.';
COMMENT ON COLUMN public.tenant.trial_ends_at IS 'PLAT-032: when a trial stops; sign-in is locked after this.';
COMMENT ON COLUMN public.tenant.locked_at IS 'PLAT-032: set = nobody in the company can sign in; data kept.';
