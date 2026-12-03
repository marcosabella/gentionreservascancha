import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const mode = process.argv[2];
assert(['audit', 'apply', 'verify'].includes(mode), 'Expected audit|apply|verify');
const project = 'qsvdpdifygmzdawxfyqv';
const version = '20261203120000', name = 'product_location_assignment';
const source = readFileSync(`supabase/migrations/${version}_${name}.sql`, 'utf8');
mkdirSync('dev/release.local', { recursive: true });
function query(sql, label) {
  const file = `dev/release.local/r24-product-assignment-${label}.sql`;
  writeFileSync(file, sql);
  const output = execFileSync('supabase', ['db', 'query', '--linked', '--project-ref', project, '--file', file, '--output', 'json'],
    { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  return JSON.parse(output.slice(output.indexOf('{'), output.lastIndexOf('}') + 1)).rows;
}
const state = query(`SELECT EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='${version}') applied`, 'state')[0];
if (mode === 'apply' && !state.applied) {
  const backup = query(`SELECT (SELECT jsonb_agg(to_jsonb(s)) FROM public.product_location_stock s) stock,
    (SELECT pg_get_functiondef('public.inventory_save_product_at(uuid,jsonb,uuid)'::regprocedure)) save_function`, 'backup');
  writeFileSync(`dev/release.local/r24-product-assignment-backup-${Date.now()}.json`, JSON.stringify(backup, null, 2));
  query(`BEGIN; SET LOCAL lock_timeout='15s'; SELECT pg_advisory_xact_lock(29120000);
    CREATE TEMP TABLE assignment_before AS SELECT product_id,location_id,stock_quantity,stock_enabled,stock_minimum FROM public.product_location_stock;
    ${source.replace(/^\s*(BEGIN|COMMIT);[ \t]*\r?$/gm, '')}
    DO $check$ BEGIN IF EXISTS((SELECT * FROM assignment_before EXCEPT SELECT product_id,location_id,stock_quantity,stock_enabled,stock_minimum FROM public.product_location_stock)
      UNION ALL (SELECT product_id,location_id,stock_quantity,stock_enabled,stock_minimum FROM public.product_location_stock EXCEPT SELECT * FROM assignment_before)) THEN
      RAISE EXCEPTION 'Existing stock must be preserved'; END IF; END $check$;
    INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES('${version}','${name}',ARRAY[$source$${source}$source$]);
    COMMIT; SELECT true applied;`, 'apply');
}
if (mode === 'audit' && !state.applied) { console.log(JSON.stringify(state)); process.exit(0); }
const checks = query(`SELECT
  EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='${version}') applied,
  has_function_privilege('authenticated','public.inventory_save_product_at(uuid,jsonb,uuid)','EXECUTE') staff_can_save,
  has_function_privilege('anon','public.inventory_save_product_at(uuid,jsonb,uuid)','EXECUTE') anonymous_can_save,
  has_function_privilege('authenticated','public.assignment_base_save_product_at(uuid,jsonb,uuid)','EXECUTE') bypass,
  (SELECT count(*) FROM public.consumables p WHERE NOT EXISTS(SELECT 1 FROM public.product_location_stock s WHERE s.product_id=p.id AND s.is_assigned)) pending,
  (SELECT jsonb_agg(jsonb_build_object('product',p.name,'location',l.name)) FROM public.product_location_stock s JOIN public.consumables p ON p.id=s.product_id JOIN public.stock_locations l ON l.id=s.location_id WHERE s.is_assigned) assignments`, 'verify')[0];
assert(checks.applied && checks.staff_can_save && !checks.anonymous_can_save && !checks.bypass);
console.log(JSON.stringify(checks));
