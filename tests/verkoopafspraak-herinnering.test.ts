// Verkoopafspraak boeken of bewerken: raakt de herinneringsmail niet gepland of bijgewerkt, dan staat de afspraak er
// gewoon, maar wie boekt hoort het. Alles rond de route (agenda's, Google, meldingen) is nagebootst.
// Uitvoeren: npx tsx --test tests/verkoopafspraak-herinnering.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank } from './hulp-nepdatabank'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'

const START = Date.now() + 72 * 3600e3, EIND = START + 1800e3, AGENDA = 'agenda-1'
const db = nepDatabank({ sales_appointments: [], sales_setters: [] }) as any
const niets = async () => null
const owners = [{ id: AGENDA, name: 'Test', status: 'connected', pipeline_id: null, account_email: null }]
/** Wat afspraakHerinneringBijwerken antwoordt (false = het lukte niet). */
let gelukt = true
const nep: Record<string, object> = {
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db, requireAdmin: async () => true, requireStaff: async () => ({ id: 'u-1', email: null }) },
  '@/lib/sales/service': {
    getOrCreateSalesOrg: async () => ({ id: 'org', name: 'Verkoop', timezone: 'Europe/Brussels', max_per_day: 0 }), listOwners: async () => owners, logLeadEvent: niets, moveLeadToPipeline: niets,
    loadCalendar: async () => ({ ownerId: AGENDA, owners, client: { max_per_day: 0 }, appointments: [], segments: [{ start: START - 3600e3, end: EIND + 3600e3 }] }),
  },
  '@/lib/sales/google-calendar': { createEvent: async () => ({ eventId: 'g-1', meetUrl: 'https://meet.google.com/a-b-c' }), moveEvent: niets, werkEventBij: niets, deleteEvent: niets },
  '@/lib/sales/afspraak-sync': { maakClickupTaak: niets, werkClickupTaakBij: niets, sluitClickupTaak: niets, stuurInterneMelding: niets },
  '@/lib/sales/afscherming-server': { vasteVerkoop: async () => ({ vast: false, pipelineId: null }), magAfspraak: () => true, magLeadRij: async () => true },
  '@/lib/sales/pipelines': { listPipelines: async () => [], defaultPipelineId: niets },
  '@/lib/sales/verantwoordelijke': { gebruikerVoorAgenda: niets }, '@/lib/sales/setters': {}, '@/lib/sales/activiteiten': {},
  '@/lib/audit': { logAudit: niets, requestMeta: () => ({ ip: null, userAgent: null }) }, '@/lib/admin-identiteit': { leesAdminIdentiteit: niets },
  '@/lib/meetings/kalender-server': { controleerVrij: async () => ({ vrij: true }) },
  '@/lib/meetings/server': { afspraakHerinneringBijwerken: async () => gelukt },
}
const M = Module as any, vorige = M._load
M._load = function (req: string, ...rest: unknown[]) { return nep[req] ?? vorige.call(this, req, ...rest) }
const { NextRequest } = require('next/server') as typeof import('next/server')
const route = require('../app/api/admin/sales/appointments/route') as typeof import('../app/api/admin/sales/appointments/route')
const doe = async (method: 'POST' | 'PATCH', body: object) => { const r = await route[method](new NextRequest('http://x/api', { method, body: JSON.stringify(body) })); return [r.status, await r.json()] as const }

test('boeken en bewerken: de afspraak is bewaard, en lukte de herinnering niet, dan staat dat erbij', async () => {
  const naar = (n: string) => [n, 'voorbeeld.test'].join('@')
  for (const ok of [true, false]) {
    gelukt = ok
    db.tabellen.sales_appointments = []
    const [st, j] = await doe('POST', { startsAt: START, endsAt: EIND, attendeeEmail: naar('jan') })
    assert.deepEqual([st, j.ok, j.meetUrl], [200, true, 'https://meet.google.com/a-b-c'])
    const [st2, j2] = await doe('PATCH', { id: j.id, startsAt: START, endsAt: EIND, attendeeEmail: naar('ann') })
    assert.deepEqual([st2, j2.ok, db.tabellen.sales_appointments[0].attendee_email], [200, true, naar('ann')])
    if (ok) assert.deepEqual([j.waarschuwing, j2.waarschuwing], [null, null])
    else assert.match(`${j.waarschuwing} ${j2.waarschuwing}`, /kon niet gepland worden.* kon niet bijgewerkt worden/)
  }
})
