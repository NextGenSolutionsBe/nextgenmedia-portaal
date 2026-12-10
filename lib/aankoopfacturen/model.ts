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

import { isKostSoort } from './beroepskosten'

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
  entiteit: Entiteit | null
  entiteit_bron: EntiteitBron | null
  klant_naam: string | null
  klant_btw: string | null
  opgeladen_door: string | null
  kost_soort: string | null
  kost_soort_bron: string | null
  kost_uitleg: string | null
  btw_verlegd: boolean
}

// ── Voor welk bedrijf ───────────────────────────────────────────────────────
// Facturen gaan naar NextGen Agency BV of naar de eenmanszaak van Bram. Het
// btw-nummer van de klant op de factuur beslist; staat er geen, dan de naam
// (enkel als die zeker is). Anders kies je zelf.

export type Entiteit = 'bv' | 'eenmanszaak'
export type EntiteitBron = 'btw' | 'naam' | 'hand'
export const ENTITEITEN: { key: Entiteit; label: string; kort: string; btw: string; cijfers: string }[] = [
  { key: 'bv', label: 'NextGen Agency BV', kort: 'BV', btw: 'BE1044.961.303', cijfers: '1044961303' },
  { key: 'eenmanszaak', label: 'Eenmanszaak Bram', kort: 'Eenmanszaak', btw: 'BE1016.637.895', cijfers: '1016637895' },
]
export const isEntiteit = (v: unknown): v is Entiteit => v === 'bv' || v === 'eenmanszaak'
export const entiteitLabel = (e: Entiteit | null | undefined): string | null => ENTITEITEN.find((x) => x.key === e)?.label ?? null

/** Welk van onze bedrijven hoort bij dit btw- of ondernemingsnummer? (BE1044.961.303, 1044 961 303, BE 0…) */
export function entiteitVanBtw(v: unknown): Entiteit | null {
  const d = String(v ?? '').replace(/\D/g, '')
  if (!d) return null
  const tien = d.length === 9 ? `0${d}` : d
  for (const e of ENTITEITEN) if (tien === e.cijfers || (tien.length > 10 && tien.includes(e.cijfers))) return e.key
  return null
}

/** Uit de naam van de klant, enkel als die zeker is. "NextGenMedia" alleen zegt niets: beide bedrijven gebruiken die naam. */
export function entiteitVanNaam(v: unknown): Entiteit | null {
  const n = String(v ?? '').toLowerCase()
  if (/next\s?gen\s?agency/.test(n)) return 'bv'
  if (/reinquin/.test(n) && !/\b(bv|bvba|nv|srl)\b/.test(n)) return 'eenmanszaak'
  return null
}

export function bepaalEntiteit(l: { klant_btw?: string | null; klant_naam?: string | null } | null): { entiteit: Entiteit | null; bron: EntiteitBron | null } {
  if (!l) return { entiteit: null, bron: null }
  const uitBtw = entiteitVanBtw(l.klant_btw)
  if (uitBtw) return { entiteit: uitBtw, bron: 'btw' }
  const uitNaam = entiteitVanNaam(l.klant_naam)
  return uitNaam ? { entiteit: uitNaam, bron: 'naam' } : { entiteit: null, bron: null }
}

export type EntiteitFilter = 'alle' | Entiteit | 'geen'
export const isEntiteitFilter = (v: unknown): v is EntiteitFilter => v === 'alle' || v === 'geen' || isEntiteit(v)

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
  klant_naam: string | null
  klant_btw: string | null
  leverancier_btw: string | null
  kost_soort: string | null
  kost_uitleg: string | null
  btw_verlegd: boolean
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
  const klantNaam = tekst(j.klant_naam, 120)
  const klantBtw = tekst(j.klant_btw, 40)
  const levBtw = tekst(j.leverancier_btw, 40)
  // Een factuur die wij zelf uitschreven, is geen aankoopfactuur. Behalve een
  // factuur tussen onze twee bedrijven onderling: die is een aankoop voor wie ze krijgt.
  const levEnt = entiteitVanBtw(levBtw)
  const klantEnt = entiteitVanBtw(klantBtw)
  const onderling = !!levEnt && !!klantEnt && levEnt !== klantEnt
  const eigen = !onderling && ((!!leverancier && /\bnext\s?gen\s?(media|solutions|agency)\b/i.test(leverancier)) || !!levEnt)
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
    klant_naam: klantNaam,
    klant_btw: klantBtw,
    leverancier_btw: levBtw,
    kost_soort: isKostSoort(j.kost_soort) ? j.kost_soort : null,
    kost_uitleg: tekst(j.kost_uitleg, 240),
    btw_verlegd: j.btw_verlegd === true,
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

// ── Leveranciers met een facturenpagina (portaal) ───────────────────────────
// Artlist, Metricool, Supabase … zetten hun factuur soms enkel op hun website.
// De app kan daar niet inloggen. Wel: per leverancier onthouden hoe vaak er een
// factuur komt, en zeggen wanneer de volgende ontbreekt (met een link naar hun
// facturenpagina). Komt de factuur binnen via mail of opladen, dan is ze in orde.

export type Ritme = 'maand' | 'kwartaal' | 'jaar'
export const RITMES: { key: Ritme; label: string; maanden: number }[] = [
  { key: 'maand', label: 'Elke maand', maanden: 1 },
  { key: 'kwartaal', label: 'Elk kwartaal', maanden: 3 },
  { key: 'jaar', label: 'Elk jaar', maanden: 12 },
]
export const isRitme = (v: unknown): v is Ritme => RITMES.some((r) => r.key === v)

export type Portaal = { id: string; naam: string; link: string | null; ritme: Ritme; entiteit: Entiteit | null; actief: boolean }

/** Enkel een https-link (of een kaal domein, dat wordt https). Anders null. */
export function portaalLink(v: unknown): string | null {
  let s = String(v ?? '').trim()
  if (!s) return null
  if (!/^[a-z]+:\/\//i.test(s)) s = `https://${s}`
  try {
    const u = new URL(s)
    if (u.protocol !== 'https:' || !u.hostname.includes('.') || u.username || u.password) return null
    return u.toString().slice(0, 500)
  } catch { return null }
}

/** Dag optellen in maanden, met de laatste dag van de maand als die korter is (31 jan + 1 = 28 feb). */
export function plusMaanden(iso: string, n: number): string {
  const [j, m, d] = iso.slice(0, 10).split('-').map(Number)
  const doel = new Date(Date.UTC(j, m - 1 + n, 1))
  const laatste = new Date(Date.UTC(doel.getUTCFullYear(), doel.getUTCMonth() + 1, 0)).getUTCDate()
  doel.setUTCDate(Math.min(d, laatste))
  return doel.toISOString().slice(0, 10)
}

const naamKern = (v: unknown): string => String(v ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/\b(bv|bvba|nv|srl|sprl|sa|ltd|limited|inc|llc|gmbh|pbc|sl|ab|oy|corp|corporation|company|co|ireland|europe|emea|bv\.)\b/g, ' ')
  .replace(/[^a-z0-9]/g, '')

/** Hoort deze leverancier bij dit portaal? "Anthropic" ↔ "Anthropic, PBC", "Supabase" ↔ "Supabase Inc." */
export function leverancierPast(portaal: string, leverancier: string | null): boolean {
  const a = naamKern(portaal), b = naamKern(leverancier)
  if (a.length < 3 || b.length < 3) return false
  return a === b || b.includes(a) || a.includes(b)
}

const MAANDEN_KORT = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec']
export const kortDatum = (iso: string): string => `${Number(iso.slice(8, 10))} ${MAANDEN_KORT[Number(iso.slice(5, 7)) - 1] ?? ''}`

export type PortaalStand = {
  soort: 'geen' | 'ok' | 'binnenkort' | 'laat'
  laatste: string | null
  verwacht: string | null
  dagenLaat: number
  tekst: string
  toon: 'groen' | 'grijs' | 'geel' | 'rood'
}

/**
 * Stand van één portaal: de laatste factuur van die leverancier in de app
 * (factuurdatum, anders ontvangen) plus het ritme = wanneer de volgende verwacht
 * wordt. Een week na die dag nog niets = rood.
 */
export function portaalStand(p: { naam: string; ritme: Ritme }, facturen: { leverancier: string | null; factuurdatum: string | null; ontvangen_op: string }[], vandaag: string): PortaalStand {
  const datums = facturen.filter((f) => leverancierPast(p.naam, f.leverancier)).map((f) => (f.factuurdatum ?? f.ontvangen_op).slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort()
  const laatste = datums.length ? datums[datums.length - 1] : null
  if (!laatste) return { soort: 'geen', laatste: null, verwacht: null, dagenLaat: 0, tekst: 'Nog geen factuur in de app', toon: 'geel' }
  const maanden = RITMES.find((r) => r.key === p.ritme)?.maanden ?? 1
  const verwacht = plusMaanden(laatste, maanden)
  const dagen = Math.round((Date.parse(`${vandaag}T12:00:00Z`) - Date.parse(`${verwacht}T12:00:00Z`)) / 86_400_000)
  if (dagen < 0) return { soort: 'ok', laatste, verwacht, dagenLaat: 0, tekst: `In orde · laatste ${kortDatum(laatste)}, volgende rond ${kortDatum(verwacht)}`, toon: 'groen' }
  if (dagen < 7) return { soort: 'binnenkort', laatste, verwacht, dagenLaat: dagen, tekst: `Factuur van rond ${kortDatum(verwacht)} nog niet binnen`, toon: 'geel' }
  return { soort: 'laat', laatste, verwacht, dagenLaat: dagen, tekst: `Factuur van rond ${kortDatum(verwacht)} ontbreekt al ${dagen} dagen`, toon: 'rood' }
}
