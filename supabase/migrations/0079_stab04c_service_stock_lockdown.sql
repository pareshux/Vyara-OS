-- Capability: Delivery (inventory) + Customer Success (complaints, AMC)
-- STAB-04c — stock and service records change only by the rules.
-- Tracks: STAB-04 (review findings STK-12, STK-13, STK-15, SRV-18)
--
-- Before: every stock and service table had one "anyone in the company may do
-- anything" rule. Through the API a site supervisor could set a stock quantity
-- to 999 directly (so the ledger no longer matched), book a "purchase" receipt
-- with no GRN, write stock off with no approval, deactivate a warehouse that
-- still held stock, set a ₹4.5 L service contract to ₹1, close a complaint with
-- no resolution, and hard-DELETE complaints and completed service visits.
--
-- After:
--   * stock: quantities change only through the stock ledger (stock_movement
--     and its trigger). From a login, admins/managers may only set min/max
--     levels; nobody may edit or delete quantities.
--   * stock_movement: append-only. From a login: reservation and sample moves
--     only when they match a real reservation or sample request; receipts,
--     transfers and returns to vendor for admins/managers; adjustments, dispatch
--     and direct issues only from server code (after approval checks).
--   * stock_adjustment: anyone may request (as pending); approving, rejecting
--     and applying are server-only.
--   * warehouse + stock transfers: admins/managers write; a warehouse that
--     still holds stock cannot be deactivated or deleted.
--   * complaints: no hard delete; stages move in order; closing and rejecting
--     need a manager; closing needs a resolution; closed/rejected are final.
--     Stage history is append-only.
--   * service contracts (amc_contract): admins/managers write, no hard delete.
--     Visits: no hard delete; anyone may mark a scheduled visit done (as
--     themselves); a done visit is final; plan changes need a manager.
--
-- Server code (service key, auth.uid() IS NULL) and the stock ledger trigger
-- itself are not limited by the guard triggers.
--
-- Safe to run more than once.


-- ─── 0. helper: (re)create the standard policy set on a table ─────────────
-- read: whole company (hiding soft-deleted rows where the table has them)
-- insert/update: whole company or managers only; delete: managers or nobody
CREATE OR REPLACE FUNCTION pg_temp.stab_policies(
  t TEXT, insert_who TEXT, update_who TEXT, delete_who TEXT
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  has_deleted BOOLEAN;
  pol TEXT;
BEGIN
  IF to_regclass('public.' || t) IS NULL THEN
    RAISE NOTICE 'STAB-04c: table % not found, skipped', t;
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

-- table,                    insert,    update,    delete
SELECT pg_temp.stab_policies('stock',                   'manager', 'manager', 'none');
SELECT pg_temp.stab_policies('stock_movement',          'none',    'none',    'none');  -- insert rule below
SELECT pg_temp.stab_policies('stock_adjustment',        'member',  'none',    'none');
SELECT pg_temp.stab_policies('stock_transfer',          'manager', 'manager', 'none');
SELECT pg_temp.stab_policies('stock_transfer_line',     'manager', 'manager', 'manager');
SELECT pg_temp.stab_policies('warehouse',               'manager', 'manager', 'none');
SELECT pg_temp.stab_policies('complaint',               'member',  'member',  'none');
SELECT pg_temp.stab_policies('complaint_stage_history', 'member',  'none',    'none');
SELECT pg_temp.stab_policies('amc_contract',            'manager', 'manager', 'none');
SELECT pg_temp.stab_policies('amc_visit_schedule',      'manager', 'member',  'none');


-- ─── 1. stock_movement: what a login may add to the ledger ────────────────
DROP POLICY IF EXISTS ledger_insert ON public.stock_movement;
CREATE POLICY ledger_insert ON public.stock_movement FOR INSERT WITH CHECK (
  tenant_id = current_tenant_id()
  AND (
    -- receipts (manual + GRN), transfers, returns to vendor: managers
    (movement_type IN ('receipt', 'transfer_in', 'transfer_out', 'return_to_vendor')
       AND public.is_tenant_manager())
    -- reserving stock for an order line: must match an active reservation
    OR (movement_type = 'reservation_in'
        AND related_entity_type = 'stock_reservation'
        AND EXISTS (SELECT 1 FROM public.stock_reservation r
                    WHERE r.id = related_entity_id AND r.tenant_id = stock_movement.tenant_id
                      AND r.warehouse_id = stock_movement.warehouse_id
                      AND r.product_id = stock_movement.product_id
                      AND r.quantity = stock_movement.quantity AND r.status = 'active')
        AND NOT EXISTS (SELECT 1 FROM public.stock_movement m
                        WHERE m.movement_type = 'reservation_in'
                          AND m.related_entity_id = stock_movement.related_entity_id))
    -- releasing a reservation: must match a reservation just marked released
    OR (movement_type = 'reservation_out'
        AND related_entity_type = 'stock_reservation'
        AND EXISTS (SELECT 1 FROM public.stock_reservation r
                    WHERE r.id = related_entity_id AND r.tenant_id = stock_movement.tenant_id
                      AND r.warehouse_id = stock_movement.warehouse_id
                      AND r.product_id = stock_movement.product_id
                      AND r.quantity = stock_movement.quantity AND r.status = 'released')
        AND NOT EXISTS (SELECT 1 FROM public.stock_movement m
                        WHERE m.movement_type = 'reservation_out'
                          AND m.related_entity_id = stock_movement.related_entity_id))
    -- issuing a sample: must match a sample request, once
    OR (movement_type = 'sample_issue'
        AND related_entity_type = 'sample_request'
        AND EXISTS (SELECT 1 FROM public.sample_request s
                    WHERE s.id = related_entity_id AND s.tenant_id = stock_movement.tenant_id
                      AND s.product_id = stock_movement.product_id
                      AND s.quantity = stock_movement.quantity)
        AND NOT EXISTS (SELECT 1 FROM public.stock_movement m
                        WHERE m.movement_type = 'sample_issue'
                          AND m.related_entity_id = stock_movement.related_entity_id))
    -- adjustment_plus/minus, dispatch_issue, direct_issue: server code only
  )
);


-- ─── 2. stock: only the ledger changes quantities ─────────────────────────
-- The ledger trigger (trg_fn_stock_movement_apply) updates stock from inside
-- another trigger, so pg_trigger_depth() > 1 there; a direct write from a
-- login runs at depth 1. (Don't key this on current_user: real logins run as
-- the profile role — admin, manager, sales_engineer — not 'authenticated'.)
CREATE OR REPLACE FUNCTION public.guard_stock_direct_write()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR pg_trigger_depth() > 1 THEN RETURN NEW; END IF;

  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.available_qty, 0) <> 0 OR COALESCE(NEW.reserved_qty, 0) <> 0 THEN
      RAISE EXCEPTION 'Stock quantities change only through stock movements (receipt, adjustment, transfer)'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.available_qty    IS DISTINCT FROM OLD.available_qty
     OR NEW.reserved_qty  IS DISTINCT FROM OLD.reserved_qty
     OR NEW.last_movement_at IS DISTINCT FROM OLD.last_movement_at
     OR NEW.warehouse_id  IS DISTINCT FROM OLD.warehouse_id
     OR NEW.product_id    IS DISTINCT FROM OLD.product_id
     OR NEW.tenant_id     IS DISTINCT FROM OLD.tenant_id THEN
    RAISE EXCEPTION 'Stock quantities change only through stock movements (receipt, adjustment, transfer)'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_guard_stock_direct_write ON public.stock;
CREATE TRIGGER trg_guard_stock_direct_write
  BEFORE INSERT OR UPDATE ON public.stock
  FOR EACH ROW EXECUTE FUNCTION public.guard_stock_direct_write();


-- ─── 3. stock_adjustment: requests only; decisions are server-side ────────
CREATE OR REPLACE FUNCTION public.guard_stock_adjustment_insert()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;  -- checked server code
  IF NEW.status IS DISTINCT FROM 'pending'
     OR NEW.approved_by IS NOT NULL OR NEW.approved_at IS NOT NULL
     OR NEW.movement_id IS NOT NULL OR NEW.rejected_reason IS NOT NULL
     OR NEW.requested_by IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'A stock adjustment request must start as pending, in your own name'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_guard_stock_adjustment_insert ON public.stock_adjustment;
CREATE TRIGGER trg_guard_stock_adjustment_insert
  BEFORE INSERT ON public.stock_adjustment
  FOR EACH ROW EXECUTE FUNCTION public.guard_stock_adjustment_insert();


-- ─── 4. warehouse: can't be switched off while it holds stock ─────────────
-- Applies to everyone, server code included: stock in an inactive warehouse
-- can't be moved out or reserved, so it would be stranded.
CREATE OR REPLACE FUNCTION public.guard_warehouse_deactivate()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  on_hand NUMERIC;
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id AND auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'A warehouse cannot move to another company' USING ERRCODE = '42501';
  END IF;

  IF (OLD.is_active AND NOT COALESCE(NEW.is_active, false))
     OR (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL) THEN
    SELECT COALESCE(SUM(available_qty + reserved_qty), 0) INTO on_hand
      FROM public.stock WHERE warehouse_id = OLD.id;
    IF on_hand > 0 THEN
      RAISE EXCEPTION 'This warehouse still holds stock. Move or adjust it to zero before deactivating.'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_guard_warehouse_deactivate ON public.warehouse;
CREATE TRIGGER trg_guard_warehouse_deactivate
  BEFORE UPDATE ON public.warehouse
  FOR EACH ROW EXECUTE FUNCTION public.guard_warehouse_deactivate();


-- ─── 5. complaint: stages in order; close/reject by a manager; final ──────
CREATE OR REPLACE FUNCTION public.guard_complaint_write()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  old_key TEXT;
  new_key TEXT;
  is_mgr  BOOLEAN;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;  -- checked server code

  SELECT stage_key INTO new_key FROM public.complaint_stage WHERE id = NEW.current_stage_id;

  IF TG_OP = 'INSERT' THEN
    IF new_key IS DISTINCT FROM 'logged'
       OR NEW.resolved_at IS NOT NULL OR NEW.resolved_by IS NOT NULL
       OR NEW.closed_at IS NOT NULL OR NEW.closed_by IS NOT NULL THEN
      RAISE EXCEPTION 'A new complaint must start as logged' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  SELECT stage_key INTO old_key FROM public.complaint_stage WHERE id = OLD.current_stage_id;
  is_mgr := public.is_tenant_manager();

  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    RAISE EXCEPTION 'A complaint cannot move to another company' USING ERRCODE = '42501';
  END IF;

  IF old_key IN ('closed', 'rejected') THEN
    RAISE EXCEPTION 'A % complaint cannot be changed', old_key USING ERRCODE = '42501';
  END IF;

  IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at AND NOT is_mgr THEN
    RAISE EXCEPTION 'Only a manager can delete a complaint' USING ERRCODE = '42501';
  END IF;

  IF new_key IS DISTINCT FROM old_key THEN
    IF NOT (
         (old_key = 'logged'      AND new_key IN ('triaged', 'assigned', 'rejected'))
      OR (old_key = 'triaged'     AND new_key IN ('assigned', 'rejected'))
      OR (old_key = 'assigned'    AND new_key IN ('in_progress', 'resolved', 'rejected'))
      OR (old_key = 'in_progress' AND new_key IN ('resolved', 'rejected'))
      OR (old_key = 'resolved'    AND new_key IN ('closed', 'in_progress'))) THEN
      RAISE EXCEPTION 'A complaint cannot move from % to %', old_key, new_key USING ERRCODE = '42501';
    END IF;
    IF new_key IN ('closed', 'rejected') AND NOT is_mgr THEN
      RAISE EXCEPTION 'Only a manager can % a complaint',
        CASE new_key WHEN 'closed' THEN 'close' ELSE 'reject' END USING ERRCODE = '42501';
    END IF;
    IF new_key = 'closed' AND COALESCE(btrim(NEW.resolution_notes), '') = '' THEN
      RAISE EXCEPTION 'A complaint cannot be closed without resolution notes' USING ERRCODE = '42501';
    END IF;
  END IF;

  -- who resolved / closed it is recorded only on that step, as the person doing it
  IF (NEW.resolved_at IS DISTINCT FROM OLD.resolved_at OR NEW.resolved_by IS DISTINCT FROM OLD.resolved_by)
     AND NOT (new_key = 'resolved' AND old_key IS DISTINCT FROM 'resolved'
              AND NEW.resolved_by = auth.uid()) THEN
    RAISE EXCEPTION 'Resolved-by is set only when the complaint is marked resolved' USING ERRCODE = '42501';
  END IF;
  IF (NEW.closed_at IS DISTINCT FROM OLD.closed_at OR NEW.closed_by IS DISTINCT FROM OLD.closed_by)
     AND NOT (new_key = 'closed' AND NEW.closed_by = auth.uid()) THEN
    RAISE EXCEPTION 'Closed-by is set only when the complaint is closed' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_guard_complaint_write ON public.complaint;
CREATE TRIGGER trg_guard_complaint_write
  BEFORE INSERT OR UPDATE ON public.complaint
  FOR EACH ROW EXECUTE FUNCTION public.guard_complaint_write();


-- ─── 6. amc_contract: value + status by managers (RLS); no hard delete ────
-- (RLS above: insert/update managers only, no delete policy.)


-- ─── 7. amc_visit_schedule: mark done as yourself; done is final ──────────
CREATE OR REPLACE FUNCTION public.guard_amc_visit_write()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  is_mgr BOOLEAN;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;  -- checked server code
  is_mgr := public.is_tenant_manager();

  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.amc_contract_id IS DISTINCT FROM OLD.amc_contract_id
     OR NEW.visit_number IS DISTINCT FROM OLD.visit_number THEN
    RAISE EXCEPTION 'A service visit cannot move to another contract' USING ERRCODE = '42501';
  END IF;

  IF OLD.status = 'done' THEN
    RAISE EXCEPTION 'A completed service visit cannot be changed' USING ERRCODE = '42501';
  END IF;

  IF NEW.status = 'done' AND OLD.status <> 'done' THEN
    IF NEW.done_by IS DISTINCT FROM auth.uid() OR NEW.done_at IS NULL
       OR COALESCE(btrim(NEW.notes), '') = '' THEN
      RAISE EXCEPTION 'A visit is marked done by the person who did it, with service notes'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.scheduled_date IS DISTINCT FROM OLD.scheduled_date
       OR NEW.scheduled_window IS DISTINCT FROM OLD.scheduled_window THEN
      RAISE EXCEPTION 'Only a manager can change the visit plan' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- anything else (reschedule, cancel, mark missed, edit plan) is a manager's call
  IF NOT is_mgr THEN
    RAISE EXCEPTION 'Only a manager can change the visit plan' USING ERRCODE = '42501';
  END IF;
  IF NEW.done_by IS DISTINCT FROM OLD.done_by OR NEW.done_at IS DISTINCT FROM OLD.done_at THEN
    RAISE EXCEPTION 'Done-by is set only when a visit is marked done' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_guard_amc_visit_write ON public.amc_visit_schedule;
CREATE TRIGGER trg_guard_amc_visit_write
  BEFORE UPDATE ON public.amc_visit_schedule
  FOR EACH ROW EXECUTE FUNCTION public.guard_amc_visit_write();
