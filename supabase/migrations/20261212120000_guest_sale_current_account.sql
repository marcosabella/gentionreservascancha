BEGIN;
-- Keep guest registration, stock, cash and debt in the existing sale transaction.
ALTER FUNCTION public.save_shared_sale(text,uuid,jsonb) RENAME TO save_shared_sale_before_guest_credit;
REVOKE ALL ON FUNCTION public.save_shared_sale_before_guest_credit(text,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.save_shared_sale(action text,target uuid DEFAULT NULL,payload jsonb DEFAULT '{}'::jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE person jsonb; people jsonb:='[]'; first_person jsonb; role_name text;
BEGIN
  SELECT role INTO role_name FROM public.user_profiles WHERE id=auth.uid() AND is_active;
  IF role_name IS NULL OR role_name NOT IN ('admin','employee') OR
    (role_name='employee' AND NOT public.employee_has_permission('sales.' || CASE action WHEN 'create' THEN 'create' ELSE 'edit' END)) THEN
    RAISE EXCEPTION 'Sin permiso para guardar ventas' USING ERRCODE='42501';
  END IF;
  IF action IS NULL OR action NOT IN ('create','update') THEN RAISE EXCEPTION 'Acción de venta inválida'; END IF;
  IF jsonb_typeof(payload#>'{distribution,participants}') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Revisá los participantes';
  END IF;
  FOR person IN SELECT * FROM jsonb_array_elements(payload#>'{distribution,participants}') LOOP
    IF person->'registered'='false'::jsonb AND person->>'paymentMethod'='current_account' THEN
      IF coalesce(trim(person->>'name'),'')='' OR lower(trim(person->>'name'))='consumidor final' THEN
        RAISE EXCEPTION 'Agregá un cliente con nombre para usar cuenta corriente';
      END IF;
      -- Never reuse or re-enable an existing player based on a guest-supplied ID.
      -- The credit authorization trigger continues to enforce players.credit.
      INSERT INTO public.players(id,name,email,phone,current_account_enabled)
        VALUES((person->>'id')::uuid,trim(person->>'name'),coalesce(person->>'email',''),coalesce(person->>'phone',''),true);
      person:=jsonb_set(person,'{registered}','true');
    END IF;
    people:=people || jsonb_build_array(person);
  END LOOP;
  first_person:=people->0;
  IF first_person->'registered'='true'::jsonb AND payload#>'{distribution,participants,0,registered}'='false'::jsonb THEN
    payload:=jsonb_set(payload,'{customerType}','"registered"');
    payload:=jsonb_set(payload,'{customer,id}',first_person->'id');
  END IF;
  payload:=jsonb_set(payload,'{distribution,participants}',people);
  RETURN public.save_shared_sale_before_guest_credit(action,target,payload);
END;
$$;
REVOKE ALL ON FUNCTION public.save_shared_sale(text,uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.save_shared_sale(text,uuid,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
