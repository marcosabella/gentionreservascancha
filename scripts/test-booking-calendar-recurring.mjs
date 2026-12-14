import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { JSDOM } from '../tmp/tournament-ui.local/node_modules/jsdom/lib/api.js';

const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { default: React, act } = await import('react');
const { createRoot } = await import('react-dom/client');
const output = await build({
  entryPoints: ['src/components/BookingCalendar.tsx', 'src/utils/timeSlots.ts', 'src/utils/date.ts'],
  outdir: 'unused', bundle: true, write: false, platform: 'node', format: 'cjs',
  jsx: 'automatic', external: ['react', 'react/jsx-runtime'], define: { 'import.meta.env': '{}' }
});
const modules = output.outputFiles.map(file => {
  const module = { exports: {} };
  new Function('require', 'module', 'exports', file.text)(createRequire(import.meta.url), module, module.exports);
  return module.exports;
});
const [{ default: Calendar }, { generateTimeSlots }, { getArgentinaDateString }] = modules;
const today = getArgentinaDateString();
const court = { id: 'court', name: 'Cancha 1', startTime: '18:00', endTime: '22:30', pricePerTurn: 1000, features: [] };
const recurring = {
  id: 'fixed', courtId: court.id, courtName: court.name, playerId: 'alexis', playerName: 'Alexis Gonzalez',
  dayOfWeek: new Date(today + 'T00:00:00').getDay(), startTime: '19:30:00', endTime: '21:00:00',
  isActive: true, skipDates: [], createdAt: today
};
const root = createRoot(document.getElementById('root'));
const log = console.log;
console.log = () => {};
const props = {
  courts: [court], bookings: [], recurringBookings: [recurring], courtUnavailabilities: [],
  onNewBooking: () => assert.fail('An occupied slot must not create a new booking'),
  onBookingClick: () => {}, onBookingEdit: () => {}, onBookingClose: () => {},
  onResolveRecurringBooking: async () => assert.fail('Unexpected recurring resolution')
};
const render = async overrides => {
  await act(async () => root.unmount());
  const nextRoot = createRoot(document.getElementById('root'));
  await act(async () => nextRoot.render(React.createElement(Calendar, { ...props, ...overrides })));
  return nextRoot;
};
const slot = () => [...document.querySelectorAll('section div[class]')].find(e => e.className.includes('h-[152px]') && e.textContent.includes('19:30'));
const click = async element => { assert(element); await act(async () => element.click()); };
let activeRoot = root;
try {
  const slots = (fixed = recurring, bookings = []) => generateTimeSlots(bookings, [fixed], [], court.id, today, court.startTime, court.endTime);
  assert.equal(slots().find(s => s.time === '19:30').recurringBookingId, recurring.id);
  assert.equal(slots({ ...recurring, startTime: '19:00:00' }).find(s => s.time === '18:00').recurringBookingId, recurring.id, 'Overlapping slots retain the same fixed turn');
  assert.equal(slots({ ...recurring, skipDates: [today] }).find(s => s.time === '19:30').available, true);
  assert.equal(slots({ ...recurring, isActive: false }).find(s => s.time === '19:30').available, true);
  await act(async () => root.render(React.createElement(Calendar, props)));
  assert(slot().textContent.includes('Alexis Gonzalez'));
  assert(slot().textContent.includes('Click para gestionar'));
  assert(!document.body.textContent.includes('Detalles del Turno Fijo'));

  activeRoot = await render({ isPlayerRole: true, currentPlayerProfile: { id: 'other' } });
  assert(!document.body.textContent.includes('Alexis Gonzalez'));
  await click(slot());
  assert(document.body.textContent.includes('Horario Ocupado'));
  await click([...document.querySelectorAll('button')].find(e => e.textContent.trim() === 'Cerrar'));
  await act(async () => activeRoot.unmount());
  activeRoot = createRoot(document.getElementById('root'));
  const booking = {
    id: 'saved', courtId: court.id, courtName: court.name, date: today,
    startTime: '19:30:00', endTime: '21:00:00', status: 'confirmed', createdAt: today,
    players: [{ id: 'alexis', name: recurring.playerName, isOrganizer: true }],
    consumptions: [], totalPrice: 1000, isRecurring: true, recurringBookingId: recurring.id
  };
  const edits = [];
  const closures = [];
  const resolved = [];
  for (const mode of ['normal', 'fixed-saved', 'fixed-not-generated']) {
    const saved = { ...booking, isRecurring: mode !== 'normal' };
    await act(async () => activeRoot.render(React.createElement(Calendar, {
      ...props, bookings: mode === 'fixed-not-generated' ? [] : [saved],
      onResolveRecurringBooking: async (fixed, date) => {
        resolved.push({ fixed, date });
        return saved;
      },
      onBookingEdit: booking => edits.push(booking),
      onBookingClose: booking => closures.push(booking)
    })));
    assert(slot().textContent.includes('Alexis Gonzalez'));
    await click(slot());
    assert(document.body.textContent.includes('Gestionar Reserva'), 'Reservation keeps its original management modal');
    assert(!document.body.textContent.includes('Detalles del Turno Fijo'));
    await click([...document.querySelectorAll('button')].find(e => e.textContent.includes('Agregar Jugadores / Consumibles')));
    assert.equal(edits.at(-1), saved, 'Players and consumables receive the complete original reservation');
    await click(slot());
    await click([...document.querySelectorAll('button')].find(e => e.textContent.includes('Finalizar Turno')));
    assert.equal(closures.at(-1), saved);
    await click(slot());
    await click([...document.querySelectorAll('button')].find(e => e.textContent.trim() === 'Cerrar'));
    assert(!document.body.textContent.includes('Gestionar Reserva'));
  }
  assert.equal(resolved.length, 3, 'Only the missing occurrence uses the resolver');
  assert(resolved.every(call => call.fixed === recurring && call.date === today));

  let finish;
  let calls = 0;
  await act(async () => activeRoot.render(React.createElement(Calendar, {
    ...props, onResolveRecurringBooking: () => {
      calls++;
      return new Promise(resolve => { finish = resolve; });
    }
  })));
  await act(async () => { slot().click(); slot().click(); });
  assert.equal(calls, 1, 'Repeated clicks wait for the same occurrence');
  assert(slot().textContent.includes('Abriendo reserva...'));
  await act(async () => finish(booking));
  assert(document.body.textContent.includes('Gestionar Reserva'));
  await click([...document.querySelectorAll('button')].find(e => e.textContent.trim() === 'Cerrar'));

  let attempts = 0;
  await act(async () => activeRoot.render(React.createElement(Calendar, {
    ...props, onResolveRecurringBooking: async () => {
      if (++attempts === 1) throw new Error('Sin conexión');
      return booking;
    }
  })));
  await click(slot());
  assert(document.body.textContent.includes('Sin conexión'));
  assert(!document.body.textContent.includes('Gestionar Reserva'));
  await click([...document.querySelectorAll('button')].find(e => e.textContent.trim() === 'Cerrar'));
  await click(slot());
  assert(document.body.textContent.includes('Gestionar Reserva'), 'Failed resolution can be retried');
} finally {
  await act(async () => activeRoot.unmount());
  dom.window.close();
  console.log = log;
}
console.log('PASS: fixed owner, exceptions, privacy; normal, saved fixed and missing fixed bookings open full management with players/consumables and finalize; repeated clicks, failure and retry.');
