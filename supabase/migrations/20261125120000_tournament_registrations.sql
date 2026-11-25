BEGIN;

ALTER TABLE public.tournaments ADD COLUMN registration_fee numeric(14,2) NOT NULL DEFAULT 0 CHECK (registration_fee >= 0);

-- Keep the issuance record even if its sale is removed: retries must never recreate a charge silently.
CREATE TABLE public.tournament_registrations (
  tournament_id uuid NOT NULL REFERENCES public.tournaments(id) ON DELETE RESTRICT,
  player_id uuid NOT NULL REFERENCES public.players(id) ON DELETE RESTRICT,
  player_name text NOT NULL,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  sale_id uuid UNIQUE REFERENCES public.sales(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tournament_id, player_id)
);
ALTER TABLE public.tournament_registrations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tournament_registrations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.tournament_registrations TO authenticated;
GRANT ALL ON public.tournament_registrations TO service_role;
CREATE POLICY tournament_registrations_read ON public.tournament_registrations FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.user_profiles WHERE id=auth.uid() AND is_active
    AND (role='admin' OR (role='employee' AND public.employee_has_permission('tournaments.manage')))));

CREATE FUNCTION public.generate_tournament_registrations(target uuid, expected_players uuid[], expected_fee numeric)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t public.tournaments; role_name text; ids uuid[]; pending uuid[]; player public.players;
  result integer:=0; sale_uuid uuid; description text;
  local_now timestamp := timezone('America/Argentina/Buenos_Aires',now());
BEGIN
  SELECT role INTO role_name FROM public.user_profiles WHERE id=auth.uid() AND is_active;
  IF role_name IS NULL OR role_name NOT IN ('admin','employee') OR (role_name='employee' AND
    (NOT public.employee_has_permission('tournaments.manage') OR NOT public.employee_has_permission('sales.create'))) THEN
    RAISE EXCEPTION 'No tenés permiso para generar inscripciones y ventas' USING ERRCODE='42501';
  END IF;
  -- Match the existing inventory/cash lock order before taking source row locks.
  PERFORM pg_advisory_xact_lock(29120000);
  PERFORM pg_advisory_xact_lock(19160000);
  SELECT * INTO t FROM public.tournaments WHERE id=target FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'El torneo no existe'; END IF;
  IF t.registration_fee <= 0 OR expected_fee IS DISTINCT FROM t.registration_fee THEN
    RAISE EXCEPTION 'Revisá el importe de inscripción antes de generar';
  END IF;
  SELECT array_agg(DISTINCT id ORDER BY id) INTO ids FROM (
    SELECT nullif(p->>'player1Id','')::uuid AS id FROM jsonb_array_elements(t.pairs) p
    UNION SELECT nullif(p->>'player2Id','')::uuid FROM jsonb_array_elements(t.pairs) p
  ) participants WHERE id IS NOT NULL;
  IF coalesce(cardinality(ids),0)=0 THEN RAISE EXCEPTION 'El torneo no tiene jugadores'; END IF;
  IF ids IS DISTINCT FROM (SELECT array_agg(DISTINCT id ORDER BY id) FROM unnest(expected_players) id) THEN
    RAISE EXCEPTION 'La lista de jugadores cambió. Revisá las inscripciones nuevamente';
  END IF;
  SELECT array_agg(id ORDER BY id) INTO pending FROM unnest(ids) id
    WHERE NOT EXISTS (SELECT 1 FROM public.tournament_registrations r WHERE r.tournament_id=target AND r.player_id=id);
  -- Validate and lock all authorizations first; one failure rolls back the whole batch.
  FOR player IN SELECT p.* FROM public.players p WHERE p.id=ANY(pending) ORDER BY p.id FOR SHARE LOOP
    IF NOT player.current_account_enabled THEN
      RAISE EXCEPTION 'Cuenta corriente deshabilitada para %. Habilitala antes de generar',player.name;
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM public.players WHERE id=ANY(pending)) <> coalesce(cardinality(pending),0) THEN
    RAISE EXCEPTION 'Hay jugadores que ya no están registrados';
  END IF;
  description := 'Inscripción al torneo ' || t.name;
  FOR player IN SELECT p.* FROM public.players p WHERE p.id=ANY(pending) ORDER BY p.id LOOP
    INSERT INTO public.sales(type,date,time,customer_type,customer_id,customer_name,customer_email,customer_phone,total_amount,payment_method,notes)
      VALUES('direct',local_now::date,local_now::time,'registered',player.id,player.name,player.email,player.phone,t.registration_fee,'current_account',description)
      RETURNING id INTO sale_uuid;
    INSERT INTO public.sale_items(sale_id,consumable_id,name,price,quantity,subtotal)
      VALUES(sale_uuid,'tournament-registration:' || target::text,description,t.registration_fee,1,t.registration_fee);
    INSERT INTO public.current_account_entries(player_id,type,amount,description,date,time,related_sale_id)
      VALUES(player.id,'debit',t.registration_fee,description,local_now::date,local_now::time,sale_uuid);
    INSERT INTO public.tournament_registrations(tournament_id,player_id,player_name,amount,sale_id)
      VALUES(target,player.id,player.name,t.registration_fee,sale_uuid);
    result:=result+1;
  END LOOP;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.generate_tournament_registrations(uuid,uuid[],numeric) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.generate_tournament_registrations(uuid,uuid[],numeric) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
