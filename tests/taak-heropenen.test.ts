/**
 * De echte route van de agenda: een taak weer openzetten geldt ook op de kaart in de Pipeline,
 * bij de deal en in Taken, en "Nog nodig" of een notitie bij Dag afsluiten schrijft niets als de
 * taak niet gelezen kon worden. Een taak van Boekhouding & Fiscaal is hier pas af als ze daar ook af is.
 * Uitvoeren: npx tsx --test tests/taak-heropenen.test.ts
 */
import { BRAM, U, opmaak, wereld, type Db, type Rij } from './hulp-taken'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { notitieErbij } from '../lib/agenda/dag-afsluiten'
import { markdownVanDoc } from '../lib/agenda/doc-opmaak'
import { taakIsAf } from '../lib/sales/lead-taken'

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
const IK = { userId: U(11), naam: 'Bram Reinquin', email: null, isAdmin: true, rol: 'admin' }
const M = Module as any
const vorige = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (/instellingen\/laden(\.ts)?$/.test(req)) return { ...vorige.call(this, req, parent, isMain), magIk: async () => IK, leesPersoon: async () => IK }
  return vorige.call(this, req, parent, isMain)
}
const { NextRequest } = require('next/server') as typeof import('next/server')
const { POST } = require('../app/api/admin/agenda/route') as { POST: (r: unknown) => Promise<Response> }
const { opdrachtTaken, ngsTaken, takenOverzicht } = require('../lib/sales/lead-taken-server') as typeof import('../lib/sales/lead-taken-server')
const { taakKlaar } = require('../lib/uitvoering/werk-server') as typeof import('../lib/uitvoering/werk-server')
/* eslint-enable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */

const KAART = U(70), DEAL = U(71), TAAK = U(72)
const stuur = async (b: Rij): Promise<Rij> => { const r = await POST(new NextRequest('http://x/api/admin/agenda', { method: 'POST', body: JSON.stringify(b) })); return { status: r.status, ...(await r.json()) } }
const rij = (id: number, extra: Rij): Rij => ({ id: U(id), omschrijving: 'Klant opbellen', deadline: '2026-12-28', ag_item_id: TAAK, afgerond_op: null, clickup_status: 'open', clickup_status_type: 'open', created_at: '2026-12-20T10:00:00Z', ...extra })
const metTaak = (extra: Rij = {}): Db => wereld({
  ag_items: [{ id: TAAK, titel: 'Klant opbellen', soort: 'taak', status: 'open', afgerond_op: null, eigenaar_id: BRAM, lijst_id: null, prive: false, labels: [], verwijderd_op: null, deadline_op: '2026-12-28T16:00:00Z', beschrijving: 'Lange uitleg.', beschrijving_json: null, velden: {}, bron_ref: `project:${KAART}:${U(73)}`, ...extra }],
  ag_toegewezen: [{ item_id: TAAK, persoon_id: BRAM, ag_personen: { id: BRAM, naam: 'Bram Reinquin' } }],
  opdrachten: [{ id: KAART, titel: 'Kaart', client_id: null, klant_vrij: 'Klant' }],
  opdracht_taken: [rij(74, { opdracht_id: KAART })], ngs_deal_taken: [rij(75, { deal_id: DEAL })], team_taken: [rij(76, { bron: 'team' })],
  fiscale_taken: [], ag_spaces: [], ag_mappen: [], ag_leden: [], ag_delen: [],
})
const TABELLEN = ['opdracht_taken', 'ngs_deal_taken', 'team_taken']
const koppelingen = (db: Db) => TABELLEN.map((t) => [!!db.tabellen[t][0].afgerond_op, db.tabellen[t][0].clickup_status_type])
const OPEN = TABELLEN.map(() => [false, 'open']), AF = TABELLEN.map(() => [true, 'closed'])
/** Afgevinkt in de agenda en daarna overal bekeken: dan staat het ook op de rijen. */
async function afgevinkt(db: Db) {
  assert.equal((await stuur({ actie: 'item.wijzig', id: TAAK, status: 'klaar' })).status, 200)
  await opdrachtTaken(db as never, KAART); await ngsTaken(db as never, DEAL); await takenOverzicht(db as never)
  assert.deepEqual(koppelingen(db), AF)
}

test('terug open in de agenda: ook weer open op de kaart, bij de deal en in Taken', async () => {
  const db = metTaak()
  await afgevinkt(db)
  assert.equal((await takenOverzicht(db as never)).taken.length, 0)
  assert.equal((await stuur({ actie: 'item.wijzig', id: TAAK, status: 'open' })).status, 200)
  assert.equal(db.tabellen.ag_items[0].status, 'open')
  assert.deepEqual(koppelingen(db), OPEN)
  assert.equal((await takenOverzicht(db as never)).taken.length, 2)
  // Een andere wijziging raakt ze niet, en afvinken blijft afvinken.
  const schreef = db.schrijf.length
  await stuur({ actie: 'item.wijzig', id: TAAK, titel: 'Klant vandaag opbellen', status: 'open' })
  assert.deepEqual(db.schrijf.slice(schreef), ['ag_items.update'])
  await afgevinkt(db)
})

test('terug open vanaf de projectkaart, of al langer weer open: de rij op de kaart volgt', async () => {
  const db = metTaak()
  await afgevinkt(db)
  await taakKlaar(db as never, { soort: 'kaart', id: KAART }, TAAK, false, 'Bram')
  assert.deepEqual(koppelingen(db), OPEN)
  // In de agenda open, op de rij nog af: bij het openen van de kaart zet de app het recht.
  await afgevinkt(db)
  Object.assign(db.tabellen.ag_items[0], { status: 'open', afgerond_op: null })
  const [t] = (await opdrachtTaken(db as never, KAART)).taken
  assert.equal(taakIsAf(t), false)
  assert.equal(db.tabellen.opdracht_taken[0].afgerond_op, null)
  assert.equal((await ngsTaken(db as never, DEAL)).taken[0].afgerond_op, null)
})

test('een taak die in de agenda weggegooid is, gaat op de kaart niet weer open', async () => {
  const db = metTaak()
  await afgevinkt(db)
  Object.assign(db.tabellen.ag_items[0], { status: 'open', afgerond_op: null, verwijderd_op: '2026-12-26T10:00:00Z' })
  const [t] = (await opdrachtTaken(db as never, KAART)).taken
  assert.ok(taakIsAf(t) && t.afgerond_op)
})

test('Nog nodig: komt onder de beschrijving, en een mislukte lezing laat alles staan', async () => {
  const db = metTaak({ velden: { akkoord: { open: ['x'] } }, beschrijving_json: opmaak('Lange uitleg.') })
  const [t] = db.tabellen.ag_items
  const vooraf = structuredClone(t)
  let n = 0
  db.fout = (tabel, soort) => (tabel === 'ag_items' && soort === 'select' && ++n === 2 ? 'canceling statement due to statement timeout' : undefined)
  const mis = await stuur({ actie: 'item.nodig', id: TAAK, tekst: 'De login' })
  assert.deepEqual([mis.status, mis.error], [400, 'De taak kon niet gelezen worden. Probeer het opnieuw.'])
  assert.deepEqual(t, vooraf)
  db.fout = null
  assert.equal((await stuur({ actie: 'item.nodig', id: TAAK, tekst: 'De login' })).status, 200)
  assert.match(t.beschrijving, /^Lange uitleg\.\n\n[\s\S]*Nodig \(Bram[\s\S]*De login$/)
  assert.deepEqual(Object.keys(t.velden).sort(), ['akkoord', 'nodig'])
  assert.equal(t.beschrijving_json.content.length, 2)
})

test('notitie bij Dag afsluiten: komt ook in de opmaak, en een mislukte lezing laat alles staan', async () => {
  const db = metTaak({ beschrijving_json: opmaak('Lange uitleg.') })
  const [t] = db.tabellen.ag_items
  const vooraf = structuredClone(t)
  const notitie = { actie: 'item.wijzig', id: TAAK, beschrijving: notitieErbij(t.beschrijving, 'Morgen verder.', '2026-12-26'), toegewezen: [BRAM] }
  const tweede = (tekst: string) => { let n = 0; db.fout = (tabel, soort) => (tabel === 'ag_items' && soort === 'select' && ++n === 2 ? tekst : undefined) }
  tweede('canceling statement due to statement timeout')
  const mis = await stuur(notitie)
  assert.deepEqual([mis.status, mis.error], [400, 'De taak kon niet gelezen worden. Probeer het opnieuw.'])
  assert.deepEqual([t, db.schrijf], [vooraf, []])
  db.fout = null
  assert.equal((await stuur(notitie)).status, 200)
  assert.equal(t.beschrijving, notitie.beschrijving)
  // Het taakvenster toont de opmaak: daar staat de notitie dus ook.
  assert.equal(markdownVanDoc(t.beschrijving_json), notitie.beschrijving)
  // Vóór de kolom met de opmaak bestaat, wordt de tekst gewoon bewaard.
  tweede('column ag_items.beschrijving_json does not exist')
  assert.equal((await stuur({ ...notitie, beschrijving: 'Kort.' })).status, 200)
  assert.equal(t.beschrijving, 'Kort.')
})

test('een taak van Boekhouding & Fiscaal: lukt de status daar niet, dan is ze in de agenda ook niet af', async () => {
  const db = metTaak()
  const fiscaal: Rij = { id: U(80), ag_item_id: TAAK, soort: 'aangifte', serie: 'btw:ez', sleutel: 'btw:ez:2027-Q1', titel: 'Btw-aangifte', status: 'nog_te_doen', actief: true, checklist: [], herinneringen: [], labels: [], aangepast: [] }
  db.tabellen.fiscale_taken.push(fiscaal)
  const vink = (status: string) => stuur({ actie: 'item.wijzig', id: TAAK, status })
  const stand = () => [db.tabellen.ag_items[0].status, fiscaal.status]
  for (const wat of ['select', 'update']) {
    db.fout = (tabel, soort) => (tabel === 'fiscale_taken' && soort === wat ? 'canceling statement due to statement timeout' : undefined)
    const mis = await vink('klaar')
    assert.deepEqual([mis.status, stand()], [400, ['open', 'nog_te_doen']], wat)
    assert.match(mis.error, /Probeer het opnieuw/)
  }
  db.fout = null
  assert.equal((await vink('klaar')).status, 200)
  assert.deepEqual(stand(), ['klaar', 'ingediend'])
  assert.equal((await vink('open')).status, 200)
  assert.deepEqual(stand(), ['open', 'nog_te_doen'])
})
