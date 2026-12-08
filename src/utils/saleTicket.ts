import type { Booking, Sale } from '../types';
import { bookingComplimentaryTotal, bookingNetTotal } from './bookingComplimentary';
import { complexLogo, complexName } from '../config/complex';
import { getSaleShares, saleComplimentaryTotal, saleNetTotal, saleParticipantAmounts } from './saleDistribution';
import { getSalePaymentTotals, salesPaymentMethods } from './salesReport';

export interface TicketIssuer {
  name: string;
  logo?: string;
  businessName?: string;
  address?: string;
  phone?: string;
  taxId?: string;
  taxStatus?: string;
}

const issuer: TicketIssuer = {
  name: complexName,
  logo: complexLogo,
  businessName: import.meta.env.VITE_COMPLEX_BUSINESS_NAME?.trim(),
  address: import.meta.env.VITE_COMPLEX_ADDRESS?.trim(),
  phone: import.meta.env.VITE_COMPLEX_PHONE?.trim(),
  taxId: import.meta.env.VITE_COMPLEX_TAX_ID?.trim(),
  taxStatus: import.meta.env.VITE_COMPLEX_TAX_STATUS?.trim(),
};

const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
const money = (amount: number) => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(amount);
const row = (label: string, value: string, className = '') => `<div class="row ${className}"><span>${escape(label)}</span><strong>${escape(value)}</strong></div>`;

export function saleTicketReference(sale: Pick<Sale, 'id' | 'date'>): string {
  const date = sale.date.replace(/-/g, '');
  const code = sale.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase();
  return `${date}-${code}`;
}

export function bookingToTicketSale(booking: Booking): Sale {
  const consumptionTotal = booking.consumptions.reduce((sum, item) => sum + item.price * item.quantity, 0);
  return {
    id: booking.id, bookingId: booking.id, type: 'booking', date: booking.date,
    time: `${booking.startTime.slice(0, 5)} a ${booking.endTime.slice(0, 5)}`,
    customerType: 'registered', customer: booking.players.find(player => player.isOrganizer) || booking.players[0] || { name: 'Cliente' },
    items: booking.consumptions.map(item => ({ id: item.id, consumableId: item.consumableId || item.id,
      name: item.name, price: item.price, quantity: item.quantity, subtotal: item.price * item.quantity })),
    totalAmount: bookingNetTotal(booking), paymentMethod: booking.paymentMethod || 'cash',
    createdAt: booking.closedAt || booking.createdAt, courtName: booking.courtName,
    bookingTotalPrice: booking.totalPrice > 0 ? booking.totalPrice : Math.max((booking.finalTotal || 0) - consumptionTotal, 0),
    bookingPlayers: booking.players, bookingConsumptions: booking.consumptions,
  };
}

export function saleTicketHtml(sale: Sale, brand: TicketIssuer = issuer): string {
  const reference = saleTicketReference({ ...sale, id: sale.bookingId || sale.id });
  const payments = getSalePaymentTotals(sale);
  const isBooking = sale.type === 'booking';
  const net = isBooking ? sale.totalAmount : saleNetTotal(sale);
  const waived = isBooking ? bookingComplimentaryTotal({ players: sale.bookingPlayers || [] }) : saleComplimentaryTotal(sale);
  const subtotal = isBooking ? Math.round((net + waived) * 100) / 100 : sale.totalAmount;
  const courtTotal = sale.bookingTotalPrice ?? Math.max(subtotal - sale.items.reduce((sum, item) => sum + item.subtotal, 0), 0);
  const items = isBooking ? [{ id: 'court', consumableId: 'court', name: `Turno - ${sale.courtName || 'Cancha'}`, quantity: 1, price: courtTotal, subtotal: courtTotal }, ...sale.items] : sale.items;
  const paid = Math.round((payments.cash + payments.card + payments.transfer) * 100) / 100;
  const condition = payments.current_account > 0
    ? (paid > 0 ? 'Contado y cuenta corriente' : 'Cuenta corriente')
    : (net === 0 && waived > 0 ? 'Bonificado' : payments.unassigned > 0 ? 'Sin condición registrada' : 'Contado');
  const people = isBooking && sale.bookingPlayers?.length ? sale.bookingPlayers : sale.distribution?.participants.length ? sale.distribution.participants : [sale.customer];
  const shares = sale.distribution ? getSaleShares(sale.items, sale.distribution) : {};
  const date = sale.date.split('-').reverse().join('/');
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Ticket ${escape(reference)} - ${escape(brand.name)}</title><style>
  @page{size:auto;margin:0}*{box-sizing:border-box}body{margin:0;background:#eee;color:#000;font:11px Arial,sans-serif}
  .toolbar{max-width:58mm;margin:16px auto;text-align:center}.toolbar button{padding:10px 16px;cursor:pointer}.toolbar p{font-size:12px}
  /* Shift the printable content 2 mm left, keeping its width and extra clearance on the right. */
  .ticket{width:58mm;padding:3mm 5mm 3mm 1mm;background:white;margin:0 auto;overflow-wrap:anywhere}.center{text-align:center}
  .logo{display:block;max-width:44mm;max-height:25mm;object-fit:contain;margin:0 auto 2mm}h1{font-size:18px;margin:2mm 0}h2{font-size:13px;margin:2mm 0}p{margin:1mm 0;line-height:1.4}
  section{border-top:1px dashed #000;padding-top:2mm;margin-top:2mm}.row{display:flex;justify-content:space-between;gap:2mm;margin:1.5mm 0}.row span{min-width:0}.row strong{text-align:right;flex-shrink:0;white-space:nowrap}
  table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:10px}th,td{padding:1.5mm 0;vertical-align:top;text-align:left}.quantity{width:12%}.price{width:44%}.number{text-align:right;white-space:nowrap;overflow-wrap:normal}.product-description{padding-bottom:0;font-weight:bold}tbody{break-inside:avoid}thead{border-bottom:1px solid #000}
  .total{font-size:14px;border-top:1px solid #000;padding-top:2mm}.small{font-size:10px}.notes{white-space:pre-wrap}.person{margin-bottom:2mm;break-inside:avoid}footer{margin-top:4mm;text-align:center}
  @media print{body{background:white}.toolbar{display:none}.ticket{margin:0;width:58mm}html,body{width:58mm}}
  </style></head><body><div class="toolbar"><button onclick="window.print()">Imprimir / Guardar PDF</button><p>Rollo de 58 mm · Escala 100% · Sin encabezados ni pies del navegador</p></div>
  <main class="ticket"><header class="center">
  ${brand.logo ? `<img class="logo" src="${escape(brand.logo)}" alt="${escape(brand.name)}">` : ''}
  ${brand.logo ? '' : `<h1>${escape(brand.name)}</h1>`}
  ${brand.businessName ? `<p>${escape(brand.businessName)}</p>` : ''}
  ${brand.address ? `<p>${escape(brand.address)}</p>` : ''}
  ${brand.phone ? `<p>Tel.: ${escape(brand.phone)}</p>` : ''}
  ${brand.taxId ? `<p>CUIT: ${escape(brand.taxId)}</p>` : ''}
  ${brand.taxStatus ? `<p>${escape(brand.taxStatus)}</p>` : ''}
  <h2>${isBooking ? 'COMPROBANTE DE TURNO' : 'COMPROBANTE DE VENTA'}</h2><p class="small">NO VÁLIDO COMO FACTURA</p></header>
  <section><p><b>Comprobante N°:</b> ${escape(reference)}</p><p><b>Fecha:</b> ${escape(date)} <b>Hora:</b> ${escape(sale.time)}</p><p><b>Condición de venta:</b> ${escape(condition)}</p></section>
  <section>${people.map(person => `<div class="person"><p><b>Cliente:</b> ${escape(person.name || 'Consumidor Final')}</p>${person.phone ? `<p>Tel.: ${escape(person.phone)}</p>` : ''}${person.email ? `<p>${escape(person.email)}</p>` : ''}</div>`).join('')}</section>
  <section><h2>${isBooking ? 'Cancha y consumos' : 'Detalle de productos'}</h2><table><colgroup><col class="quantity"><col class="price"><col class="price"></colgroup><thead><tr><th class="number">Cant.</th><th class="number">P. unit.</th><th class="number">Importe</th></tr></thead>
  ${items.map(item => `<tbody><tr><td colspan="3" class="product-description">${escape(item.name)}</td></tr><tr><td class="number">${escape(item.quantity)}</td><td class="number">${escape(money(item.price))}</td><td class="number">${escape(money(item.subtotal))}</td></tr></tbody>`).join('')}
  </table></section><section>
  ${row('Subtotal', money(subtotal))}${waived > 0 ? row('Bonificación', money(waived)) : ''}${row('TOTAL', money(net), 'total')}
  </section><section><h2>Detalle de pago</h2>
  ${salesPaymentMethods.filter(method => method.id !== 'current_account' && payments[method.id] > 0).map(method => row(method.label, money(payments[method.id]))).join('')}
  ${payments.unassigned > 0 ? row('Sin medio registrado', money(payments.unassigned)) : ''}
  ${row('Abonado', money(paid))}${payments.current_account > 0 ? row('A cuenta corriente', money(payments.current_account)) : ''}
  ${isBooking && sale.bookingPlayers?.length ? `<section><h2>Pagos por jugador</h2>${sale.bookingPlayers.map(player => {
    const details = player.paymentSplits != null ? player.paymentSplits.filter(split => split.amount > 0).map(split =>
      row(split.method === 'complimentary' ? 'Bonificado' : salesPaymentMethods.find(method => method.id === split.method)?.label || 'Sin medio registrado', money(split.amount))).join('') || '<p>Sin pago propio</p>'
      : `<p>${escape(salesPaymentMethods.find(method => method.id === player.paymentMethod)?.label || 'Sin pago propio')}</p>`;
    return `<div class="person"><p><b>${escape(player.name)}</b></p>${details}</div>`;
  }).join('')}</section>` : ''}
  ${sale.distribution && people.length > 1 ? `<section><h2>Distribución por cliente</h2>${sale.distribution.participants.map(person => {
    const amounts = saleParticipantAmounts(person, shares[person.id] || 0);
    const method = person.paymentMethod === 'complimentary' ? 'Bonificado' : salesPaymentMethods.find(method => method.id === (person.paymentMethod || sale.paymentMethod))?.label || 'Sin medio registrado';
    return `<div class="person">${row(person.name, money(amounts.net))}<p class="small">${escape(method)}${amounts.waived > 0 ? ` · Bonificado: ${escape(money(amounts.waived))}` : ''}</p></div>`;
  }).join('')}</section>` : ''}
  </section>${sale.notes ? `<section><h2>Observaciones</h2><p class="notes">${escape(sale.notes)}</p></section>` : ''}
  <footer><p>¡Gracias por tu visita!</p><p class="small">Comprobante interno · Importes en pesos argentinos</p></footer></main></body></html>`;
}

export function printSaleTicket(sale: Sale): void {
  // Open synchronously from the click so browser popup blockers allow it.
  const popup = window.open('', '_blank', 'width=440,height=760');
  if (!popup) {
    alert('Permití las ventanas emergentes para abrir e imprimir el ticket.');
    return;
  }
  popup.opener = null;
  popup.document.open();
  popup.document.write(saleTicketHtml(sale));
  popup.document.close();
  // Show the readable ticket first. Printing is an explicit action in its toolbar.
  popup.focus();
}
