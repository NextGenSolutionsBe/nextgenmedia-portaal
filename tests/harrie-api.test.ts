// Harrie REST-API (staat uit): elke bron volledig over de bladen, geen vreemde filters via de
// cursor, en een onleesbaar tijdstip geeft geen eindeloze herhaling.
// Uitvoeren: npx tsx --test tests/harrie-api.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'

let tabellen: Record<string, any[]> = {}
let bewaarFout: any = null
const filters: string[] = []
const tijdlijn: string[] = []

const nepAdmin = () => ({
  from(naam: string) {
    let rijen = [...(tabellen[naam] ?? [])]
    let n = Infinity
    const q: any = {
      select: () => q, order: () => q, gte: () => q, is: () => q, update: () => q,
      limit: (x: number) => { n = x; return q },
      eq: (k: string, w: any) => { rijen = rijen.filter((r) => r[k] === w); return q },
      ilike: () => q, not: () => q,
      or: (f: string) => {
        filters.push(f)
        const m = f.match(/^(\w+)\.gt\.([^,()]+),and\(\1\.eq\.([^,()]+),id\.gt\.([^,()]+)\)$/)
        assert.ok(m, `onverwacht filter: ${f}`)
        rijen = rijen.filter((r) => r[m[1]] > m[2] || (r[m[1]] === m[3] && r.id > m[4]))
        return q
      },
      insert: async (r: any) => { if (!bewaarFout) (tabellen[naam] ??= []).push(r); return { error: bewaarFout } },
      maybeSingle: async () => ({ data: rijen[0] ?? null, error: null }),
      then: (ok: any) => Promise.resolve({ data: rijen.slice(0, n), error: null }).then(ok),
    }
    return q
  },
})
const M = Module as any
const origineel = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: nepAdmin }
  if (req === '@/lib/sales/service') return { createLead: async () => ({ ok: false, error: 'nee' }), getOrCreateSalesOrg: async () => ({ id: 'org' }), logLeadEvent: async (_id: string, e: any) => { tijdlijn.push(e.body) } }
  if (req === '@/lib/sales/pipelines') return { listPipelines: async () => [] }
  return origineel.call(this, req, parent, isMain)
}
const { haalContacten } = require('../lib/harrie/contacts') as typeof import('../lib/harrie/contacts')
const { verwerkGebeurtenis } = require('../lib/harrie/events') as typeof import('../lib/harrie/events')

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const TIJD = '2026-12-01T10:00:00.123456+00:00'
const reeks = (aantal: number, extra: Record<string, unknown>) => Array.from({ length: aantal }, (_, i) => ({ id: uuid(i + 1), updated_at: TIJD, created_at: TIJD, ...extra }))
const vul = (leads: number, klanten: number, kantoor: number) => {
  tabellen = { sales_leads: reeks(leads, { stage_key: 'outbound' }), clients: reeks(klanten, { company_name: 'K' }), kantoor_bedrijven: reeks(kantoor, { naam: 'P', is_eigen: false }) }
}

test('elke lead, klant en partner precies één keer, ook als een blad net vol is', async () => {
  for (const [l, k, p] of [[4, 3, 2], [4, 2, 2], [3, 3, 1], [1, 1, 1], [0, 2, 2], [2, 0, 1], [5, 0, 0]]) {
    vul(l, k, p)
    const ids: string[] = []
    let cursor: string | null = null
    let rondes = 0
    do {
      const blad: Awaited<ReturnType<typeof haalContacten>> = await haalContacten({ updatedSince: null, cursor, limit: 2 })
      ids.push(...blad.items.map((i) => i.id)); cursor = blad.nextCursor
      assert.ok(++rondes < 20, 'blijft bladeren')
    } while (cursor)
    assert.equal(ids.length, l + k + p, `${l}/${k}/${p}`)
    assert.equal(new Set(ids).size, ids.length)
  }
})

test('een cursor met een eigen filter erin telt niet', async () => {
  vul(1, 1, 1)
  const maak = (c: unknown) => Buffer.from(JSON.stringify(c)).toString('base64url')
  filters.length = 0
  for (const c of [
    { bron: 'client', op: '2000-01-01,and(id.eq.x,notities.like.a*)', id: uuid(1) },
    { bron: 'client', op: TIJD, id: 'x),archived_at.is.null' },
    { bron: 'client', op: { a: 1 }, id: uuid(1) },
  ]) await haalContacten({ updatedSince: null, cursor: maak(c), limit: 10 })
  assert.deepEqual(filters, [])
})

const gebeurtenis = { idempotencyKey: 'sleutel-1', type: 'sent', prospect: { company: 'Acme', email: ['jan', 'voorbeeld.test'].join('@') } }
const metLead = () => {
  tijdlijn.length = 0
  tabellen = {
    harrie_instellingen: [{ id: true, pipeline_id: 'p' }], harrie_events: [],
    sales_contacts: [{ id: 'c', company_id: 'b', email: gebeurtenis.prospect.email }],
    sales_leads: [{ id: 'l', company_id: 'b', pipeline_id: 'p', stage_key: 'outbound', labels: ['Harrie'] }],
  }
}

test('onleesbaar tijdstip: gewoon verwerkt, de herhaling is een dubbel', async () => {
  metLead()
  const uit = await verwerkGebeurtenis({ ...gebeurtenis, at: 'gisteren' })
  assert.equal(uit.status, 200)
  assert.ok(!Number.isNaN(new Date(tabellen.harrie_events[0].gebeurd_op).getTime()))
  assert.equal((await verwerkGebeurtenis({ ...gebeurtenis, at: 'gisteren' })).status, 409)
  assert.equal(tijdlijn.length, 1)
})

test('niet kunnen bewaren is geen succes', async () => {
  metLead(); bewaarFout = { code: '23505', message: 'dubbel' }
  assert.equal((await verwerkGebeurtenis({ ...gebeurtenis, at: '2026-12-01T10:00:00Z' })).status, 409)
  bewaarFout = { code: '57014', message: 'timeout' }
  assert.equal((await verwerkGebeurtenis(gebeurtenis)).status, 500)
  bewaarFout = null
})
