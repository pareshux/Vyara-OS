-- Capability: Field Operations + Finance (expenses) + Platform (approvals)
-- STAB-04a — money, status and approval changes only through checked server code.
-- Tracks: STAB-04 (review findings FLD-01, FLD-02 / APR-01, FLD-06, APR-02, APR-04)
--
-- Before: the rules on these tables were "anyone in the company may write".
-- With their own login a rep could set their claim to ₹31,500 "approved by"
-- the manager, set their bike's km rate, insert an ₹18,000 "approved" hotel
-- expense, approve any approval request, fake who approved it, and switch
-- approval rules off. Meanwhile a rep could not submit an expense at all
-- (the update rule required the new row to still be a draft).
--
-- After: users can still do their normal edits through their own login, but
-- money, status and approval fields are refused unless the write comes from
-- the app's server code using the service key (auth.uid() IS NULL), which
-- checks role and ownership first. Role checks read user_profile (not the
-- token), via current_profile_role() from 0075.
--
-- Safe to run more than once.

-- ─── helper ────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.is_tenant_manager() RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(public.current_profile_role() IN ('admin', 'manager'), false);
$$;
REVOKE ALL ON FUNCTION public.is_tenant_manager() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_tenant_manager() TO authenticated;


-- ─── 1. field_attendance: claim money + approval fields are server-only ───
CREATE OR REPLACE FUNCTION public.guard_field_attendance_write()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;  -- checked server code

  IF TG_OP = 'INSERT' THEN
    IF NEW.claim_status IS DISTINCT FROM 'draft'
       OR NEW.rate_applied IS NOT NULL
       OR NEW.reimbursement_amount IS NOT NULL
       OR NEW.submitted_at IS NOT NULL OR NEW.approved_at IS NOT NULL
       OR NEW.approved_by IS NOT NULL OR NEW.rejection_reason IS NOT NULL
       OR NEW.check_out_at IS NOT NULL OR NEW.check_out_odometer_km IS NOT NULL THEN
      RAISE EXCEPTION 'Claim amounts and approval can only be set by the app'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE
  IF (NEW.tenant_id, NEW.user_id, NEW.attendance_date)
     IS DISTINCT FROM (OLD.tenant_id, OLD.user_id, OLD.attendance_date) THEN
    RAISE EXCEPTION 'Attendance owner and date cannot be changed' USING ERRCODE = '42501';
  END IF;

  -- (total_km is computed from the two odometer readings, which are covered.)
  IF (NEW.rate_applied, NEW.reimbursement_amount, NEW.approved_at,
      NEW.approved_by, NEW.rejection_reason, NEW.check_out_at, NEW.check_out_odometer_km)
     IS DISTINCT FROM
     (OLD.rate_applied, OLD.reimbursement_amount, OLD.approved_at,
      OLD.approved_by, OLD.rejection_reason, OLD.check_out_at, OLD.check_out_odometer_km) THEN
    RAISE EXCEPTION 'Claim amounts, check-out and approval can only be set by the app'
      USING ERRCODE = '42501';
  END IF;

  -- Check-in is one-time: once recorded, its reading and vehicle are fixed.
  IF OLD.check_in_at IS NOT NULL AND
     (NEW.check_in_at, NEW.check_in_odometer_km, NEW.vehicle_id)
     IS DISTINCT FROM (OLD.check_in_at, OLD.check_in_odometer_km, OLD.vehicle_id) THEN
    RAISE EXCEPTION 'Check-in details cannot be changed after check-in' USING ERRCODE = '42501';
  END IF;

  -- The only status move a user may make: their own checked-out draft → submitted.
  IF NEW.claim_status IS DISTINCT FROM OLD.claim_status
     OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at THEN
    IF NOT (OLD.claim_status = 'draft' AND NEW.claim_status = 'submitted'
            AND OLD.user_id = auth.uid() AND OLD.check_out_at IS NOT NULL) THEN
      RAISE EXCEPTION 'Claim status can only be changed by the app' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_field_attendance_write ON public.field_attendance;
CREATE TRIGGER trg_guard_field_attendance_write
  BEFORE INSERT OR UPDATE ON public.field_attendance
  FOR EACH ROW EXECUTE FUNCTION public.guard_field_attendance_write();


-- ─── 2. vehicle + km rates: admins and managers only ───────────────────────
DROP POLICY IF EXISTS tenant_isolation ON public.vehicle;
DROP POLICY IF EXISTS tenant_read      ON public.vehicle;
DROP POLICY IF EXISTS manager_insert   ON public.vehicle;
DROP POLICY IF EXISTS manager_update   ON public.vehicle;
DROP POLICY IF EXISTS manager_delete   ON public.vehicle;
CREATE POLICY tenant_read ON public.vehicle FOR SELECT
  USING (tenant_id = current_tenant_id() AND deleted_at IS NULL);
CREATE POLICY manager_insert ON public.vehicle FOR INSERT
  WITH CHECK (tenant_id = current_tenant_id() AND public.is_tenant_manager());
CREATE POLICY manager_update ON public.vehicle FOR UPDATE
  USING      (tenant_id = current_tenant_id() AND public.is_tenant_manager())
  WITH CHECK (tenant_id = current_tenant_id() AND public.is_tenant_manager());
CREATE POLICY manager_delete ON public.vehicle FOR DELETE
  USING (tenant_id = current_tenant_id() AND public.is_tenant_manager());

DROP POLICY IF EXISTS tenant_isolation ON public.vehicle_reimbursement_rate;
DROP POLICY IF EXISTS tenant_read      ON public.vehicle_reimbursement_rate;
DROP POLICY IF EXISTS manager_insert   ON public.vehicle_reimbursement_rate;
DROP POLICY IF EXISTS manager_update   ON public.vehicle_reimbursement_rate;
DROP POLICY IF EXISTS manager_delete   ON public.vehicle_reimbursement_rate;
CREATE POLICY tenant_read ON public.vehicle_reimbursement_rate FOR SELECT
  USING (tenant_id = current_tenant_id() AND deleted_at IS NULL);
CREATE POLICY manager_insert ON public.vehicle_reimbursement_rate FOR INSERT
  WITH CHECK (tenant_id = current_tenant_id() AND public.is_tenant_manager());
CREATE POLICY manager_update ON public.vehicle_reimbursement_rate FOR UPDATE
  USING      (tenant_id = current_tenant_id() AND public.is_tenant_manager())
  WITH CHECK (tenant_id = current_tenant_id() AND public.is_tenant_manager());
CREATE POLICY manager_delete ON public.vehicle_reimbursement_rate FOR DELETE
  USING (tenant_id = current_tenant_id() AND public.is_tenant_manager());


-- ─── 3. expense: users edit drafts; submit / approve / reject via the app ──
DROP POLICY IF EXISTS own_or_team_select  ON public.expense;
DROP POLICY IF EXISTS own_or_admin_insert ON public.expense;
DROP POLICY IF EXISTS own_or_admin_update ON public.expense;
CREATE POLICY own_or_team_select ON public.expense FOR SELECT
  USING (tenant_id = current_tenant_id() AND deleted_at IS NULL
         AND (user_id = auth.uid() OR public.is_tenant_manager()));
CREATE POLICY own_or_admin_insert ON public.expense FOR INSERT
  WITH CHECK (tenant_id = current_tenant_id()
              AND (user_id = auth.uid() OR public.is_tenant_manager()));
-- Explicit WITH CHECK (no status / deleted_at condition) so moving a draft
-- to cancelled, or soft-deleting it, is not refused. The trigger below
-- decides which status moves a user may make.
CREATE POLICY own_or_admin_update ON public.expense FOR UPDATE
  USING      (tenant_id = current_tenant_id() AND deleted_at IS NULL
              AND (user_id = auth.uid() OR public.is_tenant_manager()))
  WITH CHECK (tenant_id = current_tenant_id()
              AND (user_id = auth.uid() OR public.is_tenant_manager()));

CREATE OR REPLACE FUNCTION public.guard_expense_write()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;  -- checked server code

  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS DISTINCT FROM 'draft'
       OR NEW.submitted_at IS NOT NULL OR NEW.approved_at IS NOT NULL
       OR NEW.rejected_at IS NOT NULL OR NEW.rejection_reason IS NOT NULL
       OR NEW.approval_request_id IS NOT NULL
       OR NEW.exported_at IS NOT NULL OR NEW.exported_batch_ref IS NOT NULL THEN
      RAISE EXCEPTION 'A new expense must start as a draft' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE
  IF (NEW.tenant_id, NEW.user_id) IS DISTINCT FROM (OLD.tenant_id, OLD.user_id) THEN
    RAISE EXCEPTION 'Expense owner cannot be changed' USING ERRCODE = '42501';
  END IF;
  IF OLD.status <> 'draft' THEN
    RAISE EXCEPTION 'Only draft expenses can be edited' USING ERRCODE = '42501';
  END IF;
  IF NEW.status NOT IN ('draft', 'cancelled')
     OR (NEW.submitted_at, NEW.approved_at, NEW.rejected_at, NEW.rejection_reason,
         NEW.approval_request_id, NEW.exported_at, NEW.exported_batch_ref)
        IS DISTINCT FROM
        (OLD.submitted_at, OLD.approved_at, OLD.rejected_at, OLD.rejection_reason,
         OLD.approval_request_id, OLD.exported_at, OLD.exported_batch_ref) THEN
    RAISE EXCEPTION 'Submit, approve and reject go through the app' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_expense_write ON public.expense;
CREATE TRIGGER trg_guard_expense_write
  BEFORE INSERT OR UPDATE ON public.expense
  FOR EACH ROW EXECUTE FUNCTION public.guard_expense_write();


-- ─── 4. approval rules: everyone reads, only admins change ─────────────────
DROP POLICY IF EXISTS tenant_isolation ON public.approval_policy;
DROP POLICY IF EXISTS tenant_read      ON public.approval_policy;
DROP POLICY IF EXISTS admin_insert     ON public.approval_policy;
DROP POLICY IF EXISTS admin_update     ON public.approval_policy;
DROP POLICY IF EXISTS admin_delete     ON public.approval_policy;
CREATE POLICY tenant_read ON public.approval_policy FOR SELECT
  USING (tenant_id = current_tenant_id() AND deleted_at IS NULL);
CREATE POLICY admin_insert ON public.approval_policy FOR INSERT
  WITH CHECK (tenant_id = current_tenant_id() AND public.is_tenant_admin());
CREATE POLICY admin_update ON public.approval_policy FOR UPDATE
  USING      (tenant_id = current_tenant_id() AND public.is_tenant_admin())
  WITH CHECK (tenant_id = current_tenant_id() AND public.is_tenant_admin());
CREATE POLICY admin_delete ON public.approval_policy FOR DELETE
  USING (tenant_id = current_tenant_id() AND public.is_tenant_admin());

DROP POLICY IF EXISTS tenant_isolation ON public.approval_policy_step;
DROP POLICY IF EXISTS tenant_read      ON public.approval_policy_step;
DROP POLICY IF EXISTS admin_insert     ON public.approval_policy_step;
DROP POLICY IF EXISTS admin_update     ON public.approval_policy_step;
DROP POLICY IF EXISTS admin_delete     ON public.approval_policy_step;
CREATE POLICY tenant_read ON public.approval_policy_step FOR SELECT
  USING (tenant_id = current_tenant_id());
CREATE POLICY admin_insert ON public.approval_policy_step FOR INSERT
  WITH CHECK (tenant_id = current_tenant_id() AND public.is_tenant_admin());
CREATE POLICY admin_update ON public.approval_policy_step FOR UPDATE
  USING      (tenant_id = current_tenant_id() AND public.is_tenant_admin())
  WITH CHECK (tenant_id = current_tenant_id() AND public.is_tenant_admin());
CREATE POLICY admin_delete ON public.approval_policy_step FOR DELETE
  USING (tenant_id = current_tenant_id() AND public.is_tenant_admin());


-- ─── 5. approval requests + decisions: users only open a pending request ───
-- Deciding, advancing, closing and cancelling are done by server code after
-- it checks the user is an eligible approver (decideApproval) or the
-- requester (cancelApprovalRequest).
DROP POLICY IF EXISTS tenant_isolation ON public.approval_request;
DROP POLICY IF EXISTS tenant_read      ON public.approval_request;
DROP POLICY IF EXISTS open_pending     ON public.approval_request;
CREATE POLICY tenant_read ON public.approval_request FOR SELECT
  USING (tenant_id = current_tenant_id() AND deleted_at IS NULL);
CREATE POLICY open_pending ON public.approval_request FOR INSERT
  WITH CHECK (tenant_id = current_tenant_id() AND status = 'pending'
              AND decided_at IS NULL AND decided_by_summary IS NULL);

DROP POLICY IF EXISTS tenant_isolation ON public.approval_step_action;
DROP POLICY IF EXISTS tenant_read      ON public.approval_step_action;
CREATE POLICY tenant_read ON public.approval_step_action FOR SELECT
  USING (tenant_id = current_tenant_id());
