import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// This release is deliberately pinned to R24, never the shared client migration.
const project='qsvdpdifygmzdawxfyqv';
const mode=process.argv[2];
assert(['audit','apply','verify','smoke','site'].includes(mode),'Expected audit|apply|verify|smoke|site');
const version='20261218120000',name='cash_by_location';
const source=readFileSync(`supabase/client-migrations/r24-padel/${version}_${name}.sql`,'utf8');
const digest=createHash('md5').update(source).digest('hex');
const local='dev/release.local';mkdirSync(local,{recursive:true});
if(mode==='site'){
  const url='https://r24padel.netlify.app';
  const response=await fetch(`${url}/?cash-locations=${Date.now()}`,{cache:'no-store'});
  assert(response.ok,'R24 page unavailable');
  const html=await response.text(),asset=html.match(/src="([^"]+\.js)"/)?.[1];
  assert(asset&&readFileSync('dist/r24-padel/index.html','utf8').includes(asset),'Unexpected published build');
  const script=await fetch(new URL(asset,url),{cache:'no-store'});assert(script.ok,'Published script unavailable');
  const bytes=Buffer.from(await script.arrayBuffer()),bundle=bytes.toString('utf8');
  const localAsset=`dist/r24-padel/${asset.replace(/^\.\//,'').replace(/^\//,'')}`;
  assert(bytes.equals(readFileSync(localAsset)),'Published JavaScript differs from prepared build');
  for(const marker of ['Sede de la caja','Sede donde se cobra','stock_location_id',project])assert(bundle.includes(marker),`Missing R24 feature: ${marker}`);
  assert(!bundle.includes('General anterior (hist'),'Obsolete general-history selector is still published');
  assert(!bundle.includes('zcixnnzxxkylotbjudhk'),'Padel Center endpoint must not be present');
  const result={url,project,matchingBuild:true,siteCashSelector:true,accountPaymentLocation:true,physicalSitesOnly:true,at:new Date().toISOString()};
  writeFileSync('supabase/releases/r24-padel-cash-locations-site-verification.json',JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify(result));process.exit(0);
}
function query(sql,label){
  const file=`${local}/r24-cash-locations-${label}.sql`;writeFileSync(file,sql);
  const out=execFileSync('supabase',['db','query','--linked','--project-ref',project,'--file',file,'--output','json'],{
    encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe'],maxBuffer:64*1024*1024,
  });
  return JSON.parse(out.slice(out.indexOf('{'),out.lastIndexOf('}')+1)).rows;
}
const counts=`jsonb_build_object('players',(SELECT count(*) FROM public.players),'bookings',(SELECT count(*) FROM public.bookings),
  'sales',(SELECT count(*) FROM public.sales),'accounts',(SELECT count(*) FROM public.current_account_entries),
  'cash_sessions',(SELECT count(*) FROM public.cash_sessions),'cash_movements',(SELECT count(*) FROM public.cash_movements),
  'cash_amount',(SELECT coalesce(sum(amount),0) FROM public.cash_movements),
  'stock_movements',(SELECT count(*) FROM public.stock_movements))`;
const summary=`SELECT ${counts} counts,
  (SELECT jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY name) FROM public.stock_locations) locations,
  (SELECT jsonb_agg(jsonb_build_object('id',s.id,'opened_at',s.opened_at,'opening_amount',s.opening_amount,
    'expected_cash',s.opening_amount+coalesce((SELECT sum(m.amount) FROM public.cash_movements m WHERE m.session_id=s.id AND m.method='cash'),0)))
    FROM public.cash_sessions s WHERE s.closed_at IS NULL AND s.deleted_at IS NULL) active_sessions,
  EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='cash_sessions' AND column_name='stock_location_id') installed,
  (SELECT name FROM supabase_migrations.schema_migrations WHERE version='${version}') migration,
  (SELECT md5(statements[1]) FROM supabase_migrations.schema_migrations WHERE version='${version}') digest,
  (SELECT count(*) FROM public.user_profiles WHERE role='admin' AND is_active) active_admins,
  position('result:=public.location_base_employee_mutate(resource,action,record_id,payload);' IN pg_get_functiondef('public.employee_mutate(text,text,uuid,jsonb)'::regprocedure))>0 compatible_employee_wrapper;`;
const before=query(summary,`${mode}-before`)[0];
writeFileSync(`${local}/r24-cash-locations-${mode}-before.json`,JSON.stringify({project,...before},null,2));
if(mode==='audit'){console.log(JSON.stringify({project,...before}));process.exit(0);}
assert.deepEqual(before.locations.map(l=>l.name).sort(),['CAAM','R24'],'Unexpected R24 sites');
assert(before.active_admins>0,'No active administrator available');
if(mode==='apply'&&!before.installed){
  assert(!before.migration&&before.compatible_employee_wrapper,'Unexpected migration/function state');
  assert((before.active_sessions??[]).length<=1,'Unexpected number of general registers');
  const backup=query(`SELECT
    (SELECT jsonb_agg(to_jsonb(s)) FROM public.cash_sessions s) sessions,
    (SELECT jsonb_agg(to_jsonb(m)) FROM public.cash_movements m) movements,
    (SELECT jsonb_agg(to_jsonb(a)) FROM public.cash_audit a) audit,
    (SELECT jsonb_agg(to_jsonb(b)) FROM public.cash_source_balances b) source_balances,
    (SELECT jsonb_agg(to_jsonb(e)) FROM public.current_account_entries e) accounts,
    (SELECT jsonb_agg(jsonb_build_object('signature',p.oid::regprocedure::text,'definition',pg_get_functiondef(p.oid)))
      FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.prokind='f'
      AND p.proname IN ('cash_command','cash_command_basic','cash_capture','employee_mutate')) functions,
    (SELECT jsonb_agg(to_jsonb(p)) FROM pg_policies p WHERE schemaname='public' AND tablename IN ('cash_sessions','cash_movements','cash_audit','current_account_entries')) policies;`,'backup');
  const backupPath=`${local}/r24-cash-locations-backup-${Date.now()}.json`;
  writeFileSync(backupPath,JSON.stringify({project,at:new Date().toISOString(),before,backup},null,2));
  const executable=source.replace(/^\s*(BEGIN|COMMIT);[ \t]*\r?$/gm,'');
  const result=query(`BEGIN;
    SET LOCAL lock_timeout='15s'; SET LOCAL statement_timeout='90s';
    SELECT pg_advisory_xact_lock(29120000); SELECT pg_advisory_xact_lock(19160000);
    CREATE TEMP TABLE transition_counts AS SELECT ${counts} counts;
    SELECT set_config('request.jwt.claims',(SELECT jsonb_build_object('sub',id,'role','authenticated')::text
      FROM public.user_profiles WHERE role='admin' AND is_active ORDER BY created_at,id LIMIT 1),true);
    CREATE TEMP TABLE transition_closure(session_id uuid,expected numeric,counted numeric,difference numeric);
    DO $close$ DECLARE s public.cash_sessions; expected numeric; counted numeric; BEGIN
      FOR s IN SELECT * FROM public.cash_sessions WHERE closed_at IS NULL AND deleted_at IS NULL FOR UPDATE LOOP
        SELECT s.opening_amount+coalesce(sum(amount) FILTER(WHERE method='cash'),0) INTO expected FROM public.cash_movements WHERE session_id=s.id;
        counted:=greatest(expected,0);
        PERFORM public.cash_command('close',jsonb_build_object('sessionId',s.id,'counted',counted,'retained',0,
          'notes','Cierre técnico autorizado para habilitar cajas por sede durante el período de prueba. Se utiliza el saldo del sistema como importe contado, sin arqueo físico; fondo reservado 0.'));
        INSERT INTO transition_closure VALUES(s.id,expected,counted,counted-expected);
      END LOOP;
    END $close$;
    CREATE TEMP TABLE preserved_sessions AS SELECT id,to_jsonb(s) snapshot FROM public.cash_sessions s;
    ${executable}
    DO $preserve$ BEGIN
      IF (SELECT counts FROM transition_counts) IS DISTINCT FROM (SELECT ${counts}) THEN RAISE EXCEPTION 'Migration changed operational records'; END IF;
      IF EXISTS(SELECT 1 FROM preserved_sessions old JOIN public.cash_sessions s ON s.id=old.id
        WHERE old.snapshot IS DISTINCT FROM (to_jsonb(s)-'stock_location_id')) THEN RAISE EXCEPTION 'Migration changed historical sessions'; END IF;
    END $preserve$;
    INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES('${version}','${name}',ARRAY[$r24_source$${source}$r24_source$]);
    COMMIT;
    SELECT 'committed' status,(SELECT jsonb_agg(to_jsonb(c)) FROM transition_closure c) closure;
  `,'apply');
  writeFileSync(`${local}/r24-cash-locations-application.json`,JSON.stringify({project,backupPath,result,at:new Date().toISOString()},null,2));
  console.log(JSON.stringify({project,applied:true,...result[0]}));
}
const after=query(summary,`${mode}-after`)[0];
assert(after.installed&&after.migration===name&&after.digest===digest,'Migration verification failed');
const checks=query(`SELECT
  (SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND indexname='cash_one_open') open_index,
  (SELECT count(*) FROM public.cash_sessions WHERE stock_location_id IS NULL AND closed_at IS NULL AND deleted_at IS NULL) active_general,
  (SELECT count(*) FROM pg_policies WHERE schemaname='public' AND policyname IN ('cash_location_scope','cash_audit_location_scope','cash_account_location_scope') AND permissive='RESTRICTIVE') restrictive_policies,
  has_function_privilege('authenticated','public.cash_command(text,jsonb)','EXECUTE') commands,
  has_function_privilege('authenticated','public.cash_record_at(uuid,text,uuid,text,numeric,boolean)','EXECUTE') direct_receipt,
  has_function_privilege('authenticated','public.cash_command_basic(text,jsonb)','EXECUTE') basic_command,
  has_table_privilege('authenticated','public.cash_sessions','UPDATE') direct_update;`,'checks')[0];
assert(checks.open_index.includes('(stock_location_id)')&&checks.active_general===0&&checks.restrictive_policies===3);
assert(checks.commands&&!checks.direct_receipt&&!checks.basic_command&&!checks.direct_update);
if(mode==='smoke'){
  query(`BEGIN;
    SET LOCAL lock_timeout='15s'; SET LOCAL statement_timeout='30s';
    SELECT pg_advisory_xact_lock(29120000); SELECT pg_advisory_xact_lock(19160000);
    SELECT set_config('request.jwt.claims',(SELECT jsonb_build_object('sub',id,'role','authenticated')::text
      FROM public.user_profiles WHERE role='admin' AND is_active ORDER BY created_at,id LIMIT 1),true);
    DO $smoke$ DECLARE r24 uuid; caam uuid; a uuid; b uuid; rejected boolean:=false; BEGIN
      SELECT id INTO STRICT r24 FROM public.stock_locations WHERE name='R24';
      SELECT id INTO STRICT caam FROM public.stock_locations WHERE name='CAAM';
      IF EXISTS(SELECT 1 FROM public.cash_sessions WHERE closed_at IS NULL AND deleted_at IS NULL) THEN
        RAISE EXCEPTION 'Do not run smoke test while a real register is open'; END IF;
      a:=public.cash_command('open',jsonb_build_object('amount',0,'locationId',r24,'notes','Prueba transaccional sin persistencia'));
      b:=public.cash_command('open',jsonb_build_object('amount',0,'locationId',caam,'notes','Prueba transaccional sin persistencia'));
      BEGIN
        PERFORM public.cash_command('open',jsonb_build_object('amount',0,'locationId',r24));
      EXCEPTION WHEN OTHERS THEN
        IF SQLERRM NOT LIKE '%Ya hay una caja abierta%' THEN RAISE; END IF;
        rejected:=true;
      END;
      IF NOT rejected THEN RAISE EXCEPTION 'Duplicate site opening was not blocked'; END IF;
      PERFORM public.cash_command('close',jsonb_build_object('sessionId',a,'locationId',r24,'counted',0,'retained',0));
      IF NOT EXISTS(SELECT 1 FROM public.cash_sessions WHERE id=b AND closed_at IS NULL) THEN
        RAISE EXCEPTION 'Closing R24 affected CAAM'; END IF;
      PERFORM public.cash_command('close',jsonb_build_object('sessionId',b,'locationId',caam,'counted',0,'retained',0));
    END $smoke$;
    ROLLBACK;
    SELECT true transactional_test_passed;
  `,'smoke');
  const post=query(summary,'smoke-cleanup')[0];
  assert.deepEqual(post.counts,after.counts,'Smoke test must leave no financial records');
  console.log(JSON.stringify({project,smoke:true,rolledBack:true,countsUnchanged:true}));
}
mkdirSync('supabase/releases',{recursive:true});
writeFileSync('supabase/releases/r24-padel-cash-locations-verification.json',JSON.stringify({project,before,after,checks,at:new Date().toISOString()},null,2)+'\n');
console.log(JSON.stringify({project,verified:true,counts:after.counts,checks}));
