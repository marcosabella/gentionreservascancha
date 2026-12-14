import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
const project = 'zcixnnzxxkylotbjudhk';
const id = '2c1e675a-d65c-4dbc-9300-961978f81c47';
const roundId = '82d736cb-7bca-47e1-9eea-ac84b7f62a01';
function query(sql) {
  const output = execFileSync('supabase', ['db', 'query', '--linked', '--project-ref', project, sql, '--output', 'json'], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  return JSON.parse(output.slice(output.indexOf('{'), output.lastIndexOf('}') + 1)).rows;
}
const [before] = query(`SELECT * FROM public.tournaments WHERE id='${id}'`);
assert(before.is_active && before.name === 'TORNEO 8VA DAMAS');
const removedRounds = before.playoff_rounds.filter(r => r.id === roundId);
assert.equal(removedRounds.length, 1);
assert.equal(removedRounds[0].name, '8vos de final');
const removedMatches = before.matches.filter(m => m.roundId === roundId);
assert.equal(removedMatches.length, 8);
for (const m of removedMatches) {
  assert.equal(m.stage, 'playoff');
  assert.deepEqual(Object.keys(m).sort(), ['id', 'roundId', 'sets', 'stage']);
  assert(m.sets.every(s => s.pair1Games === 0 && s.pair2Games === 0));
}
mkdirSync('dev/release.local', { recursive: true });
const backup = `dev/release.local/8va-damas-before-remove-octavos-${Date.now()}.json`;
writeFileSync(backup, JSON.stringify(before, null, 2));
const literal = value => "'" + JSON.stringify(value).replaceAll("'", "''") + "'::jsonb";
const rounds = before.playoff_rounds.filter(r => r.id !== roundId);
const matches = before.matches.filter(m => m.roundId !== roundId);
const changed = query(`UPDATE public.tournaments SET playoff_rounds=${literal(rounds)}, matches=${literal(matches)} WHERE id='${id}' AND is_active=true AND playoff_rounds=${literal(before.playoff_rounds)} AND matches=${literal(before.matches)} RETURNING id`);
assert.equal(changed.length, 1, 'Tournament changed concurrently; no update performed');
const [after] = query(`SELECT * FROM public.tournaments WHERE id='${id}'`);
assert.deepEqual(after.playoff_rounds, rounds);
assert.deepEqual(after.matches, matches);
for (const key of Object.keys(before)) {
  if (!['playoff_rounds', 'matches', 'updated_at'].includes(key)) assert.deepEqual(after[key], before[key], `Unexpected change: ${key}`);
}
console.log(JSON.stringify({ tournament: after.name, removedRound: removedRounds[0].name, removedEmptyMatches: removedMatches.length, remainingRounds: rounds.map(r => r.name), remainingMatches: matches.length, verified: true, backup }));
