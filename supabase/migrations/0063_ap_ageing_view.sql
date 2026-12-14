-- ============================================================
-- 0063_ap_ageing_view.sql — AP ageing view + sample bills (P2β)
--
-- Blueprint: DEL-019 (AP ageing) + FIN-020 (MSME 45-day compliance).
--
-- Two parts:
--   1. vendor_bill_ageing_v — mirrors invoice_ageing_v (0006) with
--      security_invoker=true (per the 0047 cross-tenant fix).
--      Adds msme_flag derived from days_since_receipt vs 45-day rule.
--   2. Sample backdated bills to populate the buckets meaningfully.
--      Direct bills (po_id NULL) — linking to existing POs would
--      require also backdating receipts. Match status 'under_review'
--      (every line unlinked) is correct for direct billing.
--
-- MSME 45-day rule (MSMED Act 2006):
--   - Payment to MSME vendors must be made within 45 days of supply.
--   - 'breach'   = days_since_receipt > 45 (legally past due)
--   - 'warning'  = days_since_receipt >= 30 (approaching the line)
--   - 'ok'       = days_since_receipt < 30
--   - 'not_applicable' = vendor isn't MSME (or msme_status='not_msme')
-- ============================================================

CREATE OR REPLACE VIEW vendor_bill_ageing_v AS
SELECT
  vb.id,
  vb.tenant_id,
  vb.bill_number,
  vb.vendor_invoice_no,
  vb.vendor_invoice_date,
  vb.vendor_id,
  v.name                                                                AS vendor_name,
  v.gstin                                                               AS vendor_gstin,
  v.msme_status                                                         AS vendor_msme_status,
  v.payment_terms_days                                                  AS vendor_payment_terms_days,
  vb.po_id,
  vb.bill_date,
  vb.received_at,
  vb.due_date,
  vb.total,
  vb.amount_paid,
  vb.amount_outstanding,
  vb.status,
  vb.match_status,
  CASE
    WHEN vb.due_date IS NULL THEN 0
    ELSE GREATEST(0, CURRENT_DATE - vb.due_date)
  END::INTEGER                                                          AS days_overdue,
  CASE
    WHEN vb.received_at IS NULL THEN NULL
    ELSE (CURRENT_DATE - vb.received_at)::INTEGER
  END                                                                   AS days_since_receipt,
  -- MSME 45-day compliance flag
  CASE
    WHEN v.msme_status IS NULL OR v.msme_status = 'not_msme' THEN 'not_applicable'
    WHEN vb.received_at IS NULL                              THEN 'unknown'
    WHEN CURRENT_DATE - vb.received_at > 45                  THEN 'breach'
    WHEN CURRENT_DATE - vb.received_at >= 30                 THEN 'warning'
    ELSE 'ok'
  END                                                                   AS msme_flag,
  -- 5-bucket ageing (matches /collections + /owner Slice 2 buckets)
  CASE
    WHEN vb.due_date IS NULL OR CURRENT_DATE <= vb.due_date            THEN 'current'
    WHEN CURRENT_DATE - vb.due_date BETWEEN 1  AND 30                  THEN '1-30'
    WHEN CURRENT_DATE - vb.due_date BETWEEN 31 AND 60                  THEN '31-60'
    WHEN CURRENT_DATE - vb.due_date BETWEEN 61 AND 90                  THEN '61-90'
    ELSE                                                                    '90+'
  END                                                                   AS ageing_bucket
FROM vendor_bill vb
JOIN vendor v ON v.id = vb.vendor_id
WHERE vb.status IN ('approved', 'partly_paid')
  AND vb.amount_outstanding > 0
  AND vb.deleted_at IS NULL;

-- Critical: enforce RLS as the calling user, not as the view owner.
-- Same bug class as 0047 (invoice_ageing_v + dealer_ledger_v cross-
-- tenant leak). PG 15+ feature.
ALTER VIEW vendor_bill_ageing_v SET (security_invoker = true);

GRANT SELECT ON vendor_bill_ageing_v TO authenticated;

-- STAB-08 (F-02): the company-specific demo / seed data that was here moved to
-- supabase/seed/demo/0063_ap_ageing_view.sql. It inserted rows for the Vyara Tiles / Raj Avinsys demo
-- companies, which made this migration fail on any fresh database. Databases
-- that already ran this migration are unaffected. Load demo data with
-- scripts/seed-demo.sh after those companies exist.
