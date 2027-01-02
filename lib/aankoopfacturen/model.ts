// Aankoopfacturen — pure regels (client-safe, getest in tests/aankoopfacturen.test.ts).
//
// Facturen van leveranciers komen binnen op info@nextgenmedia.be en
// invoices@nextgenmedia.be. De app haalt de pdf uit de mail, laat de AI lezen
// wat het is (leverancier, nummer, datum, vervaldatum, bedrag) en zet ze in
// één lijst. Met de knop Naar Clearfacts mailt de app de pdf naar het
// aankoopadres van Clearfacts van dat bedrijf (zie Clearfacts onderaan); zonder
// adres downloadt Bram en vinkt hij af. Vanzelf doormailen is een instelling en
// staat standaard uit. De app stuurt nooit iets naar de leverancier.
//
// Gelezen: info@nextgenmedia.be en info@nextgensolutions.be (alle mappen
// behalve Verzonden, Concepten en Prullenbak), invoices@, legal@ en gekoppelde
// Gmails. Altijd alleen-lezen: de app opent een mailbox enkel om te kijken
// (mails blijven ongelezen, niets wordt verplaatst of verwijderd) en toont
// nooit een mail, enkel de pdf van een factuur.
//
// legal@ is gevoelig (contracten, juridische stukken): daar haalt de app een
// mail enkel binnen als het onderwerp of de naam van de pdf op een factuur of
// ereloonstaat lijkt. Al de rest wordt niet geopend, gaat niet naar de AI en
// komt nergens in de app, ook niet bij Overgeslagen. Twijfel telt er niet.
//
// Twee soorten mail:
//  · aan invoices@ (eigen mailbox, of een alias die in de inbox van info@
//    belandt): elke pdf telt; zegt de AI dat het geen factuur is, dan staat
//    hij bij "Geen factuur" (nakijken kan altijd);
//  · aan info@: enkel een pdf die de AI als factuur aan ons herkent. Van de
//    rest bewaren we niets. Mails van ons eigen domein slaan we daar over.

import { isKostSoort } from './beroepskosten'

export const FACTUUR_MAILBOXEN = ['info@nextgenmedia.be', 'info@nextgensolutions.be', 'invoices@nextgenmedia.be', 'legal@nextgenmedia.be'] as const
/** Mailboxen met gevoelige mail: enkel wat er duidelijk als factuur uitziet wordt geopend. */
export const GEVOELIGE_MAILBOXEN = ['legal@nextgenmedia.be'] as const
export const INVOICES_ADRES = 'invoices@nextgenmedia.be'
/** Adressen die enkel voor facturen dienen (op elk eigen domein): elke pdf telt. */
const FACTUURADRES = /^(invoices?|facturen|factuur|facturatie)@(nextgenmedia|nextgensolutions|nextgenagency)\.be$/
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
  leverancier_btw: string | null
  /** Map in de mailbox waar de mail stond (leeg = Inbox). */
  map: string | null
  /** De AI twijfelde: nooit vanzelf naar Clearfacts. */
  twijfel: boolean
  clearfacts_status: ClearfactsStatus | null
  clearfacts_op: string | null
  clearfacts_adres: string | null
  clearfacts_fout: string | null
  clearfacts_pogingen: number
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
export const isGevoeligeMailbox = (gebruiker: string): boolean => (GEVOELIGE_MAILBOXEN as readonly string[]).includes(normEmail(gebruiker))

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
  if (FACTUURADRES.test(normEmail(mailbox))) return true
  if (ontvangers.some((o) => FACTUURADRES.test(normEmail(o)))) return true
  return /^(delivered-to|x-original-to|envelope-to|x-forwarded-to)\s*:.*\b(invoices?|facturen|factuur|facturatie)@(nextgenmedia|nextgensolutions|nextgenagency)\.be/im.test(koppen)
}

// ── Welke mappen ────────────────────────────────────────────────────────────
// Niet enkel de Inbox: een regel of een collega kan een factuurmail naar een
// map verplaatsen, en soms belandt hij in Spam. Verzonden, Concepten en de
// Prullenbak lezen we niet.

type ImapMap = { path: string; specialUse?: string; flags?: Set<string> | string[] }
const OVERSLAAN_GEBRUIK = new Set(['\\Sent', '\\Drafts', '\\Trash', '\\All', '\\Flagged', '\\Important'])
const OVERSLAAN_NAAM = /^(inbox[./])?(sent|sent items|sent messages|sent mail|verzonden|verzonden items|verzonden berichten|drafts|draft|concepten|trash|deleted|deleted items|deleted messages|prullenbak|verwijderd|verwijderde items|outbox|postvak uit|templates|sjablonen)$/i
export const MAX_MAPPEN = 150

/** Volgorde na de Inbox: eerst Spam, dan mappen die naar facturen of boekhouding klinken, dan Archief, dan de rest alfabetisch. */
function mapRang(m: ImapMap): number {
  const naam = m.path.trim()
  const laatste = naam.split(/[./]/).filter(Boolean).pop() ?? naam
  if (m.specialUse === '\\Junk' || /^(junk|spam|junk e-mail|ongewenste e-mail|bulk mail)$/i.test(laatste)) return 0
  if (/factu|invoice|boekhoud|rekening|betaling|aankoop|kosten|abonnement|bonnetje/i.test(naam)) return 1
  if (m.specialUse === '\\Archive' || /^(archive|archief|gearchiveerd)$/i.test(laatste)) return 2
  return 3
}

/** De mappen om te lezen: eerst de Inbox, dan Spam, factuurmappen en Archief, dan de rest (hoogstens MAX_MAPPEN). */
export function leesMappen(lijst: ImapMap[]): { pad: string; inbox: boolean }[] {
  const inbox = lijst.find((m) => m.specialUse === '\\Inbox')?.path ?? lijst.find((m) => m.path.toUpperCase() === 'INBOX')?.path ?? 'INBOX'
  const vlaggen = (m: ImapMap) => (m.flags instanceof Set ? [...m.flags] : Array.isArray(m.flags) ? m.flags : []).map((f) => String(f).toLowerCase())
  const rest = lijst
    .filter((m) => m.path !== inbox)
    .filter((m) => !(m.specialUse && OVERSLAAN_GEBRUIK.has(m.specialUse)))
    .filter((m) => !OVERSLAAN_NAAM.test(m.path.trim()))
    .filter((m) => !vlaggen(m).includes('\\noselect') && !vlaggen(m).includes('\\nonexistent'))
    .sort((a, b) => mapRang(a) - mapRang(b) || a.path.localeCompare(b.path))
    .map((m) => m.path)
  return [{ pad: inbox, inbox: true }, ...rest.slice(0, MAX_MAPPEN - 1).map((pad) => ({ pad, inbox: false }))]
}

/** Sleutel van de bladwijzer: de Inbox houdt het adres zelf (zoals vroeger), een andere map "adres#map". */
export const scanSleutel = (mailbox: string, pad: string, inbox: boolean): string => (inbox ? mailbox : `${mailbox}#${pad}`)

/** Leesbare naam van een map: "INBOX.Facturen" wordt "Facturen", "Junk" wordt "Spam". */
export function mapNaam(pad: string | null | undefined): string | null {
  if (!pad) return null
  const laatste = pad.split(/[./]/).filter(Boolean).pop() ?? pad
  return /^(junk|spam|junk e-mail|ongewenste e-mail|bulk mail)$/i.test(laatste) ? 'Spam' : laatste
}

/**
 * Een verkoopfactuur die de app zelf mailde (met invoices@ in bcc): van ons eigen
 * adres en met de kop X-NGM-Verkoopfactuur. Die is geen aankoop: overslaan, zonder AI.
 */
export function isEigenVerkoopfactuur(van: string | null, koppen: string): boolean {
  return isEigenAdres(van) && /^x-ngm-verkoopfactuur\s*:/im.test(koppen)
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

/** De bestandsnamen van de pdf's in een mail (uit de bodystructure, zonder de mail op te halen). */
export function pdfNamen(structuur: unknown): string[] {
  const uit: string[] = []
  const zoek = (d: Deel | undefined, diepte: number) => {
    if (!d || diepte > 8 || uit.length >= 10) return
    const naam = d.dispositionParameters?.filename ?? d.parameters?.name ?? null
    if (naam && isPdfDeel({ type: d.type, filename: naam })) uit.push(String(naam).slice(0, 200))
    for (const c of d.childNodes ?? []) zoek(c, diepte + 1)
  }
  zoek(structuur as Deel, 0)
  return uit
}

/**
 * Mag de app een mail uit een gevoelige mailbox (legal@) openen? Enkel als het
 * onderwerp of de naam van een pdf op een factuur of ereloonstaat lijkt.
 */
export const magGevoeligOpenen = (onderwerp: string | null | undefined, namen: string[]): boolean => lijktFactuurNaam(onderwerp, ...namen)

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

/**
 * Wat doen we met een pdf uit info@ of Gmail? Liever een twijfelgeval te veel
 * dan een factuur te weinig: twijfel komt bij Te verwerken (met een zin), maar
 * gaat nooit vanzelf naar Clearfacts. Al de rest komt bij Overgeslagen, zodat
 * je kan nakijken dat er niets tussen de mazen viel.
 */
export function beslisPdf(l: Lezing | null, onderwerp: string | null, bestandsnaam: string | null): { soort: 'factuur' | 'twijfel' | 'overslaan'; reden: string } {
  const naamLijkt = lijktFactuurNaam(onderwerp, bestandsnaam)
  if (!l) return naamLijkt ? { soort: 'twijfel', reden: 'De pdf kon niet gelezen worden, maar lijkt een factuur. Kijk hem na.' } : { soort: 'overslaan', reden: 'Kon niet gelezen worden en lijkt geen factuur' }
  const pct = `${Math.round(l.zekerheid * 100)}%`
  if (l.is_factuur && l.zekerheid >= 0.6) return { soort: 'factuur', reden: '' }
  if (l.is_factuur && l.zekerheid >= 0.3) return { soort: 'twijfel', reden: `De AI denkt dat dit een factuur is, maar is niet zeker (${pct}). Kijk hem na.` }
  if (!l.is_factuur && l.zekerheid < 0.6 && naamLijkt) return { soort: 'twijfel', reden: `Lijkt een factuur, maar de AI twijfelt (${pct}). Kijk hem na.` }
  return { soort: 'overslaan', reden: l.is_factuur ? `Factuur volgens de AI, maar te onzeker (${pct})` : `Geen factuur aan ons volgens de AI (${pct} zeker)` }
}

// ── Factuur in de tekst van de mail (14 dec 2026) ───────────────────────────
// Sommige leveranciers (Apple, App Store …) sturen geen pdf: de mail zelf is de
// factuur. Zo'n mail wordt een pdf (de tekst van de mail) en volgt dezelfde weg
// als een pdf-bijlage. Het origineel blijft in de mailbox.

/** bijlage_index van de pdf die we van de mailtekst maken (bijlagen zijn 0 tot 3). */
export const MAILTEKST_INDEX = 99
/** Zoveel tekens van de mail komen hoogstens in de pdf. */
export const MAILTEKST_MAX = 40_000

/** Bestandsnaam van de pdf uit de mailtekst: "Mail-Je-factuur-van-Apple.pdf". */
export function mailtekstNaam(onderwerp: string | null | undefined): string {
  return veiligeNaam(`Mail ${String(onderwerp ?? '').trim() || 'factuur'}`)
}

/**
 * Lezen we de tekst van een mail zonder pdf? Een Peppol-melding nooit: die factuur
 * komt via Peppol zelf in de boekhouding. Via invoices@ elke andere mail; elders
 * (info@, Gmail, legal@) enkel als het onderwerp op een factuur lijkt.
 */
export function tekstKandidaat(o: { via_invoices: boolean; onderwerp: string | null | undefined }): boolean {
  if (/peppol/i.test(String(o.onderwerp ?? ''))) return false
  return o.via_invoices || lijktFactuurNaam(o.onderwerp)
}

/**
 * Een mailtekst bewaren we enkel als de AI zegt dat de mail zelf een factuur aan ons is.
 * Twijfel (40 tot 60%) komt bij Te verwerken met een zin; de rest bij Overgeslagen.
 */
export function beslisMailtekst(l: Lezing | null): { soort: 'factuur' | 'twijfel' | 'overslaan'; reden: string } {
  if (!l) return { soort: 'overslaan', reden: 'De mailtekst kon niet gelezen worden' }
  const pct = `${Math.round(l.zekerheid * 100)}%`
  if (l.is_factuur && l.zekerheid >= 0.6) return { soort: 'factuur', reden: '' }
  if (l.is_factuur && l.zekerheid >= 0.4) return { soort: 'twijfel', reden: `De AI denkt dat deze mail een factuur is, maar is niet zeker (${pct}). Kijk ze na.` }
  return { soort: 'overslaan', reden: l.is_factuur ? `Mailtekst: factuur volgens de AI, maar te onzeker (${pct})` : `Mailtekst: geen factuur aan ons volgens de AI (${pct} zeker)` }
}

/**
 * De tekst van de mail netjes voor de pdf: regeleinden gelijk, geen onzichtbare
 * tekens, hoogstens één lege regel na elkaar, hoogstens vier spaties na elkaar,
 * en nooit langer dan MAILTEKST_MAX.
 */
export function mailtekstVoorPdf(tekst: string | null | undefined): string {
  const regels = String(tekst ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u200B-\u200F\u2028\u2029\u2060\uFEFF\u00AD]/g, '')
    .replace(/\u00A0/g, ' ')
    .replace(/\t/g, '    ')
    .split('\n')
    .map((r) => r.replace(/[\x00-\x1F\x7F]/g, '').replace(/\s+$/, '').replace(/^ {5,}/, '    ').replace(/ {5,}/g, '    '))
  const uit: string[] = []
  let leeg = 0
  for (const r of regels) {
    if (!r.trim()) { leeg++; if (leeg <= 1 && uit.length) uit.push(''); continue }
    leeg = 0
    uit.push(r)
  }
  while (uit.length && !uit[uit.length - 1].trim()) uit.pop()
  const s = uit.join('\n')
  return s.length > MAILTEKST_MAX ? `${s.slice(0, MAILTEKST_MAX)}\n…` : s
}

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
  return teksten.some((t) => /factu|invoice|\binv[-_ ]?\d|rekening|facture|receipt|creditnota|credit[ -]?note|kwitantie|billing|ereloon|erelonen|honorari|kostenstaat|staat van kosten|provisienota|debetnota|onkostennota|kostennota|fee note/i.test(String(t ?? '')))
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

// ── Clearfacts ──────────────────────────────────────────────────────────────
// Clearfacts geeft elke administratie een eigen mailadres voor aankopen
// (aankoop-<ondernemingsnummer>@<kantoor>.clearfacts.be). Een pdf die daar
// binnenkomt, staat in de Inbox van die administratie. De app mailt een
// factuur enkel door als zeker is voor welk bedrijf ze is, en nooit twee keer.
//
// Vanzelf enkel als:
//  · het bedrijf zeker is (btw-nummer of naam op de factuur, of zelf gekozen);
//  · er voor dat bedrijf een adres is en het doorsturen aan staat;
//  · de mail binnenkwam nadat het doorsturen aanging (oudere facturen deed je zelf);
//  · de AI niet twijfelde en de pdf leesbaar was;
//  · de leverancier geen Belgisch btw-nummer heeft, tenzij je dat aanzet:
//    Belgische leveranciers sturen sinds 2026 via Peppol, en de BV is op
//    Peppol geregistreerd in Clearfacts. Zo'n factuur nog eens mailen = dubbel.
// Met de hand ("Naar Clearfacts") kan elke factuur met een bedrijf en een adres.

// ── Geweigerde aanmelding (11 dec 2026) ─────────────────────────────────────
// Na "Aanmelden geweigerd" niet elke 10 minuten opnieuw inloggen: Level27 kan
// het adres van de app dan blokkeren, ook voor info@. Opnieuw proberen pas met
// een nieuwe versie van de app (een gewijzigd wachtwoord in Vercel vraagt altijd
// een nieuwe versie) of na zes uur.

export const WEIGERING = 'Aanmelden geweigerd'
export const WEIGERING_WACHT_MS = 6 * 3_600_000

export function wachtNaWeigering(
  rij: { fout?: string | null; laatst_gelezen_op?: string | null; geweigerd_versie?: string | null } | null | undefined,
  versie: string,
  nuMs: number,
): boolean {
  if (!rij?.fout?.startsWith(WEIGERING) || !rij.laatst_gelezen_op) return false
  if (!versie || rij.geweigerd_versie !== versie) return false
  const sinds = nuMs - Date.parse(rij.laatst_gelezen_op)
  return Number.isFinite(sinds) && sinds >= 0 && sinds < WEIGERING_WACHT_MS
}

// ── Tijd per ronde (21 dec 2026) ────────────────────────────────────────────
// De planner geeft een ronde 120 seconden (maxDuration van de route; pg_net
// wacht 115 s). Van 19 tot 21 dec 2026 liep elke ronde daarover: één mail deed
// er langer over dan een ronde, Vercel kapte de functie af en de bladwijzer van
// die map werd nooit bewaard, dus de volgende ronde begon opnieuw aan dezelfde
// mail. Nu:
//  · na `nieuwTot` begint er geen nieuwe mail meer, op `hardTot` wordt alles
//    afgebroken (IMAP dicht, AI-vraag afgebroken); de ronde eindigt altijd ruim
//    voor de limiet en de rest volgt de volgende ronde;
//  · een AI-lezing begint enkel als er nog genoeg tijd is, en mag nooit langer
//    duren dan wat er over is;
//  · de bladwijzer staat na elke mail al bewaard, en binnen een mail na elke
//    pdf (`halverwege`), zodat een afgebroken ronde nooit voortgang verliest;
//  · een pdf waarop drie rondes vastliepen, wordt zonder AI afgehandeld (zoals
//    een onleesbare pdf), en na vijf pogingen wordt de rest van de mail
//    overgeslagen: één zware mail houdt de mailbox nooit meer tegen.

/** Zoveel tijd krijgt een ronde van de planner (het werk; opruimen komt erna, het antwoord vertrekt binnen 100 s). */
export const RONDE_PLANNER_MS = 80_000
/** Zoveel tijd krijgt "Nu lezen" in de app. */
export const RONDE_KNOP_MS = 55_000
/** In de laatste 25 seconden begint er geen nieuwe mail meer. */
export const NIEUW_MARGE_MS = 25_000
/** Een AI-lezing duurt hoogstens een minuut, en begint enkel met minstens 15 seconden over. */
export const AI_MAX_MS = 60_000
export const AI_MIN_MS = 15_000
/** Een poging aan een mail telt pas als ze begon met minstens 45 seconden over (anders lag het aan de drukte van de ronde). */
export const POGING_TELT_MS = 45_000
/** Na zoveel getelde pogingen op dezelfde pdf: zonder AI afhandelen. */
export const ZONDER_AI_NA = 3
/** Na zoveel getelde pogingen: de rest van de mail overslaan. */
export const OVERSLAAN_NA = 5

export type RondeTijden = { start: number; nieuwTot: number; hardTot: number }

/** De grenzen van een ronde die nu begint en `budgetMs` mag duren. */
export function rondeTijden(start: number, budgetMs: number): RondeTijden {
  const budget = Math.max(10_000, Number.isFinite(budgetMs) ? budgetMs : RONDE_PLANNER_MS)
  return { start, nieuwTot: start + Math.max(5_000, budget - NIEUW_MARGE_MS), hardTot: start + budget }
}

/** Hoe lang een AI-lezing mag duren als ze nu begint; null = niet meer beginnen, de volgende ronde doet het. */
export function aiLimiet(nu: number, hardTot: number): number | null {
  const over = hardTot - nu - 2_000
  if (over < AI_MIN_MS) return null
  return Math.min(AI_MAX_MS, over)
}

/** Telt een poging die liep van `begonnen` tot ze op tijd botste? Enkel als ze vroeg genoeg in de ronde begon. */
export const teltAlsPoging = (begonnen: number, hardTot: number): boolean => hardTot - begonnen >= POGING_TELT_MS

/** De ronde is op (deadline): niets mis, de volgende ronde gaat verder. `zwaar` = de pdf kreeg de volle minuut en was nog niet klaar. */
export class TijdOp extends Error {
  constructor(public zwaar = false) { super('Tijd van de ronde is op') }
}

/** Voortgang binnen één mail: welke mail (`sleutel`, de uid of het Gmail-id), hoeveel pdf's al afgehandeld, hoeveel getelde pogingen op de volgende. */
export type Halverwege = { sleutel: string; klaar: number; pogingen: number }

export function leesHalverwege(v: unknown): Halverwege | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const sleutel = typeof o.sleutel === 'string' || typeof o.sleutel === 'number' ? String(o.sleutel) : ''
  const klaar = Number(o.klaar)
  const pogingen = Number(o.pogingen)
  if (!sleutel || !Number.isInteger(klaar) || klaar < 0 || !Number.isInteger(pogingen) || pogingen < 0) return null
  return { sleutel, klaar, pogingen }
}

/** Een nieuwe poging aan deze mail: zelfde mail = een poging meer op dezelfde plek, andere mail = van voor af aan. */
export function startPoging(h: Halverwege | null, sleutel: string): Halverwege {
  return h && h.sleutel === sleutel ? { ...h, pogingen: h.pogingen + 1 } : { sleutel, klaar: 0, pogingen: 1 }
}

/** Een pdf is afgehandeld: de volgende begint zonder getelde pogingen. */
export const naBijlage = (sleutel: string, klaar: number): Halverwege => ({ sleutel, klaar, pogingen: 0 })

/** De poging telde niet (storing, of te laat in de ronde begonnen): de teller terug. */
export const pogingTerug = (h: Halverwege): Halverwege => ({ ...h, pogingen: Math.max(0, h.pogingen - 1) })

export type PogingModus = 'normaal' | 'zonder_ai' | 'overslaan'

/** Hoe de volgende pdf van deze mail gelezen wordt. */
export function pogingModus(h: Halverwege): PogingModus {
  if (h.pogingen > OVERSLAAN_NA) return 'overslaan'
  if (h.pogingen > ZONDER_AI_NA) return 'zonder_ai'
  return 'normaal'
}

export const TE_ZWAAR = 'De pdf was te zwaar om vanzelf te lezen. Open hem om na te kijken.'

/** Een pdf die drie rondes liet vastlopen, zonder AI: lijkt hij een factuur, dan twijfel (nakijken), anders overslaan. */
export function beslisTeZwaar(onderwerp: string | null, bestandsnaam: string | null): { soort: 'twijfel' | 'overslaan'; reden: string } {
  return lijktFactuurNaam(onderwerp, bestandsnaam)
    ? { soort: 'twijfel', reden: 'De pdf was te zwaar om vanzelf te lezen, maar lijkt een factuur. Kijk hem na.' }
    : { soort: 'overslaan', reden: 'Te zwaar om vanzelf te lezen en lijkt geen factuur' }
}

/**
 * Volgorde van de mappen na de Inbox: wat de vorige ronde niet meer haalde
 * (of nog nooit gelezen werd) eerst, daarna de gewone volgorde. Zo komt elke
 * map aan de beurt, ook als een ronde niet tot het einde geraakt.
 * `gelezen` = laatst_gelezen_op per map; tijden binnen 5 minuten tellen als één ronde.
 */
export function mappenVolgorde<M extends { pad: string; inbox: boolean }>(mappen: M[], gelezen: Map<string, string | null>): M[] {
  const BLOK = 5 * 60_000
  const tijd = (m: M) => {
    const t = Date.parse(gelezen.get(m.pad) ?? '')
    return Number.isFinite(t) ? Math.floor(t / BLOK) : -1
  }
  const inbox = mappen.filter((m) => m.inbox)
  const rest = mappen.filter((m) => !m.inbox).map((m, i) => ({ m, i, t: tijd(m) }))
  rest.sort((a, b) => a.t - b.t || a.i - b.i)
  return [...inbox, ...rest.map((r) => r.m)]
}

export type ClearfactsStatus = 'bezig' | 'verstuurd' | 'fout'
export type ClearfactsInstelling = { adres: string | null; aan: boolean; vanaf: string | null; belgisch: boolean }
export type ClearfactsInstellingen = Record<Entiteit, ClearfactsInstelling>
export const CLEARFACTS_MAX_POGINGEN = 5
const CLEARFACTS_LEEG: ClearfactsInstelling = { adres: null, aan: false, vanaf: null, belgisch: false }

/** Enkel een adres van Clearfacts (…@….clearfacts.be): facturen gaan nooit naar een willekeurig adres. */
export function clearfactsAdres(v: unknown): string | null {
  const e = normEmail(v)
  return /^[a-z0-9][a-z0-9._+-]{0,80}@([a-z0-9-]+\.){0,3}clearfacts\.be$/.test(e) ? e : null
}

export function leesClearfacts(v: unknown): ClearfactsInstellingen {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const een = (x: unknown): ClearfactsInstelling => {
    const r = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
    const adres = clearfactsAdres(r.adres)
    const vanaf = typeof r.vanaf === 'string' && !isNaN(Date.parse(r.vanaf)) ? new Date(r.vanaf).toISOString() : null
    return { adres, aan: !!adres && r.aan === true && !!vanaf, vanaf, belgisch: r.belgisch === true }
  }
  return { bv: o.bv ? een(o.bv) : { ...CLEARFACTS_LEEG }, eenmanszaak: o.eenmanszaak ? een(o.eenmanszaak) : { ...CLEARFACTS_LEEG } }
}

/** Belgisch btw-nummer van de leverancier (BE0…, BE1…)? */
export function isBelgischeLeverancier(btw: unknown): boolean {
  const s = String(btw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  return /^BE[01]\d{9}$/.test(s)
}

type ClearfactsRij = Pick<AankoopFactuur, 'status' | 'entiteit' | 'entiteit_bron' | 'ontvangen_op' | 'twijfel' | 'lees_fout' | 'leverancier_btw' | 'clearfacts_status' | 'clearfacts_pogingen'>

/**
 * Kan deze factuur naar Clearfacts (met de hand), en gaat ze vanzelf? Met een
 * korte reden als ze niet vanzelf gaat (enkel als het iets zegt).
 */
export function clearfactsStand(f: ClearfactsRij, inst: ClearfactsInstellingen): { kan: boolean; auto: boolean; reden: string | null } {
  if (f.status !== 'te_verwerken' || f.clearfacts_status === 'verstuurd') return { kan: false, auto: false, reden: null }
  if (!f.entiteit) return { kan: false, auto: false, reden: 'Kies eerst het bedrijf' }
  const i = inst[f.entiteit]
  if (!i.adres) return { kan: false, auto: false, reden: f.entiteit === 'eenmanszaak' ? 'Nog geen Clearfacts-adres voor de eenmanszaak' : 'Nog geen Clearfacts-adres' }
  const reden = ((): string | null => {
    if (!i.aan || !i.vanaf) return null
    if (f.ontvangen_op < i.vanaf) return null
    if (f.twijfel || f.lees_fout) return 'Kijk eerst na of dit een factuur is'
    if (isBelgischeLeverancier(f.leverancier_btw) && !i.belgisch) return 'Belgische leverancier: komt normaal via Peppol in Clearfacts'
    if ((f.clearfacts_pogingen ?? 0) >= CLEARFACTS_MAX_POGINGEN) return 'Doorsturen lukte 5 keer niet'
    return ''
  })()
  const auto = reden === '' && (f.entiteit_bron === 'btw' || f.entiteit_bron === 'naam' || f.entiteit_bron === 'hand')
  return { kan: true, auto, reden: reden || null }
}

// ── Wat moet er met deze factuur gebeuren? (11 dec 2026) ────────────────────
// Het scherm deelt Te verwerken op in drie stappen, zodat meteen duidelijk is
// wat te doen. Naar Clearfacts gaat altijd met een klik van iemand (de knop);
// vanzelf doormailen is een aparte instelling en staat standaard uit.

export type VerwerkStap = 'nakijken' | 'versturen' | 'zelf'
export const VERWERK_STAPPEN: { key: VerwerkStap; titel: string; uitleg: string }[] = [
  { key: 'nakijken', titel: 'Eerst nakijken', uitleg: 'Kies voor welk bedrijf, of kijk na of het echt een factuur is.' },
  { key: 'versturen', titel: 'Klaar voor Clearfacts', uitleg: 'Kijk de pdf na en stuur hem met één klik naar Clearfacts.' },
  { key: 'zelf', titel: 'Zelf in Clearfacts zetten', uitleg: 'Voor dit bedrijf is er nog geen Clearfacts-adres. Download de pdf en vink af als hij erin staat.' },
]

type StapRij = Pick<AankoopFactuur, 'entiteit' | 'twijfel' | 'lees_fout' | 'leverancier_btw' | 'clearfacts_status' | 'clearfacts_fout'>

/**
 * In welke stap staat een factuur bij Te verwerken, met één zin uitleg (of
 * null). Twijfel en een onleesbare pdf eerst nakijken; zonder bedrijf eerst het
 * bedrijf kiezen; zonder Clearfacts-adres voor dat bedrijf zelf doen.
 */
export function verwerkStap(f: StapRij, inst: ClearfactsInstellingen): { stap: VerwerkStap; reden: string | null } {
  if (f.twijfel) return { stap: 'nakijken', reden: f.lees_fout || 'De app is niet zeker dat dit een factuur is. Kijk de pdf na.' }
  if (!f.entiteit) return { stap: 'nakijken', reden: 'Voor welk bedrijf is deze factuur? Op de factuur staat geen btw-nummer van ons.' }
  if (!inst[f.entiteit].adres) return { stap: 'zelf', reden: null }
  if (f.clearfacts_status === 'fout') return { stap: 'versturen', reden: `Doorsturen lukte niet${f.clearfacts_fout ? `: ${f.clearfacts_fout}` : ''}. Probeer opnieuw.` }
  if (isBelgischeLeverancier(f.leverancier_btw)) return { stap: 'versturen', reden: 'Belgische leverancier: die sturen meestal via Peppol, dus kijk eerst of ze al in Clearfacts staat.' }
  return { stap: 'versturen', reden: null }
}

/** Facturen per stap, in de volgorde van VERWERK_STAPPEN (de volgorde binnen een stap blijft). */
export function perStap<T extends StapRij>(lijst: T[], inst: ClearfactsInstellingen): { stap: VerwerkStap; facturen: T[] }[] {
  const groep: Record<VerwerkStap, T[]> = { nakijken: [], versturen: [], zelf: [] }
  for (const f of lijst) groep[verwerkStap(f, inst).stap].push(f)
  return VERWERK_STAPPEN.map((s) => ({ stap: s.key, facturen: groep[s.key] }))
}

/** Hoe kwam een factuur in Verwerkt? Voor de regel op de kaart. */
export function verwerktRegel(f: Pick<AankoopFactuur, 'clearfacts_status' | 'clearfacts_op' | 'clearfacts_adres' | 'verwerkt_op' | 'verwerkt_door'>): { soort: 'clearfacts' | 'zelf'; wanneer: string | null; door: string | null } {
  if (f.clearfacts_status === 'verstuurd') {
    const door = (f.verwerkt_door ?? '').replace(/\s*\(doorgemaild naar Clearfacts\)\s*$/, '').trim() || null
    return { soort: 'clearfacts', wanneer: f.clearfacts_op ?? f.verwerkt_op, door }
  }
  return { soort: 'zelf', wanneer: f.verwerkt_op, door: f.verwerkt_door }
}

/** Onderwerp en tekst van de mail naar Clearfacts (de pdf zit als bijlage bij). */
export function clearfactsMail(f: Pick<AankoopFactuur, 'leverancier' | 'factuurnummer' | 'factuurdatum' | 'bedrag_incl' | 'munt' | 'creditnota' | 'entiteit' | 'omschrijving'>): { onderwerp: string; tekst: string } {
  const soort = f.creditnota ? 'Creditnota' : 'Aankoopfactuur'
  const onderwerp = [soort, f.leverancier, f.factuurnummer].filter(Boolean).join(' ').slice(0, 200)
  const regels = [
    `${soort} voor ${entiteitLabel(f.entiteit) ?? 'ons bedrijf'}, doorgestuurd door de app van NextGen Agency.`,
    '',
    f.leverancier ? `Leverancier: ${f.leverancier}` : null,
    f.factuurnummer ? `Nummer: ${f.factuurnummer}` : null,
    f.factuurdatum ? `Datum: ${f.factuurdatum}` : null,
    f.bedrag_incl !== null && f.bedrag_incl !== undefined ? `Bedrag: ${bedragTekst(f.bedrag_incl, f.munt)}` : null,
    f.omschrijving ? `Omschrijving: ${f.omschrijving}` : null,
  ].filter((r) => r !== null)
  return { onderwerp, tekst: regels.join('\n') }
}
