import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {buildSync} from 'esbuild';
import {pathToFileURL} from 'node:url';

mkdirSync('tmp/pdfs',{recursive:true});
const bundle='tmp/tournament-report-test.mjs';
buildSync({entryPoints:['src/utils/tournamentReport.ts'],bundle:true,platform:'node',format:'esm',packages:'external',outfile:bundle});
const {tournamentReportSections,tournamentReportPdf,tournamentReportChoices}=await import(pathToFileURL(`${process.cwd()}/${bundle}`).href);
const pairs=Array.from({length:6},(_,n)=>({id:`p${n}`,player1Id:`a${n}`,player1Name:`Jugador ${n+1} - Martín Álvarez`,player2Id:`b${n}`,player2Name:n===5?undefined:`Jugador ${n+1} - Lucía Gómez`}));
pairs[0]={...pairs[0],player1Name:'Ezequiel Alaniz',player2Name:'Joan Leiva'};
pairs[1]={...pairs[1],player1Name:'Jorge Gomez',player2Name:'Juan Pablo Caliccio'};
const zones=[{id:'z1',name:'Zona A',pairIds:['p0','p1','p2']},{id:'z2',name:'Zona B',pairIds:['p3','p4']}];
const tournament={name:'Copa de diciembre - Categoría 6ª',pairs,zones,playoffRounds:[{id:'final',name:'Final',order:1,matchCount:1}],matches:[
  {id:'later',stage:'zone',zoneId:'z1',pair1Id:'p0',pair2Id:'p2',scheduledDate:'2026-12-05',scheduledTime:'17:00',sets:[]},
  {id:'first',stage:'zone',zoneId:'z1',pair1Id:'p0',pair2Id:'p1',scheduledDate:'2026-12-05',scheduledTime:'10:00',sets:[{pair1Games:6,pair2Games:4},{pair1Games:3,pair2Games:6},{pair1Games:7,pair2Games:6}],winnerPairId:'p0'},
  {id:'finalMatch',stage:'playoff',roundId:'final',pair1Label:'Ganador Semifinal 1',pair2Label:'Ganador Semifinal 2',scheduledDate:'2026-12-06',scheduledTime:'19:00',sets:[]},
  {id:'pending',stage:'zone',zoneId:'z2',pair1Id:'p3',pair2Id:'p4',sets:[]},
]};
const original=JSON.stringify(tournament);
const sections=tournamentReportSections(tournament);
assert.deepEqual(sections.map(section=>section[0].title),['Nómina de inscriptos','Zonas','Horarios generales','Horarios por zona']);
assert.equal(sections[0][0].rows.length,6);
assert.equal(sections[2][0].rows.length,tournament.matches.length,'The chronological general schedule is retained alongside the zone schedules');
assert.deepEqual(sections[2][0].rows.map(row=>row[1]),['10:00','17:00','19:00','A definir']);
assert.equal(sections[2][0].rows[2][2],'Final');
assert.equal(sections[2][0].rows[2][3],'Ganador Semifinal 1 vs. Ganador Semifinal 2');
assert.equal(tournamentReportSections({...tournament,matches:[{...tournament.matches[2],pair1Label:'  ',pair2Label:undefined}]})[2][0].rows[0][3],'A definir vs. A definir','Blank or legacy references retain the existing fallback');
const reordered=tournamentReportSections({...tournament,pairs:[...pairs].reverse()})[0][0].rows;
assert.deepEqual(reordered.map(row=>row[1]),pairs.map(pair=>pair.player1Name),'Roster follows zone membership order rather than registration order, with unassigned pairs last');
assert.deepEqual(reordered.map(row=>row[0]),['1','2','3','4','5','6'],'Roster numbering follows its displayed zone order');
assert.deepEqual(reordered.map(row=>row[3]),['Zona A','Zona A','Zona A','Zona B','Zona B','Sin asignar']);
assert.equal(sections[1].at(-1).group,'Sin zona asignada');
assert.deepEqual(sections[1][0].rows.map(row=>row[0]),['1','2','3']);
assert.deepEqual(sections[1][1].rows.map(row=>row[0]),['1','2'],'Each zone restarts pair numbering at one');
assert.deepEqual(sections[1].at(-1).rows.map(row=>row[0]),['1']);
assert(sections[0][0].rows.at(-1).includes('Compañero pendiente'));
assert.equal(sections[3][0].rows[0][1],'10:00');
assert.equal(sections[3][0].rows[0][3],'6-4 / 3-6 / 7-6');
assert.deepEqual(sections[3].map(group=>group.group),['Zona A','Zona B','Final'],'Schedule groups follow zone order, followed by playoff rounds');
assert.equal(sections[3][0].rows[1][1],'17:00','Matches inside each zone follow chronological order');
assert(sections[3].every(group=>group.rows.every(row=>row[2].includes(' vs. ')&&!row[2].includes('\n'))),'Each complete match is formatted on a single line');
assert.equal(sections[3][1].rows[0][0],'A definir');
assert.equal(sections[3][2].rows[0][0],'06/12/2026');
assert.equal(sections[3].reduce((count,group)=>count+group.rows.length,0),tournament.matches.length,'Every match appears exactly once');
const unknown=tournamentReportSections({...tournament,matches:[{...tournament.matches[0],zoneId:'deleted'},{...tournament.matches[2],roundId:'deleted'}]})[3];
assert(unknown.some(group=>group.group==='Zona sin definir'&&group.rows.length===1));
assert(unknown.some(group=>group.group==='Play off sin ronda'&&group.rows.length===1),'Unassigned matches remain visible');
assert.equal(JSON.stringify(tournament),original,'Export never modifies or saves a tournament');
for(const choice of tournamentReportChoices) {
  const selected=await tournamentReportPdf(tournament,{brand:{name:'PADEL CENTER'},sections:[choice.id]});
  assert.equal(selected.getNumberOfPages(),1,`Only ${choice.label} is included, without blank pages for omitted sections`);
  if(choice.id==='scheduleByZone') writeFileSync('tmp/pdfs/tournament-selected.pdf',Buffer.from(selected.output('arraybuffer')));
}
const subset=await tournamentReportPdf(tournament,{brand:{name:'PADEL CENTER'},sections:['scheduleByZone','roster']});
assert.equal(subset.getNumberOfPages(),2);
assert(subset.internal.pages[2].join('\n').includes('(Horarios por zona)'),'Selected sections retain the original report order');
await assert.rejects(tournamentReportPdf(tournament,{brand:{name:'PADEL CENTER'},sections:[]}),/al menos una/);
for(const [brand,logo,slug] of [['R24 PADEL','logo-r24-padel-transparente.png','r24'],['PADEL CENTER','logo-padel-center-transparente.png','padel-center']]) {
  const options={brand:{name:brand},date:new Date('2026-12-03T12:00:00Z')};
  const image=`data:image/png;base64,${readFileSync(`public/${logo}`).toString('base64')}`;
  const doc=await tournamentReportPdf(tournament,options,image);
  assert.equal(doc.getNumberOfPages(),4,'Roster, zones and schedule each start on their own page');
  assert(doc.internal.pages[3].join('\n').includes('(Ganador Semifinal 1 vs. Ganador Semifinal 2)'), 'General PDF schedule includes playoff references for both brands');
  assert(doc.internal.pages[4].join('\n').includes('(Ganador Semifinal 1 vs. Ganador Semifinal 2)'), 'Grouped PDF schedule includes the same references');
  assert(doc.internal.pages[3].join('\n').includes('(Ezequiel Alaniz / Joan Leiva vs. Jorge Gomez / Juan Pablo Caliccio)'), 'Both pairs and vs. are drawn together on one line');
  assert(doc.internal.pages[3].join('\n').includes('(6-4 / 3-6 / 7-6)'), 'The complete three-set result is drawn on a single line');
  writeFileSync(`tmp/pdfs/tournament-${slug}.pdf`,Buffer.from(doc.output('arraybuffer')));
}
const empty=await tournamentReportPdf({...tournament,pairs:[],zones:[],matches:[]},{brand:{name:'R24 PADEL'}});
assert.equal(empty.getNumberOfPages(),4,'Empty sections still have their own page and an explanatory message');
const bigPairs=Array.from({length:55},(_,n)=>({...pairs[n%pairs.length],id:`pair${n}`,player1Name:`Pareja ${String(n).padStart(2,'0')} - Ignacio Fernández`,player2Name:`Pareja ${String(n).padStart(2,'0')} - Valentina Pérez`}));
const big={...tournament,pairs:bigPairs,zones:Array.from({length:11},(_,n)=>({id:`zone${n}`,name:`Zona ${n+1}`,pairIds:bigPairs.slice(n*5,n*5+5).map(pair=>pair.id)})),matches:Array.from({length:32},(_,n)=>({...tournament.matches[0],id:`m${n}`,zoneId:`zone${n%11}`,pair1Id:`pair${n}`,pair2Id:`pair${n+1}`}))};
const large=await tournamentReportPdf(big,{brand:{name:'R24 PADEL'}});
assert(large.getNumberOfPages()>3,'Long sections continue legibly without sharing pages with another section');
const zonePages=large.internal.pages.slice(1).map(commands=>commands.join('\n')).filter(page=>page.includes('(Zonas)'));
for(let zone=1;zone<=11;zone++) {
  const pages=zonePages.filter(page=>page.includes(`(Zona ${zone})`));
  assert.equal(pages.length,1,'A zone that fits a full page must not split across pages');
  for(let pair=(zone-1)*5;pair<zone*5;pair++) {
    assert(pages[0].includes(`Pareja ${String(pair).padStart(2,'0')}`),'The zone heading and all its pairs must share a page');
  }
}
writeFileSync('tmp/pdfs/tournament-large.pdf',Buffer.from(large.output('arraybuffer')));
console.log(`PASS: four separate report sections; both brands; incomplete pairs and zones; chronological zone/playoff schedule; results; empty sections; ${large.getNumberOfPages()}-page overflow report; source data preserved.`);
