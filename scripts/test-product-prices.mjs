import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { buildSync } from 'esbuild';
import { pathToFileURL } from 'node:url';

mkdirSync('tmp/pdfs', {recursive:true});
const bundle='tmp/product-price-report-test.mjs';
buildSync({entryPoints:['src/utils/productPriceReport.ts'],bundle:true,platform:'node',format:'esm',packages:'external',outfile:bundle});
const {groupProductPrices,productPricesHtml,productPricesPdf,printPriceReportBlob}=await import(pathToFileURL(`${process.cwd()}/${bundle}`).href);
// afterprint is shared by completed and canceled print dialogs. Returning focus
// covers PDF viewers that do not dispatch that event to their hosting frame.
const savedWindow=globalThis.window, savedDocument=globalThis.document;
for(const result of ['completed','canceled','focus','error']) {
  const host=new EventTarget(),viewer=new EventTarget();
  let removed=0,printed=0;
  viewer.focus=()=>{};
  viewer.print=()=>{
    printed++;
    if(result==='error') throw new Error('Print unavailable');
    if(result==='focus') host.dispatchEvent(new Event('focus'));
    else viewer.dispatchEvent(new Event('afterprint'));
  };
  const frame={style:{},setAttribute:()=>{},contentWindow:viewer,remove:()=>{removed++;}};
  globalThis.window=host;
  globalThis.document={createElement:tag=>{assert.equal(tag,'iframe');return frame;},body:{appendChild:()=>queueMicrotask(()=>frame.onload())}};
  const job=printPriceReportBlob(new Blob(['%PDF-test'],{type:'application/pdf'}));
  if(result==='error') await assert.rejects(job,/Print unavailable/); else await job;
  assert.equal(printed,1);assert.equal(removed,1,`${result}: temporary print frame is removed`);
  assert(frame.src.startsWith('blob:')&&frame.style.cssText.includes('left:-10000px'),'Print uses an offscreen PDF, without a popup or HTML print headers');
}
if(savedWindow===undefined) delete globalThis.window;else globalThis.window=savedWindow;
if(savedDocument===undefined) delete globalThis.document;else globalThis.document=savedDocument;
const categories=[{name:'drink',label:'Bebidas'},{name:'food',label:'Alimentos'}];
const product=(id,name,category='drink')=>({id,name,category,description:'Descripción privada',price:5200.5,available:true,stockQuantity:99});
const sample=[product('1','Coca vidrio'),product('2','Agua mineral'),product('3','Sándwich de jamón y queso','food'),product('4','Servicio <especial> & adicional','unknown')];
const groups=groupProductPrices([...sample,{...sample[0],stockLocationId:'other'}],categories);
assert.deepEqual(groups.map(group=>group.category),['Alimentos','Bebidas','Sin categoría']);
assert.equal(groups.flatMap(group=>group.products).length,4,'A shared product is only printed once');
assert.deepEqual(groups[1].products.map(p=>p.name),['Agua mineral','Coca vidrio']);
assert.equal(sample[0].name,'Coca vidrio','Grouping does not mutate the original list');
assert.equal(groupProductPrices([sample[0]],categories).flatMap(g=>g.products).length,1,'Only supplied filtered products are included');
const options={brand:{name:'R24 PADEL',logo:'/logo-r24-padel-transparente.png'},scope:'Sede: R24',date:new Date('2026-12-03T12:00:00Z')};
const html=productPricesHtml(groups,options);
assert(html.includes('Servicio &lt;especial&gt; &amp; adicional'));
assert(!html.includes('Descripción privada')&&!html.includes('Stock')&&!html.includes('Cantidad vendida'));
assert(html.includes('Producto</th>')&&html.includes('Categoría</th>')&&html.includes('Precio</th>'));
assert(html.includes('logo-r24-padel-transparente.png')&&html.includes('Sede: R24'));
assert(html.includes('<h1>Listado de productos<br>y precios</h1>')&&!html.includes('<h2>Productos y precios</h2>'),'Report has only the requested title');
writeFileSync('tmp/pdfs/product-prices-print.html',html);
const many=Array.from({length:95},(_,i)=>product(String(i),i%8===0 ? `Producto ${String(i).padStart(3,'0')} - descripción extensa con acentos, presentación familiar y envase retornable` : `Producto ${String(i).padStart(3,'0')} - Gaseosa de vidrio`,i%3===0 ? 'food':'drink'));
for(const [name,logo,slug] of [['R24 PADEL','logo-r24-padel-transparente.png','r24'],['PADEL CENTER','logo-padel-center-transparente.png','padel-center']]) {
  const image=`data:image/png;base64,${readFileSync(`public/${logo}`).toString('base64')}`;
  const doc=await productPricesPdf(groupProductPrices(many,categories),{...options,brand:{name},scope:'Sedes autorizadas: CAAM, R24'},image);
  assert(doc.getNumberOfPages()>1,'Long lists paginate');
  writeFileSync(`tmp/pdfs/product-prices-${slug}.pdf`,Buffer.from(doc.output('arraybuffer')));
  console.log(`${name}: ${doc.getNumberOfPages()} pages generated.`);
}
console.log('PASS: category grouping, Spanish sorting, shared-product deduplication, filter scope, HTML escaping, both complex letterheads and multipage PDF generation.');
