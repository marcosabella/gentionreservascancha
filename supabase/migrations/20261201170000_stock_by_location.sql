-- Independent inventories per physical location. Existing stock is preserved in
-- Principal; distributing it requires an explicit count in each location.
BEGIN;
SELECT pg_advisory_xact_lock(29120000);
CREATE TABLE public.stock_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL UNIQUE CHECK(length(trim(name))>0),
  is_default boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX stock_one_default_location ON public.stock_locations(is_default) WHERE is_default;
INSERT INTO public.stock_locations(id,name,is_default) VALUES('00000000-0000-4000-8000-000000000001','Principal',true);
ALTER TABLE public.courts ADD COLUMN stock_location_id uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES public.stock_locations(id);
ALTER TABLE public.bookings ADD COLUMN stock_location_id uuid REFERENCES public.stock_locations(id);
ALTER TABLE public.sales ADD COLUMN stock_location_id uuid REFERENCES public.stock_locations(id);
UPDATE public.bookings SET stock_location_id='00000000-0000-4000-8000-000000000001';
UPDATE public.sales SET stock_location_id='00000000-0000-4000-8000-000000000001';
ALTER TABLE public.bookings ALTER COLUMN stock_location_id SET NOT NULL;
ALTER TABLE public.sales ALTER COLUMN stock_location_id SET NOT NULL;
CREATE TABLE public.product_location_stock (
  product_id uuid NOT NULL REFERENCES public.consumables(id) ON DELETE CASCADE,
  location_id uuid NOT NULL REFERENCES public.stock_locations(id),
  stock_enabled boolean NOT NULL DEFAULT false,
  stock_quantity integer NOT NULL DEFAULT 0 CHECK(stock_quantity>=0),
  stock_minimum integer NOT NULL DEFAULT 0 CHECK(stock_minimum>=0),
  PRIMARY KEY(product_id,location_id)
);
INSERT INTO public.product_location_stock SELECT id,'00000000-0000-4000-8000-000000000001',stock_enabled,stock_quantity,stock_minimum FROM public.consumables;
ALTER TABLE public.stock_movements ADD COLUMN location_id uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES public.stock_locations(id);
ALTER TABLE public.stock_source_totals ADD COLUMN location_id uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES public.stock_locations(id);
ALTER TABLE public.stock_source_totals DROP CONSTRAINT stock_source_totals_pkey;
ALTER TABLE public.stock_source_totals ADD PRIMARY KEY(source_kind,source_id,product_id,location_id);
CREATE INDEX stock_movements_location_product ON public.stock_movements(location_id,product_id,created_at DESC);

CREATE FUNCTION public.stock_location_access(target uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.user_profiles p WHERE p.id=auth.uid() AND p.is_active AND
   (p.role<>'employee' OR p.court_ids IS NULL OR EXISTS(SELECT 1 FROM public.courts c WHERE c.stock_location_id=target AND c.id=ANY(p.court_ids))));
$$;
ALTER TABLE public.stock_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_location_stock ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stock_locations,public.product_location_stock FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.stock_locations,public.product_location_stock TO authenticated;
GRANT ALL ON public.stock_locations,public.product_location_stock TO service_role;
CREATE POLICY stock_locations_read ON public.stock_locations FOR SELECT TO authenticated USING(public.stock_location_access(id));
CREATE POLICY product_location_stock_read ON public.product_location_stock FOR SELECT TO authenticated
 USING(public.stock_location_access(location_id) AND public.employee_table_access('consumables','select'));
CREATE POLICY stock_location_scope ON public.stock_movements AS RESTRICTIVE FOR SELECT TO authenticated USING(public.stock_location_access(location_id));
CREATE POLICY stock_location_scope ON public.sales AS RESTRICTIVE FOR ALL TO authenticated USING(public.stock_location_access(stock_location_id)) WITH CHECK(public.stock_location_access(stock_location_id));
CREATE FUNCTION public.stock_sale_access(target uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.sales s WHERE s.id=target AND public.stock_location_access(s.stock_location_id));
$$;
CREATE POLICY stock_location_scope ON public.sale_items AS RESTRICTIVE FOR SELECT TO authenticated USING(public.stock_sale_access(sale_id));
CREATE POLICY stock_location_scope ON public.current_account_entries AS RESTRICTIVE FOR SELECT TO authenticated
 USING(related_sale_id IS NULL OR public.stock_sale_access(related_sale_id));

-- The legacy catalogue contains Principal's cached quantity. Employees from
-- other locations read a sanitized catalogue, plus their own stock balances.
CREATE POLICY stock_catalog_scope ON public.consumables AS RESTRICTIVE FOR SELECT TO authenticated
 USING(public.stock_location_access('00000000-0000-4000-8000-000000000001'));
CREATE FUNCTION public.inventory_catalog() RETURNS SETOF public.consumables
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.user_profiles WHERE id=auth.uid() AND is_active)
   OR NOT public.employee_table_access('consumables','select') THEN RAISE EXCEPTION 'Sin permiso para consultar productos' USING ERRCODE='42501'; END IF;
 IF public.stock_location_access('00000000-0000-4000-8000-000000000001') THEN RETURN QUERY SELECT * FROM public.consumables ORDER BY name;
 ELSE RETURN QUERY SELECT (jsonb_populate_record(NULL::public.consumables,to_jsonb(p)||'{"stock_quantity":0,"stock_minimum":0,"stock_enabled":false}'::jsonb)).* FROM public.consumables p ORDER BY name; END IF;
END; $$;

CREATE FUNCTION public.stock_save_location(target uuid,label text) RETURNS public.stock_locations
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result public.stock_locations;
BEGIN
 IF NOT public.app_is_active_admin() THEN RAISE EXCEPTION 'Solo el administrador puede configurar sedes' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(29120000);
 IF target IS NULL THEN
   INSERT INTO public.stock_locations(name) VALUES(trim(label)) RETURNING * INTO result;
   INSERT INTO public.product_location_stock(product_id,location_id,stock_enabled,stock_minimum)
     SELECT p.id,result.id,coalesce(bool_or(s.stock_enabled),false),coalesce(max(s.stock_minimum),0)
     FROM public.consumables p LEFT JOIN public.product_location_stock s ON s.product_id=p.id GROUP BY p.id;
 ELSE UPDATE public.stock_locations SET name=trim(label) WHERE id=target RETURNING * INTO result; END IF;
 IF result.id IS NULL THEN RAISE EXCEPTION 'Sede inexistente'; END IF;
 RETURN result;
END; $$;
CREATE FUNCTION public.stock_assign_court(target uuid,location uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.app_is_active_admin() THEN RAISE EXCEPTION 'Solo el administrador puede configurar sedes' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(29120000);
 UPDATE public.courts SET stock_location_id=location WHERE id=target;
 IF NOT FOUND THEN RAISE EXCEPTION 'Cancha inexistente'; END IF;
END; $$;
CREATE FUNCTION public.stock_sync_unconsumed_bookings() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.stock_location_id IS DISTINCT FROM OLD.stock_location_id THEN
   UPDATE public.bookings b SET stock_location_id=NEW.stock_location_id WHERE b.court_id=NEW.id
     AND b.status IN ('confirmed','pending') AND b.date>=(now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date
     AND NOT EXISTS(SELECT 1 FROM public.booking_consumptions i WHERE i.booking_id=b.id);
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER stock_sync_unconsumed_bookings AFTER UPDATE OF stock_location_id ON public.courts
 FOR EACH ROW EXECUTE FUNCTION public.stock_sync_unconsumed_bookings();
CREATE TRIGGER stock_location_court_lock BEFORE INSERT OR UPDATE OR DELETE ON public.courts
 FOR EACH STATEMENT EXECUTE FUNCTION public.inventory_lock();

CREATE FUNCTION public.stock_source_location() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE location uuid; choices integer; context text;
BEGIN
 IF TG_OP='DELETE' THEN
   IF EXISTS(SELECT 1 FROM public.user_profiles WHERE id=auth.uid() AND role='employee') AND NOT public.stock_location_access(OLD.stock_location_id) THEN
     RAISE EXCEPTION 'No tenés acceso al stock de esta sede' USING ERRCODE='42501'; END IF;
   RETURN OLD;
 END IF;
 IF TG_TABLE_NAME='bookings' THEN
   SELECT stock_location_id INTO location FROM public.courts WHERE id=NEW.court_id;
   IF TG_OP='INSERT' OR NEW.court_id IS DISTINCT FROM OLD.court_id THEN NEW.stock_location_id:=location; END IF;
   IF NEW.stock_location_id IS NULL THEN NEW.stock_location_id:=location; END IF;
 ELSE
   IF NEW.booking_id IS NOT NULL THEN SELECT stock_location_id INTO NEW.stock_location_id FROM public.bookings WHERE id=NEW.booking_id;
   ELSE
     context:=current_setting('inventory.sale_location',true);
     IF nullif(context,'') IS NOT NULL THEN NEW.stock_location_id:=context::uuid; END IF;
     IF NEW.stock_location_id IS NULL THEN
       SELECT count(*),(array_agg(id))[1] INTO choices,location FROM public.stock_locations WHERE public.stock_location_access(id);
       IF choices<>1 THEN
         -- Published legacy administrator clients have no location selector.
         -- Keep their established default; updated forms always send a choice.
         IF public.app_is_active_admin() THEN SELECT id INTO location FROM public.stock_locations WHERE is_default;
         ELSE RAISE EXCEPTION 'Seleccioná la sede de la venta'; END IF;
       END IF;
       NEW.stock_location_id:=location;
     END IF;
   END IF;
 END IF;
 IF NEW.stock_location_id IS NULL THEN RAISE EXCEPTION 'La reserva necesita una cancha con sede asignada'; END IF;
 IF EXISTS(SELECT 1 FROM public.user_profiles WHERE id=auth.uid() AND role='employee') THEN
   IF NOT public.stock_location_access(NEW.stock_location_id) OR (TG_OP='UPDATE' AND NOT public.stock_location_access(OLD.stock_location_id)) THEN
     RAISE EXCEPTION 'No tenés acceso al stock de esta sede' USING ERRCODE='42501';
   END IF;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER stock_source_location BEFORE INSERT OR UPDATE ON public.bookings FOR EACH ROW EXECUTE FUNCTION public.stock_source_location();
CREATE TRIGGER stock_source_location BEFORE INSERT OR UPDATE OR DELETE ON public.sales FOR EACH ROW EXECUTE FUNCTION public.stock_source_location();
CREATE FUNCTION public.stock_guard_court_location() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' AND NEW.stock_location_id IS DISTINCT FROM OLD.stock_location_id AND NOT public.app_is_active_admin()
   AND EXISTS(SELECT 1 FROM public.user_profiles WHERE id=auth.uid()) THEN
   RAISE EXCEPTION 'Solo el administrador puede cambiar la sede de una cancha' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER stock_guard_court_location BEFORE UPDATE ON public.courts FOR EACH ROW EXECUTE FUNCTION public.stock_guard_court_location();

CREATE FUNCTION public.inventory_apply_at(product uuid,location uuid,delta integer,movement_kind text,explanation text,origin text DEFAULT NULL,origin_id uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE balance integer; product_name text; old_flag text;
BEGIN
 PERFORM pg_advisory_xact_lock(29120000);
 IF EXISTS(SELECT 1 FROM public.user_profiles WHERE id=auth.uid() AND role='employee') AND NOT public.stock_location_access(location) THEN
   RAISE EXCEPTION 'No tenés acceso al stock de esta sede' USING ERRCODE='42501'; END IF;
 SELECT stock_quantity+delta INTO STRICT balance FROM public.product_location_stock WHERE product_id=product AND location_id=location FOR UPDATE;
 SELECT name INTO product_name FROM public.consumables WHERE id=product;
 IF balance<0 THEN RAISE EXCEPTION 'Stock insuficiente de "%" en esta sede',product_name; END IF;
 UPDATE public.product_location_stock SET stock_quantity=balance WHERE product_id=product AND location_id=location;
 IF EXISTS(SELECT 1 FROM public.stock_locations WHERE id=location AND is_default) THEN
   old_flag:=current_setting('inventory.internal',true); PERFORM set_config('inventory.internal','yes',true);
   UPDATE public.consumables SET stock_quantity=balance WHERE id=product;
   PERFORM set_config('inventory.internal',coalesce(old_flag,''),true);
 END IF;
 INSERT INTO public.stock_movements(product_id,location_id,kind,quantity,balance,reason,actor_id,actor_name,source_kind,source_id)
 VALUES(product,location,movement_kind,delta,balance,explanation,auth.uid(),coalesce((SELECT username FROM public.user_profiles WHERE id=auth.uid()),'Sistema'),origin,origin_id);
END; $$;
CREATE OR REPLACE FUNCTION public.inventory_apply(product uuid,delta integer,movement_kind text,explanation text,origin text DEFAULT NULL,origin_id uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN PERFORM public.inventory_apply_at(product,(SELECT id FROM public.stock_locations WHERE is_default),delta,movement_kind,explanation,origin,origin_id); END; $$;

CREATE OR REPLACE FUNCTION public.inventory_reconcile(origin text,origin_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE line record; prior public.stock_source_totals; delta integer; tracked integer; active_source boolean; location uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(29120000);
 IF origin='sale' THEN SELECT type='direct' AND booking_id IS NULL,stock_location_id INTO active_source,location FROM public.sales WHERE id=origin_id;
 ELSE SELECT status<>'cancelled',stock_location_id INTO active_source,location FROM public.bookings WHERE id=origin_id; END IF;
 FOR line IN
   WITH quantities AS (
     SELECT p.id,location location_id,sum(i.quantity)::integer qty FROM public.sale_items i
       JOIN public.consumables p ON p.id::text=i.consumable_id OR starts_with(i.consumable_id,p.id::text||'-')
       WHERE origin='sale' AND i.sale_id=origin_id AND active_source GROUP BY p.id
     UNION ALL SELECT p.id,location,sum(i.quantity)::integer FROM public.booking_consumptions i
       JOIN public.consumables p ON p.id::text=i.consumable_id OR starts_with(i.consumable_id,p.id::text||'-')
       WHERE origin='booking' AND i.booking_id=origin_id AND active_source GROUP BY p.id
   ), ids AS (SELECT id,location_id FROM quantities UNION SELECT product_id,location_id FROM public.stock_source_totals WHERE source_kind=origin AND source_id=origin_id)
   SELECT ids.id,ids.location_id,coalesce(s.stock_enabled,false) stock_enabled,coalesce(q.qty,0) qty FROM ids
     LEFT JOIN public.product_location_stock s ON s.product_id=ids.id AND s.location_id=ids.location_id
     LEFT JOIN quantities q ON q.id=ids.id AND q.location_id=ids.location_id ORDER BY ids.id,ids.location_id
 LOOP
   SELECT * INTO prior FROM public.stock_source_totals WHERE source_kind=origin AND source_id=origin_id AND product_id=line.id AND location_id=line.location_id;
   delta:=line.qty-coalesce(prior.quantity,0); tracked:=coalesce(prior.tracked_quantity,0);
   IF line.qty<0 THEN RAISE EXCEPTION 'La cantidad de productos debe ser positiva'; END IF;
   IF line.stock_enabled THEN
     IF delta>0 THEN
       PERFORM public.inventory_apply_at(line.id,line.location_id,-delta,'consumption','Salida por '||CASE origin WHEN 'sale' THEN 'venta directa' ELSE 'consumo de reserva' END,origin,origin_id);
       tracked:=tracked+delta;
     ELSIF delta<0 THEN
       IF tracked>0 AND (active_source OR current_setting('inventory.return_cancelled',true)='yes') THEN
         PERFORM public.inventory_apply_at(line.id,line.location_id,least(-delta,tracked),'return','Devolución de productos',origin,origin_id);
       END IF;
       tracked:=greatest(0,tracked+delta);
     END IF;
   ELSE tracked:=0; END IF;
   INSERT INTO public.stock_source_totals(source_kind,source_id,product_id,location_id,quantity,tracked_quantity)
   VALUES(origin,origin_id,line.id,line.location_id,line.qty,tracked)
   ON CONFLICT(source_kind,source_id,product_id,location_id) DO UPDATE SET quantity=excluded.quantity,tracked_quantity=excluded.tracked_quantity;
 END LOOP;
END; $$;

ALTER FUNCTION public.inventory_save_product(uuid,jsonb) RENAME TO location_base_save_product;
REVOKE ALL ON FUNCTION public.location_base_save_product(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.inventory_save_product_at(target uuid,payload jsonb,location uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.consumables; result public.consumables; s public.product_location_stock; enabled boolean; minimum integer; initial integer; clean jsonb; old_flag text;
BEGIN
 PERFORM pg_advisory_xact_lock(29120000);
 IF NOT public.stock_location_access(location) THEN RAISE EXCEPTION 'No tenés acceso al stock de esta sede' USING ERRCODE='42501'; END IF;
 IF target IS NOT NULL THEN SELECT * INTO STRICT p FROM public.consumables WHERE id=target; END IF;
 clean:=(payload-'stockEnabled'-'stockMinimum'-'initialStock')||jsonb_build_object('stockEnabled',coalesce(p.stock_enabled,false),'stockMinimum',coalesce(p.stock_minimum,0));
 result:=public.location_base_save_product(target,clean);
 SELECT * INTO s FROM public.product_location_stock WHERE product_id=result.id AND location_id=location;
 enabled:=coalesce((payload->>'stockEnabled')::boolean,s.stock_enabled,false);
 minimum:=coalesce((payload->>'stockMinimum')::integer,s.stock_minimum,0);
 IF enabled IS DISTINCT FROM coalesce(s.stock_enabled,false) OR minimum<>coalesce(s.stock_minimum,0) THEN
   IF NOT public.inventory_allowed('products.stock') THEN RAISE EXCEPTION 'Sin permiso para administrar stock' USING ERRCODE='42501'; END IF;
 END IF;
 IF minimum<0 THEN RAISE EXCEPTION 'El stock mínimo no puede ser negativo'; END IF;
 IF enabled AND NOT coalesce(s.stock_enabled,false) THEN
   initial:=(payload->>'initialStock')::integer;
   IF initial IS NULL OR initial<0 THEN RAISE EXCEPTION 'Ingresá el conteo inicial de stock de esta sede'; END IF;
 END IF;
 INSERT INTO public.product_location_stock(product_id,location_id,stock_enabled,stock_minimum) VALUES(result.id,location,enabled,minimum)
 ON CONFLICT(product_id,location_id) DO UPDATE SET stock_enabled=excluded.stock_enabled,stock_minimum=excluded.stock_minimum;
 IF enabled IS DISTINCT FROM coalesce(s.stock_enabled,false) THEN
   UPDATE public.stock_source_totals SET tracked_quantity=0 WHERE product_id=result.id AND location_id=location;
   PERFORM public.inventory_apply_at(result.id,location,CASE WHEN enabled THEN initial-coalesce(s.stock_quantity,0) ELSE 0 END,
     CASE WHEN enabled THEN 'initial' ELSE 'disabled' END,CASE WHEN enabled THEN 'Conteo inicial de esta sede' ELSE 'Control desactivado en esta sede' END);
 END IF;
 SELECT * INTO s FROM public.product_location_stock WHERE product_id=result.id AND location_id=location;
 IF target IS NULL THEN
   -- A new tracked product starts at zero in the other locations. Stock from
   -- its initial count is never duplicated across physical inventories.
   INSERT INTO public.product_location_stock(product_id,location_id,stock_enabled,stock_minimum)
     SELECT result.id,l.id,enabled,minimum FROM public.stock_locations l WHERE l.id<>location
     ON CONFLICT(product_id,location_id) DO NOTHING;
   old_flag:=current_setting('inventory.internal',true);PERFORM set_config('inventory.internal','yes',true);
   UPDATE public.consumables c SET stock_enabled=d.stock_enabled,stock_quantity=d.stock_quantity,stock_minimum=d.stock_minimum
     FROM public.product_location_stock d JOIN public.stock_locations l ON l.id=d.location_id AND l.is_default
     WHERE c.id=result.id AND d.product_id=c.id;
   PERFORM set_config('inventory.internal',coalesce(old_flag,''),true);
 END IF;
 IF EXISTS(SELECT 1 FROM public.stock_locations WHERE id=location AND is_default) THEN
   old_flag:=current_setting('inventory.internal',true);PERFORM set_config('inventory.internal','yes',true);
   UPDATE public.consumables SET stock_enabled=s.stock_enabled,stock_quantity=s.stock_quantity,stock_minimum=s.stock_minimum WHERE id=result.id;
   PERFORM set_config('inventory.internal',coalesce(old_flag,''),true);
 END IF;
 RETURN to_jsonb(result)||jsonb_build_object('stock_enabled',s.stock_enabled,'stock_quantity',s.stock_quantity,'stock_minimum',s.stock_minimum,'stock_location_id',location);
END; $$;
CREATE FUNCTION public.inventory_save_product(target uuid DEFAULT NULL,payload jsonb DEFAULT '{}'::jsonb) RETURNS public.consumables
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; BEGIN
 result:=public.inventory_save_product_at(target,payload,(SELECT id FROM public.stock_locations WHERE is_default));
 RETURN jsonb_populate_record(NULL::public.consumables,result);
END; $$;
CREATE FUNCTION public.inventory_move_at(target uuid,location uuid,movement_kind text,amount integer,explanation text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.product_location_stock; delta integer;
BEGIN
 PERFORM pg_advisory_xact_lock(29120000);
 IF NOT public.inventory_allowed('products.stock') OR NOT public.stock_location_access(location) THEN RAISE EXCEPTION 'Sin permiso para administrar el stock de esta sede' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT s FROM public.product_location_stock WHERE product_id=target AND location_id=location FOR UPDATE;
 IF NOT s.stock_enabled THEN RAISE EXCEPTION 'Activá primero el control de stock de este producto en esta sede'; END IF;
 IF explanation IS NULL OR length(trim(explanation))<3 THEN RAISE EXCEPTION 'Ingresá el motivo del movimiento'; END IF;
 IF amount IS NULL OR amount<0 OR (movement_kind<>'count' AND amount=0) THEN RAISE EXCEPTION 'Revisá la cantidad'; END IF;
 delta:=CASE movement_kind WHEN 'entry' THEN amount WHEN 'loss' THEN -amount WHEN 'count' THEN amount-s.stock_quantity ELSE NULL END;
 IF delta IS NULL THEN RAISE EXCEPTION 'Tipo de movimiento inválido'; END IF;
 PERFORM public.inventory_apply_at(target,location,delta,movement_kind,trim(explanation));
END; $$;
CREATE OR REPLACE FUNCTION public.inventory_move(target uuid,movement_kind text,amount integer,explanation text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN PERFORM public.inventory_move_at(target,(SELECT id FROM public.stock_locations WHERE is_default),movement_kind,amount,explanation); END; $$;

CREATE FUNCTION public.inventory_edit_catalog(target uuid,payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result public.consumables; BEGIN
 IF NOT public.inventory_allowed('products.edit') THEN RAISE EXCEPTION 'Sin permiso para modificar productos' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(29120000);
 UPDATE public.consumables SET name=coalesce(payload->>'name',name),description=coalesce(payload->>'description',description),
   price=coalesce((payload->>'price')::numeric,price),category=coalesce(payload->>'category',category),
   available=coalesce((payload->>'available')::boolean,available),icon=coalesce(payload->>'icon',icon)
 WHERE id=target RETURNING * INTO result;
 IF NOT FOUND THEN RAISE EXCEPTION 'Producto inexistente'; END IF;
 RETURN to_jsonb(result)||'{"stock_quantity":0,"stock_minimum":0,"stock_enabled":false}'::jsonb;
END; $$;
CREATE FUNCTION public.inventory_delete_product(target uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.inventory_allowed('products.delete') THEN RAISE EXCEPTION 'Sin permiso para eliminar productos' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(29120000);DELETE FROM public.consumables WHERE id=target;
 IF NOT FOUND THEN RAISE EXCEPTION 'Producto inexistente'; END IF;
END; $$;

-- Carry the direct sale's selected location through the established atomic
-- sales/payment functions. Deferred stock reconciliation reads the saved row.
ALTER FUNCTION public.cash_save_sale(text,uuid,jsonb) RENAME TO location_base_cash_save_sale;
ALTER FUNCTION public.employee_mutate(text,text,uuid,jsonb) RENAME TO location_base_employee_mutate;
ALTER FUNCTION public.save_shared_sale(text,uuid,jsonb) RENAME TO location_base_shared_sale;
CREATE FUNCTION public.cash_save_sale(action text,target uuid DEFAULT NULL,payload jsonb DEFAULT '{}'::jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result uuid; old_context text; BEGIN
 PERFORM pg_advisory_xact_lock(29120000);old_context:=current_setting('inventory.sale_location',true);
 PERFORM set_config('inventory.sale_location',coalesce(payload->>'stockLocationId',old_context,''),true);
 result:=public.location_base_cash_save_sale(action,target,payload);
 PERFORM set_config('inventory.sale_location',coalesce(old_context,''),true);RETURN result;
END; $$;
CREATE FUNCTION public.employee_mutate(resource text,action text,record_id uuid DEFAULT NULL,payload jsonb DEFAULT '{}'::jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result uuid; old_context text; BEGIN
 PERFORM pg_advisory_xact_lock(29120000);old_context:=current_setting('inventory.sale_location',true);
 IF resource='sales' THEN PERFORM set_config('inventory.sale_location',coalesce(payload->>'stockLocationId',old_context,''),true); END IF;
 result:=public.location_base_employee_mutate(resource,action,record_id,payload);
 PERFORM set_config('inventory.sale_location',coalesce(old_context,''),true);RETURN result;
END; $$;
CREATE FUNCTION public.save_shared_sale(action text,target uuid DEFAULT NULL,payload jsonb DEFAULT '{}'::jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result uuid; old_context text; BEGIN
 PERFORM pg_advisory_xact_lock(29120000);old_context:=current_setting('inventory.sale_location',true);
 PERFORM set_config('inventory.sale_location',coalesce(payload->>'stockLocationId',old_context,''),true);
 result:=public.location_base_shared_sale(action,target,payload);
 PERFORM set_config('inventory.sale_location',coalesce(old_context,''),true);RETURN result;
END; $$;
REVOKE ALL ON FUNCTION public.location_base_cash_save_sale(text,uuid,jsonb),public.location_base_employee_mutate(text,text,uuid,jsonb),public.location_base_shared_sale(text,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.stock_location_access(uuid),public.stock_save_location(uuid,text),public.stock_assign_court(uuid,uuid),public.stock_source_location(),public.stock_guard_court_location(),public.inventory_apply_at(uuid,uuid,integer,text,text,text,uuid),public.inventory_save_product_at(uuid,jsonb,uuid),public.inventory_save_product(uuid,jsonb),public.inventory_move_at(uuid,uuid,text,integer,text),public.cash_save_sale(text,uuid,jsonb),public.employee_mutate(text,text,uuid,jsonb),public.save_shared_sale(text,uuid,jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.stock_sale_access(uuid),public.inventory_catalog() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.stock_sale_access(uuid),public.inventory_catalog() TO authenticated;
REVOKE ALL ON FUNCTION public.inventory_edit_catalog(uuid,jsonb),public.inventory_delete_product(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inventory_edit_catalog(uuid,jsonb),public.inventory_delete_product(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.stock_sync_unconsumed_bookings() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.stock_location_access(uuid),public.stock_save_location(uuid,text),public.stock_assign_court(uuid,uuid),public.inventory_save_product_at(uuid,jsonb,uuid),public.inventory_save_product(uuid,jsonb),public.inventory_move_at(uuid,uuid,text,integer,text),public.cash_save_sale(text,uuid,jsonb),public.employee_mutate(text,text,uuid,jsonb),public.save_shared_sale(text,uuid,jsonb) TO authenticated;
ALTER FUNCTION public.management_report_data(date,date) RENAME TO location_base_management_report_data;
REVOKE ALL ON FUNCTION public.location_base_management_report_data(date,date) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.management_report_data(date_from date,date_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; receipts jsonb;
BEGIN
 result:=public.location_base_management_report_data(date_from,date_to);
 SELECT coalesce(jsonb_agg(item||jsonb_build_object('stockLocationId',s.stock_location_id)),'[]'::jsonb) INTO receipts
 FROM jsonb_array_elements(result->'sales') item JOIN public.sales s ON s.id=(item->>'id')::uuid
 WHERE public.stock_location_access(s.stock_location_id);
 RETURN jsonb_set(result,'{sales}',receipts);
END; $$;
REVOKE ALL ON FUNCTION public.management_report_data(date,date) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.management_report_data(date,date) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
