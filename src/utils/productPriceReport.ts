import { drawPdfReportPage, pdfReportLayout } from './pdfReport';
import type { ConsumableCategory, ConsumableItem } from '../types';

export interface PriceReportBrand { name: string; logo?: string; }
export interface PriceReportOptions { brand: PriceReportBrand; scope?: string; date?: Date; }
export interface PriceGroup { category: string; products: ConsumableItem[]; }

const money = (value: number) => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(value);
const escape = (value: string) => value.replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[character]!);

export function groupProductPrices(products: ConsumableItem[], categories: ConsumableCategory[]): PriceGroup[] {
  // A price list has one commercial entry per product, even when it has stock
  // in several authorized locations. Filtering happens before this function.
  const unique = new Map(products.map(product => [product.id, product]));
  const groups = new Map<string, ConsumableItem[]>();
  for (const product of unique.values()) {
    const label = categories.find(category => category.name === product.category)?.label || 'Sin categoría';
    groups.set(label, [...(groups.get(label) || []), product]);
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b, 'es', { sensitivity: 'base' }))
    .map(([category, items]) => ({ category, products: items.sort((a,b) => a.name.localeCompare(b.name, 'es', { numeric: true, sensitivity: 'base' })) }));
}

export function productPricesHtml(groups: PriceGroup[], { brand, scope }: PriceReportOptions): string {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Productos y precios - ${escape(brand.name)}</title>
  <style>@page{size:A4;margin:15mm}*{box-sizing:border-box}body{font:11pt Arial,sans-serif;color:#182524;margin:0;background:white}
  header{display:grid;grid-template-columns:1fr 1fr;align-items:center;column-gap:24px;margin-bottom:28px;padding-bottom:14px;border-bottom:3px solid #16704a}header img{width:130px;height:80px;object-fit:contain;justify-self:start}h1{font-size:21pt;margin:0 0 8px}header p{margin:4px 0;font-size:10pt;color:#536360}
  h2{font-size:17pt;margin:22px 0 6px}.scope{font-size:10pt;color:#536360;margin:0 0 20px}table{width:100%;border-collapse:collapse;table-layout:fixed;margin-bottom:18px}col.product{width:52%}col.category{width:28%}col.price{width:20%}
  th,td{padding:9px 10px;border:0;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{font-size:9pt;background:#f1f5f3}th.group{background:#16704a;color:white;font-size:12pt;padding:10px}td.price,th.price{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}tr{break-inside:avoid}thead{display:table-header-group}footer{font-size:9pt;color:#536360;border-top:1px solid #dce4e0;padding-top:12px;margin-top:20px}
  .toolbar{padding:14px 0;display:flex;gap:12px;align-items:center}.toolbar button{padding:10px 18px;cursor:pointer}@media print{.toolbar{display:none}h2{margin-top:16px}}</style></head><body>
  <div class="toolbar"><button onclick="window.print()">Imprimir</button><span>Listado de precios en pesos argentinos</span></div>
  <header>${brand.logo ? `<img src="${escape(brand.logo)}" alt="${escape(brand.name)}">` : ''}<div><h1>Listado de productos<br>y precios</h1>${scope ? `<p>${escape(scope)}</p>` : ''}</div></header>
  ${groups.map(group => `<table><colgroup><col class="product"><col class="category"><col class="price"></colgroup><thead><tr><th class="group" colspan="3">${escape(group.category)}</th></tr><tr><th>Producto</th><th>Categoría</th><th class="price">Precio</th></tr></thead><tbody>${group.products.map(product => `<tr><td>${escape(product.name)}</td><td>${escape(group.category)}</td><td class="price">${escape(money(product.price))}</td></tr>`).join('')}</tbody></table>`).join('')}
  <footer>${[...groups].reduce((total,group) => total + group.products.length, 0)} productos · Importes en pesos argentinos</footer>
  </body></html>`;
}

let disposePrintFrame: (() => void) | undefined;

export function printPriceReportBlob(blob: Blob, title = 'Reporte'): Promise<void> {
  disposePrintFrame?.();
  const url = URL.createObjectURL(blob);
  const frame = document.createElement('iframe');
  frame.title = title;
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px;border:0;';
  return new Promise((resolve, reject) => {
    let removed = false;
    let printing = false;
    const cleanup = () => {
      if(removed) return;
      removed = true;
      window.removeEventListener('afterprint', cleanup);
      window.removeEventListener('focus', returnedToApp);
      frame.remove();
      URL.revokeObjectURL(url);
      if(disposePrintFrame === cleanup) disposePrintFrame = undefined;
    };
    const returnedToApp = () => { if(printing) cleanup(); };
    disposePrintFrame = cleanup;
    frame.onerror = () => { cleanup(); reject(new Error('No se pudo preparar el reporte para imprimir.')); };
    frame.onload = () => {
      try {
        const viewer = frame.contentWindow;
        if(!viewer) throw new Error('No se pudo abrir la impresión del reporte.');
        viewer.addEventListener('afterprint', cleanup, {once:true});
        window.addEventListener('afterprint', cleanup, {once:true});
        viewer.focus();
        printing = true;
        window.addEventListener('focus', returnedToApp);
        viewer.print();
        resolve();
      } catch(error) { cleanup(); reject(error); }
    };
    frame.src = url;
    document.body.appendChild(frame);
  });
}

export async function printProductPrices(groups: PriceGroup[], options: PriceReportOptions): Promise<void> {
  const logo = await loadReportLogo(options.brand.logo);
  const doc = await productPricesPdf(groups, options, logo);
  // Printing the PDF avoids the browser-generated date, URL and document title.
  // The offscreen frame is removed after printing or canceling the dialog.
  await printPriceReportBlob(doc.output('blob'));
}

export async function productPricesPdf(groups: PriceGroup[], options: PriceReportOptions, logoData?: string) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ format: 'a4', unit: 'mm', compress: true });
  doc.setProperties({ title: `Productos y precios - ${options.brand.name}`, author: options.brand.name });
  const header = { title: ['Listado de productos','y precios'], subtitle: options.scope, footer: 'Importes en pesos argentinos', date: options.date };
  const { tableTop } = pdfReportLayout(doc,header,logoData);
  let y = tableTop;
  for (const group of groups) {
    if (y > 247) { doc.addPage(); y = tableTop; }
    autoTable(doc, {
      startY: y, margin: { top: tableTop, bottom: 18, left: 15, right: 15 },
      head: [[{ content: group.category, colSpan: 3, styles: { fillColor: [22,112,74], textColor: 255, fontSize: 12, halign: 'left' } }], ['Producto', 'Categoría', 'Precio']],
      body: group.products.map(product => [product.name, group.category, money(product.price)]),
      theme: 'plain', styles: { font: 'helvetica', fontSize: 10, cellPadding: 3, lineWidth: 0, textColor: [24,37,36], overflow: 'linebreak' },
      headStyles: { fillColor: [241,245,243], textColor: [24,37,36] },
      columnStyles: { 0: { cellWidth: 94 }, 1: { cellWidth: 50 }, 2: { cellWidth: 36, halign: 'right' } },
      rowPageBreak: 'avoid', showHead: 'everyPage',
      didParseCell: data => { if(data.section === 'head' && data.row.index === 1 && data.column.index === 2) data.cell.styles.halign='right'; },
    });
    y = (doc as typeof doc & {lastAutoTable: { finalY: number }}).lastAutoTable.finalY + 8;
  }
  const pages = doc.getNumberOfPages();
  for(let page = 1; page <= pages; page++) {
    doc.setPage(page);
    drawPdfReportPage(doc,header,page,pages,logoData);
  }
  return doc;
}

export async function loadReportLogo(url?: string): Promise<string | undefined> {
  if(!url) return undefined;
  const response = await fetch(url);
  if(!response.ok) throw new Error('No se pudo cargar el membrete del complejo. Volvé a intentar.');
  const blob = await response.blob();
  return new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(blob);
  });
}

export async function downloadProductPrices(groups: PriceGroup[], options: PriceReportOptions): Promise<void> {
  const logo = await loadReportLogo(options.brand.logo);
  const doc = await productPricesPdf(groups, options, logo);
  const name = options.brand.name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  doc.save(`productos-y-precios-${name}.pdf`);
}
