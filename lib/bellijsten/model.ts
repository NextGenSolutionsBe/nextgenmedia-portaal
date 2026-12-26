// Verkoop: bellijsten — pure regels (client-safe), getest in tests/bellijsten.test.ts.
//
// Bouwt verder op Account-based marketing: een lead is een rij in abm_bedrijven,
// elk gesprek een notitie in abm_notities (met een uitkomst). Zo tellen de
// belletjes ook in de scorecard en de verkoopcijfers die er al waren.

import { normalizeName, websiteHost, normalizePhone } from '@/lib/sales/dedupe'
import { normalizeBtw } from '@/lib/btw'
import { ABM_KOLOMMEN, leesCsv, website as netteWebsite, belNummers, netNummer, type AbmVeld } from '@/lib/abm'

export { leesCsv }

/**
 * De nummers om te bellen. Eén nummer met schuine strepen of punten
 * ("011/22.33.44") blijft één nummer; meerdere nummers in één veld worden er
 * meerdere ("011 22 33 44 / 0470 11 22 33").
 */
export function telefoonNummers(tekst: string | null | undefined): { weergave: string; tel: string }[] {
  if (!tekst) return []
  let cijfers = tekst.replace(/[^\d+]/g, '')
  if (cijfers.startsWith('00')) cijfers = `+${cijfers.slice(2)}`
  if (/^0\d{8,9}$/.test(cijfers)) cijfers = `+32${cijfers.slice(1)}`
  if (/^32\d{8,9}$/.test(cijfers)) cijfers = `+${cijfers}`
  if (/^\+32\d{8,9}$/.test(cijfers) || (/^\+\d{8,15}$/.test(cijfers) && !/[;,|]|\s\/\s|\bof\b|\ben\b/i.test(tekst))) return [{ weergave: netNummer(cijfers), tel: cijfers }]
  return belNummers(tekst)
}

// ── Lijsten en bedrijf ──────────────────────────────────────────────────────

export type BelBedrijf = 'nextgenmedia' | 'nextgensolutions'
export const BEL_BEDRIJVEN: { key: BelBedrijf; naam: string }[] = [
  { key: 'nextgenmedia', naam: 'NextGenMedia' },
  { key: 'nextgensolutions', naam: 'NextGenSolutions' },
]
export const isBelBedrijf = (v: unknown): v is BelBedrijf => v === 'nextgenmedia' || v === 'nextgensolutions'
export const bedrijfNaam = (b: string | null | undefined) => BEL_BEDRIJVEN.find((x) => x.key === b)?.naam ?? 'Beide bedrijven'

export type BelLijst = {
  id: string; naam: string; bedrijf: BelBedrijf | null; created_by: string | null; created_at: string
}

/** Naam van een lijst nakijken. */
export function controleerLijstNaam(v: unknown): { ok: true; naam: string } | { ok: false; fout: string } {
  const naam = String(v ?? '').replace(/\s+/g, ' ').trim()
  if (naam.length < 2) return { ok: false, fout: 'Geef de lijst een naam.' }
  if (naam.length > 120) return { ok: false, fout: 'De naam is te lang (hoogstens 120 tekens).' }
  return { ok: true, naam }
}

// ── Lead en status ──────────────────────────────────────────────────────────

export type BelLead = {
  id: string; lijst_id: string | null
  naam: string; contactpersoon: string | null; functie: string | null; telefoon: string | null; email: string | null
  website: string | null; adres: string | null; gemeente: string | null; sector: string | null; btw_nummer: string | null
  notitie: string | null; extra: Record<string, string> | null; bedrijf: string | null
  geen_interesse_op: string | null; geen_interesse_door: string | null; geen_interesse_reden: string | null
  opvolgen_op: string | null; opvolgen_uur: string | null; opvolgen_notitie: string | null; opvolgen_door: string | null; opvolgen_door_id?: string | null
  terugbel_taak_id: string | null
  afspraak_op: string | null; afspraak_door: string | null; meeting_id: string | null; opdracht_id: string | null; client_id: string | null
  gebeld_aantal: number; laatst_gebeld_op: string | null; laatst_gebeld_door: string | null
  volgorde: number | null; created_at: string
  /** Mogelijke dubbels die iemand nakeek en "geen duplicaat" vond. */
  geen_dubbel?: string[] | null
  /** Gearchiveerd: staat enkel nog bij Archief, blijft bestaan en telt als duplicaat. */
  gearchiveerd_op?: string | null; gearchiveerd_door?: string | null
}

/** Te bellen, terugbellen, afspraak (of al in de Pipeline) of geen interesse (prullenmand). */
export type BelStatus = 'te_bellen' | 'terugbellen' | 'afspraak' | 'geen_interesse'

export function statusVan(l: Pick<BelLead, 'geen_interesse_op' | 'afspraak_op' | 'meeting_id' | 'opdracht_id' | 'opvolgen_op' | 'gearchiveerd_op'>): BelStatus {
  if (l.geen_interesse_op) return 'geen_interesse'
  if (l.afspraak_op || l.meeting_id || l.opdracht_id) return 'afspraak'
  if (l.opvolgen_op) return 'terugbellen'
  return 'te_bellen'
}

/** Moet deze lead nu gebeld worden? Nog niet gebeld, of terugbellen tegen vandaag of eerder. */
export function nuTeBellen(l: Parameters<typeof statusVan>[0], vandaag: string): boolean {
  if (l.gearchiveerd_op) return false
  const s = statusVan(l)
  if (s === 'te_bellen') return true
  return s === 'terugbellen' && !!l.opvolgen_op && l.opvolgen_op <= vandaag
}

export type BelFilter = 'te_bellen' | 'terugbellen' | 'afspraak' | 'alles' | 'prullenmand' | 'archief'
export const FILTERS: { key: BelFilter; label: string }[] = [
  { key: 'te_bellen', label: 'Te bellen' },
  { key: 'terugbellen', label: 'Terugbellen' },
  { key: 'afspraak', label: 'Afspraak' },
  { key: 'alles', label: 'Alles' },
  { key: 'prullenmand', label: 'Prullenmand' },
  { key: 'archief', label: 'Archief' },
]

export function pastInFilter(l: Parameters<typeof statusVan>[0], f: BelFilter, vandaag: string): boolean {
  // Gearchiveerd staat enkel bij Archief.
  if (f === 'archief') return !!l.gearchiveerd_op
  if (l.gearchiveerd_op) return false
  const s = statusVan(l)
  if (f === 'prullenmand') return s === 'geen_interesse'
  if (f === 'alles') return s !== 'geen_interesse'
  if (f === 'te_bellen') return nuTeBellen(l, vandaag)
  return s === f
}

/** Volgorde in de lijst: wat vandaag teruggebeld moet worden eerst, dan in de volgorde van het bestand. */
export function sorteer<T extends Pick<BelLead, 'opvolgen_op' | 'opvolgen_uur' | 'volgorde' | 'created_at'> & Parameters<typeof statusVan>[0]>(lijst: T[], f: BelFilter, vandaag: string): T[] {
  const terug = (l: T) => statusVan(l) === 'terugbellen' && !!l.opvolgen_op && l.opvolgen_op <= vandaag
  const moment = (l: T) => `${l.opvolgen_op ?? '9999-99-99'} ${l.opvolgen_uur ?? '99:99'}`
  const vast = (a: T, b: T) => (a.volgorde ?? 1e9) - (b.volgorde ?? 1e9) || a.created_at.localeCompare(b.created_at)
  return [...lijst].sort((a, b) => {
    if (f === 'terugbellen') return moment(a).localeCompare(moment(b)) || vast(a, b)
    if (f === 'te_bellen') {
      const ta = terug(a), tb = terug(b)
      if (ta !== tb) return ta ? -1 : 1
      if (ta && tb) return moment(a).localeCompare(moment(b)) || vast(a, b)
    }
    return vast(a, b)
  })
}

const dagVerschil = (a: string, b: string) => Math.round((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86_400_000)
const korteDag = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('nl-BE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace('.', '')

/** "Terugbellen vandaag 14:00", "Terugbellen morgen", "2 dagen te laat". */
export function terugbelLabel(datum: string | null | undefined, uur: string | null | undefined, vandaag: string): { tekst: string; toon: 'laat' | 'vandaag' | 'later' } | null {
  if (!datum || !/^\d{4}-\d{2}-\d{2}$/.test(datum)) return null
  const n = dagVerschil(datum, vandaag)
  const om = uur && /^\d{2}:\d{2}$/.test(uur) ? ` ${uur}` : ''
  if (n < 0) return { tekst: n === -1 ? 'Terugbellen: 1 dag te laat' : `Terugbellen: ${-n} dagen te laat`, toon: 'laat' }
  if (n === 0) return { tekst: `Terugbellen vandaag${om}`, toon: 'vandaag' }
  if (n === 1) return { tekst: `Terugbellen morgen${om}`, toon: 'later' }
  return { tekst: `Terugbellen ${korteDag(datum)}${om}`, toon: 'later' }
}

/** Uur van terugbellen nakijken: leeg of UU:MM. */
export function leesUur(v: unknown): string | null | false {
  const s = String(v ?? '').trim()
  if (!s) return null
  const m = s.match(/^(\d{1,2})[:.uh](\d{2})$/i) ?? s.match(/^(\d{1,2})u?$/i)
  if (!m) return false
  const u = Number(m[1]), mi = Number(m[2] ?? 0)
  if (u > 23 || mi > 59) return false
  return `${String(u).padStart(2, '0')}:${String(mi).padStart(2, '0')}`
}

export const isDag = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`))

// ── Uitkomsten van een belletje ─────────────────────────────────────────────

/** Wat er uit een belletje kwam. Niet opgenomen laat de lead in de lijst staan. */
export type BelUitkomst = 'niet_opgenomen' | 'geen_interesse' | 'terugbellen' | 'afspraak'
export const UITKOMST_LABEL: Record<string, string> = {
  niet_opgenomen: 'Niet opgenomen', geen_interesse: 'Geen interesse', terugbellen: 'Later terugbellen', afspraak: 'Afspraak',
  voicemail: 'Voicemail ingesproken', gesproken: 'Gesproken', interesse: 'Interesse',
}
/** Gesprekken = de lead nam op (alles behalve niet opgenomen of voicemail). */
export const isGesprek = (u: string | null | undefined) => !!u && u !== 'niet_opgenomen' && u !== 'voicemail'

// ── Importeren (csv of Excel) ───────────────────────────────────────────────

export type BelVeld = AbmVeld | 'adres' | 'postcode' | 'status' | 'gebeld_op' | 'terugbellen_op' | 'door'
/** Kolom van het bestand → veld, "extra" (bewaard bij de lead) of "negeer". */
export type KolomKeuze = BelVeld | 'extra' | 'negeer'

export const BEL_KOLOMMEN: { veld: BelVeld; kop: string; namen: string[] }[] = [
  ...ABM_KOLOMMEN.map((c) => ({
    veld: c.veld as BelVeld, kop: c.veld === 'contactpersoon' ? 'Verantwoordelijke' : c.kop,
    namen: c.veld === 'contactpersoon' ? [...c.namen, 'verantwoordelijke', 'contactnaam', 'voornaam en naam', 'eigenaar', 'ceo']
      : c.veld === 'telefoon' ? [...c.namen, 'telefoonnr', 'telnr', 'gsmnummer', 'mobile', 'telephone']
      : c.veld === 'website' ? [...c.namen, 'webadres', 'domein', 'domain', 'homepage']
      : c.veld === 'gemeente' ? [...c.namen, 'stad/gemeente', 'regio', 'town']
      : c.namen,
  })),
  { veld: 'adres', kop: 'Adres', namen: ['adres', 'straat', 'straatnaam', 'straat en nummer', 'address', 'street', 'vestigingsadres'] },
  { veld: 'postcode', kop: 'Postcode', namen: ['postcode', 'post', 'zip', 'zipcode', 'postnummer'] },
  // Wat er al gebeurde (bestaande lijsten importeren): de uitkomst, wanneer en door wie.
  { veld: 'status', kop: 'Status (geen interesse, terugbellen, afspraak …)', namen: ['status', 'uitkomst', 'resultaat', 'stand', 'fase', 'result', 'outcome', 'callstatus', 'belstatus', 'stage'] },
  { veld: 'gebeld_op', kop: 'Gebeld op', namen: ['gebeld op', 'datum gebeld', 'laatst gebeld', 'belddatum', 'datum', 'date', 'call date', 'gebeld', 'datum contact', 'laatste contact', 'afspraak op', 'datum afspraak'] },
  { veld: 'terugbellen_op', kop: 'Terugbellen op', namen: ['terugbellen op', 'terugbeldatum', 'datum terugbellen', 'terugbellen', 'opvolgdatum', 'opvolgen op', 'callback', 'callback date', 'herbellen op', 'volgende actie'] },
  { veld: 'door', kop: 'Gebeld door', namen: ['gebeld door', 'door', 'wie', 'setter', 'beller', 'caller', 'sales', 'medewerker', 'eigenaar lead', 'owner'] },
]

const kopSleutel = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '')

/** Welke kolom hoort bij welk veld? Onbekende kolommen worden "extra" (ze blijven bewaard bij de lead). */
export function koppelKolommen(koppen: string[]): KolomKeuze[] {
  const gebruikt = new Set<BelVeld>()
  return koppen.map((k) => {
    const s = kopSleutel(k)
    if (!s) return 'negeer'
    const hit = BEL_KOLOMMEN.find((c) => !gebruikt.has(c.veld) && (c.namen.some((n) => kopSleutel(n) === s) || kopSleutel(c.kop) === s))
    if (!hit) return 'extra'
    gebruikt.add(hit.veld)
    return hit.veld
  })
}

export type NieuweLead = {
  naam: string; contactpersoon: string | null; functie: string | null; telefoon: string | null; email: string | null
  website: string | null; adres: string | null; gemeente: string | null; sector: string | null; btw_nummer: string | null
  notitie: string | null; extra: Record<string, string> | null
  /** Vaste sleutel van deze rij bij het importeren: nog eens sturen na een fout voegt ze geen tweede keer toe. */
  sleutel?: string
  /** Bij het importeren als "geen duplicaat" nagekeken. */
  geen_dubbel?: string[]
  /** Bij het importeren van een bestaande lijst: wat er al gebeurde. */
  uitkomst?: BelUitkomst | null
  /** De status zoals hij in het bestand stond. */
  status?: string | null
  gebeld_op?: string | null
  terugbellen_op?: string | null
  door?: string | null
}

const netjes = (v: unknown, max: number): string | null => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
  return s || null
}
const geldigeMail = (v: string | null) => (v && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? v : null)

/** Eén rij van het bestand naar een lead. Zonder bedrijfsnaam: null (overgeslagen). */
export function leadUitRij(rij: string[], koppen: string[], keuze: KolomKeuze[]): NieuweLead | null {
  const v: Partial<Record<BelVeld, string>> = {}
  const extra: Record<string, string> = {}
  keuze.forEach((k, i) => {
    const waarde = String(rij[i] ?? '').trim()
    if (!waarde || k === 'negeer') return
    if (k === 'extra') {
      const kop = String(koppen[i] ?? '').trim().slice(0, 60) || `Kolom ${i + 1}`
      if (Object.keys(extra).length < 30) extra[kop] = waarde.slice(0, 500)
      return
    }
    v[k] = v[k] ? `${v[k]} ${waarde}` : waarde
  })
  const naam = netjes(v.naam, 160)
  if (!naam || naam.length < 2) return null
  const email = geldigeMail(netjes(v.email, 200)?.toLowerCase() ?? null)
  const btw = netjes(v.btw_nummer, 40)
  const gemeente = netjes([v.postcode, v.gemeente].filter(Boolean).join(' '), 120)
  // Een status die we niet kennen gaat niet verloren: die blijft bij de overige gegevens.
  const statusTekst = netjes(v.status, 120)
  const uitkomst = statusTekst ? leesUitkomst(statusTekst) : null
  if (statusTekst && uitkomst === 'onbekend' && Object.keys(extra).length < 30) extra.Status = statusTekst
  return {
    naam,
    contactpersoon: netjes(v.contactpersoon, 120),
    functie: netjes(v.functie, 80),
    telefoon: netjes(v.telefoon, 60),
    email,
    website: netteWebsite(v.website),
    adres: netjes(v.adres, 200),
    gemeente,
    sector: netjes(v.sector, 80),
    btw_nummer: btw ? (normalizeBtw(btw) || btw) : null,
    notitie: netjes(v.notitie, 2000),
    extra: Object.keys(extra).length ? extra : null,
    ...(statusTekst || v.gebeld_op || v.terugbellen_op || v.door ? {
      uitkomst: uitkomst === 'onbekend' ? null : uitkomst, status: statusTekst,
      gebeld_op: leesDatum(v.gebeld_op), terugbellen_op: leesDatum(v.terugbellen_op), door: netjes(v.door, 120),
    } : {}),
  }
}

/** Een tabel (eerste rij = koppen) naar leads. */
export function leadsUitTabel(tabel: string[][], keuze?: KolomKeuze[]): { leads: NieuweLead[]; overgeslagen: number; koppen: string[]; keuze: KolomKeuze[] } {
  if (!tabel.length) return { leads: [], overgeslagen: 0, koppen: [], keuze: [] }
  const koppen = tabel[0].map((k) => String(k ?? '').trim())
  const k = keuze && keuze.length === koppen.length ? keuze : koppelKolommen(koppen)
  const leads: NieuweLead[] = []
  let overgeslagen = 0
  for (const r of tabel.slice(1)) {
    const l = leadUitRij(r, koppen, k)
    if (l) leads.push(l); else overgeslagen++
  }
  return { leads, overgeslagen, koppen, keuze: k }
}

/** Een lead die van de browser komt nakijken (import of aanpassen). */
export function controleerLead(b: Record<string, unknown>): NieuweLead | null {
  const naam = netjes(b.naam, 160)
  if (!naam || naam.length < 2) return null
  const extra = b.extra && typeof b.extra === 'object' && !Array.isArray(b.extra)
    ? Object.fromEntries(Object.entries(b.extra as Record<string, unknown>).slice(0, 30).map(([k, w]) => [String(k).slice(0, 60), String(w ?? '').slice(0, 500)]).filter(([, w]) => w))
    : null
  const btw = netjes(b.btw_nummer, 40)
  return {
    naam,
    contactpersoon: netjes(b.contactpersoon, 120), functie: netjes(b.functie, 80), telefoon: netjes(b.telefoon, 60),
    email: geldigeMail(netjes(b.email, 200)?.toLowerCase() ?? null), website: netteWebsite(b.website),
    adres: netjes(b.adres, 200), gemeente: netjes(b.gemeente, 120), sector: netjes(b.sector, 80),
    btw_nummer: btw ? (normalizeBtw(btw) || btw) : null, notitie: netjes(b.notitie, 2000),
    extra: extra && Object.keys(extra).length ? extra : null,
    ...(typeof b.sleutel === 'string' && b.sleutel ? { sleutel: b.sleutel.slice(0, 80) } : {}),
    ...(Array.isArray(b.geen_dubbel) ? { geen_dubbel: b.geen_dubbel.filter(isDubbelRef).slice(0, 20) } : {}),
    ...(b.uitkomst !== undefined || b.gebeld_op || b.terugbellen_op || b.door ? {
      uitkomst: isBelUitkomst(b.uitkomst) ? b.uitkomst : null, status: netjes(b.status, 120),
      gebeld_op: isDag(b.gebeld_op) ? b.gebeld_op : null,
      terugbellen_op: isDag(b.terugbellen_op) ? b.terugbellen_op : null,
      door: netjes(b.door, 120),
    } : {}),
  }
}

// ── Status en datums uit een bestaande lijst ────────────────────────────────

export const isBelUitkomst = (v: unknown): v is BelUitkomst => v === 'niet_opgenomen' || v === 'geen_interesse' || v === 'terugbellen' || v === 'afspraak'

const zonderAccent = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim()

/**
 * De status uit een bestaande lijst: niet opgenomen, geen interesse, later
 * terugbellen of afspraak; leeg of "te bellen" = nog te bellen (null);
 * iets anders = onbekend (blijft te bellen, de tekst blijft bewaard).
 */
export function leesUitkomst(tekst: string | null | undefined): BelUitkomst | null | 'onbekend' {
  const t = zonderAccent(String(tekst ?? ''))
  if (!t || /^(-|x|nvt|n\/a|nieuw|new|open|todo|to do|te bellen|nog te bellen|nog niet gebeld|niet gebeld|bellen|to call)$/.test(t)) return null
  if (/niet (op)?genomen|geen gehoor|geen antwoord|neemt niet op|nam niet op|no answer|not reached|onbereikbaar|voicemail|antwoordapparaat|ingesproken|bezet/.test(t)) return 'niet_opgenomen'
  if (/geen interesse|geen intresse|niet geinteresseerd|niet interessant|geen afspraak|geen meeting|geen budget|geen nood|geen behoefte|not interested|afgewezen|weigert|verloren|lost|\bnee\b|\bneen\b|\bno\b|niet meer bellen|niet bellen|al een bureau|heeft al/.test(t)) return 'geen_interesse'
  if (/afspraak|meeting|appointment|ingepland|demo|kennismaking|booked|gepland/.test(t)) return 'afspraak'
  if (/terug ?bel|call ?back|later|opvolg|follow ?up|herbel|nog eens bellen|opnieuw bellen|interesse|geinteresseerd|interested|offerte|mail sturen|info sturen|stuur info/.test(t)) return 'terugbellen'
  return 'onbekend'
}

const MAAND_NAMEN: Record<string, number> = {
  jan: 1, januari: 1, january: 1, feb: 2, februari: 2, february: 2, mrt: 3, maa: 3, maart: 3, mar: 3, march: 3, apr: 4, april: 4,
  mei: 5, may: 5, jun: 6, juni: 6, june: 6, jul: 7, juli: 7, july: 7, aug: 8, augustus: 8, august: 8, sep: 9, sept: 9, september: 9,
  okt: 10, oct: 10, oktober: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
}

/** Een datum zoals hij in Excel of een csv staat, als JJJJ-MM-DD (of null). */
export function leesDatum(v: unknown): string | null {
  const t = zonderAccent(String(v ?? '')).replace(/[,]/g, ' ')
  if (!t) return null
  const geldig = (j: number, m: number, d: number) => {
    if (j < 100) j += 2000
    if (j < 2000 || j > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null
    const x = new Date(Date.UTC(j, m - 1, d))
    return x.getUTCMonth() === m - 1 ? `${j}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null
  }
  let m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
  if (m) return geldig(+m[1], +m[2], +m[3])
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/)
  if (m) return geldig(+m[3], +m[2], +m[1])
  m = t.match(/^(?:[a-z]+ )?(\d{1,2})\.? ([a-z]+)\.? (\d{2,4})/)
  if (m && MAAND_NAMEN[m[2]]) return geldig(+m[3], MAAND_NAMEN[m[2]], +m[1])
  // Een datum als getal uit Excel (dagen sinds 30 dec 1899).
  if (/^\d{5}(\.\d+)?$/.test(t)) {
    const n = Math.floor(Number(t))
    if (n > 36000 && n < 73000) return new Date(Date.UTC(1899, 11, 30) + n * 86_400_000).toISOString().slice(0, 10)
  }
  return null
}

/** Het voorbeeldbestand (csv met puntkomma, opent zo in Excel). */
export function voorbeeldBestand(): string {
  const kop = ['Bedrijfsnaam', 'Verantwoordelijke', 'Functie', 'Telefoon', 'E-mail', 'Website', 'Adres', 'Postcode', 'Gemeente', 'Sector', 'Notitie', 'Status', 'Gebeld op', 'Terugbellen op', 'Gebeld door']
  const rij = ['Verzekeringen Peeters BV', 'Jan Peeters', 'Zaakvoerder', '011 22 33 44', 'info@peetersverzekeringen.be', 'peetersverzekeringen.be', 'Kempische Steenweg 10', '3500', 'Hasselt', 'Verzekeringen', '', '', '', '', '']
  const gebeld = ['Bakkerij Janssens', 'An Janssens', 'Zaakvoerder', '011 55 66 77', '', 'bakkerijjanssens.be', 'Markt 3', '3500', 'Hasselt', 'Bakkerij', 'Wil een voorstel na de zomer', 'Later terugbellen', '10/12/2026', '05/01/2027', 'Marco']
  return `﻿${kop.join(';')}\n${rij.join(';')}\n${gebeld.join(';')}\n`
}

// ── Dubbels ─────────────────────────────────────────────────────────────────

export type Sleutels = { naam: string | null; web: string | null; tel: string | null; mail: string | null; btw: string | null }

// Hosts waar veel bedrijven een pagina hebben: daar telt het pad (facebook.com/bakkerijpeeters).
const GEDEELDE_HOSTS = new Set(['facebook.com', 'm.facebook.com', 'fb.com', 'instagram.com', 'linkedin.com', 'be.linkedin.com', 'nl.linkedin.com',
  'x.com', 'twitter.com', 'tiktok.com', 'youtube.com', 'google.com', 'maps.google.com', 'goo.gl', 'g.page', 'linktr.ee', 'business.site', 'sites.google.com'])

export function webSleutel(w: string | null | undefined): string | null {
  const host = websiteHost(w)
  if (!host) return null
  if (!GEDEELDE_HOSTS.has(host)) return host
  try {
    const raw = String(w ?? '').trim()
    const pad = new URL(raw.includes('://') ? raw : `https://${raw}`).pathname.split('/').filter(Boolean).slice(0, 2).join('/').toLowerCase()
    return pad ? `${host}/${pad}` : null
  } catch { return null }
}

export function naamSleutel(n: string | null | undefined): string | null {
  const s = normalizeName(String(n ?? ''))
  return s.length >= 3 ? s : null
}

/** Het eerste nummer, enkel de cijfers zonder landcode. */
export function telSleutel(t: string | null | undefined): string | null {
  const eerste = telefoonNummers(t)[0]?.tel ?? t
  const d = normalizePhone(eerste)
  return d.length >= 8 ? d : null
}

export function mailSleutel(m: string | null | undefined): string | null {
  const s = String(m ?? '').trim().toLowerCase()
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s) ? s : null
}

export function btwSleutel(b: string | null | undefined): string | null {
  const s = normalizeBtw(b)
  return s && /\d{8,}/.test(s) ? s : null
}

export function sleutelsVan(l: { naam?: string | null; website?: string | null; telefoon?: string | null; email?: string | null; btw_nummer?: string | null }): Sleutels {
  return { naam: naamSleutel(l.naam), web: webSleutel(l.website), tel: telSleutel(l.telefoon), mail: mailSleutel(l.email), btw: btwSleutel(l.btw_nummer) }
}

/** De sleutelkolommen voor abm_bedrijven. */
export const sleutelKolommen = (s: Sleutels) => ({ naam_sleutel: s.naam, web_sleutel: s.web, tel_sleutel: s.tel, mail_sleutel: s.mail, btw_sleutel: s.btw })

export const REDEN_LABEL: Record<keyof Sleutels, string> = { naam: 'zelfde naam', web: 'zelfde website', tel: 'zelfde telefoon', mail: 'zelfde e-mail', btw: 'zelfde btw-nummer' }

/** Index op sleutel ("naam:bakkerijpeeters"), om snel te zoeken. */
export class SleutelIndex<T> {
  private kaart = new Map<string, T[]>()
  voeg(item: T, s: Sleutels): void {
    for (const k of Object.keys(s) as (keyof Sleutels)[]) {
      const v = s[k]
      if (!v) continue
      const sl = `${k}:${v}`
      const al = this.kaart.get(sl)
      if (al) { if (!al.includes(item)) al.push(item) } else this.kaart.set(sl, [item])
    }
  }
  /** Wat overeenkomt, met waarop (één reden per item, de sterkste eerst). */
  zoek(s: Sleutels): { item: T; reden: keyof Sleutels }[] {
    const uit: { item: T; reden: keyof Sleutels }[] = []
    for (const k of ['btw', 'web', 'mail', 'tel', 'naam'] as (keyof Sleutels)[]) {
      const v = s[k]
      if (!v) continue
      for (const item of this.kaart.get(`${k}:${v}`) ?? []) if (!uit.some((x) => x.item === item)) uit.push({ item, reden: k })
    }
    return uit
  }
}

export type DubbelSoort = 'lijst' | 'andere_lijst' | 'klant' | 'pipeline' | 'oud'
/**
 * Een mogelijke dubbel. `ref` zegt waarmee (klant:<id>, kaart:<id>, lead:<id>,
 * oud:<id>): wie "Geen duplicaat" kiest, krijgt die ref niet meer te zien.
 */
export type Dubbel = { soort: DubbelSoort; tekst: string; reden: keyof Sleutels; ref?: string }

/**
 * De tekst bij een mogelijke dubbel. `mag` = false (wie kijkt zit vast aan één bedrijf en dit is
 * van het andere): enkel dat we het bedrijf al kennen, zonder naam, fase of lijst.
 */
export const dubbelTekst = (soort: DubbelSoort, vol: string, mag: boolean): string =>
  mag ? vol : soort === 'oud' ? 'Al ooit gebeld' : 'Al gekend bij NextGen Agency'

/** Wat al nagekeken is als "geen duplicaat" valt weg. */
export const zonderNagekeken = (d: Dubbel[], geenDubbel: string[] | null | undefined) => {
  const weg = new Set(geenDubbel ?? [])
  return weg.size ? d.filter((x) => !x.ref || !weg.has(x.ref)) : d
}

/** Een ref nakijken (komt van de browser). */
export const isDubbelRef = (v: unknown): v is string => typeof v === 'string' && /^(klant|kaart|lead|oud):[0-9a-f-]{36}$/i.test(v)

/** De volgorde waarin dubbels getoond worden: wat het meest zegt eerst. */
const GEWICHT: Record<DubbelSoort, number> = { klant: 0, pipeline: 1, andere_lijst: 2, oud: 3, lijst: 4 }
export const sorteerDubbels = (d: Dubbel[]) => [...d].sort((a, b) => GEWICHT[a.soort] - GEWICHT[b.soort])

/** Korte stand van een andere lead: "geen interesse op 3 dec", "afspraak", "2× gebeld", "nog niet gebeld". */
export function standTekst(l: { geen_interesse_op?: string | null; afspraak_op?: string | null; opdracht_id?: string | null; opvolgen_op?: string | null; gebeld_aantal?: number | null; gearchiveerd_op?: string | null }): string {
  const dag = (ts: string) => new Date(ts).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', timeZone: 'Europe/Brussels' }).replace('.', '')
  if (l.gearchiveerd_op) return `${standTekst({ ...l, gearchiveerd_op: null })}, gearchiveerd (${dag(l.gearchiveerd_op)})`
  if (l.geen_interesse_op) return `geen interesse (${dag(l.geen_interesse_op)})`
  if (l.afspraak_op) return `afspraak gezet (${dag(l.afspraak_op)})`
  if (l.opdracht_id) return 'staat in de Pipeline'
  if (l.opvolgen_op) return 'moet teruggebeld worden'
  const n = Number(l.gebeld_aantal ?? 0)
  return n > 0 ? `al ${n}× gebeld` : 'nog niet gebeld'
}

/** Is dit "al ooit gebeld" (een andere lead met een belletje, of in de prullenmand)? */
export const alGebeld = (l: { geen_interesse_op?: string | null; afspraak_op?: string | null; gebeld_aantal?: number | null; opvolgen_op?: string | null }) =>
  !!l.geen_interesse_op || !!l.afspraak_op || !!l.opvolgen_op || Number(l.gebeld_aantal ?? 0) > 0

// ── Periode: jaar en maand, vanaf 1 januari 2027 ────────────────────────────

/**
 * De verkoopstatistieken tellen vanaf deze dag (Belgische tijd). December 2026
 * telt mee bij 2027 (we bellen nu al), daarna gewoon per kalenderjaar.
 */
export const STAT_START = '2026-12-01'
export const EERSTE_JAAR = 2027
export const MAANDEN = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december']

/** Welke jaren te kiezen zijn: van 2027 tot dit jaar (en minstens 2027). */
export function statJaren(vandaag: string): number[] {
  const nu = Math.max(EERSTE_JAAR, Number(vandaag.slice(0, 4)))
  const uit: number[] = []
  for (let j = nu; j >= EERSTE_JAAR; j--) uit.push(j)
  return uit
}

/** Een jaar uit de adresbalk, anders het jaar van vandaag (of 2027 als we daar nog niet zijn). */
export function leesJaar(v: unknown, vandaag: string): number {
  const jaren = statJaren(vandaag)
  const n = Number(v)
  return jaren.includes(n) ? n : jaren[0]
}

/** 0 = het hele jaar, 1–12 = die maand, -1 = december 2026 (enkel bij 2027). */
export function leesMaand(v: unknown, jaar = EERSTE_JAAR): number {
  const n = Number(v)
  if (n === -1) return jaar === EERSTE_JAAR ? -1 : 0
  return Number.isInteger(n) && n >= 0 && n <= 12 ? n : 0
}

/** De maanden van een jaar om te kiezen (bij 2027 ook december 2026). */
export function statMaanden(jaar: number): { waarde: number; label: string }[] {
  const uit = MAANDEN.map((m, i) => ({ waarde: i + 1, label: `${m.charAt(0).toUpperCase()}${m.slice(1)}` }))
  return jaar === EERSTE_JAAR ? [{ waarde: -1, label: `December ${EERSTE_JAAR - 1}` }, ...uit] : uit
}

/** De naam van de periode: "2027 (vanaf december 2026)", "maart 2027", "december 2026". */
export function periodeNaam(jaar: number, maand: number): string {
  if (maand === -1) return `december ${EERSTE_JAAR - 1}`
  if (maand) return `${MAANDEN[maand - 1]} ${jaar}`
  return jaar === EERSTE_JAAR ? `${jaar} (vanaf december ${jaar - 1})` : String(jaar)
}

/** Van (inclusief) en tot (exclusief) als dagen; nooit vóór de start. */
export function statVenster(jaar: number, maand: number): { van: string; tot: string } {
  const p2 = (n: number) => String(n).padStart(2, '0')
  if (maand === -1) return { van: STAT_START, tot: `${EERSTE_JAAR}-01-01` }
  let van = maand ? `${jaar}-${p2(maand)}-01` : (jaar === EERSTE_JAAR ? STAT_START : `${jaar}-01-01`)
  const tot = maand ? (maand === 12 ? `${jaar + 1}-01-01` : `${jaar}-${p2(maand + 1)}-01`) : `${jaar + 1}-01-01`
  if (van < STAT_START) van = STAT_START
  return { van, tot: tot < van ? van : tot }
}

/** Hoe lang een stuk van de belklok binnen het venster valt (in seconden). */
export function klokSeconden(k: { start_op: string; eind_op: string | null; seconden: number | null }, vanMs: number, totMs: number, nuMs: number): number {
  const start = Date.parse(k.start_op)
  const eind = k.eind_op ? Date.parse(k.eind_op) : nuMs
  if (!Number.isFinite(start) || !Number.isFinite(eind) || eind <= start) return 0
  // Met de hand aangepast (bv. vergeten te stoppen): die duur geldt, vanaf de start.
  const echtEind = k.eind_op && k.seconden !== null && k.seconden !== undefined ? Math.min(eind, start + k.seconden * 1000) : eind
  const a = Math.max(start, vanMs), b = Math.min(echtEind, totMs)
  return b > a ? Math.round((b - a) / 1000) : 0
}

/** Uren, minuten en seconden: 2u 05m 09s, 5m 09s, 9s. */
export function duurTekst(seconden: number): string {
  const t = Math.max(0, Math.round(seconden))
  const u = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60
  const p2 = (n: number) => String(n).padStart(2, '0')
  if (u) return `${u}u ${p2(m)}m ${p2(s)}s`
  if (m) return `${m}m ${p2(s)}s`
  return `${s}s`
}

/** 3u 25, 45 min, 0 min. */
export function urenTekst(seconden: number): string {
  const min = Math.round(seconden / 60)
  const u = Math.floor(min / 60), m = min % 60
  if (!u) return `${m} min`
  return m ? `${u}u ${String(m).padStart(2, '0')}` : `${u}u`
}

export const brusselDag = (ts: string | Date = new Date()) => new Date(ts).toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
