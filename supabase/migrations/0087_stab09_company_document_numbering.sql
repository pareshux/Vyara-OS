-- Capability: Platform (document numbering) — STAB-09 (BIL-04, BIL-24)
--
-- Before: every document type used one global Postgres sequence shared
-- by all companies, so a new company's first invoice could be no. 17,
-- and the year in a number was the calendar year of "now". Lead,
-- dispatch, dealer and stock-transfer numbers ignored the company's
-- template and were always "VT-…".
--
-- After: one counter per company, document type and period. The period
-- is whatever the template's date tokens say — the counter is keyed by
-- the number with its sequence part blanked out, so
--   INV/{fy}/{nnnn}     → one counter per financial year (April–March)
--   RA-INV-{yyyy}-{nnnn}→ one counter per calendar year
--   DLR-{nnnn}          → one counter forever
-- Date tokens use the document's own date (invoice date, PO date …)
-- where it has one, else today in India time.
--
-- New tokens: {fy} = 2026-27, {fyy} = 26-27.
--   INV/{fy}/{nnnn} → INV/2026-27/0001 (16 characters — GST's limit).
--
-- A counter that doesn't exist yet starts after the highest number the
-- company already has in that pattern, so existing numbers never repeat.
-- A number that already exists (typed in by hand, imported) is skipped.
--
-- Existing companies keep exactly the numbering they had: every
-- document type without a template gets its old "VT-…-{yyyy}-{nnnn}"
-- pattern written into its settings. New companies get neutral
-- defaults (INV/{fy}/{nnnn} …) unless the starter pack sets others.

BEGIN;

-- ─── 1. Counters ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.doc_counter (
  tenant_id  UUID NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  period_key TEXT NOT NULL,
  last_no    BIGINT NOT NULL DEFAULT 0 CHECK (last_no >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, kind, period_key)
);
ALTER TABLE public.doc_counter ENABLE ROW LEVEL SECURITY;
-- No policies: only the SECURITY DEFINER functions below touch it.
REVOKE ALL ON public.doc_counter FROM anon, authenticated;

-- ─── 2. Document kinds ──────────────────────────────────────────────
-- kind → table, number column, date column ('' = none), default template.
CREATE OR REPLACE FUNCTION public.doc_number_kind(p_kind TEXT)
RETURNS TABLE (tbl TEXT, num_col TEXT, date_col TEXT, default_template TEXT)
LANGUAGE sql IMMUTABLE
SET search_path = public
AS $$
  SELECT k.tbl, k.num_col, k.date_col, k.tpl FROM (VALUES
    ('quotation',            'quotation',             'quotation_number', '',             'QT/{fy}/{nnnn}'),
    ('sales_order',          'sales_order',           'order_number',     'order_date',   'SO/{fy}/{nnnn}'),
    ('invoice',              'invoice',               'invoice_number',   'invoice_date', 'INV/{fy}/{nnnn}'),
    ('dispatch',             'dispatch',              'dispatch_number',  '',             'DC/{fy}/{nnnn}'),
    ('dealer',               'dealer',                'dealer_code',      '',             'DLR-{nnnn}'),
    ('lead',                 'lead',                  'lead_number',      '',             'LD/{fy}/{nnnn}'),
    ('stock_transfer',       'stock_transfer',        'transfer_number',  '',             'ST/{fy}/{nnnn}'),
    ('purchase_order',       'purchase_order',        'po_number',        'po_date',      'PO/{fy}/{nnnn}'),
    ('goods_receipt_note',   'goods_receipt_note',    'grn_number',       'grn_date',     'GRN/{fy}/{nnnn}'),
    ('return_to_vendor',     'return_to_vendor',      'rtv_number',       'rtv_date',     'RTV/{fy}/{nnnn}'),
    ('vendor_bill',          'vendor_bill',           'bill_number',      'bill_date',    'VB/{fy}/{nnnn}'),
    ('vendor_payment',       'vendor_payment',        'payment_number',   'payment_date', 'PAY/{fy}/{nnnn}'),
    ('purchase_requisition', 'purchase_requisition',  'pr_number',        '',             'PR/{fy}/{nnnn}'),
    ('rfq',                  'request_for_quotation', 'rfq_number',       'rfq_date',     'RFQ/{fy}/{nnnn}'),
    ('blanket_po',           'blanket_po',            'bpo_number',       '',             'BPO/{fy}/{nnnn}'),
    ('job_work_challan',     'job_work_challan',      'challan_number',   'challan_date', 'JWC/{fy}/{nnnn}'),
    ('complaint',            'complaint',             'complaint_number', '',             'CMP/{fy}/{nnnn}'),
    ('amc',                  'amc_contract',          'contract_number',  '',             'AMC/{fy}/{nnnn}')
  ) AS k(kind, tbl, num_col, date_col, tpl)
  WHERE k.kind = p_kind
$$;

-- ─── 3. Rendering ───────────────────────────────────────────────────
-- p_seq NULL renders the sequence part as '#' (the counter's key).
CREATE OR REPLACE FUNCTION public.render_doc_number(p_template TEXT, p_seq BIGINT, p_date DATE)
RETURNS TEXT
LANGUAGE plpgsql IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_fy_start INT := CASE WHEN extract(month FROM p_date) >= 4
                         THEN extract(year FROM p_date)::INT
                         ELSE extract(year FROM p_date)::INT - 1 END;
  v TEXT := p_template;
BEGIN
  v := replace(v, '{fy}',  v_fy_start::TEXT || '-' || lpad(((v_fy_start + 1) % 100)::TEXT, 2, '0'));
  v := replace(v, '{fyy}', lpad((v_fy_start % 100)::TEXT, 2, '0') || '-' || lpad(((v_fy_start + 1) % 100)::TEXT, 2, '0'));
  v := replace(v, '{yyyy}', to_char(p_date, 'YYYY'));
  v := replace(v, '{yy}',   to_char(p_date, 'YY'));
  v := replace(v, '{mm}',   to_char(p_date, 'MM'));
  v := replace(v, '{nnnnn}', CASE WHEN p_seq IS NULL THEN '#' ELSE lpad(p_seq::TEXT, 5, '0') END);
  v := replace(v, '{nnnn}',  CASE WHEN p_seq IS NULL THEN '#' ELSE lpad(p_seq::TEXT, 4, '0') END);
  v := replace(v, '{nnn}',   CASE WHEN p_seq IS NULL THEN '#' ELSE lpad(p_seq::TEXT, 3, '0') END);
  RETURN v;
END;
$$;

-- A usable template has exactly one sequence token and only known tokens.
CREATE OR REPLACE FUNCTION public.doc_template_ok(p_template TEXT)
RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE
SET search_path = public
AS $$
  SELECT p_template IS NOT NULL
     AND length(p_template) BETWEEN 3 AND 40
     AND (SELECT count(*) FROM regexp_matches(p_template, '\{(nnn|nnnn|nnnnn)\}', 'g')) = 1
     AND NOT EXISTS (
       SELECT 1 FROM regexp_matches(p_template, '\{([^}]*)\}', 'g') m
       WHERE m[1] NOT IN ('fy','fyy','yyyy','yy','mm','nnn','nnnn','nnnnn'))
     AND position('#' IN p_template) = 0
$$;

-- ─── 4. Allocation ──────────────────────────────────────────────────
-- p_peek = true: return the next number without using it up.
CREATE OR REPLACE FUNCTION public.allocate_doc_number(
  p_tenant UUID, p_kind TEXT, p_date DATE DEFAULT NULL, p_peek BOOLEAN DEFAULT false)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  k        RECORD;
  v_tpl    TEXT;
  v_date   DATE := COALESCE(p_date, current_date);
  v_key    TEXT;
  v_re     TEXT;
  v_start  BIGINT;
  v_no     BIGINT;
  v_num    TEXT;
  v_taken  BOOLEAN;
  i        INT := 0;
BEGIN
  SELECT * INTO k FROM doc_number_kind(p_kind);
  IF k.tbl IS NULL THEN
    RAISE EXCEPTION 'Unknown document kind: %', p_kind;
  END IF;

  SELECT settings #>> ARRAY['codes', p_kind] INTO v_tpl FROM tenant WHERE id = p_tenant;
  IF NOT doc_template_ok(v_tpl) THEN
    v_tpl := k.default_template;
  END IF;

  v_key := render_doc_number(v_tpl, NULL, v_date);

  SELECT last_no INTO v_no FROM doc_counter
   WHERE tenant_id = p_tenant AND kind = p_kind AND period_key = v_key;

  IF NOT FOUND THEN
    -- Start after the highest number already used in this pattern.
    v_re := '^' || replace(regexp_replace(v_key, '([.^$*+?()\[\]{}|\\/-])', '\\\1', 'g'), '#', '([0-9]+)') || '$';
    EXECUTE format(
      'SELECT COALESCE(max((substring(%1$I FROM %2$L))::BIGINT), 0) FROM %3$I WHERE tenant_id = $1 AND %1$I ~ %2$L',
      k.num_col, v_re, k.tbl)
      INTO v_start USING p_tenant;
    IF p_peek THEN
      v_no := v_start;
    ELSE
      INSERT INTO doc_counter (tenant_id, kind, period_key, last_no)
      VALUES (p_tenant, p_kind, v_key, v_start)
      ON CONFLICT DO NOTHING;
    END IF;
  END IF;

  LOOP
    i := i + 1;
    IF p_peek THEN
      v_no := v_no + 1;
    ELSE
      UPDATE doc_counter SET last_no = last_no + 1, updated_at = now()
       WHERE tenant_id = p_tenant AND kind = p_kind AND period_key = v_key
      RETURNING last_no INTO v_no;
    END IF;
    v_num := render_doc_number(v_tpl, v_no, v_date);
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE tenant_id = $1 AND %I = $2)', k.tbl, k.num_col)
      INTO v_taken USING p_tenant, v_num;
    EXIT WHEN NOT v_taken;
    IF i >= 1000 THEN
      RAISE EXCEPTION 'Could not find a free % number after % tries (pattern %)', p_kind, i, v_tpl;
    END IF;
  END LOOP;

  RETURN v_num;
END;
$$;
REVOKE ALL ON FUNCTION public.allocate_doc_number(UUID, TEXT, DATE, BOOLEAN) FROM PUBLIC, anon, authenticated;

-- What the next number of each kind will be, for the owner's settings screen.
CREATE OR REPLACE FUNCTION public.peek_doc_numbers()
RETURNS TABLE (kind TEXT, next_number TEXT)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tenant UUID;
  v_kind   TEXT;
BEGIN
  SELECT p.tenant_id INTO v_tenant FROM user_profile p
   WHERE p.id = auth.uid() AND p.role = 'admin' AND p.is_active;
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'Only the owner can see numbering' USING ERRCODE = '42501';
  END IF;
  FOREACH v_kind IN ARRAY ARRAY['quotation','sales_order','invoice','dispatch','dealer','lead',
    'stock_transfer','purchase_order','goods_receipt_note','return_to_vendor','vendor_bill',
    'vendor_payment','purchase_requisition','rfq','blanket_po','job_work_challan','complaint','amc']
  LOOP
    kind := v_kind;
    next_number := allocate_doc_number(v_tenant, v_kind, current_date, true);
    RETURN NEXT;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.peek_doc_numbers() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.peek_doc_numbers() TO authenticated;

-- ─── 5. One trigger function for all 18 document tables ─────────────
-- TG_ARGV: kind, number column, date column ('' = none).
CREATE OR REPLACE FUNCTION public.trg_assign_doc_number()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row  JSONB := to_jsonb(NEW);
  v_date DATE;
BEGIN
  IF COALESCE(v_row ->> TG_ARGV[1], '') <> '' THEN
    RETURN NEW;            -- number given (import, manual entry)
  END IF;
  IF TG_ARGV[2] <> '' AND v_row ->> TG_ARGV[2] IS NOT NULL THEN
    v_date := (v_row ->> TG_ARGV[2])::DATE;
  END IF;
  NEW := jsonb_populate_record(NEW, jsonb_build_object(
    TG_ARGV[1], allocate_doc_number(NEW.tenant_id, TG_ARGV[0], v_date)));
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('quotation',             'trg_quotation_number',              'set_quotation_number',              'quotation'),
    ('sales_order',           'trg_sales_order_number',            'set_sales_order_number',            'sales_order'),
    ('invoice',               'trg_invoice_number',                'set_invoice_number',                'invoice'),
    ('dispatch',              'trg_dispatch_number',               'set_dispatch_number',               'dispatch'),
    ('dealer',                'trg_dealer_code',                   'set_dealer_code',                   'dealer'),
    ('lead',                  'trg_lead_number',                   'set_lead_number',                   'lead'),
    ('stock_transfer',        'trg_stock_transfer_number',         'set_stock_transfer_number',         'stock_transfer'),
    ('purchase_order',        'set_purchase_order_number_t',       'set_purchase_order_number',         'purchase_order'),
    ('goods_receipt_note',    'set_goods_receipt_note_number_t',   'set_goods_receipt_note_number',     'goods_receipt_note'),
    ('return_to_vendor',      'set_return_to_vendor_number_t',     'set_return_to_vendor_number',       'return_to_vendor'),
    ('vendor_bill',           'set_vendor_bill_number_t',          'set_vendor_bill_number',            'vendor_bill'),
    ('vendor_payment',        'set_vendor_payment_number_t',       'set_vendor_payment_number',         'vendor_payment'),
    ('purchase_requisition',  'set_purchase_requisition_number_t', 'set_purchase_requisition_number',   'purchase_requisition'),
    ('request_for_quotation', 'set_request_for_quotation_number_t','set_request_for_quotation_number',  'rfq'),
    ('blanket_po',            'set_blanket_po_number_t',           'set_blanket_po_number',             'blanket_po'),
    ('job_work_challan',      'set_job_work_challan_number_t',     'set_job_work_challan_number',       'job_work_challan'),
    ('complaint',             'trg_complaint_number',              'set_complaint_number',              'complaint'),
    ('amc_contract',          'trg_amc_contract_number',           'set_amc_contract_number',           'amc')
  ) AS t(tbl, trg, fn, kind)
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', r.trg, r.tbl);
    EXECUTE format('DROP FUNCTION IF EXISTS public.%I()', r.fn);
    -- Same trigger name, so it still fires in the same order as before.
    EXECUTE (SELECT format(
      'CREATE TRIGGER %I BEFORE INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public.trg_assign_doc_number(%L, %L, %L)',
      r.trg, r.tbl, r.kind, k.num_col, k.date_col) FROM doc_number_kind(r.kind) k);
  END LOOP;
END $$;

-- The old helpers. next_code_sequence was only used to pre-fill quote
-- numbers in the app; render_tenant_code only by the old triggers.
DROP FUNCTION IF EXISTS public.next_code_sequence(TEXT);
DROP FUNCTION IF EXISTS public.render_tenant_code(UUID, TEXT, BIGINT);

-- ─── 6. Owner saves company details / numbering ─────────────────────
-- Logins can only read their tenant row; the owner changes these two
-- sections through this function. Merges, so a section can be saved in
-- part; writes an audit_log row with the old and new values.
CREATE OR REPLACE FUNCTION public.save_company_settings(p_section TEXT, p_value JSONB)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tenant UUID;
  v_old    JSONB;
  v_new    JSONB;
  v_key    TEXT;
  v_val    TEXT;
BEGIN
  SELECT p.tenant_id INTO v_tenant FROM user_profile p
   WHERE p.id = auth.uid() AND p.role = 'admin' AND p.is_active;
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'Only the owner can change company settings' USING ERRCODE = '42501';
  END IF;
  IF p_section NOT IN ('company', 'codes') OR jsonb_typeof(p_value) <> 'object' THEN
    RAISE EXCEPTION 'Unknown settings section %', p_section;
  END IF;

  IF p_section = 'codes' THEN
    FOR v_key, v_val IN SELECT key, value #>> '{}' FROM jsonb_each(p_value) LOOP
      IF NOT EXISTS (SELECT 1 FROM doc_number_kind(v_key)) THEN
        RAISE EXCEPTION 'Unknown document kind %', v_key;
      END IF;
      IF NOT doc_template_ok(v_val) THEN
        RAISE EXCEPTION 'The % pattern "%" can''t be used', v_key, v_val;
      END IF;
    END LOOP;
  END IF;

  SELECT COALESCE(settings -> p_section, '{}'::jsonb) INTO v_old FROM tenant WHERE id = v_tenant FOR UPDATE;
  v_new := v_old || p_value;

  UPDATE tenant
     SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), ARRAY[p_section], v_new)
   WHERE id = v_tenant;

  INSERT INTO audit_log (tenant_id, entity_type, entity_id, action, actor_id, actor_role, old_value, new_value)
  VALUES (v_tenant, 'tenant', v_tenant,
          CASE p_section WHEN 'company' THEN 'company_details_updated' ELSE 'numbering_updated' END,
          auth.uid(), 'admin', v_old, v_new);

  RETURN v_new;
END;
$$;
REVOKE ALL ON FUNCTION public.save_company_settings(TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_company_settings(TEXT, JSONB) TO authenticated;

-- ─── 7. Existing companies keep the numbers they had ────────────────
-- Write the old fallback pattern for every kind the company has no
-- template for. (lead / dispatch / dealer / stock_transfer used to
-- ignore templates; where a company already set one, it now applies.)
UPDATE public.tenant t
   SET settings = jsonb_set(
         COALESCE(t.settings, '{}'::jsonb), '{codes}',
         (SELECT jsonb_object_agg(d.kind, d.tpl) FROM (VALUES
            ('quotation','VT-QT-{yyyy}-{nnnn}'), ('sales_order','VT-SO-{yyyy}-{nnnn}'),
            ('invoice','VT-INV-{yyyy}-{nnnn}'), ('dispatch','VT-DC-{yyyy}-{nnnn}'),
            ('dealer','VT-DLR-{nnnn}'), ('lead','VT-LD-{yyyy}-{nnnn}'),
            ('stock_transfer','VT-ST-{yyyy}-{nnnn}'), ('purchase_order','VT-PO-{yyyy}-{nnnn}'),
            ('goods_receipt_note','VT-GRN-{yyyy}-{nnnn}'), ('return_to_vendor','VT-RTV-{yyyy}-{nnnn}'),
            ('vendor_bill','VT-VB-{yyyy}-{nnnn}'), ('vendor_payment','VT-PAY-{yyyy}-{nnnn}'),
            ('purchase_requisition','VT-PR-{yyyy}-{nnnn}'), ('rfq','VT-RFQ-{yyyy}-{nnnn}'),
            ('blanket_po','VT-BPO-{yyyy}-{nnnn}'), ('job_work_challan','VT-JWC-{yyyy}-{nnnn}'),
            ('complaint','VT-CMP-{yyyy}-{nnnn}'), ('amc','VT-AMC-{yyyy}-{nnnn}')
          ) AS d(kind, tpl))
         || COALESCE(t.settings -> 'codes', '{}'::jsonb));

COMMIT;

-- New functions must be visible to the API straight away.
NOTIFY pgrst, 'reload schema';
