import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import { controleerZone } from '@/lib/contracten/tegenhandtekening'
import type { Zone } from './model'
import { FIELD_FONT_PT, baselineFromTopPct } from '@/lib/contract-render'
import { rechtop } from '@/lib/pdf-rechtop'
import { tekstWinAnsi } from '@/lib/pdf-tekst'

/** Ingevulde velden die mee op dezelfde kopie komen (zelfde plek en grootte als bij de klantovereenkomsten). */
export type Invulling = { velden: { label: string; page_number: number; x: number; y: number }[]; waarden: Record<string, string> }

/** Hoogte (punten) per regel onder de handtekening. */
export const REGEL_HOOGTE = 10

/** Aantal pagina's en of de PDF beveiligd is (dan kan er geen handtekening op), of een fout als het geen leesbare PDF is. */
export async function pdfInfo(bytes: Uint8Array): Promise<{ paginas: number; beveiligd: boolean }> {
  const pdf = await PDFDocument.load(bytes, { ignoreEncryption: true })
  return { paginas: pdf.getPageCount(), beveiligd: pdf.isEncrypted }
}

/**
 * Een handtekening op een kopie van de PDF zetten, als één blok: bovenaan de
 * getekende handtekening, eronder de regels (naam, datum en uur). x/y in %
 * vanaf linksboven, breedte en hoogte in punten, zoals bij het tegentekenen.
 */
export async function stempelBlok(bron: Uint8Array, png: Uint8Array, zoneIn: unknown, regels: string[], invulling?: Invulling): Promise<{ bytes: Uint8Array; zone: Zone }> {
  const pdf = await PDFDocument.load(bron) // een beveiligde PDF weigert hier: de kopie zou niet meer opengaan
  const paginas = pdf.getPages()
  const zone = controleerZone(zoneIn, paginas.length)
  const pagina = rechtop(paginas[zone.page - 1])
  const { width: W, height: H } = pagina.getSize()
  const x = (zone.x / 100) * W
  const onder = H - (zone.y / 100) * H - zone.h
  const tekstHoogte = regels.length * REGEL_HOOGTE

  const beeld = await pdf.embedPng(png)
  const ruimte = Math.max(10, zone.h - tekstHoogte)
  const schaal = Math.min(zone.w / beeld.width, ruimte / beeld.height)
  const bw = beeld.width * schaal, bh = beeld.height * schaal
  pagina.drawImage(beeld, { x: x + (zone.w - bw) / 2, y: onder + tekstHoogte, width: bw, height: bh })

  const font = await pdf.embedFont(StandardFonts.Helvetica)
  regels.forEach((r, i) => {
    const t = tekstWinAnsi(r)
    let grootte = 8
    while (grootte > 5 && font.widthOfTextAtSize(t, grootte) > zone.w) grootte -= 0.5
    const tw = font.widthOfTextAtSize(t, grootte)
    const y = onder + 2 + (regels.length - 1 - i) * REGEL_HOOGTE
    pagina.drawText(t, { x: x + Math.max(0, (zone.w - tw) / 2), y, size: grootte, font, color: rgb(0.2, 0.2, 0.2) })
  })
  // De ingevulde velden: x vanaf links, de basislijn uit de bovenkant, zoals bij de klantovereenkomsten.
  for (const f of invulling?.velden ?? []) {
    const waarde = tekstWinAnsi(String(invulling!.waarden[f.label] ?? '')).slice(0, 200)
    if (!waarde) continue
    const p = rechtop(paginas[Math.max(0, Math.min(paginas.length - 1, (Number(f.page_number) || 1) - 1))])
    const { width: pw, height: ph } = p.getSize()
    p.drawText(waarde, { x: (Number(f.x) || 0) / 100 * pw, y: baselineFromTopPct(Number(f.y) || 0, ph), size: FIELD_FONT_PT, font, color: rgb(0.1, 0.1, 0.1) })
  }
  return { bytes: await pdf.save(), zone }
}
