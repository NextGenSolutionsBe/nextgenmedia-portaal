// Kosten van de setters (Financiën) en de verkoopcijfers rekenen in Belgische maanden, zoals Resultaten en de uitbetaling.
// De server zelf staat in UTC: middernacht in België is daar 23:00 (winter) of 22:00 (zomer) van de dag ervoor.
// Uitvoeren: npx tsx --test tests/verkoop-belgische-maanden.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { db, leegDb } from './hulp-postgrest'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'

process.env.TZ = 'UTC'
const M = Module as any, vorige = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === 'react') return { ...vorige.call(this, req, parent, isMain), cache: (f: unknown) => f }
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: () => bank }
  if (req === '@/lib/sales/service') return { getOrCreateSalesOrg: async () => ({ id: 'org' }) }
  return vorige.call(this, req, parent, isMain)
}
const { createAdminSupabaseClient } = require('../lib/supabase/admin-client') as typeof import('../lib/supabase/admin-client')
const bank = createAdminSupabaseClient()
const { setterCostByMonth, statsFor, monthPeriod } = require('../lib/sales/setters') as typeof import('../lib/sales/setters')
const { laadVerkoopcijfers } = require('../lib/sales/verkoopcijfers-server') as typeof import('../lib/sales/verkoopcijfers-server')
const { brusselNaarIso } = require('../lib/personeel/tijd') as typeof import('../lib/personeel/tijd')

const be = (dag: string, uur: string) => brusselNaarIso(dag, uur)
beforeEach(leegDb)

test('setters: uren en commissie rond middernacht vallen in dezelfde maand als bij Resultaten', async () => {
  Object.assign(db.tabellen, {
    sales_setters: [{ id: 's1', sales_client_id: 'org', auth_user_id: null, name: 'An', hourly_rate_cents: 2000, commission_pct: 10, active: true, onbezoldigd: false }],
    sales_time_entries: [
      // Nieuwjaarsnacht, 00:00 tot 01:00 in België: januari van het nieuwe jaar.
      { id: 't1', setter_id: 's1', started_at: be('2027-01-01', '00:00'), ended_at: be('2027-01-01', '01:00') },
      // Van 23:00 tot 02:00 over de maandgrens in de zomer: één uur juni, twee uur juli.
      { id: 't2', setter_id: 's1', started_at: be('2027-06-30', '23:00'), ended_at: be('2027-07-01', '02:00') },
      // De laatste avond van het jaar, tot middernacht: december.
      { id: 't3', setter_id: 's1', started_at: be('2027-12-31', '22:00'), ended_at: be('2028-01-01', '00:00') },
    ],
    sales_appointments: [
      { id: 'a1', setter_profile_id: 's1', setter_id: null, status: 'scheduled', outcome: 'won', commission_cents: 5000, deal_value_cents: 50000, outcome_at: be('2027-03-01', '00:30'), starts_at: be('2027-02-10', '10:00') },
      { id: 'a2', setter_profile_id: 's1', setter_id: null, status: 'scheduled', outcome: 'won', commission_cents: 7000, deal_value_cents: 70000, outcome_at: be('2028-01-01', '00:30'), starts_at: be('2027-12-10', '10:00') },
    ],
  })
  const kost = await setterCostByMonth(2027)
  assert.deepEqual(kost, [20, 0, 50, 0, 0, 20, 40, 0, 0, 0, 0, 40])
  assert.deepEqual((await setterCostByMonth(2026)).reduce((a, b) => a + b, 0), 0)
  assert.equal((await setterCostByMonth(2028))[0], 70)
  // Zelfde bedragen als in Resultaten, maand per maand.
  for (const m of [0, 2, 5, 6, 11]) {
    const [s] = await statsFor(monthPeriod(new Date(be(`2027-${String(m + 1).padStart(2, '0')}-15`, '12:00'))))
    assert.equal((s.earnedCents + s.commissionCents) / 100, kost[m], `maand ${m + 1}`)
  }
})

test('verkoopcijfers: een jaar loopt van middernacht tot middernacht in België', async () => {
  const kaart = (id: string, op: string) => ({ id, status: 'open', bron: 'outbound', stop_reden: null, offerte_op: null, offerte_via: null, contract_id: null, created_at: op, bedrijf: 'nextgenmedia', merk: 'nextgenmedia' })
  Object.assign(db.tabellen, {
    opdrachten: [kaart('oud', be('2026-12-31', '23:30')), kaart('eerste', be('2027-01-01', '00:30')), kaart('tweede', be('2027-01-01', '00:45')), kaart('laatste', be('2027-12-31', '23:30')), kaart('volgend', be('2028-01-01', '00:10'))],
    ngs_deals: [{ id: 'd1', fase: 'afspraak', bron: null, verloren_reden: null, created_at: be('2027-01-01', '00:15') }, { id: 'd2', fase: 'afspraak', bron: null, verloren_reden: null, created_at: be('2028-01-01', '00:15') }, { id: 'd3', fase: 'afspraak', bron: null, verloren_reden: null, created_at: be('2028-01-01', '00:20') }],
  })
  const j = await laadVerkoopcijfers(bank as any, '2027-01-01', '2027-12-31') as any
  const eersteStap = (t: any) => (t.stappen ?? t)[0].aantal
  assert.equal(eersteStap(j.media), 3)
  assert.equal(eersteStap(j.solutions), 1)
})
