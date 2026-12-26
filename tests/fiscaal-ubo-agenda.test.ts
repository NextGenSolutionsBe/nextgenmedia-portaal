/**
 * UBO-bevestiging afvinken in de agenda: de laatste bevestiging volgt, zodat de taak voor
 * volgend jaar er komt; Ongedaan maken zet alles terug. Lukt een stap niet, dan een fout en
 * maakt opnieuw proberen het af.
 * Draaien: npx tsx --test tests/fiscaal-ubo-agenda.test.ts
 */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { genereer, leesInstellingen, uboNaHeropenen, uboNaIndienen } from '../lib/fiscaal/model'
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { naAgendaStatus, vandaagBrussel, leesFiscaal, wijzigTaak, synchroniseer } = require('../lib/fiscaal/server') as typeof import('../lib/fiscaal/server')

const vandaag = vandaagBrussel()
const taak = (id: string, serie: string, sleutel: string): Rij => ({
  id, serie, sleutel, soort: 'aangifte', onderneming: 'bv', categorie: 'UBO-register', titel: 'UBO', status: 'nog_te_doen', actief: true, ag_item_id: `item-${id}`,
  indieningsdatum: null, wettelijke_deadline: null, interne_deadline: null, checklist: [], herinneringen: [], labels: [], aangepast: [], bron: 'generator',
})
const wereld = (laatste: string | null, sleutel = `ubo:bv:jaarlijks:${laatste ?? 'onbekend'}`) => nepDatabank({
  app_settings: [{ key: 'fiscaal', value: { bv: { ubo_laatste: laatste, eerste_boekjaar_einde: '2027-09-30' } } }],
  fiscale_taken: [taak('j', 'ubo:bv', sleutel), taak('o', 'ubow:bv', 'ubow:bv:oprichting'), taak('x', 'btw:ez', 'btw:ez:2027-Q1')],
})
type Db = ReturnType<typeof wereld>
const vink = (db: Db, id: string, klaar: boolean) => naAgendaStatus(db as never, `item-${id}`, klaar, 'Test')
const laatste = async (db: Db) => (await leesFiscaal(db as never)).bv.ubo_laatste
const rij = (db: Db, id: string) => db.tabellen.fiscale_taken.find((t) => t.id === id)!

test('afgevinkt in de agenda: volgend jaar staat er een nieuwe taak klaar', async () => {
  const db = wereld('2025-11-15')
  await vink(db, 'j', true)
  assert.equal(rij(db, 'j').status, 'ingediend')
  assert.equal(rij(db, 'j').indieningsdatum, vandaag)
  assert.equal(await laatste(db), vandaag)
  const inst = await leesFiscaal(db as never)
  assert.equal(inst.bv.eerste_boekjaar_einde, '2027-09-30', 'de andere instellingen blijven')
  assert.ok(genereer(leesInstellingen(inst), { vandaag }).some((s) => s.sleutel === `ubo:bv:jaarlijks:${vandaag}`))
})

test('Ongedaan maken zet de vorige datum terug, opnieuw afvinken werkt weer', async () => {
  for (const vorige of ['2025-11-15', null]) {
    const db = wereld(vorige)
    await vink(db, 'j', true)
    await vink(db, 'j', false)
    assert.equal(rij(db, 'j').status, 'nog_te_doen')
    assert.equal(rij(db, 'j').indieningsdatum, null)
    assert.equal(await laatste(db), vorige)
    await vink(db, 'j', true)
    assert.equal(await laatste(db), vandaag)
  }
})

test('de registratie na de oprichting vult enkel een lege datum in', async () => {
  const leeg = wereld(null)
  await vink(leeg, 'o', true)
  assert.equal(await laatste(leeg), vandaag)
  await vink(leeg, 'o', false)
  assert.equal(await laatste(leeg), null)
  const al = wereld('2026-12-01')
  await vink(al, 'o', true)
  await vink(al, 'o', false)
  assert.equal(await laatste(al), '2026-12-01')
})

test('allebei afgevinkt op dezelfde dag, één terug: de datum blijft van de andere', async () => {
  const db = wereld(null)
  await vink(db, 'o', true)
  await vink(db, 'j', true)
  await vink(db, 'o', false)
  assert.equal(await laatste(db), vandaag)
})

test('een andere fiscale taak raakt de UBO-datum niet, en een leesfout wist de instellingen nooit', async () => {
  const db = wereld('2025-11-15')
  await vink(db, 'x', true)
  assert.equal(rij(db, 'x').indieningsdatum, null)
  assert.equal(await laatste(db), '2025-11-15')
  db.fout = (t, s) => (t === 'app_settings' && s === 'select' ? 'even niet bereikbaar' : undefined)
  await assert.rejects(vink(db, 'j', true), /even niet bereikbaar/)
  db.fout = null
  assert.equal(await laatste(db), '2025-11-15')
  assert.equal(rij(db, 'j').status, 'nog_te_doen')
})

test('regels: een oudere datum overschrijft nooit een nieuwere, een datum met de hand telt', () => {
  const j = { serie: 'ubo:bv', sleutel: 'ubo:bv:jaarlijks:2026-01-10', indieningsdatum: '2026-12-20' }
  assert.equal(uboNaIndienen(j, '2026-01-10', '2026-12-25'), '2026-12-20')
  assert.equal(uboNaIndienen(j, '2026-12-22', '2026-12-25'), null)
  assert.equal(uboNaHeropenen(j, '2026-12-20', []), '2026-01-10')
  assert.equal(uboNaHeropenen(j, '2026-12-22', []), undefined)
  assert.equal(uboNaIndienen({ serie: 'btw:ez', sleutel: 'btw:ez:2027-Q1', indieningsdatum: null }, null, '2026-12-25'), null)
})

test('de fiscale taak is niet te lezen of te bewaren: dat is een fout, geen "geen fiscale taak"', async () => {
  const db = wereld('2025-11-15')
  for (const wat of ['select', 'update']) {
    db.fout = (t, s) => (t === 'fiscale_taken' && s === wat ? 'canceling statement due to statement timeout' : undefined)
    await assert.rejects(vink(db, 'x', true), /timeout/, wat)
  }
  db.fout = null
  assert.equal(rij(db, 'x').status, 'nog_te_doen')
  await vink(db, 'x', true)
  assert.equal(rij(db, 'x').status, 'ingediend')
  // Een gewone taak in de agenda is geen fiscale taak.
  await vink(db, 'gewoon', true)
})

test('indienen in Boekhouding & Fiscaal: lukt de UBO-datum niet, dan blijft de taak open en werkt opnieuw indienen', async () => {
  const db = wereld('2025-11-15')
  const dienIn = () => wijzigTaak(db as never, 'j', { status: 'ingediend' }, 'Test')
  db.fout = (t, s) => (t === 'app_settings' && s === 'upsert' ? 'canceling statement due to statement timeout' : undefined)
  await assert.rejects(dienIn(), /timeout/)
  assert.deepEqual([rij(db, 'j').status, await laatste(db)], ['nog_te_doen', '2025-11-15'])
  db.fout = null
  assert.equal((await dienIn()).status, 'ingediend')
  assert.equal(await laatste(db), vandaag)
})

test('nieuwe taken komen bij wie in de instellingen staat, ook als die even niet te lezen waren', async () => {
  const db = nepDatabank({
    app_settings: [{ key: 'fiscaal', value: {} }, { key: 'werking', value: { domeinen: { financien_legal: 'Chiara' } } }],
    ag_personen: ['Bram Voorbeeld', 'Chiara Voorbeeld'].map((naam, i) => ({ id: `p${i}`, naam, email: null, user_id: `u${i}`, actief: true })), fiscale_taken: [], user_roles: [],
  })
  // De tweede lezing van de instellingen: wie waarvoor verantwoordelijk is.
  let n = 0
  db.fout = (t, s) => (t === 'app_settings' && s === 'select' && ++n === 2 ? 'canceling statement due to statement timeout' : undefined)
  await assert.rejects(synchroniseer(db as never), /timeout/)
  assert.equal(db.tabellen.fiscale_taken.length, 0)
  db.fout = null
  await synchroniseer(db as never)
  const bv = db.tabellen.fiscale_taken.filter((t) => t.onderneming === 'bv')
  assert.ok(bv.length > 5)
  assert.deepEqual([...new Set(bv.map((t) => t.verantwoordelijke))], ['Chiara Voorbeeld'])
})
