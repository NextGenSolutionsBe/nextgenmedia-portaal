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
  assert.deepEqual(p.potentieel.map((x) => [x.titel, x.waarde]), [['Social media 2027', 1000]])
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

test('is er iets niet te lezen, dan een fout en geen verkeerd cijfer', async () => {
  db.tabellen.invoices = [factuur(1)]
  for (const tabel of ['contracts', 'recurring_invoices', 'factuur_peppol', 'recurring_invoice_months']) {
    db.leesfout = (t) => (t === tabel ? { code: '57014', message: 'canceling statement due to statement timeout', status: 500 } : null)
    await assert.rejects(laadPlanning(2027), tabel)
  }
})
