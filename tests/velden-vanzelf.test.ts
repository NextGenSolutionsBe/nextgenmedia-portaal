// Velden zoeken na het opladen gaat vanzelf en duurt tot een minuut: wat iemand intussen zelf bewaarde, blijft staan.
// Uitvoeren: npx tsx --test tests/velden-vanzelf.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { NextRequest } from 'next/server'
import { nepDatabank } from './hulp-databank'

const ID = '33333333-3333-4333-8333-333333333333'
const veld = (label: string) => ({ label, type: 'text', page_number: 1, x: 10, y: 20, width: 180, height: 22, required: false })
const AI = {
  fields: [veld('Naam')], signature: { page: 2, x: 8, y: 70, width: 210, height: 64 }, ons: { page: 2, x: 55, y: 70, width: 210, height: 64 }, uitgelijnd: true,
}
const VAN_DE_AI = { sig_page: 2, sig_x_pct: 8, sig_y_pct: 70, sig_width: 210, sig_height: 64 }
const ONS_VAN_DE_AI = { ons_sig_page: 2, ons_sig_x_pct: 55, ons_sig_y_pct: 70, ons_sig_width: 210, ons_sig_height: 64 }
const ZELF = { sig_page: 4, sig_x_pct: 60, sig_y_pct: 80, sig_width: 180, sig_height: 50 }
const ONS_ZELF = { ons_sig_page: 4, ons_sig_x_pct: 12, ons_sig_y_pct: 80, ons_sig_width: 180, ons_sig_height: 50 }

let t: Record<string, any[]> = {}
let admin: any = null
/** Wat er gebeurt terwijl de AI leest. */
let intussen: () => void = () => undefined
let storing = false

const WIE = { id: 'u1', email: null }
const nep: Record<string, unknown> = {
  'server-only': {},
  '@/lib/supabase/server': {
    createAdminSupabaseClient: () => admin, isActiveStaff: async () => true,
    createClient: async () => ({ auth: { getUser: async () => ({ data: { user: WIE } }) }, from: (x: string) => admin.from(x) }),
  },
  '@/lib/bedrijven/afscherming-server': { magRijZien: async () => true },
  '@/lib/contract-audit': { logContractEvent: async () => undefined },
  '@/lib/contract-ai': { analyzeContractPdf: async () => { intussen(); return AI } },
  './velden-uitlijnen-server': { lijnAnalyseUit: async (_b: Uint8Array, ai: unknown) => ai },
}
const M = Module as unknown as { _load: (req: string, ouder: unknown, main: boolean) => unknown }
const laad = M._load
M._load = function (req, ouder, main) { return req in nep ? nep[req] : laad.call(this, req, ouder, main) }

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { POST } = require('../app/api/admin/contracts/[id]/analyze/route') as typeof import('../app/api/admin/contracts/[id]/analyze/route')
const zoek = async (vanzelf = true) => {
  const r = await POST(new NextRequest(`https://app.test/api${vanzelf ? '?vanzelf=1' : ''}`, { method: 'POST' }), { params: Promise.resolve({ id: ID }) })
  return { status: r.status, j: await r.json() as { fields?: { label: string }[]; error?: string } }
}
const contract = () => t.contracts[0]
const deel = (kolommen: object) => Object.fromEntries(Object.keys(kolommen).map((k) => [k, contract()[k]]))
const labels = () => contract().detected_fields.map((f: { label: string }) => f.label)

beforeEach(() => {
  t = { contracts: [{ id: ID, status: 'draft', pdf_path: 'a.pdf', detected_fields: [], sig_page: 1, sig_x_pct: 5, sig_y_pct: 25, sig_width: 200, sig_height: 60, ons_sig_page: null, ons_sig_x_pct: null, ons_sig_y_pct: null, ons_sig_width: null, ons_sig_height: null }] }
  intussen = () => undefined; storing = false
  admin = Object.assign(nepDatabank(t, { fout: (tabel, soort) => (storing && tabel === 'contracts' && soort === 'select' ? 'databank bezet' : null) }), {
    storage: { from: () => ({ download: async () => ({ data: new Blob(['pdf']), error: null }) }) },
  })
})

test('niemand deed iets: de velden en de twee zones komen er vanzelf', async () => {
  const uit = await zoek()
  assert.equal(uit.status, 200)
  assert.deepEqual(labels(), ['Naam'])
  assert.deepEqual([deel(VAN_DE_AI), deel(ONS_VAN_DE_AI)], [VAN_DE_AI, ONS_VAN_DE_AI])
})

test('velden en zones die iemand intussen bewaarde, blijven staan en het scherm telt die van hem', async () => {
  intussen = () => Object.assign(contract(), { detected_fields: [veld('Bestelnummer'), veld('Startdatum')], ...ZELF, ...ONS_ZELF })
  const uit = await zoek()
  assert.equal(uit.status, 200)
  assert.deepEqual(labels(), ['Bestelnummer', 'Startdatum'])
  assert.deepEqual([deel(ZELF), deel(ONS_ZELF)], [ZELF, ONS_ZELF])
  assert.deepEqual(uit.j.fields?.map((f) => f.label), ['Bestelnummer', 'Startdatum'])
})

test('enkel wat iemand zelf deed blijft staan, de rest wordt aangevuld', async () => {
  intussen = () => Object.assign(contract(), ZELF)
  await zoek()
  assert.deepEqual(labels(), ['Naam'])
  assert.deepEqual([deel(ZELF), deel(ONS_VAN_DE_AI)], [ZELF, ONS_VAN_DE_AI])

  Object.assign(contract(), { detected_fields: [], ...Object.fromEntries(Object.keys(ONS_ZELF).map((k) => [k, null])) })
  intussen = () => Object.assign(contract(), { detected_fields: [veld('Bestelnummer')], ...ONS_ZELF })
  await zoek()
  assert.deepEqual(labels(), ['Bestelnummer'])
  assert.deepEqual([deel(ZELF), deel(ONS_ZELF)], [ZELF, ONS_ZELF])
})

test('is het contract daarna niet opnieuw te lezen, dan wordt er niets bewaard', async () => {
  intussen = () => { storing = true }
  const uit = await zoek()
  assert.equal(uit.status, 400)
  assert.deepEqual([contract().detected_fields, contract().sig_page, contract().ons_sig_page], [[], 1, null])
})

test('wie zelf op Analyseer met AI klikt, krijgt zoals vroeger de velden en de zone van de AI', async () => {
  Object.assign(contract(), { detected_fields: [veld('Oud')], ...ZELF, ...ONS_ZELF })
  await zoek(false)
  assert.deepEqual(labels(), ['Naam'])
  assert.deepEqual([deel(VAN_DE_AI), deel(ONS_ZELF)], [VAN_DE_AI, ONS_ZELF])
})
