import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSync } from 'esbuild';
import { PGlite } from '../tmp/stock-test/node_modules/@electric-sql/pglite/dist/index.js';

const compiled = buildSync({ entryPoints: ['src/utils/tournamentRegistration.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { tournamentRegistrationPreview, buildTournamentRegistrationBatch } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`);
const playerId = n => `20000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const userId = n => `10000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const tournamentId = '30000000-0000-0000-0000-000000000001';
const players = [1, 2, 3, 4].map(n => ({ id: playerId(n), name: `Jugador ${n}`, email: '', phone: '', currentAccountEnabled: n !== 4 }));
const pair = (a, b) => ({ id: `pair${a}`, player1Id: playerId(a), player1Name: `Jugador ${a}`, ...(b ? { player2Id: playerId(b), player2Name: `Jugador ${b}` } : {}) });
const tournament = { id: tournamentId, name: 'Prueba torneo', isActive: false, pairs: [pair(1, 2)], zones: [], matches: [], playoffRounds: [], createdAt: '2026-11-25', registrationFee: 1500.25 };
const now = new Date('2026-11-26T01:00:00Z');
assert.equal(tournamentRegistrationPreview(tournament, players).pending.length, 2);
const batch = buildTournamentRegistrationBatch(tournament, players, now);
assert.equal(batch.sales.length, 2);
assert.equal(batch.entries.length, 2);
assert(batch.sales.every(sale => sale.type === 'direct' && sale.paymentMethod === 'current_account' && sale.date === '2026-11-25'));
assert.equal(new Set(batch.sales.map(sale => sale.id)).size, 2);
assert(batch.entries.every(entry => batch.sales.some(sale => sale.id === entry.relatedSaleId && sale.customer.id === entry.playerId)));
assert.equal(buildTournamentRegistrationBatch(batch.tournament, players, now).sales.length, 0, 'Repeat does not bill again');
assert.equal(buildTournamentRegistrationBatch({ ...batch.tournament, pairs: [pair(2, 1)] }, players, now).sales.length, 0, 'Changing partners does not bill again');
assert.equal(buildTournamentRegistrationBatch({ ...batch.tournament, registrationFee: 2000, pairs: [pair(1, 2), pair(3)] }, players, now).sales.length, 1);
assert.throws(() => buildTournamentRegistrationBatch({ ...tournament, pairs: [pair(1, 4)] }, players, now), /Habilitá/);
assert.throws(() => buildTournamentRegistrationBatch({ ...tournament, registrationFee: 0 }, players, now), /importe/);
assert.throws(() => buildTournamentRegistrationBatch({ ...tournament, registrationFee: 1.001 }, players, now), /importe/);
assert.equal(tournamentRegistrationPreview({ ...tournament, pairs: [pair(1, 2), pair(1)] }, players).pending.length, 2);

const db = new PGlite();
try {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY, email text, phone text, created_at timestamptz, last_sign_in_at timestamptz, raw_user_meta_data jsonb DEFAULT '{}', encrypted_password text);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'authenticated'::text $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}') $$;`);
  await db.exec(readFileSync('supabase/pura-vida-public-schema.sql', 'utf8'));
  for (const name of [
    '20261019120000_employee_permissions', '20261019160000_cash_management', '20261019170000_cash_management_controls',
    '20261019180000_cash_sales_atomic', '20261019190000_player_current_account', '20261019200000_secure_user_profiles',
    '20261022120000_cash_movement_details', '20261023120000_cash_movement_source_name', '20261023160000_cash_zero_player_payments',
    '20261026120000_shared_direct_sales', '20261026150000_booking_complimentary', '20261026170000_direct_sale_complimentary',
    '20261026180000_complimentary_reason_optional', '20261029120000_product_stock', '20261125120000_tournament_registrations',
  ]) {
    try { await db.exec(readFileSync(`supabase/migrations/${name}.sql`, 'utf8')); }
    catch (error) { throw new Error(`Migration ${name}: ${error.message}`); }
  }
  await db.exec(`INSERT INTO auth.users(id) SELECT ('10000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid FROM generate_series(1,3) n;
    INSERT INTO public.user_profiles(id,username,password_hash,role,is_active,permissions) VALUES
    ('${userId(1)}','Billing admin','unused','admin',true,'[]'),
    ('${userId(2)}','Billing employee','unused','employee',true,'["tournaments.view","tournaments.manage"]'),
    ('${userId(3)}','Billing player','unused','player',true,'[]');`);
  const login = async n => db.query("SELECT set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: userId(n), role: 'authenticated' })]);
  await login(1);
  for (const p of players) await db.query('INSERT INTO public.players(id,name,email,phone,current_account_enabled) VALUES($1,$2,$3,$4,$5)', [p.id, p.name, '', '', p.currentAccountEnabled]);
  await db.query('INSERT INTO public.tournaments(id,name,pairs,registration_fee) VALUES($1,$2,$3,$4)', [tournamentId, 'PURA VIDA', JSON.stringify(tournament.pairs), tournament.registrationFee]);
  const count = async table => Number((await db.query(`SELECT count(*) n FROM public.${table}`)).rows[0].n);
  const generate = async (ids = [playerId(1), playerId(2)], fee = 1500.25) => (await db.query('SELECT public.generate_tournament_registrations($1,$2::uuid[],$3::numeric) n', [tournamentId, ids, fee])).rows[0].n;
  assert.equal(await count('sales'), 0, 'Preparing a tournament must not bill anyone');
  await db.exec('GRANT USAGE ON SCHEMA auth TO authenticated; SET row_security=on; SET ROLE authenticated;');
  await login(2);
  await assert.rejects(generate(), /No tenés permiso/);
  await login(3);
  await assert.rejects(generate(), /No tenés permiso/);
  await login(1);
  await assert.rejects(generate([playerId(1)]), /lista de jugadores cambió/);
  await assert.rejects(generate(undefined, 2000), /importe/);
  assert.equal(await generate(), 2);
  assert.equal(await generate(), 0, 'Repeated request is idempotent');
  assert.equal(await count('sales'), 2);
  assert.equal(await count('current_account_entries'), 2);
  assert.equal(await count('cash_movements'), 0, 'Issuance is not a cash collection and requires no open cash session');
  assert.equal(await count('stock_movements'), 0, 'Inscription does not consume inventory');
  assert.equal((await db.query('SELECT sum(amount) n FROM public.current_account_entries')).rows[0].n, '3000.50');
  await db.query("SELECT public.cash_command('open','{\"amount\":0}')");
  await db.query("INSERT INTO public.current_account_entries(player_id,type,amount,description,date,time,payment_method) VALUES($1,'credit',500,'Pago inscripción',current_date,current_time,'cash')", [playerId(1)]);
  assert.equal(await count('sales'), 2, 'Collecting through the existing account flow does not create another sale');
  assert.equal((await db.query("SELECT sum(CASE WHEN type='debit' THEN -amount ELSE amount END) balance FROM public.current_account_entries WHERE player_id=$1", [playerId(1)])).rows[0].balance, '-1000.25');
  assert.equal(await count('cash_movements'), 1, 'Only the actual account payment enters cash');
  await db.exec('RESET ROLE');
  await db.query('UPDATE public.tournaments SET pairs=$1 WHERE id=$2', [JSON.stringify([pair(2, 1)]), tournamentId]);
  assert.equal(await generate(), 0, 'Partner change preserves issued inscriptions');
  await db.query('UPDATE public.tournaments SET pairs=$1,registration_fee=2000 WHERE id=$2', [JSON.stringify([pair(1, 2), pair(3, 4)]), tournamentId]);
  await assert.rejects(generate(players.map(p => p.id), 2000), /deshabilitada/);
  assert.equal(await count('sales'), 2, 'One disabled player rolls back the whole batch');
  assert.equal(await count('current_account_entries'), 3);
  await db.query('UPDATE public.players SET current_account_enabled=true WHERE id=$1', [playerId(4)]);
  await db.query('UPDATE public.user_profiles SET permissions=$1 WHERE id=$2', [JSON.stringify(['tournaments.view', 'tournaments.manage', 'sales.view', 'sales.create']), userId(2)]);
  await login(2);
  await db.exec('SET ROLE authenticated');
  assert.equal(await generate(players.map(p => p.id), 2000), 2, 'Permitted employee can issue only new players');
  await assert.rejects(db.query('DELETE FROM public.tournament_registrations'), /permission denied/);
  await db.exec('RESET ROLE');
  await login(1);
  const rows = (await db.query('SELECT * FROM public.tournament_registrations ORDER BY player_id')).rows;
  assert.deepEqual(rows.map(r => r.amount), ['1500.25', '1500.25', '2000.00', '2000.00'], 'Price changes never alter issued inscriptions');
  await db.query('DELETE FROM public.current_account_entries WHERE related_sale_id=$1', [rows[0].sale_id]);
  await db.query('DELETE FROM public.sales WHERE id=$1', [rows[0].sale_id]);
  assert.equal(await generate(players.map(p => p.id), 2000), 0, 'Deleted sale must not be silently issued again');
  assert.equal((await db.query('SELECT sale_id FROM public.tournament_registrations WHERE player_id=$1', [playerId(1)])).rows[0].sale_id, null);
  await assert.rejects(db.query('DELETE FROM public.tournaments WHERE id=$1', [tournamentId]), /foreign key/);
  await login(3);
  await db.exec('SET ROLE authenticated');
  assert.equal((await db.query('SELECT * FROM public.tournament_registrations')).rows.length, 0, 'Players cannot read financial issuance records');
  await db.exec('RESET ROLE');
  await login(1);
  await db.query('UPDATE public.tournaments SET name=$1,pairs=$2 WHERE id=$3', ['PADEL CENTER', JSON.stringify([pair(1, 2)]), tournamentId]);
  assert.equal(await generate([playerId(1), playerId(2)], 2000), 0, 'Removing players does not charge remaining players again');
  console.log('PASS: frontend batch and PostgreSQL: explicit issuance, one sale/debit per player, cents, permissions, idempotency, partner/price changes, atomic rollback, additions, no cash/stock movement, deletion safety and privacy.');
} finally {
  await db.close();
}
