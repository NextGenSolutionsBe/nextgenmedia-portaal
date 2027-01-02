import { PDFArray, PDFDocument, PDFName, PDFRawStream, PDFRef, decodePDFRawStream, type PDFObject } from 'pdf-lib'

/**
 * Het IP-adres uit de regel onder de handtekening halen ("Ondertekend door X ·
 * 3 december 2026 · IP: 1.2.3.4" wordt "Ondertekend door X · 3 december 2026").
 * Enkel die tekst verandert: de handtekening, de naam, de datum, ingevulde velden
 * en onze tegenhandtekening blijven exact staan. Werkt op de tekst zoals
 * app/api/sign/route.ts ze tekent (pdf-lib, Helvetica, hexstrings met Tj; een
 * lange regel kan over twee regels gesplitst zijn).
 */

const latin1 = (b: Uint8Array) => Buffer.from(b).toString('latin1')
const vanLatin1 = (s: string) => new Uint8Array(Buffer.from(s, 'latin1'))
const hexNaarTekst = (hex: string) => {
  const h = hex.replace(/\s+/g, '')
  return Buffer.from(h.length % 2 ? `${h}0` : h, 'hex').toString('latin1')
}
const tekstNaarHex = (t: string) => Buffer.from(t, 'latin1').toString('hex').toUpperCase()
const ontsnap = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const PUNT = '·'

/** Haal " · IP: <ip>" weg uit één stuk tekst. */
export function zonderIpTekst(tekst: string, ip: string): string {
  return tekst.replace(new RegExp(`\\s*${PUNT}?\\s*IP:\\s*${ontsnap(ip)}`, 'g'), '')
}

/**
 * Alle tekststukken (hex) in een contentstream aanpassen; geeft de nieuwe
 * stream en hoeveel stukken er veranderden. Ook als de regel gesplitst werd
 * ("… · IP:" | "1.2.3.4" of "… 2026 ·" | "IP: 1.2.3.4").
 */
export function zonderIpInStream(inhoud: string, ip: string): { inhoud: string; weg: number } {
  const stukken = [...inhoud.matchAll(/<([0-9A-Fa-f\s]*)>/g)].map((m) => ({ start: m.index ?? 0, eind: (m.index ?? 0) + m[0].length, tekst: hexNaarTekst(m[1]), nieuw: null as string | null }))
  const huidig = (i: number) => stukken[i].nieuw ?? stukken[i].tekst
  stukken.forEach((s, i) => {
    if (s.tekst.includes(ip) && /IP:/.test(s.tekst)) {
      const zonder = zonderIpTekst(s.tekst, ip)
      if (zonder !== s.tekst) {
        s.nieuw = zonder
        // "… 2026 ·" op de regel ervoor en enkel "IP: …" op deze regel.
        if (!zonder.trim() && i > 0 && new RegExp(`\\s*${PUNT}\\s*$`).test(huidig(i - 1))) stukken[i - 1].nieuw = huidig(i - 1).replace(new RegExp(`\\s*${PUNT}\\s*$`), '')
      }
      return
    }
    // "… · IP:" op de ene regel en het adres op de volgende.
    if (i > 0 && s.tekst.trim().startsWith(ip) && /IP:\s*$/.test(huidig(i - 1))) {
      stukken[i - 1].nieuw = huidig(i - 1).replace(new RegExp(`\\s*${PUNT}?\\s*IP:\\s*$`), '')
      s.nieuw = s.tekst.replace(ip, '').trimStart()
    }
  })
  let weg = 0
  let uit = ''
  let vanaf = 0
  for (const s of stukken) {
    if (s.nieuw === null || s.nieuw === s.tekst) continue
    weg++
    uit += `${inhoud.slice(vanaf, s.start)}<${tekstNaarHex(s.nieuw)}>`
    vanaf = s.eind
  }
  return { inhoud: weg ? uit + inhoud.slice(vanaf) : inhoud, weg }
}

/** Alle tekst uit de hexstrings van een stream, aan elkaar (om te controleren). */
function tekstVan(inhoud: string): string {
  return [...inhoud.matchAll(/<([0-9A-Fa-f\s]*)>/g)].map((m) => hexNaarTekst(m[1])).join(' ')
}

export type IpResultaat = { bytes: Uint8Array; weg: number; ipNogErin: boolean; naamErin: boolean; paginas: number }

/**
 * Het IP-adres uit elke pagina van de pdf halen. `naam` = wie tekende, om na te
 * gaan dat de regel "Ondertekend door …" er nog staat. Niets gevonden = de pdf
 * blijft byte voor byte dezelfde.
 */
export async function haalIpUitPdf(bytes: Uint8Array, ip: string, naam: string): Promise<IpResultaat> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  const ctx = doc.context
  let weg = 0
  let ipNogErin = false
  let naamErin = false
  for (const pagina of doc.getPages()) {
    const c = pagina.node.get(PDFName.of('Contents'))
    const refs: PDFRef[] = c instanceof PDFArray ? c.asArray().filter((x): x is PDFRef => x instanceof PDFRef) : c instanceof PDFRef ? [c] : []
    for (const ref of refs) {
      const stream = ctx.lookup(ref) as PDFObject
      if (!(stream instanceof PDFRawStream)) continue
      const inhoud = latin1(decodePDFRawStream(stream).decode())
      const r = zonderIpInStream(inhoud, ip)
      if (r.weg > 0) {
        weg += r.weg
        ctx.assign(ref, ctx.flateStream(vanLatin1(r.inhoud)))
      }
      const tekst = `${tekstVan(r.inhoud)} ${r.inhoud}`
      if (tekst.includes(ip)) ipNogErin = true
      if (tekst.includes(`Ondertekend door ${naam}`)) naamErin = true
    }
  }
  const uit = weg > 0 ? await doc.save({ updateFieldAppearances: false }) : bytes
  return { bytes: uit, weg, ipNogErin, naamErin, paginas: doc.getPageCount() }
}
