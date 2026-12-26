/**
 * Het maanditem met uren bijwerken: nooit uren van een verstuurde factuur losmaken, nooit aan
 * een factuur komen die intussen verstuurd is, en alle uren lezen, ook na de eerste 1000.
 * Draaien: npx tsx --test tests/uren-sync.test.ts
 */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { zonderBedragen } from '../lib/uitvoering/tijd'
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { syncUrenFacturen, minutenPerKaart, laadTijd, urenVerslag, wijzigUren, haalUrenWeg } = require('../lib/uitvoering/tijd-server') as typeof import('../lib/uitvoering/tijd-server')

const KAART = '11111111-1111-4111-8111-111111111111'
const VERSTUURD = 'aaaaaaaa-0000-4000-8000-000000000001'
const OPEN = 'aaaaaaaa-0000-4000-8000-000000000002'
const maandNu = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' }).slice(0, 7)
const uur = (id: string, datum: string, minuten: number, factuur_id: string | null = null): Rij => ({
  id, kaart_id: KAART, datum, minuten, factuur_id, factureerbaar: true, bron: 'hand', wie_naam: 'Jan Voorbeeld', start_op: null, eind_op: null, verwijderd_op: null, created_at: `${datum}T10:00:00Z`,
})
const regel = (id: string, invoice_id: string, artikel = 'oud'): Rij => ({ id, invoice_id, artikel, aantal: 1, prijs_excl: 100, volgnr: 1 })

/** Een project aan 100 per uur: november is verstuurd (10 uur), deze maand staat open (1 uur, nu 2 uur gewerkt). */
function wereld() {
  return nepDatabank({
    uitvoering_kaarten: [{ id: KAART, titel: 'Software', klant_naam: 'Voorbeeld', bedrijf: 'nextgensolutions', client_id: 'k1', contract_id: 'c1', opdracht_id: null, wie: [], facturatie_soort: 'uren', uurtarief: 100, projectwaarde: null }],
    project_uren: [uur('u1', '2025-11-10', 600, VERSTUURD), uur('u2', `${maandNu}-01`, 60, OPEN), uur('u3', `${maandNu}-01`, 60)],
    invoices: [
      { id: VERSTUURD, voorstel_sleutel: `uren:${KAART}:2025-11`, status: 'verstuurd', cancelled_at: null, amount_excl: 1000, client_id: 'k1', contract_id: 'c1' },
      { id: OPEN, voorstel_sleutel: `uren:${KAART}:${maandNu}`, status: 'te_versturen', cancelled_at: null, amount_excl: 100, client_id: 'k1', contract_id: 'c1' },
    ],
    project_facturen: [
      { kaart_id: KAART, invoice_id: VERSTUURD, soort: 'uren', geschreven_bedrag: 1000 },
      { kaart_id: KAART, invoice_id: OPEN, soort: 'uren', geschreven_bedrag: 100 },
    ],
    invoice_lines: [regel('l1', VERSTUURD), regel('l2', OPEN)],
  })
}
type Db = ReturnType<typeof wereld>
const sync = (db: Db) => syncUrenFacturen(db as never, KAART, 'Test')
const factuur = (db: Db, id: string) => db.tabellen.invoices.find((f) => f.id === id)!
const regels = (db: Db, id: string) => db.tabellen.invoice_lines.filter((l) => l.invoice_id === id)
const vanUur = (db: Db, id: string) => db.tabellen.project_uren.find((u) => u.id === id)!.factuur_id

test('gewoon bijwerken: bedrag, regels en koppeling volgen de uren; daarna verandert er niets meer', async () => {
  const db = wereld()
  await sync(db)
  assert.equal(factuur(db, OPEN).amount_excl, 200)
  assert.deepEqual(regels(db, OPEN).map((l) => [l.aantal, l.prijs_excl]), [[2, 100]])
  assert.equal(vanUur(db, 'u3'), OPEN)
  assert.equal(vanUur(db, 'u1'), VERSTUURD)
  assert.equal(db.tabellen.project_facturen.find((p) => p.invoice_id === OPEN)!.geschreven_bedrag, 200)
  db.schrijf = []
  await sync(db)
  assert.deepEqual(db.schrijf, [], 'ongewijzigd = niets schrijven')
})

for (const tabel of ['project_uren', 'invoices', 'project_facturen', 'invoice_lines']) {
  test(`lukt het lezen van ${tabel} niet, dan wordt er niets geschreven`, async () => {
    const db = wereld()
    db.fout = (t, s) => (t === tabel && s === 'select' ? 'even niet bereikbaar' : undefined)
    await assert.rejects(sync(db), /even niet bereikbaar/)
    assert.deepEqual(db.schrijf, [])
    assert.equal(vanUur(db, 'u1'), VERSTUURD, 'uren van een verstuurde factuur blijven eraan hangen')
  })
}

test('intussen verstuurd: bedrag, regels en uren van die factuur blijven, nieuwe uren gaan naar het volgende item', async () => {
  const db = wereld()
  let gedaan = false
  db.voor = (t, s) => {
    if (t !== 'invoices' || s !== 'update' || gedaan) return
    gedaan = true
    Object.assign(factuur(db, OPEN), { status: 'verstuurd', updated_at: db.tijd() })
  }
  await sync(db)
  assert.equal(factuur(db, OPEN).amount_excl, 100)
  assert.deepEqual(regels(db, OPEN).map((l) => l.id), ['l2'])
  assert.equal(vanUur(db, 'u2'), OPEN)
  const volgend = db.tabellen.invoices.find((f) => ![OPEN, VERSTUURD].includes(f.id))!
  assert.equal(volgend.amount_excl, 100, 'enkel het nieuwe uur')
  assert.equal(vanUur(db, 'u3'), volgend.id)
})

test('twee keer tegelijk: de regels staan er één keer op', async () => {
  const db = wereld()
  // Beide rondes lezen eerst alles en schrijven dan pas.
  let wachtend = 0, vrij: () => void = () => undefined
  const poort = new Promise<void>((r) => { vrij = r })
  db.voor = async (t, s) => { if (t === 'invoices' && s === 'update') { if (++wachtend === 2) vrij(); await poort } }
  await Promise.all([sync(db), sync(db)])
  assert.equal(factuur(db, OPEN).amount_excl, 200)
  assert.equal(regels(db, OPEN).length, 1)
  assert.equal(db.tabellen.invoices.length, 2, 'geen extra item')
})

test('overlappend: de tweede ronde leest terwijl de eerste haar bedrag nog moet bewaren, geen item te veel', async () => {
  const db = wereld()
  let tweede: Promise<unknown> | null = null
  db.voor = async (t, s) => {
    // De factuur staat al op 200, het geschreven bedrag nog op 100: net dan begint een collega.
    if (t !== 'project_facturen' || s !== 'upsert' || tweede) return
    tweede = sync(db)
    await new Promise((r) => setTimeout(r, 200))
  }
  await sync(db)
  await tweede
  assert.equal(db.tabellen.invoices.length, 2, 'geen item voor volgende maand')
  assert.equal(factuur(db, OPEN).amount_excl, 200)
  assert.equal(regels(db, OPEN).length, 1)
  assert.equal(vanUur(db, 'u3'), OPEN)
})

test('met de hand aangepast bedrag blijft, ook net na de aanpassing; nieuwe uren gaan naar het volgende item', async () => {
  const db = wereld()
  Object.assign(factuur(db, OPEN), { amount_excl: 90, updated_at: db.tijd() })
  await sync(db)
  assert.equal(factuur(db, OPEN).amount_excl, 90)
  assert.equal(vanUur(db, 'u2'), OPEN)
  const volgend = db.tabellen.invoices.find((f) => ![OPEN, VERSTUURD].includes(f.id))!
  assert.equal(volgend.amount_excl, 100)
  assert.equal(vanUur(db, 'u3'), volgend.id)
})

/** Het open item (1 uur) zit samengevoegd in een andere factuur van dezelfde klant. */
function metBundel(statusHoofd: string) {
  const db = wereld()
  db.tabellen.project_uren = db.tabellen.project_uren.filter((u) => u.id !== 'u3')
  db.tabellen.invoices.push({ id: 'hoofd', voorstel_sleutel: null, status: statusHoofd, cancelled_at: null, amount_excl: 1100, client_id: 'k1', contract_id: 'c1', gebundeld_in: null, updated_at: '2026-01-05T10:00:00.000000+00:00' })
  Object.assign(factuur(db, OPEN), { status: 'geannuleerd', gebundeld_in: 'hoofd' })
  return db
}

for (const status of ['te_versturen', 'verstuurd']) {
  test(`samengevoegd met een andere factuur (${status}): de uren worden niet nog eens gefactureerd`, async () => {
    const db = metBundel(status)
    await sync(db)
    assert.deepEqual(db.schrijf, [])
    assert.equal(vanUur(db, 'u2'), OPEN)
    // Nagekomen uren van die maand: enkel die op het volgende item.
    db.tabellen.project_uren.push(uur('u3', `${maandNu}-01`, 60))
    await sync(db)
    const volgend = db.tabellen.invoices.find((f) => ![OPEN, VERSTUURD, 'hoofd'].includes(f.id))!
    assert.equal(volgend.amount_excl, 100)
    assert.notEqual(volgend.voorstel_sleutel, factuur(db, OPEN).voorstel_sleutel)
    assert.equal(vanUur(db, 'u2'), OPEN)
    assert.equal(vanUur(db, 'u3'), volgend.id)
  })
}

test('de factuur waarin het item zat is geannuleerd: de uren komen weer op een eigen item', async () => {
  const db = metBundel('geannuleerd')
  await sync(db)
  const nieuw = db.tabellen.invoices.find((f) => ![OPEN, VERSTUURD, 'hoofd'].includes(f.id))!
  assert.equal(nieuw.amount_excl, 100)
  assert.equal(vanUur(db, 'u2'), nieuw.id)
})

test('uren liggen vast zodra ze op een verstuurde factuur staan, ook als hun factuur in een andere zit', async () => {
  const HOOFD = 'aaaaaaaa-0000-4000-8000-000000000009', U = 'bbbbbbbb-0000-4000-8000-000000000001'
  const ik = { userId: 'u', naam: 'Jan Voorbeeld', zaakvoerder: true } as never
  const met = (hoofd: Rij) => {
    const db = wereld()
    db.tabellen.project_uren = [uur(U, '2026-11-10', 60, OPEN)]
    Object.assign(factuur(db, OPEN), { status: 'geannuleerd', gebundeld_in: HOOFD, voorstel_sleutel: `uren:${KAART}:2026-11` })
    db.tabellen.invoices.push({ id: HOOFD, voorstel_sleutel: null, status: 'te_versturen', cancelled_at: null, amount_excl: 500, client_id: 'k1', contract_id: 'c1', gebundeld_in: null, ...hoofd })
    return db
  }
  const dicht = met({ status: 'verstuurd' })
  await assert.rejects(wijzigUren(dicht as never, U, { duur: '3u' }, ik), /liggen vast/)
  await assert.rejects(haalUrenWeg(dicht as never, U, ik), /liggen vast/)
  assert.equal(dicht.tabellen.project_uren[0].minuten, 60)
  assert.equal((await laadTijd(dicht as never, KAART, ik)).uren[0].opFactuur, 'verstuurd')
  await wijzigUren(dicht as never, U, { notitie: 'Knop hersteld' }, ik)
  assert.equal(dicht.tabellen.project_uren[0].notitie, 'Knop hersteld', 'een notitie mag altijd')
  // Nog niet verstuurd, maar die andere factuur heeft een kopie van de regels: ze zou het oude aantal uren blijven rekenen.
  const samen = met({})
  await assert.rejects(wijzigUren(samen as never, U, { duur: '3u' }, ik), /terug apart/)
  await assert.rejects(haalUrenWeg(samen as never, U, ik), /terug apart/)
  assert.equal(samen.tabellen.project_uren[0].minuten, 60)
  // Terug apart gezet: dan kan het gewoon.
  Object.assign(factuur(samen, OPEN), { status: 'te_versturen', gebundeld_in: null })
  await wijzigUren(samen as never, U, { duur: '3u' }, ik)
  assert.equal(samen.tabellen.project_uren[0].minuten, 180)
})

test('nieuwe regels bewaren mislukt: de vorige blijven staan en de volgende ronde zet het recht', async () => {
  const db = wereld()
  db.fout = (t, s) => (t === 'invoice_lines' && s === 'insert' ? 'te druk' : undefined)
  await sync(db)
  assert.deepEqual(regels(db, OPEN).map((l) => l.id), ['l2'])
  db.fout = null
  await sync(db)
  assert.deepEqual(regels(db, OPEN).map((l) => l.aantal), [2])
  assert.equal(factuur(db, OPEN).amount_excl, 200)
})

test('meer dan 1000 registraties op één project: alles telt mee, op de factuur en op het scherm', async () => {
  const db = wereld()
  for (let i = 0; i < 2300; i++) db.tabellen.project_uren.push(uur(`v${String(i).padStart(5, '0')}`, `${maandNu}-01`, 6))
  await sync(db)
  assert.equal(factuur(db, OPEN).amount_excl, 200 + 230 * 100)
  const totaal = 600 + 120 + 2300 * 6
  assert.equal((await minutenPerKaart(db as never, [KAART])).get(KAART), totaal)
  const t = await laadTijd(db as never, KAART, { userId: 'x', email: null, naam: 'Jan', zaakvoerder: false })
  assert.equal(t.totaalMinuten, totaal)
  assert.equal((await urenVerslag(db as never, OPEN))!.minuten, totaal - 600)
})

test('de tijdlijn zonder bedragen voor wie geen zaakvoerder is', () => {
  const eur = (n: number) => n.toLocaleString('nl-BE', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2 })
  assert.equal(zonderBedragen(`Gefactureerd per uur · Uurtarief ${eur(86.88)}`), 'Gefactureerd per uur · Uurtarief aangepast')
  assert.equal(zonderBedragen(`Projectwaarde ${eur(12345.5)}`), 'Projectwaarde aangepast')
  assert.equal(zonderBedragen(`Uren van december 2026 staan bij Te factureren (12u 30, ${eur(1062.5)}).`), 'Uren van december 2026 staan bij Te factureren (12u 30).')
  assert.equal(zonderBedragen('Tarief afgesproken op 4 december 2026: €85 per uur, samen 1.250,50 euro.'), 'Tarief afgesproken op 4 december 2026: (bedrag) per uur, samen (bedrag).')
  assert.equal(zonderBedragen('Fase: Briefing, deadline 12/01/2027 om 17:00'), 'Fase: Briefing, deadline 12/01/2027 om 17:00')
})
