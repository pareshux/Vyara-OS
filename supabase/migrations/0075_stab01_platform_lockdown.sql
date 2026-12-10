-- Capability: Platform
-- STAB-01 — lock down users, module switches and the companies table.
-- Tracks: STAB-01 (review findings DLR-01, DLR-02, DLR-03, OWN-01, OWN-02)
--
-- Before this migration:
--   * user_profile UPDATE checked only "same company", so any logged-in user
--     (a dealer or a site supervisor) could set their own role to admin, or
--     deactivate the owner, through the database API.
--   * tenant_feature was FOR ALL on the company only, so any user could switch
--     modules on or off.
--   * tenant had no row-level security in the repo. Production had RLS switched
--     on by hand with no policies (checked 2026-12-10), which also meant every
--     user-client read of company settings returned nothing.
--
-- After:
--   * A user may update their own profile row, but only an admin can change
--     anyone's role, company or active status. Managers may (de)activate
--     dealer-portal users only, which the dealer screens already do.
--   * Everyone in a company can read its module switches; only admins write.
--   * tenant has RLS on; logged-in users read their own company row only.
--     Writes go through the service key (onboarding CLI), as today.
-- Changes made with the service key (auth.uid() is null) are not affected.

-- ─── Helper: the caller's role, read from user_profile (not the JWT) ─────────
-- SECURITY DEFINER so it can read user_profile without recursing through the
-- policies below. Returns NULL when the caller has no active profile in the
-- current company.
CREATE OR REPLACE FUNCTION public.current_profile_role() RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT role FROM public.user_profile
  WHERE id = auth.uid()
    AND tenant_id = public.current_tenant_id()
    AND COALESCE(is_active, true)
$$;

CREATE OR REPLACE FUNCTION public.is_tenant_admin() RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(public.current_profile_role() = 'admin', false)
$$;

REVOKE ALL ON FUNCTION public.current_profile_role() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_tenant_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_profile_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_tenant_admin() TO authenticated;

-- ─── user_profile: guard the sensitive columns ───────────────────────────────
CREATE OR REPLACE FUNCTION public.guard_user_profile_update() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  actor_role TEXT;
BEGIN
  -- Service-key changes (onboarding CLI, invites) carry no user.
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  actor_role := public.current_profile_role();

  IF NEW.role IS DISTINCT FROM OLD.role
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    IF actor_role IS DISTINCT FROM 'admin' THEN
      RAISE EXCEPTION 'Only an admin can change a user''s role or company'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
    IF NOT (actor_role = 'admin'
            OR (actor_role = 'manager' AND OLD.role = 'dealer')) THEN
      RAISE EXCEPTION 'Only an admin can activate or deactivate this user'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_user_profile_update ON public.user_profile;
CREATE TRIGGER trg_guard_user_profile_update
  BEFORE UPDATE ON public.user_profile
  FOR EACH ROW EXECUTE FUNCTION public.guard_user_profile_update();

DROP POLICY IF EXISTS own_tenant_update ON public.user_profile;
DROP POLICY IF EXISTS self_or_admin_update ON public.user_profile;
CREATE POLICY self_or_admin_update ON public.user_profile FOR UPDATE
  USING (
    tenant_id = public.current_tenant_id()
    AND (
      id = auth.uid()
      OR public.current_profile_role() = 'admin'
      OR (public.current_profile_role() = 'manager' AND role = 'dealer')
    )
  )
  WITH CHECK (tenant_id = public.current_tenant_id());

-- New profiles come from the service key (onboarding CLI, dealer invites).
-- Inside the app only an admin may add a profile to their own company.
DROP POLICY IF EXISTS own_tenant_insert ON public.user_profile;
DROP POLICY IF EXISTS admin_insert ON public.user_profile;
CREATE POLICY admin_insert ON public.user_profile FOR INSERT
  WITH CHECK (tenant_id = public.current_tenant_id() AND public.is_tenant_admin());

-- ─── tenant_feature: read for all, write for admins ──────────────────────────
DROP POLICY IF EXISTS tenant_isolation ON public.tenant_feature;
DROP POLICY IF EXISTS tenant_read ON public.tenant_feature;
DROP POLICY IF EXISTS admin_write ON public.tenant_feature;
CREATE POLICY tenant_read ON public.tenant_feature FOR SELECT
  USING (tenant_id = public.current_tenant_id());
CREATE POLICY admin_write ON public.tenant_feature FOR ALL
  USING (tenant_id = public.current_tenant_id() AND public.is_tenant_admin())
  WITH CHECK (tenant_id = public.current_tenant_id() AND public.is_tenant_admin());

-- ─── tenant: RLS on, read own company only ───────────────────────────────────
ALTER TABLE public.tenant ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS own_tenant_read ON public.tenant;
CREATE POLICY own_tenant_read ON public.tenant FOR SELECT
  TO authenticated
  USING (id = public.current_tenant_id());
-- The public (anon) key has no business with this table.
REVOKE ALL ON public.tenant FROM anon;
