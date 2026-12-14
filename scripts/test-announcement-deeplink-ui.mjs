import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import React from 'react';

const compiled=await build({entryPoints:['src/components/PlayerAnnouncements.tsx'],bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',external:['react','react-dom','lucide-react'],plugins:[{
  name:'mock-announcements',setup(builder) { builder.onLoad({filter:/[\\/]services[\\/]playerAnnouncementsService\.ts$/},()=>({contents:'export const playerAnnouncementsService=globalThis.__service;',loader:'ts'})); }
}]});
const registration=await build({entryPoints:['src/utils/registerPwa.ts'],bundle:true,write:false,format:'iife',globalName:'PwaRegistration',define:{'import.meta.env.PROD':'true','import.meta.env.BASE_URL':'"./"'}});
const id='10000000-0000-4000-8000-000000000001', secondId='10000000-0000-4000-8000-000000000002';
const message={id,title:'Mensaje antiguo exacto',body:'**Te esperamos** 🎾',created_at:'2026-10-01T12:00:00Z',read_at:null};
const flush=()=>new Promise(setImmediate);
const nodes=tree=>!tree||typeof tree!=='object'?[]:Array.isArray(tree)?tree.flatMap(nodes):[tree,...nodes(tree.props?.children)];
const text=tree=>Array.isArray(tree)?tree.map(text).join(''):tree&&typeof tree==='object'?text(tree.props?.children):String(tree??'');
function surface() { return {listeners:new Map(),addEventListener(event,handler){if(!this.listeners.has(event))this.listeners.set(event,new Set());this.listeners.get(event).add(handler);},removeEventListener(event,handler){this.listeners.get(event)?.delete(handler);},fire(event,data){[...(this.listeners.get(event)||[])].forEach(handler=>handler(data));}}; }
function harness({url='https://example.test/',visible=true,get=async()=>message,read=async()=>{}}={}) {
  const owner={slots:[],index:0,effects:[],dirty:true,tree:null};
  const document=Object.assign(surface(),{visibilityState:visible?'visible':'hidden',readyState:'complete',baseURI:'https://example.test/'});
  const worker=Object.assign(surface(),{register:async()=>undefined});
  const window=Object.assign(surface(),{location:new URL(url),setInterval(){return 1;},clearInterval(){}});
  window.history={state:null,replaceState(_state,_title,target){window.location=new URL(target);}};
  const calls={get:[],read:[]};
  const service={list:async()=>({items:[],unreadCount:calls.read.length?0:1}),get:async target=>{calls.get.push(target);return get(target);},read:async target=>{assert(text(owner.tree).includes('Mensaje'),'Read is registered only after message render');calls.read.push(target);return read(target);}};
  const equal=(a,b)=>a&&b&&a.length===b.length&&a.every((value,index)=>Object.is(value,b[index]));
  const react={...React,
    useState(initial){const index=owner.index++;if(!(index in owner.slots))owner.slots[index]=typeof initial==='function'?initial():initial;return [owner.slots[index],value=>{const next=typeof value==='function'?value(owner.slots[index]):value;if(!Object.is(next,owner.slots[index])){owner.slots[index]=next;owner.dirty=true;}}];},
    useRef(initial){const index=owner.index++;return owner.slots[index]??={current:initial};},
    useCallback(callback,deps){const index=owner.index++,previous=owner.slots[index];if(!previous||!equal(previous.deps,deps))owner.slots[index]={callback,deps};return owner.slots[index].callback;},
    useEffect(callback,deps){const index=owner.index++,previous=owner.slots[index];if(!previous||!equal(previous.deps,deps))owner.effects.push(()=>{previous?.cleanup?.();owner.slots[index]={deps,callback,cleanup:callback(),effect:true};});},
  };
  const module={exports:{}},require=createRequire(import.meta.url);
  const context={module,exports:module.exports,require:name=>name==='react'?react:require(name),__service:service,document,window,navigator:{serviceWorker:worker},URL,Date};
  runInNewContext(compiled.outputFiles[0].text,context);
  const modal={open:false,showModal(){this.open=true;},close(){this.open=false;nodes(owner.tree).find(node=>node.type==='dialog').props.onClose();}};
  function render(){owner.index=0;owner.dirty=false;owner.tree=module.exports.default({userId:'user'});nodes(owner.tree).find(node=>node.type==='dialog').ref.current=modal;}
  function commit(){for(const effect of owner.effects.splice(0))effect();}
  async function settle(){for(let n=0;n<20;n++){if(owner.dirty)render();commit();await flush();if(!owner.dirty&&!owner.effects.length)return;}throw Error('Unsettled rendering');}
  function cleanup(){owner.slots.filter(slot=>slot?.effect).forEach(slot=>slot.cleanup?.());}
  function strictRemount(){cleanup();owner.slots.filter(slot=>slot?.effect).forEach(slot=>{slot.deps=undefined;});owner.dirty=true;}
  function click(label){const button=nodes(owner.tree).find(node=>node.type==='button'&&(text(node)===label||node.props['aria-label']===label));assert(button,label);button.props.onClick();}
  function registerEarly(){runInNewContext(registration.outputFiles[0].text+';PwaRegistration.registerPwa();',context);}
  return {owner,window,document,worker,calls,modal,render,commit,settle,cleanup,strictRemount,click,registerEarly};
}

let app=harness({url:`https://example.test/?playerAnnouncement=${id}`});
app.render();app.commit(); await flush();
assert.equal(app.calls.read.length,0,'Fetching alone does not mark a message read');
await app.settle();
assert(app.modal.open);assert(text(app.owner.tree).includes(message.title));assert.deepEqual(app.calls.get,[id]);assert.deepEqual(app.calls.read,[id]);
assert(!app.window.location.search.includes('playerAnnouncement'));app.cleanup();

app=harness();app.registerEarly();
app.worker.fire('message',{data:{type:'OPEN_PLAYER_ANNOUNCEMENT',id}});
assert.equal(app.window.location.searchParams.get('playerAnnouncement'),id,'Destination survives while login/main app has not mounted');
await app.settle();assert(app.modal.open);assert.deepEqual(app.calls.read,[id]);app.cleanup();

app=harness();await app.settle();app.worker.fire('message',{data:{type:'OPEN_PLAYER_ANNOUNCEMENT',id}});await app.settle();
assert(text(app.owner.tree).includes(message.title));assert.deepEqual(app.calls.read,[id]);app.cleanup();

app=harness({url:`https://example.test/?playerAnnouncement=${id}`,visible:false});await app.settle();
assert.equal(app.calls.read.length,0,'Hidden app does not register a read');
app.document.visibilityState='visible';app.document.fire('visibilitychange');await app.settle();assert.deepEqual(app.calls.read,[id]);app.cleanup();

app=harness({url:`https://example.test/?playerAnnouncement=${id}`});app.render();app.commit();app.strictRemount();await app.settle();
assert(text(app.owner.tree).includes(message.title));assert.equal(app.calls.read.length,1,'StrictMode must not lose the consumed link or double-read');app.cleanup();

let resolveOld;
app=harness({url:`https://example.test/?playerAnnouncement=${id}`,get:()=>new Promise(resolve=>{resolveOld=resolve;})});await app.settle();
app.modal.close();await app.settle();resolveOld(message);await app.settle();assert.equal(app.calls.read.length,0,'Closing before content loads does not mark it read');app.cleanup();

const pending=new Map();
app=harness({get:target=>new Promise(resolve=>pending.set(target,resolve))});await app.settle();
app.worker.fire('message',{data:{type:'OPEN_PLAYER_ANNOUNCEMENT',id}});app.worker.fire('message',{data:{type:'OPEN_PLAYER_ANNOUNCEMENT',id:secondId}});
pending.get(secondId)({...message,id:secondId,title:'Mensaje segundo'});await app.settle();pending.get(id)(message);await app.settle();
assert(text(app.owner.tree).includes('Mensaje segundo'));assert.deepEqual(app.calls.read,[secondId],'Late responses cannot replace/read an older target');app.cleanup();

app=harness({url:`https://example.test/?playerAnnouncement=${id}`,get:async()=>{throw Error('Denied');}});await app.settle();
assert(text(app.owner.tree).includes('No se pudo abrir'));assert.equal(app.calls.read.length,0,'Unavailable or unauthorized messages cannot be read');app.cleanup();

let failRead=true;
app=harness({url:`https://example.test/?playerAnnouncement=${id}`,read:async()=>{if(failRead)throw Error('Offline');}});await app.settle();
assert(text(app.owner.tree).includes('No se pudo marcar'));failRead=false;app.click('Volver a intentar');await app.settle();assert.equal(app.calls.read.length,2);app.cleanup();
console.log('PASS: exact push target, warm/cold startup, pending login, old messages, visible-read timing, StrictMode, closed dialog, races, denied message and retry.');
