import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const [mode, client] = process.argv.slice(2);
const project = { 'padel-center': 'zcixnnzxxkylotbjudhk', 'r24-padel': 'qsvdpdifygmzdawxfyqv' }[client];
assert(project && ['audit', 'test', 'apply', 'verify'].includes(mode), 'Expected audit|test|apply|verify and padel-center|r24-padel');
const version = '20261212120000', name = 'guest_sale_current_account';
mkdirSync('dev/release.local', { recursive: true });
function query(sql, label) {
  const file = `dev/release.local/${client}-guest-credit-${label}.sql`;
  writeFileSync(file, sql);
  try {
    const output = execFileSync('supabase', ['db', 'query', '--linked', '--project-ref', project, '--file', file, '--output', 'json'],
      { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 8 * 1024 * 1024 });
    return JSON.parse(output.slice(output.indexOf('{'), output.lastIndexOf('}') + 1)).rows;
  } catch (error) { throw new Error(error.stderr?.toString() || error.message); }
}
const inspection = `SELECT
  EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='${version}' AND name='${name}') applied,
  to_regprocedure('public.save_shared_sale_before_guest_credit(text,uuid,jsonb)')::text original,
  pg_get_functiondef('public.save_shared_sale(text,uuid,jsonb)'::regprocedure) definition,
  (SELECT count(*) FROM public.players) players,
  (SELECT count(*) FROM public.sales) sales,
  (SELECT count(*) FROM public.current_account_entries) accounts,
  (SELECT count(*) FROM public.consumables) products,
  (SELECT jsonb_agg(column_name) FROM information_schema.columns WHERE table_schema='public' AND table_name='consumables') product_columns`;
const [before] = query(inspection, 'before');
writeFileSync(`dev/release.local/${client}-guest-credit-backup.json`, JSON.stringify(before, null, 2));
if (mode === 'audit') { console.log(JSON.stringify({ project, ...before })); process.exit(0); }
const source = readFileSync(`supabase/migrations/${version}_${name}.sql`, 'utf8');
if (mode === 'test') {
  const executable = before.applied ? '' : source.replace(/^\s*(BEGIN|COMMIT);[ \t]*\r?$/gm, '');
  const checks = readFileSync('scripts/test-guest-sale-credit.sql', 'utf8').replace(/^\s*(BEGIN|ROLLBACK);[ \t]*\r?$/gm, '');
  query(`BEGIN; SET LOCAL lock_timeout='15s'; SET LOCAL statement_timeout='45s';
    ${executable}\n${checks}\nROLLBACK; SELECT 'PASS: guest credit, edit, rollback and collision protection' result;`, 'transaction-test');
  console.log(JSON.stringify({project, test: 'PASS', rolledBack: true}));
  process.exit(0);
}
if (mode === 'apply' && !before.applied) {
  assert(!before.original, 'Wrapper already exists without migration history; review before applying');
  const executable = source.replace(/^\s*(BEGIN|COMMIT);[ \t]*\r?$/gm, '');
  query(`BEGIN; SET LOCAL lock_timeout='15s'; SELECT pg_advisory_xact_lock(12122026);
    ${executable}
    INSERT INTO supabase_migrations.schema_migrations(version,name,statements)
    VALUES('${version}','${name}',ARRAY[$guest_credit_source$${source}$guest_credit_source$]);
    COMMIT; SELECT 'committed' status;`, 'apply');
}
const [after] = query(inspection, 'after');
assert(after.applied && after.original && after.definition.includes('save_shared_sale_before_guest_credit'), 'Migration verification failed');
const [permissions] = query(`SELECT has_function_privilege('authenticated','public.save_shared_sale(text,uuid,jsonb)','EXECUTE') callable,
  has_function_privilege('anon','public.save_shared_sale(text,uuid,jsonb)','EXECUTE') anonymous,
  has_function_privilege('authenticated','public.save_shared_sale_before_guest_credit(text,uuid,jsonb)','EXECUTE') bypass,
  EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.players'::regclass AND tgname='player_credit_authorization' AND NOT tgisinternal) credit_guard`, 'permissions');
assert(permissions.callable && !permissions.anonymous && !permissions.bypass && permissions.credit_guard, 'Unexpected RPC permissions');
const report = { project, version, applied: after.applied, permissions,
  beforeCounts: { players: before.players, sales: before.sales, accounts: before.accounts },
  afterCounts: { players: after.players, sales: after.sales, accounts: after.accounts }, at: new Date().toISOString() };
writeFileSync(`supabase/releases/${client}-guest-credit-verification.json`, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
