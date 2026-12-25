// Financiële planning op het scherm: wat er staat klopt met wat er in Facturen zit (25 dec 2026).
// Uitvoeren: npx tsx --test tests/financiele-planning-scherm.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nep, open } from './hulp-scherm'
import { db, leegDb } from './hulp-postgrest'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import * as React from 'react'

const M = Module as any, vorige = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (req === 'server-only') return {}
  if (req === 'next/cache') return { revalidatePath: () => undefined }
  const m = vorige.call(this, req, ...rest)
  return req === 'react' && !m.cache ? { ...m, cache: (f: unknown) => f } : m
}
Object.assign(nep, { '@/app/admin/revenue/cost-form': { CostForm: () => null }, '@/app/admin/revenue/cost-table': { CostTable: () => null } })
const luister = { addEventListener() {}, removeEventListener() {} }
Object.assign(globalThis, { window: { ...luister, scrollTo() {}, history: { replaceState() {} }, innerWidth: 1280 }, document: { ...luister, getElementById: () => null, body: {} } })
const { laadPlanning } = require('../lib/financieel/planning/server') as typeof import('../lib/financieel/planning/server')
const { PlanningClient } = require('../app/admin/financiele-planning/planning-client') as typeof import('../app/admin/financiele-planning/planning-client')

const id = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`
const factuur = (n: number, datum: string, extra: object = {}) => ({
  id: id(n), kind: 'client', client_id: 'k1', description: `Factuur ${n}`, invoice_month: datum.slice(0, 7), invoice_date: datum, amount_excl: 1000, amount_incl: 1210, vat_pct: 21,
  status: 'te_versturen', sent_at: null, extern_factuurnummer: null, contract_id: null, voorstel_sleutel: null, ...extra,
})
const weg = (n: number, datum: string, sent_at: string) => factuur(n, datum, { status: 'verstuurd', sent_at, extern_factuurnummer: `2027-0${n}` })

beforeEach((t) => {
  ;(t as any).mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-28T10:00:00Z').getTime() })
  leegDb(); console.warn = () => {}
  db.tabellen = {
    app_settings: [
      { key: 'fiscaal', value: { bv: { eerste_boekjaar_start: '2026-10-01', eerste_boekjaar_einde: '2027-09-30', boekjaar_einde: '09-30' } } },
      { key: 'financiele_planning', value: { doel_winst_jaar: { 2027: 12000 }, lonen: {} } },
    ],
    clients: [{ id: 'k1', company_name: 'Bakkerij Voorbeeld' }],
    factuur_peppol: [{ id: 'p1', invoice_id: id(90), status: 'verstuurd', verstuurd_op: '2026-12-21T14:56:00+00:00' }],
  }
})
const scherm = async (jaar: number, maand: string | null = null, tab: any = 'overzicht') => open(React.createElement(PlanningClient, { data: await laadPlanning(jaar), beginTab: tab, beginMaand: maand }))

test('een voorbije maand met een open factuur zegt niet dat alles gefactureerd is', async () => {
  db.tabellen.invoices = [factuur(1, '2026-10-31'), factuur(2, '2026-12-31')]
  assert.match((await scherm(2027, '2026-10')).tekst(), /1 nog open, telt niet mee/)
  db.tabellen.invoices = [weg(200, '2026-12-31', '2026-12-22T10:00:00+00:00')]
  assert.match((await scherm(2027, '2026-12')).tekst(), /alles gefactureerd/)
})

test('een boekjaar dat nog moet beginnen toont meteen heel het boekjaar', async () => {
  db.tabellen.invoices = [factuur(3, '2027-11-30', { amount_excl: 5000, amount_incl: 6050 })]
  const s = await scherm(2028)
  assert.match(s.tekst(), /Heel het boekjaar/); assert.doesNotMatch(s.tekst(), /Als het boekjaar vandaag sluit/)
  assert.ok(!s.knoppen().some((k) => /^Tot /.test(String(k))))
  assert.match(s.tekst(), /Nog te factureren[^€]*€\s?5\.000/)
  assert.match((await scherm(2027)).tekst(), /Als het boekjaar vandaag sluit/)
})

test('de btw noemt een factuur die in een andere maand vertrok', async () => {
  db.tabellen.invoices = [weg(300, '2026-12-31', '2027-01-04T09:00:00+00:00'), weg(301, '2026-12-31', '2026-12-28T09:00:00+00:00')]
  const [dec, jan] = [(await scherm(2027, '2026-12')).tekst(), (await scherm(2027, '2027-01')).tekst()]
  assert.match(dec, /2027-0300 · Bakkerij Voorbeeldbtw telt in januari 2027/); assert.match(jan, /2027-0300 · Bakkerij Voorbeeldomzet van december 2026€\s?210/)
  for (const t of [dec, jan]) assert.doesNotMatch(t, /2027-0301 · Bakkerij Voorbeeld(btw telt|omzet van)/)
})

test('potentiële opdrachten: enkel wat in het gekozen boekjaar valt', async () => {
  db.tabellen.contracts = [{ id: 'c1', title: 'Social media 2027', status: 'sent', client_id: 'k1', contract_waarde_excl: 4000, sent_at: '2026-12-20T10:00:00Z' }]
  db.tabellen.invoices = ['2026-12-31', '2027-01-31', '2027-02-28', '2027-10-31'].map((d, i) => factuur(10 + i, d, { contract_id: 'c1' }))
  const bedrag = async (jaar: number, maand: string | null = null) => /Potentiële opdrachten\s?€\s?([\d.]+)/.exec((await scherm(jaar, maand, 'facturen')).tekst())?.[1]
  assert.deepEqual([await bedrag(2027), await bedrag(2028), await bedrag(2027, '2027-01'), await bedrag(2027, '2027-05')], ['3.000', '1.000', '1.000', '0'])
})

test('meer dan het doel: de raming zegt hoeveel, en het aantal maanden klopt met de periode', async () => {
  db.tabellen.invoices = ['2026-12-31', '2027-01-31', '2027-02-28', '2027-03-31'].map((d, i) => factuur(20 + i, d, { amount_excl: 6000, amount_incl: 7260 }))
  const s = await scherm(2027)
  const pct = Number(/(\d+)\s?% van het doel/.exec(s.tekst())?.[1])
  assert.ok(pct > 100, `${pct}%`)
  const winst = s.velden().find((v) => v.props.role === 'button' && /^Winsti?=/.test(v.tekst))
  assert.ok(winst, s.velden().filter((v) => v.props.role === 'button').map((v) => v.tekst).join(' | '))
  await winst.props.onClick({}); await s.rust()
  assert.match(s.tekst(), /1 van 3 maanden gehaald/)
})
