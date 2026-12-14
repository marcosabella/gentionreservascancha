SELECT id, name, registration_fee, pairs FROM public.tournaments
WHERE name ILIKE '%6%' OR name ILIKE '%sexta%';
