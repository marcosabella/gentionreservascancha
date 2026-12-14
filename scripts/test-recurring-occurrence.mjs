import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

const responses = [];
const filters = [];
globalThis.recurringTestSupabase = { from(table) {
  assert.equal(table, 'bookings');
  const query = {
    select() { return query; },
    eq(field, value) { filters.push([field, value]); return query; },
    in(field, values) { assert.equal(field, 'status'); assert(!values.includes('cancelled')); return query; },
    order() { assert(responses.length, 'Unexpected database read'); return Promise.resolve(responses.shift()); }
  };
  return query;
} };
const output = await build({
  entryPoints: ['src/services/supabaseService.ts'], bundle: true, write: false,
  platform: 'node', format: 'cjs', define: { 'import.meta.env': '{}' },
  plugins: [{ name: 'local-database', setup(builder) {
    builder.onLoad({ filter: /[\\/]lib[\\/]supabase\.ts$/ }, () => ({
      contents: 'export const supabase = globalThis.recurringTestSupabase; export const isSupabaseConfigured = true;', loader: 'ts'
    }));
  } }]
});
const module = { exports: {} };
new Function('require', 'module', 'exports', output.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
const { bookingsService } = module.exports;
const row = {
  id: 'saved', court_id: 'court', court_name: 'Cancha 1', date: '2026-12-14',
  start_time: '19:30:00', end_time: '21:00:00', total_price: 1000,
  status: 'confirmed', is_recurring: true, recurring_booking_id: 'fixed', created_at: '2026-12-14',
  booking_players: [{ player_id: 'alexis', player_name: 'Alexis Gonzalez', is_organizer: true }],
  booking_consumptions: [{ id: 'drink', consumable_id: 'water', name: 'Agua', price: 300, quantity: 2 }]
};
const draft = { courtId: 'court', date: row.date, startTime: '19:30', endTime: '21:00', isRecurring: true, recurringBookingId: 'fixed' };
let creates = 0;
bookingsService.create = async () => { creates++; return 'saved'; };
bookingsService.getById = async () => ({ id: 'saved', players: [{ id: 'alexis' }], consumptions: [] });

responses.push({ data: [row], error: null });
const existing = await bookingsService.ensureRecurringOccurrence(draft);
assert.equal(creates, 0);
assert.equal(existing.players[0].name, 'Alexis Gonzalez');
assert.equal(existing.consumptions[0].quantity, 2, 'Existing consumption is preserved');
assert(filters.some(([field, value]) => field === 'date' && value === draft.date));

responses.push({ data: [], error: null });
const [first, second] = await Promise.all([
  bookingsService.ensureRecurringOccurrence(draft),
  bookingsService.ensureRecurringOccurrence({ ...draft, startTime: '19:30:00', endTime: '21:00:00' })
]);
assert.equal(creates, 1, 'Background generation and click share the same in-flight creation');
assert.equal(first, second);
assert.equal(first.id, 'saved');

responses.push({ data: [row, { ...row, id: 'completed', status: 'completed' }], error: null });
assert.equal((await bookingsService.ensureRecurringOccurrence(draft)).id, 'completed');

bookingsService.create = async () => { throw new Error('duplicate'); };
responses.push({ data: [], error: null }, { data: [row], error: null });
assert.equal((await bookingsService.ensureRecurringOccurrence(draft)).id, row.id, 'A concurrent save is reused after a conflict');

responses.push({ data: [], error: null }, { data: [], error: null });
await assert.rejects(bookingsService.ensureRecurringOccurrence(draft), /duplicate/);
responses.push({ data: [row], error: null });
assert.equal((await bookingsService.ensureRecurringOccurrence(draft)).id, row.id, 'A failed attempt does not remain cached');
assert.equal(responses.length, 0);
delete globalThis.recurringTestSupabase;
console.log('PASS: existing occurrence and consumption preserved, missing occurrence saved once, completed preference, concurrent conflict reuse and retry. No remote database accessed.');
