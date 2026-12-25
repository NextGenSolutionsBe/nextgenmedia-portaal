// Tegentekenen: onze handtekening komt op de pdf die op het scherm stond. Verving een collega ze intussen, dan herlaad
// je eerst. De echte pagina, het echte scherm en de echte route, met een nagebootste databank.
// Uitvoeren: npx tsx --test tests/tegentekenen-zelfde-pdf.test.ts
import { meldingen, nep, open, paden, server, vragen } from './hulp-scherm'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement as h, type ReactElement } from 'react'
import { PDFDocument } from 'pdf-lib'
import { nepDatabank } from './hulp-databank'
import { handtekening } from './hulp-handtekening'

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
let t: Record<string, any[]> = {}, db: any = null, opslag = new Map<string, Uint8Array>()
/** Loopt terwijl de server de pdf ophaalt: hier kruipt een collega ertussen. */
let tijdensTekenen = () => {}

const ik = { id: 'bram', email: ['bram', 'voorbeeld.test'].join('@') }
Object.assign(nep['next/navigation'] as object, { notFound: () => { throw new Error('404') } })
Object.assign(nep, {
  'server-only': {}, 'next/cache': { revalidatePath: () => {} }, '@vercel/functions': { waitUntil: () => {} },
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db, getSessionUser: async () => ik, requireAdmin: async () => ik, trySignedUrl: async (_a: unknown, _b: string, pad: string) => `https://opslag.test/${pad}` },
  '@/lib/bedrijven/afscherming-server': { magRijZien: async () => true },
  '@/lib/account-server': { leesProfiel: async () => ({ voornaam: 'Bram', achternaam: 'Voorbeeld' }) },
  '@/lib/audit': { logAudit: async () => {}, requestMeta: () => ({ ip: null, userAgent: null }) },
  '@/lib/agenda/akkoord-taken-server': { metAkkoordTaken: (_soorten: unknown, f: unknown) => f },
  '@/lib/contract-archief': { archiveerContract: async () => ({}), laatsteArchief: async () => null, meldOndertekening: async () => ({}) },
  '@/lib/email': { baseUrl: () => 'https://app.test' },
  '@/lib/opdrachten-notities': { voegNotitieToe: async () => {} },
  '@/lib/sales/lead-taken-server': { leadTaakOpties: async () => ({ leden: [] }), maakOpdrachtTaak: async () => {}, taakAfvinken: async () => {} },
  '@/components/admin/handtekening-vak': { HandtekeningVak: (p: { onChange: (v: string) => void }) => h('button', { onClick: () => p.onChange(handtekening()) }, 'Zet je handtekening') },
})
Object.assign(globalThis, { window: { addEventListener: () => {}, removeEventListener: () => {} }, setInterval: () => 0 })
const Pagina = (require('../app/admin/contracts/[id]/tegentekenen/page') as typeof import('../app/admin/contracts/[id]/tegentekenen/page')).default
const { TegentekenScherm } = require('../app/admin/contracts/[id]/tegentekenen/tegenteken-scherm') as typeof import('../app/admin/contracts/[id]/tegentekenen/tegenteken-scherm')
const { POST } = require('../app/api/admin/contracts/[id]/tegentekenen/route') as { POST: (r: any, p: any) => Promise<Response> }

const pdf = async (paginas: number) => { const d = await PDFDocument.create(); for (let i = 0; i < paginas; i++) d.addPage([595, 842]); return d.save() }
const paginas = async (pad: string) => (await PDFDocument.load(opslag.get(pad)!)).getPageCount()
const stuur = (n: number, body: unknown) => POST(new Request('http://x.test', { method: 'POST', body: JSON.stringify(body) }), { params: { id: id(n) } })

beforeEach(async () => {
  const basis = { title: 'Voorbeeld', tegengetekend_op: null, enkel_ons: false, detected_fields: [], client_id: null, bedrijf: 'nextgenmedia', created_at: '2026-12-01' }
  t = {
    contracts: [
      { id: id(1), ...basis, status: 'signed', pdf_path: 'k/1.pdf', signed_pdf_path: 'signed/1.pdf', signed_at: '2026-12-24' },
      { id: id(2), ...basis, status: 'signed', pdf_path: 'k/2.pdf', signed_pdf_path: 'signed/2.pdf', signed_at: '2026-12-23' },
      { id: id(3), ...basis, status: 'draft', enkel_ons: true, pdf_path: 'k/3.pdf', signed_pdf_path: null, signed_at: null },
    ],
  }
  opslag = new Map([['signed/1.pdf', await pdf(1)], ['signed/2.pdf', await pdf(1)], ['k/3.pdf', await pdf(1)], ['k/3-nieuw.pdf', await pdf(4)]])
  tijdensTekenen = () => {}
  db = Object.assign(nepDatabank(t), { storage: { from: () => ({
    download: async (p: string) => { tijdensTekenen(); return opslag.has(p) ? { data: new Blob([opslag.get(p)! as unknown as BlobPart]), error: null } : { data: null, error: { message: 'weg' } } },
    upload: async (p: string, b: Uint8Array) => { opslag.set(p, new Uint8Array(b)); return { error: null } },
  }) } })
  meldingen.length = 0; paden.length = 0; vragen.length = 0
  server.antwoord = async (v) => { const r = await stuur(Number(v.url.split('/')[4].slice(-1)), v.body); const j = await r.json(); return r.ok ? j : new Error(j.error) }
})

/** Het tekenscherm zoals de pagina het nu toont. */
async function scherm(n: number) {
  const zoek = (k: any): ReactElement | null => (!k || typeof k !== 'object' ? null : Array.isArray(k) ? k.map(zoek).find(Boolean) ?? null : k.type === TegentekenScherm ? k : zoek(k.props?.children))
  const element = zoek(await Pagina({ params: { id: id(n) } }))
  assert.ok(element, `contract ${n} is te tekenen`)
  const s = await open(element)
  await s.klik('Zet je handtekening')
  return s
}
const contract = (n: number) => t.contracts.find((c) => c.id === id(n))!

test('een contract dat de klant tekende: ondertekenen en volgende werkt zoals altijd', async () => {
  await (await scherm(1)).klik('Ondertekenen en volgende')
  assert.deepEqual([meldingen, paden], [['Ondertekend. Nog 2 te gaan.'], [`/admin/contracts/${id(2)}/tegentekenen`]])
  await (await scherm(2)).klik('Ondertekenen en stoppen')
  for (const n of [1, 2]) {
    const c = contract(n)
    assert.deepEqual([!!c.tegengetekend_op, c.tegengetekend_door, c.klant_getekend_pdf_path], [true, 'Bram Voorbeeld', `signed/${n}.pdf`])
    assert.ok(opslag.has(c.signed_pdf_path) && c.signed_pdf_path !== `signed/${n}.pdf`)
  }
})

test('een collega verving de pdf terwijl het tekenscherm open stond: eerst herladen, dan teken je de nieuwe', async () => {
  const s = await scherm(3)
  contract(3).pdf_path = 'k/3-nieuw.pdf'
  await s.klik('Ondertekenen')
  assert.deepEqual([meldingen, contract(3).tegengetekend_op, contract(3).signed_pdf_path], [['fout: Het contract werd intussen aangepast. Herlaad de pagina.'], null, null])

  await (await scherm(3)).klik('Ondertekenen')
  assert.equal(await paginas(contract(3).signed_pdf_path), 4)
})

test('de pdf verandert net tijdens het tekenen: niets getekend', async () => {
  const s = await scherm(3)
  tijdensTekenen = () => { contract(3).pdf_path = 'k/3-nieuw.pdf' }
  await s.klik('Ondertekenen')
  assert.deepEqual([meldingen, contract(3).tegengetekend_op], [['fout: Dit contract werd net ondertekend of aangepast. Herlaad de pagina.'], null])
  // Of iemand zette het met een getekende pdf op getekend.
  const s2 = await scherm(3)
  tijdensTekenen = () => { contract(3).signed_pdf_path = 'signed/3.pdf' }
  await s2.klik('Ondertekenen')
  assert.deepEqual([contract(3).tegengetekend_op, contract(3).signed_pdf_path], [null, 'signed/3.pdf'])
})

test('een tabblad van voor deze versie zegt niet welke pdf het toonde: herladen', async () => {
  await (await scherm(1)).klik('Ondertekenen en stoppen')
  const body = { ...vragen[0].body }
  delete body.document_versie
  const r = await stuur(2, body)
  assert.deepEqual([r.status, (await r.json()).error, contract(2).tegengetekend_op], [409, 'Het contract werd intussen aangepast. Herlaad de pagina.', null])
})
