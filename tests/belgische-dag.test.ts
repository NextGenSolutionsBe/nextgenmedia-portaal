// "Vandaag" is overal de Belgische dag. De server rekent in UTC: het eerste uur na middernacht (in de zomer twee uur) is het
// daar nog gisteren, en soms nog vorige maand of vorig jaar.
// Uitvoeren: npx tsx --test tests/belgische-dag.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nep, open } from './hulp-scherm'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement as h } from 'react'

Object.assign(nep, { 'server-only': {}, '@/lib/supabase/server': {}, '@/lib/sales/setters': {}, '@/lib/kantoor/finance': {}, '@/lib/facturen/kosten-data': {} })
const { BlogCalendar } = require('../app/admin/blog-calendar/blog-calendar') as typeof import('../app/admin/blog-calendar/blog-calendar')
const { dagBrussel } = require('../lib/personeel/tijd') as typeof import('../lib/personeel/tijd')
const { opvolgRedenen } = require('../lib/contracten/looptijd') as typeof import('../lib/contracten/looptijd')
const { maintenanceStatus } = require('../lib/maintenance') as typeof import('../lib/maintenance')
const { readPeriodParams } = require('../lib/finance-data') as typeof import('../lib/finance-data')
const { thisMonthYM } = require('../lib/invoices') as typeof import('../lib/invoices')
const { monthPeriod } = require('../lib/sales/setters') as typeof import('../lib/sales/setters')
const { monthKey } = require('../lib/sales/earnings') as typeof import('../lib/sales/earnings')
const { leesPeriode } = require('../lib/sales/statistieken-data') as typeof import('../lib/sales/statistieken-data')
const { nextReportingDate } = require('../lib/lifecycle-data') as typeof import('../lib/lifecycle-data')
const { buildLifecycle, daysUntil } = require('../lib/lifecycle') as typeof import('../lib/lifecycle')
const { daysUntil: dagenOpDeFiche } = require('../lib/utils') as typeof import('../lib/utils')

/** De klok op één moment, zoals de server hem ziet. */
const op = <T,>(moment: string, doe: () => T): T => {
  const Echt = Date, nu = Echt.parse(moment)
  globalThis.Date = class extends Echt { constructor(...a: any[]) { if (a.length) super(...(a as [any])); else super(nu) } static now() { return nu } } as any
  try { return doe() } finally { globalThis.Date = Echt }
}

/** Elk bestand van de app, als regels. */
const bestanden = (map = join(__dirname, '..'), diep = false): [string, string[]][] => readdirSync(map, { withFileTypes: true }).flatMap((e): [string, string[]][] => {
  if (e.isDirectory()) return diep || ['app', 'components', 'lib'].includes(e.name) ? bestanden(join(map, e.name), true) : []
  return diep && /\.tsx?$/.test(e.name) ? [[join(map, e.name), readFileSync(join(map, e.name), 'utf8').split('\n')]] : []
})

test('nergens nog "vandaag" in UTC', () => {
  const fout = bestanden().flatMap(([pad, regels]) => regels.flatMap((r, i) => (/new Date\(\)\.toISOString\(\)\.(slice\(0, ?(7|10)\)|split)/.test(r) ? [`${pad}:${i + 1}`] : [])))
  assert.deepEqual(fout, [], 'gebruik dagBrussel(new Date()) uit lib/personeel/tijd')
})

test('nergens "deze maand" of "dit jaar" uit de klok van de server', () => {
  const LEES = 'get(?:FullYear|Month|Date|Day|Hours|Minutes)\\(\\)'
  const fout: string[] = []
  for (const [pad, regels] of bestanden()) regels.forEach((r, i) => {
    if (new RegExp(`new Date\\(\\)\\.${LEES}`).test(r)) fout.push(`${pad}:${i + 1}`)
    // Ook via een naam: const nu = new Date(), en een paar regels verder nu.getMonth().
    const naam = /(?:const|let) (\w+)(?:: Date)? = new Date\(\)/.exec(r)?.[1]
    if (naam && regels.slice(i, i + 20).some((x) => new RegExp(`\\b${naam}\\.${LEES}`).test(x))) fout.push(`${pad}:${i + 1}`)
  })
  assert.deepEqual(fout, [], 'gebruik vandaagAlsDatum() of dagBrussel(new Date()) uit lib/personeel/tijd')
})

test('een halfuur na middernacht op 1 januari is het 2027, ook op de server', () => {
  const NACHT = '2026-12-31T23:30:00Z'
  op(NACHT, () => {
    assert.equal(dagBrussel(new Date()), '2027-01-01')
    assert.deepEqual(readPeriodParams({}), { year: 2027, period: 'fy', quarter: 1, month: 1 })
    // Een tekenlink tot en met 31 december is verlopen.
    assert.ok(opvolgRedenen({ status: 'verstuurd', expires_at: '2026-12-31', client_id: 'k', created_at: '2026-12-30T10:00:00Z' } as any).includes('Tekenlink verlopen'))
    // Onderhoud dat op 31 december afliep, loopt niet "vandaag af".
    assert.equal(maintenanceStatus({ id: 'k', company_name: 'K', maintenance_included: true, maintenance_start_date: '2025-12-31', maintenance_months: 12 }).daysLeft, -1)
    // De cijfers van de setters: januari, van middernacht tot middernacht in België.
    const { from, to } = monthPeriod()
    assert.deepEqual([from.toISOString(), to.toISOString()], ['2026-12-31T23:00:00.000Z', '2027-01-31T23:00:00.000Z'])
    // Hun afrekening hoort bij diezelfde maand.
    assert.equal(monthKey(from), '2027-01-01')
    const { van, tot } = leesPeriode('2027-07-01', '2027-07-31')
    assert.deepEqual([van.toISOString(), tot.toISOString()], ['2027-06-30T22:00:00.000Z', '2027-07-31T22:00:00.000Z'])
    // De omzet van deze maand en de volgende rapportering op de klantfiche.
    assert.equal(thisMonthYM(), '2027-01')
    assert.equal(nextReportingDate(), '2027-01-29')
    const lc = buildLifecycle({ clientId: 'k', companyName: 'K', startDate: '2026-10-01', contractMonths: 3, endDate: null, hasPlanning: true })
    assert.deepEqual([lc.reviewThisMonth, lc.nextReview, lc.endDate, lc.daysUntilEnd], [true, '2027-01-01', '2027-01-01', 0])
  })
})

test('dagen tot een einddatum: hele dagen, ook in de namiddag', () => {
  for (const tel of [daysUntil, dagenOpDeFiche]) {
    for (const uur of ['08:00', '14:30', '22:30']) op(`2026-12-14T${uur}:00Z`, () => assert.deepEqual(['2026-12-13', '2026-12-14', '2026-12-15', '2027-01-14'].map(tel), [-1, 0, 1, 31], uur))
    // Een halfuur na middernacht in België is het al de volgende dag.
    op('2026-12-14T23:30:00Z', () => assert.deepEqual(['2026-12-15', '2026-12-31'].map(tel), [0, 16]))
  }
})

test('blogkalender in een Belgische browser: een blog staat op zijn eigen dag', async () => {
  const eerder = process.env.TZ
  process.env.TZ = 'Europe/Brussels'
  try {
    const maand = dagBrussel(new Date()).slice(0, 7)
    const s = await open(h(BlogCalendar, { events: [{ date: `${maand}-15`, kind: 'review', blogId: 'b1', titel: 'Proefblog' }], blogs: [], accounts: [], initialAccount: '' } as any))
    assert.match(s.tekst(), /15\s*Proefblog/)
  } finally { if (eerder === undefined) delete process.env.TZ; else process.env.TZ = eerder }
})
