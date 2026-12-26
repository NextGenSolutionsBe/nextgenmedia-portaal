import 'server-only'
import { PDFDocument, type PDFPage } from 'pdf-lib'
import { wikkel } from '@/lib/shoot-document'
import { veilig, veiligeAlineas, asciiNaamdeel } from '@/lib/shoot-document-model'
import { monoLabel, ngmFonts, ngmLogo, NGM_PDF } from '@/lib/pdf-merk'
import { datumLang, datumKort, type SparBevinding, type SparStap } from './model'

/**
 * Het sparrapport als A4-pdf in de huisstijl van NextGenMedia (lib/ngm-merk.ts):
 * kop in woud met het logo in zonnegeel, een gegevensblok, de bevindingen en
 * de volgende stappen (wat, wie, tegen wanneer). Nooit de interne notities.
 */

const A4 = { w: 595.28, h: 841.89 }
const MARGE = 48
const ONDER = 60
const TEKST = NGM_PDF.woud
const GRIJS = NGM_PDF.varen
const LIJN = NGM_PDF.lijn

export const sparrapportBestandsnaam = (r: { titel: string; klant: string | null }) =>
  `${asciiNaamdeel(r.titel, 'Sparrapport')}${r.klant ? `-${asciiNaamdeel(r.klant, 'klant')}` : ''}.pdf`

export async function maakSparrapportPdf(r: {
  titel: string; klant: string | null; sessieDag: string; door: string | null
  bevindingen: SparBevinding[]; stappen: SparStap[]
}): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const naam = veilig(r.titel) || 'Sparrapport'
  pdf.setTitle(`${naam}${r.klant ? ` ${veilig(r.klant)}` : ''}`)
  pdf.setAuthor('NextGenMedia')
  pdf.setCreator('NextGenMedia portaal')
  const { font, vet, nadruk, titel: titelFont, mono } = await ngmFonts(pdf)

  const breedte = A4.w - MARGE * 2
  let page: PDFPage = pdf.addPage([A4.w, A4.h])
  let y = A4.h - MARGE
  const nieuwePagina = () => {
    page = pdf.addPage([A4.w, A4.h])
    page.drawRectangle({ x: 0, y: A4.h - 8, width: A4.w, height: 8, color: NGM_PDF.woud })
    y = A4.h - MARGE - 6
  }
  const ruimte = (nodig: number) => { if (y - nodig < ONDER) nieuwePagina() }
  const regels = (t: string, grootte: number, b: number, f = font) => wikkel(f, veiligeAlineas(t), grootte, b)
  const kop = (titel: string, eersteBlok = 0) => {
    ruimte(40 + eersteBlok)
    y -= 10
    const t = veilig(titel)
    page.drawText(t, { x: MARGE, y: y - 12, size: 13.5, font: vet, color: TEKST })
    page.drawCircle({ x: MARGE + vet.widthOfTextAtSize(t, 13.5) + 4, y: y - 10.6, size: 2.2, color: NGM_PDF.zonnegeel })
    y -= 19
    page.drawRectangle({ x: MARGE, y, width: breedte, height: 0.8, color: LIJN })
    y -= 12
  }

  // ── Kop: een vlak in woud met het logo in zonnegeel en de titel ─────────────
  const KOP = 150
  page.drawRectangle({ x: 0, y: A4.h - KOP, width: A4.w, height: KOP, color: NGM_PDF.woud })
  const logo = await ngmLogo(pdf, 'zonnegeel')
  if (logo) { const h = 20, w = (logo.width / logo.height) * h; page.drawImage(logo, { x: MARGE, y: A4.h - 30 - h, width: w, height: h }) }
  monoLabel(page, mono, 'Sparrapport', A4.w - MARGE, A4.h - 44, 8, NGM_PDF.mos, true)
  let ty = A4.h - 88
  const titelRegels = regels(naam, 24, breedte - 10, titelFont).slice(0, 2)
  if (titelRegels.length > 1) ty += 14
  titelRegels.forEach((t, idx) => {
    page.drawText(t, { x: MARGE, y: ty, size: 24, font: titelFont, color: NGM_PDF.kalk })
    if (idx === titelRegels.length - 1) page.drawCircle({ x: MARGE + titelFont.widthOfTextAtSize(t, 24) + 6, y: ty + 2.6, size: 3.6, color: NGM_PDF.zonnegeel })
    ty -= 28
  })
  const onder = [r.klant, datumLang(r.sessieDag)].filter(Boolean).join('  ·  ')
  if (onder) page.drawText(veilig(onder), { x: MARGE, y: A4.h - KOP + 22, size: 10, font, color: NGM_PDF.mos })
  y = A4.h - KOP - 26

  // ── Gegevensblok ────────────────────────────────────────────────────────────
  const rijen: [string, string][] = [['Klant', r.klant ?? ''], ['Sessie', datumLang(r.sessieDag)]]
  if (r.door) rijen.push(['Opgemaakt door', r.door])
  const LB = 100
  const blokRijen = rijen.filter(([, w]) => w).map(([l, w]) => [l, regels(w, 10, breedte - LB - 24)] as const)
  let blok = 10
  for (const [, x] of blokRijen) blok += Math.max(1, x.length) * 14 + 4
  page.drawRectangle({ x: MARGE, y: y - blok, width: breedte, height: blok, color: NGM_PDF.kalk })
  page.drawRectangle({ x: MARGE, y: y - blok, width: 3, height: blok, color: NGM_PDF.zonnegeel })
  let ry = y - 8
  for (const [l, x] of blokRijen) {
    monoLabel(page, mono, l, MARGE + 14, ry - 9, 7.5, GRIJS)
    x.forEach((t, i) => page.drawText(t, { x: MARGE + 14 + LB, y: ry - 9 - i * 14, size: 10, font, color: TEKST }))
    ry -= Math.max(1, x.length) * 14 + 4
  }
  y -= blok + 6

  // ── Bevindingen ─────────────────────────────────────────────────────────────
  if (r.bevindingen.length) {
    const IN = 16
    const hoogte = (b: SparBevinding) => regels(b.tekst, 10.5, breedte - IN).length * 15 + 8
    kop('Bevindingen', hoogte(r.bevindingen[0]))
    for (const b of r.bevindingen) {
      const lijnen = regels(b.tekst, 10.5, breedte - IN)
      ruimte(lijnen.length * 15 + 8)
      page.drawCircle({ x: MARGE + 4, y: y - 6.5, size: 2.4, color: NGM_PDF.zonnegeel })
      lijnen.forEach((t, i) => page.drawText(t, { x: MARGE + IN, y: y - 10 - i * 15, size: 10.5, font, color: TEKST }))
      y -= lijnen.length * 15 + 8
    }
  }

  // ── Volgende stappen ────────────────────────────────────────────────────────
  if (r.stappen.length) {
    const KW = 92, KT = 72
    const wb = breedte - KW - KT - 12
    const hoogte = (s: SparStap) => regels(s.wat, 10.5, wb, nadruk).length * 14 + 12
    kop('Volgende stappen', 22 + hoogte(r.stappen[0]))
    monoLabel(page, mono, 'Wat', MARGE, y - 8, 7, GRIJS)
    monoLabel(page, mono, 'Wie', MARGE + wb + 12, y - 8, 7, GRIJS)
    monoLabel(page, mono, 'Tegen', A4.w - MARGE, y - 8, 7, GRIJS, true)
    y -= 18
    for (const s of r.stappen) {
      const lijnen = regels(s.wat, 10.5, wb, nadruk)
      const h = lijnen.length * 14 + 12
      ruimte(h)
      lijnen.forEach((t, i) => page.drawText(t, { x: MARGE, y: y - 10 - i * 14, size: 10.5, font: nadruk, color: TEKST }))
      page.drawText(s.wie === 'klant' ? 'Jullie' : 'NextGenMedia', { x: MARGE + wb + 12, y: y - 10, size: 10, font, color: TEKST })
      const tegen = s.tegen ? datumKort(s.tegen) : ''
      if (tegen) page.drawText(veilig(tegen), { x: A4.w - MARGE - font.widthOfTextAtSize(veilig(tegen), 10), y: y - 10, size: 10, font, color: TEKST })
      y -= h
      page.drawRectangle({ x: MARGE, y: y + 5, width: breedte, height: 0.6, color: LIJN })
    }
  }

  // ── Voettekst ───────────────────────────────────────────────────────────────
  const paginas = pdf.getPages()
  paginas.forEach((p, i) => {
    p.drawRectangle({ x: MARGE, y: 40, width: breedte, height: 0.8, color: LIJN })
    monoLabel(p, mono, `NextGenMedia  ·  ${naam}`, MARGE, 27, 7, GRIJS)
    monoLabel(p, mono, `${i + 1} / ${paginas.length}`, A4.w - MARGE, 27, 7, GRIJS, true)
  })
  return pdf.save()
}
