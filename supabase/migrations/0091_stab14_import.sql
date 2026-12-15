-- Capability: Platform (configuration, data import) — STAB-14 / PLAT-025
--
-- Bring a company's existing lists in from Excel or CSV. Decisions ticked in
-- the STAB-14 edge-case doc (15 Dec 2026).
--
--   * product_unit — each company's own list of units. Before: products were
--     limited to ten units fixed in a CHECK (no set, metre, bag, litre), which
--     an HVAC or electrical company can't live with. The ten are carried over
--     for every company; owners add more.
--   * product.category — the fixed CHECK (Paver, Kerb, … Cable, Panel) is
--     dropped: categories are free text, they drive no logic.
--   * data_import / data_import_row — one record per confirmed import and per
--     record it added or changed (old and new values), for history, the
--     "imported" note and undo.
--   * stab14_apply(actor, import, ops) — writes a whole import in ONE
--     transaction (all or nothing). Server only. The app works out each row;
--     this function only executes inserts/updates on an allow-list of tables
--     and columns, resolves references to rows added earlier in the same
--     import, refuses an update if the record changed since the preview, and
--     records every change.
--   * stab14_undo(actor, import) — owner, within 7 days: removes what the
--     import added and restores what it changed, but only records nothing has
--     touched or used since; returns what it left. Opening stock is undone by
--     a reversing ledger entry, never by deleting the original.

BEGIN;

-- ─── 1. Units: each company's own list ─────────────────────────────
CREATE TABLE IF NOT EXISTS public.product_unit (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES public.tenant(id),
  code        TEXT NOT NULL CHECK (code = btrim(code) AND length(code) BETWEEN 1 AND 20),
  sort_order  INT NOT NULL DEFAULT 0,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by  UUID,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS product_unit_code_uniq ON public.product_unit (tenant_id, lower(code));

ALTER TABLE public.product_unit ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS product_unit_read ON public.product_unit;
CREATE POLICY product_unit_read ON public.product_unit FOR SELECT USING (tenant_id = current_tenant_id());
DROP POLICY IF EXISTS product_unit_owner_write ON public.product_unit;
CREATE POLICY product_unit_owner_write ON public.product_unit FOR ALL
  USING (tenant_id = current_tenant_id() AND is_tenant_admin())
  WITH CHECK (tenant_id = current_tenant_id() AND is_tenant_admin());
REVOKE ALL ON public.product_unit FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.product_unit TO authenticated;
SELECT stab_dealer_lockout('product_unit');

-- A unit's code is what products store: it can't be renamed or deleted once used.
CREATE OR REPLACE FUNCTION public.stab14_unit_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.code <> OLD.code AND EXISTS (SELECT 1 FROM product WHERE tenant_id = OLD.tenant_id AND unit = OLD.code) THEN
      RAISE EXCEPTION 'Products use "%" — add a new unit instead of renaming it', OLD.code USING ERRCODE = '23503';
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM product WHERE tenant_id = OLD.tenant_id AND unit = OLD.code) THEN
    RAISE EXCEPTION 'Products use "%" — retire it instead of deleting', OLD.code USING ERRCODE = '23503';
  END IF;
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS trg_product_unit_guard ON public.product_unit;
CREATE TRIGGER trg_product_unit_guard BEFORE UPDATE OR DELETE ON public.product_unit
  FOR EACH ROW EXECUTE FUNCTION public.stab14_unit_guard();

-- The ten units products could use until now, for every company.
INSERT INTO public.product_unit (tenant_id, code, sort_order)
SELECT t.id, u.code, u.ord * 10
  FROM public.tenant t
 CROSS JOIN (VALUES ('nos',1),('sqft',2),('sqm',3),('rft',4),('rmt',5),('running metre',6),('kg',7),('MT',8),('kVA',9),('lot',10)) u(code, ord)
ON CONFLICT DO NOTHING;

ALTER TABLE public.product DROP CONSTRAINT IF EXISTS product_unit_check;
ALTER TABLE public.product DROP CONSTRAINT IF EXISTS product_category_check;
DO $$
DECLARE c TEXT;
BEGIN
  -- Constraint names differ between databases; drop any CHECK on unit or category.
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'public.product'::regclass AND contype = 'c'
            AND (pg_get_constraintdef(oid) ILIKE '%unit = ANY%' OR pg_get_constraintdef(oid) ILIKE '%category = ANY%') LOOP
    EXECUTE format('ALTER TABLE public.product DROP CONSTRAINT %I', c);
  END LOOP;
END $$;
ALTER TABLE public.product DROP CONSTRAINT IF EXISTS product_category_len;
ALTER TABLE public.product ADD CONSTRAINT product_category_len CHECK (category IS NULL OR length(category) <= 40);

-- A product's unit must be one of its company's active units (an old unit stays valid while unchanged).
CREATE OR REPLACE FUNCTION public.stab14_product_unit_check()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.unit IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.unit IS NOT DISTINCT FROM OLD.unit THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM product_unit WHERE tenant_id = NEW.tenant_id AND code = NEW.unit AND is_active) THEN
    RAISE EXCEPTION 'Unit "%" isn''t one of your units (Settings → Units)', NEW.unit USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_product_unit_check ON public.product;
CREATE TRIGGER trg_product_unit_check BEFORE INSERT OR UPDATE OF unit ON public.product
  FOR EACH ROW EXECUTE FUNCTION public.stab14_product_unit_check();

-- ─── 2. Import records ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.data_import (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES public.tenant(id),
  kind         TEXT NOT NULL,
  file_name    TEXT NOT NULL,
  file_path    TEXT,
  counts       JSONB NOT NULL DEFAULT '{}'::jsonb,
  status       TEXT NOT NULL DEFAULT 'done' CHECK (status IN ('done', 'undone', 'partly_undone')),
  created_by   UUID NOT NULL REFERENCES public.user_profile(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  undone_at    TIMESTAMPTZ,
  undone_by    UUID REFERENCES public.user_profile(id),
  undo_report  JSONB
);
CREATE INDEX IF NOT EXISTS data_import_tenant_idx ON public.data_import (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.data_import_row (
  id               BIGSERIAL PRIMARY KEY,
  import_id        UUID NOT NULL REFERENCES public.data_import(id) ON DELETE CASCADE,
  tenant_id        UUID NOT NULL,
  seq              INT NOT NULL,
  row_no           INT,
  entity_type      TEXT NOT NULL,
  entity_id        UUID NOT NULL,
  action           TEXT NOT NULL CHECK (action IN ('added', 'updated')),
  before           JSONB,
  after            JSONB,
  after_updated_at TIMESTAMPTZ,
  undone           BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS data_import_row_import_idx ON public.data_import_row (import_id, seq);
CREATE INDEX IF NOT EXISTS data_import_row_entity_idx ON public.data_import_row (entity_id);

ALTER TABLE public.data_import ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.data_import_row ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS data_import_read ON public.data_import;
CREATE POLICY data_import_read ON public.data_import FOR SELECT
  USING (tenant_id = current_tenant_id() AND current_profile_role() IN ('admin', 'manager'));
DROP POLICY IF EXISTS data_import_row_read ON public.data_import_row;
CREATE POLICY data_import_row_read ON public.data_import_row FOR SELECT
  USING (tenant_id = current_tenant_id());
REVOKE ALL ON public.data_import, public.data_import_row FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.data_import, public.data_import_row FROM authenticated;
GRANT SELECT ON public.data_import, public.data_import_row TO authenticated;
SELECT stab_dealer_lockout('data_import');
SELECT stab_dealer_lockout('data_import_row');

-- ─── 3. Apply an import in one transaction ─────────────────────────
-- p_import: {"kind","file_name","file_path","counts"}
-- p_ops: [{"ref":"r5","row":5,"table":"firm","op":"insert"|"update",
--          "id":uuid (update) | "match":{col:val} (update),
--          "values":{col:val | {"$ref":"r3"}}, "expect":{col:old}, "record":true|false}]
CREATE OR REPLACE FUNCTION public.stab14_apply(p_actor UUID, p_import JSONB, p_ops JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  actor user_profile;
  v_import UUID;
  allowed CONSTANT JSONB := '{
    "firm": ["name","type","city","state","gstin","phone","email","website","notes","default_payment_term_id"],
    "contact": ["firm_id","full_name","role_title","phone","email","city","notes"],
    "product": ["sku_code","name","category","unit","base_price","mrp","description","is_active","default_tax_rate_id"],
    "vendor": ["code","name","vendor_type","gstin","gst_state_code","pan","msme_status","msme_udyam_no","contact_name","phone","email","address","payment_terms_days","is_active","notes"],
    "price_list_entry": ["price_list_id","product_id","unit_price","min_qty","valid_from","valid_to","notes"],
    "lead": ["title","segment","source_id","current_stage_id","buyer_firm_id","primary_contact_id","contact_name_raw","contact_phone_raw","contact_email_raw","city","state","estimated_value","expected_close_at","owner_id","notes"],
    "lead_stage_history": ["lead_id","from_stage_id","to_stage_id","remark"],
    "stock_movement": ["warehouse_id","product_id","movement_type","quantity","reason_code","remark"],
    "stock": ["min_level","max_level"],
    "invoice": ["buyer_firm_id","external_invoice_number","invoice_date","due_date","payment_terms_days","subtotal","gst_pct","gst_amount","total","retention_pct","retention_amount","billed_amount","status","notes","source","source_metadata"],
    "collection": ["invoice_id","current_stage_id"],
    "receipt": ["invoice_id","amount","payment_mode","payment_reference","received_at","notes"]
  }'::jsonb;
  op JSONB; tbl TEXT; vals JSONB; k TEXT; v JSONB; cols TEXT; new_id UUID; refs JSONB := '{}'::jsonb;
  before_row JSONB; after_row JSONB; changed_before JSONB; seq INT := 0; target UUID; where_sql TEXT;
  has_col BOOLEAN; added INT := 0; updated INT := 0;
BEGIN
  SELECT * INTO actor FROM user_profile WHERE id = p_actor;
  IF actor.id IS NULL OR NOT actor.is_active OR actor.role NOT IN ('admin', 'manager') THEN
    RAISE EXCEPTION 'Only owners and managers can import' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_ops) <> 'array' OR jsonb_array_length(p_ops) = 0 THEN
    RAISE EXCEPTION 'Nothing to import' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_ops) > 20000 THEN
    RAISE EXCEPTION 'Too many changes in one import' USING ERRCODE = '22023';
  END IF;
  -- One import per company and list at a time; the second waits, then re-checks (stale values refuse).
  PERFORM pg_advisory_xact_lock(hashtext('stab14:' || actor.tenant_id::text || ':' || coalesce(p_import->>'kind', '')));

  INSERT INTO data_import (tenant_id, kind, file_name, file_path, counts, created_by)
  VALUES (actor.tenant_id, p_import->>'kind', coalesce(nullif(p_import->>'file_name', ''), 'import'),
          p_import->>'file_path', coalesce(p_import->'counts', '{}'::jsonb), p_actor)
  RETURNING id INTO v_import;

  FOR op IN SELECT value FROM jsonb_array_elements(p_ops) LOOP
    seq := seq + 1;
    tbl := op->>'table';
    IF NOT allowed ? tbl THEN RAISE EXCEPTION 'Row %: can''t import into %', op->>'row', tbl USING ERRCODE = '42501'; END IF;

    -- Allowed columns only; resolve references to rows added earlier in this import.
    vals := '{}'::jsonb;
    FOR k, v IN SELECT key, value FROM jsonb_each(coalesce(op->'values', '{}'::jsonb)) LOOP
      IF NOT (allowed->tbl) ? k THEN
        RAISE EXCEPTION 'Row %: column % can''t be imported', op->>'row', k USING ERRCODE = '42501';
      END IF;
      IF jsonb_typeof(v) = 'object' AND v ? '$ref' THEN
        IF NOT refs ? (v->>'$ref') THEN RAISE EXCEPTION 'Row %: refers to a row that wasn''t added', op->>'row'; END IF;
        v := refs->(v->>'$ref');
      END IF;
      vals := vals || jsonb_build_object(k, v);
    END LOOP;

    IF op->>'op' = 'insert' THEN
      IF tbl = 'stock' THEN RAISE EXCEPTION 'Row %: stock levels are updated, not added', op->>'row'; END IF;
      vals := vals || jsonb_build_object('tenant_id', actor.tenant_id);
      FOR k IN SELECT unnest(ARRAY['created_by', 'updated_by', 'actor_id']) LOOP
        SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = tbl AND column_name = k) INTO has_col;
        IF has_col THEN vals := vals || jsonb_build_object(k, p_actor); END IF;
      END LOOP;
      IF tbl = 'stock_movement' THEN
        vals := vals || jsonb_build_object('related_entity_type', 'data_import', 'related_entity_id', v_import);
      END IF;
      IF tbl = 'receipt' THEN vals := vals || jsonb_build_object('source', 'manual'); END IF;
      SELECT string_agg(quote_ident(key), ', ') INTO cols FROM jsonb_object_keys(vals) key;
      EXECUTE format('INSERT INTO public.%I (%s) SELECT %s FROM jsonb_populate_record(NULL::public.%I, $1) RETURNING id', tbl, cols, cols, tbl)
        USING vals INTO new_id;
      IF op ? 'ref' THEN refs := refs || jsonb_build_object(op->>'ref', new_id); END IF;
      IF coalesce((op->>'record')::boolean, true) THEN
        EXECUTE format('SELECT to_jsonb(t) FROM public.%I t WHERE id = $1', tbl) USING new_id INTO after_row;
        INSERT INTO data_import_row (import_id, tenant_id, seq, row_no, entity_type, entity_id, action, after, after_updated_at)
        VALUES (v_import, actor.tenant_id, seq, (op->>'row')::int, tbl, new_id, 'added', after_row,
                (after_row->>'updated_at')::timestamptz);
        IF tbl IN ('firm','contact','product','vendor','price_list_entry','lead','invoice','stock_movement') THEN added := added + 1; END IF;
      END IF;

    ELSIF op->>'op' = 'update' THEN
      IF jsonb_typeof(op->'values') IS DISTINCT FROM 'object' OR op->'values' = '{}'::jsonb THEN CONTINUE; END IF;
      IF op ? 'id' THEN
        target := (op->>'id')::uuid;
      ELSIF op ? 'match' THEN
        where_sql := (SELECT string_agg(format('%I = %L', key, value #>> '{}'), ' AND ') FROM jsonb_each(op->'match'));
        IF (SELECT bool_or(NOT (key IN ('warehouse_id', 'product_id'))) FROM jsonb_object_keys(op->'match') key) THEN
          RAISE EXCEPTION 'Row %: bad match', op->>'row';
        END IF;
        EXECUTE format('SELECT id FROM public.%I WHERE tenant_id = $1 AND %s', tbl, where_sql) USING actor.tenant_id INTO target;
      END IF;
      IF target IS NULL THEN RAISE EXCEPTION 'Row %: the record to update wasn''t found', op->>'row'; END IF;
      EXECUTE format('SELECT to_jsonb(t) FROM public.%I t WHERE id = $1 AND tenant_id = $2 FOR UPDATE', tbl)
        USING target, actor.tenant_id INTO before_row;
      IF before_row IS NULL THEN RAISE EXCEPTION 'Row %: the record to update wasn''t found', op->>'row'; END IF;
      -- Changed since the preview? Refuse the whole import; the app shows a fresh preview.
      FOR k, v IN SELECT key, value FROM jsonb_each(coalesce(op->'expect', '{}'::jsonb)) LOOP
        -- Same value, or the same once read as text (dates, '10' vs 10.00 are compared as text/numbers).
        IF (before_row->k) IS DISTINCT FROM v
           AND (before_row->>k) IS DISTINCT FROM (v #>> '{}')
           AND NOT (jsonb_typeof(before_row->k) = 'number' AND jsonb_typeof(v) IN ('number', 'string')
                    AND (v #>> '{}') ~ '^-?[0-9]+(\.[0-9]+)?$' AND (before_row->>k)::numeric = (v #>> '{}')::numeric) THEN
          RAISE EXCEPTION 'STALE: row % changed since the preview', op->>'row' USING ERRCODE = 'P0001';
        END IF;
      END LOOP;
      SELECT string_agg(quote_ident(key), ', ') INTO cols FROM jsonb_object_keys(vals) key;
      SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'updated_by') INTO has_col;
      EXECUTE format('UPDATE public.%I t SET (%s) = (SELECT %s FROM jsonb_populate_record(NULL::public.%I, $1))%s WHERE t.id = $2 AND t.tenant_id = $3',
                     tbl, cols, cols, tbl, CASE WHEN has_col THEN format(', updated_by = %L', p_actor) ELSE '' END)
        USING vals, target, actor.tenant_id;
      IF coalesce((op->>'record')::boolean, true) THEN
        EXECUTE format('SELECT to_jsonb(t) FROM public.%I t WHERE id = $1', tbl) USING target INTO after_row;
        SELECT jsonb_object_agg(key, before_row->key) INTO changed_before FROM jsonb_object_keys(vals) key;
        INSERT INTO data_import_row (import_id, tenant_id, seq, row_no, entity_type, entity_id, action, before, after, after_updated_at)
        VALUES (v_import, actor.tenant_id, seq, (op->>'row')::int, tbl, target, 'updated', changed_before,
                (SELECT jsonb_object_agg(key, after_row->key) FROM jsonb_object_keys(vals) key),
                (after_row->>'updated_at')::timestamptz);
        updated := updated + 1;
      END IF;
    ELSE
      RAISE EXCEPTION 'Row %: unknown change', op->>'row';
    END IF;
  END LOOP;

  INSERT INTO audit_log (tenant_id, entity_type, entity_id, action, actor_id, actor_role, new_value)
  VALUES (actor.tenant_id, 'data_import', v_import, 'data_imported', p_actor, actor.role,
          jsonb_build_object('kind', p_import->>'kind', 'file', p_import->>'file_name', 'added', added, 'updated', updated));
  RETURN jsonb_build_object('import_id', v_import, 'added', added, 'updated', updated);
END $$;

-- Is a record used anywhere? Every foreign key pointing at its table is checked,
-- except logs and history, which never stop an undo.
CREATE OR REPLACE FUNCTION public.stab14_in_use(p_table TEXT, p_id UUID)
RETURNS TEXT LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r RECORD; found BOOLEAN; soft BOOLEAN;
BEGIN
  FOR r IN
    SELECT c.conrelid::regclass AS ref_table, a.attname AS ref_col, cl.relname
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      JOIN pg_class cl ON cl.oid = c.conrelid
     WHERE c.contype = 'f' AND c.confrelid = format('public.%I', p_table)::regclass AND array_length(c.conkey, 1) = 1
       AND cl.relname NOT IN ('activity', 'audit_log', 'notification', 'data_import_row', 'lead_stage_history',
                              'project_stage_history', 'order_stage_history', 'complaint_stage_history',
                              'project_stage_event', 'ai_extraction', 'collection_activity')
  LOOP
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = r.relname AND column_name = 'deleted_at') INTO soft;
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s WHERE %I = $1%s)', r.ref_table, r.ref_col, CASE WHEN soft THEN ' AND deleted_at IS NULL' ELSE '' END)
      USING p_id INTO found;
    IF found THEN RETURN r.relname; END IF;
  END LOOP;
  RETURN NULL;
END $$;

-- ─── 4. Undo ───────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.stab14_undo(p_actor UUID, p_import UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  actor user_profile; imp data_import; r data_import_row; cur JSONB; used TEXT; k TEXT;
  n_undone INT := 0; kept JSONB := '[]'::jsonb; cols TEXT; same BOOLEAN; avail NUMERIC; has_soft BOOLEAN;
BEGIN
  SELECT * INTO actor FROM user_profile WHERE id = p_actor;
  IF actor.id IS NULL OR NOT actor.is_active OR actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Only an owner can undo an import' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO imp FROM data_import WHERE id = p_import AND tenant_id = actor.tenant_id FOR UPDATE;
  IF imp.id IS NULL THEN RAISE EXCEPTION 'Import not found' USING ERRCODE = 'P0002'; END IF;
  IF imp.status <> 'done' THEN RAISE EXCEPTION 'This import has already been undone' USING ERRCODE = '22023'; END IF;
  IF imp.created_at < now() - interval '7 days' THEN
    RAISE EXCEPTION 'Imports can be undone for 7 days; this one is older' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('stab14:' || imp.tenant_id::text || ':' || imp.kind));

  FOR r IN SELECT * FROM data_import_row WHERE import_id = p_import AND NOT undone ORDER BY seq DESC LOOP
    EXECUTE format('SELECT to_jsonb(t) FROM public.%I t WHERE id = $1', r.entity_type) USING r.entity_id INTO cur;
    IF cur IS NULL THEN CONTINUE; END IF;

    IF r.action = 'updated' THEN
      same := NOT EXISTS (SELECT 1 FROM jsonb_each(r.after) e WHERE (cur->e.key) IS DISTINCT FROM e.value);
      IF NOT same THEN
        kept := kept || jsonb_build_object('row', r.row_no, 'table', r.entity_type, 'id', r.entity_id, 'why', 'changed since the import');
        CONTINUE;
      END IF;
      SELECT string_agg(quote_ident(key), ', ') INTO cols FROM jsonb_object_keys(r.before) key;
      EXECUTE format('UPDATE public.%I t SET (%s) = (SELECT %s FROM jsonb_populate_record(NULL::public.%I, $1)) WHERE t.id = $2',
                     r.entity_type, cols, cols, r.entity_type) USING r.before, r.entity_id;

    ELSIF r.entity_type = 'stock_movement' THEN
      SELECT available_qty INTO avail FROM stock WHERE warehouse_id = (cur->>'warehouse_id')::uuid AND product_id = (cur->>'product_id')::uuid;
      IF coalesce(avail, 0) < (cur->>'quantity')::numeric THEN
        kept := kept || jsonb_build_object('row', r.row_no, 'table', r.entity_type, 'id', r.entity_id, 'why', 'some of this stock has been used or moved');
        CONTINUE;
      END IF;
      INSERT INTO stock_movement (tenant_id, warehouse_id, product_id, movement_type, quantity, reason_code, related_entity_type, related_entity_id, actor_id, remark)
      VALUES (imp.tenant_id, (cur->>'warehouse_id')::uuid, (cur->>'product_id')::uuid, 'adjustment_minus', (cur->>'quantity')::numeric,
              'import_undo', 'data_import', imp.id, p_actor, 'Opening stock import undone');

    ELSIF r.entity_type IN ('receipt', 'collection', 'lead_stage_history') THEN
      -- Removed with their invoice / lead below (rows come back in reverse order: children first).
      NULL;

    ELSE
      -- Added: only if untouched since and nothing uses it.
      IF (cur ? 'deleted_at') AND cur->>'deleted_at' IS NOT NULL THEN CONTINUE; END IF;
      -- Untouched: every column still as the import left it (invoices are checked below instead).
      IF r.entity_type <> 'invoice' AND EXISTS (
           SELECT 1 FROM jsonb_each(r.after) e
            WHERE e.key NOT IN ('updated_at', 'last_activity_at') AND (cur->e.key) IS DISTINCT FROM e.value) THEN
        kept := kept || jsonb_build_object('row', r.row_no, 'table', r.entity_type, 'id', r.entity_id, 'why', 'changed since the import');
        CONTINUE;
      END IF;
      IF r.entity_type = 'invoice' THEN
        -- Money customers owed at import time: only while nothing else has happened to it.
        IF EXISTS (SELECT 1 FROM receipt x WHERE x.invoice_id = r.entity_id AND x.deleted_at IS NULL
                     AND NOT EXISTS (SELECT 1 FROM data_import_row d WHERE d.import_id = p_import AND d.entity_id = x.id))
           OR EXISTS (SELECT 1 FROM collection c WHERE c.invoice_id = r.entity_id AND (c.last_dunning_at IS NOT NULL OR c.escalation_level > 0))
           OR EXISTS (SELECT 1 FROM promise_to_pay pp WHERE pp.invoice_id = r.entity_id)
           OR EXISTS (SELECT 1 FROM jsonb_each(r.after) e
                       WHERE e.key NOT IN ('updated_at', 'paid_amount', 'status') AND (cur->e.key) IS DISTINCT FROM e.value) THEN
          kept := kept || jsonb_build_object('row', r.row_no, 'table', r.entity_type, 'id', r.entity_id, 'why', 'payments, reminders or promises recorded since');
          CONTINUE;
        END IF;
        UPDATE receipt SET deleted_at = now() WHERE invoice_id = r.entity_id AND deleted_at IS NULL;
        UPDATE collection SET deleted_at = now(), closed_at = coalesce(closed_at, now()) WHERE invoice_id = r.entity_id AND deleted_at IS NULL;
        UPDATE invoice SET deleted_at = now() WHERE id = r.entity_id;
      ELSE
        IF r.entity_type = 'lead' AND (cur->>'current_stage_id') IS DISTINCT FROM (r.after->>'current_stage_id') THEN
          kept := kept || jsonb_build_object('row', r.row_no, 'table', r.entity_type, 'id', r.entity_id, 'why', 'moved to another stage');
          CONTINUE;
        END IF;
        used := stab14_in_use(r.entity_type, r.entity_id);
        IF used IS NOT NULL THEN
          kept := kept || jsonb_build_object('row', r.row_no, 'table', r.entity_type, 'id', r.entity_id, 'why', 'used in ' || replace(used, '_', ' '));
          CONTINUE;
        END IF;
        has_soft := cur ? 'deleted_at';
        IF has_soft THEN
          EXECUTE format('UPDATE public.%I SET deleted_at = now() WHERE id = $1', r.entity_type) USING r.entity_id;
        ELSE
          EXECUTE format('DELETE FROM public.%I WHERE id = $1', r.entity_type) USING r.entity_id;
        END IF;
      END IF;
    END IF;
    UPDATE data_import_row SET undone = true WHERE id = r.id;
    n_undone := n_undone + 1;
  END LOOP;

  UPDATE data_import SET status = CASE WHEN jsonb_array_length(kept) = 0 THEN 'undone' ELSE 'partly_undone' END,
         undone_at = now(), undone_by = p_actor, undo_report = jsonb_build_object('undone', n_undone, 'kept', kept)
   WHERE id = p_import;
  INSERT INTO audit_log (tenant_id, entity_type, entity_id, action, actor_id, actor_role, new_value)
  VALUES (imp.tenant_id, 'data_import', imp.id, 'data_import_undone', p_actor, 'admin',
          jsonb_build_object('undone', n_undone, 'kept', jsonb_array_length(kept)));
  RETURN jsonb_build_object('undone', n_undone, 'kept', kept);
END $$;

DO $$
DECLARE f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY['stab14_apply(uuid, jsonb, jsonb)', 'stab14_undo(uuid, uuid)', 'stab14_in_use(text, uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;

COMMIT;

NOTIFY pgrst, 'reload schema';
