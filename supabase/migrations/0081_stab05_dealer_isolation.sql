-- Capability: Relationship (dealer channel) + Platform (auth, row security)
-- STAB-05 — dealers see only their own data; deactivated or revoked dealers lose access at once.
-- Tracks: STAB-05 (review findings DLR-02, DLR-04, DLR-12)
--
-- Before: only 12 tables knew about dealers. On the other ~100 a dealer login
-- passed the "same company" rule like any staff member: product cost prices,
-- every price list, customer projects, staff names and phones were readable,
-- and many were writable (the review set a dealer price to ₹1 and renamed a
-- customer project). A dealer could also insert his own orders and order
-- lines through the API (any project, any stage, any price) and add lines to
-- a confirmed order. Deactivating a dealer or revoking his login changed
-- nothing until his token expired (hours), because dealer rules trusted the
-- dealer_id stamped into the token at login.
--
-- After:
--   * public.is_dealer_login() — true for a dealer login (token or profile).
--   * Every company table gets a RESTRICTIVE rule that refuses dealer logins
--     (restrictive rules are AND-ed with the existing ones, so staff access is
--     unchanged). Dealers keep read access only to their own rows of the 12
--     dealer-aware tables, the order/dispatch stage labels, the module switches
--     and their own profile; they can write nothing except their own profile
--     (whose role/company/active fields stay protected by the 0075 guard).
--   * Dealer orders are placed by server code only (the portal's
--     placeDealerOrder checks the dealer, products and prices, then writes
--     with the service key). The dealer insert rules on sales_order and
--     sales_order_line are dropped.
--   * current_dealer_id() re-checks on every query that the login link, the
--     dealer and the profile are all still active, so Deactivate / Revoke take
--     effect immediately. The token hook stops stamping inactive dealers.
--   * end_user_sessions(uid) — server-only: signs a user out everywhere.
--   * auth_user_by_email(email) — server-only lookup used by the invite flow
--     (the old code read only the first page of users).
--
-- New company tables must get the same rule: SELECT public.stab_dealer_lockout('<table>');
--
-- Safe to run more than once.

SET client_min_messages = warning;

-- ─── 1. who is a dealer ───────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.is_dealer_login()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(auth.jwt() ->> 'role', '') = 'dealer'
      OR EXISTS (SELECT 1 FROM public.user_profile WHERE id = auth.uid() AND role = 'dealer');
$$;

-- ─── 2. the dealer this login acts for — only while everything is active ──
CREATE OR REPLACE FUNCTION public.current_dealer_id()
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT du.dealer_id
    FROM public.dealer_user du
    JOIN public.dealer d        ON d.id = du.dealer_id
    JOIN public.user_profile up ON up.id = du.auth_user_id
   WHERE du.auth_user_id = auth.uid()
     AND du.dealer_id = NULLIF(auth.jwt() ->> 'dealer_id', '')::UUID
     AND du.is_active AND d.is_active AND d.deleted_at IS NULL
     AND up.is_active AND up.tenant_id = d.tenant_id
   LIMIT 1;
$$;

-- ─── 3. the lockout rule ──────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.stab_dealer_lockout(t TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  read_ok TEXT[] := ARRAY[
    'contact','dealer','dealer_user','dispatch','dispatch_line','firm',
    'invoice','invoice_line','receipt','sales_order','sales_order_line',
    'sales_order_stage_history',
    'order_stage','dispatch_stage','tenant_feature'];
  pol TEXT;
BEGIN
  IF to_regclass('public.' || t) IS NULL THEN RETURN; END IF;
  FOREACH pol IN ARRAY ARRAY['no_dealer_access','no_dealer_read','no_dealer_insert','no_dealer_update','no_dealer_delete'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol, t);
  END LOOP;

  IF t = 'user_profile' THEN
    -- own row only: read it, update it (0075 guards role/company/active)
    EXECUTE 'CREATE POLICY no_dealer_read ON public.user_profile AS RESTRICTIVE FOR SELECT
               USING (NOT (SELECT public.is_dealer_login()) OR id = auth.uid())';
    EXECUTE 'CREATE POLICY no_dealer_update ON public.user_profile AS RESTRICTIVE FOR UPDATE
               USING (NOT (SELECT public.is_dealer_login()) OR id = auth.uid())
               WITH CHECK (NOT (SELECT public.is_dealer_login()) OR id = auth.uid())';
    EXECUTE 'CREATE POLICY no_dealer_insert ON public.user_profile AS RESTRICTIVE FOR INSERT
               WITH CHECK (NOT (SELECT public.is_dealer_login()))';
    EXECUTE 'CREATE POLICY no_dealer_delete ON public.user_profile AS RESTRICTIVE FOR DELETE
               USING (NOT (SELECT public.is_dealer_login()))';
  ELSIF t = 'tenant' OR t = ANY(read_ok) THEN
    -- readable (existing rules decide which rows); never writable by a dealer
    EXECUTE format('CREATE POLICY no_dealer_insert ON public.%I AS RESTRICTIVE FOR INSERT
                      WITH CHECK (NOT (SELECT public.is_dealer_login()))', t);
    EXECUTE format('CREATE POLICY no_dealer_update ON public.%I AS RESTRICTIVE FOR UPDATE
                      USING (NOT (SELECT public.is_dealer_login()))
                      WITH CHECK (NOT (SELECT public.is_dealer_login()))', t);
    EXECUTE format('CREATE POLICY no_dealer_delete ON public.%I AS RESTRICTIVE FOR DELETE
                      USING (NOT (SELECT public.is_dealer_login()))', t);
  ELSE
    EXECUTE format('CREATE POLICY no_dealer_access ON public.%I AS RESTRICTIVE FOR ALL
                      USING (NOT (SELECT public.is_dealer_login()))
                      WITH CHECK (NOT (SELECT public.is_dealer_login()))', t);
  END IF;
END $$;

DO $$
DECLARE t TEXT;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND rowsecurity ORDER BY 1 LOOP
    PERFORM public.stab_dealer_lockout(t);
  END LOOP;
END $$;

-- ─── 4. orders: server code only ──────────────────────────────────────────
DROP POLICY IF EXISTS dealer_self_insert ON public.sales_order;
DROP POLICY IF EXISTS dealer_self_insert ON public.sales_order_line;

-- ─── 5. token hook: don't stamp a dealer id for an inactive dealer ────────
CREATE OR REPLACE FUNCTION public.custom_access_token_hook(event JSONB)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user_id   UUID;
  v_tenant_id UUID;
  v_role      TEXT;
  v_dealer_id UUID;
  v_claims    JSONB;
BEGIN
  v_user_id := (event ->> 'user_id')::UUID;

  SELECT tenant_id, role INTO v_tenant_id, v_role
    FROM public.user_profile
   WHERE id = v_user_id AND is_active = true;
  IF NOT FOUND THEN
    RETURN event;
  END IF;

  v_claims := COALESCE(event -> 'claims', '{}'::jsonb);
  v_claims := jsonb_set(v_claims, '{tenant_id}', to_jsonb(v_tenant_id::TEXT));
  v_claims := jsonb_set(v_claims, '{role}',      to_jsonb(v_role));

  IF v_role = 'dealer' THEN
    SELECT du.dealer_id INTO v_dealer_id
      FROM public.dealer_user du
      JOIN public.dealer d ON d.id = du.dealer_id
     WHERE du.auth_user_id = v_user_id AND du.is_active
       AND d.is_active AND d.deleted_at IS NULL AND d.tenant_id = v_tenant_id
     ORDER BY du.accepted_at NULLS LAST, du.invited_at
     LIMIT 1;
    IF v_dealer_id IS NOT NULL THEN
      v_claims := jsonb_set(v_claims, '{dealer_id}', to_jsonb(v_dealer_id::TEXT));
    END IF;
  END IF;

  RETURN jsonb_set(event, '{claims}', v_claims);
END $$;

-- ─── 6. server-only helpers ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.end_user_sessions(p_user_id UUID)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth AS $$
DECLARE n INTEGER;
BEGIN
  DELETE FROM auth.sessions WHERE user_id = p_user_id;   -- refresh tokens cascade
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.auth_user_by_email(p_email TEXT)
RETURNS TABLE (id UUID, last_sign_in_at TIMESTAMPTZ)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, auth AS $$
  SELECT u.id, u.last_sign_in_at FROM auth.users u
   WHERE lower(u.email) = lower(trim(p_email)) AND u.deleted_at IS NULL
   LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.end_user_sessions(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.auth_user_by_email(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.stab_dealer_lockout(TEXT) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.end_user_sessions(UUID) FROM anon, authenticated';
    EXECUTE 'REVOKE ALL ON FUNCTION public.auth_user_by_email(TEXT) FROM anon, authenticated';
    EXECUTE 'REVOKE ALL ON FUNCTION public.stab_dealer_lockout(TEXT) FROM anon, authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.end_user_sessions(UUID) TO service_role';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.auth_user_by_email(TEXT) TO service_role';
  END IF;
END $$;

RESET client_min_messages;
