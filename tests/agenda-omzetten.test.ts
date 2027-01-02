// Een taak omzetten naar een afspraak of contentshoot (9 dec 2026).
//   npx tsx tests/agenda-omzetten.test.ts
import assert from 'node:assert/strict'
import { omzetMoment, omzetLocatie, omzetNotitie, shootOmzetLink, kanOmzetten } from '../lib/agenda/omzetten'
import { KANTOOR } from '../lib/meetings/model'

let n = 0
const test = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }

test('moment: taak met uur behoudt dag en uur (Brusselse tijd)', () => {
  // 9 dec 2026 14:00–15:30 in Brussel = 13:00–14:30 UTC
  const m = omzetMoment({ start_op: '2026-12-09T13:00:00Z', eind_op: '2026-12-09T14:30:00Z', heel_dag: false, deadline_op: null }, '2026-12-09')
  assert.deepEqual(m, { dag: '2026-12-09', vanMin: 840, totMin: 930, metUur: true })
})

test('moment: taak zonder uur = die dag om 10:00, een dag in het verleden = vandaag', () => {
  const zonder = omzetMoment({ start_op: null, eind_op: '2026-12-11T23:00:00Z', heel_dag: true, deadline_op: null }, '2026-12-09')
  assert.equal(zonder.metUur, false)
  assert.equal(zonder.vanMin, 600)
  const oud = omzetMoment({ start_op: '2026-12-01T09:00:00Z', eind_op: '2026-12-01T23:00:00Z', heel_dag: true, deadline_op: null }, '2026-12-09')
  assert.equal(oud.dag, '2026-12-09')
  const leeg = omzetMoment({ start_op: null, eind_op: null, heel_dag: false, deadline_op: null }, '2026-12-09')
  assert.equal(leeg.dag, '2026-12-09')
})

test('locatie: het adres van de taak, anders ons kantoor; een link is geen adres', () => {
  assert.equal(omzetLocatie('Grote Markt 1, Hasselt'), 'Grote Markt 1, Hasselt')
  assert.equal(omzetLocatie(''), KANTOOR.adres)
  assert.equal(omzetLocatie('https://meet.google.com/abc'), KANTOOR.adres)
})

test('notitie: onderaan, de oude tekst blijft exact staan', () => {
  const t = omzetNotitie('Eerste regel\n', 'meet', 'Bespreking Verheyen', '2026-12-09')
  assert.ok(t.startsWith('Eerste regel\n\n**Omgezet 9 dec'))
  assert.ok(t.includes('naar afspraak met google meet (Bespreking Verheyen)'))
  assert.ok(omzetNotitie(null, 'shoot', '', '2026-12-09').startsWith('**Omgezet 9 dec'))
})

test('shootlink: dag, uur, lijst, wie en de taak die omgezet wordt', () => {
  const l = shootOmzetLink({ id: 'abc', titel: 'Shoot Verheyen', start_op: '2026-12-10T08:00:00Z', eind_op: '2026-12-10T11:00:00Z', heel_dag: false, deadline_op: null, lijst_id: 'lijst1' }, ['bram@nextgenmedia.be'], '2026-12-09')
  const q = new URL(l, 'https://x').searchParams
  assert.equal(new URL(l, 'https://x').pathname, '/admin/shoots/nieuw')
  assert.equal(q.get('datum'), '2026-12-10')
  assert.equal(q.get('van'), '09:00')
  assert.equal(q.get('tot'), '12:00')
  assert.equal(q.get('lijst'), 'lijst1')
  assert.equal(q.get('wie'), 'bram@nextgenmedia.be')
  assert.equal(q.get('omzet'), 'abc')
  assert.equal(q.get('titel'), 'Shoot Verheyen')
  assert.equal(q.get('terug'), 'agenda')
})

test('omzetten: enkel open gewone agendataken', () => {
  assert.equal(kanOmzetten({ bron: 'ag', status: 'open' }), true)
  assert.equal(kanOmzetten({ bron: 'ag', status: 'klaar' }), false)
  assert.equal(kanOmzetten({ bron: 'meeting', status: 'open' }), false)
  assert.equal(kanOmzetten({ bron: 'shoot', status: 'open' }), false)
  assert.equal(kanOmzetten({ bron: 'ag', status: 'open', reeks: { id: 'r', soort: 'taak', blok_type: null, datum: '2026-12-09' } }), false)
})

console.log(`\n${n} tests geslaagd`)
