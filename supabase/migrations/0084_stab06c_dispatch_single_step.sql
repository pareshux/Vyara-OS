-- capability: deliver (STK-03, STK-18)
-- STAB-06c — dispatch stage moves and their stock effect run as one database
-- step; dispatches can't be over-shipped.
--
-- Before: any stage could be set from any stage (a delivered dispatch could be
-- "cancelled", a scheduled one closed), stock left only when a background job
-- ran after delivery, and only when the order line had a reservation — with no
-- reservation nothing ever left stock. The over-dispatch check read and then
-- wrote, so two dispatches scheduled at once could ship more than ordered.
--
-- After:
--   * dispatch_advance moves a dispatch along fixed steps:
--       scheduled  → in_transit | delivered | cancelled
--       in_transit → delivered | pod_uploaded | cancelled
--       delivered  → pod_uploaded | closed
--       pod_uploaded → closed
--     Cancelling needs an admin/manager.
--   * Stock leaves when the dispatch leaves 'scheduled' (or, for dispatches that
--     were already on the road before this change, when they are delivered):
--     the order line's reservation is used first, the rest comes from the
--     warehouse with enough free stock; if there isn't enough anywhere the move
--     is refused with the numbers. Done once (dispatch.stock_issued_at).
--   * Cancelling an in-transit dispatch puts the stock back (new movement type
--     'dispatch_return').
--   * Logins can't set a dispatch's stage, dates or stock fields directly; lines
--     change only while it is scheduled; a line can't take an order line past
--     its ordered quantity (checked under a lock on the order line).

SET client_min_messages = warning;

-- ─── 1. Columns + new movement type ──────────────────────────────────────
ALTER TABLE public.dispatch
  ADD COLUMN IF NOT EXISTS stock_issued_at   TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS stock_returned_at TIMESTAMPTZ;

ALTER TABLE public.stock_movement DROP CONSTRAINT IF EXISTS stock_movement_movement_type_check;
ALTER TABLE public.stock_movement ADD CONSTRAINT stock_movement_movement_type_check
  CHECK (movement_type IN ('receipt', 'direct_issue', 'dispatch_issue', 'transfer_in', 'transfer_out',
                           'adjustment_plus', 'adjustment_minus', 'sample_issue', 'reservation_in',
                           'reservation_out', 'return_to_vendor', 'dispatch_return'));

-- Ledger trigger: same as 0076, plus 'dispatch_return' (goods back to free stock).
CREATE OR REPLACE FUNCTION public.trg_fn_stock_movement_apply()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM warehouse w WHERE w.id = NEW.warehouse_id AND w.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'Stock movement refused: warehouse % does not belong to this company', NEW.warehouse_id
      USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM product p WHERE p.id = NEW.product_id AND p.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'Stock movement refused: product % does not belong to this company', NEW.product_id
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO stock (tenant_id, warehouse_id, product_id)
  VALUES (NEW.tenant_id, NEW.warehouse_id, NEW.product_id)
  ON CONFLICT (warehouse_id, product_id) DO NOTHING;

  IF NEW.movement_type IN ('receipt', 'transfer_in', 'adjustment_plus', 'dispatch_return') THEN
    UPDATE stock
    SET available_qty = available_qty + NEW.quantity,
        last_movement_at = NEW.created_at, updated_at = now()
    WHERE tenant_id = NEW.tenant_id
      AND warehouse_id = NEW.warehouse_id AND product_id = NEW.product_id;

  ELSIF NEW.movement_type IN ('direct_issue', 'transfer_out', 'adjustment_minus',
                              'sample_issue', 'return_to_vendor') THEN
    UPDATE stock
    SET available_qty = available_qty - NEW.quantity,
        last_movement_at = NEW.created_at, updated_at = now()
    WHERE tenant_id = NEW.tenant_id
      AND warehouse_id = NEW.warehouse_id AND product_id = NEW.product_id;

  ELSIF NEW.movement_type = 'reservation_in' THEN
    UPDATE stock
    SET available_qty = available_qty - NEW.quantity,
        reserved_qty  = reserved_qty  + NEW.quantity,
        last_movement_at = NEW.created_at, updated_at = now()
    WHERE tenant_id = NEW.tenant_id
      AND warehouse_id = NEW.warehouse_id AND product_id = NEW.product_id;

  ELSIF NEW.movement_type = 'reservation_out' THEN
    UPDATE stock
    SET reserved_qty  = reserved_qty  - NEW.quantity,
        available_qty = available_qty + NEW.quantity,
        last_movement_at = NEW.created_at, updated_at = now()
    WHERE tenant_id = NEW.tenant_id
      AND warehouse_id = NEW.warehouse_id AND product_id = NEW.product_id;

  ELSIF NEW.movement_type = 'dispatch_issue' THEN
    UPDATE stock
    SET reserved_qty = reserved_qty - NEW.quantity,
        last_movement_at = NEW.created_at, updated_at = now()
    WHERE tenant_id = NEW.tenant_id
      AND warehouse_id = NEW.warehouse_id AND product_id = NEW.product_id;

  ELSE
    RAISE EXCEPTION 'Stock movement type % has no stock effect defined', NEW.movement_type;
  END IF;

  RETURN NEW;
END;
$$;

-- ─── 2. Stock out / back for one dispatch (internal helpers) ─────────────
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
    SELECT dl.id, dl.sales_order_line_id, dl.quantity, dl.sku_code,
           COALESCE(sol.product_id,
                    (SELECT p.id FROM public.product p
                      WHERE p.tenant_id = p_tenant_id AND p.sku_code = dl.sku_code
                        AND p.deleted_at IS NULL LIMIT 1)) AS product_id
      FROM public.dispatch_line dl
      LEFT JOIN public.sales_order_line sol ON sol.id = dl.sales_order_line_id
     WHERE dl.dispatch_id = p_dispatch_id
     ORDER BY dl.sort_order, dl.id
  LOOP
    CONTINUE WHEN l.product_id IS NULL;   -- not a stocked item (service, ad-hoc line)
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

CREATE OR REPLACE FUNCTION public.stab_dispatch_return_stock(p_dispatch_id UUID, p_tenant_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.stock_movement
    (tenant_id, warehouse_id, product_id, movement_type, quantity, reason_code,
     related_entity_type, related_entity_id, actor_id, remark)
  SELECT p_tenant_id, m.warehouse_id, m.product_id, 'dispatch_return', SUM(m.quantity), 'dispatch_cancelled',
         'dispatch', p_dispatch_id, auth.uid(), 'Dispatch cancelled — stock back'
    FROM public.stock_movement m
   WHERE m.related_entity_type = 'dispatch' AND m.related_entity_id = p_dispatch_id
     AND m.tenant_id = p_tenant_id
     AND m.movement_type IN ('dispatch_issue', 'direct_issue')
   GROUP BY m.warehouse_id, m.product_id;
END;
$$;

REVOKE ALL ON FUNCTION public.stab_dispatch_issue_stock(UUID, UUID)  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.stab_dispatch_return_stock(UUID, UUID) FROM PUBLIC, anon, authenticated;

-- ─── 3. dispatch_advance: the only way a login moves a dispatch ──────────
CREATE OR REPLACE FUNCTION public.dispatch_advance(
  p_dispatch_id    UUID,
  p_stage_key      TEXT,
  p_remark         TEXT DEFAULT NULL,
  p_pod_url        TEXT DEFAULT NULL,
  p_pod_signature  TEXT DEFAULT NULL
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid     UUID := auth.uid();
  v_tenant  UUID := public.current_tenant_id();
  d         RECORD;
  v_from    TEXT;
  v_to_id   UUID;
  v_ok      BOOLEAN;
  v_has_moves BOOLEAN;
BEGIN
  IF v_uid IS NULL OR v_tenant IS NULL THEN
    RAISE EXCEPTION 'Please sign in again' USING ERRCODE = '42501';
  END IF;
  IF public.is_dealer_login() THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  IF p_stage_key = 'cancelled' AND NOT public.is_tenant_manager() THEN
    RAISE EXCEPTION 'Only admins or managers can cancel a dispatch' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO d FROM public.dispatch
   WHERE id = p_dispatch_id AND tenant_id = v_tenant AND deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Dispatch not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT stage_key INTO v_from FROM public.dispatch_stage WHERE id = d.current_stage_id;
  SELECT id INTO v_to_id FROM public.dispatch_stage
   WHERE stage_key = p_stage_key AND tenant_id IS NULL;
  IF v_to_id IS NULL THEN
    RAISE EXCEPTION 'Unknown dispatch stage %', p_stage_key USING ERRCODE = '22023';
  END IF;

  v_ok := CASE v_from
    WHEN 'scheduled'    THEN p_stage_key IN ('in_transit', 'delivered', 'cancelled')
    WHEN 'in_transit'   THEN p_stage_key IN ('delivered', 'pod_uploaded', 'cancelled')
    WHEN 'delivered'    THEN p_stage_key IN ('pod_uploaded', 'closed')
    WHEN 'pod_uploaded' THEN p_stage_key IN ('closed')
    ELSE FALSE
  END;
  IF NOT v_ok THEN
    RAISE EXCEPTION '%', CASE
      WHEN v_from = p_stage_key THEN format('This dispatch is already %s', replace(v_from, '_', ' '))
      WHEN v_from IN ('closed', 'cancelled') THEN format('This dispatch is %s', v_from)
      ELSE format('A %s dispatch can''t be marked %s', replace(v_from, '_', ' '), replace(p_stage_key, '_', ' '))
    END USING ERRCODE = '22023';
  END IF;
  IF p_stage_key = 'pod_uploaded' AND COALESCE(p_pod_url, '') = '' THEN
    RAISE EXCEPTION 'Proof of delivery file is required' USING ERRCODE = '22023';
  END IF;

  PERFORM set_config('stab.trusted', 'on', true);

  -- Stock leaves when the dispatch leaves 'scheduled'. A dispatch that was
  -- already on the road before this change gets it on delivery, unless a
  -- background job already moved stock for it.
  IF d.stock_issued_at IS NULL AND (
       v_from = 'scheduled' AND p_stage_key <> 'cancelled'
       OR v_from = 'in_transit' AND p_stage_key IN ('delivered', 'pod_uploaded')
     ) THEN
    SELECT EXISTS (
      SELECT 1 FROM public.stock_movement m
       WHERE m.related_entity_type = 'dispatch' AND m.related_entity_id = d.id
         AND m.movement_type IN ('dispatch_issue', 'direct_issue')
    ) INTO v_has_moves;
    IF NOT v_has_moves THEN
      PERFORM public.stab_dispatch_issue_stock(d.id, v_tenant);
    END IF;
    UPDATE public.dispatch SET stock_issued_at = now() WHERE id = d.id;
  END IF;

  -- Cancelling a dispatch whose stock already left puts it back.
  IF p_stage_key = 'cancelled' AND d.stock_issued_at IS NOT NULL AND d.stock_returned_at IS NULL THEN
    PERFORM public.stab_dispatch_return_stock(d.id, v_tenant);
    UPDATE public.dispatch SET stock_returned_at = now() WHERE id = d.id;
  END IF;

  UPDATE public.dispatch
     SET current_stage_id = v_to_id,
         dispatched_at = CASE WHEN p_stage_key IN ('in_transit', 'delivered', 'pod_uploaded')
                              THEN COALESCE(dispatched_at, now()) ELSE dispatched_at END,
         delivered_at  = CASE WHEN p_stage_key IN ('delivered', 'pod_uploaded')
                              THEN COALESCE(delivered_at, now()) ELSE delivered_at END,
         pod_url            = CASE WHEN p_stage_key = 'pod_uploaded' THEN p_pod_url ELSE pod_url END,
         pod_signature_name = CASE WHEN p_stage_key = 'pod_uploaded' THEN NULLIF(p_pod_signature, '') ELSE pod_signature_name END,
         pod_uploaded_at    = CASE WHEN p_stage_key = 'pod_uploaded' THEN now() ELSE pod_uploaded_at END,
         pod_uploaded_by    = CASE WHEN p_stage_key = 'pod_uploaded' THEN v_uid ELSE pod_uploaded_by END,
         updated_at = now(),
         updated_by = v_uid
   WHERE id = d.id;

  INSERT INTO public.dispatch_stage_history
    (tenant_id, dispatch_id, from_stage_id, to_stage_id, actor_id, remark)
  VALUES (v_tenant, d.id, d.current_stage_id, v_to_id, v_uid,
          COALESCE(NULLIF(p_remark, ''), CASE WHEN p_stage_key = 'pod_uploaded' THEN 'POD captured' END));

  RETURN v_from;   -- the stage it came from, so the app knows what changed
END;
$$;

REVOKE ALL ON FUNCTION public.dispatch_advance(UUID, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dispatch_advance(UUID, TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- ─── 4. Guards ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.guard_dispatch_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key TEXT;
BEGIN
  IF auth.uid() IS NULL OR public.stab_trusted_write() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT stage_key INTO v_key FROM public.dispatch_stage WHERE id = NEW.current_stage_id;
    IF v_key IS DISTINCT FROM 'scheduled'
       OR NEW.dispatched_at IS NOT NULL OR NEW.delivered_at IS NOT NULL
       OR NEW.stock_issued_at IS NOT NULL OR NEW.stock_returned_at IS NOT NULL
       OR NEW.pod_url IS NOT NULL OR NEW.pod_uploaded_at IS NOT NULL THEN
      RAISE EXCEPTION 'A new dispatch must start as scheduled' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.current_stage_id IS DISTINCT FROM OLD.current_stage_id
     OR NEW.dispatched_at IS DISTINCT FROM OLD.dispatched_at
     OR NEW.delivered_at IS DISTINCT FROM OLD.delivered_at
     OR NEW.stock_issued_at IS DISTINCT FROM OLD.stock_issued_at
     OR NEW.stock_returned_at IS DISTINCT FROM OLD.stock_returned_at
     OR NEW.pod_url IS DISTINCT FROM OLD.pod_url
     OR NEW.pod_signature_name IS DISTINCT FROM OLD.pod_signature_name
     OR NEW.pod_uploaded_at IS DISTINCT FROM OLD.pod_uploaded_at
     OR NEW.pod_uploaded_by IS DISTINCT FROM OLD.pod_uploaded_by
     OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at AND OLD.stock_issued_at IS NOT NULL
     OR NEW.sales_order_id IS DISTINCT FROM OLD.sales_order_id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    RAISE EXCEPTION 'Use the dispatch actions (in transit, delivered, POD, close, cancel) to move a dispatch'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_dispatch_write ON public.dispatch;
CREATE TRIGGER trg_guard_dispatch_write
  BEFORE INSERT OR UPDATE ON public.dispatch
  FOR EACH ROW EXECUTE FUNCTION public.guard_dispatch_write();

-- Lines: only while the dispatch is scheduled (and stock hasn't moved), and
-- never past the ordered quantity of the order line. The order line is locked
-- so two dispatches scheduled at once are counted one after the other. This
-- check applies to server code too.
CREATE OR REPLACE FUNCTION public.guard_dispatch_line_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r          RECORD;
  v_key      TEXT;
  v_issued   TIMESTAMPTZ;
  v_ordered  NUMERIC;
  v_sku      TEXT;
  v_unit     TEXT;
  v_shipped  NUMERIC;
BEGIN
  r := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;

  IF auth.uid() IS NOT NULL AND NOT public.stab_trusted_write() THEN
    SELECT s.stage_key, d.stock_issued_at INTO v_key, v_issued
      FROM public.dispatch d JOIN public.dispatch_stage s ON s.id = d.current_stage_id
     WHERE d.id = r.dispatch_id;
    IF v_key IS DISTINCT FROM 'scheduled' OR v_issued IS NOT NULL THEN
      RAISE EXCEPTION 'Lines can only be changed while the dispatch is scheduled' USING ERRCODE = '42501';
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.dispatch_id IS DISTINCT FROM OLD.dispatch_id THEN
      RAISE EXCEPTION 'A dispatch line can''t be moved to another dispatch' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF TG_OP <> 'DELETE' AND NEW.sales_order_line_id IS NOT NULL THEN
    SELECT quantity, sku_code, unit INTO v_ordered, v_sku, v_unit
      FROM public.sales_order_line WHERE id = NEW.sales_order_line_id FOR UPDATE;
    SELECT COALESCE(SUM(dl.quantity), 0) INTO v_shipped
      FROM public.dispatch_line dl
      JOIN public.dispatch d ON d.id = dl.dispatch_id
      JOIN public.dispatch_stage s ON s.id = d.current_stage_id
     WHERE dl.sales_order_line_id = NEW.sales_order_line_id
       AND dl.id <> NEW.id
       AND d.deleted_at IS NULL
       AND s.stage_key <> 'cancelled';
    IF v_ordered IS NOT NULL AND v_shipped + NEW.quantity > v_ordered + 0.0001 THEN
      RAISE EXCEPTION '%: cannot dispatch % % — % already on other dispatches, only % remaining of % ordered',
        COALESCE(v_sku, 'Line'), trim_scale(NEW.quantity), COALESCE(v_unit, ''), trim_scale(v_shipped),
        trim_scale(GREATEST(v_ordered - v_shipped, 0)), trim_scale(v_ordered)
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_dispatch_line_write ON public.dispatch_line;
CREATE TRIGGER trg_guard_dispatch_line_write
  BEFORE INSERT OR UPDATE OR DELETE ON public.dispatch_line
  FOR EACH ROW EXECUTE FUNCTION public.guard_dispatch_line_write();

REVOKE ALL ON FUNCTION public.guard_dispatch_write()      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_dispatch_line_write() FROM PUBLIC, anon, authenticated;

RESET client_min_messages;
