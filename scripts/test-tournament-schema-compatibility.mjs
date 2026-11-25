import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';

const compiled = buildSync({ entryPoints: ['src/services/tournamentData.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { isMissingTournamentBillingSchema, loadTournamentRows, saveTournamentRow } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`);
const missingRelation = { code: 'PGRST200', message: "Could not find a relationship between 'tournaments' and 'tournament_registrations' in the schema cache" };
const missingFee = { code: 'PGRST204', message: "Could not find the 'registration_fee' column of 'tournaments' in the schema cache" };
const denied = { code: '42501', message: 'permission denied for table tournaments' };
const row = { id: 't1', name: 'Torneo', is_active: true, pairs: [{ id: 'pair', player1Id: 'p1', player1Name: 'Ana' }], created_at: '2026-11-25' };
function client(responses) {
  const calls = [];
  const db = { calls, from(table) {
    const call = { table };
    calls.push(call);
    const next = () => { assert(responses.length, 'Unexpected extra request'); return Promise.resolve(responses.shift()); };
    const query = {
      select(value) { call.select = value; return query; },
      order() { return next(); },
      single() { return next(); },
      insert(value) { call.insert = value; return query; },
      update(value) { call.update = value; return query; },
      eq(column, value) { call.eq = [column, value]; return query; },
    };
    return query;
  } };
  return db;
}
assert(isMissingTournamentBillingSchema(missingRelation));
assert(isMissingTournamentBillingSchema(missingFee));
assert(!isMissingTournamentBillingSchema(denied));
assert(!isMissingTournamentBillingSchema({ code: 'PGRST200', message: "Missing relationship for 'other_table'" }));
let db = client([{ error: missingRelation }, { data: [row] }]);
let loaded = await loadTournamentRows(db);
assert.equal(loaded.billingAvailable, false);
assert.equal(loaded.data[0].id, 't1');
assert.equal(db.calls[1].select, '*');
db = client([{ data: [{ ...row, registration_fee: 1500, tournament_registrations: [] }] }]);
loaded = await loadTournamentRows(db);
assert.equal(loaded.billingAvailable, true);
assert.equal(db.calls.length, 1);
db = client([{ error: denied }]);
await assert.rejects(loadTournamentRows(db), error => error === denied);
assert.equal(db.calls.length, 1, 'Permission errors must not be hidden by a schema fallback');
db = client([{ error: missingFee }, { data: row }]);
const saved = await saveTournamentRow(db, { name: 'Torneo', registrationFee: 0, pairs: row.pairs }, row.id);
assert.equal(saved.pairs[0].player1Id, 'p1');
assert(!('registration_fee' in db.calls[1].update));
assert.deepEqual(db.calls[1].eq, ['id', 't1']);
db = client([{ error: missingRelation }, { data: row }]);
await saveTournamentRow(db, { name: 'Nuevo torneo', registrationFee: 0, pairs: [] });
assert(!('registration_fee' in db.calls[1].insert));
db = client([{ error: missingFee }]);
await assert.rejects(saveTournamentRow(db, { name: 'Torneo', registrationFee: 1500 }, row.id), /todavía no está habilitada/);
assert.equal(db.calls.length, 1, 'Never silently discard a requested registration fee');
db = client([{ error: denied }]);
await assert.rejects(saveTournamentRow(db, { name: 'Torneo' }, row.id), error => error === denied);
assert.equal(db.calls.length, 1, 'Never retry an ordinary write failure');
console.log('PASS: loading and saving with old/new tournament schemas; missing migration does not block synchronization, ordinary errors remain visible, fees are not discarded.');
