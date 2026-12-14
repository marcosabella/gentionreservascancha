-- Transactional integration check: every fixture and operation is rolled back.
BEGIN;
DO $test$
DECLARE admin_id uuid; guest uuid:=gen_random_uuid(); product uuid; sale_id uuid; payload jsonb; saved jsonb;
  invalid_guest uuid:=gen_random_uuid();
BEGIN
  SELECT id INTO STRICT admin_id FROM public.user_profiles WHERE role='admin' AND is_active LIMIT 1;
  SELECT c.id INTO STRICT product FROM public.consumables c
    JOIN public.product_location_stock s ON s.product_id=c.id
    JOIN public.stock_locations l ON l.id=s.location_id AND l.is_default
    WHERE c.available AND (NOT s.stock_enabled OR s.stock_quantity>=2) LIMIT 1;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',admin_id,'role','authenticated')::text,true);
  payload:=jsonb_build_object('type','direct','date','2031-03-01','time','12:00','customerType','guest',
    'customer',jsonb_build_object('name','Ocasional cuenta test'),'paymentMethod','cash','totalAmount',100.02,
    'items',jsonb_build_array(jsonb_build_object('consumableId',product,'name','Producto test','price',100.02,'quantity',1,'subtotal',100.02)),
    'distribution',jsonb_build_object('items','[]'::jsonb,'participants',jsonb_build_array(
      jsonb_build_object('id',guest,'name','Ocasional cuenta test','registered',false,'paymentMethod','current_account'))));
  sale_id:=public.save_shared_sale('create',NULL,payload);
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;
  IF NOT EXISTS(SELECT 1 FROM public.players WHERE id=guest AND current_account_enabled) OR
    (SELECT sum(amount) FROM public.current_account_entries WHERE related_sale_id=sale_id) IS DISTINCT FROM 100.02 OR
    EXISTS(SELECT 1 FROM public.cash_movements WHERE source_type='sale' AND source_id=sale_id) THEN
    RAISE EXCEPTION 'Ficha, deuda o caja incorrectas';
  END IF;
  SELECT distribution INTO saved FROM public.sales WHERE id=sale_id;
  IF saved#>'{participants,0,registered}' IS DISTINCT FROM 'true'::jsonb OR
    NOT EXISTS(SELECT 1 FROM public.sales WHERE id=sale_id AND customer_id=guest) THEN
    RAISE EXCEPTION 'La venta no quedó vinculada al cliente';
  END IF;
  -- A failed sale must roll back the new profile too.
  payload:=jsonb_set(payload,'{distribution,participants,0,id}',to_jsonb(invalid_guest::text));
  BEGIN
    PERFORM public.save_shared_sale('create',NULL,jsonb_set(payload,'{totalAmount}','999'));
    RAISE EXCEPTION 'Venta inválida aceptada' USING ERRCODE='XX000';
  EXCEPTION WHEN raise_exception THEN NULL; END;
  IF EXISTS(SELECT 1 FROM public.players WHERE id=invalid_guest) THEN RAISE EXCEPTION 'Ficha huérfana'; END IF;
  BEGIN
    PERFORM public.save_shared_sale('create',NULL,jsonb_set(payload,'{distribution,participants,0,name}','"Consumidor Final"'));
    RAISE EXCEPTION 'Consumidor Final aceptado' USING ERRCODE='XX000';
  EXCEPTION WHEN raise_exception THEN NULL; END;
  -- A guest ID cannot take over an existing profile.
  BEGIN
    PERFORM public.save_shared_sale('create',NULL,jsonb_set(payload,'{distribution,participants,0,id}',to_jsonb(guest::text)));
    RAISE EXCEPTION 'Colisión de cliente aceptada' USING ERRCODE='XX000';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  payload:=jsonb_set(payload,'{distribution,participants}',saved->'participants');
  payload:=jsonb_set(payload,'{customerType}','"registered"');
  payload:=jsonb_set(payload,'{customer,id}',to_jsonb(guest::text));
  PERFORM public.save_shared_sale('update',sale_id,payload);
  IF (SELECT count(*) FROM public.current_account_entries WHERE related_sale_id=sale_id)<>1 THEN
    RAISE EXCEPTION 'La edición duplicó la deuda';
  END IF;
END;
$test$;
ROLLBACK;
