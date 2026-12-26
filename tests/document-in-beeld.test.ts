/**
 * Een document dat niet laadt: in het voorbeeld (iframe) staat dan een leesbare zin, geen code of "Fout".
 * Draaien: npx tsx --test tests/document-in-beeld.test.ts
 */
import { nepDatabank } from './hulp-nepdatabank'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
const C = '11111111-1111-4111-8111-111111111111'
const db = nepDatabank({ contracts: [{ id: C, title: 'Beheer', pdf_path: null, signed_pdf_path: null, client_id: null }] })
const NEP: Record<string, unknown> = {
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db, requireStaff: async () => ({ id: 'u', email: null }) },
  '@/lib/bedrijven/afscherming-server': { magRijZien: async () => true },
  '@/lib/contract-audit': { logContractEvent: async () => {} }, '@/lib/contracten/pdf-herstel': { contractPdf: async () => null },
}
const M = Module as any, vorige = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) { return req in NEP ? NEP[req] : vorige.call(this, req, parent, isMain) }
const { NextRequest } = require('next/server') as typeof import('next/server')
const { GET } = require('../app/api/admin/contracts/[id]/download/route') as typeof import('../app/api/admin/contracts/[id]/download/route')
const vraag = async (qs: string) => { const r = await GET(new NextRequest(`http://x/y?${qs}`), { params: Promise.resolve({ id: C }) }); return [r.status, r.headers.get('content-type'), await r.text()] }

test('in het voorbeeld gewone tekst, bij een download zoals altijd een fout voor het scherm', async () => {
  assert.deepEqual(await vraag('type=original&weergave=inline&voorbeeld=1'), [404, 'text/plain; charset=utf-8', 'Geen bestand beschikbaar'])
  assert.deepEqual(await vraag('type=original'), [404, 'application/json', '{"error":"Geen bestand beschikbaar"}'])
  db.fout = () => 'canceling statement due to statement timeout'
  const [status, soort, tekst] = await vraag('type=original&weergave=inline&voorbeeld=1')
  assert.deepEqual([status, soort, /niet gevonden|timeout|\{/.test(String(tekst))], [400, 'text/plain; charset=utf-8', false], String(tekst))
})

test('ook op de pagina’s voor klanten geen kale "Fout"', async () => {
  db.fout = () => 'canceling statement due to statement timeout'
  const stil = console.error; console.error = () => {}
  try {
    for (const p of ['sign', 'offerte', 'factuur', 'rapport']) {
      const { GET: open } = require(`../app/${p}/[token]/document/route`)
      const r: Response = await open(new NextRequest('http://x/y'), { params: { token: 't'.repeat(43) } })
      assert.equal(r.headers.get('content-type'), 'text/plain; charset=utf-8', p)
      assert.match(await r.text(), /kon even niet geladen worden/, p)
    }
  } finally { console.error = stil }
})
