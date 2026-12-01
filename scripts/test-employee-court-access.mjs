import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSync } from 'esbuild';
import { createRequire } from 'node:module';
import { renderToStaticMarkup } from 'react-dom/server';
import { PGlite } from '../tmp/stock-test/node_modules/@electric-sql/pglite/dist/index.js';

process.on('uncaughtException', error => { console.error(error.message, error.where ?? ''); process.exit(1); });
const compiled = buildSync({ entryPoints: ['supabase/functions/_shared/courtAccess.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { canAccessCourt, normalizeCourtIds, validateEmployeeCourts } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`);
const id = (group, n) => `${group}0000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const u = n => id(1,n), court = n => id(3,n), booking = n => id(4,n), player = id(2,1), recurring = n => id(5,n);
assert.deepEqual(normalizeCourtIds([court(1),court(1)]), [court(1)]);
assert.throws(() => normalizeCourtIds(['bad-id']));
assert.throws(() => normalizeCourtIds('all'));
assert.equal(canAccessCourt({ role:'employee',courtIds:[] },court(1)),false);
assert.equal(canAccessCourt({ role:'employee',courtIds:[court(1)] },court(2)),false);
assert.equal(canAccessCourt({ role:'admin',courtIds:[] },court(2)),true);
assert.equal(canAccessCourt({ role:'player',courtIds:[] },court(2)),true);
await assert.rejects(validateEmployeeCourts({from:()=>({select:()=>({in:async()=>({data:[]})})})},[court(1)]), /ya no existe/);

const require = createRequire(import.meta.url);
const loadUi = path => {
  const module = { exports:{} };
  const output = buildSync({entryPoints:[path],bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',external:['react','react/jsx-runtime']});
  new Function('require','module','exports',output.outputFiles[0].text)(require,module,module.exports);
  return module.exports;
};
const CourtAccess = loadUi('src/components/EmployeeCourtAccess.tsx').default;
let selection;
const selector = CourtAccess({courts:[{id:court(1),name:'CAAM'},{id:court(2),name:'Verde'},{id:court(3),name:'Roja'}],value:[court(1)],onChange:value=>{selection=value;}});
const inputs=[];
function visit(node){if(!node||typeof node!=='object')return;if(node.type==='input')inputs.push(node);for(const child of [node.props?.children].flat(Infinity))visit(child);}
visit(selector);
assert.deepEqual(inputs.map(n=>n.props.checked),[false,true,false,false]);
inputs[2].props.onChange({target:{checked:true}});
assert.deepEqual(selection,[court(1),court(2)]);
inputs[1].props.onChange({target:{checked:false}});
assert.deepEqual(selection,[]);
inputs[0].props.onChange({target:{checked:true}});
assert.equal(selection,null);
assert(renderToStaticMarkup(selector).includes('Canchas asignadas'));
const groups= CourtAccess({courts:[{id:court(1),name:'CAAM',stockLocationId:'caam'},{id:court(2),name:'Verde',stockLocationId:'r24'},{id:court(3),name:'Roja',stockLocationId:'r24'}],
  locations:[{id:'caam',name:'CAAM'},{id:'r24',name:'R24'}],value:[court(1)],onChange:value=>{selection=value;}});
inputs.length=0;visit(groups);
const r24Group=inputs.find(input=>input.props['aria-label']==='Acceso a la sede R24');
const caamGroup=inputs.find(input=>input.props['aria-label']==='Acceso a la sede CAAM');
assert.equal(r24Group.props.checked,false);assert.equal(caamGroup.props.checked,true);
r24Group.props.onChange({target:{checked:true}});
assert.deepEqual(selection,[court(1),court(2),court(3)],'Selecting R24 assigns both its courts');
caamGroup.props.onChange({target:{checked:false}});assert.deepEqual(selection,[]);
const {authUserFromProfile}=loadUi('src/utils/sessionProfile.ts');
assert.deepEqual(authUserFromProfile(u(2),{id:u(2),username:'CAAM',role:'employee',is_active:true,player_id:null,court_ids:[court(1)]}).courtIds,[court(1)]);
assert.equal(authUserFromProfile(u(1),{id:u(1),username:'admin',role:'admin',is_active:true,player_id:null,court_ids:[]}).courtIds,null);

const db = new PGlite();
try {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,phone text,created_at timestamptz,last_sign_in_at timestamptz,raw_user_meta_data jsonb DEFAULT '{}',encrypted_password text);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role' $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}') $$;`);
  await db.exec(readFileSync('supabase/pura-vida-public-schema.sql','utf8'));
  for(const name of [
    '20261019120000_employee_permissions','20261019160000_cash_management','20261019170000_cash_management_controls',
    '20261019180000_cash_sales_atomic','20261019190000_player_current_account','20261019200000_secure_user_profiles',
    '20261022120000_cash_movement_details','20261023120000_cash_movement_source_name','20261023160000_cash_zero_player_payments',
    '20261026120000_shared_direct_sales','20261026150000_booking_complimentary','20261026170000_direct_sale_complimentary',
    '20261026180000_complimentary_reason_optional','20261029120000_product_stock','20261117130000_management_reports',
    '20261201150000_employee_court_access',
  ]) { try { await db.exec(readFileSync(`supabase/migrations/${name}.sql`,'utf8')); } catch(e) { throw new Error(`${name}: ${e.message} ${e.where ?? ''}`); } }
  await db.exec(`INSERT INTO auth.users(id) SELECT ('10000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid FROM generate_series(1,5) n;
    INSERT INTO public.user_profiles(id,username,password_hash,role,is_active,permissions) VALUES
      ('${u(1)}','admin','unused','admin',true,'[]'),
      ('${u(2)}','CAAM','unused','employee',true,'["bookings.view","bookings.create","bookings.edit","bookings.close","bookings.cancel","recurring.view","recurring.create","recurring.edit","recurring.delete","availability.view","availability.create","availability.edit","availability.delete","courts.view","courts.edit","sales.view","reports.view"]'),
      ('${u(3)}','Verde y Roja','unused','employee',true,'["bookings.view","bookings.create"]'),
      ('${u(4)}','Sin canchas','unused','employee',true,'["bookings.view","bookings.create"]'),
      ('${u(5)}','Jugador','unused','player',true,'[]');
    INSERT INTO public.players(id,name,email,phone) VALUES('${player}','Jugador','','');`);
  const login = async n => db.query("SELECT set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:u(n),role:'authenticated'})]);
  await login(1);
  for(const n of [1,2,3]) {
    await db.query('INSERT INTO public.courts(id,name,description,price_per_turn) VALUES($1,$2,\'\',1000)',[court(n),['CAAM','Verde','Roja'][n-1]]);
    await db.query(`INSERT INTO public.bookings(id,court_id,court_name,date,start_time,end_time,total_price) VALUES($1,$2,$3,CURRENT_DATE,'10:00','11:00',1000)`,[booking(n),court(n),['CAAM','Verde','Roja'][n-1]]);
    await db.query(`INSERT INTO public.booking_players(booking_id,player_id,player_name,player_email,player_phone,is_organizer) VALUES($1,$2,'Jugador','','',true)`,[booking(n),player]);
    await db.query(`INSERT INTO public.recurring_bookings(id,court_id,court_name,player_id,player_name,day_of_week,start_time,end_time) VALUES($1,$2,$3,$4,'Jugador',1,'15:00','16:00')`,[recurring(n),court(n),['CAAM','Verde','Roja'][n-1],player]);
    await db.query(`INSERT INTO public.court_unavailabilities(court_id,court_name,title,date,start_time,end_time) VALUES($1,$2,'Bloqueo',CURRENT_DATE,'08:00','09:00')`,[court(n),['CAAM','Verde','Roja'][n-1]]);
  }
  await db.query('UPDATE public.user_profiles SET court_ids=$1::uuid[] WHERE id=$2',[[court(1)],u(2)]);
  await db.query('UPDATE public.user_profiles SET court_ids=$1::uuid[] WHERE id=$2',[[court(2),court(3)],u(3)]);
  await db.query('UPDATE public.user_profiles SET court_ids=ARRAY[]::uuid[] WHERE id=$1',[u(4)]);
  await db.exec('GRANT USAGE ON SCHEMA auth TO authenticated; SET row_security=on; SET ROLE authenticated;');
  const rows = async (table,column='court_id') => (await db.query(`SELECT ${column} id FROM public.${table} ORDER BY ${column}`)).rows.map(r=>r.id);
  await login(2);
  assert.deepEqual(await rows('courts','id'),[court(1)]);
  for(const table of ['bookings','recurring_bookings','court_unavailabilities']) assert.deepEqual(await rows(table),[court(1)]);
  assert.deepEqual(await rows('booking_players','booking_id'),[booking(1)]);
  assert.equal((await db.query('SELECT public.employee_can_access_court(NULL) allowed')).rows[0].allowed,false);
  const report = (await db.query('SELECT public.management_report_data(CURRENT_DATE,CURRENT_DATE) data')).rows[0].data;
  for(const key of ['courts','bookings','blocks','recurring']) assert.equal(report[key].length,1,`${key} report scope`);
  assert.deepEqual(report.courts.map(c=>c.id),[court(1)]);
  const mutate = (action, target, payload) => db.query('SELECT public.employee_mutate(\'bookings\',$1,$2,$3::jsonb) id',[action,target,JSON.stringify(payload)]);
  const denied = async fn => assert.rejects(fn,e=>e.code==='42501');
  const createPayload = n => ({courtId:court(n),courtName:['CAAM','Verde','Roja'][n-1],date:'2027-01-01',startTime:'12:00',endTime:'13:00',totalPrice:1000,players:[],consumptions:[]});
  const own = (await mutate('create',null,createPayload(1))).rows[0].id;
  await denied(()=>mutate('create',null,createPayload(2)));
  await denied(()=>mutate('create',null,{...createPayload(1),courtId:null}));
  await denied(()=>mutate('update',booking(2),{status:'cancelled'}));
  await denied(()=>mutate('update',booking(2),{status:'completed',closedAt:new Date().toISOString(),finalTotal:1000}));
  await denied(()=>mutate('update',booking(2),{courtId:court(1),courtName:'CAAM'}));
  await denied(()=>mutate('update',own,{courtId:court(2),courtName:'Verde'}));
  await denied(()=>db.query("SELECT public.inventory_cancel('bookings',$1,false)",[booking(2)]));
  await denied(()=>mutate('create',null,{...createPayload(1),isRecurring:true,recurringBookingId:recurring(2)}));
  await mutate('update',own,{status:'cancelled'});
  await denied(()=>db.query('UPDATE public.user_profiles SET court_ids=NULL WHERE id=$1',[u(2)]));
  assert.equal((await db.query(`UPDATE public.recurring_bookings SET is_active=false WHERE id=$1 RETURNING id`,[recurring(2)])).rows.length,0);
  await denied(()=>db.query('UPDATE public.recurring_bookings SET court_id=$1 WHERE id=$2',[court(2),recurring(1)]));
  await db.query('UPDATE public.recurring_bookings SET is_active=false WHERE id=$1',[recurring(1)]);
  await denied(()=>db.query(`INSERT INTO public.court_unavailabilities(court_id,court_name,title,date,start_time,end_time) VALUES($1,'Verde','Bloqueo',CURRENT_DATE,'06:00','07:00')`,[court(2)]));
  await db.query(`INSERT INTO public.court_unavailabilities(court_id,court_name,title,date,start_time,end_time) VALUES($1,'CAAM','Bloqueo',CURRENT_DATE,'06:00','07:00')`,[court(1)]);
  await login(3);
  assert.deepEqual(await rows('courts','id'),[court(2),court(3)]);
  assert.deepEqual(await rows('bookings'),[court(2),court(3)]);
  await login(4);
  assert.deepEqual(await rows('courts','id'),[]);
  assert.deepEqual(await rows('bookings'),[]);
  await denied(()=>mutate('create',null,createPayload(1)));
  await login(5);
  assert.equal((await rows('courts','id')).length,3,'Player court visibility is unchanged');
  await login(1);
  assert.equal((await rows('courts','id')).length,3,'Administrator sees all courts');
  assert.equal((await rows('bookings')).length,4,'Administrator sees all bookings');
  await db.exec('RESET ROLE;');
  await db.query('UPDATE public.user_profiles SET court_ids=$1::uuid[] WHERE id=$2',[[court(3)],u(2)]);
  await db.exec('SET ROLE authenticated;');
  await login(2);
  assert.deepEqual(await rows('courts','id'),[court(3)],'Assignment changes apply to existing session');
  await denied(()=>mutate('update',booking(1),{status:'cancelled'}));
  await login(1);
  await db.exec('RESET ROLE;');
  await db.query('UPDATE public.user_profiles SET court_ids=NULL WHERE id=$1',[u(2)]);
  await db.exec('SET ROLE authenticated;');
  await login(2);
  assert.equal((await rows('courts','id')).length,3,'Explicit all-courts mode preserves legacy behavior');
  assert.equal((await db.query("SELECT has_function_privilege('authenticated','public.court_scope_base_management_report_data(date,date)','EXECUTE') allowed")).rows[0].allowed,false);
  console.log('PASS: CAAM versus Verde/Roja assignments; direct RLS reads; children; create/edit/cancel and court transfers through SECURITY DEFINER; recurring and blocks; scoped reports; admin access; empty/all scopes; live reassignment; invalid IDs and self-escalation.');
} finally { await db.close(); }
