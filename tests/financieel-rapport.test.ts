// Omzetrapport (wat brengt het meeste op) en kosten per categorie (pure logica).
// Uitvoeren: npx tsx tests/financieel-rapport.test.ts
import assert from 'node:assert/strict'
import { bouwFeiten, periodeVan, vorigePeriode, totalen, type RuweFactuur } from '../lib/omzet/analyse'
import { ranglijst, kerncijfers, bereikVan, balkBreedte, OVERIGE } from '../lib/financieel/rapport'
import {
  uitKostenposten, uitAankopen, samenstellen, perCategorie, perLeverancier, filterBedrijf, totaalKosten, categorieVan,
  type KostPost, type AankoopRij, type Aankoopfactuur,
} from '../lib/boekhouding/model'
import { clearfacts } from '../lib/boekhouding/clearfacts'

let n = 0
const test = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }
let id = 0
const F = (d: Partial<RuweFactuur>): RuweFactuur => ({ id: `f${++id}`, client_id: 'k1', invoice_date: '2026-09-10', description: 'Factuur', status: 'verstuurd', amount_excl: 0, amount_incl: 0, service_slug: null, kind: 'client', ...d })
const VANDAAG = '2026-12-02'
const jaar = periodeVan('jaar:2026', VANDAAG)

console.log('Omzetrapport')

const facturen = [
  F({ client_id: 'a', amount_excl: 5000, service_slug: 'webdesign', bedrijf: 'nextgenmedia' }),
  F({ client_id: 'a', amount_excl: 1000, service_slug: 'social-media', bedrijf: 'nextgenmedia', invoice_date: '2026-03-01' }),
  F({ client_id: 'b', amount_excl: 3000, service_slug: 'marketing-consultancy', bedrijf: 'nextgensolutions' }),
  F({ client_id: 'c', amount_excl: 1000, service_slug: 'social-media' }),
  F({ client_id: 'c', amount_excl: 999, status: 'te_versturen' }),          // nog niet gefactureerd: telt niet
  F({ client_id: 'd', amount_excl: 777, status: 'geannuleerd' }),           // geannuleerd: telt niet
  F({ client_id: 'e', amount_excl: 888, kind: 'wam' }),                     // geen omzet
  F({ client_id: 'f', amount_excl: 400, status: 'betaald', invoice_date: '2025-06-01' }),
]
const feiten = bouwFeiten(facturen, [], [], [])

test('per klant: hoogste eerst, aandeel telt op tot 100%, te factureren en geannuleerd tellen niet', () => {
  const r = ranglijst(feiten, jaar, vorigePeriode(jaar), 'client_id')
  assert.deepEqual(r.rijen.map((x) => x.sleutel), ['a', 'b', 'c'])
  assert.equal(r.rijen[0].bedrag, 600000)
  assert.equal(r.totaal, 1000000)
  assert.equal(Math.round(r.rijen.reduce((t, x) => t + x.aandeel, 0)), 100)
  assert.equal(r.rijen[0].aantal, 2)
})

test('per bedrijf en per dienst; zonder bedrijf = eigen rij', () => {
  const b = ranglijst(feiten, jaar, vorigePeriode(jaar), 'bedrijf')
  assert.deepEqual(b.rijen.map((x) => [x.sleutel, x.bedrag]), [['nextgenmedia', 600000], ['nextgensolutions', 300000], ['—', 100000]])
  const d = ranglijst(feiten, jaar, vorigePeriode(jaar), 'dienst')
  assert.equal(d.rijen[0].sleutel, 'webdesign')
  assert.equal(d.rijen.find((x) => x.sleutel === 'social-media')?.bedrag, 200000)
})

test('top N met de rest samen onder Overige: som blijft het totaal', () => {
  const r = ranglijst(feiten, jaar, vorigePeriode(jaar), 'client_id', 1)
  assert.equal(r.rijen.length, 2)
  assert.equal(r.rijen[1].sleutel, OVERIGE)
  assert.equal(r.rijen[1].samengevoegd, 2)
  assert.equal(r.rijen[0].bedrag + r.rijen[1].bedrag, r.totaal)
})

test('kerncijfers: totaal, gemiddelde, klanten en groei tegenover vorig jaar', () => {
  const k = kerncijfers(feiten, jaar, vorigePeriode(jaar))
  assert.equal(k.totaal, 1000000)
  assert.equal(k.aantalFacturen, 4)
  assert.equal(k.gemiddeld, 250000)
  assert.equal(k.klanten, 3)
  assert.equal(k.vorige, 40000)
  assert.equal(k.groeiPct, 2400)
})

test('gecrediteerd: telt op de factuurdatum en gaat eraf op de creditdatum', () => {
  const f = bouwFeiten([F({ client_id: 'x', amount_excl: 500, status: 'gecrediteerd', invoice_date: '2026-02-01', credited_at: '2026-04-01' })], [], [], [])
  assert.equal(totalen(f, periodeVan('maand:2026-02', VANDAAG)).gefactureerd, 50000)
  assert.equal(totalen(f, periodeVan('maand:2026-04', VANDAAG)).gefactureerd, -50000)
  assert.equal(totalen(f, jaar).gefactureerd, 0)
})

test('reeksmaand met de oude status betaald telt ook als gefactureerd', () => {
  const reeks = { id: 'r1', client_id: 'k', description: 'Social media', amount_excl: 595, service_slug: 'social-media' }
  const f = bouwFeiten([], [], [reeks], [
    { recurring_id: 'r1', month: '2026-09', status: 'betaald', billing_date: '2026-09-01' },
    { recurring_id: 'r1', month: '2026-10', status: 'verstuurd', billing_date: '2026-10-01' },
    { recurring_id: 'r1', month: '2026-11', status: 'te_versturen', billing_date: '2026-11-01' },
  ])
  assert.equal(totalen(f, jaar).gefactureerd, 119000)
  assert.equal(totalen(f, jaar).recurring, 119000)
})

test('periode Alles: van de eerste factuur tot vandaag (of later)', () => {
  const b = bereikVan(feiten)
  assert.deepEqual(b, { van: '2025-06-01', tot: '2026-09-10' })
  assert.deepEqual(periodeVan('alles', VANDAAG, b), { van: '2025-06-01', tot: VANDAAG, label: 'Alles' })
  assert.equal(periodeVan('alles', VANDAAG, { van: '2025-01-01', tot: '2027-03-01' }).tot, '2027-03-01')
  assert.equal(periodeVan('alles', VANDAAG, null).van, '2000-01-01')
  assert.equal(bereikVan([]), null)
  const alles = periodeVan('alles', VANDAAG, b)
  assert.equal(kerncijfers(feiten, alles, vorigePeriode(alles)).groeiPct, null)   // niets ervoor: geen vergelijking
})

test('balkbreedte: grootste = 100%, negatief of nul = geen balk', () => {
  assert.equal(balkBreedte(50, 100), 50)
  assert.equal(balkBreedte(100, 100), 100)
  assert.equal(balkBreedte(-5, 100), 0)
  assert.equal(balkBreedte(5, 0), 0)
})

console.log('Kosten per categorie')

const P = { van: '2026-01-01', tot: '2026-06-30', label: '' }
const kost = (d: Partial<KostPost>): KostPost => ({ id: `k${++id}`, name: 'Kost', category: 'Software', type: 'one_time', cost_date: '2026-02-10', start_date: null, end_date: null, billing_frequency: null, amount_excl: 100, vat_pct: 21, ...d })

test('eenmalige kost op haar datum, abonnement per maand omgerekend', () => {
  const r = uitKostenposten([
    kost({ amount_excl: 100 }),
    kost({ cost_date: '2025-12-31' }),                                                             // buiten de periode
    kost({ type: 'recurring', start_date: '2026-04-15', end_date: null, billing_frequency: 'quarterly', amount_excl: 300, category: 'Hosting' }),
    kost({ type: 'recurring', start_date: '2025-01-01', end_date: '2026-02-28', billing_frequency: 'monthly', amount_excl: 50, category: 'software ' }),
    kost({ type: 'recurring', start_date: null, amount_excl: 999 }),                               // zonder start: telt niet
  ], P.van, P.tot)
  assert.equal(r.length, 1 + 3 + 2)
  assert.equal(totaalKosten(r), 100 + 3 * 100 + 2 * 50)
  assert.equal(r.find((x) => x.categorie === 'Hosting')?.datum, '2026-04-01')
  const cats = perCategorie(r)
  assert.deepEqual(cats.map((c) => [c.label, c.bedrag]), [['Hosting', 300], ['Software', 200]])   // "software " = "Software"
  assert.equal(Math.round(cats.reduce((t, c) => t + c.aandeel, 0)), 100)
})

test('aankopen: enkel goedgekeurd, niet verwijderd en nog geen kost (anders dubbel)', () => {
  const a = (d: Partial<AankoopRij>): AankoopRij => ({ id: `a${++id}`, title: 'Laptop', amount_excl: 1000, vat_pct: 21, supplier: 'Coolblue', category: 'Materiaal', entry_date: '2026-03-03', status: 'approved', cost_entry_id: null, deleted_at: null, ...d })
  const r = uitAankopen([a({}), a({ status: 'pending' }), a({ status: 'rejected' }), a({ cost_entry_id: 'c1' }), a({ deleted_at: '2026-03-04' }), a({ status: 'approved_under_threshold', amount_excl: 40, supplier: null, category: null })], P.van, P.tot)
  assert.equal(r.length, 2)
  assert.equal(r[0].bedrag_incl, 1210)
  assert.deepEqual(perLeverancier(r).map((g) => g.label), ['Coolblue', 'Zonder leverancier'])
  assert.equal(categorieVan(null).label, 'Zonder categorie')
})

test('gekoppelde boekhouding gaat voor; app-kosten tellen dan niet nog eens', () => {
  const app: Aankoopfactuur[] = [{ id: 'x', bron: 'kosten', datum: '2026-02-01', leverancier: null, omschrijving: 'X', bedrag_excl: 80, bedrag_incl: null, categorie: 'Software' }]
  const bh: Aankoopfactuur[] = [{ id: 'y', bron: 'boekhouding', datum: '2026-02-01', leverancier: 'Adobe', omschrijving: 'Y', bedrag_excl: 90, bedrag_incl: 108.9, categorie: 'Software' }]
  assert.deepEqual(samenstellen({ boekhouding: [], app, gekoppeld: false }), { regels: app, nietMeegeteld: 0 })
  assert.deepEqual(samenstellen({ boekhouding: bh, app, gekoppeld: true }), { regels: bh, nietMeegeteld: 80 })
})

test('bedrijfsfilter op kosten', () => {
  const r: Aankoopfactuur[] = [
    { id: '1', bron: 'kosten', datum: '2026-02-01', leverancier: null, omschrijving: null, bedrag_excl: 10, bedrag_incl: null, categorie: null, bedrijf: 'nextgenmedia' },
    { id: '2', bron: 'kosten', datum: '2026-02-01', leverancier: null, omschrijving: null, bedrag_excl: 20, bedrag_incl: null, categorie: null, bedrijf: null },
  ]
  assert.equal(filterBedrijf(r, 'nextgenmedia').length, 1)
  assert.equal(filterBedrijf(r, 'geen')[0].id, '2')
  assert.equal(filterBedrijf(r, '').length, 2)
})

test('Clearfacts zonder token: nog niet gekoppeld, geen cijfers', async () => {
  const oud = process.env.CLEARFACTS_API_TOKEN
  delete process.env.CLEARFACTS_API_TOKEN
  assert.equal(clearfacts.status().gekoppeld, false)
  assert.equal(clearfacts.status().melding, 'Nog niet gekoppeld')
  process.env.CLEARFACTS_API_TOKEN = 'test'
  assert.equal(clearfacts.status().gekoppeld, false)   // ophalen bestaat nog niet: nooit "gekoppeld" zonder cijfers
  if (oud === undefined) delete process.env.CLEARFACTS_API_TOKEN; else process.env.CLEARFACTS_API_TOKEN = oud
})

void clearfacts.haalKosten({ van: P.van, tot: P.tot }).then((r) => {
  assert.deepEqual(r, [])
  console.log('  ✓ Clearfacts haalt (nog) niets op')
  console.log(`\n${n + 1} tests geslaagd`)
})
