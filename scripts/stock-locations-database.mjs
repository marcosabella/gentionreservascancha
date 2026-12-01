import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {prepareStockLocationMigration} from './local-app/stock-location-migration.mjs';

const [mode,client='r24-padel']=process.argv.slice(2);
const project={'r24-padel':'qsvdpdifygmzdawxfyqv','padel-center':'zcixnnzxxkylotbjudhk'}[client];
assert(project&&['audit','apply','verify','setup-r24'].includes(mode),'Expected audit|apply|verify|setup-r24 r24-padel|padel-center');
const version='20261201170000',name='stock_by_location';
const source=readFileSync(`supabase/migrations/${version}_${name}.sql`,'utf8');
mkdirSync('dev/release.local',{recursive:true});
function query(sql,label){
 const file=`dev/release.local/${client}-stock-locations-${label}.sql`;writeFileSync(file,sql);
 const out=execFileSync('supabase',['db','query','--linked','--project-ref',project,'--file',file,'--output','json'],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe'],maxBuffer:16*1024*1024});
 return JSON.parse(out.slice(out.indexOf('{'),out.lastIndexOf('}')+1)).rows;
}
const counts=`jsonb_build_object('users',(SELECT count(*) FROM public.user_profiles),'courts',(SELECT count(*) FROM public.courts),
 'products',(SELECT count(*) FROM public.consumables),'bookings',(SELECT count(*) FROM public.bookings),'sales',(SELECT count(*) FROM public.sales),
 'movements',(SELECT count(*) FROM public.stock_movements),'accounts',(SELECT count(*) FROM public.current_account_entries),
 'cash_movements',(SELECT count(*) FROM public.cash_movements),'stock_quantity',(SELECT coalesce(sum(stock_quantity),0) FROM public.consumables))`;
const summary=`SELECT ${counts} counts,
 (SELECT name FROM supabase_migrations.schema_migrations WHERE version='${version}') migration,
 (SELECT md5(statements[1]) FROM supabase_migrations.schema_migrations WHERE version='${version}') digest,
 EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='20261201150000') court_scope_prerequisite,
 to_regclass('public.stock_locations')::text locations_table,
 (SELECT jsonb_agg(jsonb_build_object('id',id,'name',name)) FROM public.courts) courts;`;
const before=query(summary,'audit')[0];
if(mode==='audit'){console.log(JSON.stringify({project,...before}));process.exit(0);}
if(mode==='apply'&&!before.migration){
 assert(before.court_scope_prerequisite&&!before.locations_table,'Unexpected schema state; migration not started');
 const backup=query(`SELECT
 (SELECT jsonb_agg(to_jsonb(p)) FROM public.consumables p) products,
 (SELECT jsonb_agg(to_jsonb(c)) FROM public.courts c) courts,
 (SELECT jsonb_agg(to_jsonb(s)) FROM public.stock_source_totals s) source_totals,
 (SELECT jsonb_agg(jsonb_build_object('name',p.oid::regprocedure::text,'definition',pg_get_functiondef(p.oid))) FROM pg_proc p
   WHERE p.pronamespace='public'::regnamespace AND p.prokind='f' AND p.proname IN ('inventory_apply','inventory_reconcile','inventory_save_product','inventory_move','cash_save_sale','employee_mutate','save_shared_sale','management_report_data')) functions,
 (SELECT jsonb_agg(to_jsonb(p)) FROM pg_policies p WHERE schemaname='public') policies;`,'backup');
 writeFileSync(`dev/release.local/${client}-stock-locations-before-${Date.now()}.json`,JSON.stringify({project,before,backup},null,2));
 query(`BEGIN;
 SELECT pg_advisory_xact_lock(29120000); SET LOCAL lock_timeout='15s';
 CREATE TEMP TABLE stock_location_before AS SELECT ${counts} counts;
 ${prepareStockLocationMigration(source).replace(/^\s*(BEGIN|COMMIT);[ \t]*\r?$/gm,'')}
 DO $preserve$ BEGIN IF (SELECT counts FROM stock_location_before) IS DISTINCT FROM (SELECT ${counts}) THEN
 RAISE EXCEPTION 'Migration must preserve records and existing stock'; END IF; END $preserve$;
 INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES('${version}','${name}',ARRAY[$location_source$${source}$location_source$]);
 COMMIT; SELECT 'committed' status;`,'apply');
}
const after=query(summary,'verify')[0];
assert.equal(after.migration,name);assert.equal(after.digest,createHash('md5').update(source).digest('hex'));
if(mode==='setup-r24'){
 assert.equal(client,'r24-padel');
 // Never guess a warehouse from incomplete/ambiguous court names.
 assert.equal(after.courts.length,3);
 assert.equal(after.courts.filter(c=>/caam/i.test(c.name)).length,1);
 assert.equal(after.courts.filter(c=>/roja|verde/i.test(c.name)).length,2);
 query(`BEGIN;SELECT pg_advisory_xact_lock(29120000);
 SELECT set_config('request.jwt.claims',(SELECT jsonb_build_object('sub',id,'role','authenticated')::text FROM public.user_profiles WHERE role='admin' AND is_active ORDER BY created_at LIMIT 1),true);
 DO $setup$ DECLARE principal uuid; caam uuid; c record; BEGIN
  SELECT id INTO STRICT principal FROM public.stock_locations WHERE is_default;
  PERFORM public.stock_save_location(principal,'R24');
  SELECT id INTO caam FROM public.stock_locations WHERE lower(name)='caam';
  IF caam IS NULL THEN SELECT id INTO caam FROM public.stock_save_location(NULL,'CAAM'); END IF;
  FOR c IN SELECT id,name FROM public.courts LOOP
   PERFORM public.stock_assign_court(c.id,CASE WHEN c.name~*'caam' THEN caam ELSE principal END);
  END LOOP;
 END $setup$;COMMIT;SELECT true configured;`,'setup');
}
const checks=query(`SELECT
 (SELECT count(*) FROM public.stock_locations WHERE is_default) defaults,
 (SELECT count(*) FROM public.consumables p JOIN public.product_location_stock s ON s.product_id=p.id
   JOIN public.stock_locations l ON l.id=s.location_id AND l.is_default
   WHERE (p.stock_enabled,p.stock_quantity,p.stock_minimum) IS DISTINCT FROM (s.stock_enabled,s.stock_quantity,s.stock_minimum)) legacy_balance_mismatches,
 has_function_privilege('authenticated','public.inventory_move_at(uuid,uuid,text,integer,text)','EXECUTE') scoped_moves,
 has_function_privilege('anon','public.inventory_move_at(uuid,uuid,text,integer,text)','EXECUTE') anonymous_moves,
 has_function_privilege('authenticated','public.inventory_apply_at(uuid,uuid,integer,text,text,text,uuid)','EXECUTE') direct_apply,
 has_table_privilege('authenticated','public.product_location_stock','UPDATE') direct_stock_update,
 (SELECT count(*) FROM pg_class WHERE oid IN ('public.stock_locations'::regclass,'public.product_location_stock'::regclass) AND relrowsecurity) protected_tables,
 (SELECT jsonb_agg(jsonb_build_object('court',c.name,'location',l.name)) FROM public.courts c JOIN public.stock_locations l ON l.id=c.stock_location_id) court_locations,
 (SELECT jsonb_agg(jsonb_build_object('location',l.name,'units',coalesce((SELECT sum(s.stock_quantity) FROM public.product_location_stock s WHERE s.location_id=l.id),0))) FROM public.stock_locations l) inventory;`,'checks')[0];
assert.equal(checks.defaults,1);assert.equal(checks.legacy_balance_mismatches,0);assert.equal(checks.protected_tables,2);
assert(checks.scoped_moves&&!checks.anonymous_moves&&!checks.direct_apply&&!checks.direct_stock_update);
const result={client,project,before,after,checks,netlifyPublished:false,at:new Date().toISOString()};
mkdirSync('supabase/releases',{recursive:true});writeFileSync(`supabase/releases/${client}-stock-locations-verification.json`,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result));
