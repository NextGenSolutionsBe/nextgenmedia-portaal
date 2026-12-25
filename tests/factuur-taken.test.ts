/**
 * Facturen → Agenda (9 dec 2026): per factuurdatum een taak "Factuur sturen".
 * Draaien: npx tsx tests/factuur-taken.test.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { groepeer, taakTitel, taakBeschrijving, beslis, afdrukVan, vasteId, taakRef, leesRef, venster, type TaakMoment } from '../lib/facturatie/factuur-taken'

const m = (id: string, datum: string, klant: string, status: TaakMoment['status'] = 'gepland', bedrag = 100, wie: string | null = 'Bram Reinquin'): TaakMoment =>
  ({ id, datum, klant, omschrijving: `Werk ${id}`, project: null, type: 'Eenmalig', bedrag_excl: bedrag, status, verantwoordelijke: wie })
const persoon = (n: string | null) => (n === 'Bram Reinquin' ? 'p-bram' : n === 'Marco Castermans' ? 'p-marco' : null)

test('één taak per dag per persoon; geannuleerd en wacht op contract tellen niet', () => {
  const g = groepeer([
    m('a', '2026-12-17', 'Steegmans'),
    m('b', '2026-12-17', 'Verheyen'),
    m('c', '2026-12-17', 'Falcomotive', 'geannuleerd'),
    m('d', '2026-12-17', 'PeppedUp', 'wacht_op_contract'),
    m('e', '2026-12-17', 'Trixxo', 'gepland', 50, 'Marco Castermans'),
    m('f', '2027-01-01', 'Steegmans'),
  ], persoon)
  assert.deepEqual([...g.keys()].sort(), ['facturen:2026-12-17:p-bram', 'facturen:2026-12-17:p-marco', 'facturen:2027-01-01:p-bram'])
  assert.deepEqual(g.get('facturen:2026-12-17:p-bram')!.open.map((x) => x.id), ['a', 'b'])
})

test('titel: één klant, een paar klanten of enkel het aantal', () => {
  assert.equal(taakTitel({ open: [m('a', '2026-12-17', 'Steegmans')] }), 'Factuur sturen: Steegmans')
  assert.equal(taakTitel({ open: [m('a', 'x', 'B'), m('b', 'x', 'A')] }), '2 facturen sturen: B en A')
  assert.equal(taakTitel({ open: ['A', 'B', 'C', 'D'].map((k, i) => m(String(i), 'x', k)) }), '4 facturen sturen')
})

test('beschrijving: datum, lijst met bedrag, link naar Facturen, nooit iets intern', () => {
  const t = taakBeschrijving({ datum: '2026-12-17', open: [m('a', '2026-12-17', 'Steegmans', 'gepland', 1261.4)], verstuurd: [m('b', '2026-12-17', 'Verheyen', 'verstuurd')] })
  assert.match(t, /Te factureren op do 17 december 2026:/)
  assert.match(t, /- Steegmans · Werk a · €\s1\.261,40 excl\. btw/)
  assert.match(t, /Al gefactureerd: Verheyen\./)
  assert.match(t, /\(\/admin\/invoices\?maand=2026-12\)/)
})

test('beslissen: maken, afvinken als alles gefactureerd is, leeg geworden', () => {
  const open = groepeer([m('a', '2026-12-17', 'S')], persoon).get('facturen:2026-12-17:p-bram')!
  const af = groepeer([m('a', '2026-12-17', 'S', 'verstuurd')], persoon).get('facturen:2026-12-17:p-bram')!
  assert.deepEqual(beslis(open, null), { soort: 'maak' })
  assert.deepEqual(beslis(null, null), { soort: 'niets' })
  const b = { id: 't', status: 'open', afgerond_door: null, velden: { facturen: { open: ['a'], afdruk: afdrukVan(open) } } }
  assert.deepEqual(beslis(open, b), { soort: 'niets' })
  assert.deepEqual(beslis(af, b), { soort: 'werk_bij', sluit: true })
  // Alles verzet naar een andere dag: afvinken, nooit verwijderen.
  assert.deepEqual(beslis(null, b), { soort: 'sluit_leeg' })
  assert.deepEqual(beslis(null, { ...b, status: 'klaar' }), { soort: 'niets' })
})

test('heropenen: na de app altijd, na een mens enkel als er een factuur bijkwam', () => {
  const twee = groepeer([m('a', '2026-12-17', 'S'), m('b', '2026-12-17', 'V')], persoon).get('facturen:2026-12-17:p-bram')!
  const doorApp = { id: 't', status: 'klaar', afgerond_door: 'De app', velden: { facturen: { open: [], afdruk: 'x' } } }
  assert.equal(beslis(twee, doorApp).soort === 'werk_bij' && (beslis(twee, doorApp) as { heropen?: boolean }).heropen, true)
  const doorMens = { id: 't', status: 'klaar', afgerond_door: 'Bram Reinquin', velden: { facturen: { open: ['a', 'b'], afdruk: afdrukVan(twee) } } }
  assert.deepEqual(beslis(twee, doorMens), { soort: 'niets' })
  const drie = groepeer([m('a', '2026-12-17', 'S'), m('b', '2026-12-17', 'V'), m('c', '2026-12-17', 'T')], persoon).get('facturen:2026-12-17:p-bram')!
  const r = beslis(drie, doorMens) as { soort: string; heropen?: boolean; reden?: string }
  assert.equal(r.heropen, true)
  assert.match(r.reden ?? '', /Er kwam een factuur bij: T/)
})

test('een maand die een eigen factuur krijgt, blijft dezelfde: geen weggehaalde of afgevinkte taak komt terug', () => {
  const [REF, DAG] = ['facturen:2026-12-31:p-bram', '2026-12-31']
  const eigen: TaakMoment = { ...m('inv:9', DAG, 'Hosting'), recurring_id: 'r1', reeksMaand: '2027-01' }
  assert.deepEqual([vasteId(eigen), vasteId(m('rec:r1:2027-01', DAG, 'Hosting')), vasteId(m('inv:3', DAG, 'A'))], ['rec:r1:2027-01', 'rec:r1:2027-01', 'inv:3'])
  const g = groepeer([eigen], persoon).get(REF)!, erbij = groepeer([eigen, m('inv:4', DAG, 'Nieuw')], persoon).get(REF)!
  // Ook wat eerder onder het factuurnummer bewaard werd, telt.
  for (const stond of ['rec:r1:2027-01', 'inv:9']) {
    const klaar = { id: 't', status: 'klaar', afgerond_door: 'Bram', velden: { facturen: { open: [stond], afdruk: 'x' } } }
    assert.deepEqual(beslis(g, null, new Set([stond])), { soort: 'niets' })
    assert.deepEqual(beslis(g, klaar), { soort: 'werk_bij' })
    assert.deepEqual(beslis(erbij, null, new Set([stond])), { soort: 'maak' })
    assert.deepEqual(beslis(erbij, klaar), { soort: 'werk_bij', heropen: true, reden: 'Er kwam een factuur bij: Nieuw.' })
  }
})

test('ref en venster', () => {
  assert.equal(taakRef('2026-12-17', null), 'facturen:2026-12-17:niemand')
  assert.deepEqual(leesRef('facturen:2026-12-17:p-bram'), { datum: '2026-12-17', persoonId: 'p-bram' })
  assert.equal(leesRef('content:abc'), null)
  assert.deepEqual(venster('2026-12-09'), { van: '2026-11-09', tot: '2027-02-09' })
  // Een oudere open taak wordt nog nagekeken, maar nooit verder dan 120 dagen terug.
  assert.equal(venster('2026-12-09', '2026-10-01').van, '2026-10-01')
  assert.equal(venster('2026-12-09', '2025-01-01').van, '2026-08-11')
})
