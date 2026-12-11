import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const [mode, client='padel-center'] = process.argv.slice(2);
assert(['audit','apply','verify'].includes(mode), 'Expected audit|apply|verify');
const project = { 'padel-center':'zcixnnzxxkylotbjudhk', 'r24-padel':'qsvdpdifygmzdawxfyqv' }[client];
assert(project, 'Expected padel-center|r24-padel');
const version='20261211120000', name='announcement_delivery_read_status';
const source=readFileSync(`supabase/migrations/${version}_${name}.sql`,'utf8');
const digest=createHash('md5').update(source).digest('hex');
mkdirSync('dev/release.local',{recursive:true});
function query(sql,label) {
  const file=`dev/release.local/${client}-announcement-read-status-${label}.sql`;
  writeFileSync(file,sql);
  try {
    const output=execFileSync('supabase',['db','query','--linked','--project-ref',project,'--file',file,'--output','json'],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe'],maxBuffer:8*1024*1024});
    return JSON.parse(output.slice(output.indexOf('{'),output.lastIndexOf('}')+1)).rows;
  } catch (error) { throw new Error(error.stderr?.toString() || error.message); }
}
const summary=`SELECT
 (SELECT name FROM supabase_migrations.schema_migrations WHERE version='${version}') migration,
 (SELECT md5(statements[1]) FROM supabase_migrations.schema_migrations WHERE version='${version}') digest,
 EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='player_announcement_push_history' AND column_name='player_id') player_column,
 (SELECT count(*) FROM public.player_announcements) announcements,
 (SELECT count(*) FROM public.player_announcement_push_history) history_rows,
 (SELECT count(*) FROM public.player_announcement_recipients WHERE read_at IS NOT NULL) read_receipts,
 (SELECT jsonb_agg(to_jsonb(x)) FROM (SELECT title,created_at FROM public.player_announcements ORDER BY created_at DESC LIMIT 3) x) recent;`;
const before=query(summary,'audit')[0];
if(mode==='audit') { console.log(JSON.stringify({project,...before})); process.exit(0); }
if(mode==='apply'&&!before.migration) {
  assert(!before.player_column,'Unrecorded partial migration requires review');
  const backup=query(`SELECT jsonb_agg(jsonb_build_object('name',oid::regprocedure::text,'definition',pg_get_functiondef(oid))) definitions FROM pg_proc WHERE oid IN ('public.capture_announcement_push_history()'::regprocedure,'public.admin_player_announcement_deliveries(uuid,uuid)'::regprocedure)`,'backup');
  writeFileSync(`dev/release.local/${client}-announcement-read-status-backup.json`,JSON.stringify(backup,null,2)+'\n');
  query(`BEGIN;
    SET LOCAL lock_timeout='15s'; SET LOCAL statement_timeout='90s';
    SELECT pg_advisory_xact_lock(612111200);
    ${source.replace(/^\s*(BEGIN|COMMIT);[ \t]*\r?$/gm,'')}
    INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES('${version}','${name}',ARRAY[$read_status_source$${source}$read_status_source$]);
    COMMIT; SELECT 'committed' status;`,'apply');
}
const after=query(summary,'verify')[0];
assert.equal(after.migration,name); assert.equal(after.digest,digest); assert(after.player_column);
const checks=query(`SELECT
 has_function_privilege('authenticated','public.admin_player_announcement_deliveries(uuid,uuid)','EXECUTE') authenticated_execute,
 has_function_privilege('anon','public.admin_player_announcement_deliveries(uuid,uuid)','EXECUTE') anonymous_execute,
 has_function_privilege('authenticated','public.capture_announcement_push_history()','EXECUTE') direct_capture,
 (SELECT relrowsecurity FROM pg_class WHERE oid='public.player_announcement_push_history'::regclass) history_rls,
 (SELECT count(*) FROM pg_trigger WHERE tgname='capture_announcement_push_history' AND tgrelid='public.booking_push_deliveries'::regclass AND tgenabled='O') history_trigger,
 (SELECT count(*) FROM public.player_announcement_push_history WHERE player_id IS NOT NULL) linked_history,
 (SELECT position('reader_tracked' IN prosrc)>0 FROM pg_proc WHERE oid='public.admin_player_announcement_deliveries(uuid,uuid)'::regprocedure) read_status_enabled;`,'checks')[0];
assert(checks.authenticated_execute&&!checks.anonymous_execute&&!checks.direct_capture&&checks.history_rls&&checks.read_status_enabled);
assert.equal(checks.history_trigger,1);
query(`BEGIN;
 SELECT set_config('request.jwt.claims',(SELECT jsonb_build_object('sub',id,'role','authenticated')::text FROM public.user_profiles WHERE role='admin' AND is_active ORDER BY created_at LIMIT 1),true);
 SELECT set_config('app.read_status_target',(SELECT id::text FROM public.player_announcements ORDER BY created_at DESC LIMIT 1),true);
 SET LOCAL ROLE authenticated;
 SELECT jsonb_array_length(public.admin_player_announcement_deliveries(nullif(current_setting('app.read_status_target',true),'')::uuid)) returned_rows;
 ROLLBACK;`,'rpc');
const result={project,before,after,checks,at:new Date().toISOString()};
mkdirSync('supabase/releases',{recursive:true});
writeFileSync(`supabase/releases/${client}-announcement-read-status-verification.json`,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({project,...after,...checks}));
