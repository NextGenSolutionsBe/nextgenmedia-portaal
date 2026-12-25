// De agenda op de server (lib/agenda): kan iets even niet gelezen worden, dan is dat geen "er is niets", en weigert de
// databank een wijziging, dan is dat een fout en geen "gelukt".
// Uitvoeren: npx tsx --test tests/agenda-server-leesfout.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { BRAM, KLANT, LIJST, MARCO, U, dag, wereld, wieOp, type Db, type Rij } from './hulp-taken'
import { test } from 'node:test'
import assert from 'node:assert/strict'

console.error = () => {}
const taken = require('../lib/agenda/app-taken-server') as typeof import('../lib/agenda/app-taken-server')
const { zorgVoorPersonen } = require('../lib/agenda/personen-server') as typeof import('../lib/agenda/personen-server')
const { labelAlleTaken } = require('../lib/agenda/labels-server') as typeof import('../lib/agenda/labels-server')
const { koppelItemAanKaart, kaartVanId, meldMeetingOpKaart } = require('../lib/agenda/pipeline-server') as typeof import('../lib/agenda/pipeline-server')
const { metToegewezen } = require('../lib/agenda/server') as typeof import('../lib/agenda/server')
const team = require('../lib/agenda/team-server') as typeof import('../lib/agenda/team-server')
const { zorgVoorTerugbelTaken } = require('../lib/bellijsten/server') as typeof import('../lib/bellijsten/server')

const STORING = 'canceling statement due to statement timeout', FOUT = /statement timeout/
const TAAK = U(70), ANDERE = U(71), KAART = U(90), KAART2 = U(91), REEKS = U(95)
/** De zoveelste vraag van deze soort aan deze tabel mislukt (0 = elke). */
const stuk = (db: Db, tabel: string, soort: string, welke = 0, tekst = STORING) => {
  let n = 0
  db.fout = ((t: string, s: string) => (t === tabel && s === soort && (++n === welke || !welke) ? tekst : undefined)) as never
}
/** De databank met ilike erbij (zoeken op de naam van een map of lijst). */
const bank = (t: Record<string, Rij[]> = {}) => {
  const db = wereld(t), van = db.from.bind(db)
  db.from = ((naam: string) => { const q = van(naam); q.ilike = (k: string, p: string) => q.in(k, (db.tabellen[naam] ?? []).map((r) => r[k]).filter((x) => String(x).toLowerCase() === p.toLowerCase())); return q }) as never
  return db as Db & any
}
const item = (id: string, x: Rij = {}): Rij => ({ id, titel: 'Bellen', soort: 'taak', status: 'open', afgerond_op: null, eigenaar_id: BRAM, lijst_id: LIJST, prive: false, labels: [], verwijderd_op: null, client_id: null, deadline_op: null, start_op: null, ...x })
const nieuw = { bron_ref: 'test:1', titel: 'Offerte maken', lijst: 'nextgenmedia' as const, toegewezen: [BRAM] }

test('een taak van de app: niet te lezen of ze er al is = geen tweede', async () => {
  const db = bank({ ag_items: [item(TAAK, { bron_ref: 'test:1' })] })
  stuk(db, 'ag_items', 'select')
  await assert.rejects(taken.maakAppTaak(db, nieuw), FOUT)
  assert.equal(db.tabellen.ag_items.length, 1)
  db.fout = null
  assert.equal(await taken.maakAppTaak(db, nieuw), TAAK)
})

test('een taak van de app: tegelijk door iemand anders gemaakt = geen tweede zonder terugverwijzing', async () => {
  // De unieke index weigert, en die melding noemt bron_ref.
  for (const leesbaar of [true, false]) {
    const d = bank()
    let lezing = 0, poging = 0
    d.fout = ((t: string, s: string) => (t !== 'ag_items' ? undefined : s === 'insert' && ++poging === 1 ? 'duplicate key value violates unique constraint "ag_items_bron_ref_uniek"' : s === 'select' && ++lezing === 2 && !leesbaar ? STORING : undefined)) as never
    await assert.rejects(taken.maakAppTaak(d, nieuw))
    assert.deepEqual(d.tabellen.ag_items, [], `leesbaar ${leesbaar}`)
  }
})

test('een taak van de app: niet te lezen in welke lijst ze hoort = niet in een andere lijst, en niet zonder (die ziet iedereen)', async () => {
  for (const tabel of ['sales_pipelines', 'ag_lijsten']) {
    const d = bank({ ag_mappen: [{ id: U(60), naam: 'NextGenMedia', verwijderd_op: null }] })
    d.tabellen.ag_lijsten.push({ id: U(61), naam: 'Contentkalender', map_id: U(60), verwijderd_op: null })
    stuk(d, tabel, 'select', 1)
    await assert.rejects(taken.maakAppTaak(d, nieuw), FOUT, tabel)
    assert.deepEqual(d.tabellen.ag_items, [], tabel)
    d.fout = null
    await taken.maakAppTaak(d, nieuw)
    assert.deepEqual([d.tabellen.ag_items[0].lijst_id, wieOp(d, d.tabellen.ag_items[0].id)], [LIJST, ['Bram']])
  }
  const d = bank()
  stuk(d, 'ag_lijsten', 'select', 1)
  await assert.rejects(taken.lijstVoor(d, 'aanvragen'), FOUT)
})

test('een taak van de app: wie erop staat niet bewaard = een fout, en de volgende keer komt ze er volledig', async () => {
  // Eén hapering: de tweede poging lukt en er is niets te merken.
  const db = bank()
  stuk(db, 'ag_toegewezen', 'insert', 1)
  assert.deepEqual(wieOp(db, await taken.maakAppTaak(db, nieuw)), ['Bram'])
  assert.ok(!db.tabellen.ag_items[0].verwijderd_op)

  const d = bank()
  stuk(d, 'ag_toegewezen', 'insert')
  await assert.rejects(taken.maakAppTaak(d, nieuw), FOUT)
  // Niets weg: ze staat in de prullenbak, zonder de ref die een nieuwe zou tegenhouden.
  assert.deepEqual(d.tabellen.ag_items.map((i: Rij) => [!!i.verwijderd_op, i.bron_ref]), [[true, null]])
  d.fout = null
  const id = await taken.maakAppTaak(d, nieuw)
  assert.deepEqual([wieOp(d, id), d.tabellen.ag_items.filter((i: Rij) => !i.verwijderd_op).map((i: Rij) => i.id)], [['Bram'], [id]])
  assert.equal(await taken.maakAppTaak(d, nieuw), id)

  // Kan ze ook niet weg, dan staat ze er: geen fout, want dan vraagt iemand er nog een.
  const e = bank()
  e.fout = ((t: string, s: string) => ((t === 'ag_toegewezen' && s === 'insert') || (t === 'ag_items' && s === 'update') ? STORING : undefined)) as never
  assert.equal(await taken.maakAppTaak(e, nieuw), e.tabellen.ag_items[0].id)
  assert.equal(e.tabellen.ag_items.length, 1)
})

test('de personen van de agenda: niet te lezen is niet "er is niemand", dus geen taak die bij niemand staat', async () => {
  const lead = { id: U(50), naam: 'Bakkerij', contactpersoon: 'Ann', bedrijf: 'nextgenmedia', opvolgen_op: dag(0), opvolgen_door: 'Marco Castermans', opvolgen_door_id: U(12), terugbel_taak_id: null }
  const db = bank({ abm_bedrijven: [lead] })
  stuk(db, 'ag_personen', 'select')
  await assert.rejects(taken.appPersonen(db), /personen konden niet gelezen worden/)
  await assert.rejects(zorgVoorTerugbelTaken(db))
  assert.deepEqual([db.tabellen.ag_items, db.tabellen.abm_bedrijven[0].terugbel_taak_id], [[], null])
  db.fout = null
  assert.deepEqual(await zorgVoorTerugbelTaken(db), { gemaakt: 1, mislukt: 0 })
  assert.deepEqual(wieOp(db, db.tabellen.abm_bedrijven[0].terugbel_taak_id), ['Marco'])
  // Een tabel die er nog niet is (vóór een migratie), blijft "niemand".
  stuk(db, 'ag_personen', 'select', 0, 'relation "ag_personen" does not exist')
  assert.deepEqual(await taken.appPersonen(db), [])
})

test('afvinken, heropenen, bijwerken, weghalen en toewijzen: geweigerd = een fout voor wie het vroeg', async () => {
  const db = bank({ ag_items: [item(TAAK)], ag_toegewezen: [{ item_id: TAAK, persoon_id: BRAM }] })
  const doe: [string, () => Promise<void>][] = [
    ['sluit', () => taken.sluitAppTaak(db, TAAK)], ['heropen', () => taken.heropenAppTaak(db, TAAK)], ['werk bij', () => taken.werkAppTaakBij(db, TAAK, { titel: 'Anders' })],
    ['weg', () => taken.verwijderAppTaak(db, TAAK)], ['toewijzen', () => taken.zetAppToegewezen(db, TAAK, [BRAM])],
  ]
  stuk(db, 'ag_items', 'update')
  for (const [naam, f] of doe) await assert.rejects(f(), FOUT, naam)
  // Iemand eraf halen lukte niet: hij staat er nog op, dus geen "toegewezen aan Marco".
  stuk(db, 'ag_toegewezen', 'delete')
  await assert.rejects(taken.zetAppToegewezen(db, TAAK, [MARCO]), FOUT)
  assert.deepEqual(db.tabellen.ag_items[0], item(TAAK))
  db.fout = null
  for (const [naam, f] of doe) await assert.doesNotReject(f(), naam)
})

test('de stand van taken en wie erop staat: niet gelezen is niet "niemand"', async () => {
  const db = bank({ ag_items: [item(TAAK)], ag_toegewezen: [{ item_id: TAAK, persoon_id: BRAM }] })
  const z = { ik: BRAM, leden: new Map(), spaces: [], mappen: [], lijsten: [], gedeeldMet: new Set(), zichtbaar: { spaces: new Set(), mappen: new Set(), lijsten: new Set([LIJST]) } } as never
  for (const tabel of ['ag_items', 'ag_toegewezen']) {
    stuk(db, tabel, 'select')
    await assert.rejects(taken.appTaakStanden(db, [TAAK]), FOUT, tabel)
  }
  await assert.rejects(metToegewezen(db, [item(TAAK)] as never, z), /kon niet gelezen worden/)
  db.fout = null
  assert.equal((await taken.appTaakStanden(db, [TAAK])).get(TAAK)?.klaar, false)
  assert.deepEqual((await metToegewezen(db, [item(TAAK)] as never, z))[0].toegewezen, [BRAM])
})

test('mensen en labels: niet te lezen wie of wat er al is = niemand bij, geen labels', async () => {
  const db = bank({ staff_members: [{ auth_user_id: U(12), name: 'Marco Castermans', email: null, active: true, verwijderd_at: null }] })
  stuk(db, 'ag_personen', 'select')
  await assert.rejects(zorgVoorPersonen(db), FOUT)
  assert.equal(db.tabellen.ag_personen.length, 3)
  db.fout = null
  assert.equal((await zorgVoorPersonen(db)).length, 3)

  const gelabeld: string[] = []
  const d = bank({ ag_items: [item(TAAK, { titel: 'Planning' })], ag_labels: [{ id: U(80), naam: 'Klantwerk', categorie: true }, { id: U(81), naam: 'Intern', categorie: true }], ag_mappen: [{ id: U(60), naam: 'Bakkerij', client_id: KLANT }], ag_spaces: [{ id: U(62), naam: 'Klanten' }] })
  Object.assign(d.tabellen.ag_lijsten[0], { naam: 'Taken', map_id: U(60), client_id: null, space_id: U(62) })
  d.rpc = async (_n: string, a: { p_label: string }) => { gelabeld.push(a.p_label); return { data: 1, error: null } }
  for (const tabel of ['ag_labels', 'ag_lijsten', 'ag_mappen', 'ag_spaces', 'clients', 'ag_personen']) {
    stuk(d, tabel, 'select')
    await assert.rejects(labelAlleTaken(d), FOUT, tabel)
  }
  assert.deepEqual(gelabeld, [])
  d.fout = null
  await labelAlleTaken(d)
  assert.deepEqual(gelabeld, [U(80)])
})

test('taak in de Pipeline: niet te lezen of ze al aan een kaart hangt = niets koppelen', async () => {
  const kaart = (id: string) => ({ id, titel: 'Website', client_id: null, diensten: [], status: 'open', merk: 'nextgenmedia', bedrijf: 'nextgenmedia', verantwoordelijke: 'Bram' })
  const db = bank({ ag_items: [item(TAAK)], opdrachten: [kaart(KAART), kaart(KAART2)], opdracht_taken: [{ id: U(92), opdracht_id: KAART, ag_item_id: TAAK }], opdracht_notities: [] })
  const p = { itemId: TAAK, opdrachtId: KAART2, door: { id: null, email: null, naam: 'Bram' } as never }
  for (const tabel of ['opdracht_taken', 'ag_items']) {
    stuk(db, tabel, 'select')
    await assert.rejects(koppelItemAanKaart(db, p), FOUT, tabel)
  }
  assert.deepEqual([db.tabellen.opdracht_taken.map((t: Rij) => t.opdracht_id), db.schrijf], [[KAART], []])
  db.fout = null
  assert.equal((await koppelItemAanKaart(db, p)).verhuisd, true)
  assert.deepEqual(db.tabellen.opdracht_taken.map((t: Rij) => t.opdracht_id), [KAART2])
})

test('de kaart van een meeting: niet te lezen is een fout en niet "geen kaart"; de regel op de kaarten komt er toch', async () => {
  const kaart = (id: string, titel: string) => ({ id, titel, client_id: null, diensten: [], status: 'open', merk: 'nextgenmedia', bedrijf: 'nextgenmedia', verantwoordelijke: 'Bram' })
  const db = bank({ opdrachten: [kaart(KAART, 'Website'), kaart(KAART2, 'Reels')], opdracht_notities: [] })
  assert.equal((await kaartVanId(db, KAART))?.id, KAART)
  assert.deepEqual([await kaartVanId(db, null), await kaartVanId(db, U(99))], [null, null])
  stuk(db, 'opdrachten', 'select')
  await assert.rejects(kaartVanId(db, KAART), FOUT)
  await meldMeetingOpKaart(db, { kaartId: KAART2, vorige: KAART, titel: 'Kennismaking', startsAt: '2026-12-28T10:00:00Z', door: { id: null, email: null, naam: 'Bram' } as never })
  assert.deepEqual(db.tabellen.opdracht_notities.map((n: Rij) => n.opdracht_id).sort(), [KAART, KAART2])
})

test('agenda-abonnement: weigert het intrekken, dan is er geen nieuwe link en hoor je dat de oude nog werkt', async () => {
  const link = { id: U(75), persoon_id: BRAM, team: false, token_hash: 'x', ingetrokken_op: null }
  const db = bank({ ag_ical_links: [{ ...link }] })
  stuk(db, 'ag_ical_links', 'update')
  await assert.rejects(team.trekIcalIn(db, BRAM, false), FOUT)
  await assert.rejects(team.nieuweIcalLink(db, BRAM, false), FOUT)
  assert.deepEqual(db.tabellen.ag_ical_links, [link])
  db.fout = null
  assert.match(await team.nieuweIcalLink(db, BRAM, false), /^[\w-]{32}$/)
  assert.deepEqual(db.tabellen.ag_ical_links.map((l: Rij) => !!l.ingetrokken_op), [true, false])
})

test('een keer van een herhalende taak: afvinken is pas gelukt als het bewaard is, en wie erop staat gaat niet stil verloren', async () => {
  const reeks = { id: REEKS, soort: 'taak', blok_type: null, titel: 'Weekplanning', kleur: null, personen: [BRAM, MARCO], lijst_id: null, prive: false, dagen: [1, 2, 3, 4, 5, 6, 7], interval_weken: 1, van: null, tot: null, start_datum: '2026-01-05', eind_datum: null, uitzonderingen: [], eigenaar_id: BRAM } as never
  const ik = { persoonId: BRAM, userId: U(11), naam: 'Bram', isAdmin: true } as never, DAG = '2026-12-21'
  const db = bank()
  stuk(db, 'ag_items', 'select')
  await assert.rejects(team.keerAlsItem(db, ik, reeks, DAG, true), FOUT)
  assert.deepEqual(db.tabellen.ag_items, [])
  stuk(db, 'ag_personen', 'select')
  await assert.rejects(team.keerAlsItem(db, ik, reeks, DAG, false), /wie erop staat niet/)
  db.fout = null
  db.tabellen.ag_items = [item(ANDERE, { reeks_id: REEKS, reeks_datum: DAG })]
  stuk(db, 'ag_items', 'update')
  await assert.rejects(team.keerAlsItem(db, ik, reeks, DAG, true), FOUT)
  db.fout = null
  assert.equal(await team.keerAlsItem(db, ik, reeks, DAG, true), ANDERE)
  assert.equal(db.tabellen.ag_items[0].status, 'klaar')
})
