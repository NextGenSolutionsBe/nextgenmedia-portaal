import 'server-only'
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import { merkFonts, MERK_ZWART } from '@/lib/pdf-merk'
import { passendeTekens } from '@/lib/pdf-knip'

// Een factuur die enkel in de tekst van een mail staat (Apple, App Store …) als
// pdf, zodat ze dezelfde weg volgt als een pdf-bijlage (lezen, Clearfacts,
// downloaden). Enkel de tekst: geen afbeeldingen of links van buiten ophalen.
// Bewust zonder ons logo: het is de factuur van de leverancier, niet de onze.

const A4 = { b: 595.28, h: 841.89 }
const MARGE = 56
const GRIJS = rgb(0.42, 0.42, 0.42)
const LIJN = rgb(0.85, 0.85, 0.85)

export type MailVoorPdf = {
  onderwerp: string | null
  van: string | null
  vanNaam: string | null
  aan: string[]
  datum: string
  tekst: string
}

/** Tekens die het lettertype kan tonen; de rest valt weg (emoji, vreemde symbolen). */
function toonbaar(s: string, eigen: boolean): string {
  return eigen
    ? s.replace(/[^\x20-\x7E -ɏḀ-ỿ‐-⁄₠-⃏℀-™]/g, '')
    : s.replace(/[^\x20-\x7E -ÿ€–—‘’‚“”„…•™]/g, '')
}

/** Eén regel in stukken die op de breedte passen (lange woorden, zoals links, worden geknipt). */
function wikkel(regel: string, font: PDFFont, grootte: number, breedte: number): string[] {
  if (!regel) return ['']
  // Nooit meer dan 400 tekens op een regel: een woord van tienduizenden tekens hoeft niet eens gemeten te worden.
  const past = (t: string) => t.length <= 400 && font.widthOfTextAtSize(t, grootte) <= breedte
  if (past(regel)) return [regel]
  // Per woord meten en optellen; de hele regel enkel als ze bijna vol is. Telkens alles opnieuw meten
  // duurde bij een mail vol losse letters een halve minuut.
  const breedtes = new Map<string, number>()
  const meet = (w: string) => {
    if (w.length > 400) return Infinity
    let b = breedtes.get(w)
    if (b === undefined) breedtes.set(w, (b = font.widthOfTextAtSize(w, grootte)))
    return b
  }
  const uit: string[] = []
  let huidig = ''
  let som = 0
  for (const woord of regel.split(/(\s+)/)) {
    if (!woord) continue
    const poging = huidig + woord
    const b = meet(woord)
    if ((poging.length <= 400 && som + b <= breedte * 0.9) || past(poging)) { huidig = poging; som += b; continue }
    if (huidig.trim()) uit.push(huidig.trimEnd())
    huidig = /^\s+$/.test(woord) ? '' : woord
    while (huidig && !past(huidig)) {
      const n = passendeTekens(huidig, past)
      uit.push(huidig.slice(0, n))
      huidig = huidig.slice(n)
    }
    som = meet(huidig)
  }
  if (huidig.trim()) uit.push(huidig.trimEnd())
  return uit.length ? uit : ['']
}

function datumTekst(iso: string): string {
  const d = new Date(iso)
  if (isNaN(d.getTime())) return iso
  return new Intl.DateTimeFormat('nl-BE', { timeZone: 'Europe/Brussels', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d)
}

export async function maakMailPdf(m: MailVoorPdf): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const f = await merkFonts(pdf)
  // Een tab wordt een spatie, anders plakt "Totaal" aan het bedrag.
  const t = (s: string) => toonbaar(s.replace(/[\r\n\t\u2028\u2029]+/g, ' '), f.eigen)
  const datum = new Date(m.datum)
  const wanneer = isNaN(datum.getTime()) ? new Date(0) : datum
  pdf.setTitle(t(m.onderwerp ?? 'Factuur uit e-mail'))
  pdf.setProducer('NextGen Agency')
  pdf.setCreator('NextGen Agency (aankoopfacturen)')
  pdf.setCreationDate(wanneer)
  pdf.setModificationDate(wanneer)

  const breedte = A4.b - 2 * MARGE
  const paginas: PDFPage[] = []
  let page = pdf.addPage([A4.b, A4.h])
  paginas.push(page)
  let y = A4.h - MARGE

  const nieuwePagina = () => {
    page = pdf.addPage([A4.b, A4.h])
    paginas.push(page)
    y = A4.h - MARGE
  }
  const schrijf = (tekst: string, o: { font: PDFFont; grootte: number; kleur?: ReturnType<typeof rgb>; x?: number; leading?: number; max?: number }) => {
    const x = o.x ?? MARGE
    const leading = o.leading ?? o.grootte * 1.4
    for (const r of wikkel(t(tekst), o.font, o.grootte, o.max ?? breedte - (x - MARGE))) {
      if (y - leading < MARGE + 20) nieuwePagina()
      y -= leading
      if (r) page.drawText(r, { x, y, size: o.grootte, font: o.font, color: o.kleur ?? MERK_ZWART })
    }
  }

  schrijf('E-MAIL ALS PDF', { font: f.mono, grootte: 8, kleur: GRIJS, leading: 10 })
  y -= 6
  schrijf(m.onderwerp?.trim() || '(zonder onderwerp)', { font: f.vet, grootte: 16, leading: 21 })
  y -= 8

  const van = [m.vanNaam?.trim(), m.van ? `<${m.van}>` : null].filter(Boolean).join(' ') || 'onbekend'
  const meta: [string, string][] = [['Van', van], ['Aan', m.aan.filter(Boolean).join(', ') || 'onbekend'], ['Datum', datumTekst(m.datum)]]
  for (const [label, waarde] of meta) {
    const voor = y
    schrijf(label.toUpperCase(), { font: f.mono, grootte: 8, kleur: GRIJS, leading: 14 })
    y = voor
    schrijf(waarde, { font: f.font, grootte: 9.5, x: MARGE + 52, leading: 14 })
  }
  y -= 10
  page.drawLine({ start: { x: MARGE, y }, end: { x: A4.b - MARGE, y }, thickness: 0.6, color: LIJN })
  y -= 6

  for (const regel of m.tekst.split('\n')) schrijf(regel, { font: f.font, grootte: 10, leading: 14 })

  const totaal = paginas.length
  paginas.forEach((p, i) => {
    const voet = t(`Gemaakt uit de mail van ${datumTekst(m.datum)}. Het origineel staat in de mailbox. Pagina ${i + 1} van ${totaal}`)
    p.drawText(voet, { x: MARGE, y: MARGE - 24, size: 7.5, font: f.font, color: GRIJS })
  })
  return pdf.save()
}
