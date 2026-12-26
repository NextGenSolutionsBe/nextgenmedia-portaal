// De archiefmail per contract naar Legal: weten we niet zeker of ze vertrok, dan stuurt nog eens proberen geen tweede.
// De echte route en de echte mailfunctie, met een nagebootste databank en mailprovider.
// Uitvoeren: npx tsx --test tests/archiefmail.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank } from './hulp-nepdatabank'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { NextRequest } from 'next/server'

console.error = () => {}
process.env.RESEND_API_KEY = 'x'
const CID = '00000000-0000-4000-8000-000000000001', email = ['jan', 'voorbeeld.test'].join('@')
let db: any = null, opslagHapert = false
const NEP: Record<string, unknown> = {
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db }, '@/lib/instellingen/laden': { magIk: async () => ({ userId: 'u', email, isAdmin: true }) },
  '@/lib/contracten/zicht-server': { mijnContractIds: async () => null }, '@/lib/contract-archief': { ARCHIEF_BUCKET: 'archief', laatsteArchief: async () => null },
  '@/lib/audit': { logAudit: async () => null, requestMeta: () => ({ ip: null, userAgent: null }) },
}
const M = Module as any, vorige = M._load
M._load = function (naam: string, ...rest: unknown[]) { return naam in NEP ? NEP[naam] : vorige.call(this, naam, ...rest) }
const { POST } = require('../app/api/admin/contracts/legal-verzending/route') as { POST: (r: NextRequest) => Promise<Response> }

/** Wat de provider met de volgende mail doet. Elke sleutel die hij kent, weigert hij daarna: de links naar de pdf's zijn elke keer anders. */
let provider: 'stuurt' | 'stuurt maar antwoordt niet' | 'kreeg ze niet' | 'weigert' = 'stuurt'
let gekend = new Set<string>(), vertrokken: string[] = []
globalThis.fetch = (async (_url: string, init: { headers: Record<string, string> }) => {
  const sleutel = init.headers['Idempotency-Key'], doe = provider
  provider = 'stuurt'
  if (doe === 'kreeg ze niet') throw new TypeError('fetch failed')
  if (gekend.has(sleutel)) return Response.json({ message: 'Same idempotency key used with a different request payload.' }, { status: 409 })
  gekend.add(sleutel)
  if (doe === 'weigert') return Response.json({ message: 'The attachment could not be read.' }, { status: 422 })
  vertrokken.push(sleutel)
  if (doe === 'stuurt maar antwoordt niet') throw new TypeError('fetch failed')
  return Response.json({ id: 'm' })
}) as unknown as typeof fetch

beforeEach(() => {
  provider = 'stuurt'; gekend = new Set(); vertrokken = []; opslagHapert = false
  db = Object.assign(nepDatabank({
    contracts: [{ id: CID, title: 'Contract', status: 'signed', signed_at: '2026-01-02', pdf_path: 'k/a.pdf', signed_pdf_path: 'signed/a.pdf', client_id: null, created_at: '2026-01-01' }],
    contract_legal_verzending: [],
  }), { storage: { from: () => ({ createSignedUrl: async (p: string) => (opslagHapert ? { data: null, error: { message: 'fetch failed' } } : { data: { signedUrl: `https://opslag.test/${p}` }, error: null }) }) } })
})
/** Op Opnieuw klikken (of de eerste keer versturen): lukte het, en wat staat er op de lijst? */
const probeer = async (doe: typeof provider = 'stuurt') => {
  provider = doe
  const r = await POST(new NextRequest('http://app.test/x', { method: 'POST', body: JSON.stringify({ action: 'opnieuw', id: CID, ontvanger: email }) }))
  assert.equal(r.status, 200)
  return [(await r.json()).resultaten[0].ok, db.tabellen.contract_legal_verzending.map((v: any) => v.status).join()]
}

test('de provider antwoordde niet: nog eens proberen stuurt geen tweede mail, ook niet als er daarna nog iets hapert', async () => {
  assert.deepEqual(await probeer('stuurt maar antwoordt niet'), [false, 'mislukt'])
  assert.match(db.tabellen.contract_legal_verzending[0].fout, /er vertrekt geen tweede/)
  opslagHapert = true
  assert.deepEqual(await probeer(), [false, 'mislukt'])
  opslagHapert = false
  assert.deepEqual(await probeer('kreeg ze niet'), [false, 'mislukt'])
  assert.deepEqual(await probeer(), [true, 'verstuurd'])
  assert.equal(vertrokken.length, 1)
})

test('kwam ze de eerste keer niet eens aan, dan vertrekt ze bij de volgende poging', async () => {
  assert.deepEqual(await probeer('kreeg ze niet'), [false, 'mislukt'])
  assert.deepEqual(await probeer(), [true, 'verstuurd'])
  assert.equal(vertrokken.length, 1)
})

test('weigerde de provider ze duidelijk, dan is de volgende een nieuwe poging, en ook die vertrekt maar één keer', async () => {
  assert.deepEqual(await probeer('weigert'), [false, 'mislukt'])
  opslagHapert = true
  assert.deepEqual(await probeer(), [false, 'mislukt'])
  opslagHapert = false
  assert.deepEqual(await probeer('stuurt maar antwoordt niet'), [false, 'mislukt'])
  assert.deepEqual(await probeer(), [true, 'verstuurd'])
  assert.deepEqual([gekend.size, vertrokken.length], [2, 1])
})
