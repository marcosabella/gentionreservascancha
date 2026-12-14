SELECT 'triggers' AS kind, jsonb_agg(jsonb_build_object('table',c.relname,'definition',pg_get_triggerdef(t.oid),'function',pg_get_functiondef(t.tgfoid))) AS detail
FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname IN ('sales','current_account_entries','tournament_registrations','players') AND NOT t.tgisinternal
UNION ALL
SELECT 'related_cash' AS kind, to_jsonb(c) AS detail FROM public.cash_movements c WHERE to_jsonb(c)::text LIKE '%555a8d9f-4968-4196-a378-b583fa01293d%'
UNION ALL
SELECT 'items' AS kind, to_jsonb(i) AS detail FROM public.sale_items i WHERE sale_id='555a8d9f-4968-4196-a378-b583fa01293d';
