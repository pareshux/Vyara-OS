-- Capability: Finance
-- STAB-08 (BIL-15): a draft invoice is not a receivable.
--
-- Before: a draft invoice got a collection the moment it was created and
-- showed in the ageing view with its full amount outstanding, an ageing
-- bucket and "days overdue". So drafts inflated outstanding on the
-- collections, invoices, finance and owner pages, and could be chased.
--
-- After:
--   * invoice_ageing_v: draft, cancelled and written-off invoices have no
--     outstanding, no days overdue and sit in the 'closed' bucket (which
--     every screen already leaves out of receivables).
--   * Open collections on draft invoices are set aside (soft-deleted, so
--     nothing is lost). The app now creates the collection when the invoice
--     is issued (draft → sent).
-- Idempotent.

CREATE OR REPLACE VIEW public.invoice_ageing_v
WITH (security_invoker = true) AS
SELECT
  i.id,
  i.tenant_id,
  i.invoice_number,
  i.external_invoice_number,
  i.buyer_firm_id,
  i.project_id,
  i.sales_order_id,
  i.invoice_date,
  i.due_date,
  i.total,
  i.retention_amount,
  i.billed_amount,
  i.paid_amount,
  i.status,
  (CASE WHEN i.status IN ('draft', 'cancelled', 'written_off') THEN 0
        ELSE i.billed_amount - i.paid_amount END)::numeric(14,2) AS outstanding,
  (CASE WHEN i.status IN ('draft', 'cancelled', 'written_off', 'paid') THEN 0
        ELSE GREATEST(0, CURRENT_DATE - i.due_date) END) AS days_overdue,
  CASE
    WHEN i.status IN ('draft', 'paid', 'cancelled', 'written_off') THEN 'closed'
    WHEN (i.billed_amount - i.paid_amount) <= 0 THEN 'closed'
    WHEN CURRENT_DATE <= i.due_date THEN 'current'
    WHEN (CURRENT_DATE - i.due_date) BETWEEN 1 AND 30 THEN '1-30'
    WHEN (CURRENT_DATE - i.due_date) BETWEEN 31 AND 60 THEN '31-60'
    ELSE '60+'
  END AS ageing_bucket
FROM public.invoice i
WHERE i.deleted_at IS NULL;

-- Set aside open collections that belong to draft invoices.
UPDATE public.collection c
   SET deleted_at = now(), updated_at = now()
  FROM public.invoice i
 WHERE i.id = c.invoice_id
   AND i.status = 'draft'
   AND c.deleted_at IS NULL
   AND c.closed_at IS NULL;
