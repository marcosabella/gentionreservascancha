-- R24 ONLY. Deliberately outside shared migrations: Padel Center keeps one box.
-- Apply after stock_by_location, with the previous general register closed.
BEGIN;
SELECT pg_advisory_xact_lock(29120000);
SELECT pg_advisory_xact_lock(19160000);
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM public.cash_sessions WHERE closed_at IS NULL AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'Cerrá la caja general antes de habilitar las cajas por sede. Se conservará su historial.';
  END IF;
END $$;

ALTER TABLE public.cash_sessions ADD COLUMN stock_location_id uuid REFERENCES public.stock_locations(id);
ALTER TABLE public.cash_sessions ADD CONSTRAINT cash_active_location_required
  CHECK(stock_location_id IS NOT NULL OR closed_at IS NOT NULL OR deleted_at IS NOT NULL);
ALTER TABLE public.current_account_entries ADD COLUMN stock_location_id uuid REFERENCES public.stock_locations(id);
ALTER TABLE public.cash_source_balances ADD COLUMN stock_location_id uuid REFERENCES public.stock_locations(id);
-- Never assign old general sessions or their financial movements to a site.
DROP INDEX public.cash_one_open;
CREATE UNIQUE INDEX cash_one_open ON public.cash_sessions(stock_location_id)
  WHERE closed_at IS NULL AND deleted_at IS NULL;
CREATE INDEX cash_sessions_location_history ON public.cash_sessions(stock_location_id,opened_at DESC);

-- Keep source ownership for later corrections and deferred deletion triggers.
UPDATE public.cash_source_balances state SET stock_location_id=b.stock_location_id
  FROM public.bookings b WHERE state.source_type='booking' AND state.source_id=b.id;
UPDATE public.cash_source_balances state SET stock_location_id=s.stock_location_id
  FROM public.sales s WHERE state.source_type='sale' AND state.source_id=s.id;

CREATE FUNCTION public.cash_location_access(location uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT public.cash_allowed('cash.view') AND
    CASE WHEN location IS NULL THEN EXISTS(SELECT 1 FROM public.user_profiles
      WHERE id=auth.uid() AND is_active AND (role='admin' OR role='employee' AND court_ids IS NULL))
    ELSE EXISTS(SELECT 1 FROM public.stock_locations WHERE id=location) AND public.stock_location_access(location) END;
$$;
CREATE POLICY cash_location_scope ON public.cash_sessions AS RESTRICTIVE FOR SELECT TO authenticated
  USING(public.cash_location_access(stock_location_id));
CREATE POLICY cash_audit_location_scope ON public.cash_audit AS RESTRICTIVE FOR SELECT TO authenticated
  USING(EXISTS(SELECT 1 FROM public.cash_sessions s WHERE s.id=session_id));
CREATE POLICY cash_account_location_scope ON public.current_account_entries AS RESTRICTIVE FOR SELECT TO authenticated
  USING(stock_location_id IS NULL OR public.stock_location_access(stock_location_id));

-- Preserve established validations, permissions and audit behavior while
-- scoping every active-register lookup and reopen collision to one location.
DO $patch$
DECLARE original text; changed text; marker text;
BEGIN
  original:=pg_get_functiondef('public.cash_command_basic(text,jsonb)'::regprocedure);
  marker:='WHERE closed_at IS NULL AND deleted_at IS NULL';
  IF position(marker IN original)=0 THEN RAISE EXCEPTION 'Unexpected basic cash command definition'; END IF;
  changed:=replace(original,marker,marker||' AND stock_location_id=(payload->>''locationId'')::uuid');
  changed:=replace(changed,'opening_amount,opening_notes)','opening_amount,opening_notes,stock_location_id)');
  changed:=replace(changed,'VALUES(auth.uid(),who,value,note)','VALUES(auth.uid(),who,value,note,(payload->>''locationId'')::uuid)');
  IF changed=original OR position('opening_notes,stock_location_id)' IN changed)=0 THEN RAISE EXCEPTION 'Could not scope cash opening'; END IF;
  EXECUTE changed;

  original:=pg_get_functiondef('public.cash_command(text,jsonb)'::regprocedure);
  marker:='PERFORM pg_advisory_xact_lock(19160000);';
  IF position(marker IN original)=0 OR position('AND id<>s.id' IN original)=0 THEN
    RAISE EXCEPTION 'Unexpected audited cash command definition';
  END IF;
  changed:=replace(original,marker,marker||$guard$
  IF action='open' THEN
    IF nullif(payload->>'locationId','') IS NULL THEN RAISE EXCEPTION 'Seleccioná la sede de la caja'; END IF;
    IF NOT public.cash_location_access((payload->>'locationId')::uuid) THEN
      RAISE EXCEPTION 'No tenés acceso a la caja de esta sede' USING ERRCODE='42501';
    END IF;
  ELSE
    SELECT * INTO STRICT s FROM public.cash_sessions WHERE id=(payload->>'sessionId')::uuid FOR UPDATE;
    IF NOT public.cash_location_access(s.stock_location_id) THEN
      RAISE EXCEPTION 'No tenés acceso a la caja de esta sede' USING ERRCODE='42501';
    END IF;
    IF payload ? 'locationId' AND nullif(payload->>'locationId','')::uuid IS DISTINCT FROM s.stock_location_id THEN
      RAISE EXCEPTION 'La caja no corresponde a la sede seleccionada. Actualizá la pantalla';
    END IF;
    IF s.stock_location_id IS NULL AND action NOT IN ('edit','delete') THEN
      RAISE EXCEPTION 'La caja general anterior es histórica y no se puede reabrir';
    END IF;
    payload:=payload||jsonb_build_object('locationId',s.stock_location_id);
  END IF;
$guard$);
  changed:=replace(changed,'AND id<>s.id','AND stock_location_id=s.stock_location_id AND id<>s.id');
  EXECUTE changed;
END $patch$;

-- Account payments need the physical collection site; a player's debt may have
-- originated elsewhere. Existing unassigned receipts are never guessed.
CREATE FUNCTION public.cash_account_location() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE location uuid; context text; choices integer;
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.stock_location_id IS NOT NULL AND auth.uid() IS NOT NULL AND NOT public.stock_location_access(OLD.stock_location_id) THEN
      RAISE EXCEPTION 'No tenés acceso al cobro de esta sede' USING ERRCODE='42501';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.type='credit' THEN
    context:=current_setting('cash.account_location',true);
    IF nullif(context,'') IS NOT NULL THEN NEW.stock_location_id:=context::uuid; END IF;
    IF NEW.stock_location_id IS NULL THEN
      SELECT count(*),(array_agg(id))[1] INTO choices,location FROM public.stock_locations WHERE public.stock_location_access(id);
      IF choices<>1 THEN RAISE EXCEPTION 'Seleccioná la sede donde se cobra la cuenta corriente'; END IF;
      NEW.stock_location_id:=location;
    END IF;
  END IF;
  IF auth.uid() IS NOT NULL AND
    (NEW.stock_location_id IS NOT NULL AND NOT public.stock_location_access(NEW.stock_location_id)
      OR TG_OP='UPDATE' AND OLD.stock_location_id IS NOT NULL AND NOT public.stock_location_access(OLD.stock_location_id)) THEN
    RAISE EXCEPTION 'No tenés acceso al cobro de esta sede' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER cash_account_location BEFORE INSERT OR UPDATE OR DELETE ON public.current_account_entries
  FOR EACH ROW EXECUTE FUNCTION public.cash_account_location();

-- The employee endpoint already wraps sales. Extend its existing wrapper to
-- carry the account location too, preserving all authorization checks.
DO $patch$
DECLARE original text; changed text; marker text;
BEGIN
  original:=pg_get_functiondef('public.employee_mutate(text,text,uuid,jsonb)'::regprocedure);
  marker:='result:=public.location_base_employee_mutate(resource,action,record_id,payload);';
  IF position(marker IN original)=0 THEN RAISE EXCEPTION 'Unexpected employee location wrapper'; END IF;
  changed:=replace(original,marker,$context$
    IF resource='accounts' THEN PERFORM set_config('cash.account_location',coalesce(payload->>'stockLocationId',''),true); END IF;
    result:=public.location_base_employee_mutate(resource,action,record_id,payload);
    IF resource='accounts' THEN PERFORM set_config('cash.account_location','',true); END IF;
  $context$);
  EXECUTE changed;
END $patch$;

CREATE FUNCTION public.cash_record_at(location uuid,source text,target uuid,pay_method text,delta numeric,is_correction boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE session uuid; who text; label text; location_name text;
BEGIN
  IF delta=0 THEN RETURN; END IF;
  IF location IS NULL THEN RAISE EXCEPTION 'Indicá la sede del cobro histórico antes de corregirlo'; END IF;
  IF auth.uid() IS NOT NULL AND NOT public.stock_location_access(location) THEN
    RAISE EXCEPTION 'No tenés acceso al cobro de esta sede' USING ERRCODE='42501';
  END IF;
  SELECT name INTO location_name FROM public.stock_locations WHERE id=location;
  SELECT id INTO session FROM public.cash_sessions WHERE stock_location_id=location AND closed_at IS NULL AND deleted_at IS NULL;
  IF session IS NULL THEN RAISE EXCEPTION 'Abrí la caja de la sede % antes de registrar o corregir un cobro',coalesce(location_name,location::text); END IF;
  SELECT username INTO who FROM public.user_profiles WHERE id=auth.uid();
  label:=CASE source WHEN 'booking' THEN 'Cobro de reserva' WHEN 'sale' THEN 'Venta directa' ELSE 'Pago de cuenta corriente' END;
  INSERT INTO public.cash_movements(session_id,actor_id,actor_name,kind,method,amount,description,source_type,source_id)
    VALUES(session,auth.uid(),coalesce(who,'Sistema'),CASE WHEN is_correction THEN 'correction' ELSE 'collection' END,
      pay_method,delta,label||CASE WHEN is_correction THEN ' · ajuste' ELSE '' END,source,target);
END $$;

CREATE OR REPLACE FUNCTION public.cash_capture() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE source text:=TG_ARGV[0]; target uuid; totals jsonb; pay_method text;
  previous numeric; value numeric; location uuid; previous_location uuid; snapshot jsonb;
BEGIN
  snapshot:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  target:=(snapshot->>CASE WHEN TG_TABLE_NAME IN ('booking_players','booking_consumptions') THEN 'booking_id' ELSE 'id' END)::uuid;
  PERFORM pg_advisory_xact_lock(19160000);
  totals:=public.cash_payment_totals(source,target);
  IF source='booking' THEN SELECT stock_location_id INTO location FROM public.bookings WHERE id=target;
  ELSIF source='sale' THEN SELECT stock_location_id INTO location FROM public.sales WHERE id=target;
  ELSE SELECT stock_location_id INTO location FROM public.current_account_entries WHERE id=target; END IF;
  IF location IS NULL THEN location:=nullif(snapshot->>'stock_location_id','')::uuid; END IF;
  FOREACH pay_method IN ARRAY ARRAY['cash','card','transfer'] LOOP
    SELECT amount,stock_location_id INTO previous,previous_location FROM public.cash_source_balances
      WHERE source_type=source AND source_id=target AND method=pay_method;
    value:=(totals->>pay_method)::numeric;
    -- Moving a paid source reverses its old site and credits the new one.
    -- Both registers must be open; failure rolls back the whole operation.
    IF coalesce(previous,0)<>0 AND value<>0 AND previous_location IS NOT NULL AND location IS NOT NULL AND previous_location<>location THEN
      PERFORM public.cash_record_at(previous_location,source,target,pay_method,-previous,true);
      PERFORM public.cash_record_at(location,source,target,pay_method,value,false);
    ELSE
      PERFORM public.cash_record_at(CASE WHEN value=0 THEN coalesce(previous_location,location) ELSE coalesce(location,previous_location) END,
        source,target,pay_method,value-coalesce(previous,0),coalesce(previous,0)<>0);
    END IF;
    INSERT INTO public.cash_source_balances(source_type,source_id,method,amount,stock_location_id)
      VALUES(source,target,pay_method,value,coalesce(location,previous_location))
      ON CONFLICT(source_type,source_id,method) DO UPDATE SET amount=excluded.amount,stock_location_id=excluded.stock_location_id;
  END LOOP;
  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION public.cash_location_access(uuid),public.cash_account_location(),public.cash_record_at(uuid,text,uuid,text,numeric,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cash_location_access(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
