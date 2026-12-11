import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const [mode,client]=process.argv.slice(2);
const project={'padel-center':'zcixnnzxxkylotbjudhk','r24-padel':'qsvdpdifygmzdawxfyqv'}[client];
assert(project&&['audit','apply','verify'].includes(mode),'Expected audit|apply|verify padel-center|r24-padel');
const version='20261211140000',name='user_last_activity';
const source=readFileSync(`supabase/migrations/${version}_${name}.sql`,'utf8');
const digest=createHash('md5').update(source).digest('hex');
mkdirSync('dev/release.local',{recursive:true});
function query(sql,label) {
  const file=`dev/release.local/${client}-user-activity-${label}.sql`;
  writeFileSync(file,sql);
  try {
    const output=execFileSync('supabase',['db','query','--linked','--project-ref',project,'--file',file,'--output','json'],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe'],maxBuffer:8*1024*1024});
    return JSON.parse(output.slice(output.indexOf('{'),output.lastIndexOf('}')+1)).rows;
  } catch(error) { throw new Error(error.stderr?.toString()||error.message); }
}
const summary=`SELECT
 (SELECT name FROM supabase_migrations.schema_migrations WHERE version='${version}') migration,
 (SELECT md5(statements[1]) FROM supabase_migrations.schema_migrations WHERE version='${version}') digest,
 EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='user_profiles' AND column_name='last_active_at') activity_column,
 to_regprocedure('public.record_user_activity()')::text activity_rpc,
 (SELECT count(*) FROM public.user_profiles) profiles,
 (SELECT count(*) FROM public.user_profiles WHERE last_login IS NOT NULL) profiles_with_login;`;
const before=query(summary,'audit')[0];
if(mode==='audit') { console.log(JSON.stringify({client,project,...before})); process.exit(0); }
if(mode==='apply'&&!before.migration) {
  assert(!before.activity_column&&!before.activity_rpc,'Unrecorded partial schema requires review');
  query(`BEGIN;
    SET LOCAL lock_timeout='15s'; SET LOCAL statement_timeout='90s';
    SELECT pg_advisory_xact_lock(612111400);
    LOCK TABLE public.user_profiles IN ACCESS EXCLUSIVE MODE;
    CREATE TEMP TABLE activity_before ON COMMIT DROP AS SELECT id,last_login FROM public.user_profiles;
    ${source.replace(/^\s*(BEGIN|COMMIT);[ \t]*\r?$/gm,'')}
    DO $preserve$ BEGIN
      IF EXISTS(SELECT 1 FROM activity_before b FULL JOIN public.user_profiles p ON p.id=b.id
        WHERE b.id IS NULL OR p.id IS NULL OR b.last_login IS DISTINCT FROM p.last_login)
        OR EXISTS(SELECT 1 FROM public.user_profiles WHERE last_active_at IS NOT NULL) THEN
        RAISE EXCEPTION 'Migration must preserve profiles/logins and must not invent activity';
      END IF;
    END $preserve$;
    INSERT INTO supabase_migrations.schema_migrations(version,name,statements)
      VALUES('${version}','${name}',ARRAY[$activity_source$${source}$activity_source$]);
    COMMIT; SELECT 'committed' status;`,'apply');
}
const after=query(summary,'verify')[0];
assert.equal(after.migration,name); assert.equal(after.digest,digest); assert(after.activity_column&&after.activity_rpc);
const checks=query(`SELECT
 has_function_privilege('authenticated','public.record_user_activity()','EXECUTE') authenticated_execute,
 has_function_privilege('anon','public.record_user_activity()','EXECUTE') anonymous_execute,
 has_column_privilege('authenticated','public.user_profiles','last_active_at','UPDATE') direct_activity_update,
 (SELECT relrowsecurity FROM pg_class WHERE oid='public.user_profiles'::regclass) profiles_rls,
 (SELECT prosecdef AND proconfig @> ARRAY['search_path=""'] FROM pg_proc WHERE oid='public.record_user_activity()'::regprocedure) secured_rpc,
 (SELECT pronargs FROM pg_proc WHERE oid='public.record_user_activity()'::regprocedure) rpc_parameters,
 (SELECT count(*) FROM public.user_profiles WHERE last_active_at IS NOT NULL) profiles_with_activity;`,'checks')[0];
assert(checks.authenticated_execute&&!checks.anonymous_execute&&!checks.direct_activity_update&&checks.profiles_rls&&checks.secured_rpc);
assert.equal(checks.rpc_parameters,0);
const result={client,project,before,after,checks,at:new Date().toISOString(),interfacePublished:false,functionsDeployed:false};
mkdirSync('supabase/releases',{recursive:true});
writeFileSync(`supabase/releases/${client}-user-activity-verification.json`,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({client,project,...after,...checks}));
