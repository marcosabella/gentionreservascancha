BEGIN;

-- Fetch one recipient's message, even outside the current feed page.
-- Fetching the message alone does not register a read.
CREATE FUNCTION public.player_announcement_detail(target uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE item jsonb;
BEGIN
  SELECT jsonb_build_object('id',n.id,'title',n.title,'body',n.body,'created_at',n.created_at,'read_at',r.read_at)
    INTO item FROM public.player_announcements n
    JOIN public.player_announcement_recipients r ON r.announcement_id=n.id
    JOIN public.user_profiles p ON p.id=r.user_id AND p.player_id=r.player_id
    WHERE n.id=target AND p.id=auth.uid() AND p.is_active AND p.role='player';
  IF item IS NULL THEN RAISE EXCEPTION 'Notificación no disponible' USING ERRCODE='42501'; END IF;
  RETURN item;
END;
$$;
REVOKE ALL ON FUNCTION public.player_announcement_detail(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.player_announcement_detail(uuid) TO authenticated;
SELECT pg_notify('pgrst','reload schema');
COMMIT;
