// Mogelijke dubbele facturen en snel de datum aanpassen (pure logica).
// Uitvoeren: npx tsx tests/facturatie-dubbels.test.ts
import assert from 'node:assert/strict'
import {
  vindDubbels, dubbelsVoorNieuw, lijktDubbel, normNummer, normKlant, gelijkenis, anderePeriode, maandRitme,
  bijnaZelfdeBedrag, paarVan, kantVan, isPaar, kandidaatVan, type DubbelKandidaat,
} from '../lib/facturatie/dubbels'
import { snelleDatums, naVerplaatsen, maandRaster } from '../lib/facturatie/verplaatsen'
import { momentSleutel, type Moment } from '../lib/facturatie/planner-model'

let n = 0
const test = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }

let teller = 0
const k = (p: Partial<DubbelKandidaat> & { datum: string }): DubbelKandidaat => ({
  id: p.id ?? `inv:${++teller}`, client_id: p.client_id === undefined ? 'k1' : p.client_id, klant: p.klant ?? 'Bakkerij Peeters BV',
  datum: p.datum, bedrag_excl: p.bedrag_excl ?? 500, titel: p.titel ?? null, omschrijving: p.omschrijving ?? null,
  extern_nr: p.extern_nr ?? null, recurring_id: p.recurring_id ?? null, invoice_id: p.invoice_id ?? null, status: p.status ?? 'gepland',
})

console.log('Dubbels')

test('zelfde klant en bedrag in dezelfde maand = dubbel', () => {
  const r = lijktDubbel(k({ datum: '2026-11-03' }), k({ datum: '2026-11-25' }))
  assert.equal(r?.reden, 'bedrag')
  assert.match(r!.uitleg, /dezelfde maand/)
})

test('aangrenzende maand: binnen 21 dagen wel, verder niet', () => {
  assert.equal(lijktDubbel(k({ datum: '2026-11-28' }), k({ datum: '2026-12-05' }))?.reden, 'bedrag')
  assert.equal(lijktDubbel(k({ datum: '2026-11-02' }), k({ datum: '2026-12-28' })), null)
})

test('vast maandritme (zelfde dag, opeenvolgende maanden) is geen dubbel', () => {
  assert.equal(lijktDubbel(k({ datum: '2026-11-15' }), k({ datum: '2026-12-15' })), null)
  assert.equal(maandRitme('2026-11-30', '2026-12-31'), true)
  assert.equal(maandRitme('2026-11-15', '2027-01-15'), false)
})

test('andere klant of ander bedrag = geen dubbel', () => {
  assert.equal(lijktDubbel(k({ datum: '2026-11-03' }), k({ datum: '2026-11-04', client_id: 'k2', klant: 'Andere' })), null)
  assert.equal(lijktDubbel(k({ datum: '2026-11-03' }), k({ datum: '2026-11-04', bedrag_excl: 750 })), null)
})

test('klant zonder id: vergelijkt de naam zonder rechtsvorm', () => {
  assert.equal(normKlant('Bakkerij Peeters BV'), 'bakkerij peeters')
  assert.equal(normKlant('bakkerij  peeters'), 'bakkerij peeters')
  assert.equal(normKlant('Geen klant'), null)
  const r = lijktDubbel(k({ datum: '2026-11-03', client_id: null }), k({ datum: '2026-11-05', client_id: null, klant: 'BAKKERIJ PEETERS' }))
  assert.equal(r?.reden, 'bedrag')
  assert.equal(lijktDubbel(k({ datum: '2026-11-03', client_id: null, klant: 'Geen klant' }), k({ datum: '2026-11-05', client_id: null, klant: 'Geen klant' })), null)
})

test('zelfde extern factuurnummer = dubbel, ook bij een andere klant', () => {
  assert.equal(normNummer('2026-0123'), normNummer('2026/123'))
  assert.equal(normNummer('  '), null)
  const r = lijktDubbel(k({ datum: '2026-03-01', extern_nr: '2026-123', bedrag_excl: 100 }), k({ datum: '2026-09-01', extern_nr: '2026 / 123', client_id: 'k9', bedrag_excl: 900 }))
  assert.equal(r?.reden, 'nummer')
})

test('andere periode in de titel = geen dubbel', () => {
  assert.equal(anderePeriode('Sociale media (november 2026)', 'Sociale media (december 2026)'), true)
  assert.equal(anderePeriode('Hosting Q1 2027', 'Hosting Q2 2027'), true)
  assert.equal(anderePeriode('Website, factuur 2 van 4', 'Website, factuur 3 van 4'), true)
  assert.equal(anderePeriode('Voorschot website', 'Saldo website'), true)
  assert.equal(anderePeriode('Sociale media (november 2026)', 'Sociale media november'), false)
  assert.equal(anderePeriode('Website', 'Website'), false)
  assert.equal(lijktDubbel(k({ datum: '2026-11-03', titel: 'Voorschot website' }), k({ datum: '2026-11-20', titel: 'Saldo website' })), null)
})

test('bijna dezelfde tekst en bedrag (ook incl. tegenover excl. btw) = dubbel', () => {
  assert.equal(bijnaZelfdeBedrag(1000, 1210), true)
  assert.equal(bijnaZelfdeBedrag(1000, 1015), true)
  assert.equal(bijnaZelfdeBedrag(1000, 1100), false)
  assert.ok(gelijkenis('Ontwerp infopanelen showroom', 'ontwerp infopanelen (showroom)') >= 0.8)
  const r = lijktDubbel(
    k({ datum: '2026-10-20', titel: 'Ontwerp infopanelen showroom', bedrag_excl: 1000 }),
    k({ datum: '2026-11-25', titel: 'Ontwerp infopanelen (showroom)', bedrag_excl: 1210 }),
  )
  assert.equal(r?.reden, 'tekst')
  // Andere tekst, ander bedrag: niets.
  assert.equal(lijktDubbel(k({ datum: '2026-10-20', titel: 'Logo', bedrag_excl: 1000 }), k({ datum: '2026-11-25', titel: 'Huisstijlgids', bedrag_excl: 1210 })), null)
})

test('maanden van dezelfde reeks en geannuleerd zijn nooit een dubbel', () => {
  assert.equal(lijktDubbel(k({ datum: '2026-11-03', recurring_id: 'r1' }), k({ datum: '2026-11-20', recurring_id: 'r1' })), null)
  assert.equal(lijktDubbel(k({ datum: '2026-11-03' }), k({ datum: '2026-11-20', status: 'geannuleerd' })), null)
  assert.equal(lijktDubbel(k({ datum: '2026-11-03', invoice_id: 'f1' }), k({ id: 'rec:r1:2026-11', datum: '2026-11-03', invoice_id: 'f1', recurring_id: 'r1' })), null)
})

test('een reeks tegenover een losse factuur in dezelfde maand = dubbel', () => {
  const r = lijktDubbel(k({ id: 'rec:r1:2026-11', recurring_id: 'r1', datum: '2026-11-01', bedrag_excl: 595 }), k({ datum: '2026-11-10', bedrag_excl: 595 }))
  assert.equal(r?.reden, 'bedrag')
})

test('vindDubbels: beide kanten, sterkste reden eerst, "geen dubbel" telt niet meer', () => {
  const a = k({ id: 'inv:a', datum: '2026-11-03', extern_nr: '2026-7' })
  const b = k({ id: 'inv:b', datum: '2026-11-10', extern_nr: '2026-007' })
  const c = k({ id: 'inv:c', datum: '2026-11-20' })
  const d = k({ id: 'inv:d', datum: '2026-11-20', client_id: 'k2', klant: 'Ander', bedrag_excl: 80 })
  const m = vindDubbels([a, b, c, d])
  assert.equal(m.get('inv:a')?.[0].reden, 'nummer')
  assert.equal(m.get('inv:a')?.[0].met, 'inv:b')
  assert.equal(m.get('inv:b')?.[0].met, 'inv:a')
  assert.equal(m.get('inv:c')?.length, 2)
  assert.equal(m.has('inv:d'), false)
  const zonder = vindDubbels([a, b, c, d], [paarVan(a, b), paarVan(a, c), paarVan(b, c)])
  assert.equal(zonder.size, 0)
})

test('paarsleutel: volgorde maakt niet uit, een reeks telt als geheel', () => {
  const a = k({ id: 'rec:r1:2026-11', recurring_id: 'r1', datum: '2026-11-01' })
  const b = k({ id: 'inv:x', datum: '2026-11-04' })
  assert.equal(kantVan(a), 'rec:r1')
  assert.equal(paarVan(a, b), paarVan(b, a))
  assert.equal(isPaar(paarVan(a, b)), true)
  assert.equal(isPaar('drop table'), false)
  assert.equal(isPaar('inv:a|inv:b|inv:c'), false)
})

test('dubbelsVoorNieuw: een nieuw item tegenover de lijst, zichzelf niet', () => {
  const bestaande = [k({ id: 'inv:a', datum: '2026-11-03' }), k({ id: 'inv:b', datum: '2026-05-03' })]
  const r = dubbelsVoorNieuw(k({ id: 'nieuw', datum: '2026-11-18' }), bestaande)
  assert.deepEqual(r.map((x) => x.met), ['inv:a'])
  assert.equal(dubbelsVoorNieuw(k({ id: 'inv:a', datum: '2026-11-03' }), bestaande).length, 0)
})

test('snel genoeg voor duizenden items', () => {
  const veel: DubbelKandidaat[] = []
  for (let i = 0; i < 4000; i++) veel.push(k({ id: `inv:v${i}`, client_id: `k${i % 60}`, datum: `2026-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 27) + 1).padStart(2, '0')}`, bedrag_excl: 100 + (i % 37) }))
  const t = Date.now()
  vindDubbels(veel)
  assert.ok(Date.now() - t < 2000, `te traag: ${Date.now() - t} ms`)
})

console.log('Datum aanpassen')

const VANDAAG = '2026-12-02'   // woensdag
const moment = (p: Partial<Moment> = {}): Moment => ({
  id: p.id ?? momentSleutel('invoice', 'f1'), bron: p.bron ?? 'invoice', bronId: 'f1', maand: (p.datum ?? '2026-12-10').slice(0, 7), datum: p.datum ?? '2026-12-10',
  client_id: 'k1', klant: 'Verheyen Tegels', project: 'Sociale media', omschrijving: 'Maand december', type: 'Eenmalig',
  bedrag_excl: 680, btw_pct: 21, bedrag_incl: 822.8, status: p.status ?? 'gepland', ruweStatus: p.ruweStatus ?? 'te_versturen', herkomst: 'eenmalig', terugkerend: false,
  verantwoordelijke: null, volledig: true, ontbrekend: [], contract_id: null, contract_titel: null, recurring_id: p.recurring_id ?? null, invoice_id: 'f1', wam_id: null,
  schema: null, opmerking: null, dienst: null, betaaltermijn: 30, verzonden_op: p.verzonden_op ?? null, verzonden_door: null, betaald_op: null, verwacht_op: '2027-01-09',
  acties: { bekijkenUrl: '/admin/invoices?maand=2026-12', aanpassenUrl: '/admin/invoices?maand=2026-12', voorbereidenUrl: null, kanVerstuurd: true, kanVerplaatsen: true, kanAnnuleren: true },
})

test('snelle keuzes: vandaag, morgen, maandag volgende week, 1ste van volgende maand', () => {
  assert.deepEqual(snelleDatums(VANDAAG).map((s) => s.datum), ['2026-12-02', '2026-12-03', '2026-12-07', '2027-01-01'])
  assert.equal(snelleDatums('2026-12-06')[2].datum, '2026-12-07')   // zondag → de maandag erna
  assert.equal(snelleDatums('2026-12-31')[1].datum, '2027-01-01')
})

test('factuur verplaatsen: maand, vervaldatum en status volgen, de rest blijft', () => {
  const m = moment()
  const na = naVerplaatsen(m, '2027-01-05', VANDAAG)
  assert.equal(na.datum, '2027-01-05')
  assert.equal(na.maand, '2027-01')
  assert.equal(na.verwacht_op, '2027-02-04')
  assert.equal(na.acties.bekijkenUrl, '/admin/invoices?maand=2027-01')
  assert.equal(na.status, 'gepland')
  assert.equal(na.id, m.id)
  assert.equal(na.bedrag_excl, m.bedrag_excl)
  assert.equal(na.omschrijving, m.omschrijving)
  assert.equal(naVerplaatsen(m, VANDAAG, VANDAAG).status, 'te_versturen')
  assert.equal(naVerplaatsen(m, '2026-11-20', VANDAAG).status, 'achterstallig')
  assert.equal(m.datum, '2026-12-10')   // origineel onaangeroerd
})

test('maand van een reeks: id en maand blijven, enkel de dag schuift', () => {
  const m = moment({ id: momentSleutel('recurring', 'r1', '2026-12'), bron: 'recurring', recurring_id: 'r1' })
  const na = naVerplaatsen(m, '2027-01-03', VANDAAG)
  assert.equal(na.id, 'rec:r1:2026-12')
  assert.equal(na.maand, '2026-12')
  assert.equal(na.datum, '2027-01-03')
  assert.equal(na.verwacht_op, '2027-02-02')
})

test('gefactureerd blijft gefactureerd; ongeldige datum verandert niets', () => {
  const m = moment({ status: 'verstuurd', ruweStatus: 'verstuurd', verzonden_op: '2026-12-01' })
  assert.equal(naVerplaatsen(m, '2026-11-01', VANDAAG).status, 'verstuurd')
  assert.equal(naVerplaatsen(m, 'morgen', VANDAAG), m)
})

test('kandidaatVan neemt project als titel', () => {
  const c = kandidaatVan(moment())
  assert.equal(c.titel, 'Sociale media')
  assert.equal(c.invoice_id, 'f1')
})

test('kalendertje: 6 weken van maandag tot zondag rond de maand', () => {
  const dec = maandRaster('2026-12')
  assert.equal(dec.length, 42)
  assert.equal(dec[0], '2026-11-30') // 1 december 2026 is een dinsdag
  assert.ok(dec.includes('2026-12-01') && dec.includes('2026-12-31'))
  assert.equal(dec[41], '2027-01-10')
  const feb = maandRaster('2027-02') // 1 februari 2027 is een maandag
  assert.equal(feb[0], '2027-02-01')
  assert.ok(feb.includes('2027-02-28') && !feb.includes('2027-02-29'))
})

console.log(`\n${n} tests geslaagd`)
