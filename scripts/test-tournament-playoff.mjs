import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {JSDOM} from '../tmp/tournament-ui.local/node_modules/jsdom/lib/api.js';

const dom = new JSDOM('<div id="root"></div>', {url:'http://localhost:5173/', pretendToBeVisual:true});
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window);
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window);
// JSDOM has no layout observer; these checks exercise bracket content and editing.
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
Object.defineProperty(globalThis, 'navigator', {value:dom.window.navigator, configurable:true});
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const {default:React, act} = await import('react');
const {createRoot} = await import('react-dom/client');
const {Simulate} = await import('react-dom/test-utils');
const click = async element => {
  assert(element, 'Expected control exists');
  await act(async () => element.click());
};
const button = label => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === label);
const tab = label => [...document.querySelectorAll('button')].find(el => el.querySelector('span')?.textContent === label);
const change = async (element, value) => {
  assert(element, 'Expected input exists');
  await act(async () => Simulate.change(element, {target:{value}}));
};

for (const brand of ['R24 PADEL', 'PADEL CENTER']) {
  const output = await build({
    stdin:{contents:`export {default as Manager} from './src/components/TournamentManager'; export {tournamentReportSections} from './src/utils/tournamentReport'; export {saveTournamentRow} from './src/services/tournamentData';`, resolveDir:process.cwd(), loader:'tsx'},
    bundle:true, write:false, platform:'node', format:'cjs', jsx:'automatic',
    external:['react', 'react/jsx-runtime'], define:{'import.meta.env':JSON.stringify({VITE_COMPLEX_NAME:brand, BASE_URL:'/'})},
  });
  const module = {exports:{}};
  new Function('require', 'module', 'exports', output.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
  const {Manager, tournamentReportSections, saveTournamentRow} = module.exports;
  let saved;
  const tournament = {id:'t1', name:'Copa', isActive:true, createdAt:'2026-12-08', zones:[],
    pairs:[{id:'p1', player1Name:'Ana', player2Name:'Luisa'}, {id:'p2', player1Name:'Juan', player2Name:'Pedro'}],
    playoffRounds:[{id:'q', name:'Cuartos', order:1, matchCount:1}, {id:'s', name:'Semifinal', order:2, matchCount:1}, {id:'f', name:'Final', order:3, matchCount:1}],
    matches:[{id:'q1', stage:'playoff', roundId:'q', sets:[]},
      {id:'s1', stage:'playoff', roundId:'s', pair1Label:'Ganador Cuarto 1', pair2Label:'Ganador Cuarto 2', sets:[]},
      {id:'f1', stage:'playoff', roundId:'f', pair1Label:'Ganador Semifinal 1', pair2Label:'Ganador Semifinal 2', sets:[]}]};
  let root = createRoot(document.getElementById('root'));
  const props = {tournaments:[tournament], players:[], isAdmin:true, onDelete(){}, onSave:async value => {
    saved = structuredClone({...value, id:'t1', createdAt:tournament.createdAt});
    return saved;
  }};
  await act(async () => root.render(React.createElement(Manager, props)));
  await click(tab('Play off'));
  let labels = [...document.querySelectorAll('input[placeholder^="Ej.:"]')];
  assert.equal(labels.length, 6);
  await change(labels[0], '1.º Zona A');
  await change(labels[1], '2.º Zona D');
  await click(button('Guardar'));
  assert.equal(saved.matches[0].pair1Label, '1.º Zona A');
  assert.equal(saved.matches[0].pair2Label, '2.º Zona D');
  assert.equal(saved.matches[0].winnerPairId, undefined, 'References never create a result or assign a pair');

  await click(button('Llaves'));
  for (const text of ['1.º Zona A', '2.º Zona D', 'Ganador Cuarto 1', 'Ganador Semifinal 2']) {
    assert(document.body.textContent.includes(text), `${brand}: bracket displays ${text}`);
  }
  await click(tab('Horarios'));
  labels = [...document.querySelectorAll('input[placeholder^="Ej.:"]')];
  assert.equal(labels[0].value, '1.º Zona A', 'Schedule editor shares the saved references');
  const card = labels[0].closest('.space-y-3');
  await change(card.querySelector('input[type="date"]'), '2026-12-10');
  await change(card.querySelector('input[type="time"]'), '19:00');
  await click(button('Guardar'));
  assert.equal(saved.matches[0].scheduledTime, '19:00');
  const schedule = tournamentReportSections(saved);
  assert(schedule[2][0].rows.some(row => row[3] === '1.º Zona A vs. 2.º Zona D'));
  assert(schedule[3].some(group => group.rows.some(row => row[2] === 'Ganador Semifinal 1 vs. Ganador Semifinal 2')));

  // The existing JSON persistence path must retain the new fields on a save/reload.
  let stored;
  const client = {from:() => ({update:fields => {
    stored = fields;
    return {eq:() => ({select:() => ({single:async () => ({data:{...fields, id:'t1', created_at:tournament.createdAt}})})})};
  }})};
  const reloaded = await saveTournamentRow(client, saved, saved.id);
  assert.deepEqual(reloaded.matches, saved.matches);
  assert.equal(stored.matches[0].pair2Label, '2.º Zona D');

  await act(async () => root.unmount());
  for (const role of [{isAdmin:false, isEmployee:false}, {isAdmin:true, isEmployee:true}]) {
    root = createRoot(document.getElementById('root'));
    await act(async () => root.render(React.createElement(Manager, {...props, ...role, tournaments:[saved]})));
    await click(tab('Play off'));
    assert.equal(document.querySelectorAll('input[placeholder^="Ej.:"]').length, 0, 'Only actual administrators can edit references');
    await click(button('Llaves'));
    assert(document.body.textContent.includes('1.º Zona A'));
    await click(tab('Horarios'));
    assert.equal(document.querySelectorAll('input[placeholder^="Ej.:"]').length, 0);
    if (!role.isAdmin) assert(document.body.textContent.includes('1.º Zona A vs 2.º Zona D'));
    await act(async () => root.unmount());
  }

  root = createRoot(document.getElementById('root'));
  await act(async () => root.render(React.createElement(Manager, {...props, tournaments:[saved]})));
  await click(tab('Play off'));
  let selects = [...document.querySelectorAll('select')].filter(el => el.querySelector('option[value="p1"]'));
  await change(selects[0], 'p1');
  await change(selects[1], 'p2');
  await click(button('Guardar'));
  const resolved = tournamentReportSections(saved)[2][0].rows.find(row => row[2] === 'Cuartos');
  assert.equal(resolved[3], 'Ana / Luisa vs. Juan / Pedro', 'Real pairs take precedence in reports');
  assert.equal(saved.matches[0].pair1Label, '1.º Zona A', 'Assigning a pair preserves its reference');
  await click(button('Llaves'));
  assert(document.body.textContent.includes('Ana / Luisa'));
  assert(!document.body.textContent.includes('1.º Zona A'));
  await click(button('Partidos'));
  selects = [...document.querySelectorAll('select')].filter(el => el.querySelector('option[value="p1"]'));
  await change(selects[0], '');
  await click(button('Guardar'));
  assert.equal(tournamentReportSections(saved)[2][0].rows.find(row => row[2] === 'Cuartos')[3], '1.º Zona A vs. Juan / Pedro');
  await act(async () => root.unmount());
}
dom.window.close();
console.log('PASS: both complexes; admin-only reference editing; save/reload; schedules and brackets; report names; real pairs replace references without losing them.');
