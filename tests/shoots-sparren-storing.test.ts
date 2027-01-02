// Shoots en sparrapporten terwijl de databank hapert: een keuze gaat niet stil verloren, een taak staat nooit op niemand en
// een leeg scherm bewaart nooit over een rapport heen. Uitvoeren: npx tsx --test tests/shoots-sparren-storing.test.ts
import { BRAM, KLANT, LIJST, MARCO, U, dag, wereld, wieOp, type Rij } from './hulp-taken'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PDFDocument } from 'pdf-lib'
/* eslint-disable @typescript-eslint/no-require-imports */
const { bewaarShoot, verzondenAan, zetShootTeam } = require('../lib/shoots/server') as typeof import('../lib/shoots/server')
const shootRoute = require('../app/api/admin/shoots/[id]/route') as typeof import('../app/api/admin/shoots/[id]/route')
const { bevestig, bewaarConcept, naarAgenda, rapportVoorMeeting, zetMeetingSoort } = require('../lib/sparrapport/server') as typeof import('../lib/sparrapport/server')
/* eslint-enable @typescript-eslint/no-require-imports */

const STORING = 'canceling statement due to statement timeout'
const adres = (naam: string) => [naam, 'voorbeeld.test'].join('@')
const SHOOT = U(300), MEETING = U(310), RAPPORT = U(311), S1 = U(320), S2 = U(321)
const wie = (rijen: Rij[]) => rijen.map((b) => b.naam)

function shootWereld() {
  const db = wereld({
    shoot_briefings: [{ id: SHOOT, client_id: KLANT, titel: 'Reels', status: 'gepland', versie: 1, shoot_date: dag(10), betrokkenen: [{ id: 'b1', naam: 'Contact klant', rol: '', email: adres('contact'), telefoon: '' }] }],
    shoot_links: [{ id: U(301), shoot_id: SHOOT, email: adres('contact'), naam: 'Contact klant', created_at: '2026-12-20T10:00:00Z', geopend_op: null, bevestigd_op: '2026-12-21T10:00:00Z', bevestigd_moment: null }],
    shoot_script_opnames: [],
    personeel: [{ id: U(302), voornaam: 'Marco', achternaam: 'Castermans', email: adres('marco'), telefoon: '0470', functie: 'Fotograaf' }],
  })
  for (const p of db.tabellen.ag_personen) p.email = adres(p.naam.split(' ')[0].toLowerCase())
  return db
}

test('wie is erbij: zijn de mensen niet te lezen, dan een fout en blijft de shoot zoals ze was', async () => {
  for (const tabel of ['shoot_briefings', 'ag_personen', 'personeel']) {
    const db = shootWereld()
    db.fout = (t, s) => (t === tabel && s === 'select' ? STORING : undefined)
    await assert.rejects(zetShootTeam(db, SHOOT, [MARCO], 'Team'), /timeout/, tabel)
    assert.deepEqual([db.tabellen.shoot_briefings[0].versie, wie(db.tabellen.shoot_briefings[0].betrokkenen)], [1, ['Contact klant']], tabel)
  }
  const db = shootWereld()
  await zetShootTeam(db, SHOOT, [MARCO], 'Team')
  const [, m] = db.tabellen.shoot_briefings[0].betrokkenen
  assert.deepEqual([db.tabellen.shoot_briefings[0].versie, m.naam, m.rol, m.telefoon], [2, 'Marco Castermans', 'Fotograaf', '0470'])
})

test('naar wie het shootplan ging: niet te lezen is nooit "nog naar niemand verstuurd"', async () => {
  const db = shootWereld()
  const open = () => shootRoute.GET({} as never, { params: Promise.resolve({ id: SHOOT }) })
  assert.equal((await (await open()).json()).verzonden.length, 1)
  db.fout = (t) => (t === 'shoot_links' ? STORING : undefined)
  await assert.rejects(verzondenAan(db, SHOOT), /timeout/)
  const log = console.error; console.error = () => {}
  assert.equal((await open()).status, 500)
  console.error = log
  // Vóór de migratie, zonder de kolommen van bevestigen: de lijst blijft werken.
  let keer = 0
  db.fout = (t) => (t === 'shoot_links' && keer++ === 0 ? 'column shoot_links.bevestigd_op does not exist' : undefined)
  assert.equal((await verzondenAan(db, SHOOT)).length, 1)
})

test('shoot plannen: is de gekozen lijst niet te lezen, dan een fout en geen shoot zonder die lijst', async () => {
  const db = shootWereld()
  const plan = (lijst: string) => bewaarShoot(db, null, { client_id: KLANT, plan: { titel: 'Reels januari', datum: dag(20) }, ag_lijst_id: lijst }, { userId: U(11), email: null })
  db.fout = (t) => (t === 'ag_lijsten' ? STORING : undefined)
  await assert.rejects(plan(LIJST), /timeout/)
  assert.equal(db.tabellen.shoot_briefings.length, 1)
  db.fout = null
  await plan(LIJST)
  await plan(U(399)) // een lijst die echt niet (meer) bestaat: een shoot zonder lijst, zoals altijd
  assert.deepEqual(db.tabellen.shoot_briefings.slice(1).map((s) => s.ag_lijst_id ?? null), [LIJST, null])
})

const spar = (rapport: Rij = {}) => wereld({
  klant_meetings: [{ id: MEETING, client_id: KLANT, klant_naam: 'Klant A', titel: 'Sparren', starts_at: `${dag(-2)}T09:00:00Z`, ends_at: `${dag(-2)}T10:00:00Z`, status: 'gepland', meeting_soort: 'sparren' }],
  sparrapporten: [{ id: RAPPORT, meeting_id: MEETING, client_id: KLANT, titel: 'Sparrapport', notities: 'Wat er al stond', bevindingen: [], stappen: [], status: 'concept', versie: 3, ...rapport }],
})

test('sparrapport: is het bestaande rapport niet te lezen, dan opent, bewaart en verandert er niets', async () => {
  const db = spar()
  const nieuw = { notities: 'Nieuw getypt', bevindingen: [], stappen: [] }
  db.fout = (t, s) => (t === 'sparrapporten' && s === 'select' ? STORING : undefined)
  await assert.rejects(rapportVoorMeeting(db as never, MEETING, null), /timeout/)
  await assert.rejects(bewaarConcept(db as never, MEETING, nieuw, 'Team'), /timeout/)
  await assert.rejects(zetMeetingSoort(db as never, MEETING, null), /timeout/)
  assert.deepEqual([db.tabellen.sparrapporten.length, db.tabellen.sparrapporten[0].notities, db.tabellen.klant_meetings[0].meeting_soort], [1, 'Wat er al stond', 'sparren'])
  db.fout = null
  assert.equal((await bewaarConcept(db as never, MEETING, nieuw, 'Team')).notities, 'Nieuw getypt')
  assert.equal(db.tabellen.sparrapporten.length, 1)
})

const stap = (id: string, persoon_id: string | null) => ({ id, wat: `Stap ${id.slice(-1)}`, wie: 'wij', tegen: dag(7), persoon_id, klanttaak_id: null, agenda_id: null })

test('sparrapport naar de agenda: zijn de mensen niet te lezen, dan komt er geen taak op niemand', async () => {
  const db = spar({ status: 'bevestigd', stappen: [stap(S1, MARCO), stap(S2, null)] })
  db.fout = (t, s) => (t === 'ag_personen' && s === 'select' ? STORING : undefined)
  await assert.rejects(naarAgenda(db as never, RAPPORT, { userId: U(11), naam: 'Team' }), /agenda is even niet te lezen/)
  assert.equal(db.tabellen.ag_items.length, 0)
  db.fout = null
  assert.equal((await naarAgenda(db as never, RAPPORT, { userId: U(11), naam: 'Team' })).nieuw, 2)
  assert.deepEqual(db.tabellen.ag_items.map((t) => wieOp(db, t.id).join()), ['Marco', 'Bram'])
  assert.deepEqual(db.tabellen.ag_toegewezen.map((r) => r.persoon_id), [MARCO, BRAM])
})

test('sparrapport: is de klant niet te lezen, dan geen pdf en geen taak zonder klantnaam', async () => {
  const db = spar({ stappen: [stap(S1, MARCO)] }), pdfs: (string | undefined)[] = []
  Object.assign(db, { storage: { from: () => ({ upload: async (_pad: string, bytes: Uint8Array) => { pdfs.push((await PDFDocument.load(bytes)).getTitle()); return { error: null } } }) } })
  const hapert = (t: string) => (t === 'clients' ? STORING : undefined)
  db.fout = hapert
  await assert.rejects(bevestig(db as never, RAPPORT, 'Team'), /timeout/)
  assert.deepEqual([pdfs, db.tabellen.sparrapporten[0].status], [[], 'concept'])
  db.fout = null
  assert.equal((await bevestig(db as never, RAPPORT, 'Team')).status, 'bevestigd')
  assert.match(String(pdfs), /Klant A/)

  db.fout = hapert
  await assert.rejects(naarAgenda(db as never, RAPPORT, { userId: U(11), naam: 'Team' }), /timeout/)
  assert.equal(db.tabellen.ag_items.length, 0)
  db.fout = null
  await naarAgenda(db as never, RAPPORT, { userId: U(11), naam: 'Team' })
  assert.deepEqual(db.tabellen.ag_items.map((t) => t.titel), ['Klant A: Stap 0'])
})
