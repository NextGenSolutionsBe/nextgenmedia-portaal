// Een beveiligde pdf die zonder wachtwoord opent (een polis, een huurcontract): bewaren kan gewoon, maar er kan geen
// handtekening op, want de nieuwe kopie zou niet meer opengaan. Dat zegt de app zodra er een handtekening gevraagd
// wordt, en ten laatste bij het tekenen: dan verandert er niets.
// Uitvoeren: npx tsx --test tests/pdf-beveiligd.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { PDFDocument } from 'pdf-lib'
import { beveiligdePdf } from './hulp-beveiligd'
import { nepDatabank } from './hulp-databank'
import { handtekening } from './hulp-handtekening'
import { zorgVoorPdfjsInNode } from '../lib/pdfjs-server'

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
const ik = { id: 'marco', email: ['marco', 'voorbeeld.test'].join('@') }
let tabellen: Record<string, any[]> = {}
const opslag = new Map<string, Uint8Array>()
const db: any = { from: (t: string) => nepDatabank(tabellen).from(t), storage: { from: () => ({
  download: async (p: string) => (opslag.has(p) ? { data: new Blob([opslag.get(p)! as unknown as BlobPart]), error: null } : { data: null, error: { message: 'Object not found' } }),
  upload: async (p: string, b: Uint8Array) => { opslag.set(p, new Uint8Array(b)); return { error: null } },
  remove: async (l: string[]) => { l.forEach((p) => opslag.delete(p)); return { error: null } },
  list: async (map: string, o: { search: string }) => ({ data: opslag.has(`${map}/${o.search}`) ? [{ name: o.search }] : [], error: null }),
}) } }
const nep: Record<string, unknown> = {
  'server-only': {}, 'next/cache': { revalidatePath: () => null }, '@vercel/functions': { waitUntil: () => null },
  '@/lib/supabase/server': {
    createAdminSupabaseClient: () => db, isActiveStaff: async () => true, insertResilient: (a: any, t: string, rij: any) => a.from(t).insert(rij).select('id').single(),
    createClient: async () => ({ auth: { getUser: async () => ({ data: { user: ik } }) }, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role: 'admin' } }) }) }) }) }),
  },
  '@/lib/instellingen/laden': {}, '@/lib/contract-audit': { logContractEvent: async () => null }, '@/lib/bedrijven/afscherming-server': { vastVoor: async () => null },
  '@/lib/facturatie/contract-plan-server': { planNaOndertekening: async () => null }, '@/lib/sales/lead-taken-server': {},
  '@/lib/opdrachten-contracten': { kaartVoorContract: async () => null }, '@/lib/opdrachten-offertes': { kaartVoorOfferte: async () => ({ opdrachtId: null }) },
  '@/lib/opdrachten-keuze-server': {}, '@/lib/contracten/koppeling-server': { controleerKoppeling: async () => null }, '@/lib/merk-mail-server': { laadMerkGegevens: async () => null },
  '@/lib/email': { baseUrl: () => 'https://app.test', sendEmail: async () => ({ ok: true }), EMAIL_FROM: 'x', resendKeyFor: () => null },
}
const M = Module as any, laad = M._load
M._load = function (req: string, ...rest: unknown[]) { return req in nep ? nep[req] : laad.call(this, req, ...rest) }
const { combineerPdfs } = require('../lib/contract-archief') as typeof import('../lib/contract-archief')
nep['@/lib/contract-archief'] = { naOndertekening: async () => null }
const { PDF_BEVEILIGD, isBeveiligdePdf } = require('../lib/contracten/pdf-opgeladen-server') as typeof import('../lib/contracten/pdf-opgeladen-server')
const { stempelTegenhandtekening } = require('../lib/contracten/tegenhandtekening-pdf') as typeof import('../lib/contracten/tegenhandtekening-pdf')
const { stempelBlok } = require('../lib/algemene-contracten/pdf') as typeof import('../lib/algemene-contracten/pdf')
const { voegAkkoordPaginaToe } = require('../lib/offerte-pdf') as typeof import('../lib/offerte-pdf')
const { tegenteken } = require('../lib/contracten/tegenhandtekening-server') as typeof import('../lib/contracten/tegenhandtekening-server')
const { documentVersie } = require('../lib/contracten/tekenlink') as typeof import('../lib/contracten/tekenlink')
const bibliotheek = require('../lib/algemene-contracten/server') as typeof import('../lib/algemene-contracten/server')
const offertes = require('../lib/offertes-server') as typeof import('../lib/offertes-server')
const { POST: nieuwContract } = require('../app/api/admin/contracts/route') as { POST: (r: any) => Promise<Response> }

/** De tekst per pagina zoals pdf.js (de browser) ze toont, of de naam van de fout als de pdf niet opengaat. */
async function teLezen(bytes: Uint8Array): Promise<string[] | string> {
  zorgVoorPdfjsInNode()
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs' as string)
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(path.resolve('node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs')).href
  const taak = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, disableFontFace: true, verbosity: 0 })
  try {
    const doc = await taak.promise, uit: string[] = []
    for (let i = 1; i <= doc.numPages; i++) uit.push((await (await doc.getPage(i)).getTextContent()).items.map((x: any) => x.str).join(' '))
    return uit
  } catch (e: any) { return e.name } finally { await taak.destroy() }
}
const gewonePdf = async () => { const d = await PDFDocument.create(); d.addPage([595, 842]).drawText('Gewoon 1', { x: 50, y: 780, size: 12 }); return d.save() }
/** Wat er in de databank en de opslag staat, om na te gaan dat er niets veranderde. */
const alles = () => JSON.stringify([tabellen, [...opslag.entries()].map(([p, b]) => [p, Buffer.from(b).toString('base64')])])
const png = Buffer.from(handtekening().split(',')[1], 'base64')
const PAD = `opladen/${id(9)}.pdf`, ORIGINEEL = `origineel/${id(1)}/polis.pdf`, OFFERTE = `offertes/${id(1)}/offerte.pdf`, SJABLOON = `sjablonen/${id(1)}/reel.pdf`
let slot: Uint8Array

beforeEach(async () => {
  slot = await beveiligdePdf('Polis')
  opslag.clear()
  for (const p of [PAD, ORIGINEEL, OFFERTE, SJABLOON, 'k/scan.pdf']) opslag.set(p, slot)
  tabellen = { contracts: [], opdrachten: [], algemene_contracten: [], algemene_contract_mappen: [], algemene_contract_events: [], algemene_contract_links: [], offertes: [], offerte_sjablonen: [], offerte_events: [], app_settings: [] }
})

test('stempelen stopt, in plaats van een kopie te geven die niet meer opengaat', async () => {
  assert.deepEqual(await teLezen(slot), ['Polis 1'], 'de pdf zelf opent zonder wachtwoord')
  const AKKOORD = { merk: 'nextgenmedia', titel: 'Reel', klant: 'Bakkerij', naam: 'Jan', op: '2026-12-25T10:00:00Z', voorwaardenUrl: 'x' } as const
  const stempels: Record<string, (b: Uint8Array) => Promise<Uint8Array>> = {
    tegentekenen: async (b) => (await stempelTegenhandtekening(b, png, { page: 1 }, 'do 25 dec')).bytes,
    bibliotheek: async (b) => (await stempelBlok(b, png, { page: 1 }, ['Marco'])).bytes,
    akkoordpagina: (b) => voegAkkoordPaginaToe(b, AKKOORD),
  }
  const gewoon = await gewonePdf()
  for (const [naam, stempel] of Object.entries(stempels)) {
    await assert.rejects(stempel(slot), isBeveiligdePdf, naam)
    assert.match((await teLezen(await stempel(gewoon)))[0], /Gewoon 1/, naam)
  }
})

test('nieuw contract: tekenen enkel wij, dan zegt de app het bij het opladen; al getekend en klaar mag', async () => {
  const maak = async (velden: Record<string, string>) => {
    const f = new FormData()
    for (const [k, v] of Object.entries({ title: 'Polis', bedrijf: 'nextgenmedia', pdf_pad: PAD, ...velden })) f.set(k, v)
    const r = await nieuwContract({ formData: async () => f })
    return { status: r.status, fout: (await r.json()).error }
  }
  for (const velden of [{ enkel_ons: 'true' }, { enkel_ons: 'true', already_signed: 'true' }, {}] as Record<string, string>[]) {
    assert.deepEqual(await maak(velden), { status: 400, fout: PDF_BEVEILIGD }, JSON.stringify(velden))
    assert.equal(tabellen.contracts.length, 0)
  }
  assert.equal((await maak({ already_signed: 'true' })).status, 200)
  assert.deepEqual(opslag.get(tabellen.contracts[0].pdf_path), slot)
  opslag.set(PAD, await gewonePdf())
  assert.equal((await maak({ enkel_ons: 'true' })).status, 200)
})

test('tegentekenen: een beveiligde scan blijft zoals ze is, met een duidelijke melding', async () => {
  tabellen.contracts = [{ id: id(1), title: 'Polis', status: 'signed', pdf_path: 'k/scan.pdf', signed_pdf_path: 'k/scan.pdf', tegengetekend_op: null, enkel_ons: false, detected_fields: [], bedrijf: 'nextgenmedia' }]
  const teken = () => tegenteken(db, id(1), { handtekening: handtekening(), zone: { page: 1 }, naam: 'Marco Voorbeeld', documentVersie: documentVersie('k/scan.pdf'), door: { userId: ik.id, email: ik.email } })
  const voor = alles()
  await assert.rejects(teken(), { message: PDF_BEVEILIGD, status: 409 })
  assert.equal(alles(), voor)
  opslag.set('k/scan.pdf', await gewonePdf())
  assert.match((await teLezen(opslag.get((await teken()).pdfPad)!))[0], /Gewoon 1/)
})

const opladen = (x: object) => bibliotheek.maakContract(db, { pad: ORIGINEEL, titel: 'Polis', ons_nodig: false, partij_nodig: false, ...x }, { email: ik.email, userId: ik.id })
const WIJ = { ons_nodig: true, ons_tekenaars: ['Marco'] }, ZIJ = { partij_nodig: true }

test('contractbibliotheek: bewaren kan, een handtekening vragen niet (bij het opladen of later)', async () => {
  for (const x of [WIJ, ZIJ]) await assert.rejects(opladen(x), { message: PDF_BEVEILIGD, status: 400 })
  assert.equal(tabellen.algemene_contracten.length, 0)

  const cid = await opladen({})
  Object.assign(tabellen.algemene_contracten[0], { versie: 1, updated_at: 'u1' })
  const voor = alles()
  for (const x of [WIJ, ZIJ]) await assert.rejects(bibliotheek.wijzigContract(db, cid, { ...x, updated_at: 'u1' }, null), { message: PDF_BEVEILIGD, status: 400 })
  assert.equal(alles(), voor)
  await bibliotheek.wijzigContract(db, cid, { titel: 'Polis 2027', updated_at: 'u1' }, null)
  assert.equal(tabellen.algemene_contracten[0].titel, 'Polis 2027')

  // Op een gewone pdf kan het altijd.
  opslag.set(ORIGINEEL, await gewonePdf())
  await bibliotheek.wijzigContract(db, cid, WIJ, null)
  assert.equal(tabellen.algemene_contracten[0].ons_nodig, true)
})

test('contractbibliotheek: vroeg er vroeger al iemand een handtekening, dan stopt het tekenen zonder iets te bewaren', async () => {
  const cid = await opladen({})
  Object.assign(tabellen.algemene_contracten[0], { ...WIJ, ...ZIJ, versie: 1 })
  const token = (await bibliotheek.maakLink(db, cid, null, null)).split('/').pop()!
  const voor = alles()
  await assert.rejects(bibliotheek.tekenOns(db, cid, { handtekening: handtekening() }, { userId: ik.id, email: ik.email, naam: 'Marco Voorbeeld' }), { message: PDF_BEVEILIGD, status: 409 })
  // De andere partij kan zelf niets aan het bestand doen.
  await assert.rejects(bibliotheek.tekenPartij(db, token, { naam: 'Jan Voorbeeld', handtekening: handtekening(), akkoord: true }, { ip: null, ua: null }), (e: any) => e.status === 409 && /nog niets ondertekend. Neem contact op met NextGenMedia/.test(e.message))
  assert.equal(alles(), voor)
})

test('offerte met een eigen pdf of een sjabloon: de akkoordpagina kan er niet bij, dus de app zegt het bij het opladen', async () => {
  const maak = () => offertes.maakOfferte(db, { titel: 'Reel', merk: 'nextgenmedia', eigen_pad: OFFERTE, eigen_naam: 'a.pdf', klant_naam: 'Bakkerij', geldig_tot: '2099-01-01' }, { userId: ik.id, email: null })
  const sjabloon = () => offertes.bewaarSjabloon(db, { naam: 'Offerte reel', merk: 'nextgenmedia', pdf_pad: SJABLOON }, null)
  await assert.rejects(maak(), { publiek: PDF_BEVEILIGD, status: 400 })
  await assert.rejects(sjabloon(), { publiek: PDF_BEVEILIGD, status: 400 })
  assert.deepEqual([tabellen.offertes.length, tabellen.offerte_sjablonen.length], [0, 0])
  for (const p of [OFFERTE, SJABLOON]) opslag.set(p, await gewonePdf())
  assert.ok((await maak()).id && (await sjabloon()).id)
})

test('aanvaardt de klant een oudere offerte met zo’n pdf, dan staat het akkoord vast en blijft de pdf te openen', async () => {
  tabellen.offertes = [{ id: id(1), token: 'x'.repeat(32), status: 'verstuurd', titel: 'Reel', merk: 'nextgenmedia', bron: 'pdf', klant_naam: 'Bakkerij', opdracht_id: null, geldig_tot: null, pdf_pad: OFFERTE, getekend_pdf_pad: null }]
  await offertes.accepteer(db, 'x'.repeat(32), { naam: 'Jan Voorbeeld', akkoord_voorwaarden: true, akkoord_privacy: true, handtekening: null, ip: null, ua: null })
  const o = tabellen.offertes[0]
  assert.equal(o.status, 'geaccepteerd')
  assert.deepEqual(await teLezen((await offertes.pdfVan(db, o))!), ['Polis 1'])
})

test('contract en certificaat samen afdrukken: nooit een lege pagina in plaats van het contract', async () => {
  const gewoon = await gewonePdf()
  assert.deepEqual(await teLezen(await combineerPdfs(gewoon, gewoon, 'Samen')), ['Gewoon 1', 'Gewoon 1'])
  await assert.rejects(combineerPdfs(slot, gewoon, 'Samen'), /beveiligd.*apart/)
})
