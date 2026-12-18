import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,writeFileSync} from 'node:fs';

const project='qsvdpdifygmzdawxfyqv';
const sessionId='b31291ef-5985-4fce-b6fd-bb8e25dc1445';
const mode=process.argv[2];
assert(['audit','apply','verify'].includes(mode),'Expected audit|apply|verify');
const local='dev/release.local';mkdirSync(local,{recursive:true});
function query(sql,label){
  const file=`${local}/r24-assign-cash-caam-${label}.sql`;writeFileSync(file,sql);
  const result=execFileSync('supabase',['db','query','--linked','--project-ref',project,'--file',file,'--output','json'],{
    encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe'],maxBuffer:16*1024*1024,
  });
  return JSON.parse(result.slice(result.indexOf('{'),result.lastIndexOf('}')+1)).rows;
}
const summary=`SELECT
  (SELECT to_jsonb(s) FROM public.cash_sessions s WHERE id='${sessionId}') session,
  (SELECT id FROM public.stock_locations WHERE name='CAAM') caam,
  (SELECT jsonb_agg(jsonb_build_object('id',s.id,'opened_at',s.opened_at,'closed_at',s.closed_at,'location',l.name,'counted',s.counted_cash) ORDER BY s.opened_at)
    FROM public.cash_sessions s LEFT JOIN public.stock_locations l ON l.id=s.stock_location_id) sessions,
  (SELECT jsonb_agg(jsonb_build_object('source_type',m.source_type,'source_id',m.source_id,'method',m.method,'amount',m.amount,
    'source_location',coalesce(b.stock_location_id,sa.stock_location_id,a.stock_location_id)))
    FROM public.cash_movements m LEFT JOIN public.bookings b ON m.source_type='booking' AND b.id=m.source_id
    LEFT JOIN public.sales sa ON m.source_type='sale' AND sa.id=m.source_id
    LEFT JOIN public.current_account_entries a ON m.source_type='account' AND a.id=m.source_id WHERE m.session_id='${sessionId}') movements;
`;
const before=query(summary,`${mode}-before`)[0];
assert(before.session&&before.caam,'Expected R24 cash session and CAAM site');
assert(before.session.closed_at&&!before.session.deleted_at,'Expected the closed trial session');
if(mode==='audit'){console.log(JSON.stringify({project,...before}));process.exit(0);}
if(mode==='apply'){
  assert(before.session.stock_location_id===null||before.session.stock_location_id===before.caam,'The cash session is already assigned elsewhere');
  const backup=query(`SELECT
    (SELECT to_jsonb(s) FROM public.cash_sessions s WHERE id='${sessionId}') session,
    (SELECT jsonb_agg(to_jsonb(m)) FROM public.cash_movements m WHERE session_id='${sessionId}') movements,
    (SELECT jsonb_agg(to_jsonb(a)) FROM public.cash_audit a WHERE session_id='${sessionId}') audit;`,'backup');
  writeFileSync(`${local}/r24-assign-cash-caam-backup-${Date.now()}.json`,JSON.stringify({project,backup},null,2));
  query(`BEGIN;
    SET LOCAL lock_timeout='15s';
    SELECT pg_advisory_xact_lock(29120000);SELECT pg_advisory_xact_lock(19160000);
    DO $assign$ DECLARE s public.cash_sessions; location uuid; actor uuid; who text; after_state jsonb; before_movements jsonb; BEGIN
      SELECT id INTO STRICT location FROM public.stock_locations WHERE name='CAAM';
      SELECT * INTO STRICT s FROM public.cash_sessions WHERE id='${sessionId}' FOR UPDATE;
      IF s.closed_at IS NULL OR s.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'Expected the closed trial session'; END IF;
      IF s.stock_location_id=location THEN RETURN; END IF;
      IF s.stock_location_id IS NOT NULL THEN RAISE EXCEPTION 'Session is already assigned to another location'; END IF;
      SELECT id,username INTO STRICT actor,who FROM public.user_profiles WHERE role='admin' AND is_active ORDER BY created_at,id LIMIT 1;
      SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) INTO before_movements FROM public.cash_movements m WHERE m.session_id=s.id;
      UPDATE public.cash_sessions SET stock_location_id=location WHERE id=s.id RETURNING to_jsonb(cash_sessions) INTO after_state;
      IF (after_state-'stock_location_id') IS DISTINCT FROM (to_jsonb(s)-'stock_location_id') THEN RAISE EXCEPTION 'Cash totals or closing changed'; END IF;
      IF before_movements IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.cash_movements m WHERE session_id=s.id) THEN RAISE EXCEPTION 'Ledger changed'; END IF;
      INSERT INTO public.cash_audit(session_id,actor_id,actor_name,action,reason,before_data,after_data)
        VALUES(s.id,actor,who,'assign_location','Asignación a CAAM indicada expresamente por el propietario. Se conservan todos los movimientos y el arqueo de cierre.',to_jsonb(s),after_state);
    END $assign$;
    COMMIT;
    SELECT true assigned;
  `,'apply');
}
const after=query(summary,`${mode}-after`)[0];
assert.equal(after.session.stock_location_id,after.caam);
const oldCash={...before.session},newCash={...after.session};delete oldCash.stock_location_id;delete newCash.stock_location_id;
assert.deepEqual(newCash,oldCash,'Closing and totals must remain intact');
assert.deepEqual(after.movements,before.movements,'Movements must remain intact');
mkdirSync('supabase/releases',{recursive:true});
const result={project,sessionId,location:'CAAM',counted:after.session.counted_cash,difference:after.session.difference,movements:after.movements?.length??0,verified:true,at:new Date().toISOString()};
writeFileSync('supabase/releases/r24-padel-cash-caam-assignment.json',JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result));
