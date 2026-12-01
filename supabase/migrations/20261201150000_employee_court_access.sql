-- Apply and test locally. Production requires an explicit release request.
BEGIN;
ALTER TABLE public.user_profiles ADD COLUMN court_ids uuid[] DEFAULT NULL;
ALTER TABLE public.user_profiles ADD CONSTRAINT user_profiles_court_ids_no_nulls
  CHECK (court_ids IS NULL OR array_position(court_ids,NULL) IS NULL);
COMMENT ON COLUMN public.user_profiles.court_ids IS 'Employee court scope: NULL = all courts, empty array = no courts. Admins and players ignore this field.';
GRANT SELECT (court_ids) ON public.user_profiles TO authenticated;

CREATE FUNCTION public.employee_can_access_court(target uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT coalesce((SELECT CASE WHEN p.role='employee'
    THEN p.is_active AND (p.court_ids IS NULL OR coalesce(target=ANY(p.court_ids),false)) ELSE true END
    FROM public.user_profiles p WHERE p.id=auth.uid()),true);
$$;
CREATE FUNCTION public.employee_can_access_booking(target uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT CASE WHEN EXISTS(SELECT 1 FROM public.user_profiles WHERE id=auth.uid() AND role='employee')
    THEN EXISTS(SELECT 1 FROM public.bookings b WHERE b.id=target AND public.employee_can_access_court(b.court_id))
    ELSE true END;
$$;
REVOKE ALL ON FUNCTION public.employee_can_access_court(uuid),public.employee_can_access_booking(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.employee_can_access_court(uuid),public.employee_can_access_booking(uuid) TO authenticated,service_role;

-- RLS keeps the assignment in effect for existing sessions and direct REST reads.
CREATE POLICY employee_court_scope ON public.courts AS RESTRICTIVE FOR ALL TO authenticated
  USING(public.employee_can_access_court(id)) WITH CHECK(public.employee_can_access_court(id));
CREATE POLICY employee_court_scope ON public.bookings AS RESTRICTIVE FOR ALL TO authenticated
  USING(public.employee_can_access_court(court_id)) WITH CHECK(public.employee_can_access_court(court_id));
CREATE POLICY employee_court_scope ON public.recurring_bookings AS RESTRICTIVE FOR ALL TO authenticated
  USING(public.employee_can_access_court(court_id)) WITH CHECK(public.employee_can_access_court(court_id));
CREATE POLICY employee_court_scope ON public.court_unavailabilities AS RESTRICTIVE FOR ALL TO authenticated
  USING(public.employee_can_access_court(court_id)) WITH CHECK(public.employee_can_access_court(court_id));
CREATE POLICY employee_court_scope ON public.booking_players AS RESTRICTIVE FOR ALL TO authenticated
  USING(public.employee_can_access_booking(booking_id)) WITH CHECK(public.employee_can_access_booking(booking_id));
CREATE POLICY employee_court_scope ON public.booking_consumptions AS RESTRICTIVE FOR ALL TO authenticated
  USING(public.employee_can_access_booking(booking_id)) WITH CHECK(public.employee_can_access_booking(booking_id));
CREATE POLICY employee_court_scope ON public.sales AS RESTRICTIVE FOR ALL TO authenticated
  USING(booking_id IS NULL OR public.employee_can_access_booking(booking_id))
  WITH CHECK(booking_id IS NULL OR public.employee_can_access_booking(booking_id));
CREATE POLICY employee_court_scope ON public.current_account_entries AS RESTRICTIVE FOR ALL TO authenticated
  USING(related_booking_id IS NULL OR public.employee_can_access_booking(related_booking_id))
  WITH CHECK(related_booking_id IS NULL OR public.employee_can_access_booking(related_booking_id));
CREATE FUNCTION public.employee_can_access_sale(target uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT CASE WHEN EXISTS(SELECT 1 FROM public.user_profiles WHERE id=auth.uid() AND role='employee')
    THEN EXISTS(SELECT 1 FROM public.sales s WHERE s.id=target AND (s.booking_id IS NULL OR public.employee_can_access_booking(s.booking_id)))
    ELSE true END;
$$;
REVOKE ALL ON FUNCTION public.employee_can_access_sale(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.employee_can_access_sale(uuid) TO authenticated,service_role;
CREATE POLICY employee_court_scope ON public.sale_items AS RESTRICTIVE FOR ALL TO authenticated
  USING(public.employee_can_access_sale(sale_id)) WITH CHECK(public.employee_can_access_sale(sale_id));

-- SECURITY DEFINER mutation functions bypass RLS. Guard their actual writes too,
-- checking both the original court and any destination court of a transfer.
CREATE FUNCTION public.guard_employee_court_scope() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE row_data jsonb; target_court uuid; target_booking uuid; target_sale uuid; i integer;
BEGIN
  IF EXISTS(SELECT 1 FROM public.user_profiles WHERE id=auth.uid() AND role='employee') THEN
    FOR i IN 1..2 LOOP
      IF i=1 AND TG_OP<>'INSERT' THEN row_data:=to_jsonb(OLD);
      ELSIF i=2 AND TG_OP<>'DELETE' THEN row_data:=to_jsonb(NEW);
      ELSE CONTINUE; END IF;
      IF TG_TABLE_NAME IN ('courts','bookings','recurring_bookings','court_unavailabilities') THEN
        target_court:=(row_data->>CASE WHEN TG_TABLE_NAME='courts' THEN 'id' ELSE 'court_id' END)::uuid;
        IF NOT public.employee_can_access_court(target_court) THEN
          RAISE EXCEPTION 'No tenés acceso a las reservas de esta cancha' USING ERRCODE='42501';
        END IF;
        IF TG_TABLE_NAME='bookings' AND row_data->>'recurring_booking_id' IS NOT NULL AND NOT EXISTS(
          SELECT 1 FROM public.recurring_bookings r WHERE r.id=(row_data->>'recurring_booking_id')::uuid
            AND r.court_id=target_court AND public.employee_can_access_court(r.court_id)) THEN
          RAISE EXCEPTION 'El turno fijo no corresponde a una cancha asignada' USING ERRCODE='42501';
        END IF;
      ELSE
        target_booking:=nullif(row_data->>CASE WHEN TG_TABLE_NAME='current_account_entries' THEN 'related_booking_id' ELSE 'booking_id' END,'')::uuid;
        -- Cascading child deletes run after their already-checked parent is gone.
        IF target_booking IS NOT NULL AND NOT (TG_OP='DELETE' AND NOT EXISTS(SELECT 1 FROM public.bookings WHERE id=target_booking))
          AND NOT public.employee_can_access_booking(target_booking) THEN
          RAISE EXCEPTION 'No tenés acceso a las reservas de esta cancha' USING ERRCODE='42501';
        END IF;
        target_sale:=nullif(row_data->>CASE WHEN TG_TABLE_NAME='current_account_entries' THEN 'related_sale_id' ELSE 'sale_id' END,'')::uuid;
        IF target_sale IS NOT NULL AND NOT (TG_OP='DELETE' AND NOT EXISTS(SELECT 1 FROM public.sales WHERE id=target_sale))
          AND NOT public.employee_can_access_sale(target_sale) THEN
          RAISE EXCEPTION 'No tenés acceso a la venta de esta reserva' USING ERRCODE='42501';
        END IF;
      END IF;
    END LOOP;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_employee_court_scope() FROM PUBLIC,anon,authenticated;
DO $guards$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['courts','bookings','recurring_bookings','court_unavailabilities','booking_players','booking_consumptions','sales','sale_items','current_account_entries'] LOOP
    EXECUTE format('CREATE TRIGGER employee_court_scope_guard BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_employee_court_scope()',t);
  END LOOP;
END $guards$;

CREATE FUNCTION public.validate_employee_court_assignment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP='UPDATE' AND NEW.court_ids IS NOT DISTINCT FROM OLD.court_ids THEN RETURN NEW; END IF;
  IF auth.uid() IS NOT NULL AND NOT public.app_is_active_admin() AND coalesce(auth.role(),'')<>'service_role' THEN
    RAISE EXCEPTION 'Solo el administrador puede asignar canchas' USING ERRCODE='42501';
  END IF;
  IF NEW.role<>'employee' THEN NEW.court_ids:=NULL; END IF;
  IF NEW.court_ids IS NOT NULL AND EXISTS(SELECT 1 FROM unnest(NEW.court_ids) selected(id)
    WHERE NOT EXISTS(SELECT 1 FROM public.courts c WHERE c.id=selected.id)) THEN
    RAISE EXCEPTION 'Alguna de las canchas seleccionadas ya no existe' USING ERRCODE='23503';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.validate_employee_court_assignment() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER validate_employee_court_assignment BEFORE INSERT OR UPDATE OF court_ids,role ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.validate_employee_court_assignment();

-- Reports deliberately bypass module RLS. Filter their reservation data by the
-- current database assignment, including occupancy and player booking dates.
ALTER FUNCTION public.management_report_data(date,date) RENAME TO court_scope_base_management_report_data;
REVOKE ALL ON FUNCTION public.court_scope_base_management_report_data(date,date) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.management_report_data(date_from date,date_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; key text; filtered jsonb;
BEGIN
  result:=public.court_scope_base_management_report_data(date_from,date_to);
  IF EXISTS(SELECT 1 FROM public.user_profiles WHERE id=auth.uid() AND role='employee' AND court_ids IS NOT NULL) THEN
    FOREACH key IN ARRAY ARRAY['courts','bookings','blocks','recurring'] LOOP
      SELECT coalesce(jsonb_agg(item),'[]'::jsonb) INTO filtered FROM jsonb_array_elements(result->key) item
        WHERE public.employee_can_access_court((item->>CASE WHEN key='courts' THEN 'id' ELSE 'courtId' END)::uuid);
      result:=jsonb_set(result,ARRAY[key],filtered);
    END LOOP;
    SELECT coalesce(jsonb_agg(jsonb_set(item,'{lastBooking}',coalesce(to_jsonb((SELECT max(b.date)
      FROM public.bookings b JOIN public.booking_players bp ON bp.booking_id=b.id
      WHERE bp.player_id=(item->>'id')::uuid AND b.status<>'cancelled'
        AND b.date<=least(date_to,(now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date)
        AND public.employee_can_access_court(b.court_id))),'null'::jsonb))),'[]'::jsonb)
      INTO filtered FROM jsonb_array_elements(result->'players') item;
    result:=jsonb_set(result,'{players}',filtered);
  END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.management_report_data(date,date) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.management_report_data(date,date) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
