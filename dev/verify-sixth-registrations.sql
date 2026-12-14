SELECT r.player_name, r.amount, s.customer_name AS sale_customer, e.amount AS debit_amount,
 (SELECT count(*) FROM public.current_account_entries c WHERE c.player_id=r.player_id AND c.type='credit') AS player_credits,
 (SELECT count(*) FROM public.tournament_registrations WHERE tournament_id=r.tournament_id) AS tournament_registrations,
 (SELECT sum(amount) FROM public.tournament_registrations WHERE tournament_id=r.tournament_id) AS tournament_total
FROM public.tournament_registrations r JOIN public.sales s ON s.id=r.sale_id
JOIN public.current_account_entries e ON e.related_sale_id=r.sale_id AND e.player_id=r.player_id AND e.type='debit'
WHERE r.tournament_id='a0d6dcba-cb9a-47ea-9e31-9cc331fcf314'
 AND r.player_id IN ('25fb2cb7-2dd9-41dd-b9a6-cd11bed4b289','4e8a427a-5917-4063-94ca-00d795c39352','dcc8e8c7-7513-4e8f-9f02-c333b9fc63ef','f87e1f63-5990-4ee2-9078-bd3acb389f4d','13c081f0-05dd-43eb-82fb-5ca0d90791ba')
ORDER BY r.player_name;
