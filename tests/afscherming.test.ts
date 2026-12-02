// Wie aan één bedrijf vastzit (2 dec 2026) ziet in de agenda enkel wat van dat bedrijf is.
//   npx tsx tests/afscherming.test.ts
import assert from 'node:assert/strict'
import { zichtVoorBedrijf } from '../lib/agenda/model'

let n = 0
const test = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }

const S = 'nextgensolutions', M = 'nextgenmedia'
const JON = 'p-jonathan', BRAM = 'p-bram'
const mappen = [
  { id: 'm-ngs', space_id: 's-agency', parent_id: null, naam: 'NextGenSolutions', client_id: null },
  { id: 'm-ngm', space_id: 's-agency', parent_id: null, naam: 'NextGenMedia', client_id: null },
  { id: 'm-aito', space_id: 's-agency', parent_id: null, naam: 'AITO', client_id: 'k-aito' },          // enkel Solutions
  { id: 'm-fifoli', space_id: 's-agency', parent_id: null, naam: 'Fifoli', client_id: 'k-fifoli' },    // enkel Media
  { id: 'm-beide', space_id: 's-agency', parent_id: null, naam: 'Beide nv', client_id: 'k-beide' },   // bij beide bedrijven
  { id: 'm-gekozen', space_id: 's-agency', parent_id: null, naam: 'Pacorini', client_id: null, bedrijf: S }, // bedrijf gekozen op de map
  { id: 'm-sub', space_id: 's-agency', parent_id: 'm-ngs', naam: 'Intern', client_id: null },          // onder de map van Solutions
  { id: 'm-freelance', space_id: 's-free', parent_id: null, naam: 'Arthur', client_id: null },
  { id: 'm-jon', space_id: 's-free', parent_id: null, naam: 'Jonathan', client_id: null },             // Jonathan is lid
  { id: 'm-ouder', space_id: 's-agency', parent_id: null, naam: 'Klanten', client_id: null },
  { id: 'm-kind', space_id: 's-agency', parent_id: 'm-ouder', naam: 'AITO 2', client_id: 'k-aito' },   // Solutions-klant onder een gewone map
]
const lijsten = [
  { id: 'l-ngs', space_id: 's-agency', map_id: 'm-ngs', client_id: null },
  { id: 'l-ngm', space_id: 's-agency', map_id: 'm-ngm', client_id: null },
  { id: 'l-aito', space_id: 's-agency', map_id: 'm-aito', client_id: null },
  { id: 'l-fifoli', space_id: 's-agency', map_id: 'm-fifoli', client_id: null },
  { id: 'l-beide', space_id: 's-agency', map_id: 'm-beide', client_id: null },
  { id: 'l-gekozen', space_id: 's-agency', map_id: 'm-gekozen', client_id: null },
  { id: 'l-sub', space_id: 's-agency', map_id: 'm-sub', client_id: null },
  { id: 'l-free', space_id: 's-free', map_id: 'm-freelance', client_id: null },
  { id: 'l-jon', space_id: 's-free', map_id: 'm-jon', client_id: null },
  { id: 'l-taken', space_id: 's-agency', map_id: 'm-ouder', client_id: null },  // de takenlijst van Solutions (ingesteld)
  { id: 'l-kind', space_id: 's-agency', map_id: 'm-kind', client_id: null },
  { id: 'l-los-klant', space_id: 's-agency', map_id: null, client_id: 'k-aito' }, // lijst rechtstreeks in de space, voor een Solutions-klant
  { id: 'l-los', space_id: 's-agency', map_id: null, client_id: null },
  { id: 'l-ngs-content', space_id: 's-agency', map_id: 'm-ngs', client_id: null, naam: 'NextGenSolutions CONTENTKALENDER' },
]
const alles = { spaces: new Set(['s-agency', 's-free', 's-prive']), mappen: new Set(mappen.map((m) => m.id)), lijsten: new Set(lijsten.map((l) => l.id)) }
const leden = new Map<string, string[]>([['map:m-jon', [JON, BRAM]]])
const r = zichtVoorBedrijf({
  vast: S, ik: JON, mappen, lijsten, zichtbaar: alles, leden,
  klantBedrijf: { 'k-aito': S, 'k-fifoli': M }, bedrijfsLijsten: new Set(['l-taken']),
})

test('lijsten van Solutions: eigen map, klant enkel bij Solutions, gekozen bedrijf, submap, takenlijst', () => {
  for (const l of ['l-ngs', 'l-aito', 'l-gekozen', 'l-sub', 'l-taken', 'l-kind', 'l-los-klant']) assert.ok(r.lijsten.has(l), l)
})
test('niets van Media, van klanten van beide, van freelancers of zonder bedrijf', () => {
  for (const l of ['l-ngm', 'l-fifoli', 'l-beide', 'l-free', 'l-los', 'l-ngs-content']) assert.ok(!r.lijsten.has(l), l)
})
test('wat in een map staat waar hij lid van is, ziet hij wel', () => {
  assert.ok(r.lijsten.has('l-jon'))
  assert.ok(r.volledig.has('m-jon'))
})
test('mappen erboven blijven als mapje staan, zonder dat hun inhoud volledig is', () => {
  assert.ok(r.mappen.has('m-ouder'))
  assert.ok(!r.volledig.has('m-ouder'))
  assert.ok(r.mappen.has('m-kind') && r.volledig.has('m-kind'))
})
test('mappen van Media en freelancers staan er niet', () => {
  for (const m of ['m-ngm', 'm-fifoli', 'm-beide', 'm-freelance']) assert.ok(!r.mappen.has(m), m)
})
test('enkel spaces waarin iets zichtbaar is', () => {
  assert.deepEqual([...r.spaces].sort(), ['s-agency', 's-free'])
})
test('nooit meer dan wat hij al mocht zien (privé blijft privé)', () => {
  const beperkt = zichtVoorBedrijf({
    vast: S, ik: JON, mappen, lijsten, leden,
    zichtbaar: { spaces: new Set(['s-agency']), mappen: new Set(['m-ngs']), lijsten: new Set(['l-ngs']) },
    klantBedrijf: { 'k-aito': S }, bedrijfsLijsten: new Set(['l-taken']),
  })
  assert.deepEqual([...beperkt.lijsten], ['l-ngs'])
  assert.deepEqual([...beperkt.mappen], ['m-ngs'])
})
test('omgekeerd: vast aan Media ziet Media en niet Solutions', () => {
  const m = zichtVoorBedrijf({ vast: M, ik: 'p-x', mappen, lijsten, zichtbaar: alles, leden, klantBedrijf: { 'k-aito': S, 'k-fifoli': M }, bedrijfsLijsten: new Set() })
  assert.ok(m.lijsten.has('l-ngm') && m.lijsten.has('l-fifoli'))
  assert.ok(!m.lijsten.has('l-ngs') && !m.lijsten.has('l-aito') && !m.lijsten.has('l-jon'))
})

console.log(`\n${n} tests geslaagd`)
