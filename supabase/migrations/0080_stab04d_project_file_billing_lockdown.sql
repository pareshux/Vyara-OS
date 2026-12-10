-- Capability: Revenue (projects) + Platform (attachments, pipeline masters) + Finance (invoices, receipts, collections)
-- STAB-04d — projects, files and billing change only by the rules.
-- Tracks: STAB-04 (review findings PRJ-06, PRJ-11, PRJ-21, FIL-01, FIL-07, FIL-15, BIL-06, BIL-16)
--
-- Before: one "anyone in the company may do anything" rule per table.
-- Through the API any user could move a project to any stage (skipping its
-- gates, even to another company's stage) and change its value or owner; add
-- pipeline stages and gates; rename someone else's drawing and re-point it at
-- another record; create a file record with no file behind it (which then met
-- a document gate); delete a receipt and edit invoice totals while the invoice
-- still said paid. Meanwhile nobody, admins included, could delete a file or
-- archive a project (R2: a read rule hiding deleted rows also blocks the
-- update that sets deleted_at).
--
-- After:
--   * pipeline_stage / pipeline_substage / gate_requirement: owner (admin) only.
--   * project: anyone may create one and record the won quote; the stage is
--     moved by server code only (after the gate check); value, owner, segment
--     and archiving need a manager; a project can never point at another
--     company's stage. Stage history is append-only.
--   * attachment: read by the company; created and deleted by server code only
--     (after it checks the file is really in storage); logins can't change or
--     delete file records at all. Deletes are recorded in audit_log by the app.
--   * invoice / invoice_line: written by admins/managers; paid amount only from
--     receipts; amounts frozen once the invoice leaves draft; paid / cancelled /
--     written off are final. Dealers keep their own read access.
--   * receipt: recorded by admins/managers; can't be edited or deleted.
--   * collection: closing it, or moving it to paid / written off, is for
--     managers and server code (receipts close it automatically).
--     Promise-to-pay, activity and stage history: no deletes.
--
-- Server code (service key, auth.uid() IS NULL) and database triggers running
-- inside another trigger (pg_trigger_depth() > 1, e.g. a receipt updating its
-- invoice) are not limited by the guard triggers. Don't key guards on
-- current_user: real logins run as their profile role (admin, manager, ...).
--
-- Safe to run more than once.

SET client_min_messages = warning;  -- hide the DROP ... IF EXISTS notices


-- ─── helper: (re)create the standard policy set on a table ────────────────
CREATE OR REPLACE FUNCTION pg_temp.stab_policies(
  t TEXT, insert_who TEXT, update_who TEXT, delete_who TEXT
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  has_deleted BOOLEAN;
  pol TEXT;
BEGIN
  IF to_regclass('public.' || t) IS NULL THEN
    RAISE NOTICE 'STAB-04d: table % not found, skipped', t;
    RETURN;
  END IF;
  SELECT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = t AND column_name = 'deleted_at')
    INTO has_deleted;

  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  FOREACH pol IN ARRAY ARRAY['tenant_isolation','tenant_insert','tenant_read','tenant_update',
                             'manager_insert','manager_update','manager_delete','member_insert','member_update'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol, t);
  END LOOP;

  EXECUTE format('CREATE POLICY tenant_read ON public.%I FOR SELECT USING (tenant_id = current_tenant_id()%s)',
                 t, CASE WHEN has_deleted THEN ' AND deleted_at IS NULL' ELSE '' END);

  IF insert_who = 'member' THEN
    EXECUTE format('CREATE POLICY member_insert ON public.%I FOR INSERT WITH CHECK (tenant_id = current_tenant_id())', t);
  ELSIF insert_who = 'manager' THEN
    EXECUTE format('CREATE POLICY manager_insert ON public.%I FOR INSERT WITH CHECK (tenant_id = current_tenant_id() AND public.is_tenant_manager())', t);
  END IF;

  IF update_who = 'member' THEN
    EXECUTE format('CREATE POLICY member_update ON public.%I FOR UPDATE USING (tenant_id = current_tenant_id()) WITH CHECK (tenant_id = current_tenant_id())', t);
  ELSIF update_who = 'manager' THEN
    EXECUTE format('CREATE POLICY manager_update ON public.%I FOR UPDATE USING (tenant_id = current_tenant_id() AND public.is_tenant_manager()) WITH CHECK (tenant_id = current_tenant_id() AND public.is_tenant_manager())', t);
  END IF;

  IF delete_who = 'manager' THEN
    EXECUTE format('CREATE POLICY manager_delete ON public.%I FOR DELETE USING (tenant_id = current_tenant_id() AND public.is_tenant_manager())', t);
  END IF;
END $$;

-- table,                       insert,    update,    delete
SELECT pg_temp.stab_policies('project',                  'member',  'member',  'none');   -- guarded below
SELECT pg_temp.stab_policies('project_stage_history',    'member',  'none',    'none');
SELECT pg_temp.stab_policies('attachment',               'none',    'none',    'none');   -- server code only
SELECT pg_temp.stab_policies('collection',               'member',  'member',  'none');   -- guarded below
SELECT pg_temp.stab_policies('collection_stage_history', 'member',  'none',    'none');
SELECT pg_temp.stab_policies('collection_activity',      'member',  'none',    'none');
SELECT pg_temp.stab_policies('promise_to_pay',           'member',  'member',  'none');


-- ─── 1. pipeline masters: system rows for everyone, own rows by the owner ──
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['pipeline_stage', 'pipeline_substage', 'gate_requirement'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('DROP POLICY IF EXISTS write_own ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS admin_insert ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS admin_update ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS admin_delete ON public.%I', t);
    EXECUTE format('CREATE POLICY admin_insert ON public.%I FOR INSERT
                      WITH CHECK (tenant_id = current_tenant_id() AND public.is_tenant_admin())', t);
    EXECUTE format('CREATE POLICY admin_update ON public.%I FOR UPDATE
                      USING (tenant_id = current_tenant_id() AND public.is_tenant_admin())
                      WITH CHECK (tenant_id = current_tenant_id() AND public.is_tenant_admin())', t);
    EXECUTE format('CREATE POLICY admin_delete ON public.%I FOR DELETE
                      USING (tenant_id = current_tenant_id() AND public.is_tenant_admin())', t);
  END LOOP;
END $$;


-- ─── 2. project ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.guard_project_write()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  stage_tenant UUID;
  stage_found  BOOLEAN;
BEGIN
  -- Always (server code included): the stage must be a system stage or this
  -- project's own company's stage.
  IF TG_OP = 'INSERT' OR NEW.current_stage_id IS DISTINCT FROM OLD.current_stage_id THEN
    SELECT true, tenant_id INTO stage_found, stage_tenant
      FROM public.pipeline_stage WHERE id = NEW.current_stage_id;
    IF NEW.current_stage_id IS NOT NULL
       AND (stage_found IS NULL OR (stage_tenant IS NOT NULL AND stage_tenant <> NEW.tenant_id)) THEN
      RAISE EXCEPTION 'That stage belongs to another company' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF auth.uid() IS NULL OR pg_trigger_depth() > 1 THEN RETURN NEW; END IF;  -- server code / triggers
  IF TG_OP = 'INSERT' THEN RETURN NEW; END IF;

  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    RAISE EXCEPTION 'A project cannot move to another company' USING ERRCODE = '42501';
  END IF;

  IF NEW.current_stage_id IS DISTINCT FROM OLD.current_stage_id THEN
    RAISE EXCEPTION 'Use "Advance stage" to move a project — its gates are checked there'
      USING ERRCODE = '42501';
  END IF;

  IF (NEW.owner_id        IS DISTINCT FROM OLD.owner_id
      OR NEW.order_value     IS DISTINCT FROM OLD.order_value
      OR NEW.estimated_value IS DISTINCT FROM OLD.estimated_value
      OR NEW.segment         IS DISTINCT FROM OLD.segment
      OR NEW.deleted_at      IS DISTINCT FROM OLD.deleted_at)
     AND NOT public.is_tenant_manager() THEN
    RAISE EXCEPTION 'Only a manager can change a project''s value, owner or pipeline, or archive it'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.won_quote_id IS DISTINCT FROM OLD.won_quote_id AND NEW.won_quote_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.quotation q
                     WHERE q.id = NEW.won_quote_id AND q.project_id = NEW.id
                       AND q.tenant_id = NEW.tenant_id AND q.status = 'accepted') THEN
    RAISE EXCEPTION 'The won quote must be an accepted quote of this project' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_guard_project_write ON public.project;
CREATE TRIGGER trg_guard_project_write
  BEFORE INSERT OR UPDATE ON public.project
  FOR EACH ROW EXECUTE FUNCTION public.guard_project_write();


-- ─── 3. invoice / invoice_line / receipt (dealer read rules kept) ─────────
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['invoice', 'invoice_line', 'receipt'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('DROP POLICY IF EXISTS internal_full_access ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS internal_read ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS manager_insert ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS manager_update ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS manager_delete ON public.%I', t);
    EXECUTE format('CREATE POLICY internal_read ON public.%I FOR SELECT USING (
                      tenant_id = current_tenant_id()%s
                      AND COALESCE(current_actor_role(), '''') <> ''dealer'')',
                   t, CASE WHEN t = 'invoice_line' THEN '' ELSE ' AND deleted_at IS NULL' END);
    EXECUTE format('CREATE POLICY manager_insert ON public.%I FOR INSERT WITH CHECK (
                      tenant_id = current_tenant_id() AND public.is_tenant_manager())', t);
  END LOOP;
  -- receipts: no updates or deletes from a login at all (a wrong receipt is
  -- reversed by server code, never edited away)
  EXECUTE 'CREATE POLICY manager_update ON public.invoice FOR UPDATE
             USING (tenant_id = current_tenant_id() AND public.is_tenant_manager())
             WITH CHECK (tenant_id = current_tenant_id() AND public.is_tenant_manager())';
  EXECUTE 'CREATE POLICY manager_update ON public.invoice_line FOR UPDATE
             USING (tenant_id = current_tenant_id() AND public.is_tenant_manager())
             WITH CHECK (tenant_id = current_tenant_id() AND public.is_tenant_manager())';
  EXECUTE 'CREATE POLICY manager_delete ON public.invoice_line FOR DELETE
             USING (tenant_id = current_tenant_id() AND public.is_tenant_manager())';
END $$;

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
  IF OLD.status <> 'draft' AND (
       NEW.subtotal         IS DISTINCT FROM OLD.subtotal
    OR NEW.gst_pct          IS DISTINCT FROM OLD.gst_pct
    OR NEW.gst_amount       IS DISTINCT FROM OLD.gst_amount
    OR NEW.total            IS DISTINCT FROM OLD.total
    OR NEW.billed_amount    IS DISTINCT FROM OLD.billed_amount
    OR NEW.retention_pct    IS DISTINCT FROM OLD.retention_pct
    OR NEW.retention_amount IS DISTINCT FROM OLD.retention_amount
    OR NEW.buyer_firm_id    IS DISTINCT FROM OLD.buyer_firm_id) THEN
    RAISE EXCEPTION 'Amounts and customer on an invoice are fixed once it is issued' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_guard_invoice_write ON public.invoice;
CREATE TRIGGER trg_guard_invoice_write
  BEFORE INSERT OR UPDATE ON public.invoice
  FOR EACH ROW EXECUTE FUNCTION public.guard_invoice_write();


-- ─── 4. collection: closing / paid / written off by managers or triggers ──
CREATE OR REPLACE FUNCTION public.guard_collection_write()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  new_key TEXT;
BEGIN
  IF auth.uid() IS NULL OR pg_trigger_depth() > 1 THEN RETURN NEW; END IF;  -- server code / receipt trigger

  SELECT stage_key INTO new_key FROM public.collection_stage WHERE id = NEW.current_stage_id;

  IF TG_OP = 'INSERT' THEN
    IF NEW.closed_at IS NOT NULL OR new_key IN ('paid', 'written_off') THEN
      RAISE EXCEPTION 'A new collection must be open' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.invoice_id IS DISTINCT FROM OLD.invoice_id THEN
    RAISE EXCEPTION 'A collection cannot move to another invoice or company' USING ERRCODE = '42501';
  END IF;
  IF OLD.closed_at IS NOT NULL AND NOT public.is_tenant_manager() THEN
    RAISE EXCEPTION 'This collection is closed' USING ERRCODE = '42501';
  END IF;
  IF (NEW.closed_at IS DISTINCT FROM OLD.closed_at
      OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
      OR (NEW.current_stage_id IS DISTINCT FROM OLD.current_stage_id AND new_key IN ('paid', 'written_off')))
     AND NOT public.is_tenant_manager() THEN
    RAISE EXCEPTION 'Only a manager can close or write off a collection' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_guard_collection_write ON public.collection;
CREATE TRIGGER trg_guard_collection_write
  BEFORE INSERT OR UPDATE ON public.collection
  FOR EACH ROW EXECUTE FUNCTION public.guard_collection_write();

RESET client_min_messages;
