import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const client=process.argv[2];
const config={
  'padel-center':{project:'zcixnnzxxkylotbjudhk',url:'https://padelcenter.netlify.app'},
  'r24-padel':{project:'qsvdpdifygmzdawxfyqv',url:'https://r24padel.netlify.app'},
}[client];
assert(config,'Expected padel-center|r24-padel');
const request=url=>fetch(url,{cache:'no-store',signal:AbortSignal.timeout(30000)});
const page=await request(config.url+'/?verify='+Date.now()); assert.equal(page.status,200);
const html=await page.text();
const asset=html.match(/src="([^"]+\.js)"/)?.[1]; assert(asset,'Missing application bundle');
const response=await request(new URL(asset,config.url)); assert.equal(response.status,200);
const bundle=await response.text();
const localHtml=readFileSync(`dist/${client}/index.html`,'utf8'); assert(localHtml.includes(asset),'Published app differs from this release');
assert(bundle.includes(config.project),'Incorrect database');
for(const text of ['Última actividad','Último inicio de sesión','Actualizar usuarios','record_user_activity','lastActiveAt']) assert(bundle.includes(text),`Missing ${text}`);
for(const text of ['Los avisos push muestran texto y emojis.','Seleccioná texto y aplicá un formato.','Podés usar emojis que no estén entre los sugeridos.']) assert(!bundle.includes(text),`Removed legend is still present: ${text}`);
const functions=JSON.parse(execFileSync('supabase',['functions','list','--project-ref',config.project,'--output','json'],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']}));
const endpoint=functions.find(item=>item.name==='get-all-users');
assert.equal(endpoint?.status,'ACTIVE'); assert.equal(endpoint.verify_jwt,false);
const unauthorized=await request(`https://${config.project}.supabase.co/functions/v1/get-all-users`);
assert.equal(unauthorized.status,401,'User list must require an authenticated administrator');
const result={client,...config,currentBuild:true,userActivity:true,removedLegends:true,userFunction:{version:endpoint.version,updatedAt:endpoint.updated_at,status:endpoint.status},anonymousAccessDenied:true,at:new Date().toISOString()};
writeFileSync(`supabase/releases/${client}-user-activity-publication.json`,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result));
