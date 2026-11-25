import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {randomUUID} from 'node:crypto';
const source=fs.readFileSync('src/components/TournamentManager.tsx','utf8');
const {transformSync}=await import('esbuild');
const extract=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
const code=transformSync(extract('  const persistDraft =','  const activeTournaments =')+extract('  const isPlayerAlreadyInTournament =','  const openPairSearch =')+'\nglobalThis.addPair = addPair;', {loader:'ts',target:'es2022'}).code;
async function scenario(fail=false){
 const saved=[],alerts=[];let draft={name:'Test',pairs:[],zones:[],matches:[],playoffRounds:[],isActive:false};
 const ctx={crypto:{randomUUID},players:[{id:'p1',name:'Ana'}],pairPlayer1:'p1',pairPlayer2:'',savingRef:{current:false},setSaving(){},setSaveMessage(){},setDraft(value){draft=value;ctx.draft=value;},setSelectedId(id){ctx.selectedId=id;},setPairPlayer1(value){ctx.pairPlayer1=value;},setPairPlayer2(){},alert(message){alerts.push(message);},onSave:async value=>{saved.push(value);return fail?undefined:{...value,id:'saved-id',createdAt:'today'};},draft};
 vm.runInNewContext(code,ctx);
 await ctx.addPair();
 if(fail){assert.equal(draft.pairs.length,0);assert.equal(ctx.pairPlayer1,'p1');}
 else{assert.equal(saved.length,1);assert.equal(draft.pairs[0].player1Id,'p1');assert.equal(ctx.selectedId,'saved-id');ctx.pairPlayer1='p1';await ctx.addPair();assert.equal(saved.length,1);assert.equal(alerts.length,1);}
}
await scenario();await scenario(true);
console.log('PASS: inscription persists immediately, retains new tournament ID, rejects duplicates and preserves input on save failure.');
