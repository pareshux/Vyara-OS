-- Capability: Delivery (inventory, dispatch) + Revenue (catalog) — STAB-17a
--
-- Two problems found on the 16 Dec end-to-end walk:
--
-- 1. Reserving stock for an order never worked from a login. The 0079 rule
--    for what a login may add to the stock ledger compared the reservation
--    with itself (`r.id = related_entity_id` resolves to the reservation's
--    own column), and its "not already moved" check read stock_movement from
--    inside stock_movement's own rule, which Postgres refuses as infinite
--    recursion. Every order created in the app since 10 Dec therefore showed
--    all lines as back-order (the app swallowed the error). Sample issues had
--    the same recursion. The rule is rebuilt with the joins qualified and the
--    "not already moved" check in a small SECURITY DEFINER helper.
--
-- 2. Services (installation, commissioning, AMC visits) were catalogue items
--    like any other, so a supply-and-install order could not be dispatched:
--    the dispatch looked for stock of "installation". product.is_stocked
--    (default true) marks the difference. Non-stocked items are never
--    reserved, never leave or enter stock, and aren't put on a dispatch.

-- ─── 1. Service (non-stocked) items ────────────────────────────────────
ALTER TABLE public.product
  ADD COLUMN IF NOT EXISTS is_stocked BOOLEAN NOT NULL DEFAULT true;

COMMENT ON COLUMN public.product.is_stocked IS
  'false = a service or other item that is sold but not kept in stock (installation, commissioning, AMC). Never reserved, dispatched or counted in stock.';

-- No stock movement for a non-stocked item, from anyone.
CREATE OR REPLACE FUNCTION public.stab17_refuse_unstocked_movement()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_name TEXT;
BEGIN
  SELECT name INTO v_name FROM public.product
   WHERE id = NEW.product_id AND is_stocked = false;
  IF FOUND THEN
    RAISE EXCEPTION '% is a service item and isn''t kept in stock', v_name USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.stab17_refuse_unstocked_movement() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_stab17_refuse_unstocked_movement ON public.stock_movement;
CREATE TRIGGER trg_stab17_refuse_unstocked_movement
  BEFORE INSERT ON public.stock_movement
  FOR EACH ROW EXECUTE FUNCTION public.stab17_refuse_unstocked_movement();

-- An item that still has stock, or stock held for orders, can't become a service.
CREATE OR REPLACE FUNCTION public.stab17_guard_product_stocked()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.is_stocked = false AND COALESCE(OLD.is_stocked, true) = true THEN
    IF EXISTS (SELECT 1 FROM public.stock s
                WHERE s.product_id = NEW.id
                  AND (COALESCE(s.available_qty, 0) <> 0 OR COALESCE(s.reserved_qty, 0) <> 0)) THEN
      RAISE EXCEPTION '% still has stock. Use it up or adjust it to zero before marking it a service item', NEW.name
        USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.stab17_guard_product_stocked() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_stab17_guard_product_stocked ON public.product;
CREATE TRIGGER trg_stab17_guard_product_stocked
  BEFORE UPDATE OF is_stocked ON public.product
  FOR EACH ROW EXECUTE FUNCTION public.stab17_guard_product_stocked();

-- No stock reservation for a non-stocked item.
CREATE OR REPLACE FUNCTION public.stab17_refuse_unstocked_reservation()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.product WHERE id = NEW.product_id AND is_stocked = false) THEN
    RAISE EXCEPTION 'Service items aren''t reserved' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.stab17_refuse_unstocked_reservation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_stab17_refuse_unstocked_reservation ON public.stock_reservation;
CREATE TRIGGER trg_stab17_refuse_unstocked_reservation
  BEFORE INSERT ON public.stock_reservation
  FOR EACH ROW EXECUTE FUNCTION public.stab17_refuse_unstocked_reservation();

-- Dispatch: a service line that does reach a dispatch (older dispatches,
-- an ad-hoc line) is skipped when stock leaves, instead of failing.
CREATE OR REPLACE FUNCTION public.stab_dispatch_issue_stock(p_dispatch_id UUID, p_tenant_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  l        RECORD;
  res      RECORD;
  s        RECORD;
  v_need   NUMERIC;
  v_take   NUMERIC;
  v_pref   UUID;
  v_sku    TEXT;
  v_free   NUMERIC;
BEGIN
  FOR l IN
    SELECT q.* FROM (
      SELECT dl.id, dl.sales_order_line_id, dl.quantity, dl.sku_code, dl.sort_order,
             COALESCE(sol.product_id,
                      (SELECT p.id FROM public.product p
                        WHERE p.tenant_id = p_tenant_id AND p.sku_code = dl.sku_code
                          AND p.deleted_at IS NULL LIMIT 1)) AS product_id
        FROM public.dispatch_line dl
        LEFT JOIN public.sales_order_line sol ON sol.id = dl.sales_order_line_id
       WHERE dl.dispatch_id = p_dispatch_id
    ) q
    LEFT JOIN public.product pr ON pr.id = q.product_id
    WHERE COALESCE(pr.is_stocked, true)
    ORDER BY q.sort_order, q.id
  LOOP
    CONTINUE WHEN l.product_id IS NULL;   -- ad-hoc line with no catalogue item
    v_need := l.quantity;
    v_pref := NULL;

    -- 1) Use the order line's reservations first.
    IF l.sales_order_line_id IS NOT NULL THEN
      FOR res IN
        SELECT id, warehouse_id, quantity
          FROM public.stock_reservation
         WHERE tenant_id = p_tenant_id
           AND related_entity_type = 'sales_order_line'
           AND related_entity_id = l.sales_order_line_id
           AND product_id = l.product_id
           AND status = 'active'
         ORDER BY created_at
         FOR UPDATE
      LOOP
        EXIT WHEN v_need <= 0;
        v_pref := COALESCE(v_pref, res.warehouse_id);
        v_take := LEAST(res.quantity, v_need);
        INSERT INTO public.stock_movement
          (tenant_id, warehouse_id, product_id, movement_type, quantity, reason_code,
           related_entity_type, related_entity_id, actor_id, remark)
        VALUES (p_tenant_id, res.warehouse_id, l.product_id, 'dispatch_issue', v_take, 'dispatch',
                'dispatch', p_dispatch_id, auth.uid(), 'Reserved stock shipped');
        IF v_take >= res.quantity THEN
          UPDATE public.stock_reservation
             SET status = 'consumed', consumed_at = now()
           WHERE id = res.id;
        ELSE
          UPDATE public.stock_reservation SET quantity = quantity - v_take WHERE id = res.id;
        END IF;
        v_need := v_need - v_take;
      END LOOP;
    END IF;

    -- 2) The rest from free stock: the reservation's warehouse if it has
    --    enough, else the warehouse with the most free stock.
    IF v_need > 0 THEN
      SELECT st.warehouse_id, st.available_qty INTO s
        FROM public.stock st
        JOIN public.warehouse w ON w.id = st.warehouse_id
       WHERE st.tenant_id = p_tenant_id AND st.product_id = l.product_id
         AND w.deleted_at IS NULL AND w.is_active
         AND st.available_qty >= v_need
       ORDER BY (st.warehouse_id = v_pref) DESC NULLS LAST, st.available_qty DESC
       LIMIT 1
       FOR UPDATE OF st;
      IF NOT FOUND THEN
        SELECT COALESCE(SUM(available_qty), 0) INTO v_free
          FROM public.stock WHERE tenant_id = p_tenant_id AND product_id = l.product_id;
        v_sku := COALESCE(NULLIF(l.sku_code, ''), 'item');
        RAISE EXCEPTION 'Not enough % in stock to dispatch: % more needed, % free in the best warehouse (% across all)',
          v_sku, trim_scale(v_need),
          trim_scale(COALESCE((SELECT MAX(available_qty) FROM public.stock
                                WHERE tenant_id = p_tenant_id AND product_id = l.product_id), 0)),
          trim_scale(v_free)
          USING ERRCODE = 'P0001';
      END IF;
      INSERT INTO public.stock_movement
        (tenant_id, warehouse_id, product_id, movement_type, quantity, reason_code,
         related_entity_type, related_entity_id, actor_id, remark)
      VALUES (p_tenant_id, s.warehouse_id, l.product_id, 'direct_issue', v_need, 'dispatch',
              'dispatch', p_dispatch_id, auth.uid(), 'Shipped from free stock (no reservation)');
    END IF;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.stab_dispatch_issue_stock(UUID, UUID) FROM PUBLIC, anon, authenticated;


-- ─── 2. The ledger rule for logins, rebuilt ────────────────────────────
-- "Has this reservation / sample already been moved?" — read with the
-- definer's rights so the rule doesn't read its own table.
CREATE OR REPLACE FUNCTION public.stab17_ledger_ref_unused(p_movement_type TEXT, p_ref UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM public.stock_movement m
     WHERE m.movement_type = p_movement_type
       AND m.related_entity_id = p_ref
       AND m.tenant_id = public.current_tenant_id()
  );
$$;
REVOKE ALL ON FUNCTION public.stab17_ledger_ref_unused(TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.stab17_ledger_ref_unused(TEXT, UUID) TO authenticated;

DROP POLICY IF EXISTS ledger_insert ON public.stock_movement;
CREATE POLICY ledger_insert ON public.stock_movement FOR INSERT WITH CHECK (
  tenant_id = current_tenant_id()
  AND (
    -- receipts (manual + GRN), transfers, returns to vendor: managers
    (movement_type IN ('receipt', 'transfer_in', 'transfer_out', 'return_to_vendor')
       AND public.is_tenant_manager())
    -- reserving stock for an order line: must match an active reservation, once
    OR (movement_type = 'reservation_in'
        AND related_entity_type = 'stock_reservation'
        AND EXISTS (SELECT 1 FROM public.stock_reservation r
                    WHERE r.id = stock_movement.related_entity_id
                      AND r.tenant_id = stock_movement.tenant_id
                      AND r.warehouse_id = stock_movement.warehouse_id
                      AND r.product_id = stock_movement.product_id
                      AND r.quantity = stock_movement.quantity
                      AND r.status = 'active')
        AND public.stab17_ledger_ref_unused('reservation_in', stock_movement.related_entity_id))
    -- releasing a reservation: must match a reservation just marked released, once
    OR (movement_type = 'reservation_out'
        AND related_entity_type = 'stock_reservation'
        AND EXISTS (SELECT 1 FROM public.stock_reservation r
                    WHERE r.id = stock_movement.related_entity_id
                      AND r.tenant_id = stock_movement.tenant_id
                      AND r.warehouse_id = stock_movement.warehouse_id
                      AND r.product_id = stock_movement.product_id
                      AND r.quantity = stock_movement.quantity
                      AND r.status = 'released')
        AND public.stab17_ledger_ref_unused('reservation_out', stock_movement.related_entity_id))
    -- issuing a sample: must match a sample request, once
    OR (movement_type = 'sample_issue'
        AND related_entity_type = 'sample_request'
        AND EXISTS (SELECT 1 FROM public.sample_request s
                    WHERE s.id = stock_movement.related_entity_id
                      AND s.tenant_id = stock_movement.tenant_id
                      AND s.product_id = stock_movement.product_id
                      AND s.quantity = stock_movement.quantity)
        AND public.stab17_ledger_ref_unused('sample_issue', stock_movement.related_entity_id))
    -- adjustment_plus/minus, dispatch_issue, direct_issue: server code only
  )
);


-- ─── 3. Product master: HSN/SAC code, managers write ───────────────────
-- Invoices and quotes need the HSN (goods) or SAC (services) code per line.
ALTER TABLE public.product
  ADD COLUMN IF NOT EXISTS hsn_code TEXT;
ALTER TABLE public.product DROP CONSTRAINT IF EXISTS product_hsn_code_format;
ALTER TABLE public.product
  ADD CONSTRAINT product_hsn_code_format CHECK (hsn_code IS NULL OR hsn_code ~ '^[0-9]{4,8}$');

-- Until now any login could change the catalogue through the API (prices
-- included). The new Settings → Products screen is for owners and managers;
-- imports run on the server.
DROP POLICY IF EXISTS product_manager_write ON public.product;
CREATE POLICY product_manager_write ON public.product AS RESTRICTIVE FOR INSERT
  WITH CHECK (public.is_tenant_manager());
DROP POLICY IF EXISTS product_manager_update ON public.product;
CREATE POLICY product_manager_update ON public.product AS RESTRICTIVE FOR UPDATE
  USING (public.is_tenant_manager()) WITH CHECK (public.is_tenant_manager());
DROP POLICY IF EXISTS product_manager_delete ON public.product;
CREATE POLICY product_manager_delete ON public.product AS RESTRICTIVE FOR DELETE
  USING (public.is_tenant_manager());

-- Imports may set the two new product columns.
DO $do$
DECLARE
  def TEXT;
  old_list CONSTANT TEXT := '"product": ["sku_code","name","category","unit","base_price","mrp","description","is_active","default_tax_rate_id"]';
  new_list CONSTANT TEXT := '"product": ["sku_code","name","category","unit","base_price","mrp","description","is_active","default_tax_rate_id","hsn_code","is_stocked"]';
BEGIN
  def := pg_get_functiondef('public.stab14_apply(uuid, jsonb, jsonb)'::regprocedure);
  IF position(new_list IN def) > 0 THEN
    RETURN;  -- already done
  END IF;
  IF position(old_list IN def) = 0 THEN
    RAISE EXCEPTION 'stab14_apply allow-list for product not found; update it by hand';
  END IF;
  EXECUTE replace(def, old_list, new_list);
END;
$do$;

-- A product added without a category was filed under "Paver" (the first
-- customer's default). New ones without a category are "General".
ALTER TABLE public.product ALTER COLUMN category SET DEFAULT 'General';
