// Financiële planning, de databanklaag: wat telt er als "nog te factureren", en in welk kwartaal hoort de btw.
// Uitvoeren: npx tsx --test tests/financiele-planning-server.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import Module from 'module'
import { db, leegDb } from './hulp-postgrest'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

const M = Module as any, vorige = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (req === 'server-only') return {}
  if (req === 'next/cache') return { revalidatePath: () => undefined }
  const m = vorige.call(this, req, ...rest)
  return req === 'react' && !m.cache ? { ...m, cache: (f: unknown) => f } : m
}
const { laadPlanning } = require('../lib/financieel/planning/server') as typeof import('../lib/financieel/planning/server')

const nu = new Date('2026-12-28T10:00:00Z').getTime()
const id = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`
const factuur = (n: number, extra: object = {}) => ({
  id: id(n), kind: 'client', client_id: 'k1', description: `Factuur ${n}`, invoice_month: '2027-01', invoice_date: '2027-01-31', amount_excl: 1000, amount_incl: 1210, vat_pct: 21,
  status: 'te_versturen', sent_at: null, extern_factuurnummer: null, contract_id: null, voorstel_sleutel: null, ...extra,
})

beforeEach((t) => {
  ;(t as any).mock.timers.enable({ apis: ['Date'], now: nu })
  leegDb(); console.warn = () => {}
  db.tabellen = {
    // De kosten van de setters hangen aan de ene verkooporganisatie; hier zonder setters, dus zonder kosten.
    sales_clients: [{ id: 'verkoop', name: 'NextGenMedia', status: 'active', created_at: '2026-01-01T00:00:00Z' }],
    app_settings: [{ key: 'fiscaal', value: { bv: { eerste_boekjaar_start: '2026-10-01', eerste_boekjaar_einde: '2027-09-30', boekjaar_einde: '09-30' } } }],
    clients: [{ id: 'k1', company_name: 'Bakkerij Voorbeeld' }],
    contracts: [{ id: 'c-getekend', title: 'Website', status: 'signed' }, { id: 'c-verstuurd', title: 'Social media 2027', status: 'sent', client_id: 'k1', contract_waarde_excl: 1000, sent_at: '2026-12-20T10:00:00Z' }, { id: 'c-weg', title: 'Oud voorstel', status: 'cancelled' }],
    factuur_peppol: [{ id: 'p1', invoice_id: id(90), status: 'verstuurd', verstuurd_op: '2026-12-21T14:56:00+00:00' }],
  }
})
const vanMaand = (p: Awaited<ReturnType<typeof laadPlanning>>, maand: string) => p.basis.find((b) => b.maand === maand)!

test('een factuur van een contract dat nog niet getekend is, telt niet als nog te factureren: ze staat bij Potentiële opdrachten', async () => {
  db.tabellen.invoices = [
    factuur(1), factuur(2, { contract_id: 'c-getekend' }), factuur(3, { contract_id: 'c-verstuurd' }), factuur(4, { contract_id: 'c-weg' }),
    // Gewerkte uren op een contract dat nog niet getekend is: dat werk is al gedaan.
    factuur(5, { contract_id: 'c-verstuurd', voorstel_sleutel: `uren:${id(7)}:2027-01`, amount_excl: 300, amount_incl: 363 }),
  ]
  db.tabellen.recurring_invoices = [
    { id: 'r-getekend', client_id: 'k1', contract_id: 'c-getekend', description: 'Hosting', amount_excl: 30, amount_incl: 36.3, vat_pct: 21, start_month: '2027-01', end_month: '2027-01', active: true, invoice_day: 'last' },
    { id: 'r-verstuurd', client_id: 'k1', contract_id: 'c-verstuurd', description: 'Social media', amount_excl: 500, amount_incl: 605, vat_pct: 21, start_month: '2027-01', end_month: '2027-01', active: true, invoice_day: 'last' },
  ]
  const p = await laadPlanning(2027)
  assert.deepEqual(p.facturen.map((f) => f.omschrijving).sort(), ['Factuur 1', 'Factuur 2', 'Factuur 5', 'Hosting'])
  assert.equal(vanMaand(p, '2027-01').omzetTeFactureren, 1000 + 1000 + 300 + 30)
  // Daar staan ze met hun eigen datum en bedrag, de maand van de reeks ook. De uren tellen al bij Nog te factureren.
  assert.deepEqual(p.potentieel.map((x) => [x.titel, x.waarde, x.facturen]), [['Social media 2027', 1000, [
    { datum: '2027-01-31', titel: 'Factuur 3', bedrag: 1000 }, { datum: '2027-01-31', titel: 'Social media', bedrag: 500 },
  ]]])
})

test('potentiële opdrachten: zonder klaargezette facturen het plan uit het contract, en wat al gefactureerd is gaat eraf', async () => {
  const c = db.tabellen.contracts[1]
  Object.assign(c, { contract_waarde_excl: 1200, invoice_frequency: 'maandelijks', duration_type: 'bepaald', start_date: '2027-01-01', end_date: '2027-03-31' })
  db.tabellen.invoices = []
  const plan = (await laadPlanning(2027)).potentieel[0]
  assert.equal(plan.waarde, 1200); assert.equal(plan.facturen.reduce((t, f) => t + f.bedrag, 0), plan.facturen.length ? 1200 : 0)
  const ver = (n: number, extra: object) => factuur(n, { contract_id: 'c-verstuurd', amount_excl: 400, ...extra })
  db.tabellen.invoices = [ver(1, { status: 'verstuurd', sent_at: '2026-12-22T10:00:00+00:00' }), ver(2, { status: 'geannuleerd' })]
  assert.deepEqual([(await laadPlanning(2027)).potentieel[0]].map((x) => [x.waarde, x.facturen]), [[800, []]])
})

test('een eigen factuur van een maand volgt het contract van haar reeks, en gecrediteerd is niet nog te factureren', async () => {
  db.tabellen.recurring_invoices = [{ id: 'r-verstuurd', client_id: 'k1', contract_id: 'c-verstuurd', description: 'Social media', amount_excl: 500, amount_incl: 605, vat_pct: 21, start_month: '2027-01', end_month: '2027-01', active: true, invoice_day: 'last' }]
  db.tabellen.recurring_invoice_months = [{ id: 'm1', recurring_id: 'r-verstuurd', month: '2027-01', status: 'te_versturen', invoice_id: id(6), amount_excl: null, billing_date: null, verwijderd_op: null }]
  db.tabellen.invoices = [factuur(6), factuur(7, { status: 'gecrediteerd' })]
  const p = await laadPlanning(2027)
  assert.deepEqual([p.facturen.length, vanMaand(p, '2027-01').omzetTeFactureren], [0, 0])
  assert.deepEqual(p.potentieel[0].facturen, [{ datum: '2027-01-31', titel: 'Factuur 6', bedrag: 1000 }])
})

test('gefactureerd telt altijd, ook als het contract nooit getekend werd', async () => {
  db.tabellen.invoices = [factuur(90, { status: 'verstuurd', contract_id: 'c-verstuurd', sent_at: '2026-12-21T14:56:00+00:00', invoice_month: '2026-12', invoice_date: '2026-12-31', extern_factuurnummer: '2027-0017' })]
  const p = await laadPlanning(2027)
  assert.deepEqual([vanMaand(p, '2026-12').omzetGefactureerd, p.facturen[0].datum, p.facturen[0].nummer], [1000, '2026-12-21', '2027-0017'])
})

test('de btw hoort in de maand van de datum op de factuur, de omzet blijft in de geplande maand', async () => {
  const jan = (n: number, sent: string) => factuur(n, { status: 'verstuurd', invoice_month: '2026-12', invoice_date: '2026-12-31', sent_at: sent, extern_factuurnummer: `2027-00${n}` })
  db.tabellen.invoices = [jan(30, '2026-12-31T22:30:00+00:00'), jan(31, '2026-12-31T23:30:00+00:00')] // 23:30 in Londen = 0:30 bij ons, 1 januari
  const p = await laadPlanning(2027)
  assert.deepEqual([vanMaand(p, '2026-12').omzetGefactureerd, vanMaand(p, '2027-01').omzetGefactureerd], [2000, 0])
  assert.deepEqual([vanMaand(p, '2026-12').btwGefactureerd, vanMaand(p, '2027-01').btwGefactureerd], [210, 210])
  assert.deepEqual(p.facturen.map((f) => f.datum).sort(), ['2026-12-31', '2027-01-01'])
})

test('op de grens van het boekjaar: de btw hoort in het kwartaal waarin de factuur vertrok, de omzet in de geplande maand', async () => {
  // 30 september 2027, vertrokken op 1 oktober: omzet van boekjaar 2027, btw van het vierde kwartaal (boekjaar 2028).
  db.tabellen.invoices = [factuur(40, { status: 'verstuurd', invoice_month: '2027-09', invoice_date: '2027-09-30', sent_at: '2027-10-01T07:00:00+00:00', extern_factuurnummer: '2027-0400' })]
  db.tabellen.recurring_invoices = [{ id: 'r1', client_id: 'k1', contract_id: null, description: 'Hosting', amount_excl: 100, amount_incl: 121, vat_pct: 21, start_month: '2027-09', end_month: '2027-09', active: true, invoice_day: 'last' }]
  db.tabellen.recurring_invoice_months = [{ id: 'm1', recurring_id: 'r1', month: '2027-09', status: 'verstuurd', invoice_id: null, amount_excl: 100, amount_incl: 121, vat_pct: 21, billing_date: '2027-09-30', sent_at: '2027-10-02T07:00:00+00:00', extern_factuurnummer: '2027-0401', verwijderd_op: null }]
  const [eerst, dan] = [await laadPlanning(2027), await laadPlanning(2028)]
  const cijfers = (p: typeof eerst) => [p.basis.reduce((t, b) => t + b.omzetGefactureerd, 0), p.basis.reduce((t, b) => t + b.btwGefactureerd, 0)]
  assert.deepEqual([cijfers(eerst), cijfers(dan)], [[1100, 0], [0, 231]])
  assert.equal(vanMaand(dan, '2027-10').btwGefactureerd, 231)
  assert.deepEqual([eerst.btwVanVroeger, dan.facturen, dan.btwVanVroeger.map((f) => [f.nummer, f.maand, f.btwMaand])], [[], [], [['2027-0400', '2027-09', '2027-10'], ['2027-0401', '2027-09', '2027-10']]])
})

test('is er iets niet te lezen, dan een fout en geen verkeerd cijfer', async () => {
  db.tabellen.invoices = [factuur(1)]
  for (const tabel of ['contracts', 'recurring_invoices', 'factuur_peppol', 'recurring_invoice_months']) {
    db.leesfout = (t) => (t === tabel ? { code: '57014', message: 'canceling statement due to statement timeout', status: 500 } : null)
    await assert.rejects(laadPlanning(2027), tabel)
  }
  // Ook niet met het boekjaar van de beginwaarden, als enkel de fiscale instellingen niet te lezen zijn.
  db.leesfout = (t, vraag) => (t === 'app_settings' && vraag.includes('key=eq.fiscaal') ? { code: '57014', message: 'canceling statement due to statement timeout', status: 500 } : null)
  await assert.rejects(laadPlanning(2027), /timeout/)
})

test('een contract dat nog niet verstuurd is: wat er al klaarstaat, staat bij Potentiële opdrachten en nergens dubbel', async () => {
  db.tabellen.contracts.push(
    { id: 'c-klaar', title: 'Branding', status: 'draft', client_id: 'k1', contract_waarde_excl: 2000, created_at: '2026-12-24T10:00:00Z' },
    { id: 'c-klaar-leeg', title: 'Zonder facturen', status: 'klaar_voor_verzenden', client_id: 'k1', contract_waarde_excl: 5000, created_at: '2026-12-24T10:00:00Z' },
    { id: 'c-klaar-ons', title: 'Enkel wij', status: 'draft', enkel_ons: true, client_id: 'k1', created_at: '2026-12-24T10:00:00Z' },
  )
  db.tabellen.invoices = [factuur(1, { contract_id: 'c-klaar' }), factuur(2, { contract_id: 'c-klaar-ons' }), factuur(3, { contract_id: 'c-verstuurd' })]
  const p = await laadPlanning(2027)
  assert.deepEqual([p.facturen.length, vanMaand(p, '2027-01').omzetTeFactureren], [0, 0])
  assert.deepEqual(p.potentieel.map((x) => [x.titel, !!x.nietVerstuurd, x.verstuurd, x.facturen.map((f) => f.titel)]), [
    ['Social media 2027', false, '2026-12-20', ['Factuur 3']], ['Branding', true, null, ['Factuur 1']],
  ])
})

test('branding die op een goedkeuring wacht, telt ten vroegste deze maand: na de maand van het akkoord valt ze niet uit de raming', async (t) => {
  const maand = (n: number, extra: object) => factuur(n, { invoice_month: '2026-12', invoice_date: '2026-12-10', ...extra })
  db.tabellen.invoices = [maand(1, {}), maand(2, { wacht_op: 'concept' }), maand(3, { wacht_op: 'oplevering' }), factuur(4, { wacht_op: 'oplevering', invoice_month: '2027-06', invoice_date: '2027-06-30' })]
  const nog = (p: Awaited<ReturnType<typeof laadPlanning>>) => p.basis.filter((b) => b.omzetTeFactureren).map((b) => [b.maand, b.omzetTeFactureren, b.btwTeFactureren])
  const dec = await laadPlanning(2027)
  assert.deepEqual(nog(dec), [['2026-12', 3000, 630], ['2027-06', 1000, 210]])
  assert.deepEqual(dec.facturen.map((f) => [f.omschrijving, !!f.wacht]).sort(), [['Factuur 1', false], ['Factuur 2', true], ['Factuur 3', true], ['Factuur 4', true]])
  t.mock.timers.setTime(new Date('2027-03-02T10:00:00Z').getTime())
  // In maart: wat enkel vergeten is, blijft in december staan; wat op de klant wacht, verwachten we nu. Ook haar btw.
  assert.deepEqual(nog(await laadPlanning(2027)), [['2026-12', 1000, 210], ['2027-03', 2000, 420], ['2027-06', 1000, 210]])
  // En in het volgende boekjaar staat ze daar, niet meer in het vorige.
  t.mock.timers.setTime(new Date('2027-10-05T10:00:00Z').getTime())
  assert.deepEqual(nog(await laadPlanning(2027)), [['2026-12', 1000, 210]])
  assert.deepEqual(nog(await laadPlanning(2028)), [['2027-10', 3000, 630]])
})
