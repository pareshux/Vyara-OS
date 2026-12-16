-- Capability: Finance (invoices, receipts) + Platform (departments) — STAB-17c
--
-- Found on the 16 Dec end-to-end walk:
--
-- 1. An accounts executive (a team member, not a manager) could not raise an
--    invoice or record a payment: since 0080 those are manager-only, so a
--    company had to make its accounts staff managers (who then see and can do
--    much more). A department can now be marked "raises invoices and records
--    payments" (department.can_bill, on for the standard Accounts department).
--    People in such a department, and owners and managers, are "billing
--    staff". Cancelling and writing off stay with managers.
--
-- 2. Invoices had one GST rate on the whole amount, no HSN/SAC, no
--    CGST/SGST/IGST split and no lines worth printing. Lines now carry the
--    product, HSN/SAC, GST rate and GST amount (and the order line they bill,
--    so the next bill knows what's left); the invoice carries the place of
--    supply and the CGST, SGST and IGST amounts. Lines can be changed only
--    while the invoice is a draft.

-- ─── 1. Billing staff ──────────────────────────────────────────────────
ALTER TABLE public.department
  ADD COLUMN IF NOT EXISTS can_bill BOOLEAN NOT NULL DEFAULT false;
COMMENT ON COLUMN public.department.can_bill IS
  'People in this department raise and issue invoices and record payments (cancelling and writing off stay with managers).';

UPDATE public.department SET can_bill = true WHERE key = 'accounts' AND can_bill = false;

CREATE OR REPLACE FUNCTION public.is_billing_staff() RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_tenant_manager()
      OR EXISTS (
        SELECT 1
          FROM public.user_profile u
          JOIN public.department d ON d.tenant_id = u.tenant_id AND d.key = u.department
         WHERE u.id = auth.uid() AND u.is_active AND u.role <> 'dealer'
           AND d.is_active AND d.can_bill
      );
$$;
REVOKE ALL ON FUNCTION public.is_billing_staff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_billing_staff() TO authenticated;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['invoice', 'invoice_line', 'receipt'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS manager_insert ON public.%I', t);
    EXECUTE format('CREATE POLICY manager_insert ON public.%I FOR INSERT WITH CHECK (
                      tenant_id = current_tenant_id() AND public.is_billing_staff())', t);
  END LOOP;
  EXECUTE 'DROP POLICY IF EXISTS manager_update ON public.invoice';
  EXECUTE 'CREATE POLICY manager_update ON public.invoice FOR UPDATE
             USING (tenant_id = current_tenant_id() AND public.is_billing_staff())
             WITH CHECK (tenant_id = current_tenant_id() AND public.is_billing_staff())';
  EXECUTE 'DROP POLICY IF EXISTS manager_update ON public.invoice_line';
  EXECUTE 'CREATE POLICY manager_update ON public.invoice_line FOR UPDATE
             USING (tenant_id = current_tenant_id() AND public.is_billing_staff())
             WITH CHECK (tenant_id = current_tenant_id() AND public.is_billing_staff())';
  EXECUTE 'DROP POLICY IF EXISTS manager_delete ON public.invoice_line';
  EXECUTE 'CREATE POLICY manager_delete ON public.invoice_line FOR DELETE
             USING (tenant_id = current_tenant_id() AND public.is_billing_staff())';
END $$;


-- ─── 2. GST lines and split ────────────────────────────────────────────
ALTER TABLE public.invoice_line
  ADD COLUMN IF NOT EXISTS product_id UUID REFERENCES public.product(id),
  ADD COLUMN IF NOT EXISTS sales_order_line_id UUID REFERENCES public.sales_order_line(id),
  ADD COLUMN IF NOT EXISTS hsn_code TEXT,
  ADD COLUMN IF NOT EXISTS gst_pct NUMERIC(5,2),
  ADD COLUMN IF NOT EXISTS gst_amount NUMERIC(14,2);
ALTER TABLE public.invoice_line DROP CONSTRAINT IF EXISTS invoice_line_hsn_format;
ALTER TABLE public.invoice_line
  ADD CONSTRAINT invoice_line_hsn_format CHECK (hsn_code IS NULL OR hsn_code ~ '^[0-9]{4,8}$');
ALTER TABLE public.invoice_line DROP CONSTRAINT IF EXISTS invoice_line_gst_pct_range;
ALTER TABLE public.invoice_line
  ADD CONSTRAINT invoice_line_gst_pct_range CHECK (gst_pct IS NULL OR (gst_pct >= 0 AND gst_pct <= 50));
CREATE INDEX IF NOT EXISTS invoice_line_so_line_idx ON public.invoice_line (sales_order_line_id) WHERE sales_order_line_id IS NOT NULL;

ALTER TABLE public.invoice
  ADD COLUMN IF NOT EXISTS place_of_supply TEXT,
  ADD COLUMN IF NOT EXISTS cgst_amount NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS sgst_amount NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS igst_amount NUMERIC(14,2);
ALTER TABLE public.invoice DROP CONSTRAINT IF EXISTS invoice_place_of_supply_format;
ALTER TABLE public.invoice
  ADD CONSTRAINT invoice_place_of_supply_format CHECK (place_of_supply IS NULL OR place_of_supply ~ '^[0-9]{2}$');
COMMENT ON COLUMN public.invoice.place_of_supply IS 'GST state code of the place of supply (the buyer''s state). Same as the company''s state → CGST + SGST, else IGST.';

-- Amounts (now including the split) are fixed once the invoice is issued.
CREATE OR REPLACE FUNCTION public.guard_invoice_write()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR pg_trigger_depth() > 1 THEN RETURN NEW; END IF;  -- server code / receipt trigger

  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('draft', 'sent') OR COALESCE(NEW.paid_amount, 0) <> 0 THEN
      RAISE EXCEPTION 'A new invoice must be draft or sent, with nothing paid yet' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    RAISE EXCEPTION 'An invoice cannot move to another company' USING ERRCODE = '42501';
  END IF;
  IF NEW.paid_amount IS DISTINCT FROM OLD.paid_amount THEN
    RAISE EXCEPTION 'The paid amount comes from recorded payments' USING ERRCODE = '42501';
  END IF;
  IF OLD.status IN ('paid', 'cancelled', 'written_off') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'A % invoice cannot change status', replace(OLD.status, '_', ' ') USING ERRCODE = '42501';
  END IF;
  IF NEW.status = 'partial_paid' AND OLD.status <> 'partial_paid' THEN
    RAISE EXCEPTION 'Part-paid is set by recording a payment' USING ERRCODE = '42501';
  END IF;
  -- STAB-17c: cancelling and writing off stay with managers.
  IF NEW.status IN ('cancelled', 'written_off') AND NEW.status IS DISTINCT FROM OLD.status
     AND NOT public.is_tenant_manager() THEN
    RAISE EXCEPTION 'Only a manager can cancel or write off an invoice' USING ERRCODE = '42501';
  END IF;
  IF OLD.status <> 'draft' AND (
       NEW.subtotal         IS DISTINCT FROM OLD.subtotal
    OR NEW.gst_pct          IS DISTINCT FROM OLD.gst_pct
    OR NEW.gst_amount       IS DISTINCT FROM OLD.gst_amount
    OR NEW.cgst_amount      IS DISTINCT FROM OLD.cgst_amount
    OR NEW.sgst_amount      IS DISTINCT FROM OLD.sgst_amount
    OR NEW.igst_amount      IS DISTINCT FROM OLD.igst_amount
    OR NEW.place_of_supply  IS DISTINCT FROM OLD.place_of_supply
    OR NEW.total            IS DISTINCT FROM OLD.total
    OR NEW.billed_amount    IS DISTINCT FROM OLD.billed_amount
    OR NEW.retention_pct    IS DISTINCT FROM OLD.retention_pct
    OR NEW.retention_amount IS DISTINCT FROM OLD.retention_amount
    OR NEW.buyer_firm_id    IS DISTINCT FROM OLD.buyer_firm_id) THEN
    RAISE EXCEPTION 'Amounts and customer on an invoice are fixed once it is issued' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

-- Lines change only while the invoice is a draft (from a login).
CREATE OR REPLACE FUNCTION public.stab17_guard_invoice_line_write()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_status TEXT;
BEGIN
  IF auth.uid() IS NULL OR pg_trigger_depth() > 1 THEN RETURN COALESCE(NEW, OLD); END IF;
  SELECT status INTO v_status FROM public.invoice WHERE id = COALESCE(NEW.invoice_id, OLD.invoice_id);
  IF v_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'Invoice lines can only change while the invoice is a draft' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.invoice_id IS DISTINCT FROM OLD.invoice_id THEN
    RAISE EXCEPTION 'An invoice line cannot move to another invoice' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
REVOKE ALL ON FUNCTION public.stab17_guard_invoice_line_write() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_stab17_guard_invoice_line_write ON public.invoice_line;
CREATE TRIGGER trg_stab17_guard_invoice_line_write
  BEFORE INSERT OR UPDATE OR DELETE ON public.invoice_line
  FOR EACH ROW EXECUTE FUNCTION public.stab17_guard_invoice_line_write();


-- ─── 3. A promise to pay is kept when the money arrives ────────────────
-- Promises stayed "open" after the invoice was paid, so the owner page and
-- the digest counted them as still due. When a payment is recorded, each open
-- promise on that invoice is marked kept if the payments made since it was
-- given cover its amount, or nothing is left to pay.
CREATE OR REPLACE FUNCTION public.stab17_promise_kept_on_receipt()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_billed NUMERIC;
  v_paid   NUMERIC;
BEGIN
  SELECT billed_amount INTO v_billed FROM public.invoice WHERE id = NEW.invoice_id;
  SELECT COALESCE(SUM(amount), 0) INTO v_paid FROM public.receipt WHERE invoice_id = NEW.invoice_id AND deleted_at IS NULL;
  UPDATE public.promise_to_pay p
     SET is_honoured = true, honoured_at = now()
   WHERE p.invoice_id = NEW.invoice_id
     AND p.is_honoured IS NULL
     AND (v_paid >= COALESCE(v_billed, 0) - 0.5
          OR (SELECT COALESCE(SUM(r.amount), 0) FROM public.receipt r
               WHERE r.invoice_id = p.invoice_id AND r.deleted_at IS NULL
                 AND r.created_at >= p.created_at) >= p.amount - 0.5);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.stab17_promise_kept_on_receipt() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_stab17_promise_kept ON public.receipt;
CREATE TRIGGER trg_stab17_promise_kept
  AFTER INSERT ON public.receipt
  FOR EACH ROW EXECUTE FUNCTION public.stab17_promise_kept_on_receipt();

-- Promises already covered (invoice paid) are closed now.
UPDATE public.promise_to_pay p
   SET is_honoured = true, honoured_at = now()
  FROM public.invoice i
 WHERE i.id = p.invoice_id AND p.is_honoured IS NULL AND i.status = 'paid';
