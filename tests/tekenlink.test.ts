// Tekenen via de publieke link: wat het formulier afdwingt, controleert de server ook, en een
// handtekening die niet op de pdf raakt, telt nooit als getekend (security review, 25 dec 2026).
// Uitvoeren: npx tsx --test tests/tekenlink.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { crc32, deflateSync } from 'node:zlib'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { documentVersie, eenRegel, klantWaarden, ondertekenaarVan, tekstVoorFont } from '../lib/contracten/tekenlink'

const adres = (deel: string) => [deel, 'voorbeeld.test'].join('@')

test('ondertekenaar: wat wij kennen gaat voor, anders wat ingevuld werd', () => {
  const klant = { company_name: 'Firma', contact_name: 'Contact Een', email: adres('een') }
  assert.deepEqual(ondertekenaarVan({ signer_name: null, signer_email: null }, klant, { naam: 'Iemand\n\nanders', email: adres('twee') }), { ok: true, naam: 'Contact Een', email: adres('een') })
  assert.deepEqual(ondertekenaarVan({ signer_name: 'Contact Drie', signer_email: adres('drie') }, klant, { naam: 'x', email: 'y' }), { ok: true, naam: 'Contact Drie', email: adres('drie') })
  assert.deepEqual(ondertekenaarVan({}, { company_name: 'Firma', email: null }, { naam: null, email: ` ${adres('nieuw')} ` }), { ok: true, naam: 'Firma', email: adres('nieuw') })
  assert.deepEqual(ondertekenaarVan({}, null, { naam: 'Regel een\n\nregel twee', email: adres('een') }), { ok: true, naam: 'Regel een regel twee', email: adres('een') })
  assert.equal(ondertekenaarVan({}, null, { naam: '', email: adres('een') }).ok, false)
  assert.equal(ondertekenaarVan({}, null, { naam: 'Iemand', email: 'geen adres' }).ok, false)
  assert.equal(eenRegel({ a: 1 }), '')
})

test('velden: enkel die van de klant, verplicht en leeg wordt geweigerd', () => {
  const velden = [
    { label: 'Plaats', type: 'text', required: true }, { label: 'Akkoord', type: 'checkbox', required: true }, { label: 'Notitie', type: 'text' },
    { label: 'Ons nummer', type: 'text', required: true, wie: 'ons' }, { label: 'Handtekening', type: 'signature', required: true },
  ]
  assert.deepEqual(klantWaarden(velden, { Plaats: 'Gent', Akkoord: true, 'Ons nummer': 'x', 'Prijs per maand': '1 euro', Notitie: { a: 1 } }), { ok: true, waarden: { Plaats: 'Gent', Akkoord: true } })
  const fout = klantWaarden(velden, { Plaats: '  ' })
  assert.ok(!fout.ok && /Plaats/.test(fout.fout) && /Akkoord/.test(fout.fout) && !/nummer|Notitie|Handtekening/.test(fout.fout))
  assert.deepEqual(klantWaarden(null, undefined), { ok: true, waarden: {} })
})

test('tekst voor Helvetica: enkel wat het lettertype niet kent verandert', async () => {
  const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica)
  const zelfde = 'Café ’t Hoekje – € 500 “ok”\nregel 2 · IP: 1.2.3.4'
  assert.equal(tekstVoorFont(font, zelfde), zelfde)
  assert.equal(tekstVoorFont(font, 'Öş, Łódź, řı'), 'Ös, Lódz, ri')
  assert.equal(tekstVoorFont(font, 'e\u0308 a\u202fb\u200bc \u2713'), 'ë a bc ?')
})

// ── De route zelf, met een nepdatabank ──────────────────────────────────────

const laad = (Module as any)._load
const stand: any = {}
const db = {
  from: (tabel: string) => {
    const filters: ((r: any) => boolean)[] = []
    let upd: any = null
    const q: any = {
      select: () => q,
      eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return q },
      not: (k: string, _op: string, lijst: string) => { filters.push((r) => !lijst.slice(1, -1).split(',').includes(r[k])); return q },
      update: (u: any) => { upd = u; return q },
      insert: async (r: any) => { stand[tabel].push(r); return { error: null } },
      maybeSingle: async () => ({ data: structuredClone(stand[tabel].find((r: any) => filters.every((f) => f(r))) ?? null), error: null }),
      then: (ok: any, nok: any) => {
        const hits = stand[tabel].filter((r: any) => filters.every((f) => f(r)))
        if (upd) hits.forEach((r: any) => Object.assign(r, upd))
        return Promise.resolve({ data: hits.map((r: any) => ({ id: r.id })), error: null }).then(ok, nok)
      },
    }
    return q
  },
  storage: { from: () => ({
    download: async (p: string) => (stand.opslag.has(p) ? { data: new Blob([stand.opslag.get(p)]), error: null } : { data: null, error: { message: 'weg' } }),
    upload: async (p: string, b: Uint8Array) => { if (stand.opslagStuk) return { error: { message: 'opslag stuk' } }; stand.opslag.set(p, new Uint8Array(b)); return { error: null } },
    remove: async (l: string[]) => { l.forEach((p) => stand.opslag.delete(p)); return { error: null } },
    createSignedUrl: async (p: string) => ({ data: { signedUrl: `https://opslag.test/${p}` } }),
  }) },
}
const nep: Record<string, unknown> = {
  'server-only': {},
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db },
  '@/lib/portal-auth': { resolvePortalSession: async () => null, canAccessContract: () => true },
  '@/lib/contract-audit': { logContractEvent: async (_a: unknown, _id: string, soort: string) => { stand.events.push(soort) } },
  '@/lib/contract-archief': { naOndertekening: async () => { stand.archief++ } },
  '@/lib/instellingen/laden': { leesInstellingen: async () => { throw new Error('geen') } },
  '@/lib/email': { baseUrl: () => 'https://app.test' },
  '@vercel/functions': { waitUntil: () => null },
  'next/cache': { revalidatePath: () => null },
  '@/lib/facturatie/contract-plan-server': { planNaOndertekening: async () => null },
  '@/lib/contracten/tegenhandtekening-server': { maakTegentekenTaak: async () => null },
  '@/lib/agenda/akkoord-taken-server': { metAkkoordTaken: (_s: unknown, f: unknown) => f },
}
;(Module as any)._load = function (req: string, ...rest: unknown[]) { return req in nep ? nep[req] : laad.call(this, req, ...rest) }
const { POST } = require('../app/api/sign/route') as { POST: (r: any) => Promise<Response> }

function handtekening(): string {
  const blok = (soort: string, inhoud: Uint8Array) => { const l = Buffer.alloc(4); l.writeUInt32BE(inhoud.length); const k = Buffer.concat([Buffer.from(soort), inhoud]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(k) >>> 0); return Buffer.concat([l, k, c]) }
  const kop = Buffer.alloc(13); kop.writeUInt32BE(80, 0); kop.writeUInt32BE(22, 4); kop[8] = 8; kop[9] = 6
  const beeld = deflateSync(Buffer.from(Array.from({ length: 321 * 22 }, (_, i) => (i % 321 === 0 ? 0 : (i * i * 31) % 251))))
  return `data:image/png;base64,${Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), blok('IHDR', kop), blok('IDAT', beeld), blok('IEND', Buffer.alloc(0))]).toString('base64')}`
}
async function begin(contract: Record<string, unknown> = {}) {
  const pdf = await PDFDocument.create(); pdf.addPage([595, 842])
  Object.assign(stand, { events: [], archief: 0, opslagStuk: false, contract_signatures: [], clients: [], opslag: new Map([['k/a.pdf', await pdf.save()]]) })
  stand.contracts = [{ id: 'c1', access_token: 't1', status: 'viewed', pdf_path: 'k/a.pdf', signer_name: 'Öş Łř', signer_email: adres('een'), detected_fields: [], ...contract }]
}
const stuur = (extra: Record<string, unknown> = {}) => POST({
  headers: new Headers(),
  json: async () => ({ token: 't1', contract_id: 'c1', signer_name: 'Ander', signer_email: adres('ander'), signature_data_url: handtekening(), field_values: {}, akkoord_voorwaarden: true, akkoord_privacy: true, document_versie: documentVersie('k/a.pdf'), ...extra }),
})
const nietGetekend = () => { assert.equal(stand.contracts[0].status, 'viewed'); assert.equal(stand.contract_signatures.length, 0); assert.equal(stand.archief, 0); assert.equal(stand.opslag.size, 1) }

test('een naam met een vreemde letter: getekend, mét getekende pdf', async () => {
  await begin()
  assert.equal((await stuur()).status, 200)
  const c = stand.contracts[0]
  assert.equal(c.status, 'signed')
  assert.ok(stand.opslag.has(c.signed_pdf_path))
  assert.equal(stand.contract_signatures[0].signer_name, 'Öş Łř', 'de databank houdt de echte naam')
  assert.equal(stand.archief, 1)
})

test('stempelen of bewaren mislukt, geen of een foute handtekening: niets getekend', async () => {
  await begin(); stand.opslagStuk = true
  assert.equal((await stuur()).status, 500); nietGetekend()
  stand.opslagStuk = false
  assert.equal((await stuur()).status, 200, 'daarna lukt het gewoon')
  await begin({ pdf_path: 'k/weg.pdf' })
  assert.equal((await stuur({ document_versie: undefined })).status, 500); nietGetekend()
  await begin()
  for (const s of [undefined, 'data:image/jpeg;base64,AAAA', `data:image/png;base64,${'A'.repeat(800)}`]) { assert.equal((await stuur({ signature_data_url: s })).status, 400); nietGetekend() }
})

test('verplicht veld leeg = 400, vervangen pdf = 409, zonder pdf blijft het te tekenen', async () => {
  await begin({ detected_fields: [{ label: 'Plaats', type: 'text', required: true, page_number: 1, x: 5, y: 5 }] })
  assert.equal((await stuur()).status, 400); nietGetekend()
  assert.equal((await stuur({ field_values: { Plaats: 'Łódź', vals: 'x' } })).status, 200)
  assert.deepEqual(stand.contracts[0].field_values, { Plaats: 'Łódź' })
  await begin()
  assert.equal((await stuur({ document_versie: documentVersie('k/oud.pdf') })).status, 409); nietGetekend()
  await begin({ pdf_path: null })
  assert.equal((await stuur({ document_versie: undefined, signature_data_url: undefined })).status, 200)
})

test('twee keer tegelijk tekenen telt één keer', async () => {
  await begin()
  const codes = (await Promise.all([stuur(), stuur()])).map((r) => r.status).sort()
  assert.deepEqual(codes, [200, 409])
  assert.equal(stand.contract_signatures.length, 1)
  assert.equal(stand.archief, 1)
  assert.equal(stand.events.filter((e: string) => e === 'signed').length, 1)
  assert.equal(stand.opslag.size, 2, 'het bestand van de tweede is weg')
  assert.ok(stand.opslag.has(stand.contracts[0].signed_pdf_path))
})
