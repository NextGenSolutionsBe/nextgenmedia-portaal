// Contentkalender → Agenda (30 nov 2026).
//   npx tsx tests/content-agenda-sync.test.ts
import assert from 'node:assert/strict'
import { planContentSync, kiesContentLijst, contentHash, contentRef, isContentkalenderNaam, GEEN_CONTENTKALENDER, type AgendaTaakStand, type ContentVoorAgenda } from '../lib/content/agenda-sync'

let n = 0
const test = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }

const item = (id: string, dag: string, extra: Partial<ContentVoorAgenda> = {}): ContentVoorAgenda => ({ id, titel: `REEL ${id}`, dag, gepubliceerd: false, clickup_task_id: null, ...extra })
const taak = (id: string, extra: Partial<AgendaTaakStand> = {}): AgendaTaakStand => ({ id, bron_ref: null, clickup_id: null, status: 'open', start_op: null, eind_op: null, velden: null, ...extra })

test('de lijst van de klant: "… CONTENTKALENDER" in de map, of een submap Contentkalender; anders niets', () => {
  const mappen = [{ id: 'm', parent_id: null, naam: 'Verheyen nv' }]
  assert.deepEqual(kiesContentLijst(mappen, [{ id: 'a', map_id: 'm', naam: 'Verheyen nv' }, { id: 'b', map_id: 'm', naam: 'Verheyen nv CONTENTKALENDER' }]), { id: 'b', naam: 'Verheyen nv CONTENTKALENDER' })
  assert.equal(kiesContentLijst(mappen, [{ id: 'a', map_id: 'm', naam: 'Verheyen nv' }]), null)
  assert.equal(kiesContentLijst([], []), null)
  const metSub = [...mappen, { id: 's', parent_id: 'm', naam: 'Contentkalender' }]
  assert.deepEqual(kiesContentLijst(metSub, [{ id: 'x', map_id: 's', naam: 'December' }]), { id: 'x', naam: 'Contentkalender / December' })
  assert.ok(isContentkalenderNaam('Pitch Please CONTENTKALENDER') && isContentkalenderNaam('content-kalender') && !isContentkalenderNaam('Content'))
  assert.match(GEEN_CONTENTKALENDER, /^Synchronisatie niet mogelijk: er bestaat nog geen contentkalendermapje/)
})

test('nieuw, overnemen van de oude ClickUp-taak, ongewijzigd en bijwerken', () => {
  const items = [
    item('1', '2026-12-01'),
    item('2', '2026-12-02', { clickup_task_id: 'cu2' }),
    item('3', '2026-12-03'),
    item('4', '2026-12-04'),
  ]
  const taken = [
    taak('t2', { clickup_id: 'cu2' }),
    taak('t3', { bron_ref: contentRef('3'), velden: { content_sync: contentHash(items[2]) } }),
    taak('t4', { bron_ref: contentRef('4'), velden: { content_sync: 'oud' } }),
  ]
  const s = planContentSync(items, taken, '2026-11-30')
  assert.deepEqual(s.map((x) => x.soort), ['nieuw', 'bijwerken', 'ongewijzigd', 'bijwerken'])
  assert.equal(s[1].soort === 'bijwerken' && s[1].overnemen, true)
  assert.equal(s[3].soort === 'bijwerken' && s[3].overnemen, false)
})

test('voorbije content blijft liggen; nooit twee items op dezelfde taak', () => {
  const s = planContentSync([item('oud', '2026-11-01'), item('a', '2026-12-01', { clickup_task_id: 'cu' }), item('b', '2026-12-02', { clickup_task_id: 'cu' })], [taak('t', { clickup_id: 'cu' })], '2026-11-30')
  assert.deepEqual(s.map((x) => [x.item.id, x.soort]), [['a', 'bijwerken'], ['b', 'nieuw']])
})

test('een taak die al bij een ander item hoort, wordt niet overgenomen', () => {
  const s = planContentSync([item('a', '2026-12-01', { clickup_task_id: 'cu' })], [taak('t', { clickup_id: 'cu', bron_ref: contentRef('ander') })], '2026-11-30')
  assert.equal(s[0].soort, 'nieuw')
})

test('gepubliceerd = afvinken, maar nooit terug open', () => {
  const pub = item('p', '2026-12-05', { gepubliceerd: true })
  const s1 = planContentSync([pub], [taak('t', { bron_ref: contentRef('p') })], '2026-11-30')
  assert.equal(s1[0].soort === 'bijwerken' && s1[0].afvinken, true)
  const s2 = planContentSync([item('q', '2026-12-05')], [taak('t', { bron_ref: contentRef('q'), status: 'klaar' })], '2026-11-30')
  assert.equal(s2[0].soort === 'bijwerken' && s2[0].afvinken, false)
})

console.log(`\n${n} tests geslaagd`)
