/**
 * Klantapp, Uren: van een maand die gefactureerd is, ziet de klant wat er op zijn factuur staat (bedrag en
 * prijs per uur), ook als het item in een andere factuur zit, en elk uur staat bij de maand van die factuur.
 * Draaien: npx tsx --test tests/klant-uren-gefactureerd.test.ts
 */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { metKolommen, type Db } from './hulp-factuurroutes'
import { test } from 'node:test'
import assert from 'node:assert/strict'
/* eslint-disable @typescript-eslint/no-require-imports */
const { syncUrenFacturen } = require('../lib/uitvoering/tijd-server') as typeof import('../lib/uitvoering/tijd-server')
const { klantUrenVoorApp } = require('../lib/klanten/solutions-server') as typeof import('../lib/klanten/solutions-server')

const KLANT = '33333333-3333-4333-8333-333333333333', KAART = '11111111-1111-4111-8111-111111111111'
const NU = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' }).slice(0, 7)
const verder = (maand: string, n: number) => { const [j, m] = maand.split('-').map(Number); return new Date(Date.UTC(j, m - 1 + n, 1)).toISOString().slice(0, 7) }
const VORIG = verder(NU, -1), VOLGEND = verder(NU, 1)

const uur = (id: string, maand: string, minuten: number): Rij => ({
  id, kaart_id: KAART, datum: `${maand}-01`, minuten, factuur_id: null, factureerbaar: true, bron: 'hand', user_id: 'u', wie_naam: 'Jan Voorbeeld', notitie: id, start_op: null, eind_op: null, verwijderd_op: null,
})
const sync = (db: Db) => syncUrenFacturen(db as never, KAART, 'Test')
const item = (db: Db, maand: string) => db.tabellen.invoices.find((f) => f.voorstel_sleutel === `uren:${KAART}:${maand}` && f.status !== 'geannuleerd')!
const tarief = (db: Db, n: number) => { db.tabellen.uitvoering_kaarten[0].uurtarief = n }

/** Tien uren aan 95 in de vorige maand; de app zette het maanditem klaar. */
async function wereld() {
  const db = metKolommen(nepDatabank({
    uitvoering_kaarten: [{ id: KAART, titel: 'Software', klant_naam: 'Voorbeeld', bedrijf: 'nextgensolutions', client_id: KLANT, contract_id: null, opdracht_id: null, wie: [], facturatie_soort: 'uren', uurtarief: 95, projectwaarde: null }],
    clients: [{ id: KLANT }], project_uren: [uur('tien', VORIG, 600)], invoices: [], project_facturen: [], invoice_lines: [], factuur_links: [], factuur_peppol: [],
  }))
  await sync(db)
  return db
}
/** Een uur van de vorige maand dat pas genoteerd werd toen haar factuur al weg was; intussen kost een uur 110. */
async function metLaatUur() {
  const db = await wereld()
  item(db, VORIG).status = 'verstuurd'
  tarief(db, 110)
  db.tabellen.project_uren.push(uur('laat', VORIG, 60))
  return db
}
const toon = async (db: Db, maand?: string) => {
  const u = (await klantUrenVoorApp(db as never, KLANT, maand))!
  const m = u.maanden.find((x) => x.maand === (maand ?? NU))!
  return { ...m, perUur: u.projecten.map((p) => p.perUur), project: u.projecten.map((p) => p.bedrag), dagen: u.dagen.flatMap((d) => d.regels.map((r) => `${d.datum} ${r.notitie}`)), maanden: u.maanden.map((x) => x.maand), gekozen: u.maand.maand }
}

test('een gefactureerde maand toont het bedrag en de prijs per uur van de factuur, ook na een nieuw tarief', async () => {
  const db = await wereld()
  item(db, VORIG).status = 'verstuurd'
  tarief(db, 110)
  // Een timer die meteen weer gestopt werd: nul minuten komen nooit op een factuur.
  db.tabellen.project_uren.push(uur('nul', VORIG, 0))
  const m = await toon(db, VORIG)
  assert.deepEqual([m.stand, m.minuten, m.bedrag, m.project, m.perUur], ['gefactureerd', 600, 950, [950], [95]])
})

test('nog niet gefactureerd: de uren aan het tarief van nu', async () => {
  const db = await wereld()
  tarief(db, 110)
  const m = await toon(db, VORIG)
  assert.deepEqual([m.stand, m.bedrag, m.perUur], ['te_factureren', 1100, [110]])
})

test('een laat genoteerd uur staat bij de maand waarin het gefactureerd wordt, met de dag waarop er gewerkt is', async () => {
  // Meteen na het noteren (nog op geen enkel item), en zodra de app het op het volgende item zette.
  for (const opItem of [false, true]) {
    const db = await metLaatUur()
    if (opItem) { await sync(db); assert.equal(item(db, NU).amount_excl, 110) }
    const v = await toon(db, VORIG)
    assert.deepEqual([v.stand, v.minuten, v.bedrag, v.dagen], ['gefactureerd', 600, 950, [`${VORIG}-01 tien`]])
    const n = await toon(db)
    assert.deepEqual([n.stand, n.minuten, n.bedrag, n.perUur, n.dagen], ['loopt', 60, 110, [110], [`${VORIG}-01 laat`]])
  }
})

test('is de factuur van deze maand al weg, dan zie je de uren die erna komen bij de volgende maand', async () => {
  const db = await wereld()
  db.tabellen.project_uren.push(uur('vroeg', NU, 60))
  await sync(db)
  item(db, NU).status = 'verstuurd'
  db.tabellen.project_uren.push(uur('erna', NU, 30))
  await sync(db)
  const n = await toon(db)
  assert.deepEqual([n.gekozen, n.stand, n.bedrag, n.dagen], [NU, 'gefactureerd', 95, [`${NU}-01 vroeg`]])
  assert.deepEqual(n.maanden, [VOLGEND, NU, VORIG])
  const v = await toon(db, VOLGEND)
  assert.deepEqual([v.gekozen, v.stand, v.bedrag, v.dagen], [VOLGEND, 'loopt', 47.5, [`${NU}-01 erna`]])
})

test('zit het maanditem in een andere factuur, dan telt of die al weg is, met het bedrag van de uren zelf', async () => {
  for (const [hoofd, stand, bedrag] of [
    [{ status: 'verstuurd' }, 'gefactureerd', 950],
    [{ status: 'te_versturen' }, 'te_factureren', 1100],
    [{ status: 'geannuleerd', cancelled_at: '2027-01-05T10:00:00Z' }, 'te_factureren', 1100],
  ] as const) {
    const db = await wereld()
    db.tabellen.invoices.push({ id: 'hoofd', client_id: KLANT, voorstel_sleutel: null, amount_excl: 2950, gebundeld_in: null, cancelled_at: null, ...hoofd })
    Object.assign(item(db, VORIG), { status: 'geannuleerd', gebundeld_in: 'hoofd' })
    tarief(db, 110)
    const m = await toon(db, VORIG)
    assert.deepEqual([m.stand, m.minuten, m.bedrag], [stand, 600, bedrag])
  }
})

test('zitten er andere facturen in het maanditem, dan ziet de klant bij zijn uren enkel de uren', async () => {
  const db = await wereld()
  const f = item(db, VORIG)
  Object.assign(f, { status: 'verstuurd', amount_excl: 2950 })
  db.tabellen.invoice_lines.push({ id: 'kopie', invoice_id: f.id, volgnr: 2, artikel: 'Hosting', omschrijving: 'Hosting', aantal: 1, eenheid: 'stuk', prijs_excl: 2000, btw_pct: 21, gebundeld_uit: 'andere' })
  const m = await toon(db, VORIG)
  assert.deepEqual([m.stand, m.bedrag, m.perUur], ['gefactureerd', 950, [95]])
})

test('gemaild maar nog niet als gefactureerd gemarkeerd: voor de klant is het gefactureerd', async () => {
  const db = await wereld()
  db.tabellen.factuur_links.push({ id: 'm1', invoice_id: item(db, VORIG).id, status: 'verstuurd' })
  tarief(db, 110)
  const m = await toon(db, VORIG)
  assert.deepEqual([m.stand, m.bedrag], ['gefactureerd', 950])
})

test('een tweede item voor dezelfde maand: wat al gefactureerd is plus wat nog komt', async () => {
  const db = await wereld()
  db.tabellen.invoices.push({ id: 'hoofd', client_id: KLANT, voorstel_sleutel: null, amount_excl: 2950, status: 'verstuurd', gebundeld_in: null, cancelled_at: null })
  Object.assign(item(db, VORIG), { status: 'geannuleerd', gebundeld_in: 'hoofd' })
  db.tabellen.invoices.push({ id: 'tweede', client_id: KLANT, voorstel_sleutel: `uren:${KAART}:${VORIG}`, amount_excl: 95, status: 'te_versturen', gebundeld_in: null, cancelled_at: null })
  db.tabellen.project_uren.push({ ...uur('laat', VORIG, 60), factuur_id: 'tweede' })
  const m = await toon(db, VORIG)
  assert.deepEqual([m.stand, m.minuten, m.bedrag, m.perUur], ['te_factureren', 660, 1045, [95]])
  item(db, VORIG).status = 'verstuurd'
  assert.deepEqual([(await toon(db, VORIG)).stand, (await toon(db, VORIG)).bedrag], ['gefactureerd', 1045])
})

test('een geannuleerd maanditem telt niet: de uren staan weer te factureren', async () => {
  const db = await wereld()
  Object.assign(item(db, VORIG), { status: 'geannuleerd', cancelled_at: '2027-01-05T10:00:00Z' })
  const m = await toon(db, VORIG)
  assert.deepEqual([m.stand, m.bedrag], ['te_factureren', 950])
})

test('lukt een lezing niet, dan toont de app niets in plaats van een fout bedrag', async () => {
  const db = await metLaatUur()
  for (const tabel of ['project_uren', 'invoices', 'invoice_lines', 'factuur_links', 'factuur_peppol']) {
    db.fout = (t, s) => (t === tabel && s === 'select' ? 'even niet bereikbaar' : undefined)
    assert.equal(await klantUrenVoorApp(db as never, KLANT, VORIG), null, tabel)
  }
})
