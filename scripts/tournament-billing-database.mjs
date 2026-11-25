import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const [mode, client] = process.argv.slice(2);
const projects = { 'padel-center': 'zcixnnzxxkylotbjudhk', 'pura-vida': 'qsvdpdifygmzdawxfyqv' };
assert(['audit', 'apply', 'verify'].includes(mode) && projects[client], 'Expected audit|apply|verify and padel-center|pura-vida');
const version = '20261125120000', name = 'tournament_registrations';
const source = readFileSync(`supabase/migrations/${version}_${name}.sql`, 'utf8');
mkdirSync('dev/release.local', { recursive: true });
const summarySql = `SELECT
  (SELECT count(*) FROM public.tournaments) tournaments,
  (SELECT count(*) FROM public.players) players,
  (SELECT count(*) FROM public.sales) sales,
  (SELECT count(*) FROM public.current_account_entries) account_entries,
  (SELECT count(*) FROM public.cash_movements) cash_movements,
  (SELECT count(*) FROM public.stock_movements) stock_movements,
  (SELECT name FROM supabase_migrations.schema_migrations WHERE version='${version}') migration,
  EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='20261029120000') stock_prerequisite,
  EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='tournaments' AND column_name='registration_fee') fee_column,
  to_regclass('public.tournament_registrations')::text registry_table,
  to_regprocedure('public.generate_tournament_registrations(uuid,uuid[],numeric)')::text generation_rpc;`;
function query(sql, label) {
  const file = `dev/release.local/${client}-tournament-billing-${label}.sql`;
  writeFileSync(file, sql);
  const output = execFileSync('supabase', ['db', 'query', '--linked', '--project-ref', projects[client], '--file', file, '--output', 'json'], {
    encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  return JSON.parse(output.slice(output.indexOf('{'), output.lastIndexOf('}') + 1)).rows;
}
try {
  const before = query(summarySql, 'audit')[0];
  if (mode === 'audit') { console.log(JSON.stringify({ client, ...before })); process.exit(0); }
  if (mode === 'apply' && !before.migration) {
    assert(before.stock_prerequisite, 'Missing stock prerequisite migration');
    assert(!before.fee_column && !before.registry_table && !before.generation_rpc, 'Unrecorded partial schema needs review before applying');
    const sql = `BEGIN ISOLATION LEVEL REPEATABLE READ;
      SET LOCAL lock_timeout='15s'; SET LOCAL statement_timeout='90s';
      SELECT pg_advisory_xact_lock(29120000); SELECT pg_advisory_xact_lock(19160000);
      CREATE TEMP TABLE tournament_billing_before ON COMMIT DROP AS SELECT
        (SELECT count(*) FROM public.sales) sales,
        (SELECT count(*) FROM public.current_account_entries) entries,
        (SELECT count(*) FROM public.cash_movements) cash,
        (SELECT count(*) FROM public.stock_movements) stock,
        (SELECT count(*) FROM public.tournaments) tournaments,
        (SELECT count(*) FROM public.players) players;
      ${source.replace(/^\s*(BEGIN|COMMIT);[ \t]*\r?$/gm, '')}
      DO $check$ BEGIN
        IF EXISTS(SELECT 1 FROM public.tournament_registrations) OR EXISTS(SELECT 1 FROM public.tournaments WHERE registration_fee<>0) THEN
          RAISE EXCEPTION 'Activation must not issue registrations or set tournament prices';
        END IF;
        IF EXISTS(SELECT 1 FROM tournament_billing_before b WHERE
          b.sales<>(SELECT count(*) FROM public.sales) OR b.entries<>(SELECT count(*) FROM public.current_account_entries)
          OR b.cash<>(SELECT count(*) FROM public.cash_movements) OR b.stock<>(SELECT count(*) FROM public.stock_movements)
          OR b.tournaments<>(SELECT count(*) FROM public.tournaments) OR b.players<>(SELECT count(*) FROM public.players)) THEN
          RAISE EXCEPTION 'Activation must preserve existing operations';
        END IF;
      END $check$;
      INSERT INTO supabase_migrations.schema_migrations(version,name,statements)
        VALUES('${version}','${name}',ARRAY[$tournament_source$${source}$tournament_source$]);
      COMMIT; SELECT 'committed' status;`;
    query(sql, 'apply');
  }
  const after = query(summarySql, 'verify')[0];
  assert.equal(after.migration, name);
  assert(after.fee_column && after.registry_table && after.generation_rpc);
  const checks = query(`SELECT
    has_function_privilege('authenticated','public.generate_tournament_registrations(uuid,uuid[],numeric)','EXECUTE') authenticated_execute,
    has_function_privilege('anon','public.generate_tournament_registrations(uuid,uuid[],numeric)','EXECUTE') anonymous_execute,
    has_table_privilege('authenticated','public.tournament_registrations','INSERT') direct_registry_insert,
    (SELECT relrowsecurity FROM pg_class WHERE oid='public.tournament_registrations'::regclass) registry_rls,
    (SELECT count(*) FROM public.tournament_registrations) registrations;`, 'permissions')[0];
  assert.equal(checks.authenticated_execute, true);
  assert.equal(checks.anonymous_execute, false);
  assert.equal(checks.direct_registry_insert, false);
  assert.equal(checks.registry_rls, true);
  const result = { client, project: projects[client], before, after, checks, at: new Date().toISOString() };
  mkdirSync('supabase/releases', { recursive: true });
  writeFileSync(`supabase/releases/${client}-tournament-billing-verification.json`, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify({ client, ...after, ...checks }));
} catch (error) {
  console.error(error.stderr || error.message);
  process.exitCode = 1;
}
