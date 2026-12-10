-- Capability: Delivery (Inventory)
-- STAB-02 — stock trigger company check + return-to-vendor stock.
-- Tracks: STAB-02 (review findings STK-06, STK-07)
--
-- Before this migration:
--   * trg_fn_stock_movement_apply runs as SECURITY DEFINER and updated the
--     stock row by (warehouse_id, product_id) only. The movement's tenant_id
--     passed RLS, but nothing checked that the warehouse and product belonged
--     to that same company. A user could insert a movement with their own
--     tenant_id and another company's warehouse/product ids and change that
--     company's stock (reproduced: Acme's stock went from 6 to 0).
--   * movement_type 'return_to_vendor' (added in 0059) had no branch in the
--     trigger, so returning goods to a vendor never reduced stock.
--
-- After:
--   * The trigger refuses a movement whose warehouse or product belongs to a
--     different company, and every stock read/write is also scoped by tenant.
--   * 'return_to_vendor' reduces available stock like any other issue.

CREATE OR REPLACE FUNCTION public.trg_fn_stock_movement_apply()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- The warehouse and product must belong to the movement's company.
  IF NOT EXISTS (
    SELECT 1 FROM warehouse w WHERE w.id = NEW.warehouse_id AND w.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'Stock movement refused: warehouse % does not belong to this company', NEW.warehouse_id
      USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM product p WHERE p.id = NEW.product_id AND p.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'Stock movement refused: product % does not belong to this company', NEW.product_id
      USING ERRCODE = '42501';
  END IF;

  -- Ensure a stock row exists for this (warehouse, product).
  INSERT INTO stock (tenant_id, warehouse_id, product_id)
  VALUES (NEW.tenant_id, NEW.warehouse_id, NEW.product_id)
  ON CONFLICT (warehouse_id, product_id) DO NOTHING;

  -- Apply the delta. NUMERIC math; the column CHECKs guard against negative results.
  IF NEW.movement_type IN ('receipt', 'transfer_in', 'adjustment_plus') THEN
    UPDATE stock
    SET available_qty = available_qty + NEW.quantity,
        last_movement_at = NEW.created_at,
        updated_at = now()
    WHERE tenant_id = NEW.tenant_id
      AND warehouse_id = NEW.warehouse_id AND product_id = NEW.product_id;

  ELSIF NEW.movement_type IN ('direct_issue', 'transfer_out', 'adjustment_minus',
                              'sample_issue', 'return_to_vendor') THEN
    UPDATE stock
    SET available_qty = available_qty - NEW.quantity,
        last_movement_at = NEW.created_at,
        updated_at = now()
    WHERE tenant_id = NEW.tenant_id
      AND warehouse_id = NEW.warehouse_id AND product_id = NEW.product_id;

  ELSIF NEW.movement_type = 'reservation_in' THEN
    UPDATE stock
    SET available_qty = available_qty - NEW.quantity,
        reserved_qty  = reserved_qty  + NEW.quantity,
        last_movement_at = NEW.created_at,
        updated_at = now()
    WHERE tenant_id = NEW.tenant_id
      AND warehouse_id = NEW.warehouse_id AND product_id = NEW.product_id;

  ELSIF NEW.movement_type = 'reservation_out' THEN
    UPDATE stock
    SET reserved_qty  = reserved_qty  - NEW.quantity,
        available_qty = available_qty + NEW.quantity,
        last_movement_at = NEW.created_at,
        updated_at = now()
    WHERE tenant_id = NEW.tenant_id
      AND warehouse_id = NEW.warehouse_id AND product_id = NEW.product_id;

  ELSIF NEW.movement_type = 'dispatch_issue' THEN
    UPDATE stock
    SET reserved_qty = reserved_qty - NEW.quantity,
        last_movement_at = NEW.created_at,
        updated_at = now()
    WHERE tenant_id = NEW.tenant_id
      AND warehouse_id = NEW.warehouse_id AND product_id = NEW.product_id;

  ELSE
    -- A new movement type must be wired here explicitly; never silently ignore it.
    RAISE EXCEPTION 'Stock movement type % has no stock effect defined', NEW.movement_type;
  END IF;

  RETURN NEW;
END;
$$;
