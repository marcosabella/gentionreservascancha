import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const [mode, client = 'r24-padel'] = process.argv.slice(2);
const project = { 'r24-padel': 'qsvdpdifygmzdawxfyqv', 'padel-center': 'zcixnnzxxkylotbjudhk' }[client];
assert(project && ['audit','apply','verify'].includes(mode), 'Expected audit|apply|verify r24-padel|padel-center');
const version='20261201150000', name='employee_court_access';
const source=readFileSync(`supabase/migrations/${version}_${name}.sql`,'utf8');
mkdirSync('dev/release.local',{recursive:true});
function query(sql,label){
  const file=`dev/release.local/${client}-court-access-${label}.sql`;
  writeFileSync(file,sql);
  const out=execFileSync('supabase',['db','query','--linked','--project-ref',project,'--file',file,'--output','json'],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe'],maxBuffer:8*1024*1024});
  return JSON.parse(out.slice(out.indexOf('{'),out.lastIndexOf('}')+1)).rows;
}
const countsSql=`jsonb_build_object('users',(SELECT count(*) FROM public.user_profiles),'auth_users',(SELECT count(*) FROM auth.users),
 'courts',(SELECT count(*) FROM public.courts),'bookings',(SELECT count(*) FROM public.bookings),
 'recurring',(SELECT count(*) FROM public.recurring_bookings),'blocks',(SELECT count(*) FROM public.court_unavailabilities),
 'players',(SELECT count(*) FROM public.players),'sales',(SELECT count(*) FROM public.sales),
 'account_entries',(SELECT count(*) FROM public.current_account_entries),'cash_movements',(SELECT count(*) FROM public.cash_movements))`;
const summarySql=`SELECT ${countsSql} counts,
 (SELECT name FROM supabase_migrations.schema_migrations WHERE version='${version}') migration,
 (SELECT md5(statements[1]) FROM supabase_migrations.schema_migrations WHERE version='${version}') digest,
 EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='user_profiles' AND column_name='court_ids') scope_column,
 to_regprocedure('public.management_report_data(date,date)')::text reports,
 EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='20261117130000') reports_prerequisite;`;
const before=query(summarySql,'audit')[0];
if(mode==='audit'){console.log(JSON.stringify({client,project,...before}));process.exit(0);}
if(mode==='apply'&&!before.migration){
  assert(before.reports_prerequisite && before.reports && !before.scope_column,'Unexpected schema state; migration not started');
  const backup=query(`SELECT pg_get_functiondef('public.management_report_data(date,date)'::regprocedure) report_definition,
    (SELECT jsonb_agg(to_jsonb(p)) FROM pg_policies p WHERE schemaname='public') policies;`,'backup');
  const backupPath=`dev/release.local/${client}-court-access-before-${Date.now()}.json`;
  writeFileSync(backupPath,JSON.stringify({project,before,backup},null,2));
  const sql=`BEGIN;
    SELECT pg_advisory_xact_lock(61201150000::bigint);
    SET LOCAL lock_timeout='15s';
    CREATE TEMP TABLE court_access_before AS SELECT ${countsSql} counts;
    ${source.replace(/^\s*(BEGIN|COMMIT);[ \t]*\r?$/gm,'')}
    DO $preserve$ BEGIN IF (SELECT counts FROM court_access_before) IS DISTINCT FROM (${`SELECT ${countsSql}`}) THEN
      RAISE EXCEPTION 'Migration must preserve existing records'; END IF; END $preserve$;
    INSERT INTO supabase_migrations.schema_migrations(version,name,statements)
      VALUES('${version}','${name}',ARRAY[$court_access_source$${source}$court_access_source$]);
    COMMIT; SELECT 'committed' status;`;
  query(sql,'apply');
}
const after=query(summarySql,'verify')[0];
assert.equal(after.migration,name);
assert.equal(after.digest,createHash('md5').update(source).digest('hex'));
assert(after.scope_column);
const checks=query(`SELECT
 (SELECT count(*) FROM pg_policies WHERE schemaname='public' AND policyname='employee_court_scope' AND permissive='RESTRICTIVE') scoped_tables,
 (SELECT count(*) FROM pg_trigger WHERE tgname='employee_court_scope_guard' AND NOT tgisinternal AND tgenabled='O') mutation_guards,
 EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='validate_employee_court_assignment' AND NOT tgisinternal AND tgenabled='O') assignment_guard,
 has_column_privilege('authenticated','public.user_profiles','court_ids','SELECT') scope_readable,
 has_column_privilege('authenticated','public.user_profiles','court_ids','UPDATE') scope_editable,
 has_function_privilege('authenticated','public.management_report_data(date,date)','EXECUTE') reports_callable,
 has_function_privilege('authenticated','public.court_scope_base_management_report_data(date,date)','EXECUTE') base_reports_callable,
 has_function_privilege('anon','public.employee_can_access_court(uuid)','EXECUTE') anonymous_helper_callable,
 (SELECT count(*) FROM public.user_profiles WHERE court_ids IS NOT NULL) restricted_profiles;`,'checks')[0];
assert.equal(checks.scoped_tables,9);assert.equal(checks.mutation_guards,9);assert(checks.assignment_guard&&checks.scope_readable&&checks.reports_callable);
assert(!checks.scope_editable&&!checks.base_reports_callable&&!checks.anonymous_helper_callable);
assert.deepEqual(before.counts,after.counts);
const result={client,project,before,after,checks,recordsPreserved:true,at:new Date().toISOString()};
mkdirSync('supabase/releases',{recursive:true});
writeFileSync(`supabase/releases/${client}-employee-court-access-verification.json`,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result));
