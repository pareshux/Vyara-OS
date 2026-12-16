-- Capability: Revenue + Delivery + Finance (demo data) — ARCH-008
-- Opening stock, a chiller purchase order with its goods receipt and vendor
-- bill, sales orders from the won quotes, dispatches with proof of delivery,
-- running bills, payments, collections and a promise to pay.

CREATE OR REPLACE FUNCTION pg_temp.wh() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT id FROM warehouse WHERE tenant_id = pg_temp.tid() ORDER BY created_at LIMIT 1 $$;
CREATE OR REPLACE FUNCTION pg_temp.prod(sku text) RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT id FROM product WHERE tenant_id = pg_temp.tid() AND sku_code = sku $$;
CREATE OR REPLACE FUNCTION pg_temp.ostage(k text) RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT id FROM order_stage WHERE tenant_id IS NULL AND stage_key = k $$;
CREATE OR REPLACE FUNCTION pg_temp.dstage(k text) RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT id FROM dispatch_stage WHERE tenant_id IS NULL AND stage_key = k $$;
CREATE OR REPLACE FUNCTION pg_temp.cstage(k text) RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT id FROM collection_stage WHERE tenant_id IS NULL AND stage_key = k $$;

-- Re-date stock movements and balances written by the last step.
CREATE OR REPLACE FUNCTION pg_temp.stamp_stock(at timestamptz) RETURNS void LANGUAGE sql AS $$
  UPDATE stock_movement SET created_at = at WHERE tenant_id = pg_temp.tid() AND created_at = now();
  UPDATE stock SET last_movement_at = at, updated_at = at WHERE tenant_id = pg_temp.tid() AND last_movement_at = now();
$$;

-- ── Opening stock in the main store ─────────────────────────────────────
INSERT INTO stock_movement (tenant_id, warehouse_id, product_id, movement_type, quantity, reason_code, actor_id, remark)
SELECT pg_temp.tid(), pg_temp.wh(), pg_temp.prod(x.sku), 'receipt', x.qty, 'opening', pg_temp.u('purchase@sheetalam.demo'), 'Opening stock'
  FROM (VALUES ('CH-AC-125', 8), ('AHU-15K', 30), ('AHU-CR-8K', 8), ('FCU-800', 320), ('CT-350', 4), ('PMP-CHW40', 12),
               ('DCT-GI', 26000), ('PIPE-150', 3500), ('PIPE-100', 5200), ('INS-NIT19', 24000), ('BMS-PKG', 3),
               ('VRF-ODU-20', 4), ('VRF-CS-2', 30), ('SPL-15', 20), ('CAS-2', 16)) AS x(sku, qty);
SELECT pg_temp.stamp_stock(pg_temp.t(240, '18:00'));
UPDATE stock SET min_level = CASE (SELECT sku_code FROM product WHERE id = stock.product_id)
       WHEN 'FCU-800' THEN 40 WHEN 'DCT-GI' THEN 2000 WHEN 'INS-NIT19' THEN 2000 WHEN 'SPL-15' THEN 6 WHEN 'CAS-2' THEN 6 ELSE NULL END
 WHERE tenant_id = pg_temp.tid();

-- ── Purchase: chillers for Vatsalya ─────────────────────────────────────
DO $$
DECLARE po uuid; pol uuid; grn uuid; vb uuid; bh uuid := pg_temp.u('purchase@sheetalam.demo'); v uuid;
        taxable numeric := 2 * 5200000; igst numeric := 2 * 5200000 * 0.18;
BEGIN
  SELECT id INTO v FROM vendor WHERE tenant_id = pg_temp.tid() AND code = 'V-POLAR';
  INSERT INTO purchase_order (tenant_id, vendor_id, project_id, ship_to_warehouse_id, po_date, expected_delivery_at, status,
         vendor_address_snapshot, bill_to_snapshot, ship_to_snapshot, subtotal, discount_amount, tax_amount, total, payment_terms_days,
         delivery_terms, warranty_terms, notes, submitted_at, approved_at, approved_by, sent_at, sent_by, created_at, created_by, updated_at, updated_by)
  VALUES (pg_temp.tid(), v, pg_temp.proj('p1'), pg_temp.wh(), pg_temp.d(95), pg_temp.d(25), 'sent',
         'Polar Chillers India Pvt Ltd, Chakan MIDC, Pune', 'Sheetalam Climate Systems Pvt Ltd, Surat', 'Main store — Sachin GIDC, Surat',
         taxable, 0, igst, taxable + igst, 45, 'Ex-works Chakan; freight and unloading by us', '24 months from commissioning',
         'For Vatsalya Hospital. Factory test witness before dispatch.', pg_temp.t(95, '12:00'), pg_temp.t(95, '17:00'), pg_temp.u('owner@sheetalam.demo'),
         pg_temp.t(94, '10:30'), bh, pg_temp.t(95, '11:40'), bh, pg_temp.t(94, '10:30'), bh)
  RETURNING id INTO po;
  INSERT INTO purchase_order_line (tenant_id, po_id, line_no, product_id, description, hsn_code, unit, quantity, rate, discount_pct, taxable_value,
         is_interstate, gst_rate_pct, igst_amount, cgst_amount, sgst_amount, amount_total, qty_received, qty_rejected, qty_billed, created_at, updated_at)
  VALUES (pg_temp.tid(), po, 1, pg_temp.prod('CH-WS-300'), 'Water-cooled screw chiller 300 TR, R-134a', '8418', 'nos', 2, 5200000, 0, taxable,
          true, 18, igst, 0, 0, taxable + igst, 2, 0, 2, pg_temp.t(95, '11:40'), pg_temp.t(63, '16:00'))
  RETURNING id INTO pol;

  INSERT INTO goods_receipt_note (tenant_id, po_id, vendor_id, warehouse_id, grn_date, vendor_challan_no, vendor_invoice_no, vehicle_no, transporter,
         e_way_bill_no, qc_status, qc_notes, status, posted_at, posted_by, created_at, created_by, updated_at, updated_by)
  VALUES (pg_temp.tid(), po, v, pg_temp.wh(), pg_temp.d(63), 'PCI/DC/4471', 'PCI/26-27/1182', 'MH12 TX 4410', 'Gujarat Heavy Haulage',
          '3410 9922 1873', 'accepted', 'Both units checked against the FAT report; nitrogen holding charge intact.', 'posted',
          pg_temp.t(63, '16:00'), bh, pg_temp.t(63, '15:20'), bh, pg_temp.t(63, '16:00'), bh)
  RETURNING id INTO grn;
  INSERT INTO goods_receipt_note_line (tenant_id, grn_id, po_line_id, product_id, description, unit, qty_received, qty_accepted, qty_rejected, created_at)
  VALUES (pg_temp.tid(), grn, pol, pg_temp.prod('CH-WS-300'), 'Water-cooled screw chiller 300 TR, R-134a', 'nos', 2, 2, 0, pg_temp.t(63, '15:20'));
  UPDATE purchase_order SET status = 'received', updated_at = pg_temp.t(63, '16:00') WHERE id = po;
  INSERT INTO stock_movement (tenant_id, warehouse_id, product_id, movement_type, quantity, reason_code, related_entity_type, related_entity_id, actor_id)
  VALUES (pg_temp.tid(), pg_temp.wh(), pg_temp.prod('CH-WS-300'), 'receipt', 2, 'purchase', 'goods_receipt_note', grn, bh);
  PERFORM pg_temp.stamp_stock(pg_temp.t(63, '16:00'));

  INSERT INTO vendor_bill (tenant_id, vendor_id, po_id, grn_id, vendor_invoice_no, vendor_invoice_date, bill_date, received_at, due_date, status,
         match_status, match_run_at, subtotal, discount_amount, tax_amount, round_off, total, amount_paid, amount_outstanding,
         vendor_address_snapshot, bill_to_snapshot, submitted_at, approved_at, approved_by, created_at, created_by, updated_at, updated_by, itc_eligible)
  VALUES (pg_temp.tid(), v, po, grn, 'PCI/26-27/1182', pg_temp.d(64), pg_temp.d(61), pg_temp.d(63), pg_temp.d(18), 'approved',
          'matched', pg_temp.t(61, '12:00'), taxable, 0, igst, 0, taxable + igst, 0, taxable + igst,
          'Polar Chillers India Pvt Ltd, Chakan MIDC, Pune', 'Sheetalam Climate Systems Pvt Ltd, Surat',
          pg_temp.t(61, '12:00'), pg_temp.t(60, '11:00'), pg_temp.u('owner@sheetalam.demo'), pg_temp.t(61, '11:30'), pg_temp.u('accounts@sheetalam.demo'),
          pg_temp.t(60, '11:00'), pg_temp.u('owner@sheetalam.demo'), true)
  RETURNING id INTO vb;
  INSERT INTO vendor_bill_line (tenant_id, bill_id, line_no, po_line_id, product_id, description, hsn_code, unit, quantity, rate, discount_pct, taxable_value,
         is_interstate, gst_rate_pct, igst_amount, cgst_amount, sgst_amount, amount_total, match_status, created_at, updated_at)
  VALUES (pg_temp.tid(), vb, 1, pol, pg_temp.prod('CH-WS-300'), 'Water-cooled screw chiller 300 TR, R-134a', '8418', 'nos', 2, 5200000, 0, taxable,
          true, 18, igst, 0, 0, taxable + igst, 'matched', pg_temp.t(61, '11:30'), pg_temp.t(61, '11:30'));

  -- Insulation for Vatsalya: ordered, not received yet.
  SELECT id INTO v FROM vendor WHERE tenant_id = pg_temp.tid() AND code = 'V-INSUL';
  INSERT INTO purchase_order (tenant_id, vendor_id, project_id, ship_to_warehouse_id, po_date, expected_delivery_at, status,
         vendor_address_snapshot, bill_to_snapshot, ship_to_snapshot, subtotal, discount_amount, tax_amount, total, payment_terms_days,
         delivery_terms, notes, submitted_at, approved_at, approved_by, sent_at, sent_by, created_at, created_by, updated_at, updated_by)
  VALUES (pg_temp.tid(), v, pg_temp.proj('p1'), pg_temp.wh(), pg_temp.d(6), pg_temp.d(-4), 'sent',
         'Coolseal Insulation Traders, Ring Road, Surat', 'Sheetalam Climate Systems Pvt Ltd, Surat', 'Main store — Sachin GIDC, Surat',
         5000 * 610, 0, 5000 * 610 * 0.18, 5000 * 610 * 1.18, 30, 'Door delivery at our store',
         'Balance insulation for Vatsalya floors 5–7.', pg_temp.t(6, '12:00'), pg_temp.t(6, '15:00'), pg_temp.u('pm@sheetalam.demo'),
         pg_temp.t(6, '16:00'), bh, pg_temp.t(6, '11:30'), bh, pg_temp.t(6, '16:00'), bh)
  RETURNING id INTO po;
  INSERT INTO purchase_order_line (tenant_id, po_id, line_no, product_id, description, hsn_code, unit, quantity, rate, discount_pct, taxable_value,
         is_interstate, gst_rate_pct, igst_amount, cgst_amount, sgst_amount, amount_total, qty_received, qty_rejected, qty_billed, created_at, updated_at)
  VALUES (pg_temp.tid(), po, 1, pg_temp.prod('INS-NIT19'), 'Nitrile rubber insulation 19 mm', '4016', 'sqm', 5000, 610, 0, 5000 * 610,
          false, 18, 0, 5000 * 610 * 0.09, 5000 * 610 * 0.09, 5000 * 610 * 1.18, 0, 0, 0, pg_temp.t(6, '11:30'), pg_temp.t(6, '16:00'));
END $$;

-- ── Sales orders ────────────────────────────────────────────────────────
CREATE TEMP TABLE demo_order (k text PRIMARY KEY, id uuid) ON COMMIT DROP;
CREATE OR REPLACE FUNCTION pg_temp.ord(k text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT id FROM demo_order WHERE demo_order.k = $1 $$;

CREATE OR REPLACE FUNCTION pg_temp.mkorder(k text, qk text, at timestamptz, by text, expected date, notes text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE o uuid; qq record;
BEGIN
  SELECT q.*, p.buyer_firm_id, p.owner_id INTO qq FROM quotation q JOIN project p ON p.id = q.project_id WHERE q.id = pg_temp.q(qk);
  INSERT INTO sales_order (tenant_id, project_id, quote_id, buyer_firm_id, current_stage_id, order_date, expected_delivery_at, value, notes, owner_id,
                           created_at, created_by, updated_at, updated_by, created_via)
  VALUES (pg_temp.tid(), qq.project_id, qq.id, qq.buyer_firm_id, pg_temp.ostage('confirmed'), (at AT TIME ZONE 'Asia/Kolkata')::date, expected, qq.total, notes,
          qq.owner_id, at, pg_temp.u(by), at, pg_temp.u(by), 'internal')
  RETURNING id INTO o;
  INSERT INTO sales_order_line (tenant_id, sales_order_id, product_id, product_name, sku_code, unit, quantity, unit_price, line_total, sort_order)
  SELECT pg_temp.tid(), o, product_id, product_name, sku_code, unit, quantity, unit_price, line_total, sort_order FROM quotation_line WHERE quotation_id = qq.id;
  INSERT INTO sales_order_stage_history (tenant_id, sales_order_id, from_stage_id, to_stage_id, actor_id, remark, created_at)
  VALUES (pg_temp.tid(), o, NULL, pg_temp.ostage('confirmed'), pg_temp.u(by), 'Order created from ' || qq.quotation_number, at);
  INSERT INTO demo_order VALUES (k, o);
  PERFORM pg_temp.stamp(qq.project_id, at, pg_temp.u(by));
  PERFORM pg_temp.stamp_entity(o, at, pg_temp.u(by));
  RETURN o;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.omove(o uuid, sk text, at timestamptz, by text, remark text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE f uuid;
BEGIN
  SELECT current_stage_id INTO f FROM sales_order WHERE id = o;
  UPDATE sales_order SET current_stage_id = pg_temp.ostage(sk), updated_at = at, updated_by = pg_temp.u(by) WHERE id = o;
  INSERT INTO sales_order_stage_history (tenant_id, sales_order_id, from_stage_id, to_stage_id, actor_id, remark, created_at)
  VALUES (pg_temp.tid(), o, f, pg_temp.ostage(sk), pg_temp.u(by), remark, at);
  PERFORM pg_temp.stamp((SELECT project_id FROM sales_order WHERE id = o), at, pg_temp.u(by));
  PERFORM pg_temp.stamp_entity(o, at, pg_temp.u(by));
END $$;


-- Reserve stock for an order's goods lines, as the order page's "Reserve stock" does
-- (skus = only these lines; NULL = every stocked line not yet fully reserved).
CREATE OR REPLACE FUNCTION pg_temp.reserve(o uuid, at timestamptz, by text, skus text[] DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE l record; have numeric; free numeric; q numeric; r uuid;
BEGIN
  FOR l IN SELECT sol.* FROM sales_order_line sol JOIN product p ON p.id = sol.product_id
            WHERE sol.sales_order_id = o AND p.is_stocked AND (skus IS NULL OR sol.sku_code = ANY (skus)) ORDER BY sol.sort_order LOOP
    SELECT COALESCE(sum(quantity), 0) INTO have FROM stock_reservation
     WHERE related_entity_type = 'sales_order_line' AND related_entity_id = l.id AND status IN ('active', 'consumed');
    SELECT COALESCE(available_qty, 0) INTO free FROM stock WHERE warehouse_id = pg_temp.wh() AND product_id = l.product_id;
    q := LEAST(l.quantity - have, COALESCE(free, 0));
    CONTINUE WHEN q <= 0;
    INSERT INTO stock_reservation (tenant_id, warehouse_id, product_id, quantity, status, related_entity_type, related_entity_id, created_at, created_by)
    VALUES (pg_temp.tid(), pg_temp.wh(), l.product_id, q, 'active', 'sales_order_line', l.id, at, pg_temp.u(by)) RETURNING id INTO r;
    INSERT INTO stock_movement (tenant_id, warehouse_id, product_id, movement_type, quantity, reason_code, related_entity_type, related_entity_id, actor_id, remark)
    VALUES (pg_temp.tid(), pg_temp.wh(), l.product_id, 'reservation_in', q, 'sales_order', 'stock_reservation', r, pg_temp.u(by), 'Reserved against sales order line');
  END LOOP;
  PERFORM pg_temp.stamp_stock(at);
END $$;

-- ── Dispatches ──────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION pg_temp.mkdispatch(o uuid, lines jsonb, p_transporter text, p_vehicle text, p_lr text, at timestamptz, by text, p_notes text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE dsp uuid; x jsonb; i int := 0; sol record; so record;
BEGIN
  SELECT * INTO so FROM sales_order WHERE id = o;
  INSERT INTO dispatch (tenant_id, sales_order_id, project_id, transporter_id, current_stage_id, lr_number, vehicle_number, driver_phone,
                        scheduled_at, notes, owner_id, created_at, created_by, updated_at, updated_by)
  VALUES (pg_temp.tid(), o, so.project_id, (SELECT id FROM transporter WHERE tenant_id = pg_temp.tid() AND name = p_transporter),
          pg_temp.dstage('scheduled'), p_lr, p_vehicle, '+91 98250 5' || lpad((floor(random() * 9999))::int::text, 4, '0'),
          at, p_notes, pg_temp.u(by), at, pg_temp.u(by), at, pg_temp.u(by))
  RETURNING id INTO dsp;
  INSERT INTO dispatch_stage_history (tenant_id, dispatch_id, from_stage_id, to_stage_id, actor_id, remark, created_at)
  VALUES (pg_temp.tid(), dsp, NULL, pg_temp.dstage('scheduled'), pg_temp.u(by), 'Dispatch scheduled', at);
  FOR x IN SELECT * FROM jsonb_array_elements(lines) LOOP
    i := i + 1;
    SELECT * INTO sol FROM sales_order_line WHERE sales_order_id = o AND sku_code = x->>0;
    INSERT INTO dispatch_line (tenant_id, dispatch_id, sales_order_line_id, product_name, sku_code, unit, quantity, sort_order)
    VALUES (pg_temp.tid(), dsp, sol.id, sol.product_name, sol.sku_code, sol.unit, (x->>1)::numeric, i);
  END LOOP;
  PERFORM pg_temp.stamp(so.project_id, at, pg_temp.u(by));
  PERFORM pg_temp.stamp_entity(dsp, at, pg_temp.u(by));
  RETURN dsp;
END $$;

-- Move a dispatch on (stock leaves when it leaves "scheduled", as dispatch_advance does).
CREATE OR REPLACE FUNCTION pg_temp.dmove(dsp uuid, sk text, at timestamptz, by text, p_pod text DEFAULT NULL, p_sign text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d record; f text;
BEGIN
  SELECT * INTO d FROM dispatch WHERE id = dsp;
  SELECT stage_key INTO f FROM dispatch_stage WHERE id = d.current_stage_id;
  IF f = 'scheduled' AND sk <> 'cancelled' AND d.stock_issued_at IS NULL THEN
    PERFORM stab_dispatch_issue_stock(dsp, pg_temp.tid());
    UPDATE dispatch SET stock_issued_at = at WHERE id = dsp;
    UPDATE stock_reservation SET consumed_at = at WHERE tenant_id = pg_temp.tid() AND consumed_at = now();
    PERFORM pg_temp.stamp_stock(at);
  END IF;
  UPDATE dispatch SET current_stage_id = pg_temp.dstage(sk), updated_at = at, updated_by = pg_temp.u(by),
         dispatched_at = CASE WHEN sk IN ('in_transit', 'delivered', 'pod_uploaded') THEN COALESCE(dispatched_at, at) ELSE dispatched_at END,
         delivered_at  = CASE WHEN sk IN ('delivered', 'pod_uploaded') THEN COALESCE(delivered_at, at) ELSE delivered_at END,
         pod_url = CASE WHEN sk = 'pod_uploaded' THEN pg_temp.tid() || '/' || dsp || '/' || p_pod ELSE pod_url END,
         pod_signature_name = CASE WHEN sk = 'pod_uploaded' THEN p_sign ELSE pod_signature_name END,
         pod_uploaded_at = CASE WHEN sk = 'pod_uploaded' THEN at ELSE pod_uploaded_at END,
         pod_uploaded_by = CASE WHEN sk = 'pod_uploaded' THEN pg_temp.u(by) ELSE pod_uploaded_by END
   WHERE id = dsp;
  INSERT INTO dispatch_stage_history (tenant_id, dispatch_id, from_stage_id, to_stage_id, actor_id, remark, created_at)
  VALUES (pg_temp.tid(), dsp, d.current_stage_id, pg_temp.dstage(sk), pg_temp.u(by), CASE WHEN sk = 'pod_uploaded' THEN 'POD captured' END, at);
  PERFORM pg_temp.stamp(d.project_id, at, pg_temp.u(by));
  PERFORM pg_temp.stamp_entity(dsp, at, pg_temp.u(by));
END $$;

-- ── Invoices, receipts, collections ─────────────────────────────────────
CREATE TEMP TABLE demo_inv (k text PRIMARY KEY, id uuid) ON COMMIT DROP;
CREATE OR REPLACE FUNCTION pg_temp.inv(k text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT id FROM demo_inv WHERE demo_inv.k = $1 $$;

-- lines = [[sku or null, description, qty, unit_price, hsn], …] at 18% GST.
CREATE OR REPLACE FUNCTION pg_temp.mkinvoice(k text, p uuid, o uuid, at timestamptz, terms int, lines jsonb, ra int, is_final boolean,
    retention numeric, notes text, by text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE iv uuid; x jsonb; i int := 0; sub numeric := 0; gst numeric := 0; pos text; intra boolean; pr product%ROWTYPE; sol uuid; lt numeric; tot numeric; ret numeric;
BEGIN
  SELECT CASE f.state WHEN 'Maharashtra' THEN '27' ELSE '24' END INTO pos FROM project pj JOIN firm f ON f.id = pj.buyer_firm_id WHERE pj.id = p;
  intra := pos = '24';
  INSERT INTO invoice (tenant_id, source, project_id, sales_order_id, buyer_firm_id, invoice_date, due_date, payment_terms_days, status, notes,
                       is_running_bill, running_bill_seq, is_final_bill, retention_pct, place_of_supply, tax_rate_id, created_at, created_by, updated_at, updated_by)
  VALUES (pg_temp.tid(), 'manual', p, o, (SELECT buyer_firm_id FROM project WHERE id = p), (at AT TIME ZONE 'Asia/Kolkata')::date,
          (at AT TIME ZONE 'Asia/Kolkata')::date + terms, terms, 'draft', notes, ra IS NOT NULL, ra, is_final, COALESCE(retention, 0), pos,
          (SELECT id FROM tax_rate WHERE tenant_id = pg_temp.tid() AND code = 'GST_18'), at, pg_temp.u(by), at, pg_temp.u(by))
  RETURNING id INTO iv;
  FOR x IN SELECT * FROM jsonb_array_elements(lines) LOOP
    i := i + 1;
    pr := NULL; sol := NULL;
    IF x->>0 IS NOT NULL THEN
      SELECT * INTO pr FROM product WHERE tenant_id = pg_temp.tid() AND sku_code = x->>0;
      SELECT id INTO sol FROM sales_order_line WHERE sales_order_id = o AND sku_code = x->>0;
    END IF;
    lt := round((x->>2)::numeric * (x->>3)::numeric, 2);
    INSERT INTO invoice_line (tenant_id, invoice_id, description, sku_code, quantity, unit, unit_price, line_total, sort_order, product_id,
                              sales_order_line_id, hsn_code, gst_pct, gst_amount)
    VALUES (pg_temp.tid(), iv, x->>1, x->>0, (x->>2)::numeric, COALESCE(pr.unit, 'lot'), (x->>3)::numeric, lt, i - 1, pr.id, sol,
            COALESCE(x->>4, pr.hsn_code), 18, round(lt * 0.18, 2));
    sub := sub + lt; gst := gst + round(lt * 0.18, 2);
  END LOOP;
  tot := sub + gst; ret := round(tot * COALESCE(retention, 0) / 100, 2);
  UPDATE invoice SET subtotal = sub, gst_pct = 18, gst_amount = gst,
         cgst_amount = CASE WHEN intra THEN round(gst / 2, 2) ELSE 0 END, sgst_amount = CASE WHEN intra THEN gst - round(gst / 2, 2) ELSE 0 END,
         igst_amount = CASE WHEN intra THEN 0 ELSE gst END, total = tot, retention_amount = ret, billed_amount = tot - ret, paid_amount = 0
   WHERE id = iv;
  INSERT INTO demo_inv VALUES (k, iv);
  PERFORM pg_temp.stamp(p, at, pg_temp.u(by));
  PERFORM pg_temp.stamp_entity(iv, at, pg_temp.u(by));
  RETURN iv;
END $$;

-- Issue (draft → sent) and open its collection, as "Mark sent" does.
CREATE OR REPLACE FUNCTION pg_temp.issue(iv uuid, at timestamptz, by text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c uuid;
BEGIN
  UPDATE invoice SET status = 'sent', updated_at = at, updated_by = pg_temp.u(by) WHERE id = iv;
  INSERT INTO collection (tenant_id, invoice_id, current_stage_id, created_at, updated_at)
  VALUES (pg_temp.tid(), iv, pg_temp.cstage('due'), at, at) RETURNING id INTO c;
  INSERT INTO collection_stage_history (tenant_id, collection_id, from_stage_id, to_stage_id, actor_id, remark, created_at)
  VALUES (pg_temp.tid(), c, NULL, pg_temp.cstage('due'), pg_temp.u(by), 'Invoice issued', at);
  PERFORM pg_temp.stamp((SELECT project_id FROM invoice WHERE id = iv), at, pg_temp.u(by));
  PERFORM pg_temp.stamp_entity(iv, at, pg_temp.u(by));
END $$;

CREATE OR REPLACE FUNCTION pg_temp.receive(iv uuid, amt numeric, mode text, ref text, at timestamptz, by text, p_notes text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO receipt (tenant_id, invoice_id, amount, payment_mode, payment_reference, received_at, bank_account, notes, source, created_at, created_by)
  VALUES (pg_temp.tid(), iv, amt, mode, ref, (at AT TIME ZONE 'Asia/Kolkata')::date, 'HDFC Bank — current a/c ending 4471', p_notes, 'manual', at, pg_temp.u(by));
  UPDATE invoice SET updated_at = at WHERE id = iv AND updated_at = now();
  UPDATE collection SET closed_at = at, updated_at = at WHERE invoice_id = iv AND closed_at = now();
  UPDATE promise_to_pay SET honoured_at = at WHERE invoice_id = iv AND honoured_at = now();
  INSERT INTO collection_stage_history (tenant_id, collection_id, from_stage_id, to_stage_id, actor_id, remark, created_at)
  SELECT pg_temp.tid(), c.id, NULL, pg_temp.cstage('paid'), pg_temp.u(by), 'Paid in full', at
    FROM collection c WHERE c.invoice_id = iv AND c.closed_at = at;
  UPDATE activity SET created_at = at WHERE entity_id = iv AND created_at = now();
  PERFORM pg_temp.stamp((SELECT project_id FROM invoice WHERE id = iv), at, pg_temp.u(by));
  PERFORM pg_temp.stamp_entity(iv, at, pg_temp.u(by));
END $$;

CREATE OR REPLACE FUNCTION pg_temp.cmove(iv uuid, sk text, at timestamptz, by text, remark text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c record;
BEGIN
  SELECT * INTO c FROM collection WHERE invoice_id = iv AND deleted_at IS NULL;
  UPDATE collection SET current_stage_id = pg_temp.cstage(sk), updated_at = at,
         last_dunning_at = CASE WHEN sk = 'dunning_whatsapp' THEN at ELSE last_dunning_at END WHERE id = c.id;
  INSERT INTO collection_stage_history (tenant_id, collection_id, from_stage_id, to_stage_id, actor_id, remark, created_at)
  VALUES (pg_temp.tid(), c.id, c.current_stage_id, pg_temp.cstage(sk), pg_temp.u(by), remark, at);
END $$;

-- ════════════════════════════════════════════════════════════════════════
DO $$
DECLARE o uuid; dsp uuid; iv uuid; c uuid; pm text := 'pm@sheetalam.demo'; acc text := 'accounts@sheetalam.demo'; bh text := 'purchase@sheetalam.demo';
BEGIN
  -- ── P1 Vatsalya ──
  o := pg_temp.mkorder('p1', 'p1_v2', pg_temp.t(149, '12:00'), pm, pg_temp.d(20), 'PO VMH/PRJ/2026/118 dated 149 days ago. Supply in tranches as floors are ready.');
  PERFORM pg_temp.reserve(o, pg_temp.t(147, '16:00'), bh, ARRAY['CT-350','PMP-CHW40','AHU-15K','AHU-CR-8K','FCU-800','DCT-GI','PIPE-150','PIPE-100','INS-NIT19','BMS-PKG']);
  PERFORM pg_temp.omove(o, 'in_production', pg_temp.t(95, '12:30'), bh, 'Chillers ordered on Polar');
  PERFORM pg_temp.reserve(o, pg_temp.t(63, '16:30'), bh, ARRAY['CH-WS-300']);
  iv := pg_temp.mkinvoice('p1_adv', pg_temp.proj('p1'), o, pg_temp.t(148, '11:00'), 7,
        '[[null,"Advance — 10% of order value against PO VMH/PRJ/2026/118",1,6791000,"995461"]]', NULL, false, NULL,
        'Advance as per payment terms (10% with order). Adjusted against running bills.', acc);
  PERFORM pg_temp.issue(iv, pg_temp.t(148, '11:30'), acc);
  PERFORM pg_temp.receive(iv, 8013380, 'rtgs', 'UTR HDFCR52026071100412', pg_temp.t(146, '15:10'), acc);

  dsp := pg_temp.mkdispatch(o, '[["CH-WS-300",2],["CT-350",2],["PMP-CHW40",4]]', 'Gujarat Heavy Haulage', 'GJ05 AZ 7711', 'GHH/26/0912', pg_temp.t(62, '09:00'), bh,
         'Low-bed trailer + 25 T crane booked for unloading on the terrace.');
  PERFORM pg_temp.dmove(dsp, 'in_transit', pg_temp.t(61, '07:30'), bh);
  PERFORM pg_temp.dmove(dsp, 'delivered', pg_temp.t(61, '13:40'), 'site@sheetalam.demo');
  PERFORM pg_temp.dmove(dsp, 'pod_uploaded', pg_temp.t(61, '14:10'), 'site@sheetalam.demo', 'pod-vatsalya-chillers.jpg', 'Kiran Bhatt');
  PERFORM pg_temp.omove(o, 'dispatched', pg_temp.t(61, '07:30'), bh, 'First tranche — equipment');
  iv := pg_temp.mkinvoice('p1_ra1', pg_temp.proj('p1'), o, pg_temp.t(58, '12:00'), 30,
        '[["CH-WS-300","Water-cooled screw chiller 300 TR",2,6050000,null],["CT-350","Cooling tower 350 TR (FRP)",2,920000,null],["PMP-CHW40","Chilled water pump set 40 HP",4,310000,null]]',
        1, false, NULL, 'RA bill 1 — equipment supplied (DC with POD attached).', acc);
  PERFORM pg_temp.issue(iv, pg_temp.t(58, '12:30'), acc);
  PERFORM pg_temp.receive(iv, 10000000, 'rtgs', 'UTR HDFCR52026101800233', pg_temp.t(30, '16:20'), acc);
  PERFORM pg_temp.receive(iv, 7912400, 'neft', 'NEFT N3452026112900781', pg_temp.t(12, '11:05'), acc);

  dsp := pg_temp.mkdispatch(o, '[["DCT-GI",6000],["PIPE-150",1200],["PIPE-100",1800]]', 'Surat Roadlines', 'GJ05 BX 2290', 'SRL/41722', pg_temp.t(51, '09:00'), bh);
  PERFORM pg_temp.dmove(dsp, 'in_transit', pg_temp.t(50, '08:00'), bh);
  PERFORM pg_temp.dmove(dsp, 'delivered', pg_temp.t(50, '12:30'), 'site@sheetalam.demo');
  PERFORM pg_temp.dmove(dsp, 'pod_uploaded', pg_temp.t(50, '12:50'), 'site@sheetalam.demo', 'pod-vatsalya-ducting.jpg', 'Site store keeper');
  dsp := pg_temp.mkdispatch(o, '[["FCU-800",120],["AHU-15K",12]]', 'Surat Roadlines', 'GJ05 CU 6618', 'SRL/42080', pg_temp.t(34, '09:00'), bh);
  PERFORM pg_temp.dmove(dsp, 'in_transit', pg_temp.t(33, '08:15'), bh);
  PERFORM pg_temp.dmove(dsp, 'delivered', pg_temp.t(33, '13:00'), 'site@sheetalam.demo');
  PERFORM pg_temp.dmove(dsp, 'pod_uploaded', pg_temp.t(33, '13:20'), 'site@sheetalam.demo', 'pod-vatsalya-fcu.jpg', 'Site store keeper');
  iv := pg_temp.mkinvoice('p1_ra2', pg_temp.proj('p1'), o, pg_temp.t(27, '12:00'), 30,
        '[["DCT-GI","GI ducting (fabricated)",6000,1400,null],["PIPE-150","MS chilled-water pipe 150 mm",1200,2700,null],["PIPE-100","MS chilled-water pipe 100 mm",1800,1850,null],["FCU-800","Fan coil unit 800 CFM",120,36500,null],["AHU-15K","Air handling unit 15,000 CFM",12,465000,null]]',
        2, false, NULL, 'RA bill 2 — ducting, piping, FCUs and AHUs supplied.', acc);
  PERFORM pg_temp.issue(iv, pg_temp.t(27, '12:30'), acc);
  PERFORM pg_temp.receive(iv, 15000000, 'rtgs', 'UTR HDFCR52026121000118', pg_temp.t(6, '15:45'), acc, 'Part payment; balance promised after their board meeting.');
  dsp := pg_temp.mkdispatch(o, '[["INS-NIT19",6000],["FCU-800",60]]', 'Surat Roadlines', 'GJ05 BX 2290', 'SRL/42611', pg_temp.t(1, '16:00'), bh);
  PERFORM pg_temp.dmove(dsp, 'in_transit', pg_temp.t(1, '18:30'), bh);

  -- ── P2 Riverfront (out of state → IGST) ──
  o := pg_temp.mkorder('p2', 'p2_v2', pg_temp.t(42, '12:00'), pm, pg_temp.d(-70), 'Work order RSD/WO/0031. Supply only after approved drawings.');
  iv := pg_temp.mkinvoice('p2_adv', pg_temp.proj('p2'), o, pg_temp.t(41, '11:00'), 7,
        '[[null,"Advance — 20% of order value against work order RSD/WO/0031",1,8891600,"995461"]]', NULL, false, NULL, 'Advance as per payment terms (20%).', acc);
  PERFORM pg_temp.issue(iv, pg_temp.t(41, '11:30'), acc);
  PERFORM pg_temp.receive(iv, 10492088, 'rtgs', 'UTR ICICR52026110500921', pg_temp.t(36, '14:00'), acc);

  -- ── P3 Orbit ──
  o := pg_temp.mkorder('p3', 'p3_v2', pg_temp.t(236, '11:00'), pm, pg_temp.d(130), 'PO OIL/TB/HVAC/07.');
  PERFORM pg_temp.reserve(o, pg_temp.t(235, '12:00'), bh);
  PERFORM pg_temp.omove(o, 'in_production', pg_temp.t(185, '12:00'), bh);
  dsp := pg_temp.mkdispatch(o, '[["CH-AC-125",4],["PMP-CHW40",4],["BMS-PKG",1]]', 'Gujarat Heavy Haulage', 'GJ01 KT 3390', 'GHH/26/0611', pg_temp.t(146, '08:00'), bh);
  PERFORM pg_temp.dmove(dsp, 'in_transit', pg_temp.t(146, '09:00'), bh);
  PERFORM pg_temp.dmove(dsp, 'delivered', pg_temp.t(145, '15:00'), 'site@sheetalam.demo');
  PERFORM pg_temp.dmove(dsp, 'pod_uploaded', pg_temp.t(145, '15:20'), 'site@sheetalam.demo', 'pod-orbit-chillers.jpg', 'Jignesh Parikh');
  PERFORM pg_temp.omove(o, 'dispatched', pg_temp.t(146, '09:00'), bh);
  iv := pg_temp.mkinvoice('p3_ra1', pg_temp.proj('p3'), o, pg_temp.t(140, '12:00'), 30,
        '[["CH-AC-125","Air-cooled scroll chiller 125 TR",4,3300000,null],["PMP-CHW40","Chilled water pump set 40 HP",4,310000,null],["BMS-PKG","BMS integration package",1,1300000,null]]',
        1, false, NULL, 'RA bill 1 — equipment.', acc);
  PERFORM pg_temp.issue(iv, pg_temp.t(140, '12:30'), acc);
  PERFORM pg_temp.receive(iv, 18573200, 'rtgs', 'UTR AXISR52026082400117', pg_temp.t(104, '16:00'), acc);
  dsp := pg_temp.mkdispatch(o, '[["AHU-15K",14],["FCU-800",96],["DCT-GI",7800],["PIPE-150",1000],["PIPE-100",1400],["INS-NIT19",8500]]',
         'Surat Roadlines', 'GJ05 CU 6618', 'SRL/38810', pg_temp.t(128, '07:30'), bh, 'Two trucks; second follows next morning.');
  PERFORM pg_temp.dmove(dsp, 'in_transit', pg_temp.t(128, '08:30'), bh);
  PERFORM pg_temp.dmove(dsp, 'delivered', pg_temp.t(127, '16:00'), 'site@sheetalam.demo');
  PERFORM pg_temp.dmove(dsp, 'pod_uploaded', pg_temp.t(127, '16:30'), 'site@sheetalam.demo', 'pod-orbit-bulk.jpg', 'Jignesh Parikh');
  PERFORM pg_temp.omove(o, 'delivered', pg_temp.t(127, '16:30'), bh, 'All supply delivered');
  iv := pg_temp.mkinvoice('p3_ra2', pg_temp.proj('p3'), o, pg_temp.t(70, '12:00'), 30,
        '[["AHU-15K","Air handling unit 15,000 CFM",14,460000,null],["FCU-800","Fan coil unit 800 CFM",96,36000,null],["DCT-GI","GI ducting (fabricated)",7800,1400,null],["PIPE-150","MS chilled-water pipe 150 mm",1000,2700,null],["PIPE-100","MS chilled-water pipe 100 mm",1400,1850,null],["INS-NIT19","Nitrile rubber insulation 19 mm",8500,920,null]]',
        2, false, NULL, 'RA bill 2 — bulk material supplied and installed.', acc);
  PERFORM pg_temp.issue(iv, pg_temp.t(70, '12:30'), acc);
  PERFORM pg_temp.cmove(iv, 'overdue', pg_temp.t(39, '10:00'), acc, 'Past due date');
  PERFORM pg_temp.cmove(iv, 'dunning_whatsapp', pg_temp.t(35, '10:00'), acc, 'Reminder sent on WhatsApp');
  PERFORM pg_temp.receive(iv, 15000000, 'rtgs', 'UTR KKBKR52026111100340', pg_temp.t(33, '17:10'), acc, 'Part payment.');
  SELECT id INTO c FROM collection WHERE invoice_id = iv;
  INSERT INTO promise_to_pay (tenant_id, collection_id, invoice_id, amount, promise_date, contact_id, notes, created_at, created_by)
  VALUES (pg_temp.tid(), c, iv, 10000000, pg_temp.d(-3), pg_temp.contact('orbit_acc'),
          'Farida (accounts) promised ₹1 Cr after their tenant''s rent comes in; balance once commissioning is signed off.', pg_temp.t(4, '16:40'), pg_temp.u(acc));
  PERFORM pg_temp.cmove(iv, 'promise_to_pay', pg_temp.t(4, '16:45'), acc, 'Promise to pay ₹1 Cr');
  UPDATE activity SET created_at = pg_temp.t(4, '16:40') WHERE entity_id = c AND created_at = now();
  PERFORM pg_temp.stamp(pg_temp.proj('p3'), pg_temp.t(4, '16:40'), pg_temp.u(acc));

  -- ── P4 Aaroha ──
  o := pg_temp.mkorder('p4', 'p4_v1', pg_temp.t(330, '11:00'), pm, pg_temp.d(255), 'PO ALS/ENG/PO/2025/221.');
  PERFORM pg_temp.reserve(o, pg_temp.t(329, '12:00'), bh);
  dsp := pg_temp.mkdispatch(o, '[["CH-AC-125",2],["AHU-CR-8K",6],["AHU-15K",2],["DCT-GI",3200],["PIPE-100",800],["INS-NIT19",3500],["PMP-CHW40",2],["BMS-PKG",1]]',
         'Gujarat Heavy Haulage', 'GJ16 AV 5002', 'GHH/25/2218', pg_temp.t(262, '07:00'), bh);
  PERFORM pg_temp.dmove(dsp, 'in_transit', pg_temp.t(262, '08:00'), bh);
  PERFORM pg_temp.dmove(dsp, 'delivered', pg_temp.t(262, '15:30'), 'site@sheetalam.demo');
  PERFORM pg_temp.dmove(dsp, 'pod_uploaded', pg_temp.t(262, '16:00'), 'site@sheetalam.demo', 'pod-aaroha.jpg', 'Suresh Nair');
  PERFORM pg_temp.omove(o, 'delivered', pg_temp.t(262, '16:00'), bh);
  iv := pg_temp.mkinvoice('p4_ra1', pg_temp.proj('p4'), o, pg_temp.t(258, '12:00'), 30,
        '[["CH-AC-125","Air-cooled scroll chiller 125 TR",2,3300000,null],["AHU-CR-8K","Cleanroom AHU 8,000 CFM (HEPA)",6,710000,null],["AHU-15K","Air handling unit 15,000 CFM",2,470000,null],["DCT-GI","GI ducting (fabricated)",3200,1450,null],["PIPE-100","MS chilled-water pipe 100 mm",800,1900,null],["INS-NIT19","Nitrile rubber insulation 19 mm",3500,950,null],["PMP-CHW40","Chilled water pump set 40 HP",2,320000,null],["BMS-PKG","BMS integration package",1,900000,null]]',
        1, false, NULL, 'RA bill 1 — all supply.', acc);
  PERFORM pg_temp.issue(iv, pg_temp.t(258, '12:30'), acc);
  PERFORM pg_temp.receive(iv, 26933500, 'rtgs', 'UTR SBINR52026012000877', pg_temp.t(225, '15:00'), acc);
  iv := pg_temp.mkinvoice('p4_final', pg_temp.proj('p4'), o, pg_temp.t(62, '12:00'), 30,
        '[["SVC-ITC","Installation, testing & commissioning",1,2800000,null],["SVC-TAB","Testing, adjusting & balancing (TAB)",1,350000,null]]',
        2, true, 5, 'Final bill. 5% retention held till the end of the defect liability period.', acc);
  PERFORM pg_temp.issue(iv, pg_temp.t(62, '12:30'), acc);
  PERFORM pg_temp.receive(iv, 3531150, 'neft', 'NEFT N3452026111800120', pg_temp.t(40, '11:00'), acc);
  PERFORM pg_temp.omove(o, 'closed', pg_temp.t(40, '11:30'), pm, 'Final bill paid; retention due after DLP');

  -- ── P6 Smile Care (small job) ──
  o := pg_temp.mkorder('p6', 'p6', pg_temp.t(11, '11:00'), pm, pg_temp.d(5), 'Clinic opening on the 25th — finish before that.');
  PERFORM pg_temp.reserve(o, pg_temp.t(11, '11:30'), bh);
  iv := pg_temp.mkinvoice('p6_supply', pg_temp.proj('p6'), o, pg_temp.t(11, '12:00'), 15,
        '[["CAS-2","Cassette AC 2 TR",6,76000,null],["SPL-15","Split AC 1.5 TR inverter",4,45000,null]]', NULL, false, NULL,
        '50% advance received with order; balance on installation.', acc);
  PERFORM pg_temp.issue(iv, pg_temp.t(11, '12:15'), acc);
  PERFORM pg_temp.receive(iv, 375000, 'upi', 'UPI 4421 0987 2231', pg_temp.t(11, '12:40'), acc, 'Advance');
  dsp := pg_temp.mkdispatch(o, '[["CAS-2",6],["SPL-15",4]]', 'Surat Roadlines', 'GJ05 TT 1182', 'SRL/42410', pg_temp.t(8, '10:00'), bh);
  PERFORM pg_temp.dmove(dsp, 'in_transit', pg_temp.t(7, '10:30'), bh);
  PERFORM pg_temp.dmove(dsp, 'delivered', pg_temp.t(7, '14:30'), 'site@sheetalam.demo');
  PERFORM pg_temp.dmove(dsp, 'pod_uploaded', pg_temp.t(7, '14:45'), 'site@sheetalam.demo', 'pod-smile.jpg', 'Dr. Mehul Shah');
  PERFORM pg_temp.omove(o, 'delivered', pg_temp.t(7, '14:45'), bh);
END $$;
