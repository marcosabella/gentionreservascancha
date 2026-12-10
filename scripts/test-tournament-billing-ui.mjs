import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { buildSync } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const compiled = buildSync({
  stdin: { contents: "export {default as Manager} from './src/components/TournamentManager';", resolveDir: process.cwd(), loader: 'tsx' },
  bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', external: ['react', 'react-dom', 'lucide-react'], define: {'import.meta.env':'{}'},
});
const module = { exports: {} };
runInNewContext(compiled.outputFiles[0].text, { module, exports: module.exports, require: createRequire(import.meta.url) });
const { Manager } = module.exports;
const tournament = { id: 't1', name: 'Campeonato', isActive: true, registrationFee: 1500,
  pairs: [{ id: 'pair1', player1Id: 'p1', player1Name: 'Ana', player2Id: 'p2', player2Name: 'Juan' }],
  zones: [], matches: [], playoffRounds: [], createdAt: '2026-11-25' };
const props = { tournaments: [tournament], players: [{ id: 'p1', name: 'Ana', currentAccountEnabled: true }, { id: 'p2', name: 'Juan', currentAccountEnabled: true }],
  isAdmin: true, onSave: async () => tournament, onDelete() {}, onGenerateRegistrations: async () => ({ count: 2, tournament }) };
const render = overrides => {
  // Layout effects only draw playoff connectors in the browser, irrelevant to server markup.
  const previous = console.error;
  console.error = (...args) => { if (!String(args[0]).includes('useLayoutEffect')) previous(...args); };
  try { return renderToStaticMarkup(React.createElement(Manager, { ...props, ...overrides })); }
  finally { console.error = previous; }
};
let html = render({});
assert(html.includes('Importe por jugador'));
assert(html.includes('Generar inscripciones'));
assert(html.includes('2 por generar'));
assert(!html.includes('Cobrar saldo'));
html = render({ onGenerateRegistrations: undefined });
assert(!html.includes('>Generar inscripciones<'));
assert(html.includes('Necesitás permiso para registrar ventas'));
html = render({ isAdmin: false });
assert(!html.includes('Importe por jugador'));
assert(!html.includes('Generar inscripciones'));
html = render({ registrationBillingAvailable: false });
assert(!html.includes('>Generar inscripciones<'));
assert(html.includes('todavía no está habilitada en la base conectada'));
assert(!html.includes('Necesitás permiso para registrar ventas'));
assert.match(html, /id="tournament-registration-fee"[^>]*disabled=""/);
const registrations = [{ playerId: 'p1', playerName: 'Ana', amount: 1500, saleId: 'sale1', createdAt: '2026-11-25' },
  { playerId: 'p2', playerName: 'Juan', amount: 1500, saleId: null, createdAt: '2026-11-25' }];
html = render({ tournaments: [{ ...tournament, registrations }] });
assert(html.includes('0 por generar'));
assert(html.includes('2 ya generadas'));
assert(html.includes('Venta eliminada'));
assert.match(html, /<button[^>]*disabled=""[^>]*>Generar inscripciones<\/button>/);
console.log('PASS: tournament billing controls, permissions, generated records and no extra collection action.');
