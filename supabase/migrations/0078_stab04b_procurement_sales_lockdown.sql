-- Capability: Delivery (procurement) + Relationship (vendor) + Revenue (price lists, quotes)
-- STAB-04b — procurement and sales money/status changes only through checked server code.
-- Tracks: STAB-04 (review findings PUR-03, SAL-22)
--
-- Before: every procurement and pricing table had one "anyone in the company
-- may do anything" rule. With their own login a site engineer could set a PO
-- or a vendor bill to approved, mark a bill paid, redirect a vendor's bank
-- account, change a price-list rate, and set a draft quote straight to won.
--
-- After:
--   * Procurement tables (PO, GRN, return to vendor, RFQ, requisition, vendor
--     bill, vendor payment, blanket PO, job work, vendor master) and price
--     lists: everyone in the company can read; only admins and managers can
--     write (role read from user_profile, not the token).
--   * Approval and payment fields (PO/PR/bill approval, bill paid amounts,
--     PO line billed qty) are refused from a user login; the app writes them
--     through server code (lib/supabase/trusted.ts) after its own checks.
--   * Amounts on a PO, requisition or bill are frozen once it leaves draft.
--   * A vendor's bank details can only be changed by the owner (admin), and
--     every bank-detail change is written to audit_log.
--   * Quotes: reps keep creating and sending quotes, but a quote can only move
--     one step at a time (draft → sent → won/lost), won/lost are final, and
--     prices and lines are frozen unless the quote is a draft or a revision.
--
-- Writes from the service key (auth.uid() IS NULL) skip the guard triggers:
-- that is the checked server code and the Inngest jobs.
--
-- Safe to run more than once.


-- ─── 1. Read for everyone in the company, write for admins + managers ──────
DO $$
DECLARE
  t   TEXT;
  has_deleted BOOLEAN;
  tables TEXT[] := ARRAY[
    'purchase_order', 'purchase_order_line',
    'goods_receipt_note', 'goods_receipt_note_line',
    'return_to_vendor', 'return_to_vendor_line',
    'request_for_quotation', 'request_for_quotation_line',
    'request_for_quotation_vendor', 'request_for_quotation_response',
    'purchase_requisition', 'purchase_requisition_line',
    'vendor_bill', 'vendor_bill_line',
    'vendor_payment', 'vendor_payment_allocation',
    'blanket_po', 'job_work_challan',
    'vendor',
    'price_list', 'price_list_entry'
  ];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      RAISE NOTICE 'STAB-04b: table % not found, skipped', t;
      CONTINUE;
    END IF;

    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = t AND column_name = 'deleted_at'
    ) INTO has_deleted;

    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_insert    ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_read      ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS manager_insert   ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS manager_update   ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS manager_delete   ON public.%I', t);

    -- Same read rule as before (hides soft-deleted rows where the table has them).
    IF has_deleted THEN
      EXECUTE format(
        'CREATE POLICY tenant_read ON public.%I FOR SELECT
           USING (tenant_id = current_tenant_id() AND deleted_at IS NULL)', t);
    ELSE
      EXECUTE format(
        'CREATE POLICY tenant_read ON public.%I FOR SELECT
           USING (tenant_id = current_tenant_id())', t);
    END IF;

    EXECUTE format(
      'CREATE POLICY manager_insert ON public.%I FOR INSERT
         WITH CHECK (tenant_id = current_tenant_id() AND public.is_tenant_manager())', t);
    -- No deleted_at in WITH CHECK, so a manager can still soft-delete a draft.
    EXECUTE format(
      'CREATE POLICY manager_update ON public.%I FOR UPDATE
         USING (tenant_id = current_tenant_id() AND public.is_tenant_manager())
         WITH CHECK (tenant_id = current_tenant_id() AND public.is_tenant_manager())', t);
    EXECUTE format(
      'CREATE POLICY manager_delete ON public.%I FOR DELETE
         USING (tenant_id = current_tenant_id() AND public.is_tenant_manager())', t);
  END LOOP;
END $$;


-- ─── 2. purchase_order: approval is server-only; amounts frozen after draft ─
CREATE OR REPLACE FUNCTION public.guard_purchase_order_write()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;  -- checked server code

  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS DISTINCT FROM 'draft'
       OR NEW.approval_request_id IS NOT NULL OR NEW.submitted_at IS NOT NULL
       OR NEW.approved_at IS NOT NULL OR NEW.approved_by IS NOT NULL
       OR NEW.sent_at IS NOT NULL THEN
      RAISE EXCEPTION 'A new purchase order must start as a draft' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    RAISE EXCEPTION 'A purchase order cannot move to another company' USING ERRCODE = '42501';
  END IF;

  IF NEW.approval_request_id IS DISTINCT FROM OLD.approval_request_id
     OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
     OR NEW.approved_at  IS DISTINCT FROM OLD.approved_at
     OR NEW.approved_by  IS DISTINCT FROM OLD.approved_by THEN
    RAISE EXCEPTION 'Purchase order approval can only be recorded through the approval flow'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status IN ('cancelled', 'closed') THEN
      RAISE EXCEPTION 'A % purchase order cannot change status', OLD.status USING ERRCODE = '42501';
    END IF;
    IF NEW.status IN ('pending_approval', 'approved') THEN
      RAISE EXCEPTION 'Purchase order approval can only be recorded through the approval flow'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.status IN ('sent', 'partly_received', 'received')
       AND OLD.status NOT IN ('approved', 'sent', 'partly_received', 'received') THEN
      RAISE EXCEPTION 'A purchase order must be approved before it is sent or received'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF OLD.status <> 'draft' AND (
       NEW.vendor_id       IS DISTINCT FROM OLD.vendor_id
    OR NEW.subtotal        IS DISTINCT FROM OLD.subtotal
    OR NEW.discount_amount IS DISTINCT FROM OLD.discount_amount
    OR NEW.tax_amount      IS DISTINCT FROM OLD.tax_amount
    OR NEW.total           IS DISTINCT FROM OLD.total) THEN
    RAISE EXCEPTION 'Vendor and amounts on a purchase order are fixed once it leaves draft'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_guard_purchase_order_write ON public.purchase_order;
CREATE TRIGGER trg_guard_purchase_order_write
  BEFORE INSERT OR UPDATE ON public.purchase_order
  FOR EACH ROW EXECUTE FUNCTION public.guard_purchase_order_write();


-- PO lines: commercial fields only while the PO is a draft; billed qty server-only.
-- Received/rejected qty stay writable (goods receipt and returns, managers only).
CREATE OR REPLACE FUNCTION public.guard_purchase_order_line_write()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  parent_status TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  SELECT status INTO parent_status FROM public.purchase_order
   WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.po_id ELSE NEW.po_id END;

  IF TG_OP IN ('INSERT', 'DELETE') THEN
    IF parent_status IS DISTINCT FROM 'draft' THEN
      RAISE EXCEPTION 'Lines can only be added or removed while the purchase order is a draft'
        USING ERRCODE = '42501';
    END IF;
    IF TG_OP = 'INSERT' AND COALESCE(NEW.qty_billed, 0) <> 0 THEN
      RAISE EXCEPTION 'Billed quantity is set by vendor bill approval' USING ERRCODE = '42501';
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF NEW.po_id IS DISTINCT FROM OLD.po_id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    RAISE EXCEPTION 'A purchase order line cannot move' USING ERRCODE = '42501';
  END IF;
  IF NEW.qty_billed IS DISTINCT FROM OLD.qty_billed THEN
    RAISE EXCEPTION 'Billed quantity is set by vendor bill approval' USING ERRCODE = '42501';
  END IF;
  IF parent_status IS DISTINCT FROM 'draft' AND (
       NEW.product_id     IS DISTINCT FROM OLD.product_id
    OR NEW.description    IS DISTINCT FROM OLD.description
    OR NEW.hsn_code       IS DISTINCT FROM OLD.hsn_code
    OR NEW.unit           IS DISTINCT FROM OLD.unit
    OR NEW.quantity       IS DISTINCT FROM OLD.quantity
    OR NEW.rate           IS DISTINCT FROM OLD.rate
    OR NEW.discount_pct   IS DISTINCT FROM OLD.discount_pct
    OR NEW.taxable_value  IS DISTINCT FROM OLD.taxable_value
    OR NEW.is_interstate  IS DISTINCT FROM OLD.is_interstate
    OR NEW.gst_rate_pct   IS DISTINCT FROM OLD.gst_rate_pct
    OR NEW.igst_amount    IS DISTINCT FROM OLD.igst_amount
    OR NEW.cgst_amount    IS DISTINCT FROM OLD.cgst_amount
    OR NEW.sgst_amount    IS DISTINCT FROM OLD.sgst_amount
    OR NEW.amount_total   IS DISTINCT FROM OLD.amount_total) THEN
    RAISE EXCEPTION 'Purchase order lines are fixed once the order leaves draft'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_guard_purchase_order_line_write ON public.purchase_order_line;
CREATE TRIGGER trg_guard_purchase_order_line_write
  BEFORE INSERT OR UPDATE OR DELETE ON public.purchase_order_line
  FOR EACH ROW EXECUTE FUNCTION public.guard_purchase_order_line_write();


-- ─── 3. purchase_requisition: approval server-only; value frozen after draft ─
CREATE OR REPLACE FUNCTION public.guard_purchase_requisition_write()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;  -- checked server code

  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS DISTINCT FROM 'draft'
       OR NEW.approval_request_id IS NOT NULL OR NEW.submitted_at IS NOT NULL
       OR NEW.approved_at IS NOT NULL OR NEW.approved_by IS NOT NULL
       OR NEW.rejected_at IS NOT NULL OR NEW.rejected_by IS NOT NULL
       OR NEW.linked_po_id IS NOT NULL THEN
      RAISE EXCEPTION 'A new requisition must start as a draft' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.approval_request_id IS DISTINCT FROM OLD.approval_request_id
     OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
     OR NEW.approved_at  IS DISTINCT FROM OLD.approved_at
     OR NEW.approved_by  IS DISTINCT FROM OLD.approved_by
     OR NEW.rejected_at  IS DISTINCT FROM OLD.rejected_at
     OR NEW.rejected_by  IS DISTINCT FROM OLD.rejected_by
     OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason THEN
    RAISE EXCEPTION 'Requisition approval can only be recorded through the approval flow'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT (OLD.status = 'draft'    AND NEW.status = 'cancelled')
     AND NOT (OLD.status = 'approved' AND NEW.status = 'po_raised') THEN
    RAISE EXCEPTION 'A requisition cannot move from % to % directly', OLD.status, NEW.status
      USING ERRCODE = '42501';
  END IF;

  IF NEW.linked_po_id IS DISTINCT FROM OLD.linked_po_id AND OLD.status <> 'approved' THEN
    RAISE EXCEPTION 'Only an approved requisition can be linked to a purchase order'
      USING ERRCODE = '42501';
  END IF;

  IF OLD.status <> 'draft' AND NEW.estimated_value IS DISTINCT FROM OLD.estimated_value THEN
    RAISE EXCEPTION 'The value of a requisition is fixed once it leaves draft' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_guard_purchase_requisition_write ON public.purchase_requisition;
CREATE TRIGGER trg_guard_purchase_requisition_write
  BEFORE INSERT OR UPDATE ON public.purchase_requisition
  FOR EACH ROW EXECUTE FUNCTION public.guard_purchase_requisition_write();


-- ─── 4. vendor_bill: approval + paid amounts server-only; amounts frozen ────
CREATE OR REPLACE FUNCTION public.guard_vendor_bill_write()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;  -- checked server code

  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS DISTINCT FROM 'draft'
       OR NEW.approval_request_id IS NOT NULL OR NEW.submitted_at IS NOT NULL
       OR NEW.approved_at IS NOT NULL OR NEW.approved_by IS NOT NULL
       OR COALESCE(NEW.amount_paid, 0) <> 0
       OR NEW.amount_outstanding IS DISTINCT FROM NEW.total THEN
      RAISE EXCEPTION 'A new vendor bill must start as an unpaid draft' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.approval_request_id IS DISTINCT FROM OLD.approval_request_id
     OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
     OR NEW.approved_at  IS DISTINCT FROM OLD.approved_at
     OR NEW.approved_by  IS DISTINCT FROM OLD.approved_by THEN
    RAISE EXCEPTION 'Vendor bill approval can only be recorded through the approval flow'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.amount_paid IS DISTINCT FROM OLD.amount_paid
     OR NEW.amount_outstanding IS DISTINCT FROM OLD.amount_outstanding THEN
    RAISE EXCEPTION 'Paid and outstanding amounts are set by posting a vendor payment'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT (OLD.status = 'draft' AND NEW.status = 'cancelled') THEN
    RAISE EXCEPTION 'A vendor bill cannot move from % to % directly', OLD.status, NEW.status
      USING ERRCODE = '42501';
  END IF;

  IF OLD.status <> 'draft' AND (
       NEW.vendor_id         IS DISTINCT FROM OLD.vendor_id
    OR NEW.po_id             IS DISTINCT FROM OLD.po_id
    OR NEW.vendor_invoice_no IS DISTINCT FROM OLD.vendor_invoice_no
    OR NEW.subtotal          IS DISTINCT FROM OLD.subtotal
    OR NEW.discount_amount   IS DISTINCT FROM OLD.discount_amount
    OR NEW.tax_amount        IS DISTINCT FROM OLD.tax_amount
    OR NEW.round_off         IS DISTINCT FROM OLD.round_off
    OR NEW.total             IS DISTINCT FROM OLD.total
    OR NEW.due_date          IS DISTINCT FROM OLD.due_date) THEN
    RAISE EXCEPTION 'Vendor, invoice and amounts on a bill are fixed once it leaves draft'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_guard_vendor_bill_write ON public.vendor_bill;
CREATE TRIGGER trg_guard_vendor_bill_write
  BEFORE INSERT OR UPDATE ON public.vendor_bill
  FOR EACH ROW EXECUTE FUNCTION public.guard_vendor_bill_write();


-- Lines of a requisition or a vendor bill change only while the parent is a draft.
CREATE OR REPLACE FUNCTION public.guard_draft_only_child_write()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  parent_table TEXT := TG_ARGV[0];
  parent_col   TEXT := TG_ARGV[1];
  parent_id    UUID;
  parent_status TEXT;
  r RECORD;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  r := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  EXECUTE format('SELECT ($1).%I', parent_col) INTO parent_id USING r;
  EXECUTE format('SELECT status FROM public.%I WHERE id = $1', parent_table)
    INTO parent_status USING parent_id;

  IF parent_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'Lines can only be changed while the % is a draft', replace(parent_table, '_', ' ')
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    EXECUTE format('SELECT ($1).%I', parent_col) INTO parent_id USING OLD;
    EXECUTE format('SELECT status FROM public.%I WHERE id = $1', parent_table)
      INTO parent_status USING parent_id;
    IF parent_status IS DISTINCT FROM 'draft' THEN
      RAISE EXCEPTION 'Lines can only be changed while the % is a draft', replace(parent_table, '_', ' ')
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

DROP TRIGGER IF EXISTS trg_guard_vendor_bill_line_write ON public.vendor_bill_line;
CREATE TRIGGER trg_guard_vendor_bill_line_write
  BEFORE INSERT OR UPDATE OR DELETE ON public.vendor_bill_line
  FOR EACH ROW EXECUTE FUNCTION public.guard_draft_only_child_write('vendor_bill', 'bill_id');

DROP TRIGGER IF EXISTS trg_guard_purchase_requisition_line_write ON public.purchase_requisition_line;
CREATE TRIGGER trg_guard_purchase_requisition_line_write
  BEFORE INSERT OR UPDATE OR DELETE ON public.purchase_requisition_line
  FOR EACH ROW EXECUTE FUNCTION public.guard_draft_only_child_write('purchase_requisition', 'pr_id');


-- ─── 5. vendor: only the owner changes bank details; every change audited ──
CREATE OR REPLACE FUNCTION public.guard_vendor_bank_write()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  changed BOOLEAN;
  mask_old TEXT;
  mask_new TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    changed := NEW.bank_account_no IS NOT NULL OR NEW.bank_ifsc IS NOT NULL OR NEW.bank_name IS NOT NULL;
  ELSE
    IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id AND auth.uid() IS NOT NULL THEN
      RAISE EXCEPTION 'A vendor cannot move to another company' USING ERRCODE = '42501';
    END IF;
    changed := NEW.bank_account_no IS DISTINCT FROM OLD.bank_account_no
            OR NEW.bank_ifsc       IS DISTINCT FROM OLD.bank_ifsc
            OR NEW.bank_name       IS DISTINCT FROM OLD.bank_name;
  END IF;

  IF NOT changed THEN RETURN NEW; END IF;

  -- A new vendor can be set up with bank details by a manager (it has no
  -- payments yet); changing an existing vendor's bank details needs the owner.
  IF TG_OP = 'UPDATE' AND auth.uid() IS NOT NULL AND NOT public.is_tenant_admin() THEN
    RAISE EXCEPTION 'Only the owner can change a vendor''s bank details' USING ERRCODE = '42501';
  END IF;

  -- Account numbers are stored in the audit trail as the last 4 digits only.
  mask_new := CASE WHEN NEW.bank_account_no IS NULL THEN NULL
                   ELSE 'xxxx' || right(NEW.bank_account_no, 4) END;
  IF TG_OP = 'UPDATE' THEN
    mask_old := CASE WHEN OLD.bank_account_no IS NULL THEN NULL
                     ELSE 'xxxx' || right(OLD.bank_account_no, 4) END;
  END IF;

  INSERT INTO public.audit_log (tenant_id, entity_type, entity_id, action, actor_id, actor_role, old_value, new_value)
  VALUES (
    NEW.tenant_id, 'vendor', NEW.id,
    CASE WHEN TG_OP = 'INSERT' THEN 'vendor_bank_details_set' ELSE 'vendor_bank_details_changed' END,
    auth.uid(),
    CASE WHEN auth.uid() IS NULL THEN 'server' ELSE public.current_profile_role() END,
    CASE WHEN TG_OP = 'UPDATE'
         THEN jsonb_build_object('bank_account_no', mask_old, 'bank_ifsc', OLD.bank_ifsc, 'bank_name', OLD.bank_name)
    END,
    jsonb_build_object('bank_account_no', mask_new, 'bank_ifsc', NEW.bank_ifsc, 'bank_name', NEW.bank_name)
  );

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_guard_vendor_bank_write ON public.vendor;
-- Runs BEFORE so a refused change never writes; NEW.id is already filled from
-- its default, and the audit row rolls back with the statement if it fails.
CREATE TRIGGER trg_guard_vendor_bank_write
  BEFORE INSERT OR UPDATE ON public.vendor
  FOR EACH ROW EXECUTE FUNCTION public.guard_vendor_bank_write();


-- ─── 6. quotation: one step at a time; won/lost final; prices frozen ───────
CREATE OR REPLACE FUNCTION public.guard_quotation_write()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;  -- checked server code / jobs

  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS DISTINCT FROM 'draft' OR NEW.sent_at IS NOT NULL OR NEW.accepted_at IS NOT NULL THEN
      RAISE EXCEPTION 'A new quote must start as a draft' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    RAISE EXCEPTION 'A quote cannot move to another company' USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'draft'   AND NEW.status IN ('sent', 'rejected'))
    OR (OLD.status = 'sent'    AND NEW.status IN ('accepted', 'rejected', 'expired', 'revised'))
    OR (OLD.status = 'revised' AND NEW.status IN ('sent', 'rejected'))
    OR (OLD.status = 'expired' AND NEW.status = 'revised')) THEN
    RAISE EXCEPTION 'A quote cannot move from % to %', OLD.status, NEW.status
      USING ERRCODE = '42501';
  END IF;

  IF NEW.accepted_at IS DISTINCT FROM OLD.accepted_at
     AND NOT (NEW.status = 'accepted' AND OLD.status <> 'accepted') THEN
    RAISE EXCEPTION 'The won date is set only when a quote is marked won' USING ERRCODE = '42501';
  END IF;

  IF OLD.status NOT IN ('draft', 'revised') AND (
       NEW.subtotal     IS DISTINCT FROM OLD.subtotal
    OR NEW.discount_pct IS DISTINCT FROM OLD.discount_pct
    OR NEW.total        IS DISTINCT FROM OLD.total) THEN
    RAISE EXCEPTION 'Prices on a % quote are fixed; revise the quote to change them', OLD.status
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_guard_quotation_write ON public.quotation;
CREATE TRIGGER trg_guard_quotation_write
  BEFORE INSERT OR UPDATE ON public.quotation
  FOR EACH ROW EXECUTE FUNCTION public.guard_quotation_write();


CREATE OR REPLACE FUNCTION public.guard_quotation_line_write()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  parent_status TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  SELECT status INTO parent_status FROM public.quotation
   WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.quotation_id ELSE NEW.quotation_id END;
  IF parent_status NOT IN ('draft', 'revised') OR parent_status IS NULL THEN
    RAISE EXCEPTION 'Quote lines can only change while the quote is a draft or a revision'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.quotation_id IS DISTINCT FROM OLD.quotation_id THEN
    RAISE EXCEPTION 'A quote line cannot move to another quote' USING ERRCODE = '42501';
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

DROP TRIGGER IF EXISTS trg_guard_quotation_line_write ON public.quotation_line;
CREATE TRIGGER trg_guard_quotation_line_write
  BEFORE INSERT OR UPDATE OR DELETE ON public.quotation_line
  FOR EACH ROW EXECUTE FUNCTION public.guard_quotation_line_write();
