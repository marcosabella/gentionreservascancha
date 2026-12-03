BEGIN;
SELECT pg_advisory_xact_lock(29120000);
ALTER TABLE public.product_location_stock ADD COLUMN is_assigned boolean NOT NULL DEFAULT false;
-- Preserve every location with physical stock or a recorded operation. Empty
-- automatically generated rows do not establish product ownership.
UPDATE public.product_location_stock s SET is_assigned=true
WHERE s.stock_quantity<>0 OR EXISTS (
 SELECT 1 FROM public.stock_movements m WHERE m.product_id=s.product_id AND m.location_id=s.location_id
);

ALTER FUNCTION public.inventory_save_product_at(uuid,jsonb,uuid) RENAME TO assignment_base_save_product_at;
REVOKE ALL ON FUNCTION public.assignment_base_save_product_at(uuid,jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.inventory_save_product_at(target uuid,payload jsonb,location uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; previous uuid; BEGIN
 PERFORM pg_advisory_xact_lock(29120000);
 previous:=nullif(payload->>'previousStockLocationId','')::uuid;
 IF previous IS NOT NULL AND previous<>location THEN
   IF NOT public.stock_location_access(previous) THEN RAISE EXCEPTION 'Sin acceso a la sede de origen' USING ERRCODE='42501'; END IF;
   IF EXISTS(SELECT 1 FROM public.product_location_stock WHERE product_id=target AND location_id=previous AND stock_quantity<>0)
     OR EXISTS(SELECT 1 FROM public.stock_source_totals WHERE product_id=target AND location_id=previous AND tracked_quantity<>0) THEN
     RAISE EXCEPTION 'La sede de origen tiene existencias o consumos pendientes. Resolvelos antes de cambiar la asignación.';
   END IF;
 END IF;
 result:=public.assignment_base_save_product_at(target,payload,location);
 UPDATE public.product_location_stock SET is_assigned=true WHERE product_id=(result->>'id')::uuid AND location_id=location;
 IF previous IS NOT NULL AND previous<>location THEN
   UPDATE public.product_location_stock SET is_assigned=false WHERE product_id=target AND location_id=previous;
 END IF;
 RETURN result;
END; $$;
REVOKE ALL ON FUNCTION public.inventory_save_product_at(uuid,jsonb,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.inventory_save_product_at(uuid,jsonb,uuid) TO authenticated;

-- Old clients can still sell from a location before assigning its catalogue.
-- A real inventory operation establishes that location's assignment as well.
CREATE FUNCTION public.assign_product_on_stock_movement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN
 UPDATE public.product_location_stock SET is_assigned=true
 WHERE product_id=NEW.product_id AND location_id=NEW.location_id;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.assign_product_on_stock_movement() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER assign_product_on_stock_movement AFTER INSERT ON public.stock_movements
FOR EACH ROW EXECUTE FUNCTION public.assign_product_on_stock_movement();
COMMIT;
