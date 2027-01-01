// De verkoopfactuur als pdf (server-only), in de huisstijl van NextGenMedia of
// NextGenSolutions, met altijd de wettelijke gegevens van NextGen Agency BV.
//
// Opbouw zoals het voorbeeld van 5 dec 2026: een donkere kolom links (logo,
// gegevens van de BV, "Factuur" verticaal, het nummer onderaan), rechts de
// klant, de factuurgegevens, de tabel met regels, de totalen per btw-tarief,
// de QR-code om te betalen en de betalingsinstructies, en onderaan de
// opmerkingen en wettelijke vermeldingen. Alles uit `FactuurDocument`
// (lib/facturen/factuur-document.ts); hier wordt enkel getekend.

import { PDFDocument, PDFString, degrees, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from 'pdf-lib'
import QRCode from 'qrcode'
import { ngmFonts, ngmLogo, ngsFonts, ngsLogo, NGM_PDF, NGS_PDF, type NgmFonts } from '@/lib/pdf-merk'
import { eenheidTekst } from '@/lib/facturen/regels'
import {
  FACTUUR_AFZENDER, MERK_INFO, datumBe, docWoord, eenheidsprijsBe, euroBe, getalBe, onderaanTeksten, regelBedrag, type FactuurDocument,
} from '@/lib/facturen/factuur-document'
import { VOORWAARDEN_URL } from '@/lib/facturen/voorwaarden'
import { passendeTekens } from '@/lib/pdf-knip'
import { kaleLetter } from '@/lib/pdf-tekst'

const A4 = { w: 595.28, h: 841.89 }
const KOLOM = 132
const L = KOLOM + 34
const R = A4.w - 34
const BREED = R - L
const VOET = 34

type Stijl = {
  kolom: RGB; opKolom: RGB; opKolomZacht: RGB; nummer: RGB
  kop: RGB; opKop: RGB; tekst: RGB; zacht: RGB; lijn: RGB; accent: RGB
}
const STIJL: Record<FactuurDocument['merk'], Stijl> = {
  nextgenmedia: {
    kolom: NGM_PDF.woud, opKolom: NGM_PDF.kalk, opKolomZacht: NGM_PDF.mos, nummer: NGM_PDF.zonnegeel,
    kop: NGM_PDF.woud, opKop: NGM_PDF.kalk, tekst: NGM_PDF.woud, zacht: NGM_PDF.varen, lijn: NGM_PDF.lijn, accent: NGM_PDF.woud,
  },
  nextgensolutions: {
    kolom: NGS_PDF.inkt, opKolom: rgb(1, 1, 1), opKolomZacht: rgb(0.72, 0.72, 0.7), nummer: NGS_PDF.signaal,
    kop: NGS_PDF.inkt, opKop: rgb(1, 1, 1), tekst: NGS_PDF.inkt, zacht: NGS_PDF.tekst, lijn: NGS_PDF.lijn, accent: NGS_PDF.blauw,
  },
}

/** Tekens die een lettertype niet kent, worden vervangen of weggelaten (een pdf mag nooit mislukken). */
const VERVANG: Record<string, string> = { '–': '-', '—': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', '•': '-', ' ': ' ', '×': 'x' }
/** Zonder tekenlijst van het lettertype (Helvetica): enkel wat het zeker kent. */
const BUITEN = /[^\x20-\x7E\xA0-\xFF€\n]/gu
const tekstZonder = (s: string) => s.replace(BUITEN, (c) => VERVANG[c] ?? kaleLetter(c).replace(BUITEN, ''))
function maakVeilig(fonts: PDFFont[]) {
  const sets = fonts.map((f) => { try { return new Set(f.getCharacterSet()) } catch { return null } })
  return (s: string | null | undefined, f: PDFFont): string => {
    const i = fonts.indexOf(f)
    const set = i >= 0 ? sets[i] : null
    const schoon = String(s ?? '').replace(/[\r\t]+/g, ' ')
    if (!set) return tekstZonder(schoon)
    let uit = ''
    for (const c of schoon) {
      if (c === '\n') { uit += c; continue }
      const cp = c.codePointAt(0)!
      if (set.has(cp)) { uit += c; continue }
      const v = VERVANG[c] ?? kaleLetter(c)
      if (v && Array.from(v).every((x) => set.has(x.codePointAt(0)!))) uit += v
    }
    return uit
  }
}

function wikkel(font: PDFFont, tekst: string, grootte: number, breedte: number): string[] {
  const regels: string[] = []
  for (const alinea of tekst.split(/\n/)) {
    const woorden = alinea.split(/\s+/).filter(Boolean)
    if (woorden.length === 0) { regels.push(''); continue }
    let huidig = ''
    for (const woord of woorden) {
      const probeer = huidig ? `${huidig} ${woord}` : woord
      if (font.widthOfTextAtSize(probeer, grootte) <= breedte) { huidig = probeer; continue }
      if (huidig) regels.push(huidig)
      let rest = woord
      while (font.widthOfTextAtSize(rest, grootte) > breedte && rest.length > 1) {
        const n = passendeTekens(rest, (s) => font.widthOfTextAtSize(s, grootte) <= breedte)
        regels.push(rest.slice(0, n)); rest = rest.slice(n)
      }
      huidig = rest
    }
    if (huidig) regels.push(huidig)
  }
  return regels
}

export async function maakFactuurPdf(doc: FactuurDocument): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const media = doc.merk === 'nextgenmedia'
  const f: NgmFonts = media ? await ngmFonts(pdf) : await ngsFonts(pdf)
  const logo: PDFImage | null = media ? await ngmLogo(pdf, 'zonnegeel') : await ngsLogo(pdf, 'wit')
  const S = STIJL[doc.merk]
  const merk = MERK_INFO[doc.merk]
  const a = FACTUUR_AFZENDER
  const veilig = maakVeilig([f.font, f.nadruk, f.vet, f.titel, f.mono])
  const regular = f.font
  const sterk = f.nadruk

  const woordDoc = docWoord(doc)
  pdf.setTitle(`${woordDoc} ${doc.nummer}`)
  pdf.setSubject(`${woordDoc} ${doc.nummer} van ${merk.naam} (${a.vennootschap}) aan ${doc.klant.naam}`)
  pdf.setAuthor(a.vennootschap)
  pdf.setCreator('NextGen Agency')
  pdf.setProducer('NextGen Agency')
  pdf.setLanguage('nl-BE')
  // Vaste datums (de factuurdatum): dezelfde factuur geeft exact dezelfde pdf, zodat een
  // nieuwe poging bij Peppol dezelfde verzending is en nooit een tweede.
  const opDatum = new Date(`${doc.datum}T12:00:00Z`)
  pdf.setCreationDate(opDatum)
  pdf.setModificationDate(opDatum)

  const paginas: PDFPage[] = []
  const tekst = (p: PDFPage, s: string, x: number, y: number, o: { size?: number; font?: PDFFont; kleur?: RGB; rechts?: boolean } = {}) => {
    const font = o.font ?? regular, size = o.size ?? 9
    const t = veilig(s, font)
    const w = font.widthOfTextAtSize(t, size)
    p.drawText(t, { x: o.rechts ? x - w : x, y, size, font, color: o.kleur ?? S.tekst })
    return w
  }

  /** Een nieuwe pagina met de kolom links (logo, gegevens van de BV, "Factuur", nummer). */
  const nieuwePagina = (): PDFPage => {
    const p = pdf.addPage([A4.w, A4.h])
    paginas.push(p)
    p.drawRectangle({ x: 0, y: 0, width: KOLOM, height: A4.h, color: S.kolom })
    let y = A4.h - 36
    if (logo) {
      const w = KOLOM - 36
      const h = (logo.height / logo.width) * w
      p.drawImage(logo, { x: 18, y: y - h, width: w, height: h })
      y -= h + 22
    } else {
      tekst(p, merk.naam, 18, y - 14, { size: 14, font: f.vet, kleur: S.opKolom }); y -= 36
    }
    tekst(p, a.vennootschap, 18, y, { size: 8.5, font: sterk, kleur: S.opKolom }); y -= 12
    for (const r of [a.straat, `${a.postcode} ${a.gemeente}`, a.land, a.btw]) { tekst(p, r, 18, y, { size: 8.5, kleur: S.opKolom }); y -= 11.5 }
    y -= 3
    tekst(p, 'RPR Antwerpen,', 18, y, { size: 7.5, kleur: S.opKolomZacht }); y -= 10
    tekst(p, 'afdeling Hasselt', 18, y, { size: 7.5, kleur: S.opKolomZacht })
    // "Factuur" verticaal, van onder naar boven, boven het nummer.
    const woord = veilig(woordDoc, f.titel)
    const groot = 76
    p.drawText(woord, { x: 18 + groot * 0.78, y: 92, size: groot, font: f.titel, color: S.opKolom, rotate: degrees(90) })
    tekst(p, doc.nummer, 18, VOET, { size: 13, font: f.vet, kleur: S.nummer })
    return p
  }

  let p = nieuwePagina()
  let y = A4.h - 46

  // Klant (rechts uitgelijnd).
  const k = doc.klant
  tekst(p, k.naam, R, y, { size: 9.5, font: sterk, rechts: true }); y -= 13
  const klantRegels = [k.contact ? `T.a.v. ${k.contact}` : '', k.straat ?? '', [k.postcode, k.gemeente].filter(Boolean).join(' '), k.land, k.btw ?? ''].filter(Boolean)
  for (const r of klantRegels) { tekst(p, r, R, y, { size: 9, rechts: true }); y -= 12 }

  // Factuurgegevens.
  y -= 18
  const meta: [string, string][] = [
    ...(doc.credit
      ? [['Creditnotanummer', doc.nummer], ['Datum', datumBe(doc.datum)], ['Op factuur', doc.credit.nummer], ['Van', datumBe(doc.credit.datum)]] as [string, string][]
      : [['Factuurnummer', doc.nummer], ['Factuurdatum', datumBe(doc.datum)], ['Vervaldatum', datumBe(doc.vervaldatum)]] as [string, string][]),
  ]
  if (doc.bestelbon) meta.push(['Bestelbon', doc.bestelbon])
  if (doc.referentie) meta.push(['Uw referentie', doc.referentie])
  if (doc.periode) meta.push(['Periode', doc.periode])
  const waardeBreed = Math.max(78, ...meta.map(([, w]) => regular.widthOfTextAtSize(veilig(w, regular), 9)))
  for (const [l, w] of meta) {
    tekst(p, l, R - waardeBreed - 14, y, { size: 9, font: sterk, rechts: true })
    tekst(p, w, R, y, { size: 9, rechts: true })
    y -= 12.5
  }

  // Wie factureert: handelsnaam van de BV.
  y -= 22
  tekst(p, `${merk.naam}, handelsnaam van ${a.vennootschap}  |  ${merk.omschrijving}`, L, y, { size: 8.5, kleur: S.zacht })
  y -= 16
  if (doc.titel) {
    for (const r of wikkel(f.vet, veilig(doc.titel, f.vet), 11, BREED)) { tekst(p, r, L, y, { size: 11, font: f.vet }); y -= 14 }
    y -= 4
  }

  // Tabel.
  const kol = { aantal: L + BREED * 0.56, prijs: L + BREED * 0.71, btw: L + BREED * 0.79, totaal: R - 8 }
  const kop = (pg: PDFPage, yy: number) => {
    pg.drawRectangle({ x: L, y: yy - 8, width: BREED, height: 22, color: S.kop })
    tekst(pg, 'Omschrijving', L + 10, yy, { size: 8.5, font: sterk, kleur: S.opKop })
    tekst(pg, 'Aantal', kol.aantal, yy, { size: 8.5, font: sterk, kleur: S.opKop, rechts: true })
    tekst(pg, 'Prijs', kol.prijs, yy, { size: 8.5, font: sterk, kleur: S.opKop, rechts: true })
    tekst(pg, 'Btw', kol.btw, yy, { size: 8.5, font: sterk, kleur: S.opKop, rechts: true })
    tekst(pg, 'Totaal', kol.totaal, yy, { size: 8.5, font: sterk, kleur: S.opKop, rechts: true })
    return yy - 26
  }
  y = kop(p, y)
  const ONDERGRENS = 70
  const naamBreed = kol.aantal - L - 70
  for (const r of doc.regels) {
    const naam = wikkel(regular, veilig(r.artikel || r.omschrijving, regular), 9, naamBreed)
    const uitleg = r.omschrijving && r.omschrijving !== r.artikel ? wikkel(regular, veilig(r.omschrijving, regular), 8, BREED - 20) : []
    const korting = [r.korting_pct ? `${getalBe(r.korting_pct)}%` : '', r.korting_eur ? euroBe(r.korting_eur) : ''].filter(Boolean).join(' + ')
    const hoogte = naam.length * 11.5 + uitleg.length * 10 + (korting ? 10 : 0) + 8
    if (y - hoogte < ONDERGRENS) { p = nieuwePagina(); y = kop(p, A4.h - 50) }
    const aantal = ['stuk', 'forfait'].includes(r.eenheid) ? getalBe(r.aantal) : `${getalBe(r.aantal)} ${eenheidTekst(r.eenheid, r.aantal)}`
    naam.forEach((t, i) => tekst(p, t, L + 10, y - i * 11.5, { size: 9 }))
    tekst(p, aantal, kol.aantal, y, { size: 9, rechts: true })
    tekst(p, eenheidsprijsBe(r.prijs_excl), kol.prijs, y, { size: 9, rechts: true })
    tekst(p, r.btw_pct === 0 && doc.regime === 'eu_verlegd' ? 'verlegd' : `${getalBe(r.btw_pct)}%`, kol.btw, y, { size: 9, rechts: true })
    tekst(p, euroBe(regelBedrag(r)), kol.totaal, y, { size: 9, rechts: true })
    y -= naam.length * 11.5
    for (const t of uitleg) { tekst(p, t, L + 10, y + 1, { size: 8, kleur: S.zacht }); y -= 10 }
    if (korting) { tekst(p, `Korting ${korting} (zit in het totaal van deze regel)`, L + 10, y + 1, { size: 8, kleur: S.zacht }); y -= 10 }
    y -= 6
    p.drawLine({ start: { x: L, y: y + 3 }, end: { x: R, y: y + 3 }, thickness: 0.5, color: S.lijn })
    y -= 6
  }

  // Totalen.
  const t = doc.totalen
  const totaalHoogte = 20 + t.perBtw.length * 12 + 30
  if (y - totaalHoogte < ONDERGRENS) { p = nieuwePagina(); y = A4.h - 50 }
  y -= 6
  const tl = L + BREED * 0.55
  tekst(p, 'Subtotaal (excl. btw)', tl, y, { size: 9 }); tekst(p, euroBe(t.excl), R, y, { size: 9, rechts: true }); y -= 12
  for (const b of t.perBtw) {
    tekst(p, b.pct === 0 && doc.regime === 'eu_verlegd' ? `Btw verlegd op ${euroBe(b.excl)}` : `Btw ${getalBe(b.pct)}% op ${euroBe(b.excl)}`, tl, y, { size: 8, kleur: S.zacht })
    tekst(p, euroBe(b.btw), R, y, { size: 8, kleur: S.zacht, rechts: true }); y -= 12
  }
  tekst(p, doc.credit ? 'Totaal creditnota' : 'Totaal (te betalen)', tl, y, { size: 10, font: f.vet }); tekst(p, euroBe(t.incl), R, y, { size: 10, font: f.vet, rechts: true })
  p.drawLine({ start: { x: tl, y: y - 5 }, end: { x: R, y: y - 5 }, thickness: 1.6, color: S.accent })
  y -= 30

  // Onderaan: betaling, extra gegevens, opmerkingen en vermeldingen (verankerd aan de onderkant).
  const vast = onderaanTeksten(doc)
  const opm: { t: string; font: PDFFont }[] = []
  if (doc.credit?.reden) opm.push({ t: `Reden: ${doc.credit.reden}`, font: sterk })
  if (doc.opmerking) opm.push({ t: doc.opmerking, font: regular })
  opm.push({ t: vast.betaling, font: regular })
  if (vast.overgang) opm.push({ t: vast.overgang, font: regular })
  for (const v of doc.vermeldingen) opm.push({ t: v, font: sterk })
  const opmRegels = opm.map((o) => ({ font: o.font, regels: wikkel(o.font, veilig(o.t, o.font), 8, BREED) }))
  const bedrijfRegels = wikkel(regular, veilig(vast.bedrijf, regular), 8, BREED)
  const QR = 64
  const blokHoogte = (doc.credit ? 0 : QR + 26) + 16 + 12 + bedrijfRegels.length * 10 + 14 + 12 + opmRegels.reduce((n, o) => n + o.regels.length * 10 + 5, 0) + 10 + 12
  const onderTop = VOET + 22 + blokHoogte
  if (y < onderTop) { p = nieuwePagina() }
  let yb = onderTop

  // QR en betalingsinstructies.
  // Een creditnota vraagt geen betaling.
  const instr: [string, string][] = doc.credit ? [] : [['Mededeling', doc.mededeling ?? doc.nummer], ['Rekeningnummer (IBAN)', a.iban], ['BIC', a.bic]]
  const qx = R - 300
  if (doc.qr) {
    try {
      const qr = QRCode.create(doc.qr, { errorCorrectionLevel: 'M' })
      const n = qr.modules.size
      const cel = QR / n
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
        if (qr.modules.get(r, c)) p.drawRectangle({ x: qx + c * cel, y: yb - (r + 1) * cel, width: cel + 0.05, height: cel + 0.05, color: rgb(0, 0, 0) })
      }
      tekst(p, 'Scan & betaal', qx + QR / 2 - regular.widthOfTextAtSize('Scan & betaal', 7) / 2, yb - QR - 9, { size: 7, kleur: S.zacht })
      tekst(p, 'met je bankapp', qx + QR / 2 - regular.widthOfTextAtSize('met je bankapp', 7) / 2, yb - QR - 17, { size: 7, kleur: S.zacht })
    } catch { /* zonder QR-code: de instructies volstaan */ }
  }
  const ix = qx + QR + 14
  if (!doc.credit) tekst(p, 'Betalingsinstructies', R, yb - 8, { size: 9, font: f.vet, rechts: true })
  instr.forEach(([l, w], i) => {
    const yy = yb - 24 - i * 12
    tekst(p, l, ix, yy, { size: 8.5, font: sterk })
    tekst(p, w, R, yy, { size: 8.5, rechts: true })
  })
  if (!doc.credit) yb -= QR + 30

  tekst(p, 'Extra bedrijfsgegevens', L, yb, { size: 8.5, font: f.vet }); yb -= 12
  for (const r of bedrijfRegels) { tekst(p, r, L, yb, { size: 8, kleur: S.zacht }); yb -= 10 }
  yb -= 6
  tekst(p, 'Opmerking(en)', L, yb, { size: 8.5, font: f.vet }); yb -= 12
  for (const o of opmRegels) {
    for (const r of o.regels) { tekst(p, r, L, yb, { size: 8, font: o.font, kleur: o.font === sterk ? S.tekst : S.zacht }); yb -= 10 }
    yb -= 5
  }
  // Klein linkje naar de algemene voorwaarden (klikbaar in de pdf).
  const avTekst = 'Algemene voorwaarden'
  const avBreed = regular.widthOfTextAtSize(avTekst, 8)
  tekst(p, avTekst, L, yb, { size: 8, kleur: S.zacht })
  p.drawLine({ start: { x: L, y: yb - 1.2 }, end: { x: L + avBreed, y: yb - 1.2 }, thickness: 0.4, color: S.zacht })
  p.node.addAnnot(pdf.context.register(pdf.context.obj({
    Type: 'Annot', Subtype: 'Link', Rect: [L, yb - 3, L + avBreed, yb + 8], Border: [0, 0, 0],
    A: { Type: 'Action', S: 'URI', URI: PDFString.of(VOORWAARDEN_URL) },
  })))
  yb -= 12

  // Voet op elke pagina: contact en paginanummer.
  const totaal = paginas.length
  paginas.forEach((pg, i) => {
    const voet = `${a.email}     ${a.telefoon}     ${merk.website}`
    const w = regular.widthOfTextAtSize(veilig(voet, regular), 8)
    tekst(pg, voet, L + (BREED - w) / 2, VOET, { size: 8, kleur: S.zacht })
    tekst(pg, `${i + 1}/${totaal}`, R, VOET, { size: 8, kleur: S.zacht, rechts: true })
  })

  return pdf.save()
}
