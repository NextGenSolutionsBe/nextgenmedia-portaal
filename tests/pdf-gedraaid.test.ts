// Een pagina die gedraaid of bijgesneden is: handtekening, datum en ingevulde velden staan rechtop op de plaats die je
// op het scherm koos (pdf.js), bij de klant, bij het tegentekenen en in de contractbibliotheek. Een gewone pagina
// krijgt exact dezelfde tekenopdrachten als altijd.
// Uitvoeren: npx tsx --test tests/pdf-gedraaid.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { PDFArray, PDFDocument, PDFName, PDFNumber, PDFRawStream, StandardFonts, decodePDFRawStream, degrees, rgb } from 'pdf-lib'
import { nepDatabank } from './hulp-databank'
import { handtekening } from './hulp-handtekening'
import { zorgVoorPdfjsInNode } from '../lib/pdfjs-server'

// ── De tekenlink van de klant, met een nagebootste databank en opslag ────────
const tabellen: Record<string, any[]> = {}
const opslag = new Map<string, Uint8Array>()
const db = { from: (t: string) => nepDatabank(tabellen).from(t), storage: { from: () => ({
  download: async (p: string) => ({ data: new Blob([opslag.get(p)! as unknown as BlobPart]), error: null }),
  upload: async (p: string, b: Uint8Array) => { opslag.set(p, new Uint8Array(b)); return { error: null } },
  createSignedUrl: async () => ({ data: null }),
}) } }
const nep: Record<string, unknown> = {
  'server-only': {}, 'next/cache': { revalidatePath: () => null }, '@vercel/functions': { waitUntil: () => null },
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db },
  '@/lib/portal-auth': { resolvePortalSession: async () => null, canAccessContract: () => true },
  '@/lib/contract-audit': { logContractEvent: async () => null }, '@/lib/contract-archief': { naOndertekening: async () => null },
  '@/lib/instellingen/laden': { leesInstellingen: async () => { throw new Error('geen') } }, '@/lib/email': { baseUrl: () => 'https://app.test' },
  '@/lib/facturatie/contract-plan-server': { planNaOndertekening: async () => null },
  '@/lib/contracten/tegenhandtekening-server': { maakTegentekenTaak: async () => null },
  '@/lib/agenda/akkoord-taken-server': { metAkkoordTaken: (_s: unknown, f: unknown) => f },
}
const M = Module as any, laad = M._load
M._load = function (req: string, ...rest: unknown[]) { return req in nep ? nep[req] : laad.call(this, req, ...rest) }
const { POST } = require('../app/api/sign/route') as { POST: (r: any) => Promise<Response> }
const { stempelTegenhandtekening } = require('../lib/contracten/tegenhandtekening-pdf') as typeof import('../lib/contracten/tegenhandtekening-pdf')
const { stempelBlok } = require('../lib/algemene-contracten/pdf') as typeof import('../lib/algemene-contracten/pdf')
const { lijnAnalyseUit } = require('../lib/contracten/velden-uitlijnen-server') as typeof import('../lib/contracten/velden-uitlijnen-server')

// ── Bladen, en wat er te zien is ─────────────────────────────────────────────
type Blad = { draai?: number; geerfd?: boolean; media?: number[]; snij?: number[]; vreemd?: boolean }
const BLADEN: Record<string, Blad> = {
  'een kwartslag': { draai: 90 }, ondersteboven: { draai: 180 }, 'drie kwartslagen': { draai: 270 }, 'een kwartslag terug': { draai: -90 },
  'gedraaid voor alle pagina’s samen': { draai: 90, geerfd: true },
  bijgesneden: { snij: [40, 60, 475, 700] }, 'onderaan bijgesneden': { snij: [0, 0, 595, 700] }, 'een blad dat niet op 0,0 begint': { media: [-20, 30, 595, 842] },
  'bijgesneden en een kwartslag': { draai: 90, snij: [40, 60, 475, 700] }, 'bijgesneden en ondersteboven': { draai: 180, snij: [40, 60, 475, 700] },
  'bijgesneden en drie kwartslagen': { draai: 270, snij: [40, 60, 475, 700] },
  'een blad met omgekeerde hoeken': { media: [0, 842, 595, -842] }, 'een snijkader naast het blad': { snij: [2000, 2000, 100, 100] }, 'een snijkader dat er geen is': { vreemd: true },
}
async function blad(o: Blad = {}, teken?: (p: any, font: any) => void): Promise<Uint8Array> {
  const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica), p = pdf.addPage([595, 842])
  if (o.media) p.setMediaBox(...(o.media as [number, number, number, number]))
  if (o.snij) p.setCropBox(...(o.snij as [number, number, number, number]))
  if (o.vreemd) p.node.set(PDFName.of('CropBox'), pdf.context.obj([0, 0]))
  if (o.draai && o.geerfd) pdf.catalog.Pages().set(PDFName.of('Rotate'), PDFNumber.of(o.draai))
  else if (o.draai) p.setRotation(degrees(o.draai))
  p.drawText('Artikel 1', { x: 100, y: 400, size: 9, font })
  teken?.(p, font)
  return pdf.save()
}

type Maat = [number, number, number, number, number, number]
type Ding = { x: number; y: number; w: number; h: number; graden: number }
let pdfjs: any = null
/** Wat pdf.js (het scherm) toont, in punten vanaf linksboven: elk beeld en elke tekst (y = de basislijn). */
async function gezien(bytes: Uint8Array): Promise<{ W: number; H: number; beelden: Ding[]; tekst: (deel: string) => Ding }> {
  zorgVoorPdfjsInNode()
  pdfjs ??= await import('pdfjs-dist/legacy/build/pdf.mjs' as string)
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(path.resolve('node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs')).href
  const taak = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, disableFontFace: true, verbosity: 0 })
  const page = await (await taak.promise).getPage(1), v = page.getViewport({ scale: 1 }), { OPS, Util } = pdfjs
  const ding = (m: Maat, w = 0, h = 0): Ding => {
    const hoeken = [[0, 0], [w, 0], [0, h], [w, h]].map(([a, b]) => [m[0] * a + m[2] * b + m[4], m[1] * a + m[3] * b + m[5]])
    const xs = hoeken.map((p) => p[0]), ys = hoeken.map((p) => p[1])
    assert.ok(m[0] * m[3] - m[1] * m[2] < 0, 'niet in spiegelbeeld')
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), graden: Math.round(Math.atan2(m[1], m[0]) * 180 / Math.PI) + 0 }
  }
  const { fnArray, argsArray } = await page.getOperatorList(), beelden: Ding[] = [], stapel: Maat[] = []
  let nu: Maat = v.transform
  fnArray.forEach((f: number, i: number) => {
    if (f === OPS.save) stapel.push(nu)
    else if (f === OPS.restore) nu = stapel.pop()!
    else if (f === OPS.transform) nu = Util.transform(nu, argsArray[i])
    else if (f === OPS.paintImageXObject) beelden.push(ding(nu, 1, 1))
  })
  const teksten = (await page.getTextContent()).items as { str: string; transform: Maat }[]
  await taak.destroy()
  return { W: v.width, H: v.height, beelden, tekst: (deel) => { const t = teksten.find((x) => x.str.includes(deel)); assert.ok(t, `“${deel}” staat op de pagina`); return ding(Util.transform(v.transform, t.transform)) } }
}
const dicht = (a: number, b: number, wat: string) => assert.ok(Math.abs(a - b) < 0.02, `${wat}: ${a.toFixed(2)} in plaats van ${b.toFixed(2)}`)

// ── De drie plaatsen die stempelen ───────────────────────────────────────────
const ZONE = { page: 1, x: 60, y: 70, w: 150, h: 60 }
const VELD = { label: 'Plaats', type: 'text', page_number: 1, x: 12, y: 30, wie: 'ons' }
const invulling = { velden: [VELD], waarden: { Plaats: 'Hasselt' } }
const png = Buffer.from(handtekening().split(',')[1], 'base64') // 80 op 22
const BASIS = 30 / 100, TOP = 11 * 0.8 // de bovenkant van een veld op 30%, de basislijn van 11 pt eronder
async function tekenlink(bron: Uint8Array): Promise<Uint8Array> {
  opslag.clear(); opslag.set('k/a.pdf', bron)
  Object.assign(tabellen, { contract_signatures: [], contracts: [{ id: 'c1', access_token: 't1', status: 'viewed', pdf_path: 'k/a.pdf', signer_name: 'Ann Test', signer_email: ['ann', 'voorbeeld.test'].join('@'), detected_fields: [{ ...VELD, wie: 'klant' }], sig_page: 1, sig_x_pct: ZONE.x, sig_y_pct: ZONE.y, sig_width: ZONE.w, sig_height: ZONE.h }] })
  const r = await POST({ headers: new Headers(), json: async () => ({ token: 't1', contract_id: 'c1', signature_data_url: handtekening(), field_values: invulling.waarden, akkoord_voorwaarden: true, akkoord_privacy: true }) })
  assert.equal(r.status, 200)
  return opslag.get(tabellen.contracts[0].signed_pdf_path)!
}
/** Waar beeld en tekst horen te staan, in punten vanaf de linkerbovenhoek van het blok. */
const STEMPELS: Record<string, { stempel: (bron: Uint8Array) => Promise<Uint8Array>; beeld: [number, number, number, number]; regel: string; onder: number }> = {
  // Het beeld past in het bovenste deel van het blok, de regels eronder.
  tegentekenen: { stempel: async (b) => (await stempelTegenhandtekening(b, png, ZONE, 'do 25 dec, 14:32', invulling)).bytes, beeld: [0, 6.75, 150, 41.25], regel: 'do 25 dec', onder: 58 },
  contractbibliotheek: { stempel: async (b) => (await stempelBlok(b, png, ZONE, ['Ann Test', 'do 25 dec, 14:32'], invulling)).bytes, beeld: [2.27, 0, 145.45, 40], regel: 'do 25 dec', onder: 58 },
  // De klant: het beeld vult het blok, de regel staat er net onder.
  tekenlink: { stempel: tekenlink, beeld: [0, 0, 150, 60], regel: 'Ondertekend door Ann Test', onder: 72 },
}

for (const [naam, s] of Object.entries(STEMPELS)) {
  test(`${naam}: rechtop op de gekozen plaats, op een gewone, gedraaide of bijgesneden pagina`, async () => {
    for (const [soort, o] of Object.entries({ 'een gewone pagina': {}, ...BLADEN })) {
      const { W, H, beelden, tekst } = await gezien(await s.stempel(await blad(o)))
      const links = ZONE.x / 100 * W, boven = ZONE.y / 100 * H
      assert.equal(beelden.length, 1)
      const [bx, by, bw, bh] = s.beeld
      for (const [wat, is, hoort] of [['x', beelden[0].x, links + bx], ['y', beelden[0].y, boven + by], ['breedte', beelden[0].w, bw], ['hoogte', beelden[0].h, bh]] as const) dicht(is, hoort, `${soort}, handtekening ${wat}`)
      const regel = tekst(s.regel), veld = tekst('Hasselt')
      dicht(regel.y, boven + s.onder, `${soort}, regel eronder`)
      assert.ok(regel.x >= links - 0.02 && regel.x < links + ZONE.w, `${soort}: de regel begint in het blok`)
      dicht(veld.x, VELD.x / 100 * W, `${soort}, veld x`)
      dicht(veld.y, BASIS * H + TOP, `${soort}, veld basislijn`)
      assert.deepEqual([beelden[0].graden, regel.graden, veld.graden], [0, 0, 0], `${soort}: rechtop`)
    }
  })
}

/** De tekenopdrachten die het stempelen toevoegde: de laatste inhoud van de pagina. */
async function opdrachten(bytes: Uint8Array): Promise<string> {
  const pdf = await PDFDocument.load(bytes), inhoud = pdf.getPages()[0].node.get(PDFName.of('Contents')) as PDFArray
  return Buffer.from(decodePDFRawStream(pdf.context.lookup(inhoud.get(inhoud.size() - 1)) as PDFRawStream).decode()).toString('latin1')
}

test('een gewone pagina: exact dezelfde tekenopdrachten als rechtstreeks op de pagina tekenen', async () => {
  const grijs = (g: number) => rgb(g, g, g), W = 595, H = 842, x = ZONE.x / 100 * W, onder = H - ZONE.y / 100 * H - ZONE.h
  const zelf = async (teken: (p: any, beeld: any, font: any) => void, fontEerst = false) => {
    const pdf = await PDFDocument.load(await blad()), p = pdf.getPages()[0]
    const eerst = fontEerst ? await pdf.embedFont(StandardFonts.Helvetica) : null
    const beeld = await pdf.embedPng(png)
    teken(p, beeld, eerst ?? await pdf.embedFont(StandardFonts.Helvetica))
    return opdrachten(await pdf.save())
  }
  const veld = (p: any, font: any) => p.drawText('Hasselt', { x: VELD.x / 100 * W, y: H - BASIS * H - TOP, size: 11, font, color: grijs(0.1) })
  const midden = (p: any, font: any, t: string, y: number) => p.drawText(t, { x: x + (ZONE.w - font.widthOfTextAtSize(t, 8)) / 2, y, size: 8, font, color: grijs(0.2) })
  assert.equal(await opdrachten(await STEMPELS.tegentekenen.stempel(await blad())), await zelf((p, beeld, font) => {
    p.drawImage(beeld, { x, y: onder + 12, width: 150, height: 41.25 })
    midden(p, font, 'do 25 dec, 14:32', onder + 2); veld(p, font)
  }))
  assert.equal(await opdrachten(await STEMPELS.contractbibliotheek.stempel(await blad())), await zelf((p, beeld, font) => {
    const bw = 80 * (40 / 22)
    p.drawImage(beeld, { x: x + (ZONE.w - bw) / 2, y: onder + 20, width: bw, height: 22 * (40 / 22) })
    midden(p, font, 'Ann Test', onder + 12); midden(p, font, 'do 25 dec, 14:32', onder + 2); veld(p, font)
  }))
  const getekend = await opdrachten(await STEMPELS.tekenlink.stempel(await blad()))
  const dag = new Date(tabellen.contracts[0].signed_at).toLocaleDateString('nl-BE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Brussels' })
  assert.equal(getekend, await zelf((p, beeld, font) => {
    veld(p, font)
    p.drawImage(beeld, { x, y: onder, width: 150, height: 60 })
    p.drawText(`Ondertekend door Ann Test · ${dag}`, { x, y: onder - 12, size: 7, font, color: grijs(0.4), maxWidth: 250 })
  }, true))
})

test('een veld dat de app op zijn invullijn zette, komt ook op een bijgesneden pagina op die lijn', async () => {
  // Een invullijn op 180 pt van links en 300 pt van onder, met "Plaats" ervoor.
  const lijn = (p: any, font: any) => { p.drawText('Plaats', { x: 90, y: 302, size: 9, font }); p.drawLine({ start: { x: 180, y: 300 }, end: { x: 400, y: 300 }, thickness: 0.6 }) }
  for (const [soort, o] of Object.entries({ gewoon: {}, bijgesneden: BLADEN.bijgesneden, verschoven: BLADEN['een blad dat niet op 0,0 begint'] })) {
    const bron = await blad(o, lijn), leeg = await gezien(bron), label = leeg.tekst('Plaats')
    const { fields: [f], uitgelijnd } = await lijnAnalyseUit(bron, { fields: [{ ...VELD, x: (label.x + 20) / leeg.W * 100, y: (label.y - 25) / leeg.H * 100, width: 150, height: 14 }], signature: null })
    assert.equal(uitgelijnd, true)
    const { tekst } = await gezien((await stempelTegenhandtekening(bron, png, ZONE, 'do 25 dec', { velden: [f], waarden: invulling.waarden })).bytes)
    const waarde = tekst('Hasselt')
    assert.ok(waarde.x - label.x >= 90 && waarde.x - label.x < 95, `${soort}: begint op de lijn (${(waarde.x - label.x).toFixed(1)})`)
    // De lijn ligt 2 pt onder de basislijn van "Plaats".
    assert.ok(waarde.y <= label.y + 2 && waarde.y > label.y - 6, `${soort}: net op de lijn (${(waarde.y - label.y).toFixed(1)})`)
  }
  // Een gedraaide pagina leest de app niet: het veld blijft waar het op het scherm stond.
  const { fields: [f] } = await lijnAnalyseUit(await blad({ draai: 90 }, lijn), { fields: [{ ...VELD, width: 150, height: 14 }], signature: null })
  assert.deepEqual([f.x, f.y], [VELD.x, VELD.y])
})
