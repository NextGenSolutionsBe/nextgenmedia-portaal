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
  // Enkel spaties is geen naam of adres: dan geldt het volgende dat wij kennen.
  assert.deepEqual(ondertekenaarVan({ signer_name: ' ', signer_email: ' ' }, { company_name: 'Firma', contact_name: '  ', email: adres('een') }, { naam: '', email: '' }), { ok: true, naam: 'Firma', email: adres('een') })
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
    let weg = false
    const q: any = {
      select: () => q,
      eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return q },
      is: (k: string, v: unknown) => { filters.push((r) => (r[k] ?? null) === v); return q },
      not: (k: string, _op: string, lijst: string) => { filters.push((r) => !lijst.slice(1, -1).split(',').includes(r[k])); return q },
      delete: () => { weg = true; return q },
      update: (u: any) => { upd = u; return q },
      insert: async (r: any) => { stand[tabel].push(r); return { error: null } },
      maybeSingle: async () => ({ data: structuredClone(stand[tabel].find((r: any) => filters.every((f) => f(r))) ?? null), error: null }),
      then: (ok: any, nok: any) => {
        const hits = (stand[tabel] ?? []).filter((r: any) => filters.every((f) => f(r)))
        if (weg && stand[tabel]) stand[tabel] = stand[tabel].filter((r: any) => !hits.includes(r))
        if (upd) hits.forEach((r: any) => Object.assign(r, upd))
        return Promise.resolve({ data: hits.map((r: any) => ({ id: r.id })), count: hits.length, error: null }).then(ok, nok)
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
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db, isActiveStaff: async () => true, createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) }, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role: 'admin' } }) }) }) }) }) },
  '@/lib/portal-auth': { resolvePortalSession: async () => null, canAccessContract: () => true },
  '@/lib/contract-audit': { logContractEvent: async (_a: unknown, _id: string, soort: string) => { stand.events.push(soort) } },
  '@/lib/contract-archief': { naOndertekening: async () => { stand.archief++ } },
  '@/lib/instellingen/laden': { leesInstellingen: async () => { throw new Error('geen') } },
  '@/lib/email': { baseUrl: () => 'https://app.test' },
  '@vercel/functions': { waitUntil: () => null },
  'next/cache': { revalidatePath: () => null },
  '@/lib/facturatie/contract-plan-server': { planNaOndertekening: async () => null },
  '@/lib/contracten/tegenhandtekening-server': { maakTegentekenTaak: async () => null },
  '@/lib/audit': { logAudit: async () => null, requestMeta: () => ({}) },
  '@/lib/contracten/velden-uitlijnen-server': { lijnAnalyseUit: async (_b: unknown, a: any) => { await stand.tijdensUitlijnen?.(); return a } },
  '@/lib/agenda/akkoord-taken-server': { metAkkoordTaken: (_s: unknown, f: unknown) => f },
  '@/lib/bedrijven/afscherming-server': { magRijZien: async () => true, magKlantZien: async () => true, vastVoor: async () => null },
}
;(Module as any)._load = function (req: string, ...rest: unknown[]) { return req in nep ? nep[req] : laad.call(this, req, ...rest) }
const { POST } = require('../app/api/sign/route') as { POST: (r: any) => Promise<Response> }
const { DELETE } = require('../app/api/admin/contracts/[id]/route') as { DELETE: (r: any, p: any) => Promise<Response> }
const { POST: vervang } = require('../app/api/admin/contracts/[id]/pdf-vervangen/route') as { POST: (r: any, p: any) => Promise<Response> }
const { waaromNietTeTekenen } = require('../lib/contracten/pdf-opgeladen-server') as { waaromNietTeTekenen: (b: Uint8Array) => Promise<string | null> }

function handtekening(): string {
  const blok = (soort: string, inhoud: Uint8Array) => { const l = Buffer.alloc(4); l.writeUInt32BE(inhoud.length); const k = Buffer.concat([Buffer.from(soort), inhoud]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(k) >>> 0); return Buffer.concat([l, k, c]) }
  const kop = Buffer.alloc(13); kop.writeUInt32BE(80, 0); kop.writeUInt32BE(22, 4); kop[8] = 8; kop[9] = 6
  const beeld = deflateSync(Buffer.from(Array.from({ length: 321 * 22 }, (_, i) => (i % 321 === 0 ? 0 : (i * i * 31) % 251))))
  return `data:image/png;base64,${Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), blok('IHDR', kop), blok('IDAT', beeld), blok('IEND', Buffer.alloc(0))]).toString('base64')}`
}
async function begin(contract: Record<string, unknown> = {}) {
  const pdf = await PDFDocument.create(); pdf.addPage([595, 842])
  Object.assign(stand, { events: [], archief: 0, opslagStuk: false, tijdensUitlijnen: null, contract_signatures: [], clients: [], opslag: new Map([['k/a.pdf', await pdf.save()]]) })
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

test('verplicht veld leeg = 400, vervangen pdf of geen pdf = 409', async () => {
  await begin({ detected_fields: [{ label: 'Plaats', type: 'text', required: true, page_number: 1, x: 5, y: 5 }] })
  assert.equal((await stuur()).status, 400); nietGetekend()
  assert.equal((await stuur({ field_values: { Plaats: 'Łódź', vals: 'x' } })).status, 200)
  assert.deepEqual(stand.contracts[0].field_values, { Plaats: 'Łódź' })
  await begin()
  assert.equal((await stuur({ document_versie: documentVersie('k/oud.pdf') })).status, 409); nietGetekend()
  await begin({ pdf_path: null })
  for (const s of [undefined, handtekening()]) { assert.equal((await stuur({ document_versie: undefined, signature_data_url: s })).status, 409); nietGetekend() }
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

const ID = '11111111-1111-4111-8111-111111111111'
const OPGELADEN = `opladen/${ID}.pdf`

/** Een pdf met een beveiliging (die zonder wachtwoord opent): enkel het Encrypt-deel telt voor pdf-lib. */
async function beveiligdePdf(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create(); pdf.addPage([595, 842])
  pdf.context.trailerInfo.Encrypt = pdf.context.register(pdf.context.obj({ Filter: 'Standard', V: 1, R: 2, P: -4 }))
  return pdf.save({ useObjectStreams: false })
}

test('getekend, tegengetekend en dan verwijderd: geen enkel bestand blijft achter', async () => {
  await begin({ id: ID })
  assert.equal((await stuur({ contract_id: ID })).status, 200)
  const c = stand.contracts[0]
  Object.assign(c, { klant_getekend_pdf_path: c.signed_pdf_path, signed_pdf_path: 'tegengetekend/x.pdf' })
  stand.opslag.set('tegengetekend/x.pdf', new Uint8Array(1))
  assert.equal(stand.opslag.size, 3)
  assert.equal((await DELETE({ headers: new Headers(), json: async () => ({ force: true }) }, { params: { id: ID } })).status, 200)
  assert.equal(stand.contracts.length, 0)
  assert.deepEqual([...stand.opslag.keys()], [])
})

test('beveiligde pdf: geweigerd bij het opladen, en tekenen zegt niet "probeer opnieuw"', async () => {
  const slot = await beveiligdePdf()
  assert.match(String(await waaromNietTeTekenen(slot)), /beveiligd/)
  assert.match(String(await waaromNietTeTekenen(new Uint8Array([1, 2, 3]))), /niet openen/)
  await begin(); assert.equal(await waaromNietTeTekenen(stand.opslag.get('k/a.pdf')), null)
  stand.opslag.set('k/a.pdf', slot)
  const r = await stuur()
  assert.equal(r.status, 409); assert.doesNotMatch((await r.json()).error, /[Pp]robeer opnieuw/); nietGetekend()

  const doe = () => vervang({ json: async () => ({ pdf_pad: OPGELADEN }) }, { params: { id: ID } })
  await begin({ id: ID }); stand.opslag.set(OPGELADEN, slot)
  assert.equal((await doe()).status, 400)
  assert.equal(stand.contracts[0].pdf_path, 'k/a.pdf')
  stand.contracts[0].enkel_ons = true
  assert.equal((await doe()).status, 400, 'ook als enkel wij tekenen: onze handtekening moet er nog op')
})

test('de klant tekent terwijl het team de pdf vervangt: het getekende contract blijft zoals het is', async () => {
  await begin({ id: ID })
  stand.opslag.set(OPGELADEN, stand.opslag.get('k/a.pdf'))
  stand.tijdensUitlijnen = async () => { assert.equal((await stuur({ contract_id: ID })).status, 200) }
  assert.equal((await vervang({ json: async () => ({ pdf_pad: OPGELADEN }) }, { params: { id: ID } })).status, 409)
  assert.equal(stand.contracts[0].pdf_path, 'k/a.pdf')
  assert.equal(stand.contracts[0].status, 'signed')
  assert.deepEqual([...stand.opslag.keys()].sort(), ['k/a.pdf', OPGELADEN, stand.contracts[0].signed_pdf_path].sort(), 'de nieuwe pdf is weg')
})

test('wij tekenen terwijl een collega de pdf vervangt (enkel wij tekenen): de getekende pdf blijft', async () => {
  await begin({ id: ID, enkel_ons: true })
  stand.opslag.set(OPGELADEN, stand.opslag.get('k/a.pdf'))
  stand.tijdensUitlijnen = async () => { stand.contracts[0].tegengetekend_op = '2026-12-25T10:00:00Z' }
  assert.equal((await vervang({ json: async () => ({ pdf_pad: OPGELADEN }) }, { params: { id: ID } })).status, 409)
  assert.equal(stand.contracts[0].pdf_path, 'k/a.pdf')
  assert.deepEqual([...stand.opslag.keys()].sort(), ['k/a.pdf', OPGELADEN].sort(), 'de nieuwe pdf is weg')
})
