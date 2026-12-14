import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { buildSync } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const compiled = buildSync({
  stdin: { contents: "export {default as Manager} from './src/components/TournamentManager'; export {default as SaleDetail} from './src/components/SaleDetailModal';", resolveDir: process.cwd(), loader: 'tsx' },
  bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', external: ['react', 'react-dom', 'lucide-react'], define: {'import.meta.env':'{}'},
});
const module = { exports: {} };
runInNewContext(compiled.outputFiles[0].text, { module, exports: module.exports, require: createRequire(import.meta.url) });
let { Manager } = module.exports;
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
assert(!html.includes('Venta eliminada'), 'Generated records are inside the modal');
assert.match(html, /<button(?![^>]* disabled=")[^>]*>Inscripciones generadas<\/button>/);
html = render({ tournaments: [{ ...tournament, registrations }], onGenerateRegistrations: undefined });
assert.match(html, /<button(?![^>]* disabled=")[^>]*>Inscripciones generadas<\/button>/, 'Viewing existing registrations does not require generation permission');
// Render the open dialog to check the visible payment states without a database.
const loadFilteredManager = (search = '', paymentFilter = 'all') => {
const modalBuild = buildSync({
  stdin: { contents: readFileSync('src/components/TournamentManager.tsx', 'utf8')
    .replace('const [showGeneratedRegistrations, setShowGeneratedRegistrations] = useState(false)', 'const [showGeneratedRegistrations, setShowGeneratedRegistrations] = useState(true)')
    .replace("const [registrationSearch, setRegistrationSearch] = useState('')", `const [registrationSearch, setRegistrationSearch] = useState(${JSON.stringify(search)})`)
    .replace("useState<'all' | 'paid' | 'pending'>('all')", `useState<'all' | 'paid' | 'pending'>(${JSON.stringify(paymentFilter)})`), resolveDir: path.resolve('src/components'), loader: 'tsx' },
  bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', external: ['react', 'react-dom', 'lucide-react'], define: {'import.meta.env':'{}'},
});
const modalModule = { exports: {} };
runInNewContext(modalBuild.outputFiles[0].text, { module: modalModule, exports: modalModule.exports, require: createRequire(import.meta.url) });
Manager = modalModule.exports.default;
};
loadFilteredManager();
const debit = { id: 'debit', playerId: 'p1', type: 'debit', amount: 1500, date: '2026-12-01', time: '12:00', createdAt: '2026-12-01T12:00:00Z', relatedSaleId: 'sale1' };
const generatedProps = { tournaments: [{ ...tournament, registrations }], sales: [{ id: 'sale1', paymentMethod: 'current_account' }], currentAccountEntries: [debit] };
html = render(generatedProps);
assert(html.includes('role="dialog"'));
assert(html.includes('Inscripción pendiente de cobro'));
assert(html.includes('bg-red-100 text-red-800'));
assert(html.includes('Venta eliminada'));
html = render({ ...generatedProps, currentAccountEntries: [debit, { ...debit, id: 'payment', type: 'credit', relatedSaleId: undefined }] });
assert(html.includes('Inscripción pagada'));
assert(html.includes('bg-green-100 text-green-800'));
html = render({ ...generatedProps, tournaments: [{ ...tournament, registrations: registrations.slice(0, 1) }] });
assert(html.includes('Generar pendientes (1)'));
html = render({ ...generatedProps, onViewRegistrationSale() {} });
assert.equal((html.match(/>Ver venta<\/button>/g) || []).length, 1, 'Only existing registration sales can be opened');
html = render(generatedProps);
assert(!html.includes('>Ver venta</button>'), 'Hide sale action without view permission');
const filterProps = {
  tournaments: [{ ...tournament, registrations: [
    { ...registrations[0], playerName: 'Ána Pérez' },
    { ...registrations[1], saleId: 'sale2' },
    { playerId: 'p3', playerName: 'Venta borrada', amount: 1500, saleId: null },
  ] }],
  sales: [{ id: 'sale1', paymentMethod: 'cash' }, { id: 'sale2', paymentMethod: 'current_account' }],
  currentAccountEntries: [{ ...debit, playerId: 'p2', relatedSaleId: 'sale2' }],
};
const visibleRows = () => render(filterProps).match(/<tbody>([\s\S]*?)<\/tbody>/)[1];
loadFilteredManager('  ANA peREZ  ');
assert(visibleRows().includes('Ána Pérez'), 'Search ignores accents, case and outer whitespace');
assert(!visibleRows().includes('Juan'));
loadFilteredManager('', 'paid');
assert(visibleRows().includes('Ána Pérez'));
assert(!visibleRows().includes('Juan'));
assert(!visibleRows().includes('Venta borrada'));
loadFilteredManager('', 'pending');
assert(visibleRows().includes('Juan'));
assert(!visibleRows().includes('Ána Pérez'));
assert(!visibleRows().includes('Venta borrada'));
loadFilteredManager('Ana', 'pending');
assert(visibleRows().includes('No hay inscripciones que coincidan con los filtros.'));
loadFilteredManager();
assert(visibleRows().includes('Ána Pérez') && visibleRows().includes('Juan') && visibleRows().includes('Venta borrada'));
const sale = { id: 'sale1', type: 'direct', customerType: 'registered', customer: { id: 'p1', name: 'Ana' }, items: [{ id: 'item1', name: 'Inscripción al torneo Campeonato', quantity: 1, price: 1500, subtotal: 1500 }], totalAmount: 1500, paymentMethod: 'current_account', date: '2026-12-01', time: '12:00', createdAt: '2026-12-01T12:00:00Z' };
const renderSale = onRegisterPayment => renderToStaticMarkup(React.createElement(module.exports.SaleDetail, { sale, onClose() {}, onRegisterPayment }));
assert(renderSale(() => {}).includes('Registrar pago en Cuenta Corriente'));
assert(!renderSale(undefined).includes('Registrar pago en Cuenta Corriente'));
console.log('PASS: tournament billing controls, permissions, generated records and no extra collection action.');
