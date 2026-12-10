-- Capability: Delivery (inventory + procurement)
-- STAB-06a — stock transfers and goods receipts happen in one database step.
-- Tracks: STAB-06 (review findings STK-04, STK-20)
--
-- Before: Ship / Receive / Cancel on a transfer, and Post on a goods receipt,
-- were a series of separate writes from the app with no lock and no status
-- check at the moment of writing. A transfer whose second line lacked stock
-- had already moved the first line, stayed Draft, and moved it again on the
-- next click (6 ACs lost from the books); two people clicking Ship together
-- moved the stock twice; Cancel put nothing back. A goods receipt whose stock
-- insert failed stayed Posted with the PO marked received but no stock added
-- (the error was only logged). A manager could also set a transfer or a GRN
-- to shipped / completed / posted directly through the API, with no stock
-- movement at all.
--
-- After: stock_transfer_ship / _complete / _cancel and grn_post are database
-- functions. Each locks the record, checks its status, checks stock, and does
-- every step (stock ledger, PO lines, PO status, record status) in one
-- transaction — all of it happens or none of it does. Transfers and GRNs can
-- change status only through these functions; their lines can change only
-- while the record is a draft.
--
-- Pattern for the functions in STAB-06: SECURITY DEFINER, check the caller's
-- role and company themselves, then set the transaction-local flag
-- `stab.trusted` so the guard triggers know the write comes from a checked
-- function. A login cannot set that flag (set_config is not exposed by the API).
--
-- Safe to run more than once.

SET client_min_messages = warning;

CREATE OR REPLACE FUNCTION public.stab_trusted_write()
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT COALESCE(current_setting('stab.trusted', true), '') = 'on';
$$;


-- ─── 1. transfers ──────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.stock_transfer_move(p_transfer_id UUID, p_action TEXT, p_reason TEXT DEFAULT NULL)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  tid   UUID := public.current_tenant_id();
  uid   UUID := auth.uid();
  t     RECORD;
  l     RECORD;
  avail NUMERIC;
  wh    UUID;
  mtype TEXT;
  reason_code TEXT;
  new_status TEXT;
BEGIN
  IF uid IS NULL OR tid IS NULL THEN
    RAISE EXCEPTION 'Please sign in again' USING ERRCODE = '42501';
  END IF;
  IF NOT public.is_tenant_manager() THEN
    RAISE EXCEPTION 'Only admins or managers can move stock between warehouses' USING ERRCODE = '42501';
  END IF;
  IF p_action NOT IN ('ship', 'complete', 'cancel') THEN
    RAISE EXCEPTION 'Unknown transfer action' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO t FROM public.stock_transfer
   WHERE id = p_transfer_id AND tenant_id = tid AND deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transfer not found' USING ERRCODE = 'P0002';
  END IF;

  IF p_action = 'ship' AND t.status <> 'draft' THEN
    RAISE EXCEPTION 'This transfer is already %', replace(t.status, '_', ' ') USING ERRCODE = 'P0001';
  ELSIF p_action = 'complete' AND t.status <> 'in_transit' THEN
    RAISE EXCEPTION 'Only a transfer in transit can be received (this one is %)', replace(t.status, '_', ' ')
      USING ERRCODE = 'P0001';
  ELSIF p_action = 'cancel' AND t.status NOT IN ('draft', 'in_transit') THEN
    RAISE EXCEPTION 'A % transfer cannot be cancelled', replace(t.status, '_', ' ') USING ERRCODE = 'P0001';
  END IF;
  IF p_action = 'cancel' AND COALESCE(btrim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Please give a reason for cancelling' USING ERRCODE = '22023';
  END IF;
  IF p_action = 'ship' AND NOT EXISTS (SELECT 1 FROM public.stock_transfer_line WHERE stock_transfer_id = t.id) THEN
    RAISE EXCEPTION 'This transfer has no lines' USING ERRCODE = 'P0001';
  END IF;

  PERFORM set_config('stab.trusted', 'on', true);

  -- what moves where
  IF p_action = 'ship' THEN
    wh := t.from_warehouse_id; mtype := 'transfer_out'; reason_code := 'transfer'; new_status := 'in_transit';
  ELSIF p_action = 'complete' THEN
    wh := t.to_warehouse_id;   mtype := 'transfer_in';  reason_code := 'transfer'; new_status := 'completed';
  ELSIF t.status = 'in_transit' THEN
    wh := t.from_warehouse_id; mtype := 'transfer_in';  reason_code := 'transfer_cancelled'; new_status := 'cancelled';
  ELSE
    wh := NULL;                                                                  new_status := 'cancelled';
  END IF;

  IF wh IS NOT NULL THEN
    FOR l IN
      SELECT tl.product_id, tl.quantity, p.sku_code
        FROM public.stock_transfer_line tl
        JOIN public.product p ON p.id = tl.product_id
       WHERE tl.stock_transfer_id = t.id
       ORDER BY tl.sort_order, tl.id
    LOOP
      IF mtype = 'transfer_out' THEN
        SELECT available_qty INTO avail FROM public.stock
         WHERE tenant_id = tid AND warehouse_id = wh AND product_id = l.product_id
         FOR UPDATE;
        IF COALESCE(avail, 0) < l.quantity THEN
          RAISE EXCEPTION 'Not enough % at the source warehouse: % needed, % available',
            l.sku_code, trim_scale(l.quantity), trim_scale(COALESCE(avail, 0)) USING ERRCODE = 'P0001';
        END IF;
      END IF;
      INSERT INTO public.stock_movement
        (tenant_id, warehouse_id, product_id, movement_type, quantity, reason_code,
         related_entity_type, related_entity_id, actor_id, remark)
      VALUES
        (tid, wh, l.product_id, mtype, l.quantity, reason_code,
         'stock_transfer', t.id, uid,
         CASE p_action WHEN 'ship' THEN 'Shipped' WHEN 'complete' THEN 'Received'
                       ELSE 'Cancellation reversal: ' || btrim(p_reason) END);
    END LOOP;
  END IF;

  UPDATE public.stock_transfer
     SET status       = new_status,
         shipped_at   = CASE WHEN p_action = 'ship' THEN now() ELSE shipped_at END,
         completed_at = CASE WHEN p_action = 'complete' THEN now() ELSE completed_at END,
         notes        = CASE WHEN p_action = 'cancel' THEN btrim(p_reason) ELSE notes END,
         updated_at   = now(),
         updated_by   = uid
   WHERE id = t.id;

  RETURN new_status;
END $$;

CREATE OR REPLACE FUNCTION public.guard_stock_transfer_write()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR public.stab_trusted_write() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS DISTINCT FROM 'draft' OR NEW.shipped_at IS NOT NULL OR NEW.completed_at IS NOT NULL THEN
      RAISE EXCEPTION 'A new transfer must start as a draft' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    RAISE EXCEPTION 'A transfer cannot move to another company' USING ERRCODE = '42501';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     OR NEW.shipped_at IS DISTINCT FROM OLD.shipped_at
     OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
     OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    RAISE EXCEPTION 'Use Ship, Receive or Cancel to move a transfer' USING ERRCODE = '42501';
  END IF;
  IF OLD.status <> 'draft' AND (NEW.from_warehouse_id IS DISTINCT FROM OLD.from_warehouse_id
                               OR NEW.to_warehouse_id IS DISTINCT FROM OLD.to_warehouse_id) THEN
    RAISE EXCEPTION 'Warehouses on a transfer are fixed once it is shipped' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_guard_stock_transfer_write ON public.stock_transfer;
CREATE TRIGGER trg_guard_stock_transfer_write
  BEFORE INSERT OR UPDATE ON public.stock_transfer
  FOR EACH ROW EXECUTE FUNCTION public.guard_stock_transfer_write();

DROP TRIGGER IF EXISTS trg_guard_stock_transfer_line_write ON public.stock_transfer_line;
CREATE TRIGGER trg_guard_stock_transfer_line_write
  BEFORE INSERT OR UPDATE OR DELETE ON public.stock_transfer_line
  FOR EACH ROW EXECUTE FUNCTION public.guard_draft_only_child_write('stock_transfer', 'stock_transfer_id');


-- ─── 2. goods receipt posting ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.grn_post(p_grn_id UUID)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  tid UUID := public.current_tenant_id();
  uid UUID := auth.uid();
  g   RECORD;
  po  RECORD;
  l   RECORD;
  n   INTEGER;
  all_done BOOLEAN;
  any_recv BOOLEAN;
  new_po_status TEXT;
BEGIN
  IF uid IS NULL OR tid IS NULL THEN
    RAISE EXCEPTION 'Please sign in again' USING ERRCODE = '42501';
  END IF;
  IF NOT public.is_tenant_manager() THEN
    RAISE EXCEPTION 'Only admins or managers can post a goods receipt' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO g FROM public.goods_receipt_note
   WHERE id = p_grn_id AND tenant_id = tid AND deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Goods receipt not found' USING ERRCODE = 'P0002';
  END IF;
  IF g.status <> 'draft' THEN
    RAISE EXCEPTION 'This goods receipt is already %', g.status USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.goods_receipt_note_line WHERE grn_id = g.id) THEN
    RAISE EXCEPTION 'This goods receipt has no lines' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO po FROM public.purchase_order
   WHERE id = g.po_id AND tenant_id = tid AND deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The purchase order for this receipt was not found' USING ERRCODE = 'P0002';
  END IF;
  IF po.status NOT IN ('approved', 'sent', 'partly_received', 'received') THEN
    RAISE EXCEPTION 'The purchase order is % — goods can''t be received against it', replace(po.status, '_', ' ')
      USING ERRCODE = 'P0001';
  END IF;

  PERFORM set_config('stab.trusted', 'on', true);

  -- 1. PO lines
  FOR l IN SELECT * FROM public.goods_receipt_note_line WHERE grn_id = g.id LOOP
    UPDATE public.purchase_order_line
       SET qty_received = COALESCE(qty_received, 0) + COALESCE(l.qty_accepted, 0),
           qty_rejected = COALESCE(qty_rejected, 0) + COALESCE(l.qty_rejected, 0),
           updated_at   = now()
     WHERE id = l.po_line_id AND po_id = po.id;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n = 0 THEN
      RAISE EXCEPTION 'A line on this receipt no longer matches the purchase order' USING ERRCODE = 'P0001';
    END IF;

    -- 2. stock, for product lines with accepted quantity
    IF l.product_id IS NOT NULL AND COALESCE(l.qty_accepted, 0) > 0 THEN
      INSERT INTO public.stock_movement
        (tenant_id, warehouse_id, product_id, movement_type, quantity, reason_code,
         related_entity_type, related_entity_id, actor_id, remark)
      VALUES
        (tid, g.warehouse_id, l.product_id, 'receipt', l.qty_accepted, 'purchase',
         'goods_receipt_note', g.id, uid, NULL);
    END IF;
  END LOOP;

  -- 3. PO status
  SELECT bool_and(COALESCE(qty_received, 0) >= COALESCE(quantity, 0)),
         bool_or(COALESCE(qty_received, 0) > 0)
    INTO all_done, any_recv
    FROM public.purchase_order_line WHERE po_id = po.id;
  new_po_status := CASE WHEN all_done THEN 'received' WHEN any_recv THEN 'partly_received' ELSE po.status END;
  UPDATE public.purchase_order
     SET status = new_po_status, updated_at = now(), updated_by = uid
   WHERE id = po.id AND status IS DISTINCT FROM new_po_status;

  -- 4. the receipt itself
  UPDATE public.goods_receipt_note
     SET status = 'posted', posted_at = now(), posted_by = uid, updated_at = now(), updated_by = uid
   WHERE id = g.id;

  RETURN new_po_status;
END $$;

CREATE OR REPLACE FUNCTION public.guard_goods_receipt_write()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR public.stab_trusted_write() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS DISTINCT FROM 'draft' OR NEW.posted_at IS NOT NULL OR NEW.posted_by IS NOT NULL THEN
      RAISE EXCEPTION 'A new goods receipt must start as a draft' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.po_id IS DISTINCT FROM OLD.po_id THEN
    RAISE EXCEPTION 'A goods receipt cannot move to another order or company' USING ERRCODE = '42501';
  END IF;
  IF OLD.status <> 'draft' THEN
    RAISE EXCEPTION 'A % goods receipt can''t be changed', OLD.status USING ERRCODE = '42501';
  END IF;
  IF NEW.status NOT IN ('draft', 'cancelled')
     OR NEW.posted_at IS DISTINCT FROM OLD.posted_at OR NEW.posted_by IS DISTINCT FROM OLD.posted_by THEN
    RAISE EXCEPTION 'Use Post to post a goods receipt' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_guard_goods_receipt_write ON public.goods_receipt_note;
CREATE TRIGGER trg_guard_goods_receipt_write
  BEFORE INSERT OR UPDATE ON public.goods_receipt_note
  FOR EACH ROW EXECUTE FUNCTION public.guard_goods_receipt_write();

DROP TRIGGER IF EXISTS trg_guard_goods_receipt_line_write ON public.goods_receipt_note_line;
CREATE TRIGGER trg_guard_goods_receipt_line_write
  BEFORE INSERT OR UPDATE OR DELETE ON public.goods_receipt_note_line
  FOR EACH ROW EXECUTE FUNCTION public.guard_draft_only_child_write('goods_receipt_note', 'grn_id');


-- ─── 3. who may call ──────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.stock_transfer_move(UUID, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.grn_post(UUID) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.stock_transfer_move(UUID, TEXT, TEXT) FROM anon';
    EXECUTE 'REVOKE ALL ON FUNCTION public.grn_post(UUID) FROM anon';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.stock_transfer_move(UUID, TEXT, TEXT) TO authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.grn_post(UUID) TO authenticated';
  END IF;
END $$;

RESET client_min_messages;
