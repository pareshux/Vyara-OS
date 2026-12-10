-- capability: sell (SAL-06), buy (PUR-01)
-- STAB-06b — one quote becomes at most one order; a PO line can never be
-- billed for more than was received.
--
-- SAL-06: both "Create order" and the quote-won background job checked for an
-- existing order and then inserted one, so two at once could both create an
-- order. A guard trigger now locks the quote and refuses a second live order
-- for it, whoever inserts it. Orders that already share a quote are left as
-- they are (a unique index would fail on them).
--
-- PUR-01: the billing check counted only approved bills, so two open bills
-- could each claim all the received goods and both be approved. Approval now
-- runs in vendor_bill_approve, which locks the bill and its PO lines and
-- refuses to bill more than was received. The same function, in check-only
-- mode, also counts other submitted bills before a bill is submitted.

SET client_min_messages = warning;

-- ─────────────────────────────────────────────────────────────
-- SAL-06 — one live order per quote
-- ─────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.guard_sales_order_one_per_quote()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_existing TEXT;
BEGIN
  IF NEW.quote_id IS NULL OR NEW.deleted_at IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND OLD.quote_id IS NOT DISTINCT FROM NEW.quote_id
     AND OLD.deleted_at IS NULL THEN
    RETURN NEW;   -- nothing that affects the one-order rule changed
  END IF;

  -- Lock the quote so two inserts for it run one after the other; the second
  -- then sees the first one's order.
  PERFORM 1 FROM public.quotation WHERE id = NEW.quote_id FOR UPDATE;

  SELECT order_number INTO v_existing
    FROM public.sales_order
   WHERE quote_id = NEW.quote_id
     AND deleted_at IS NULL
     AND id <> NEW.id
   LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'Order % already exists for this quote', COALESCE(v_existing, '')
      USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_sales_order_one_per_quote ON public.sales_order;
CREATE TRIGGER trg_guard_sales_order_one_per_quote
  BEFORE INSERT OR UPDATE OF quote_id, deleted_at ON public.sales_order
  FOR EACH ROW EXECUTE FUNCTION public.guard_sales_order_one_per_quote();

REVOKE ALL ON FUNCTION public.guard_sales_order_one_per_quote() FROM PUBLIC, anon, authenticated;

-- ─────────────────────────────────────────────────────────────
-- PUR-01 — approve a vendor bill under lock
-- ─────────────────────────────────────────────────────────────
-- Called only from server code (trusted client). Returns
--   {"ok": true}                       approved (or check passed)
--   {"ok": false, "error": "...", "status": "<bill status>"}
-- p_from_status: the status the bill must be in ('draft' for the automatic
--   approval at submit, 'submitted' when an approver's decision is copied).
-- p_check_only: run the quantity check (also counting other submitted bills)
--   without changing anything — used before submitting.

CREATE OR REPLACE FUNCTION public.vendor_bill_approve(
  p_tenant_id   UUID,
  p_bill_id     UUID,
  p_from_status TEXT,
  p_actor       UUID DEFAULT NULL,
  p_check_only  BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_bill    RECORD;
  r         RECORD;
  v_pl      RECORD;
  v_open    NUMERIC;
  v_room    NUMERIC;
  v_errors  TEXT[] := ARRAY[]::TEXT[];
BEGIN
  SELECT id, status INTO v_bill
    FROM public.vendor_bill
   WHERE id = p_bill_id AND tenant_id = p_tenant_id AND deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Bill not found');
  END IF;
  IF v_bill.status <> p_from_status THEN
    RETURN jsonb_build_object('ok', false, 'status', v_bill.status,
      'error', format('Bill is already %s', v_bill.status));
  END IF;

  PERFORM set_config('stab.trusted', 'on', true);

  -- One pass per PO line (a bill may have several lines on the same PO line).
  -- Lock in id order so two approvals touching the same lines can't deadlock.
  FOR r IN
    SELECT bl.po_line_id, SUM(bl.quantity) AS qty
      FROM public.vendor_bill_line bl
     WHERE bl.bill_id = p_bill_id AND bl.po_line_id IS NOT NULL
     GROUP BY bl.po_line_id
     ORDER BY bl.po_line_id
  LOOP
    SELECT id, description, qty_received, qty_billed INTO v_pl
      FROM public.purchase_order_line
     WHERE id = r.po_line_id AND tenant_id = p_tenant_id
     FOR UPDATE;
    IF NOT FOUND THEN
      v_errors := v_errors || 'a linked PO line no longer exists';
      CONTINUE;
    END IF;

    v_open := 0;
    IF p_check_only THEN
      SELECT COALESCE(SUM(l.quantity), 0) INTO v_open
        FROM public.vendor_bill_line l
        JOIN public.vendor_bill b ON b.id = l.bill_id
       WHERE l.po_line_id = r.po_line_id
         AND b.id <> p_bill_id
         AND b.status = 'submitted'
         AND b.deleted_at IS NULL;
    END IF;

    v_room := COALESCE(v_pl.qty_received, 0) - COALESCE(v_pl.qty_billed, 0) - v_open;
    IF r.qty > v_room + 0.000001 THEN
      v_errors := v_errors || format(
        '%s: billing %s but only %s can still be billed (received %s, already billed %s%s)',
        COALESCE(NULLIF(v_pl.description, ''), 'PO line'),
        trim_scale(r.qty), trim_scale(GREATEST(v_room, 0)),
        trim_scale(COALESCE(v_pl.qty_received, 0)), trim_scale(COALESCE(v_pl.qty_billed, 0)),
        CASE WHEN v_open > 0 THEN format(', %s on other submitted bills', trim_scale(v_open)) ELSE '' END);

      IF NOT p_check_only THEN
        UPDATE public.vendor_bill_line
           SET match_status = 'qty_over',
               match_notes  = 'Not approved: more than the billable quantity on this PO line.',
               updated_at   = now()
         WHERE bill_id = p_bill_id AND po_line_id = r.po_line_id;
      END IF;
    ELSIF NOT p_check_only THEN
      UPDATE public.purchase_order_line
         SET qty_billed = COALESCE(qty_billed, 0) + r.qty,
             updated_at = now()
       WHERE id = r.po_line_id;
    END IF;
  END LOOP;

  IF array_length(v_errors, 1) > 0 THEN
    IF NOT p_check_only THEN
      -- Keep the line markings, undo any qty_billed already added above.
      FOR r IN
        SELECT bl.po_line_id, SUM(bl.quantity) AS qty
          FROM public.vendor_bill_line bl
         WHERE bl.bill_id = p_bill_id AND bl.po_line_id IS NOT NULL
           AND bl.match_status <> 'qty_over'
         GROUP BY bl.po_line_id
      LOOP
        UPDATE public.purchase_order_line
           SET qty_billed = qty_billed - r.qty
         WHERE id = r.po_line_id;
      END LOOP;
      UPDATE public.vendor_bill
         SET match_status = 'mismatched', match_run_at = now(), updated_at = now()
       WHERE id = p_bill_id;
    END IF;
    RETURN jsonb_build_object('ok', false, 'status', v_bill.status,
      'error', 'Can''t approve — this would bill more than was received. ' || array_to_string(v_errors, '; '));
  END IF;

  IF NOT p_check_only THEN
    UPDATE public.vendor_bill
       SET status       = 'approved',
           approved_at  = now(),
           approved_by  = COALESCE(p_actor, approved_by),
           submitted_at = COALESCE(submitted_at, now()),
           updated_at   = now(),
           updated_by   = COALESCE(p_actor, updated_by)
     WHERE id = p_bill_id;
  END IF;

  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.vendor_bill_approve(UUID, UUID, TEXT, UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.vendor_bill_approve(UUID, UUID, TEXT, UUID, BOOLEAN) TO service_role;

RESET client_min_messages;
