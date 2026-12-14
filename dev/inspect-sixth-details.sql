SELECT jsonb_build_object(
 'registrations', (SELECT jsonb_agg(to_jsonb(r)) FROM public.tournament_registrations r WHERE tournament_id='a0d6dcba-cb9a-47ea-9e31-9cc331fcf314'),
 'players', (SELECT jsonb_agg(jsonb_build_object('id',id,'name',name,'current_account_enabled',current_account_enabled)) FROM public.players WHERE name ILIKE '%peralta%' OR name ILIKE '%mateo%romero%' OR name ILIKE '%rustichelli%' OR name ILIKE '%campos%'),
 'sales', (SELECT jsonb_agg(to_jsonb(s)) FROM public.sales s WHERE id IN (SELECT sale_id FROM public.tournament_registrations WHERE tournament_id='a0d6dcba-cb9a-47ea-9e31-9cc331fcf314') OR notes ILIKE '%6TA CABALLEROS%'),
 'entries', (SELECT jsonb_agg(to_jsonb(e)) FROM public.current_account_entries e WHERE player_id IN (SELECT id FROM public.players WHERE name ILIKE '%peralta%' OR name ILIKE '%mateo%romero%' OR name ILIKE '%rustichelli%' OR name ILIKE '%campos%'))
) AS audit;
