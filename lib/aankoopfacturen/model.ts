// Aankoopfacturen — pure regels (client-safe, getest in tests/aankoopfacturen.test.ts).
//
// Facturen van leveranciers komen binnen op info@nextgenmedia.be en
// invoices@nextgenmedia.be. De app haalt de pdf uit de mail, laat de AI lezen
// wat het is (leverancier, nummer, datum, vervaldatum, bedrag) en zet ze in
// één lijst. Bram downloadt ze, laadt ze op in Clearfacts en vinkt ze af:
// dan staan ze bij Verwerkt. De app stuurt nooit iets naar Clearfacts of naar
// de leverancier.
//
// Twee soorten mail:
//  · aan invoices@ (eigen mailbox, of een alias die in de inbox van info@
//    belandt): elke pdf telt; zegt de AI dat het geen factuur is, dan staat
//    hij bij "Geen factuur" (nakijken kan altijd);
//  · aan info@: enkel een pdf die de AI als factuur aan ons herkent. Van de
//    rest bewaren we niets. Mails van ons eigen domein slaan we daar over.

export const FACTUUR_MAILBOXEN = ['info@nextgenmedia.be', 'invoices@nextgenmedia.be'] as const
export const INVOICES_ADRES = 'invoices@nextgenmedia.be'
export const EIGEN_DOMEINEN = ['nextgenmedia.be', 'nextgensolutions.be', 'nextgenagency.be']

/** De eerste keer kijken we een maand terug. */
export const EERSTE_KEER_DAGEN = 31
export const MAX_PDF_BYTES = 15 * 1024 * 1024
export const MAX_MAIL_BYTES = 30 * 1024 * 1024
export const MAX_PDFS_PER_MAIL = 4

export type AankoopStatus = 'te_verwerken' | 'verwerkt' | 'geen_factuur'
export const STATUSSEN: { key: AankoopStatus; label: string }[] = [
  { key: 'te_verwerken', label: 'Te verwerken' },
  { key: 'verwerkt', label: 'Verwerkt' },
  { key: 'geen_factuur', label: 'Geen factuur' },
]
export const isStatus = (v: unknown): v is AankoopStatus => STATUSSEN.some((s) => s.key === v)

export type AankoopFactuur = {
  id: string
  mailbox: string
  van_email: string | null
  van_naam: string | null
  onderwerp: string | null
  ontvangen_op: string
  bestandsnaam: string
  grootte: number | null
  leverancier: string | null
  omschrijving: string | null
  factuurnummer: string | null
  factuurdatum: string | null
  vervaldatum: string | null
  bedrag_incl: number | null
  bedrag_excl: number | null
  munt: string | null
  creditnota: boolean
  al_betaald: boolean
  status: AankoopStatus
  verwerkt_op: string | null
  verwerkt_door: string | null
  gedownload_op: string | null
  lees_fout: string | null
}

const normEmail = (v: unknown): string => String(v ?? '').trim().toLowerCase()

/** Leest deze mailbox facturen? */
export const isFactuurMailbox = (gebruiker: string): boolean => (FACTUUR_MAILBOXEN as readonly string[]).includes(normEmail(gebruiker))

export const isEigenAdres = (email: unknown): boolean => {
  const e = normEmail(email)
  const domein = e.split('@')[1] ?? ''
  return !!domein && EIGEN_DOMEINEN.some((d) => domein === d || domein.endsWith(`.${d}`))
}

/**
 * Kwam deze mail via invoices@? De mailbox zelf, of invoices@ bij de
 * ontvangers of in Delivered-To / X-Original-To (een alias die in info@ landt).
 */
export function viaInvoices(mailbox: string, ontvangers: unknown[], koppen: string): boolean {
  if (normEmail(mailbox) === INVOICES_ADRES) return true
  if (ontvangers.some((o) => normEmail(o) === INVOICES_ADRES)) return true
  return /^(delivered-to|x-original-to|envelope-to|x-forwarded-to)\s*:.*invoices@nextgenmedia\.be/im.test(koppen)
}

/** Nemen we deze mail mee? Info@ zonder eigen afzenders; invoices@ alles (ook een doorgestuurde mail van ons). */
export function mailTelt(o: { via_invoices: boolean; van: string | null }): boolean {
  if (!o.van) return o.via_invoices
  return o.via_invoices || !isEigenAdres(o.van)
}

type Deel = { type?: string; disposition?: string; dispositionParameters?: Record<string, string>; parameters?: Record<string, string>; childNodes?: Deel[]; size?: number }

/** Is dit deel een pdf (type, of een bestandsnaam op .pdf bij octet-stream)? */
export function isPdfDeel(d: { type?: string; filename?: string | null }): boolean {
  const t = String(d.type ?? '').toLowerCase()
  const naam = String(d.filename ?? '').toLowerCase()
  if (t === 'application/pdf' || t === 'application/x-pdf') return true
  return naam.endsWith('.pdf') && (t === '' || t === 'application/octet-stream' || t === 'binary/octet-stream' || t === 'application/download' || t.startsWith('application/'))
}

/** Heeft de mail (volgens haar bodystructure) een pdf als bijlage? Goedkoop, zonder de mail op te halen. */
export function heeftPdf(structuur: unknown): boolean {
  const zoek = (d: Deel | undefined, diepte: number): boolean => {
    if (!d || diepte > 8) return false
    const naam = d.dispositionParameters?.filename ?? d.parameters?.name ?? null
    if (isPdfDeel({ type: d.type, filename: naam })) return true
    return (d.childNodes ?? []).some((c) => zoek(c, diepte + 1))
  }
  return zoek(structuur as Deel, 0)
}

/** Echt een pdf? (begint met %PDF, eventueel na een paar bytes rommel) */
export function lijktPdf(buf: Uint8Array): boolean {
  const n = Math.min(buf.length, 1024)
  for (let i = 0; i + 4 < n; i++) {
    if (buf[i] === 0x25 && buf[i + 1] === 0x50 && buf[i + 2] === 0x44 && buf[i + 3] === 0x46 && buf[i + 4] === 0x2d) return true
  }
  return false
}

/** Veilige bestandsnaam voor de opslag (geen mappen, geen vreemde tekens), altijd op .pdf. */
export function veiligeNaam(naam: string | null | undefined): string {
  const basis = String(naam ?? '').split(/[\\/]/).pop() ?? ''
  const zonder = basis.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/\.pdf$/i, '')
  const schoon = zonder.replace(/[^a-zA-Z0-9._ -]+/g, '-').replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 80)
  return `${schoon || 'factuur'}.pdf`
}

/** Sleutel om dezelfde factuur van dezelfde leverancier te herkennen (ook als de pdf iets anders is). */
export function factuurSleutel(leverancier: string | null, nummer: string | null): string | null {
  const l = String(leverancier ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/\b(bv|bvba|nv|vzw|srl|sprl|sa|ltd|limited|inc|llc|gmbh|bv\.|b\.v\.|n\.v\.)\b/g, '').replace(/[^a-z0-9]/g, '')
  const n = String(nummer ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
  return l.length >= 2 && n.length >= 2 ? `${l}|${n}` : null
}

/** "Vervalt over 5 dagen", "3 dagen te laat" … met een toon voor de kleur. */
export function vervalLabel(vervaldatum: string | null, vandaag: string, alBetaald = false, factuurdatum: string | null = null): { tekst: string; toon: 'rood' | 'geel' | 'grijs' | 'groen' } | null {
  if (alBetaald) return { tekst: 'Al betaald', toon: 'groen' }
  if (!vervaldatum || !/^\d{4}-\d{2}-\d{2}$/.test(vervaldatum)) return null
  // Vervalt op de factuurdatum zelf: meestal een abonnement dat met de kaart betaald is. Niet in het rood.
  if (factuurdatum && vervaldatum <= factuurdatum) return { tekst: 'Te betalen bij ontvangst', toon: 'grijs' }
  const dagen = Math.round((Date.parse(`${vervaldatum}T12:00:00Z`) - Date.parse(`${vandaag}T12:00:00Z`)) / 86_400_000)
  if (dagen < 0) return { tekst: dagen === -1 ? '1 dag te laat' : `${-dagen} dagen te laat`, toon: 'rood' }
  if (dagen === 0) return { tekst: 'Vervalt vandaag', toon: 'rood' }
  if (dagen === 1) return { tekst: 'Vervalt morgen', toon: 'geel' }
  if (dagen <= 5) return { tekst: `Vervalt over ${dagen} dagen`, toon: 'geel' }
  return { tekst: `Vervalt over ${dagen} dagen`, toon: 'grijs' }
}

/** Te verwerken: wat eerst vervalt bovenaan, zonder vervaldatum daarna, dan het nieuwste. */
export function sorteerTeVerwerken<T extends { vervaldatum: string | null; ontvangen_op: string }>(lijst: T[]): T[] {
  return [...lijst].sort((a, b) => {
    if (a.vervaldatum && b.vervaldatum && a.vervaldatum !== b.vervaldatum) return a.vervaldatum < b.vervaldatum ? -1 : 1
    if (a.vervaldatum && !b.vervaldatum) return -1
    if (!a.vervaldatum && b.vervaldatum) return 1
    return a.ontvangen_op < b.ontvangen_op ? 1 : a.ontvangen_op > b.ontvangen_op ? -1 : 0
  })
}

export type Lezing = {
  is_factuur: boolean
  leverancier: string | null
  omschrijving: string | null
  factuurnummer: string | null
  factuurdatum: string | null
  vervaldatum: string | null
  bedrag_incl: number | null
  bedrag_excl: number | null
  munt: string | null
  creditnota: boolean
  al_betaald: boolean
  zekerheid: number
}

const tekst = (v: unknown, max: number): string | null => {
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : ''
  return s ? s.slice(0, max) : null
}
const datum = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.trim() : ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  const d = new Date(`${s}T12:00:00Z`)
  return isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s || Number(s.slice(0, 4)) < 2000 || Number(s.slice(0, 4)) > 2100 ? null : s
}
const bedrag = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(/\s/g, '').replace(',', '.')) : NaN
  return Number.isFinite(n) && Math.abs(n) < 10_000_000 ? Math.round(n * 100) / 100 : null
}

/** Het antwoord van de AI nakijken: enkel geldige velden, nooit ons eigen bedrijf als leverancier. */
export function leesLezing(text: string): Lezing | null {
  const m = String(text ?? '').match(/\{[\s\S]*\}/)
  if (!m) return null
  let j: Record<string, unknown>
  try { j = JSON.parse(m[0]) } catch { return null }
  if (!j || typeof j !== 'object') return null
  let leverancier = tekst(j.leverancier, 120)
  const isFactuur = j.is_factuur === true
  // Een factuur die wij zelf uitschreven, is geen aankoopfactuur.
  const eigen = !!leverancier && /\bnext\s?gen\s?(media|solutions|agency)\b/i.test(leverancier)
  if (eigen) leverancier = null
  const zekerheid = typeof j.zekerheid === 'number' && j.zekerheid >= 0 && j.zekerheid <= 1 ? j.zekerheid : 0.5
  const fd = datum(j.factuurdatum)
  let vd = datum(j.vervaldatum)
  if (fd && vd && vd < fd) vd = null
  const munt = tekst(j.munt, 3)?.toUpperCase() ?? null
  return {
    is_factuur: isFactuur && !eigen,
    leverancier,
    omschrijving: tekst(j.omschrijving, 200),
    factuurnummer: tekst(j.factuurnummer, 60),
    factuurdatum: fd,
    vervaldatum: vd,
    bedrag_incl: bedrag(j.bedrag_incl),
    bedrag_excl: bedrag(j.bedrag_excl),
    munt: munt && /^[A-Z]{3}$/.test(munt) ? munt : null,
    creditnota: j.creditnota === true,
    al_betaald: j.al_betaald === true,
    zekerheid,
  }
}

/** Info@: enkel bewaren als de AI zeker genoeg is dat het een factuur aan ons is. */
export const bewarenUitInfo = (l: Lezing | null): boolean => !!l && l.is_factuur && l.zekerheid >= 0.6

/** Bedrag zoals op het scherm: € 1.234,50 (of USD 20,00). */
export function bedragTekst(n: number | null, munt: string | null): string | null {
  if (n === null || n === undefined) return null
  const m = munt && munt !== 'EUR' ? munt : 'EUR'
  try {
    return new Intl.NumberFormat('nl-BE', { style: 'currency', currency: m }).format(n)
  } catch {
    return `${m} ${n.toFixed(2).replace('.', ',')}`
  }
}

/** Lijkt het op een factuur (onderwerp of bestandsnaam)? Enkel gebruikt als de AI de pdf niet kon openen. */
export function lijktFactuurNaam(...teksten: (string | null | undefined)[]): boolean {
  return teksten.some((t) => /factu|invoice|\binv[-_ ]?\d|rekening|facture|receipt|creditnota|credit[ -]?note|kwitantie|billing/i.test(String(t ?? '')))
}

/** Naam bij het downloaden: "Level27 - F2026-12345.pdf", anders de naam uit de mail. */
export function downloadNaam(r: { bestandsnaam: string; leverancier: string | null; factuurnummer: string | null }): string {
  const schoon = (t: string) => t.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9 ._-]+/g, ' ').replace(/\s+/g, ' ').trim()
  const lev = schoon(r.leverancier ?? '').slice(0, 60), nr = schoon(r.factuurnummer ?? '').slice(0, 40)
  return lev && nr ? `${lev} - ${nr}.pdf` : veiligeNaam(r.bestandsnaam)
}
