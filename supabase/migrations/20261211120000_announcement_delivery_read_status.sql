BEGIN;

-- Retain the recipient identity even after the push subscription/queue is removed.
LOCK TABLE public.booking_push_deliveries IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE public.player_announcement_push_history ADD COLUMN player_id uuid;
UPDATE public.player_announcement_push_history h SET player_id=u.player_id
FROM public.booking_push_deliveries d
JOIN public.booking_push_subscriptions s ON s.id=d.subscription_id
JOIN public.user_profiles u ON u.id=s.user_id
WHERE h.id=d.id;

CREATE OR REPLACE FUNCTION public.capture_announcement_push_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE row_data public.booking_push_deliveries; recipient_name text; recipient_id uuid;
BEGIN
  IF TG_OP='DELETE' THEN row_data := OLD; ELSE row_data := NEW; END IF;
  IF row_data.delivery_type <> 'announcement' THEN
    IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.player_announcements WHERE id=row_data.announcement_id) THEN RETURN OLD; END IF;
  SELECT p.name,p.id INTO recipient_name,recipient_id FROM public.booking_push_subscriptions s
    JOIN public.user_profiles u ON u.id=s.user_id JOIN public.players p ON p.id=u.player_id
    WHERE s.id=row_data.subscription_id;
  IF TG_OP='DELETE' AND row_data.state IN ('queued','sending') THEN
    row_data.state := 'failed'; row_data.last_status := coalesce(row_data.last_status,409); row_data.finished_at := clock_timestamp();
  END IF;
  INSERT INTO public.player_announcement_push_history(id,announcement_id,player_name,player_id,state,attempts,last_status,next_attempt_at,created_at,finished_at)
    VALUES(row_data.id,row_data.announcement_id,coalesce(recipient_name,'Jugador no disponible'),recipient_id,row_data.state,row_data.attempts,row_data.last_status,row_data.next_attempt_at,row_data.created_at,row_data.finished_at)
    ON CONFLICT(id) DO UPDATE SET state=excluded.state,attempts=excluded.attempts,last_status=excluded.last_status,
      next_attempt_at=excluded.next_attempt_at,finished_at=excluded.finished_at,updated_at=clock_timestamp(),
      player_id=coalesce(public.player_announcement_push_history.player_id,excluded.player_id);
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_player_announcement_deliveries(target uuid,before_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE items jsonb;
BEGIN
  IF NOT public.app_is_active_admin() THEN RAISE EXCEPTION 'Solo administradores' USING ERRCODE='42501'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.id),'[]'::jsonb) INTO items FROM (
    SELECT h.id,h.player_name,h.state,h.attempts,h.last_status,h.next_attempt_at,h.created_at,h.finished_at,
      reading.read_at,reading.recipients>0 AS reader_tracked
    FROM public.player_announcement_push_history h
    CROSS JOIN LATERAL (SELECT min(r.read_at) AS read_at,count(*) AS recipients
      FROM public.player_announcement_recipients r WHERE r.announcement_id=h.announcement_id AND r.player_id=h.player_id) reading
    WHERE h.announcement_id=target AND (before_id IS NULL OR h.id>before_id)
    ORDER BY h.id LIMIT 31
  ) x;
  RETURN items;
END;
$$;
REVOKE ALL ON FUNCTION public.capture_announcement_push_history(),public.admin_player_announcement_deliveries(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_player_announcement_deliveries(uuid,uuid) TO authenticated;
SELECT pg_notify('pgrst','reload schema');
COMMIT;
