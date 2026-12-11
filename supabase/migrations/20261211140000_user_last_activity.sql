BEGIN;

-- Do not infer activity from a previous login or token refresh.
ALTER TABLE public.user_profiles ADD COLUMN last_active_at timestamptz;

CREATE FUNCTION public.record_user_activity() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.user_profiles WHERE id=auth.uid() AND is_active) THEN
    RAISE EXCEPTION 'Sesión activa requerida' USING ERRCODE='42501';
  END IF;
  UPDATE public.user_profiles SET last_active_at=clock_timestamp()
    WHERE id=auth.uid() AND is_active
      AND (last_active_at IS NULL OR last_active_at<=clock_timestamp()-interval '1 minute');
END;
$$;
REVOKE ALL ON FUNCTION public.record_user_activity() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_user_activity() TO authenticated;
SELECT pg_notify('pgrst','reload schema');
COMMIT;
