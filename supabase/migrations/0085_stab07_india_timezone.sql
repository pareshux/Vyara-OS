-- Capability: Platform
-- STAB-07 (rule R6 — DLY-06, DLY-15, DLY-19, WA-18, BIL-22): one idea of
-- "today", in India time.
--
-- The production database runs in UTC. Everything that asks the database for
-- today's date used UTC's date, so between midnight and 05:30 India time it
-- was still yesterday:
--   * invoice_ageing_v / vendor_bill_ageing_v: days overdue and the ageing
--     bucket were a day behind;
--   * column defaults (invoice.invoice_date, receipt.received_at,
--     sales_order.order_date, purchase_order.po_date, goods_receipt_note
--     .grn_date, vendor_payment.payment_date, ...): rows created in that
--     window got yesterday's date;
--   * functions using CURRENT_DATE (get_active_price, numbering) likewise.
-- Local development databases already run in India time, which is why this
-- never showed up in testing.
--
-- Setting the database's default time zone fixes all of them at once for
-- every new connection. Timestamps are stored the same way (timestamptz is
-- always UTC inside); only how "today" and date casts are worked out changes,
-- and API timestamps come back with a +05:30 offset, which every client parses.
--
-- Idempotent; works whatever the database is called.

DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET timezone TO %L', current_database(), 'Asia/Kolkata');
END
$$;

-- This session too, so anything later in the same migration run agrees.
SET timezone TO 'Asia/Kolkata';
