// Facturatieplanner — PUUR model (client-safe, testbaar): statussen, filters,
// datumrekenen op 'YYYY-MM-DD'-strings (nooit via de lokale tijdzone), en de
// samenvatting bovenaan het dashboard. Eén bron voor kalender én lijst.

import { lastDayOfMonth, shiftYM } from '@/lib/invoices'
import { contractStand } from '@/lib/facturen/contract-stand'

// ── Statussen ────────────────────────────────────────────────────────────────
export type PlannerStatus = 'gepland' | 'te_versturen' | 'controle_vereist' | 'verstuurd' | 'betaald' | 'achterstallig' | 'geannuleerd' | 'gecrediteerd'
  // Factuur van een contract dat nog niet getekend is, of dat niet doorging.
  | 'wacht_op_contract' | 'contract_vervallen'
  // Factuur die wacht op een goedkeuring in Opleveringen (branding: na het concept, bij oplevering; versie 3, fase 6a).
  | 'wacht_op_oplevering'

export const PLANNER_STATUSSEN: { key: PlannerStatus; label: string; cls: string; stip: string }[] = [
  // Sterk verschillende kleuren, altijd samen met tekst (en een icoon in de badge):
  //  · te factureren  = wit met donkere tekst
  //  · achterstallig  = opvallend oranje badge
  //  · gegevens ontbreken = amber rand
  //  · gefactureerd   = donkergroen (#166534) met witte tekst; een oude status 'betaald' leest ook gewoon als gefactureerd
  //  · geannuleerd    = neutraal grijs, telt nergens mee
  { key: 'gepland', label: 'Te factureren', cls: 'bg-white text-gray-900 border-gray-300', stip: 'bg-gray-400' },
  { key: 'te_versturen', label: 'Te factureren · vandaag', cls: 'bg-white text-gray-900 border-gray-900', stip: 'bg-gray-900' },
  { key: 'controle_vereist', label: 'Gegevens ontbreken', cls: 'bg-white text-amber-800 border-amber-500', stip: 'bg-amber-500' },
  { key: 'verstuurd', label: 'Gefactureerd', cls: 'bg-[#166534] text-white border-[#166534]', stip: 'bg-[#166534]' },
  { key: 'betaald', label: 'Gefactureerd', cls: 'bg-[#166534] text-white border-[#166534]', stip: 'bg-[#166534]' },
  { key: 'achterstallig', label: 'Achterstallig', cls: 'bg-orange-500 text-white border-orange-600', stip: 'bg-orange-500' },
  { key: 'geannuleerd', label: 'Geannuleerd', cls: 'bg-gray-100 text-gray-500 border-gray-200', stip: 'bg-gray-300' },
  { key: 'gecrediteerd', label: 'Geannuleerd (gecrediteerd)', cls: 'bg-gray-100 text-gray-500 border-gray-200', stip: 'bg-gray-300' },
  //  · wacht op handtekening = blauw gestreept, nog niet te factureren
  //  · contract niet doorgegaan = grijs, telt nergens mee
  { key: 'wacht_op_contract', label: 'Wacht op handtekening contract', cls: 'bg-white text-blue-800 border-blue-300 border-dashed', stip: 'bg-blue-300' },
  { key: 'contract_vervallen', label: 'Contract niet doorgegaan', cls: 'bg-gray-100 text-gray-500 border-gray-200', stip: 'bg-gray-300' },
  //  · wacht op goedkeuring in Opleveringen = blauw gestreept, nog niet te factureren
  { key: 'wacht_op_oplevering', label: 'Wacht op goedkeuring in Opleveringen', cls: 'bg-white text-blue-800 border-blue-300 border-dashed', stip: 'bg-blue-300' },
]
export const STATUS_INFO = Object.fromEntries(PLANNER_STATUSSEN.map((s) => [s.key, s])) as Record<PlannerStatus, (typeof PLANNER_STATUSSEN)[number]>

/** Statussen die nog werk vragen (tellen mee in "te versturen" en in het maandbedrag). */
export const OPEN_STATUSSEN: PlannerStatus[] = ['gepland', 'te_versturen', 'controle_vereist', 'achterstallig']
/**
 * Telt nergens mee (niet als te factureren, niet als omzet): geannuleerd, en
 * facturen van een contract dat nog niet getekend is of niet doorging.
 */
export const TELT_NIET: PlannerStatus[] = ['geannuleerd', 'gecrediteerd', 'wacht_op_contract', 'contract_vervallen', 'wacht_op_oplevering']
export const teltNiet = (s: PlannerStatus): boolean => TELT_NIET.includes(s)

/**
 * De facturatiedatum mag ALTIJD aangepast worden — ook van een verstuurde of
 * betaalde factuur: een verkeerde datum moet je kunnen rechtzetten. Enkel een
 * geannuleerd moment verplaats je niet meer, want dat bestaat niet meer.
 */
export const magVerplaatsen = (status: PlannerStatus): boolean => status !== 'geannuleerd' && status !== 'gecrediteerd'

// ── Herkomst ─────────────────────────────────────────────────────────────────
export type Herkomst = 'eenmalig' | 'recurring' | 'contract' | 'wam'
export const HERKOMST_LABEL: Record<Herkomst, string> = {
  eenmalig: 'Eenmalige facturatie', recurring: 'Recurring facturatie', contract: 'Contract', wam: 'Vesting (WAM)',
}

export type Bron = 'invoice' | 'recurring' | 'opdracht' | 'wam'

/** Eén gepland facturatiemoment, ongeacht waar het vandaan komt. */
export type Moment = {
  /** 'inv:<id>' | 'rec:<recurring_id>:<YYYY-MM>' | 'opd:<id>' | 'wam:<id>' */
  id: string
  bron: Bron
  bronId: string
  maand: string
  /** Facturatiedatum 'YYYY-MM-DD'. */
  datum: string
  client_id: string | null
  klant: string
  project: string | null
  omschrijving: string | null
  /** Bv. 'Maandfactuur', 'Eenmalig', 'Voorschot', 'WAM-termijn 3'. */
  type: string
  bedrag_excl: number
  btw_pct: number
  bedrag_incl: number
  status: PlannerStatus
  ruweStatus: string
  herkomst: Herkomst
  terugkerend: boolean
  verantwoordelijke: string | null
  /** Wie de factuur (of reeks) aanmaakte — Bram, Marco, Chiara… */
  door?: string | null
  /** NextGenMedia of NextGenSolutions (fase 7, maanddoel per bedrijf). */
  bedrijf?: string | null
  volledig: boolean
  ontbrekend: string[]
  contract_id: string | null
  contract_titel: string | null
  /** Status van het gekoppelde contract (ruwe waarde), voor de regel "pas factureren na ondertekening". */
  contract_status?: string | null
  recurring_id: string | null
  /** Eigen factuur van een maand uit een reeks: welke maand ('YYYY-MM'). */
  reeksMaand?: string | null
  invoice_id: string | null
  /** Dit item is een creditnota: het nummer van de factuur waar ze bij hoort. */
  creditVan?: string
  /** Er zijn creditnota's op deze factuur: samen zoveel, excl. btw. */
  gecrediteerd?: number
  wam_id: string | null
  schema: string | null
  opmerking: string | null
  /** Dienst (service-label) los van het contract/project. */
  dienst: string | null
  /** Betaaltermijn in dagen (standaard 30). */
  betaaltermijn: number
  /** Werkelijke verzenddatum 'YYYY-MM-DD' zodra verstuurd. */
  verzonden_op: string | null
  /** Door wie de factuur als verstuurd gemarkeerd werd. */
  verzonden_door: string | null
  /** Datum waarop de factuur als betaald gemarkeerd werd ('YYYY-MM-DD'). */
  betaald_op: string | null
  /** Interne kosten die bij deze factuur gelogd zijn (excl. btw) — nooit zichtbaar voor de klant. */
  kosten?: number
  /** Aantal gelogde kosten, en hoeveel daarvan nog zonder bedrag. */
  kostenAantal?: number
  kostenOnbekend?: number
  /** Verwachte ontvangstdatum = (verzenddatum of geplande datum) + betaaltermijn. */
  verwacht_op: string
  /** Factuurnummer in het externe facturatiesysteem (Bram, optioneel, achteraf). */
  extern_nr?: string | null
  /** Klantreferentie of bestelbonnummer. */
  klant_referentie?: string | null
  /** Er staat een mededeling voor op de factuur. */
  heeft_mededeling?: boolean
  /** Telt mee als terugkerende (recurring) omzet — reeks, maand van een reeks, of uitdrukkelijk zo aangeduid. */
  recurring_omzet?: boolean
  /** Uren van een project per uur: de gewerkte maand (13 dec 2026). */
  uren?: UrenMaand | null
  acties: {
    bekijkenUrl: string | null
    aanpassenUrl: string | null
    voorbereidenUrl: string | null
    kanVerstuurd: boolean
    kanVerplaatsen: boolean
    kanAnnuleren: boolean
  }
}

// ── Datums (strings, UTC-rekenen — geen tijdzoneverschuiving) ───────────────
const parse = (d: string): number => { const [y, m, dd] = d.split('-').map(Number); return Date.UTC(y, m - 1, dd) }
const fmt = (ms: number): string => new Date(ms).toISOString().slice(0, 10)
export const isDatum = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)

export const plusDagen = (d: string, n: number): string => fmt(parse(d) + n * 86_400_000)
/** 0 = maandag … 6 = zondag. */
export const weekdag = (d: string): number => (new Date(parse(d)).getUTCDay() + 6) % 7
export const weekStart = (d: string): string => plusDagen(d, -weekdag(d))
export const weekEind = (d: string): string => plusDagen(weekStart(d), 6)
export const ymVan = (d: string): string => d.slice(0, 7)
export const maandStart = (ym: string): string => `${ym}-01`
export const maandEind = (ym: string): string => lastDayOfMonth(ym)
export const dagVan = (d: string): number => Number(d.slice(8, 10))
export { shiftYM }

/** Vandaag in de tijdzone van de app (Europe/Brussels), als 'YYYY-MM-DD'. */
export function vandaagBrussel(now: Date = new Date()): string {
  // en-CA geeft YYYY-MM-DD; de tijdzone bepaalt op welke dag we zitten.
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Brussels', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

/** De Belgische dag van een tijdstip (22.30 u UTC in juli is hier al de volgende dag). Een gewone datum blijft wat ze is. */
export function dagBrussel(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null
  const s = String(v)
  if (s.length <= 10) return s
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? s.slice(0, 10) : vandaagBrussel(d)
}

/** Zes weken (ma–zo) rond een maand, zoals een maandkalender ze toont. */
export function maandRooster(ym: string): string[][] {
  const start = weekStart(maandStart(ym))
  const weken: string[][] = []
  for (let w = 0; w < 6; w++) weken.push(Array.from({ length: 7 }, (_, i) => plusDagen(start, w * 7 + i)))
  return weken
}
export function roosterBereik(ym: string): { van: string; tot: string } {
  const r = maandRooster(ym)
  return { van: r[0][0], tot: r[5][6] }
}
export function weekBereik(d: string): { van: string; tot: string } { return { van: weekStart(d), tot: weekEind(d) } }

const MAANDEN = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december']
export const DAGEN_KORT = ['ma', 'di', 'wo', 'do', 'vr', 'za', 'zo']
export const maandNaam = (ym: string): string => `${MAANDEN[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`
export const datumKort = (d: string): string => `${d.slice(8, 10)}/${d.slice(5, 7)}`
export const datumLang = (d: string): string => `${DAGEN_KORT[weekdag(d)]} ${Number(d.slice(8, 10))} ${MAANDEN[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`
export const datumNl = (d: string | null | undefined): string => (d && isDatum(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '—')

// ── Uren van een project per uur (13 dec 2026) ──────────────────────────────
/**
 * Een maanditem met uren (`voorstel_sleutel` uren:<kaart>:<yyyy-mm>): de uren van die
 * maand tellen op tot de laatste dag, en die laatste dag factureren we ze (vroeger de 1ste van de maand erna).
 */
export type UrenMaand = { maand: string; laatsteDag: string; loopt: boolean }
export function urenMaandVan(sleutel: string | null | undefined, vandaag: string): UrenMaand | null {
  const m = /^uren:[0-9a-f-]{36}:(\d{4})-(\d{2})$/i.exec(sleutel ?? '')
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return null
  const maand = `${m[1]}-${m[2]}`
  const laatsteDag = maandEind(maand)
  return { maand, laatsteDag, loopt: vandaag <= laatsteDag }
}
const dagMaand = (d: string): string => `${Number(d.slice(8, 10))} ${MAANDEN[Number(d.slice(5, 7)) - 1].slice(0, 3)}`
/** "Uren december 2026 · telt op tot 31 dec · factureren op 31 dec", of na de maand "klaar om te factureren". */
export function urenTekst(u: UrenMaand, factuurDatum: string): string {
  return `Uren ${maandNaam(u.maand)} · ${u.loopt ? `telt op tot ${dagMaand(u.laatsteDag)} · factureren op ${dagMaand(factuurDatum)}` : 'maand voorbij, klaar om te factureren'}`
}

export const euro = (n: number): string => new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: n % 1 === 0 ? 0 : 2 }).format(n)
export const euro2 = (n: number): string => new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)

// ── Status bepalen (één regel voor alle bronnen) ────────────────────────────
export function bepaalStatus(p: { ruweStatus: string | null | undefined; datum: string; ontbrekend: string[]; vandaag: string; contractStatus?: string | null; wachtOp?: string | null }): PlannerStatus {
  const r = (p.ruweStatus ?? '').toLowerCase()
  if (r === 'geannuleerd') return 'geannuleerd'
  if (r === 'gecrediteerd') return 'gecrediteerd'
  if (r === 'betaald') return 'betaald'
  if (r === 'verstuurd' || r === 'gefactureerd' || r === 'afgehandeld') return 'verstuurd'
  // Wacht de factuur op een goedkeuring in Opleveringen (invoices.wacht_op)? Dan nog niet te factureren.
  if (p.wachtOp) return 'wacht_op_oplevering'
  // Hangt de factuur aan een contract? Pas te factureren zodra het getekend is.
  const stand = contractStand(p.contractStatus)
  if (stand === 'vervallen') return 'contract_vervallen'
  if (stand === 'wacht') return 'wacht_op_contract'
  if (r === 'controle_vereist' || p.ontbrekend.length > 0) return 'controle_vereist'
  if (p.datum < p.vandaag) return 'achterstallig'
  if (p.datum === p.vandaag) return 'te_versturen'
  return 'gepland'
}

/** Compacte weergave in een kalendercel: 'Verheyen Tegels – €680 – Maandfactuur'. */
export const kort = (m: Moment): string => `${m.klant} – ${euro(m.bedrag_excl)} – ${m.project ?? m.dienst ?? m.type}`

/** Verwachte ontvangstdatum: verzenddatum (of geplande datum) + betaaltermijn. */
export const verwachtOp = (verzondenOp: string | null, datum: string, termijn: number): string => plusDagen(verzondenOp ?? datum, Math.max(0, Math.round(termijn)))

// ── Samenvatting (dashboardkaarten) ─────────────────────────────────────────
export type Samenvatting = {
  vandaag: number; week: number; maand: number
  maandBedrag: number; maandBedragTotaal: number
  achterstallig: number; ontbrekend: number
}
export type Categorie = 'vandaag' | 'week' | 'maand' | 'achterstallig' | 'ontbrekend'

export function inCategorie(m: Moment, cat: Categorie, vandaag: string): boolean {
  const open = OPEN_STATUSSEN.includes(m.status)
  switch (cat) {
    case 'vandaag': return open && m.datum === vandaag
    case 'week': return open && m.datum >= weekStart(vandaag) && m.datum <= weekEind(vandaag)
    case 'maand': return open && ymVan(m.datum) === ymVan(vandaag)
    case 'achterstallig': return m.status === 'achterstallig'
    case 'ontbrekend': return m.status === 'controle_vereist'
  }
}

export function samenvatting(momenten: Moment[], vandaag: string): Samenvatting {
  const ym = ymVan(vandaag)
  const maandAlle = momenten.filter((m) => ymVan(m.datum) === ym && !teltNiet(m.status))
  return {
    vandaag: momenten.filter((m) => inCategorie(m, 'vandaag', vandaag)).length,
    week: momenten.filter((m) => inCategorie(m, 'week', vandaag)).length,
    maand: momenten.filter((m) => inCategorie(m, 'maand', vandaag)).length,
    maandBedrag: maandAlle.filter((m) => OPEN_STATUSSEN.includes(m.status)).reduce((s, m) => s + m.bedrag_excl, 0),
    maandBedragTotaal: maandAlle.reduce((s, m) => s + m.bedrag_excl, 0),
    achterstallig: momenten.filter((m) => m.status === 'achterstallig').length,
    ontbrekend: momenten.filter((m) => m.status === 'controle_vereist').length,
  }
}

/**
 * De vier kaarten bovenaan Facturen, voor één gekozen maand (excl. btw):
 *  · nog te factureren: actieve facturen met geplande datum in de maand;
 *  · reeds verstuurd: facturen die in die maand effectief verstuurd zijn;
 *  · totaal gepland: de som van beide;
 *  · verwacht binnen: verstuurde facturen waarvan de verwachte ontvangstdatum
 *    (verzenddatum + betaaltermijn) in de maand valt en die nog niet betaald
 *    zijn — bewust "verwacht", niet
 *    "ontvangen": de app heeft geen betaal- of boekhoudkoppeling.
 * Geannuleerd en facturen van een niet-getekend contract tellen nergens mee.
 */
export type MaandKpi = { teFactureren: number; teFacturerenAantal: number; verstuurd: number; verstuurdAantal: number; gepland: number; verwachtBinnen: number; verwachtBinnenAantal: number }
export function maandKpi(momenten: Moment[], ym: string): MaandKpi {
  let teFactureren = 0, nTe = 0, verstuurd = 0, nV = 0, verwacht = 0, nW = 0
  for (const m of momenten) {
    if (teltNiet(m.status)) continue
    const isVerstuurd = m.status === 'verstuurd' || m.status === 'betaald'
    if (!isVerstuurd && ymVan(m.datum) === ym) { teFactureren += m.bedrag_excl; nTe++ }
    if (isVerstuurd && ymVan(m.verzonden_op ?? m.datum) === ym) { verstuurd += m.bedrag_excl; nV++ }
    // Al betaald? Dan staat het geld er; het hoort niet meer bij "verwacht binnen".
    if (isVerstuurd && m.status !== 'betaald' && ymVan(m.verwacht_op) === ym) { verwacht += m.bedrag_excl; nW++ }
  }
  const r = (n: number) => Math.round(n * 100) / 100
  return { teFactureren: r(teFactureren), teFacturerenAantal: nTe, verstuurd: r(verstuurd), verstuurdAantal: nV, gepland: r(teFactureren + verstuurd), verwachtBinnen: r(verwacht), verwachtBinnenAantal: nW }
}

// ── Facturatiefase: de twee stappen van de facturenlijst ────────────────────
//
// Te factureren → Gefactureerd. Of een factuur betaald is, volgt de boekhouding,
// niet de app (29 nov 2026): een factuur met de oude status 'betaald' telt
// gewoon als gefactureerd. Elke factuur zit in precies één fase (geannuleerd in
// geen enkele), zodat de overzichtskaarten nooit dubbel tellen.
export type Fase = 'te_factureren' | 'open'
export const FASEN: Fase[] = ['te_factureren', 'open']
export const FASE_INFO: Record<Fase, { label: string; kort: string; rij: string; rand: string; tekst: string; kaart: string; stip: string }> = {
  te_factureren: { label: 'Te factureren', kort: 'Te factureren', rij: 'bg-white', rand: 'border-l-gray-300', tekst: 'text-gray-900', kaart: 'border-gray-300 bg-white', stip: 'bg-gray-400' },
  open: { label: 'Gefactureerd', kort: 'Gefactureerd', rij: 'bg-[#166534] text-white', rand: 'border-l-[#14532d]', tekst: 'text-[#166534]', kaart: 'border-green-700 bg-green-50', stip: 'bg-[#166534]' },
}

export function faseVan(m: Pick<Moment, 'status'>): Fase | null {
  if (OPEN_STATUSSEN.includes(m.status)) return 'te_factureren'
  if (m.status === 'verstuurd' || m.status === 'betaald') return 'open'
  return null
}

export type FaseKpi = Record<Fase, { bedrag: number; aantal: number }>
/** Bedrag (excl. btw) en aantal per fase. Geannuleerd telt nergens mee. */
export function faseKpi(momenten: Moment[]): FaseKpi {
  const uit: FaseKpi = { te_factureren: { bedrag: 0, aantal: 0 }, open: { bedrag: 0, aantal: 0 } }
  for (const m of momenten) {
    const f = faseVan(m)
    if (!f) continue
    uit[f].bedrag += m.bedrag_excl
    uit[f].aantal++
  }
  for (const f of FASEN) uit[f].bedrag = Math.round(uit[f].bedrag * 100) / 100
  return uit
}

export type StapActie = 'verstuurd' | 'heropen'
/** Bronnen waarvan de lijst zelf de status mag bijwerken (WAM beheer je in Vesting). */
const LIJST_BRONNEN: Bron[] = ['invoice', 'recurring']

/** De knop voor de volgende stap: "Markeren als gefactureerd". Gefactureerd is de laatste stap. */
export function volgendeStap(m: Pick<Moment, 'status' | 'bron'>): { actie: StapActie; label: string } | null {
  if (!LIJST_BRONNEN.includes(m.bron)) return null
  const f = faseVan(m)
  if (f === 'te_factureren') return { actie: 'verstuurd', label: 'Markeren als gefactureerd' }
  return null
}

/** Een foutieve stap terugdraaien: gefactureerd → te factureren. */
export function vorigeStap(m: Pick<Moment, 'status' | 'bron'>): { actie: StapActie; label: string; naar: string } | null {
  if (!LIJST_BRONNEN.includes(m.bron)) return null
  const f = faseVan(m)
  if (f === 'open') return { actie: 'heropen', label: 'Terugzetten naar te factureren', naar: 'Te factureren' }
  return null
}

/** Een status meteen lokaal bijwerken (zonder herladen), tot de server de nieuwe lijst stuurt. */
export function naStap(m: Moment, actie: StapActie, vandaag: string): Moment {
  if (actie === 'verstuurd') return { ...m, status: 'verstuurd', ruweStatus: 'verstuurd', verzonden_op: vandaag }
  const status = bepaalStatus({ ruweStatus: 'te_versturen', datum: m.datum, ontbrekend: m.ontbrekend, vandaag, contractStatus: m.contract_status })
  return { ...m, status, ruweStatus: 'te_versturen', verzonden_op: null, verzonden_door: null, betaald_op: null }
}

// ── Omzet, kosten en winst per factuur ──────────────────────────────────────
/** Winst van één factuur: omzet excl. btw − de kosten die erbij gelogd zijn. */
export const winstVan = (m: Pick<Moment, 'bedrag_excl' | 'kosten'>) => Math.round((m.bedrag_excl - (m.kosten ?? 0)) * 100) / 100
/** Marge in % (null bij € 0 omzet). */
export const margeVan = (m: Pick<Moment, 'bedrag_excl' | 'kosten'>) => (m.bedrag_excl > 0 ? Math.round((winstVan(m) / m.bedrag_excl) * 1000) / 10 : null)
/** Omzet, kosten en winst van een lijst facturen; geannuleerd en niet-getekende contracten tellen niet mee. */
export function resultaat(momenten: Moment[]): { omzet: number; kosten: number; winst: number; marge: number | null; metKosten: number } {
  let omzet = 0, kosten = 0, metKosten = 0
  for (const m of momenten) {
    if (teltNiet(m.status)) continue
    omzet += m.bedrag_excl; kosten += m.kosten ?? 0
    if ((m.kostenAantal ?? 0) > 0) metKosten++
  }
  const r = (x: number) => Math.round(x * 100) / 100
  return { omzet: r(omzet), kosten: r(kosten), winst: r(omzet - kosten), marge: omzet > 0 ? Math.round(((omzet - kosten) / omzet) * 1000) / 10 : null, metKosten }
}

// ── Filters ─────────────────────────────────────────────────────────────────
export type Filters = {
  /** Klik op een overzichtskaart: enkel die fase tonen. '' = alle facturen. */
  fase: '' | Fase
  categorie: Categorie | null
  van: string; tot: string
  klant: string; project: string; status: PlannerStatus | ''; type: string
  terugkerend: '' | 'eenmalig' | 'terugkerend'
  verantwoordelijke: string
  volledig: '' | 'volledig' | 'ontbrekend'
  toonGeannuleerd: boolean
}
export const LEEG_FILTERS: Filters = { fase: '', categorie: null, van: '', tot: '', klant: '', project: '', status: '', type: '', terugkerend: '', verantwoordelijke: '', volledig: '', toonGeannuleerd: false }
export const filtersActief = (f: Filters): boolean => JSON.stringify({ ...f, van: '', tot: '' }) !== JSON.stringify(LEEG_FILTERS) || !!f.van || !!f.tot

export function pasFiltersToe(momenten: Moment[], f: Filters, vandaag: string): Moment[] {
  return momenten.filter((m) => {
    if ((m.status === 'geannuleerd' || m.status === 'gecrediteerd' || m.status === 'contract_vervallen') && !f.toonGeannuleerd && f.status !== m.status) return false
    if (f.categorie && !inCategorie(m, f.categorie, vandaag)) return false
    if (f.fase && faseVan(m) !== f.fase) return false
    if (f.van && m.datum < f.van) return false
    if (f.tot && m.datum > f.tot) return false
    if (f.klant && m.client_id !== f.klant) return false
    if (f.project && !`${m.klant} ${m.project ?? ''} ${m.dienst ?? ''} ${m.contract_titel ?? ''} ${m.omschrijving ?? ''} ${m.opmerking ?? ''}`.toLowerCase().includes(f.project.toLowerCase())) return false
    // Een oude status 'betaald' leest als gefactureerd: de filter Gefactureerd toont ze ook.
    if (f.status && m.status !== f.status && !(f.status === 'verstuurd' && m.status === 'betaald')) return false
    if (f.type && m.type !== f.type) return false
    if (f.terugkerend === 'terugkerend' && !m.terugkerend) return false
    if (f.terugkerend === 'eenmalig' && m.terugkerend) return false
    if (f.verantwoordelijke && (m.verantwoordelijke ?? '') !== f.verantwoordelijke) return false
    if (f.volledig === 'volledig' && !m.volledig) return false
    if (f.volledig === 'ontbrekend' && m.volledig) return false
    return true
  })
}

/** Aantal en bedrag (excl.) per dag — voor de kalendercellen. Geannuleerd en niet-getekende contracten tellen niet mee. */
export function dagTotalen(momenten: Moment[]): Map<string, { aantal: number; bedrag: number }> {
  const uit = new Map<string, { aantal: number; bedrag: number }>()
  for (const m of momenten) {
    if (teltNiet(m.status)) continue
    const t = uit.get(m.datum) ?? { aantal: 0, bedrag: 0 }
    t.aantal++; t.bedrag += m.bedrag_excl
    uit.set(m.datum, t)
  }
  return uit
}

export type Sortering = { veld: 'datum' | 'klant' | 'bedrag' | 'status'; richting: 'asc' | 'desc' }
const STATUS_VOLGORDE: PlannerStatus[] = ['achterstallig', 'te_versturen', 'controle_vereist', 'gepland', 'verstuurd', 'betaald', 'wacht_op_contract', 'wacht_op_oplevering', 'geannuleerd', 'gecrediteerd', 'contract_vervallen']
export function sorteer(momenten: Moment[], s: Sortering): Moment[] {
  const r = s.richting === 'asc' ? 1 : -1
  return [...momenten].sort((a, b) => {
    let v = 0
    if (s.veld === 'datum') v = a.datum.localeCompare(b.datum) || a.klant.localeCompare(b.klant)
    else if (s.veld === 'klant') v = a.klant.localeCompare(b.klant, 'nl') || a.datum.localeCompare(b.datum)
    else if (s.veld === 'bedrag') v = a.bedrag_excl - b.bedrag_excl || a.datum.localeCompare(b.datum)
    else v = STATUS_VOLGORDE.indexOf(a.status) - STATUS_VOLGORDE.indexOf(b.status) || a.datum.localeCompare(b.datum)
    return v * r
  })
}

/** Unieke sleutel per moment: dezelfde bron + dezelfde datum kan maar één keer bestaan. */
export const momentSleutel = (bron: Bron, bronId: string, maand?: string): string =>
  bron === 'recurring' ? `rec:${bronId}:${maand}` : bron === 'invoice' ? `inv:${bronId}` : bron === 'opdracht' ? `opd:${bronId}` : `wam:${bronId}`

export function ontleedSleutel(id: string): { bron: Bron; bronId: string; maand: string | null } | null {
  const [p, a, b] = id.split(':')
  if (p === 'inv' && a) return { bron: 'invoice', bronId: a, maand: null }
  if (p === 'rec' && a && b) return { bron: 'recurring', bronId: a, maand: b }
  if (p === 'opd' && a) return { bron: 'opdracht', bronId: a, maand: null }
  if (p === 'wam' && a) return { bron: 'wam', bronId: a, maand: null }
  return null
}

// ── Tabbladen van de facturenlijst (dagelijks gebruik) ──────────────────────
//
// Te factureren → Bram werkt af → Gefactureerd. "Gefactureerd" = de factuur is
// extern aangemaakt en verstuurd (status 'verstuurd'). Betaald is een APART
// gegeven en valt ook onder Gefactureerd. Geannuleerd hoort in geen van beide
// actieve tabs (enkel in Alles, grijs).
export type Tab = 'te_factureren' | 'open_alle' | 'gefactureerd' | 'alles'
export const TABS: { key: Tab; label: string }[] = [
  { key: 'te_factureren', label: 'Te factureren' }, { key: 'open_alle', label: 'Alle nog te versturen' }, { key: 'gefactureerd', label: 'Gefactureerd' }, { key: 'alles', label: 'Alles' },
]
/** Tabbladen die niet per maand werken maar alle maanden tonen. */
export const isMaandloos = (t: Tab): boolean => t === 'open_alle'
export function tabVan(m: Pick<Moment, 'status'>): 'te_factureren' | 'gefactureerd' | null {
  if (OPEN_STATUSSEN.includes(m.status)) return 'te_factureren'
  if (m.status === 'verstuurd' || m.status === 'betaald') return 'gefactureerd'
  return null
}
export const inTab = (m: Pick<Moment, 'status'>, t: Tab): boolean => t === 'alles' || (t === 'open_alle' ? tabVan(m) === 'te_factureren' : tabVan(m) === t)

/** Snelfilter binnen Te factureren. Achterstallig blijft altijd zichtbaar (ook uit een vorige maand). */
export type Termijn = 'alles' | 'tot_vandaag' | 'week' | 'later'
export const TERMIJNEN: { key: Termijn; label: string }[] = [
  { key: 'alles', label: 'Alles' }, { key: 'tot_vandaag', label: 'Tot en met vandaag' }, { key: 'week', label: 'Deze week' }, { key: 'later', label: 'Later gepland' },
]
export function inTermijn(m: Pick<Moment, 'datum' | 'status'>, t: Termijn, vandaag: string): boolean {
  if (t === 'alles') return true
  if (t === 'tot_vandaag') return m.datum <= vandaag
  if (t === 'week') return m.status === 'achterstallig' || (m.datum >= weekStart(vandaag) && m.datum <= weekEind(vandaag))
  return m.datum > weekEind(vandaag)
}

/** Volgorde in Te factureren: achterstallig bovenaan (oudste eerst), dan op geplande datum. */
export function sorteerWerklijst(momenten: Moment[]): Moment[] {
  const rang = (m: Moment) => (m.status === 'achterstallig' ? 0 : 1)
  return [...momenten].sort((a, b) => rang(a) - rang(b) || a.datum.localeCompare(b.datum) || a.klant.localeCompare(b.klant, 'nl'))
}

/** Aantal per tab (geannuleerd telt niet mee in de actieve tabs). */
export function tabTellingen(momenten: Moment[]): Record<Tab, number> {
  let te = 0, gef = 0
  for (const m of momenten) { const t = tabVan(m); if (t === 'te_factureren') te++; else if (t === 'gefactureerd') gef++ }
  return { te_factureren: te, open_alle: te, gefactureerd: gef, alles: momenten.length }
}

/** Wat Bram vandaag afwerkt: alles te factureren t.e.m. vandaag, achterstallig inbegrepen. */
export function rondeItems(momenten: Moment[], vandaag: string): Moment[] {
  return sorteerWerklijst(momenten.filter((m) => tabVan(m) === 'te_factureren' && m.datum <= vandaag && (m.bron === 'invoice' || m.bron === 'recurring')))
}

// ── Maandoverzicht en maanddoel (altijd de VOLLEDIGE maand) ─────────────────
//
// Op geplande facturatiedatum. ALLE facturatie-items van de maand tellen mee —
// eenmalig én terugkerend, ook WAM-termijnen — zodat de meter en het
// maandoverzicht onder de lijst altijd hetzelfde totaal tonen. Geannuleerd en
// gecrediteerd tellen niet; verwijderde items bestaan niet meer. Betaald zit al
// in “gefactureerd” en wordt nooit nog eens opgeteld.
export const MAAND_DOEL = 30000
const telt = (m: Pick<Moment, 'status'>) => !teltNiet(m.status)
const r2 = (n: number) => Math.round(n * 100) / 100

export type MaandOverzicht = { gefactureerd: number; open: number; totaal: number; aantalGefactureerd: number; aantalOpen: number }
export function maandOverzicht(momenten: Moment[], ym: string): MaandOverzicht {
  let gef = 0, open = 0, nG = 0, nO = 0
  for (const m of momenten) {
    if (ymVan(m.datum) !== ym || !telt(m)) continue
    const t = tabVan(m)
    if (t === 'gefactureerd') { gef += m.bedrag_excl; nG++ } else if (t === 'te_factureren') { open += m.bedrag_excl; nO++ }
  }
  return { gefactureerd: r2(gef), open: r2(open), totaal: r2(gef + open), aantalGefactureerd: nG, aantalOpen: nO }
}

/** Per bedrijf: gefactureerd en nog te factureren in de maand (zelfde regels als het maandoverzicht). */
export function maandPerBedrijf(momenten: Moment[], ym: string): { bedrijf: string | null; bedrag: number; gefactureerd: boolean }[] {
  return momenten.filter((m) => ymVan(m.datum) === ym && telt(m) && ['gefactureerd', 'te_factureren'].includes(String(tabVan(m))))
    .map((m) => ({ bedrijf: m.bedrijf ?? null, bedrag: m.bedrag_excl, gefactureerd: tabVan(m) === 'gefactureerd' }))
}

export type OmzetMeter = { gefactureerd: number; open: number; verwacht: number; doel: number; pct: number; nodig: number; bereikt: boolean; vulGefactureerd: number; vulOpen: number }
/** Verwachte maandomzet (alle items) tegenover het maanddoel. */
export function omzetMeter(momenten: Moment[], ym: string, doel = MAAND_DOEL): OmzetMeter {
  const o = maandOverzicht(momenten, ym)
  const verwacht = o.totaal
  const pct = doel > 0 ? Math.round((verwacht / doel) * 1000) / 10 : 0
  const vulGef = doel > 0 ? Math.min(100, (o.gefactureerd / doel) * 100) : 0
  const vulOpen = doel > 0 ? Math.min(100 - vulGef, (o.open / doel) * 100) : 0
  return { gefactureerd: o.gefactureerd, open: o.open, verwacht, doel, pct, nodig: r2(Math.max(0, doel - verwacht)), bereikt: verwacht >= doel, vulGefactureerd: vulGef, vulOpen }
}
