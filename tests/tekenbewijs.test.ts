// Een getekend contract houdt altijd zijn bewijs: de rij met IP, tijdstip en akkoord, en het certificaat, ook als
// er een vreemd teken in het formulier of de browsernaam zit (review 25 dec 2026).
// Uitvoeren: npx tsx --test tests/tekenbewijs.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { crc32, deflateSync } from 'node:zlib'
import { PDFDocument, PDFRawStream, decodePDFRawStream } from 'pdf-lib'
import { nepDatabank } from './hulp-databank'
import { documentVersie, eenRegel, gekendeTekenaar } from '../lib/contracten/tekenlink'

const adres = (deel: string) => [deel, 'voorbeeld.test'].join('@')
let tabellen: Record<string, any[]> = {}
/** Weigert de databank deze rij? 'bewaard' = ze staat er wel, maar het antwoord kwam nooit aan. */
let weiger: (rij: any) => string | false = () => false
let pogingen: any[] = []
let gelezen: string[] = []
let rij: any = null
let klantStuk = false
/** Zoveel keer lukt het nakijken van de handtekeningrij niet. */
let nakijkenStuk = 0
let tijdlijn: Record<string, any> = {}
const databank = () => nepDatabank(tabellen, {
  ervoor: (_t, _s, r) => { rij = r },
  fout: (tabel, soort) => {
    if (tabel === 'clients') return klantStuk && 'canceling statement due to statement timeout'
    if (tabel !== 'contract_signatures') return false
    if (soort === 'select') { gelezen.push(tabel); return nakijkenStuk-- > 0 && 'canceling statement due to statement timeout' }
    pogingen.push(rij)
    const mis = weiger(rij)
    if (mis === 'bewaard') tabellen[tabel].push({ id: 'toch', ...rij })
    return mis
  },
})
const opslag = new Map<string, Uint8Array>()
const db = {
  from: (t: string) => databank().from(t),
  storage: { from: () => ({
    download: async (p: string) => ({ data: new Blob([opslag.get(p)! as unknown as BlobPart]), error: null }),
    upload: async (p: string, b: Uint8Array) => { opslag.set(p, new Uint8Array(b)); return { error: null } },
    createSignedUrl: async (p: string) => ({ data: { signedUrl: `https://opslag.test/${p}` } }),
  }) },
}
const nep: Record<string, unknown> = {
  'server-only': {}, 'next/cache': { revalidatePath: () => null }, '@vercel/functions': { waitUntil: () => null },
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db },
  '@/lib/portal-auth': { resolvePortalSession: async () => null, canAccessContract: () => true },
  '@/lib/contract-audit': { logContractEvent: async (_a: unknown, _id: string, soort: string, o: any) => { tijdlijn[soort] = o } },
  '@/lib/instellingen/laden': { leesInstellingen: async () => { throw new Error('geen') } },
  '@/lib/email': { baseUrl: () => 'https://app.test', sendEmail: async () => ({ ok: true }) },
  '@/lib/facturatie/contract-plan-server': { planNaOndertekening: async () => null },
  '@/lib/contracten/tegenhandtekening-server': { maakTegentekenTaak: async () => null },
  '@/lib/agenda/akkoord-taken-server': { metAkkoordTaken: (_s: unknown, f: unknown) => f },
}
const M = Module as any, laad = M._load
M._load = function (req: string, ...rest: unknown[]) { return req in nep ? nep[req] : laad.call(this, req, ...rest) }
const { maakCertificaatPdf } = require('../lib/contract-archief') as typeof import('../lib/contract-archief')
nep['@/lib/contract-archief'] = { naOndertekening: async () => null }
const { POST } = require('../app/api/sign/route') as { POST: (r: any) => Promise<Response> }

function handtekening(): string {
  const blok = (soort: string, inhoud: Uint8Array) => { const l = Buffer.alloc(4); l.writeUInt32BE(inhoud.length); const k = Buffer.concat([Buffer.from(soort), inhoud]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(k) >>> 0); return Buffer.concat([l, k, c]) }
  const kop = Buffer.alloc(13); kop.writeUInt32BE(80, 0); kop.writeUInt32BE(22, 4); kop[8] = 8; kop[9] = 6
  const beeld = deflateSync(Buffer.from(Array.from({ length: 321 * 22 }, (_, i) => (i % 321 === 0 ? 0 : (i * i * 31) % 251))))
  return `data:image/png;base64,${Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), blok('IHDR', kop), blok('IDAT', beeld), blok('IEND', Buffer.alloc(0))]).toString('base64')}`
}
const teken = async (extra: Record<string, unknown> = {}) => {
  const r = await POST({
    headers: new Headers({ 'x-forwarded-for': '1.2.3.4', 'user-agent': 'Testbrowser' }),
    json: async () => ({ token: 't1', contract_id: 'c1', signature_data_url: handtekening(), field_values: {}, akkoord_voorwaarden: true, akkoord_privacy: true, document_versie: documentVersie('k/a.pdf'), ...extra }),
  })
  assert.equal(r.status, 200)
  assert.equal(tabellen.contracts[0].status, 'signed')
  return tabellen.contract_signatures
}
/** Zoals Postgres: een nulteken of een halve emoji in om het even welke tekst weigert de hele rij. */
const zoalsPostgres = (r: any) => /\\u(0000|d[89a-f])/i.test(JSON.stringify(r)) && 'unsupported Unicode escape sequence'
const BEWIJS = { signer_name: 'Ann Test', signer_email: adres('ann'), ip_address: '1.2.3.4', user_agent: 'Testbrowser' }

beforeEach(async () => {
  const pdf = await PDFDocument.create(); pdf.addPage([595, 842])
  opslag.clear(); opslag.set('k/a.pdf', await pdf.save())
  tabellen = { contract_signatures: [], clients: [], contracts: [{ id: 'c1', access_token: 't1', status: 'viewed', pdf_path: 'k/a.pdf', signer_name: BEWIJS.signer_name, signer_email: BEWIJS.signer_email, detected_fields: [] }] }
  weiger = () => false; pogingen = []; gelezen = []; klantStuk = false; nakijkenStuk = 0; tijdlijn = {}
})

test('eenRegel: stuurtekens worden een spatie, en nooit een halve emoji aan het einde', () => {
  assert.equal(eenRegel('Straat 1\u0000bus 2\u0096\u007f x'), 'Straat 1 bus 2 x')
  assert.equal(eenRegel('Regel een\r\n\tregel\u0085twee '), 'Regel een regel twee')
  assert.equal(eenRegel('ab\u{1F600}', 3), 'ab')
  assert.equal(eenRegel('a\u{1F600}', 3), 'a\u{1F600}')
  for (const t of ['Café ’t Hoekje – € 500', 'Łódź Öş', 'O\'Neill & Zn. (bv)']) assert.equal(eenRegel(t), t)
  assert.equal(gekendeTekenaar({ signer_name: '\u0000', signer_email: null }, { contact_name: 'Ann Test', email: null }).naam, 'Ann Test')
})

test('gewoon tekenen: één rij, zonder extra lezing', async () => {
  const [r, ...rest] = await teken({ signer_address: 'Straat 1', signer_phone: '012', signer_vat: 'BE0' })
  assert.deepEqual([rest.length, pogingen.length, gelezen.length], [0, 1, 0])
  assert.deepEqual([r.signer_address, r.signer_phone, r.signer_vat], ['Straat 1', '012', 'BE0'])
})

test('een vreemd teken in een veld van het formulier: de rij staat er, met het akkoord', async () => {
  weiger = zoalsPostgres
  const rijen = await teken({ signer_address: `Straat 1\u0000bus 2`, signer_phone: `${'1'.repeat(199)}\u{1F600}`, signer_vat: '\u0000' })
  assert.equal(rijen.length, 1)
  const r = rijen[0]
  assert.deepEqual([r.signer_address, r.signer_phone, r.signer_vat], ['Straat 1 bus 2', '1'.repeat(199), null])
  assert.deepEqual(Object.fromEntries(Object.keys(BEWIJS).map((k) => [k, r[k]])), BEWIJS)
  assert.ok(r.voorwaarden_akkoord_op && r.privacy_akkoord_op && r.akkoord_details)
})

test('weigert de databank de contactgegevens toch, dan staat het bewijs er zonder', async () => {
  weiger = (r) => !!r.signer_vat && 'value too long'
  const rijen = await teken({ signer_address: 'Straat 1', signer_vat: 'BE0' })
  assert.equal(rijen.length, 1)
  const r = rijen[0]
  assert.deepEqual([r.signer_address, r.signer_phone, r.signer_vat], [null, null, null])
  assert.deepEqual(Object.fromEntries(Object.keys(BEWIJS).map((k) => [k, r[k]])), BEWIJS)
  assert.equal(r.signed_at, tabellen.contracts[0].signed_at)
  assert.ok(r.voorwaarden_akkoord_op && r.privacy_akkoord_op && r.akkoord_details)
})

test('viel enkel het antwoord weg, dan komt er geen tweede rij', async () => {
  weiger = () => 'bewaard'
  assert.equal((await teken({ signer_vat: 'BE0' })).length, 1)
  assert.equal(pogingen.length, 1)
})

test('zwijgt de databank ook bij het nakijken, dan staat het bewijs er even later toch, en nooit twee keer', async () => {
  for (const mis of ['timeout', 'bewaard']) {
    tabellen.contract_signatures = []; pogingen = []; nakijkenStuk = 1
    Object.assign(tabellen.contracts[0], { status: 'viewed', pdf_path: 'k/a.pdf' })
    weiger = () => pogingen.length === 1 && mis
    const rijen = await teken()
    assert.equal(rijen.length, 1, mis)
    assert.deepEqual(Object.fromEntries(Object.keys(BEWIJS).map((k) => [k, rijen[0][k]])), BEWIJS)
    assert.ok(rijen[0].voorwaarden_akkoord_op && rijen[0].privacy_akkoord_op && rijen[0].akkoord_details)
    assert.equal(tijdlijn.signed.meta.bewijs, undefined)
  }
})

test('raakt de handtekeningrij er helemaal niet, dan staat het volledige bewijs in de tijdlijn', async () => {
  weiger = () => 'timeout'
  assert.equal((await teken({ signer_phone: '012' })).length, 0)
  const { bewijs } = tijdlijn.signed.meta
  assert.deepEqual(Object.fromEntries(Object.keys(BEWIJS).map((k) => [k, bewijs[k]])), BEWIJS)
  assert.deepEqual([bewijs.signer_phone, bewijs.signed_at], ['012', tabellen.contracts[0].signed_at])
  assert.ok(bewijs.voorwaarden_akkoord_op && bewijs.privacy_akkoord_op && bewijs.akkoord_details)
})

test('de naam die we kennen is even niet te lezen: er wordt niets getekend, ook niet met wat er ingevuld werd', async () => {
  Object.assign(tabellen.contracts[0], { client_id: 'k1', signer_name: null, signer_email: null })
  tabellen.clients.push({ id: 'k1', company_name: 'Bakkerij', contact_name: BEWIJS.signer_name, email: BEWIJS.signer_email })
  klantStuk = true
  const invoer = { signer_name: 'Iemand anders', signer_email: adres('ander') }
  await assert.rejects(teken(invoer), /400/)
  assert.deepEqual([tabellen.contracts[0].status, tabellen.contract_signatures.length, opslag.size], ['viewed', 0, 1])
  klantStuk = false
  const [r] = await teken(invoer)
  assert.deepEqual([r.signer_name, r.signer_email], [BEWIJS.signer_name, BEWIJS.signer_email])
})

// ── Het certificaat ──────────────────────────────────────────────────────────

const dossier = {
  contractId: 'aaaaaaaa-0000-4000-8000-000000000001', referentie: 'NGM-TEST', certificaatNr: 'NGM-CERT-TEST', titel: 'Testcontract', contractType: null, klantNaam: 'Bakkerij Éclair & Zo', contactNaam: null, bedrijfsnaam: 'NextGenMedia',
  signerName: 'Ann Test', signerEmail: adres('ann'), signedAt: '2026-12-25T10:00:00Z', sentAt: null, ipAdres: '1.2.3.4', userAgent: 'Testbrowser', startDatum: null, eindDatum: null, verwachtAantal: null, verwachtBedragExcl: 500, frequentie: null,
  gebeurtenissen: [], sha256Contract: 'ab'.repeat(32), bron: 'tekenlink', versie: 1, gearchiveerdOp: '2026-12-25T10:00:00Z', app: 'x',
}
/** De tekst op de pagina's (pdf-lib schrijft ze als hexcodes van het lettertype). */
const tekstUit = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).context.enumerateIndirectObjects()
  .flatMap(([, o]) => (o instanceof PDFRawStream ? [Buffer.from(decodePDFRawStream(o).decode()).toString('latin1')] : []))
  .flatMap((s) => [...s.matchAll(/<([0-9A-F]+)> Tj/g)].map((m) => Buffer.from(m[1], 'hex').toString('latin1'))).join(' ')

test('certificaat: een teken dat het lettertype niet kent wordt een vraagteken, de rest blijft exact', async () => {
  const t = await tekstUit(await maakCertificaatPdf({ ...dossier, signerName: 'Zoë\u0096Müller', titel: 'Contract\u007f ÿ', userAgent: 'Testbrowser\u0090' } as never))
  for (const deel of ['Zoë?Müller', 'Contract? ÿ', 'Testbrowser?', 'Bakkerij Éclair & Zo']) assert.ok(t.includes(deel), deel)
  assert.ok((await tekstUit(await maakCertificaatPdf(dossier as never))).includes('Ann Test'))
})
