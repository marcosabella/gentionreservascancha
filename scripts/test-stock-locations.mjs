import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSync } from 'esbuild';
import { createRequire } from 'node:module';
import { PGlite } from '../tmp/stock-test/node_modules/@electric-sql/pglite/dist/index.js';
import {prepareStockLocationMigration} from './local-app/stock-location-migration.mjs';
process.on('uncaughtException',e=>{console.error(e.message,e.where||'');process.exit(1);});
const db=new PGlite();
const uuid=(group,n)=>`${group}0000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const user=n=>uuid(1,n),court=n=>uuid(2,n),product=uuid(3,1),defaultLocation='00000000-0000-4000-8000-000000000001';
try{
 await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
 CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,phone text,created_at timestamptz,last_sign_in_at timestamptz,raw_user_meta_data jsonb DEFAULT '{}',encrypted_password text);
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;
 CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role' $$;
 CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}') $$;`);
 await db.exec(readFileSync('supabase/pura-vida-public-schema.sql','utf8'));
 for(const name of ['20261019120000_employee_permissions','20261019160000_cash_management','20261019170000_cash_management_controls','20261019180000_cash_sales_atomic','20261019190000_player_current_account','20261019200000_secure_user_profiles','20261022120000_cash_movement_details','20261023120000_cash_movement_source_name','20261023160000_cash_zero_player_payments','20261026120000_shared_direct_sales','20261026150000_booking_complimentary','20261026170000_direct_sale_complimentary','20261026180000_complimentary_reason_optional','20261029120000_product_stock','20261117130000_management_reports','20261201150000_employee_court_access']) await db.exec(readFileSync(`supabase/migrations/${name}.sql`,'utf8'));
 const login=n=>db.query("SELECT set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:user(n),role:'authenticated'})]);
 await db.exec(`INSERT INTO auth.users(id) VALUES('${user(1)}'),('${user(2)}'),('${user(3)}'),('${user(4)}');
 INSERT INTO public.user_profiles(id,username,password_hash,role,is_active,permissions) VALUES
 ('${user(1)}','Admin','unused','admin',true,'[]'),
 ('${user(2)}','CAAM','unused','employee',true,'["products.view","products.edit","products.stock","bookings.view","bookings.create","bookings.edit","bookings.cancel","sales.view","sales.create","sales.edit","sales.delete","reports.view"]'),
 ('${user(3)}','R24','unused','employee',true,'["products.view","products.edit","products.stock","bookings.view","bookings.create","bookings.edit","bookings.cancel","sales.view","sales.create","sales.edit","sales.delete"]'),
 ('${user(4)}','Otro administrador','unused','admin',true,'[]');`);
 await login(1);
 for(const n of [1,2,3])await db.query('INSERT INTO public.courts(id,name,description) VALUES($1,$2,\'\')',[court(n),['CAAM','Roja','Verde'][n-1]]);
 await db.query('UPDATE public.user_profiles SET court_ids=$1::uuid[] WHERE id=$2',[[court(1)],user(2)]);
 await db.query('UPDATE public.user_profiles SET court_ids=$1::uuid[] WHERE id=$2',[[court(2),court(3)],user(3)]);
 await db.exec(`SELECT public.cash_command('open','{"amount":0}');INSERT INTO public.consumables(id,name,description,price) VALUES('${product}','Agua','Botella',100);`);
 const metadata={name:'Agua',description:'Botella',price:100,category:'drink',available:true,icon:'Droplets'};
 await db.query('SELECT public.inventory_save_product($1,$2::jsonb)',[product,JSON.stringify({...metadata,stockEnabled:true,stockMinimum:2,initialStock:10})]);
 await db.exec(`INSERT INTO public.bookings(id,court_id,court_name,date,start_time,end_time,status,total_price)
 VALUES('${uuid(9,99)}','${court(1)}','CAAM','2026-01-01','10:00','11:00','confirmed',0);`);
 const migrationSource=readFileSync('supabase/migrations/20261201170000_stock_by_location.sql','utf8');
 await assert.rejects(db.exec(migrationSource),/pending trigger events/);
 await db.exec('ROLLBACK');
 await db.exec(prepareStockLocationMigration(migrationSource));
 assert.equal((await db.query('SELECT stock_location_id FROM public.bookings WHERE id=$1',[uuid(9,99)])).rows[0].stock_location_id,defaultLocation);
 const balance=async location=>Number((await db.query('SELECT stock_quantity FROM public.product_location_stock WHERE product_id=$1 AND location_id=$2',[product,location])).rows[0]?.stock_quantity);
 assert.equal(await balance(defaultLocation),10,'Migration preserves existing stock');
 await db.query("SELECT public.stock_save_location($1,'R24')",[defaultLocation]);
 const caam=(await db.query("SELECT (public.stock_save_location(NULL,'CAAM')).id id")).rows[0].id;
 await db.query('SELECT public.stock_assign_court($1,$2)',[court(1),caam]);
 assert.equal(await balance(caam),0,'New location does not duplicate existing stock');
 await db.query('SELECT public.inventory_save_product_at($1,$2::jsonb,$3)',[product,JSON.stringify({...metadata,stockEnabled:true,stockMinimum:1}),caam]);
 await db.query("SELECT public.inventory_move_at($1,$2,'count',4,'Conteo inicial CAAM')",[product,caam]);
 assert.equal(await balance(defaultLocation),10);assert.equal(await balance(caam),4);
 const saveBooking=async(c,qty)=>{
  const payload={courtId:c,courtName:'Cancha',date:'2031-01-01',startTime:'10:00',endTime:'11:30',totalPrice:0,status:'confirmed',players:[],consumptions:[{id:uuid(9,1),consumableId:product,name:'Agua',price:100,quantity:qty,category:'drink',splitBetweenPlayers:true}]};
  return (await db.query('SELECT public.inventory_create_booking($1::jsonb) id',[JSON.stringify(payload)])).rows[0].id;
 };
 const caamBooking=await saveBooking(court(1),2);
 assert.equal(await balance(caam),2);assert.equal(await balance(defaultLocation),10);
 const redBooking=await saveBooking(court(2),3);await saveBooking(court(3),2);
 assert.equal(await balance(defaultLocation),5,'Red and green consume the same stock');assert.equal(await balance(caam),2);
 await assert.rejects(saveBooking(court(1),3),/Stock insuficiente/);
 assert.equal(await balance(caam),2,'Failed consumption rolls back');
 await db.query('SELECT public.inventory_cancel(\'bookings\',$1,true)',[caamBooking]);
 assert.equal(await balance(caam),4);assert.equal(await balance(defaultLocation),5);
 await db.query('SELECT public.inventory_cancel(\'bookings\',$1,false)',[redBooking]);
 assert.equal(await balance(defaultLocation),5,'Cancellation without a physical return does not invent stock');
 const salePayload=(location,quantity)=>({type:'direct',stockLocationId:location,date:'2031-01-01',time:'12:00',customerType:'guest',customer:{name:'Cliente'},items:[{consumableId:product,name:'Agua',price:100,quantity,subtotal:quantity*100}],totalAmount:quantity*100,paymentMethod:'cash'});
 const saveSale=async location=>(await db.query("SELECT public.cash_save_sale('create',NULL,$1::jsonb) id",[JSON.stringify(salePayload(location,1))])).rows[0].id;
 const caamSale=await saveSale(caam),r24Sale=await saveSale(defaultLocation);
 assert.equal(await balance(caam),3);assert.equal(await balance(defaultLocation),4);
 const legacyPayload=salePayload(defaultLocation,1);delete legacyPayload.stockLocationId;
 const legacySale=(await db.query("SELECT public.cash_save_sale('create',NULL,$1::jsonb) id",[JSON.stringify(legacyPayload)])).rows[0].id;
 assert.equal(await balance(defaultLocation),3,'Published legacy administrator clients keep using R24');assert.equal(await balance(caam),3);
 await db.query("SELECT public.inventory_cancel('sales',$1,true)",[legacySale]);assert.equal(await balance(defaultLocation),4);
 await db.exec('GRANT USAGE ON SCHEMA auth TO authenticated; SET row_security=on; SET ROLE authenticated;');
 await login(2);
 assert.deepEqual((await db.query('SELECT id FROM public.stock_locations')).rows.map(r=>r.id),[caam]);
 assert.equal((await db.query('SELECT * FROM public.product_location_stock')).rows.length,1);
 assert.equal((await db.query('SELECT * FROM public.consumables')).rows.length,0,'Legacy default balance is not exposed');
 const catalog=(await db.query('SELECT * FROM public.inventory_catalog()')).rows;
 assert.equal(catalog[0].name,'Agua');assert.equal(catalog[0].stock_quantity,0,'Sanitized shared catalogue');
 assert.equal((await db.query('SELECT * FROM public.stock_movements WHERE location_id=$1',[defaultLocation])).rows.length,0);
 assert.equal((await db.query('SELECT * FROM public.sales WHERE id=$1',[r24Sale])).rows.length,0);
 assert.equal((await db.query('SELECT * FROM public.sale_items WHERE sale_id=$1',[r24Sale])).rows.length,0);
 const report=(await db.query("SELECT public.management_report_data('2031-01-01','2031-01-01') data")).rows[0].data;
 assert.deepEqual(report.sales.map(s=>s.id),[caamSale],'Reports only include the employee location sales');
 const denied=async action=>assert.rejects(action,e=>e.code==='42501');
 await denied(()=>db.query("SELECT public.inventory_move_at($1,$2,'entry',1,'Ingreso')",[product,defaultLocation]));
 await denied(()=>db.query("SELECT public.inventory_move($1,'entry',1,'Ingreso')",[product]));
 await denied(()=>db.query("SELECT public.inventory_save_product_at($1,$2::jsonb,$3)",[product,JSON.stringify({...metadata,stockEnabled:false}),defaultLocation]));
 await denied(()=>db.query("SELECT public.stock_assign_court($1,$2)",[court(1),defaultLocation]));
 await denied(()=>db.query("SELECT public.inventory_cancel('sales',$1,true)",[r24Sale]));
 await db.query("SELECT public.inventory_move_at($1,$2,'entry',2,'Ingreso CAAM')",[product,caam]);
 assert.equal(await balance(caam),5);
 const employeeSale=(await db.query("SELECT public.employee_mutate('sales','create',NULL,$1::jsonb) id",[JSON.stringify(salePayload(caam,1))])).rows[0].id;
 assert.equal(await balance(caam),4);
 await denied(()=>db.query("SELECT public.employee_mutate('sales','create',NULL,$1::jsonb)",[JSON.stringify(salePayload(defaultLocation,1))]));
 await db.query("SELECT public.inventory_cancel('sales',$1,true)",[employeeSale]);assert.equal(await balance(caam),5);
 await login(1);
 assert.equal(await balance(defaultLocation),4,'CAAM operations never change R24 stock');
 assert.equal((await db.query('SELECT * FROM public.stock_locations')).rows.length,2);
 await login(4);
 assert.equal((await db.query('SELECT * FROM public.stock_locations')).rows.length,2,'Every administrator sees both complexes');
 for (const location of [caam,defaultLocation]) {
   const initial=await balance(location);
   await db.query("SELECT public.inventory_move_at($1,$2,'entry',1,'Carga por otro administrador')",[product,location]);
   assert.equal(await balance(location),initial+1);
   await db.query("SELECT public.inventory_move_at($1,$2,'loss',1,'Revertir prueba de carga')",[product,location]);
 }
 await login(1);
 await db.query("SELECT public.inventory_cancel('sales',$1,true)",[caamSale]);assert.equal(await balance(caam),6);
 // Transfer an active reservation to another court: return only the tracked
 // units to the old location, then deduct them from the destination atomically.
 const moved=await saveBooking(court(1),1);
 await db.query('SELECT public.cash_save_booking($1,$2::jsonb)',[moved,JSON.stringify({courtId:court(2),courtName:'Roja'})]);
 assert.equal(await balance(caam),6);assert.equal(await balance(defaultLocation),3);
 // The UI saves all direct sales through the distribution RPC, even with one
 // final consumer. Verify that nested wrappers keep the selected location.
 const shared={...salePayload(caam,1),distribution:{participants:[{id:'guest',name:'Cliente',registered:false,paymentMethod:'cash'}],items:[]}};
 const sharedId=(await db.query("SELECT public.save_shared_sale('create',NULL,$1::jsonb) id",[JSON.stringify(shared)])).rows[0].id;
 assert.equal(await balance(caam),5);assert.equal(await balance(defaultLocation),3);
 await db.query("SELECT public.inventory_cancel('sales',$1,true)",[sharedId]);assert.equal(await balance(caam),6);
 const historical=await saveBooking(court(1),1);assert.equal(await balance(caam),5);
 const trackedAtDefault=async()=>{await db.exec('RESET ROLE;');try{return Number((await db.query('SELECT sum(tracked_quantity) n FROM public.stock_source_totals WHERE location_id=$1',[defaultLocation])).rows[0].n);}finally{await db.exec('SET ROLE authenticated;');}};
 const trackedDefault=await trackedAtDefault();
 await db.query('SELECT public.inventory_save_product_at($1,$2::jsonb,$3)',[product,JSON.stringify({...metadata,stockEnabled:false}),caam]);
 assert.equal(await trackedAtDefault(),trackedDefault,'Disabling CAAM never resets tracked R24 consumptions');
 await db.query('SELECT public.inventory_save_product_at($1,$2::jsonb,$3)',[product,JSON.stringify({...metadata,stockEnabled:true,initialStock:5}),caam]);
 await db.query("SELECT public.inventory_cancel('bookings',$1,true)",[historical]);
 assert.equal(await balance(caam),5,'Reactivation cannot return units already included in a new count');
 const activeCaam=await saveBooking(court(1),2);
 await db.query('SELECT public.inventory_save_product($1,$2::jsonb)',[product,JSON.stringify({...metadata,stockEnabled:false})]);
 await db.query("SELECT public.inventory_cancel('bookings',$1,true)",[activeCaam]);
 assert.equal(await balance(caam),5,'Legacy default configuration does not reset another location');
 await db.exec('RESET ROLE');
 await db.exec(readFileSync('supabase/migrations/20261203120000_product_location_assignment.sql','utf8'));
 await db.exec('SET ROLE authenticated');
 const newProduct=(await db.query('SELECT public.inventory_save_product_at(NULL,$1::jsonb,$2) data',[JSON.stringify({...metadata,name:'Gaseosa',stockEnabled:true,initialStock:3}),caam])).rows[0].data;
 assert.equal((await db.query('SELECT is_assigned FROM public.product_location_stock WHERE product_id=$1 AND location_id=$2',[newProduct.id,caam])).rows[0].is_assigned,true);
 assert.equal((await db.query('SELECT is_assigned FROM public.product_location_stock WHERE product_id=$1 AND location_id=$2',[newProduct.id,defaultLocation])).rows[0].is_assigned,false,'Registering a product does not assign it to other locations');
 assert.equal((await db.query('SELECT stock_quantity FROM public.product_location_stock WHERE product_id=$1 AND location_id=$2',[newProduct.id,defaultLocation])).rows[0].stock_quantity,0,'New product counts are never duplicated');
 assert.equal((await db.query('SELECT stock_enabled FROM public.product_location_stock WHERE product_id=$1 AND location_id=$2',[newProduct.id,defaultLocation])).rows[0].stock_enabled,true,'Other locations start with tracked zero stock');
 await assert.rejects(db.query('SELECT public.inventory_save_product_at($1,$2::jsonb,$3)',[newProduct.id,JSON.stringify({...metadata,previousStockLocationId:caam}),defaultLocation]),/existencias o consumos pendientes/);
 const noControl=(await db.query('SELECT public.inventory_save_product_at(NULL,$1::jsonb,$2) data',[JSON.stringify({...metadata,name:'Sin control',stockEnabled:false}),caam])).rows[0].data;
 await db.query('SELECT public.inventory_save_product_at($1,$2::jsonb,$3)',[noControl.id,JSON.stringify({...metadata,stockEnabled:false,previousStockLocationId:caam}),defaultLocation]);
 assert.deepEqual((await db.query('SELECT location_id FROM public.product_location_stock WHERE product_id=$1 AND is_assigned',[noControl.id])).rows.map(row=>row.location_id),[defaultLocation],'Reassigning an empty product persists its new location and removes the old assignment');
 await login(2);
 assert.equal((await db.query('SELECT * FROM public.product_location_stock WHERE location_id=$1',[defaultLocation])).rows.length,0,'Assignment changes preserve employee location isolation');
 await denied(()=>db.query('SELECT public.inventory_save_product_at($1,$2::jsonb,$3)',[noControl.id,JSON.stringify({...metadata,stockEnabled:false,previousStockLocationId:defaultLocation}),caam]));
 await login(1);
 const output=buildSync({entryPoints:['src/utils/locationStock.ts'],bundle:true,write:false,format:'esm',platform:'node'});
 const {productsAtLocation,assignedProducts}=await import(`data:text/javascript;base64,${Buffer.from(output.outputFiles[0].text).toString('base64')}`);
 const products=[{id:product,name:'Agua',price:100}];
 const rows=[{product_id:product,location_id:caam,stock_enabled:true,stock_quantity:5,stock_minimum:1}];
 assert.equal(productsAtLocation(products,rows,caam)[0].stockQuantity,5);
 assert.equal(productsAtLocation(products,rows,defaultLocation)[0].stockQuantity,0);
 const assignedRows=[{...rows[0],is_assigned:true},{...rows[0],location_id:defaultLocation,stock_quantity:0,is_assigned:false}];
 const locations=[{id:caam,name:'CAAM'},{id:defaultLocation,name:'R24'}];
 assert.deepEqual(assignedProducts(products,assignedRows,locations,'all').map(p=>p.stockLocationId),[caam]);
 assert.equal(assignedProducts(products,assignedRows,locations,defaultLocation).length,0,'Location filter excludes unassigned products');
 assert.equal(assignedProducts(products,assignedRows,locations,caam)[0].stockQuantity,5);
 assert.equal(assignedProducts(products,assignedRows,[locations[1]],'all').length,0,'All never includes an unauthorized location');
 const both=assignedProducts(products,[assignedRows[0],{...assignedRows[1],is_assigned:true,stock_quantity:9}],locations);
 assert.deepEqual(both.map(p=>p.stockQuantity),[5,9],'All lists independent balances, without merging or relabelling them');
 const ui=buildSync({stdin:{contents:`
 import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
 import {AccessContext} from './src/config/AccessContext';import {InventoryContext} from './src/config/InventoryContext';
 import List from './src/components/ConsumableList';import StockModal from './src/components/StockModal';import SaleForm from './src/components/SaleForm';import ProductForm from './src/components/ConsumableEditForm';
 import Courts from './src/components/CourtList';import Locations from './src/components/LocationManagement';import CourtForm from './src/components/CourtEditForm';
 export function render(locationsEnabled=true,employee=false,assigned=true){
  const p={id:'product',name:'Agua',description:'Botella',price:100,category:'drink',available:true,stockLocationId:'caam',stockEnabled:true,stockQuantity:5,stockMinimum:1};
  const ctx={available:locationsEnabled,locations:locationsEnabled ? [{id:'caam',name:'CAAM'},{id:'r24',name:'R24'}] : [],balances:[{product_id:'product',location_id:'caam',stock_enabled:true,stock_quantity:5,stock_minimum:1,is_assigned:true}],activeLocationId:locationsEnabled ? 'caam' : '',setActiveLocationId:()=>{}};
  if(employee) ctx.locations=ctx.locations.filter(location=>location.id==='caam');
  ctx.balances[0].is_assigned=assigned;
  const wrap=child=><AccessContext.Provider value={employee ? {id:'employee',username:'employee',role:'employee',permissions:['products.view'],courtIds:['court']} : {id:'admin',username:'admin',role:'admin'}}><InventoryContext.Provider value={ctx}>{child}</InventoryContext.Provider></AccessContext.Provider>;
  const courts=[{id:'court',name:'Cancha CAAM',description:'',pricePerTurn:1000,features:[],startTime:'08:00',endTime:'22:00',stockLocationId:'caam'}];
  return {
   list:renderToStaticMarkup(wrap(<List consumables={[p]} categories={[]} sales={[]} bookings={[]} onEditConsumable={()=>{}} onDeleteConsumable={()=>{}} onAddConsumable={()=>{}} onStockChanged={async()=>{}}/>)),
   courts:renderToStaticMarkup(wrap(<Courts courts={courts} onEditCourt={()=>{}} onDeleteCourt={()=>{}} onAddCourt={()=>{}} onLocationsChanged={async()=>{}}/>)),
   locations:renderToStaticMarkup(wrap(<Locations courts={courts} onChanged={async()=>{}}/>)),
   courtForm:renderToStaticMarkup(wrap(<CourtForm defaultLocationId="r24" onSave={()=>{}} onCancel={()=>{}}/>)),
   modal:renderToStaticMarkup(wrap(<StockModal product={p} onClose={()=>{}} onChanged={async()=>{}}/>)),
   productForm:renderToStaticMarkup(wrap(<ProductForm consumable={p} categories={[]} onSave={()=>{}} onCategoriesUpdate={()=>{}} onCancel={()=>{}}/>)),
   sale:renderToStaticMarkup(wrap(<SaleForm consumables={[p]} categories={[]} players={[]} onSave={()=>{}} onCancel={()=>{}}/>))
  };
 }`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',
 external:['react','react/jsx-runtime','react-dom/server'],define:{'import.meta.env':'{}'}});
 const module={exports:{}};
 new Function('require','module','exports',ui.outputFiles[0].text)(createRequire(import.meta.url),module,module.exports);
 const markup=module.exports.render();
 assert(markup.list.includes('Stock de la sede')&&markup.list.includes('CAAM')&&markup.list.includes('R24'));
 assert(markup.list.includes('Sede del stock')&&markup.list.includes('>Todos</option>'));
 assert(!/<td[^>]*>R24<\/td>/.test(markup.list),'An unassigned location never appears as a product location');
 assert(/<td[^>]*>CAAM<\/td>/.test(markup.list),'Each product identifies the location of its displayed stock');
 const pendingMarkup=module.exports.render(true,false,false);
 assert(pendingMarkup.list.includes('Sin asignar')&&pendingMarkup.list.includes('Agua'),'Unassigned legacy products remain available to the administrator for correction');
 assert(!/<td[^>]*>CAAM<\/td>/.test(pendingMarkup.list),'A selected location never invents an assignment');
 assert(!module.exports.render(true,true,false).list.includes('Botella'),'Employees do not see unassigned catalogue products');
 const employeeMarkup=module.exports.render(true,true);
 assert(employeeMarkup.list.includes('Sede del stock')&&/<td[^>]*>CAAM<\/td>/.test(employeeMarkup.list));
 assert(!employeeMarkup.list.includes('R24'),'Employees only see locations authorized by the database');
 assert(!employeeMarkup.list.includes('title="Editar consumible"'),'Location access does not grant product edit permission');
 assert(!markup.list.includes('Agregar sede')&&!markup.list.includes('Administración de sedes'),'Location administration stays out of stock');
 assert(markup.courts.includes('Sedes y Canchas')&&markup.courts.includes('role="tab"')&&markup.courts.includes('Filtrar canchas por sede'));
 assert(markup.locations.includes('Agregar sede')&&markup.locations.includes('Editar sede CAAM'));
 assert(/<option[^>]*value="r24"[^>]*selected/.test(markup.courtForm),'New court form uses the selected location filter');
 assert(markup.modal.includes('Sede de destino del stock')&&markup.modal.includes('CAAM')&&!markup.modal.includes('>R24<')&&markup.modal.includes('5 unidades'));
 assert(markup.productForm.includes('Sede del producto')&&markup.productForm.includes('CAAM')&&markup.productForm.includes('R24'));
 assert(markup.sale.includes('Sede de la venta')&&markup.sale.includes('CAAM')&&markup.sale.includes('R24'));
 const legacyMarkup=module.exports.render(false);
 assert(!legacyMarkup.list.includes('Sede del stock'),'Single-location deployments retain the existing list');
 assert(legacyMarkup.courts.includes('Gestión de Canchas'));
 assert(!legacyMarkup.courts.includes('role="tab"')&&!legacyMarkup.courts.includes('Filtrar canchas por sede')&&!legacyMarkup.courts.includes('Sedes y Canchas'));
 assert(!legacyMarkup.list.includes('Stock de la sede')&&!legacyMarkup.modal.includes('Sede de destino del stock')&&!legacyMarkup.sale.includes('Sede de la venta')&&!legacyMarkup.courtForm.includes('Seleccionar sede'));
 console.log('PASS: migration preserves inventory; independent CAAM/R24 stock; shared red/green stock; direct and booking consumption; shortages and rollback; returns and cancellations; employee RLS and RPC isolation; location snapshots and court transfers; catalogue projection.');
}finally{await db.close();}
