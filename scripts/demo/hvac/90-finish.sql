-- Capability: Platform (demo data) — ARCH-008
-- Tidy up: stage task due dates, document numbers in date order, checks.

-- Stage tasks are due a stage's days after the work arrived.
UPDATE task t SET due_at = w.arrived_at + make_interval(days => COALESCE(ss.sla_days, s.sla_days))
  FROM project_stage_work w
  JOIN pipeline_stage s ON s.id = w.pipeline_stage_id
  LEFT JOIN pipeline_substage ss ON ss.id = w.pipeline_substage_id
 WHERE t.tenant_id = pg_temp.tid() AND t.type = 'stage_work' AND t.source_entity_id = w.id
   AND COALESCE(ss.sla_days, s.sla_days) IS NOT NULL;

-- Document numbers in date order, per financial year (the seed wrote them in
-- the order it ran). Text that quotes an old number is updated too.
CREATE TEMP TABLE demo_renum (old text, new text, tok text) ON COMMIT DROP;
DO $$
DECLARE kind text; k record; tpl text; r record; n int; pk text; prev text;
BEGIN
  FOREACH kind IN ARRAY ARRAY['lead', 'quotation', 'sales_order', 'dispatch', 'invoice', 'purchase_order', 'goods_receipt_note',
                              'vendor_bill', 'complaint', 'amc'] LOOP
    SELECT * INTO k FROM doc_number_kind(kind);
    SELECT settings #>> ARRAY['codes', kind] INTO tpl FROM tenant WHERE id = pg_temp.tid();
    IF NOT doc_template_ok(tpl) THEN tpl := k.default_template; END IF;
    prev := NULL; n := 0;
    FOR r IN EXECUTE format(
        'SELECT id, %1$I AS num, COALESCE(%2$s, (created_at AT TIME ZONE ''Asia/Kolkata'')::date) AS d FROM %3$I
          WHERE tenant_id = $1 ORDER BY 3, created_at, id',
        k.num_col, CASE WHEN COALESCE(k.date_col, '') <> '' THEN quote_ident(k.date_col) ELSE 'NULL::date' END, k.tbl)
      USING pg_temp.tid() LOOP
      pk := render_doc_number(tpl, NULL, r.d);
      IF pk IS DISTINCT FROM prev THEN n := 0; prev := pk; END IF;
      n := n + 1;
      INSERT INTO demo_renum VALUES (r.num, render_doc_number(tpl, n, r.d), '⟦' || kind || ':' || r.id || '⟧');
      EXECUTE format('UPDATE %I SET %I = $1 WHERE id = $2', k.tbl, k.num_col) USING '⟦' || kind || ':' || r.id || '⟧', r.id;
    END LOOP;
    FOR r IN EXECUTE format('SELECT id, %1$I AS num FROM %2$I WHERE tenant_id = $1', k.num_col, k.tbl) USING pg_temp.tid() LOOP
      EXECUTE format('UPDATE %I SET %I = $1 WHERE id = $2', k.tbl, k.num_col) USING (SELECT new FROM demo_renum WHERE tok = r.num), r.id;
    END LOOP;
  END LOOP;
END $$;
DELETE FROM doc_counter WHERE tenant_id = pg_temp.tid();

DO $$
DECLARE r record;
BEGIN
  -- Two passes (old → token → new) so a new number that equals another old one isn't replaced twice.
  FOR r IN SELECT * FROM demo_renum WHERE old <> new LOOP
    UPDATE activity SET content = replace(content::text, r.old, r.tok)::jsonb WHERE tenant_id = pg_temp.tid() AND content::text LIKE '%' || r.old || '%';
    UPDATE notification SET title = replace(title, r.old, r.tok), body = replace(body, r.old, r.tok)
     WHERE tenant_id = pg_temp.tid() AND (title LIKE '%' || r.old || '%' OR body LIKE '%' || r.old || '%');
    UPDATE task SET title = replace(title, r.old, r.tok) WHERE tenant_id = pg_temp.tid() AND title LIKE '%' || r.old || '%';
    UPDATE sales_order_stage_history SET remark = replace(remark, r.old, r.tok) WHERE tenant_id = pg_temp.tid() AND remark LIKE '%' || r.old || '%';
    UPDATE project_stage_history SET remark = replace(remark, r.old, r.tok) WHERE tenant_id = pg_temp.tid() AND remark LIKE '%' || r.old || '%';
    UPDATE lead_stage_history SET remark = replace(remark, r.old, r.tok) WHERE tenant_id = pg_temp.tid() AND remark LIKE '%' || r.old || '%';
  END LOOP;
  FOR r IN SELECT * FROM demo_renum WHERE old <> new LOOP
    UPDATE activity SET content = replace(content::text, r.tok, r.new)::jsonb WHERE tenant_id = pg_temp.tid() AND content::text LIKE '%' || r.tok || '%';
    UPDATE notification SET title = replace(title, r.tok, r.new), body = replace(body, r.tok, r.new)
     WHERE tenant_id = pg_temp.tid() AND (title LIKE '%' || r.tok || '%' OR body LIKE '%' || r.tok || '%');
    UPDATE task SET title = replace(title, r.tok, r.new) WHERE tenant_id = pg_temp.tid() AND title LIKE '%' || r.tok || '%';
    UPDATE sales_order_stage_history SET remark = replace(remark, r.tok, r.new) WHERE tenant_id = pg_temp.tid() AND remark LIKE '%' || r.tok || '%';
    UPDATE project_stage_history SET remark = replace(remark, r.tok, r.new) WHERE tenant_id = pg_temp.tid() AND remark LIKE '%' || r.tok || '%';
    UPDATE lead_stage_history SET remark = replace(remark, r.tok, r.new) WHERE tenant_id = pg_temp.tid() AND remark LIKE '%' || r.tok || '%';
  END LOOP;
END $$;

-- Alerts from the last three days are unread; older ones read.
UPDATE notification SET is_read = created_at < now() - interval '3 days',
       read_at = CASE WHEN created_at < now() - interval '3 days' THEN created_at + interval '2 hours' END
 WHERE tenant_id = pg_temp.tid();
-- The seed sends nothing on WhatsApp.
DELETE FROM alert_delivery WHERE tenant_id = pg_temp.tid();

ALTER TABLE project_stage_event ENABLE TRIGGER trg_stage_event_immutable;

-- Checks: nothing left dated "now" by the seed, nothing in the future.
DO $$
DECLARE bad text;
BEGIN
  SELECT string_agg(x, ', ') INTO bad FROM (
    SELECT 'activity' x FROM activity WHERE tenant_id = pg_temp.tid() AND created_at = now() HAVING count(*) > 0
    UNION ALL SELECT 'project_stage_event' FROM project_stage_event WHERE tenant_id = pg_temp.tid() AND (created_at = now() OR occurred_at > now()) HAVING count(*) > 0
    UNION ALL SELECT 'project_stage_work' FROM project_stage_work WHERE tenant_id = pg_temp.tid() AND now() IN (created_at, arrived_at, updated_at) HAVING count(*) > 0
    UNION ALL SELECT 'task' FROM task WHERE tenant_id = pg_temp.tid() AND created_at = now() HAVING count(*) > 0
    UNION ALL SELECT 'notification' FROM notification WHERE tenant_id = pg_temp.tid() AND created_at = now() HAVING count(*) > 0
    UNION ALL SELECT 'stock_movement' FROM stock_movement WHERE tenant_id = pg_temp.tid() AND created_at = now() HAVING count(*) > 0
    UNION ALL SELECT 'numbers' FROM demo_renum WHERE new IS NULL HAVING count(*) > 0
  ) z;
  IF bad IS NOT NULL THEN RAISE WARNING 'Demo seed left rows dated now or unnumbered in: %', bad; END IF;
END $$;

SELECT 'Demo company ready' AS done,
       (SELECT count(*) FROM project WHERE tenant_id = pg_temp.tid()) AS projects,
       (SELECT count(*) FROM lead WHERE tenant_id = pg_temp.tid()) AS leads,
       (SELECT count(*) FROM project_stage_event WHERE tenant_id = pg_temp.tid()) AS stage_events,
       (SELECT count(*) FROM invoice WHERE tenant_id = pg_temp.tid()) AS invoices;
