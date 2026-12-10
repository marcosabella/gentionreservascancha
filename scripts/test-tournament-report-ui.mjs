import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {JSDOM} from '../tmp/tournament-ui.local/node_modules/jsdom/lib/api.js';

const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost:5173/'});
globalThis.window=dom.window;globalThis.document=dom.window.document;
Object.defineProperty(globalThis,'navigator',{value:dom.window.navigator,configurable:true});
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
globalThis.reportCalls=[];
const {default:React,act}=await import('react');
const {createRoot}=await import('react-dom/client');
const output=await build({
  entryPoints:['src/components/TournamentManager.tsx'],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',
  external:['react','react/jsx-runtime'],define:{'import.meta.env':'{}'},
  plugins:[{name:'mock-report-export',setup(builder){
    builder.onResolve({filter:/\/tournamentReport$/},args=>args.importer.endsWith('TournamentManager.tsx') ? {path:'report',namespace:'mock'} : undefined);
    builder.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:`
      export const tournamentReportChoices=[{id:'roster',label:'Nómina de inscriptos'},{id:'zones',label:'Zonas'},{id:'schedule',label:'Horarios generales'},{id:'scheduleByZone',label:'Horarios por zona'}];
      export async function exportTournamentReport(tournament,options,print){globalThis.reportCalls.push({tournament,options,print});}
    `,loader:'js'}));
  }}],
});
const module={exports:{}};
new Function('require','module','exports',output.outputFiles[0].text)(createRequire(import.meta.url),module,module.exports);
const Manager=module.exports.default;
const tournament={id:'selected',name:'Torneo seleccionado en pantalla',isActive:true,pairs:[],zones:[],playoffRounds:[],matches:[],createdAt:'2026-12-03'};
const root=createRoot(document.getElementById('root'));
await act(async()=>root.render(React.createElement(Manager,{tournaments:[tournament],players:[],isAdmin:true,canDelete:false,onSave:async()=>tournament,onDelete:()=>{}})));
const button=label=>[...document.querySelectorAll('button')].find(element=>element.textContent.trim()===label);
const click=async element=>{assert(element,'Expected control is present');await act(async()=>element.click());};
assert.equal(document.querySelector('[role="dialog"]'),null);
await click(button('Imprimir / PDF'));
let dialog=document.querySelector('[role="dialog"]');
assert(dialog,'Clicking the report button immediately renders a visible modal without native dialog APIs');
assert(dialog.textContent.includes(tournament.name));
assert.equal(dialog.querySelectorAll('input[type="checkbox"]:checked').length,5);
await click(dialog.querySelector('input[type="checkbox"]'));
assert(button('Imprimir').disabled&&button('Exportar a PDF').disabled,'No sections disables both actions');
await click(dialog.querySelectorAll('input[type="checkbox"]')[1]);
assert(!button('Imprimir').disabled);
await click(button('Exportar a PDF'));
assert.equal(document.querySelector('[role="dialog"]'),null,'Successful export closes the options modal');
assert.deepEqual(reportCalls[0].options.sections,['roster']);
assert.equal(reportCalls[0].tournament.id,tournament.id);
assert.equal(reportCalls[0].print,false);
await click(button('Imprimir / PDF'));
await click(button('Imprimir'));
assert.equal(reportCalls[1].print,true);
assert.deepEqual(reportCalls[1].options.sections,['roster'],'Printing uses the same selected sections as PDF export');
assert.equal(document.querySelector('[role="dialog"]'),null);
await click(button('Imprimir / PDF'));
await click(button('Cancelar'));
assert.equal(document.querySelector('[role="dialog"]'),null);
await click(button('Imprimir / PDF'));
await act(async()=>document.querySelector('[role="dialog"]').dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true})));
assert.equal(document.querySelector('[role="dialog"]'),null,'Escape closes the modal');
await act(async()=>root.unmount());dom.window.close();
console.log('PASS: report button opens the modal; section selection; correct tournament; print/PDF actions; empty selection; successful export, cancel and Escape cleanup.');
