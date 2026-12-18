import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSync } from 'esbuild';
import { createRequire } from 'node:module';
import { PGlite } from '../tmp/stock-test/node_modules/@electric-sql/pglite/dist/index.js';
import { prepareStockLocationMigration } from './local-app/stock-location-migration.mjs';

const db=new PGlite();
const id=n=>`10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const admin=id(1),employee=id(2),playerUser=id(3),r24='00000000-0000-4000-8000-000000000001',caam=id(20),player=id(30);
const migration=readFileSync('supabase/client-migrations/r24-padel/20261218120000_cash_by_location.sql','utf8');
const login=who=>db.query("SELECT set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:who,role:'authenticated'})]);
const command=async(action,payload={})=>(await db.query('SELECT public.cash_command($1,$2::jsonb) id',[action,JSON.stringify(payload)])).rows[0].id;
const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
const session=async register=>(await rows('SELECT * FROM public.cash_sessions WHERE id=$1',[register]))[0];
const balance=async register=>Number((await rows("SELECT opening_amount+coalesce((SELECT sum(amount) FROM public.cash_movements WHERE session_id=s.id AND method='cash'),0) balance FROM public.cash_sessions s WHERE id=$1",[register]))[0].balance);
const denied=async(fn,pattern)=>assert.rejects(fn,pattern);
try {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,phone text,created_at timestamptz,last_sign_in_at timestamptz,raw_user_meta_data jsonb DEFAULT '{}',encrypted_password text);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role' $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}') $$;`);
  await db.exec(readFileSync('supabase/pura-vida-public-schema.sql','utf8'));
  for(const name of ['20261019120000_employee_permissions','20261019160000_cash_management','20261019170000_cash_management_controls','20261019180000_cash_sales_atomic','20261019190000_player_current_account','20261019200000_secure_user_profiles','20261022120000_cash_movement_details','20261023120000_cash_movement_source_name','20261023160000_cash_zero_player_payments','20261026120000_shared_direct_sales','20261026150000_booking_complimentary','20261026170000_direct_sale_complimentary','20261026180000_complimentary_reason_optional','20261029120000_product_stock','20261117130000_management_reports','20261201150000_employee_court_access']) {
    await db.exec(readFileSync(`supabase/migrations/${name}.sql`,'utf8'));
  }
  await db.exec(prepareStockLocationMigration(readFileSync('supabase/migrations/20261201170000_stock_by_location.sql','utf8')));
  await db.exec(readFileSync('supabase/migrations/20261203120000_product_location_assignment.sql','utf8'));
  await db.exec(readFileSync('supabase/migrations/20261212120000_guest_sale_current_account.sql','utf8'));
  await db.query('INSERT INTO auth.users(id) VALUES($1),($2),($3)',[admin,employee,playerUser]);
  await db.query(`INSERT INTO public.user_profiles(id,username,password_hash,role,is_active,permissions) VALUES
    ($1,'Admin','unused','admin',true,'[]'),
    ($2,'Empleado CAAM','unused','employee',true,'["cash.view","cash.open","cash.close","cash.move","cash.adjust","cash.edit","cash.delete","cash.reopen","cash.report","accounts.view","accounts.pay","accounts.delete"]'),
    ($3,'Jugador','unused','player',true,'[]')`,[admin,employee,playerUser]);
  await login(admin);
  await db.query("SELECT public.stock_save_location($1,'R24')",[r24]);
  await db.query("INSERT INTO public.stock_locations(id,name) VALUES($1,'CAAM')",[caam]);
  await db.query("INSERT INTO public.courts(id,name,description,stock_location_id) VALUES($1,'Roja','',$3),($2,'CAAM','',$4)",[id(10),id(11),r24,caam]);
  await db.query('UPDATE public.user_profiles SET court_ids=$1::uuid[] WHERE id=$2',[[id(11)],employee]);
  await db.query("INSERT INTO public.players(id,name,email,phone,current_account_enabled) VALUES($1,'Cliente','test@example.invalid','0',true)",[player]);
  const legacy=await command('open',{amount:100});
  await denied(()=>command('open',{amount:200}),/Ya hay una caja abierta/);
  await denied(()=>db.exec(migration),/Cerrá la caja general/);await db.exec('ROLLBACK');
  await command('close',{sessionId:legacy,counted:100,retained:0});
  const legacyBefore=await session(legacy);
  await db.exec(migration);
  const legacyAfter=await session(legacy);
  assert.equal(legacyAfter.stock_location_id,null);delete legacyAfter.stock_location_id;
  assert.deepEqual(legacyAfter,legacyBefore,'General history remains financially unchanged');
  await denied(()=>command('open',{amount:0}),/Seleccioná la sede/);
  await denied(()=>command('reopen',{sessionId:legacy,notes:'Intento'}),/histórica/);
  const a=await command('open',{amount:1000,locationId:r24});
  const b=await command('open',{amount:2000,locationId:caam});
  assert.equal((await rows('SELECT id FROM public.cash_sessions WHERE closed_at IS NULL')).length,2);
  await denied(()=>command('open',{amount:1,locationId:r24}),/Ya hay una caja abierta/);
  await denied(()=>command('close',{sessionId:a,locationId:caam,counted:1000}),/no corresponde/);
  const sale=async(location,amount,method='cash')=>(await rows(`INSERT INTO public.sales(type,date,time,customer_type,customer_name,total_amount,payment_method,stock_location_id)
    VALUES('direct','2031-01-01','10:00','guest','Cliente',$2,$3,$1) RETURNING id`,[location,amount,method]))[0].id;
  const paidSale=await sale(r24,200);await sale(caam,300,'card');await sale(caam,400,'transfer');
  assert.equal(await balance(a),1200);assert.equal(await balance(b),2000);
  await db.query("UPDATE public.sales SET total_amount=250 WHERE id=$1",[paidSale]);assert.equal(await balance(a),1250);
  await db.query("UPDATE public.sales SET stock_location_id=$1 WHERE id=$2",[caam,paidSale]);
  assert.equal(await balance(a),1000);assert.equal(await balance(b),2250,'Paid source moves reverse old site before crediting new one');
  await db.query('DELETE FROM public.sales WHERE id=$1',[paidSale]);assert.equal(await balance(b),2000,'Deletion reverses the source site');
  const zeroedSale=await sale(r24,30);
  await db.query('UPDATE public.sales SET total_amount=0,stock_location_id=$1 WHERE id=$2',[caam,zeroedSale]);
  assert.equal(await balance(a),1000);assert.equal(await balance(b),2000,'A fully reversed source refunds its original site even if its location changes');
  const booking=id(40);
  await db.exec(`BEGIN;
    INSERT INTO public.bookings(id,court_id,court_name,date,start_time,end_time,total_price,final_total,status)
      VALUES('${booking}','${id(10)}','Roja','2031-01-01','12:00','13:30',500,500,'completed');
    INSERT INTO public.booking_players(booking_id,player_id,player_name,player_email,player_phone,is_organizer,payment_method,payment_splits)
      VALUES('${booking}','${player}','Cliente','','',true,'cash','[{"method":"cash","amount":200},{"method":"card","amount":300}]');
    COMMIT;`);
  assert.equal(await balance(a),1200);
  assert.equal((await rows('SELECT * FROM public.cash_movements WHERE source_id=$1',[booking])).length,2,'Booking receipt recorded once despite child triggers');
  const account=async(location,amount=100)=>(await rows(`INSERT INTO public.current_account_entries(player_id,type,amount,description,date,time,payment_method,stock_location_id)
    VALUES($1,'credit',$2,'Pago','2031-01-01','12:00','cash',$3) RETURNING id`,[player,amount,location]))[0].id;
  await denied(()=>account(null),/Seleccioná la sede/);
  const payment=await account(caam);assert.equal(await balance(b),2100);
  await db.query('DELETE FROM public.current_account_entries WHERE id=$1',[payment]);assert.equal(await balance(b),2000);
  await command('move',{sessionId:a,locationId:r24,kind:'expense',amount:100,notes:'Gasto R24'});
  assert.equal(await balance(a),1100);assert.equal(await balance(b),2000);
  await command('close',{sessionId:a,locationId:r24,counted:1100,retained:100});
  assert.equal((await session(a)).expected_cash,'1100.00');assert.equal((await session(b)).closed_at,null);
  await denied(()=>sale(r24,50),/Abrí la caja de la sede R24/);
  await sale(caam,50);assert.equal(await balance(b),2050,'CAAM continues receiving while R24 is closed');
  await denied(()=>command('close',{sessionId:b,counted:2000}),/justificar la diferencia/);
  await command('close',{sessionId:b,counted:2050,retained:0});
  const a2=await command('open',{amount:100,locationId:r24});
  await command('reopen',{sessionId:b,locationId:caam,notes:'Revisar CAAM'});
  await denied(()=>command('reopen',{sessionId:a,locationId:r24,notes:'Duplicada'}),/Cerrá la caja/);
  await denied(()=>db.query('UPDATE public.cash_sessions SET closed_at=NULL,counted_cash=NULL WHERE id=$1',[legacy]),/cash_active_location_required/);
  await denied(()=>db.query("INSERT INTO public.cash_sessions(opened_by,opened_by_name,opening_amount,stock_location_id) VALUES($1,'Duplicada',0,$2)",[admin,r24]),/cash_one_open/);
  const manual=await command('move',{sessionId:a2,locationId:r24,kind:'manual_in',amount:30,notes:'Ingreso R24'});
  await command('reverse',{sessionId:a2,locationId:r24,movementId:manual,notes:'Anulación R24'});
  assert.equal(await balance(a2),100);assert.equal(await balance(b),2050);
  await command('edit',{sessionId:a,amount:1100,notes:'Corrección de fondo'});
  assert.equal((await session(a)).expected_cash,'1200.00');assert.equal((await session(a)).difference,'-100.00');
  const savedB=await balance(b);
  await command('delete',{sessionId:b,notes:'Prueba de restauración por sede'});
  await denied(()=>sale(caam,1),/Abrí la caja de la sede CAAM/);
  await command('reopen',{sessionId:b,notes:'Restaurar CAAM con R24 abierta'});
  assert.equal(await balance(b),savedB);
  const closedLedger=await rows('SELECT * FROM public.cash_movements WHERE session_id=$1',[a]);
  await db.query("UPDATE public.booking_players SET payment_splits='[{\"method\":\"cash\",\"amount\":250},{\"method\":\"card\",\"amount\":250}]' WHERE booking_id=$1",[booking]);
  assert.equal(await balance(a2),150,'Corrections use the new open box of the same site');
  assert.deepEqual(await rows('SELECT * FROM public.cash_movements WHERE session_id=$1',[a]),closedLedger,'Closed ledger remains immutable');
  await db.exec('GRANT USAGE ON SCHEMA auth TO authenticated; SET row_security=on; SET ROLE authenticated;');
  await login(employee);
  assert.deepEqual((await rows('SELECT DISTINCT stock_location_id FROM public.cash_sessions')).map(r=>r.stock_location_id),[caam]);
  const seenMoves=await rows('SELECT DISTINCT session_id FROM public.cash_movements');assert(seenMoves.every(row=>row.session_id===b));
  const seenAudits=await rows('SELECT DISTINCT session_id FROM public.cash_audit');assert(seenAudits.every(row=>row.session_id===b));
  await denied(()=>command('open',{amount:0,locationId:r24}),/No tenés acceso/);
  await denied(()=>command('close',{sessionId:a2,counted:100}),/No tenés acceso/);
  const employeePayment=(await rows("SELECT public.employee_mutate('accounts','create',NULL,$1::jsonb) id",[JSON.stringify({playerId:player,type:'credit',amount:75,description:'Pago empleado',date:'2031-01-01',time:'12:00',paymentMethod:'cash',stockLocationId:caam})]))[0].id;
  assert.equal((await rows('SELECT stock_location_id FROM public.current_account_entries WHERE id=$1',[employeePayment]))[0].stock_location_id,caam);
  await denied(()=>rows("SELECT public.employee_mutate('accounts','create',NULL,$1::jsonb)",[JSON.stringify({playerId:player,type:'credit',amount:75,description:'Otra sede',date:'2031-01-01',time:'12:00',paymentMethod:'cash',stockLocationId:r24})]),/No tenés acceso/);
  await denied(()=>rows("SELECT public.cash_command_basic('open','{}')"),/permission denied/);
  await denied(()=>rows("SELECT public.cash_record_at($1,'sale',$2,'cash',999,false)",[caam,id(99)]),/permission denied/);
  await login(playerUser);assert.equal((await rows('SELECT * FROM public.cash_sessions')).length,0);
  await denied(()=>command('open',{amount:0,locationId:caam}),/No tenés acceso/);
  await db.exec('RESET ROLE');await login(admin);
  const report=buildSync({entryPoints:['src/utils/cash.ts'],bundle:true,write:false,format:'esm',platform:'node',define:{'import.meta.env':'{}'}});
  const utils=await import(`data:text/javascript;base64,${Buffer.from(report.outputFiles[0].text).toString('base64')}`);
  const annotated={...await session(a),stock_location_name:'R24 <script>'};
  assert(utils.cashCsv(annotated,[]).includes('"Sede";"R24 <script>"'));
  assert(utils.cashReportHtml(annotated,[]).includes('Sede: R24 &lt;script&gt;'));
  assert(!utils.cashReportHtml(annotated,[]).includes('<script>'));
  for(const brand of ['R24 PADEL','PADEL CENTER']){
    const compiled=buildSync({stdin:{contents:`import React from 'react'; import {renderToStaticMarkup} from 'react-dom/server';
      import Cash from './src/components/CashManagement'; import Payment from './src/components/PaymentForm'; import {InventoryContext} from './src/config/InventoryContext';
      export function render(available=true){return renderToStaticMarkup(<InventoryContext.Provider value={{available,locations:[{id:'r24',name:'R24',is_default:true},{id:'caam',name:'CAAM'}],balances:[],activeLocationId:'caam',setActiveLocationId:()=>{}}}><Cash user={{id:'admin',role:'admin'}}/><Payment player={{id:'p',name:'Cliente'}} currentBalance={-100} onSave={()=>{}} onCancel={()=>{}}/></InventoryContext.Provider>);}`,
      resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',external:['react','react/jsx-runtime','react-dom/server'],define:{'import.meta.env':JSON.stringify({VITE_COMPLEX_NAME:brand})}});
    const mod={exports:{}};new Function('require','module','exports',compiled.outputFiles[0].text)(createRequire(import.meta.url),mod,mod.exports);
    const html=mod.exports.render();
    assert.equal(html.includes('Sede de la caja'),brand==='R24 PADEL');
    assert.equal(html.includes('Sede donde se cobra'),brand==='R24 PADEL');
    if(brand==='R24 PADEL'){
      assert(/value="caam" selected/.test(html));
      assert(!html.includes('General anterior')&&!html.includes('value="legacy"'),'Cash selector lists physical sites only');
      assert(mod.exports.render(false).includes('No se pudieron cargar las sedes'));
    }
  }
  console.log('PASS: two simultaneous site registers, same-site exclusivity, independent close/reopen, routed sales and bookings, account collections, source transfers and deletion, rollback with closed site, legacy preservation, employee RLS/RPC isolation, escaped site reports and R24-only selectors.');
} catch(error) { console.error(error.message,error.where??'');process.exitCode=1; }
finally {await db.close();}
