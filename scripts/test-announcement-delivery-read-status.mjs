import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSync } from 'esbuild';
import { PGlite } from '../tmp/stock-test/node_modules/@electric-sql/pglite/dist/index.js';

const compiled = buildSync({ entryPoints: ['src/utils/announcementStatus.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { deliveryReadStatus } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`);
const id = n => `10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const db = new PGlite();
try {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE TABLE public.players(id uuid PRIMARY KEY,name text);
    CREATE TABLE public.user_profiles(id uuid PRIMARY KEY,player_id uuid);
    CREATE TABLE public.player_announcements(id uuid PRIMARY KEY);
    CREATE TABLE public.player_announcement_recipients(announcement_id uuid,user_id uuid,player_id uuid,read_at timestamptz);
    CREATE TABLE public.booking_push_subscriptions(id uuid PRIMARY KEY,user_id uuid);
    CREATE TABLE public.booking_push_deliveries(id uuid PRIMARY KEY,announcement_id uuid,subscription_id uuid REFERENCES public.booking_push_subscriptions ON DELETE CASCADE,delivery_type text,state text,attempts integer,last_status integer,next_attempt_at timestamptz,created_at timestamptz,finished_at timestamptz);
    CREATE TABLE public.player_announcement_push_history(id uuid PRIMARY KEY,announcement_id uuid,player_name text,state text,attempts integer,last_status integer,next_attempt_at timestamptz,created_at timestamptz,finished_at timestamptz,updated_at timestamptz DEFAULT now());
    CREATE FUNCTION public.app_is_active_admin() RETURNS boolean LANGUAGE sql AS $$ SELECT current_setting('test.admin',true)='yes' $$;
    INSERT INTO public.player_announcements VALUES('${id(100)}');`);
  for (let n=1;n<=2;n++) {
    await db.query('INSERT INTO public.players VALUES($1,$2)',[id(n),`Jugador ${n}`]);
    await db.query('INSERT INTO public.user_profiles VALUES($1,$1)',[id(n)]);
    await db.query('INSERT INTO public.booking_push_subscriptions VALUES($1,$1)',[id(n)]);
    await db.query("INSERT INTO public.booking_push_deliveries VALUES($1,$2,$1,'announcement','sent',1,201,NULL,now(),now())",[id(n),id(100)]);
    await db.query("INSERT INTO public.player_announcement_push_history(id,announcement_id,player_name,state,attempts,created_at) VALUES($1,$2,$3,'sent',1,now())",[id(n),id(100),`Jugador ${n}`]);
    await db.query('INSERT INTO public.player_announcement_recipients VALUES($1,$2,$2,$3)',[id(100),id(n),n===1?'2026-12-10T11:28:13Z':null]);
  }
  await db.query("INSERT INTO public.player_announcement_push_history(id,announcement_id,player_name,state,attempts,created_at) VALUES($1,$2,'Histórico sin vínculo','sent',1,now())",[id(3),id(100)]);
  await db.exec(readFileSync('supabase/migrations/20261211120000_announcement_delivery_read_status.sql','utf8'));
  await db.exec('CREATE TRIGGER capture_announcement_push_history AFTER INSERT OR UPDATE OR DELETE ON public.booking_push_deliveries FOR EACH ROW EXECUTE FUNCTION public.capture_announcement_push_history()');
  await db.exec("SET test.admin='yes'");
  const deliveries = async (target=id(100),before=null) => (await db.query('SELECT public.admin_player_announcement_deliveries($1,$2) AS items',[target,before])).rows[0].items;
  const rows = await deliveries();
  assert.equal(deliveryReadStatus(rows[0]),'Leído');
  assert.equal(deliveryReadStatus(rows[1]),'No leído');
  assert.equal(deliveryReadStatus(rows[2]),'Sin datos', 'Never guess identity from a name');
  assert.equal(deliveryReadStatus({}),'Sin datos', 'Older API response is not mistaken for unread');
  await db.query('DELETE FROM public.booking_push_subscriptions WHERE id=$1',[id(1)]);
  assert.equal(deliveryReadStatus((await deliveries())[0]),'Leído','Removing a subscription retains player identity');
  await db.query("INSERT INTO public.booking_push_deliveries VALUES($1,$2,$3,'announcement','queued',0,NULL,NULL,now(),NULL)",[id(4),id(100),id(2)]);
  assert.equal(deliveryReadStatus((await deliveries())[3]),'No leído','Trigger captures new delivery recipient');
  await db.query('UPDATE public.player_announcement_recipients SET read_at=now() WHERE player_id=$1',[id(2)]);
  assert.equal(deliveryReadStatus((await deliveries())[1]),'Leído');
  assert.equal(deliveryReadStatus((await deliveries())[3]),'Leído','Reading applies to player across devices');
  assert.equal((await deliveries(id(100),id(2))).length,2);
  assert.deepEqual(await deliveries(id(999)),[]);
  await db.exec("SET test.admin='no'");
  await assert.rejects(deliveries(),/Solo administradores/);
  const rights = (await db.query("SELECT has_function_privilege('authenticated','public.admin_player_announcement_deliveries(uuid,uuid)','EXECUTE') AS allowed,has_function_privilege('anon','public.admin_player_announcement_deliveries(uuid,uuid)','EXECUTE') AS anonymous")).rows[0];
  assert.equal(rights.allowed,true); assert.equal(rights.anonymous,false);
  console.log('PASS: read/unread status, unknown historical identity, persistent recipient tracking, multiple devices, pagination and admin-only access.');
} finally { await db.close(); }
