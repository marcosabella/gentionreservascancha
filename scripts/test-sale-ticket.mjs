import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';

const compiled = await build({
  entryPoints: ['src/utils/saleTicket.ts'], bundle: true, write: false, format: 'cjs', platform: 'node',
  define: { 'import.meta.env': JSON.stringify({ VITE_COMPLEX_NAME: 'R24 PADEL', BASE_URL: '/' }) },
});
const module = { exports: {} };
let popup, warning, prints = 0;
const context = { module, exports: module.exports, require: createRequire(import.meta.url),
  window: { open: () => popup }, alert: value => { warning = value; } };
runInNewContext(compiled.outputFiles[0].text, context);
const { saleTicketHtml, saleTicketReference, printSaleTicket, bookingToTicketSale } = module.exports;
const sale = {
  id: 'sale-123', type: 'direct', date: '2026-11-25', time: '17:45', customerType: 'guest',
  customer: { name: 'Cliente <script>attack()</script>', phone: '1234', email: 'cliente@example.com' },
  items: [{ id: 'i1', consumableId: 'product1', name: 'Agua & bebida', price: 100, quantity: 2, subtotal: 200 }],
  totalAmount: 200, paymentMethod: 'cash', createdAt: '2026-11-25T20:45:00Z', notes: '<img src=x onerror=attack()>',
};
let html = saleTicketHtml(sale);
assert.equal(saleTicketReference({ id: '6c289d45-5349-4070-a3bd-e611b22b690d', date: '2026-11-25' }), '20261125-6C289D45');
assert(html.includes('Comprobante N°:</b> 20261125-SALE123'));
assert(!html.includes('Referencia de venta:'));
assert(html.includes('R24 PADEL'));
assert(html.includes('/logo-r24-padel-transparente.png'));
assert(html.includes('@page{size:auto;margin:0}'));
assert(html.includes('width:58mm;padding:3mm 5mm 3mm 1mm'));
assert(!html.includes('80mm'));
assert(html.includes('25/11/2026'));
assert(html.includes('17:45'));
assert(html.includes('Condición de venta:</b> Contado'));
assert(html.includes('cliente@example.com'));
assert(html.includes('NO VÁLIDO COMO FACTURA'));
assert(html.includes('Cliente &lt;script&gt;'));
assert(!html.includes('<script>'));
assert(!html.includes('<img src=x'));
assert(html.includes('Agua &amp; bebida'));
assert(!html.includes('CUIT:'));
const beerHtml = saleTicketHtml({ ...sale, items: [{ id: 'beer', consumableId: 'beer', name: 'Cerveza BRAHMA 473cc - Lata', price: 3000, quantity: 3, subtotal: 9000 }], totalAmount: 9000 });
assert(beerHtml.includes('white-space:nowrap;overflow-wrap:normal'));
assert(beerHtml.includes('colspan="3" class="product-description">Cerveza BRAHMA 473cc - Lata'));
assert.match(beerHtml, /class="number">\$\s*3\.000,00<\/td>/);
assert.match(beerHtml, /class="number">\$\s*9\.000,00<\/td>/);
const shared = { ...sale, distribution: {
  participants: [
    { id: 'ana', name: 'Ana', registered: true, paymentMethod: 'cash', complimentary: { amount: 20 } },
    { id: 'juan', name: 'Juan', registered: true, paymentMethod: 'current_account' },
  ], items: [],
} };
html = saleTicketHtml(shared, { name: 'PADEL CENTER', logo: '/logo-padel-center-transparente.png',
  businessName: 'Empresa de prueba', address: 'Calle 123', phone: '555', taxId: 'CUIT de prueba', taxStatus: 'Condición configurada' });
assert(html.includes('logo-padel-center-transparente.png'));
assert(html.includes('Calle 123'));
assert(html.includes('CUIT de prueba'));
assert(html.includes('Contado y cuenta corriente'));
assert(html.includes('Distribución por cliente'));
assert.match(html, /TOTAL<\/span><strong>\$\s*180,00/);
assert.match(html, /Abonado<\/span><strong>\$\s*80,00/);
assert.match(html, /A cuenta corriente<\/span><strong>\$\s*100,00/);
html = saleTicketHtml({ ...sale, distribution: { participants: [{ id: 'ana', name: 'Ana', registered: true, paymentMethod: 'complimentary' }], items: [] } });
assert(html.includes('Condición de venta:</b> Bonificado'));
assert.match(html, /TOTAL<\/span><strong>\$\s*0,00/);
const booking = {
  id: '6c289d45-5349-4070-a3bd-e611b22b690d', courtId: 'court1', courtName: 'Cancha 1',
  date: '2026-11-25', startTime: '18:00', endTime: '19:30', totalPrice: 1000, finalTotal: 1200,
  createdAt: sale.createdAt, status: 'completed', consumptions: [{ id: 'drink', name: 'Bebida', price: 100, quantity: 2, splitBetweenPlayers: true }],
  players: [
    { id: 'ana', name: 'Ana', email: '', phone: '', isOrganizer: true, paymentSplits: [{ method: 'cash', amount: 500 }, { method: 'complimentary', amount: 100 }] },
    { id: 'juan', name: 'Juan', email: '', phone: '', isOrganizer: false, paymentSplits: [{ method: 'current_account', amount: 600 }] },
  ],
};
const turnSale = bookingToTicketSale(booking);
assert.equal(turnSale.totalAmount, 1100);
html = saleTicketHtml(turnSale);
assert(html.includes('COMPROBANTE DE TURNO'));
assert(html.includes('18:00 a 19:30'));
assert(html.includes('Turno - Cancha 1'));
assert(html.includes('Bebida'));
assert(html.includes('Pagos por jugador'));
assert.match(html, /Subtotal<\/span><strong>\$\s*1\.200,00/);
assert.match(html, /TOTAL<\/span><strong>\$\s*1\.100,00/);
assert.match(html, /Abonado<\/span><strong>\$\s*500,00/);
assert.match(html, /A cuenta corriente<\/span><strong>\$\s*600,00/);
const synthetic = { ...turnSale, id: `booking-${booking.id}` };
assert.equal(saleTicketHtml(synthetic), html, 'Same turn has the same ticket in Sales and Bookings');
const courtOnly = bookingToTicketSale({ ...booking, consumptions: [], finalTotal: 1000,
  players: booking.players.map(person => ({ ...person, paymentSplits: undefined, paymentMethod: 'cash' })) });
html = saleTicketHtml(courtOnly);
assert.match(html, /TOTAL<\/span><strong>\$\s*1\.000,00/);
assert.match(html, /Abonado<\/span><strong>\$\s*1\.000,00/);
popup = null;
printSaleTicket(sale);
assert(warning.includes('ventanas emergentes'));
let written;
let focused = false;
popup = { closed: false, document: { open() {}, write(value) { written = value; }, close() {} }, focus() { focused = true; }, print() { prints++; } };
printSaleTicket(sale);
assert.equal(prints, 0, 'Opening the ticket must not launch the native print preview');
assert(written.includes('20261125-SALE123'));
assert(written.includes('<button onclick="window.print()">Imprimir / Guardar PDF</button>'));
assert(focused, 'Focus the readable ticket window');
assert.equal(popup.opener, null);
await new Promise(resolve => setTimeout(resolve, 0));
assert.equal(prints, 0);
console.log('PASS: both brands, 58 mm, sale and booking totals, mixed payments, HTML escaping and readable preview before explicit printing.');
