import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { build, buildSync } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PGlite } from '../tmp/stock-test/node_modules/@electric-sql/pglite/dist/index.js';

const compiled = buildSync({ entryPoints:['src/utils/userActivity.ts'], bundle:true, write:false, format:'cjs', platform:'node' });
const surface = () => ({
  listeners:new Map(),
  addEventListener(event,handler) { if(!this.listeners.has(event)) this.listeners.set(event,new Set()); this.listeners.get(event).add(handler); },
  removeEventListener(event,handler) { this.listeners.get(event)?.delete(handler); },
  fire(event) { this.listeners.get(event)?.forEach(handler=>handler()); },
});
const document=surface(), window=surface(), navigator={onLine:true};
document.visibilityState='visible';
let now=100000, calls=0;
const module={exports:{}};
runInNewContext(compiled.outputFiles[0].text,{module,exports:module.exports,document,window,navigator,Date:class extends Date { static now(){return now;} }});
const {startUserActivityTracking:start}=module.exports;
const flush=()=>new Promise(setImmediate);
let stop=start(async()=>{calls++;});
await flush(); assert.equal(calls,1,'Opening an existing authenticated session counts');
document.fire('pointerdown'); window.fire('focus'); await flush(); assert.equal(calls,1,'Throttle duplicate foreground/activity events');
now+=120000; await flush(); assert.equal(calls,1,'Idle tabs do not report activity');
document.visibilityState='hidden'; document.fire('visibilitychange'); document.fire('keydown'); await flush(); assert.equal(calls,1,'Ignore background activity');
document.visibilityState='visible'; document.fire('visibilitychange'); await flush(); assert.equal(calls,2,'Returning to the app counts without logging in');
now+=61000; document.fire('scroll'); await flush(); assert.equal(calls,3);
now+=61000; navigator.onLine=false; document.fire('pointerdown'); await flush(); assert.equal(calls,3);
navigator.onLine=true; window.fire('online'); await flush(); assert.equal(calls,4);
stop(); now+=61000; document.fire('keydown'); window.fire('focus'); await flush(); assert.equal(calls,4,'Logging out cleans up activity listeners');
assert([...document.listeners.values(),...window.listeners.values()].every(handlers=>handlers.size===0));
stop=start(async()=>{calls++;return false;}); await flush(); now+=61000; window.fire('focus'); await flush(); assert.equal(calls,5,'Missing migration disables further attempts'); stop();
stop=start(async()=>{calls++;throw Error('offline');}); await flush(); now+=61000; document.fire('keydown'); await flush(); assert.equal(calls,7,'Transient failures do not break the app and can retry'); stop();
stop=start(async()=>{calls++;}); stop(); await flush(); assert.equal(calls,7,'Disposed tracker cannot submit a queued report');

const db=new PGlite();
const p1='10000000-0000-4000-8000-000000000001', p2='10000000-0000-4000-8000-000000000002';
try {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.user',true),'')::uuid $$;
    CREATE TABLE public.user_profiles(id uuid PRIMARY KEY,is_active boolean,last_login timestamptz);
    INSERT INTO public.user_profiles VALUES('${p1}',true,'2026-12-01T12:00:00Z'),('${p2}',true,NULL);`);
  await db.exec(readFileSync('supabase/migrations/20261211140000_user_last_activity.sql','utf8'));
  const profile=async id=>(await db.query('SELECT * FROM public.user_profiles WHERE id=$1',[id])).rows[0];
  assert.equal((await profile(p1)).last_active_at,null,'No inferred historical activity');
  await db.query("SELECT set_config('test.user',$1,false)",[p1]);
  await db.exec('SET ROLE authenticated; SELECT public.record_user_activity(); RESET ROLE');
  const first=await profile(p1);
  assert(first.last_active_at); assert.equal(new Date(first.last_login).toISOString(),'2026-12-01T12:00:00.000Z');
  assert.equal((await profile(p2)).last_active_at,null,'Can only record self');
  await db.exec('SET ROLE authenticated; SELECT public.record_user_activity(); RESET ROLE');
  assert.equal(new Date((await profile(p1)).last_active_at).toISOString(),new Date(first.last_active_at).toISOString(),'Server throttles across tabs/devices');
  await db.query("UPDATE public.user_profiles SET last_active_at=now()-interval '2 minutes' WHERE id=$1",[p1]);
  await db.exec('SET ROLE authenticated; SELECT public.record_user_activity(); RESET ROLE');
  assert(new Date((await profile(p1)).last_active_at)>=new Date(first.last_active_at));
  await db.exec('SET ROLE authenticated');
  await assert.rejects(db.query('UPDATE public.user_profiles SET last_active_at=now() WHERE id=$1',[p2]),/permission denied/);
  await db.exec('RESET ROLE');
  await db.query('UPDATE public.user_profiles SET is_active=false WHERE id=$1',[p1]);
  await assert.rejects(db.exec('SELECT public.record_user_activity()'),/Sesión activa requerida/);
  await db.exec("SELECT set_config('test.user','',false)");
  await assert.rejects(db.exec('SELECT public.record_user_activity()'),/Sesión activa requerida/);
  const privileges=(await db.query("SELECT has_function_privilege('authenticated','public.record_user_activity()','EXECUTE') allowed,has_function_privilege('anon','public.record_user_activity()','EXECUTE') anonymous")).rows[0];
  assert(privileges.allowed&&!privileges.anonymous);
} finally { await db.close(); }

const ui=buildSync({stdin:{contents:"export {default as Users} from './src/components/UserManagement';",resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',external:['react','react-dom','lucide-react'],define:{'import.meta.env':'{}'}});
const uiModule={exports:{}};
runInNewContext(ui.outputFiles[0].text,{module:uiModule,exports:uiModule.exports,require:createRequire(import.meta.url)});
const html=renderToStaticMarkup(React.createElement(uiModule.exports.Users,{users:[{id:p1,username:'Ana',role:'player',isActive:true,lastLogin:'2026-12-01T12:00:00Z',lastActiveAt:'2026-12-11T18:45:00Z'},{id:p2,username:'Juan',role:'player',isActive:true}],players:[],courts:[],currentUser:{id:'admin',role:'admin'},onRefresh:async()=>{}}));
assert(html.includes('Último inicio de sesión')); assert(html.includes('Última actividad')); assert(html.includes('Sin registros')); assert(html.includes('Actualizar usuarios'));
assert(html.includes('1 de diciembre de 2026')&&html.includes('11 de diciembre de 2026'));
assert(html.includes('09:00')&&html.includes('15:45'),'Both dates use Argentina time');

const endpoint=await build({entryPoints:['supabase/functions/get-all-users/index.ts'],bundle:true,write:false,platform:'node',format:'cjs',plugins:[{
  name:'mock-edge-runtime',setup(builder) {
    builder.onResolve({filter:/^(npm:|jsr:)/},args=>({path:args.path,namespace:'mock'}));
    builder.onLoad({filter:/.*/,namespace:'mock'},args=>({contents:args.path.startsWith('npm:')?'export const createClient=()=>globalThis.__admin;':'',loader:'ts'}));
    builder.onLoad({filter:/[\\/]_shared[\\/]authorize\.ts$/},()=>({contents:'export const authorizeFunction=async()=>globalThis.__deny;',loader:'ts'}));
  }
}]});
let handler, legacy=false, failure=false, queries=0;
const context={__deny:null,__admin:{
  auth:{admin:{listUsers:async()=>({data:{users:[]},error:null})}},
  from() { return {select(fields) { queries++; return {order:async()=> legacy&&fields.includes('last_active_at') ? {data:null,error:{code:'42703',message:'column last_active_at does not exist'}} : failure ? {data:null,error:{code:'other',message:'Query failed'}} : {data:[{id:p1,username:'Ana',role:'player',is_active:true,last_login:'2026-12-01T12:00:00Z',...(!legacy?{last_active_at:'2026-12-11T18:45:00Z'}:{})}],error:null}}; }}; },
},Deno:{serve(callback){handler=callback;},env:{get(){return 'test-unused';}}},Response,Request,console:{error(){}}};
runInNewContext(endpoint.outputFiles[0].text,context);
let response=await handler(new Request('https://example.test/users'));
let result=await response.json();
assert.equal(result.users[0].lastActiveAt,'2026-12-11T18:45:00Z');
assert.equal(result.users[0].lastLogin,'2026-12-01T12:00:00Z');
legacy=true; response=await handler(new Request('https://example.test/users')); result=await response.json();
assert.equal(response.status,200); assert.equal(result.users[0].lastActiveAt,null,'Legacy database does not break user management');
legacy=false; failure=true; response=await handler(new Request('https://example.test/users')); assert.equal(response.status,400);
context.__deny=new Response('Forbidden',{status:403}); const beforeQueries=queries;
response=await handler(new Request('https://example.test/users')); assert.equal(response.status,403); assert.equal(queries,beforeQueries,'Unauthorized requests do not read user activity');
console.log('PASS: foreground activity without login, idle/background exclusion, throttling, cleanup, failures, migration permissions, unchanged login and user table.');
