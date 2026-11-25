import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

// This integration test is pinned to the isolated local API; never accept remote URLs.
const config = JSON.parse(execFileSync('supabase', ['status', '--workdir', 'dev/pura-vida.local', '--output', 'json'], {
  encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
}));
assert.equal(config.API_URL, 'http://127.0.0.1:56000', 'Only use the isolated local database');
const service = createClient(config.API_URL, config.SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const client = createClient(config.API_URL, config.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const run = randomUUID().slice(0, 8), players = [], tournaments = [], sales = [];
let user;
async function ok(query) {
  const result = await query;
  if (result.error) throw new Error(result.error.message);
  return result.data;
}
try {
  const password = randomUUID() + 'aA1!';
  ({ user } = await ok(service.auth.admin.createUser({ email: `tournament_billing_${run}@example.invalid`, password, email_confirm: true })));
  await ok(service.from('user_profiles').insert({ id: user.id, username: `tournament_billing_${run}`, password_hash: 'unused', role: 'admin', is_active: true }));
  await ok(client.auth.signInWithPassword({ email: user.email, password }));
  for (const name of ['PURA VIDA', 'PADEL CENTER']) {
    const player = await ok(service.from('players').insert({ name: `${name} inscripción ${run}`, email: '', phone: '', current_account_enabled: true }).select().single());
    players.push(player.id);
    const tournament = await ok(client.from('tournaments').insert({ name: `${name} torneo ${run}`, registration_fee: 1500.25,
      pairs: [{ id: randomUUID(), player1Id: player.id, player1Name: player.name }] }).select('*, tournament_registrations(*)').single());
    tournaments.push(tournament.id);
    assert.deepEqual(tournament.tournament_registrations, []);
    const params = { target: tournament.id, expected_players: [player.id], expected_fee: 1500.25 };
    const simultaneous = await Promise.all([ok(client.rpc('generate_tournament_registrations', params)), ok(client.rpc('generate_tournament_registrations', params))]);
    assert.deepEqual(simultaneous.sort(), [0, 1], 'Simultaneous requests must issue only once');
    assert.equal(await ok(client.rpc('generate_tournament_registrations', params)), 0);
    const loaded = await ok(client.from('tournaments').select('*, tournament_registrations(*)').eq('id', tournament.id).single());
    assert.equal(loaded.tournament_registrations.length, 1);
    const registration = loaded.tournament_registrations[0];
    sales.push(registration.sale_id);
    const sale = await ok(client.from('sales').select('*, sale_items(*)').eq('id', registration.sale_id).single());
    assert.equal(sale.type, 'direct');
    assert.equal(sale.payment_method, 'current_account');
    assert.equal(Number(sale.total_amount), 1500.25);
    assert.equal(sale.sale_items.length, 1);
    assert.equal(sale.sale_items[0].name, `Inscripción al torneo ${tournament.name}`);
    const entries = await ok(client.from('current_account_entries').select('*').eq('related_sale_id', sale.id));
    assert.equal(entries.length, 1);
    assert.equal(entries[0].player_id, player.id);
    assert.equal(Number(entries[0].amount), 1500.25);
    assert.equal(entries[0].type, 'debit');
  }
  console.log('PASS: local API for both complex names: tournament relation, issuance RPC, direct sale, debt, decimals and duplicate prevention.');
} finally {
  if (tournaments.length) await ok(service.from('tournament_registrations').delete().in('tournament_id', tournaments));
  if (players.length) await ok(service.from('current_account_entries').delete().in('player_id', players));
  if (sales.length) await ok(service.from('sales').delete().in('id', sales));
  if (tournaments.length) await ok(service.from('tournaments').delete().in('id', tournaments));
  if (players.length) await ok(service.from('players').delete().in('id', players));
  if (user) {
    await ok(service.from('user_profiles').delete().eq('id', user.id));
    await ok(service.auth.admin.deleteUser(user.id));
  }
}
