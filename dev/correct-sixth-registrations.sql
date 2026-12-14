BEGIN ISOLATION LEVEL SERIALIZABLE;
SET LOCAL lock_timeout='10s';
SET LOCAL statement_timeout='45s';
SELECT pg_advisory_xact_lock(29120000);
SELECT pg_advisory_xact_lock(19160000);
CREATE TEMP TABLE correction_counts ON COMMIT DROP AS SELECT
 (SELECT count(*) FROM public.cash_movements) cash,
 (SELECT count(*) FROM public.stock_movements) stock,
 (SELECT count(*) FROM public.sales) sales,
 (SELECT count(*) FROM public.current_account_entries) entries;
DO $correction$
DECLARE
 target uuid := 'a0d6dcba-cb9a-47ea-9e31-9cc331fcf314';
 wrong_player uuid := '13c081f0-05dd-43eb-82fb-5ca0d90791ba';
 correct_player uuid := '4e8a427a-5917-4063-94ca-00d795c39352';
 target_sale uuid := '555a8d9f-4968-4196-a378-b583fa01293d';
 affected integer;
BEGIN
 PERFORM 1 FROM public.tournaments WHERE id=target AND registration_fee=35000 FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Tournament or price changed'; END IF;
 PERFORM 1 FROM public.players WHERE id IN (wrong_player,correct_player) ORDER BY id FOR UPDATE;
 PERFORM 1 FROM public.tournament_registrations WHERE tournament_id=target FOR UPDATE;
 PERFORM 1 FROM public.sales WHERE id=target_sale FOR UPDATE;
 PERFORM 1 FROM public.current_account_entries WHERE player_id IN (wrong_player,correct_player) FOR UPDATE;
 IF NOT EXISTS (SELECT 1 FROM public.tournaments t, jsonb_array_elements(t.pairs) p WHERE t.id=target
   AND p->>'player1Id'='25fb2cb7-2dd9-41dd-b9a6-cd11bed4b289' AND p->>'player2Id'=correct_player::text)
 OR NOT EXISTS (SELECT 1 FROM public.tournaments t, jsonb_array_elements(t.pairs) p WHERE t.id=target
   AND p->>'player1Id'='dcc8e8c7-7513-4e8f-9f02-c333b9fc63ef' AND p->>'player2Id'='f87e1f63-5990-4ee2-9078-bd3acb389f4d') THEN
   RAISE EXCEPTION 'Expected pairs changed';
 END IF;
 IF (SELECT count(*) FROM public.tournament_registrations WHERE tournament_id=target)<>24
 OR EXISTS(SELECT 1 FROM public.tournament_registrations WHERE tournament_id=target AND player_id=correct_player)
 OR NOT EXISTS(SELECT 1 FROM public.tournament_registrations WHERE tournament_id=target AND player_id=wrong_player AND sale_id=target_sale AND amount=35000)
 OR NOT EXISTS(SELECT 1 FROM public.sales WHERE id=target_sale AND customer_id=wrong_player AND payment_method='current_account' AND distribution IS NULL AND total_amount=35000)
 OR (SELECT count(*) FROM public.current_account_entries WHERE related_sale_id=target_sale)<>1
 OR NOT EXISTS(SELECT 1 FROM public.current_account_entries WHERE id='cba0dd27-3c24-468e-8e8e-a220e75ef33c' AND related_sale_id=target_sale AND player_id=wrong_player AND type='debit' AND amount=35000)
 OR EXISTS(SELECT 1 FROM public.current_account_entries WHERE player_id IN(wrong_player,correct_player) AND type='credit') THEN
   RAISE EXCEPTION 'Registration, sale or payments changed; review required';
 END IF;
 -- This authorization is scoped to the correction transaction.
 PERFORM set_config('request.jwt.claim.role','service_role',true);
 UPDATE public.players SET current_account_enabled=true WHERE id=correct_player AND NOT current_account_enabled;
 UPDATE public.sales s SET customer_id=p.id, customer_name=p.name, customer_email=p.email, customer_phone=p.phone
 FROM public.players p WHERE s.id=target_sale AND p.id=correct_player;
 GET DIAGNOSTICS affected=ROW_COUNT;
 IF affected<>1 THEN RAISE EXCEPTION 'Expected one corrected sale'; END IF;
 UPDATE public.current_account_entries SET player_id=correct_player
 WHERE id='cba0dd27-3c24-468e-8e8e-a220e75ef33c' AND player_id=wrong_player AND related_sale_id=target_sale;
 GET DIAGNOSTICS affected=ROW_COUNT;
 IF affected<>1 THEN RAISE EXCEPTION 'Expected one corrected debit'; END IF;
 UPDATE public.tournament_registrations r SET player_id=p.id,player_name=p.name
 FROM public.players p WHERE r.tournament_id=target AND r.player_id=wrong_player AND r.sale_id=target_sale AND p.id=correct_player;
 GET DIAGNOSTICS affected=ROW_COUNT;
 IF affected<>1 THEN RAISE EXCEPTION 'Expected one corrected registration'; END IF;
 IF EXISTS(
   (SELECT player_id FROM public.tournament_registrations WHERE tournament_id=target
    EXCEPT SELECT (p->>k)::uuid FROM public.tournaments t, jsonb_array_elements(t.pairs) p, unnest(ARRAY['player1Id','player2Id']) k WHERE t.id=target)
   UNION ALL
   (SELECT (p->>k)::uuid FROM public.tournaments t, jsonb_array_elements(t.pairs) p, unnest(ARRAY['player1Id','player2Id']) k WHERE t.id=target
    EXCEPT SELECT player_id FROM public.tournament_registrations WHERE tournament_id=target)
 ) THEN RAISE EXCEPTION 'Registrations must match every current participant'; END IF;
 IF EXISTS(SELECT 1 FROM public.tournament_registrations r LEFT JOIN public.sales s ON s.id=r.sale_id
   WHERE r.tournament_id=target AND (s.id IS NULL OR s.customer_id<>r.player_id OR s.total_amount<>r.amount
   OR (SELECT count(*) FROM public.current_account_entries e WHERE e.related_sale_id=r.sale_id AND e.player_id=r.player_id AND e.type='debit' AND e.amount=r.amount)<>1)) THEN
   RAISE EXCEPTION 'Registration, sale and debit must agree';
 END IF;
END $correction$;
SET CONSTRAINTS ALL IMMEDIATE;
DO $verify$ BEGIN
 IF EXISTS(SELECT 1 FROM correction_counts b WHERE b.cash<>(SELECT count(*) FROM public.cash_movements)
 OR b.stock<>(SELECT count(*) FROM public.stock_movements) OR b.sales<>(SELECT count(*) FROM public.sales)
 OR b.entries<>(SELECT count(*) FROM public.current_account_entries)) THEN
 RAISE EXCEPTION 'Correction must preserve cash, stock and operation counts'; END IF;
END $verify$;
COMMIT;
