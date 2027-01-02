/**
 * Het sparrapport (werking versie 3, fase 6b). Een meeting met een klant van
 * het soort "Maandelijks sparren" krijgt na afloop een rapport: notities
 * (getypt of ingesproken), bevindingen en volgende stappen, elk met wat, wie
 * (de klant of wij) en tegen wanneer. De AI stelt enkel voor; een mens past
 * aan en bevestigt. De klant ziet het rapport in de klantapp (Consultancy →
 * Sparrapporten) pas na een klik op Versturen in het mailvenster.
 * Pure regels (client-safe), getest in tests/werking-v3-fase6b.test.ts.
 */

export const MEETING_SOORTEN = [{ key: 'sparren', label: 'Maandelijks sparren' }] as const
export type MeetingSoort = (typeof MEETING_SOORTEN)[number]['key']
export const leesMeetingSoort = (v: unknown): MeetingSoort | null => (MEETING_SOORTEN.some((s) => s.key === v) ? (v as MeetingSoort) : null)
export const meetingSoortLabel = (v: string | null | undefined) => MEETING_SOORTEN.find((s) => s.key === v)?.label ?? null

export const RAPPORT_STATUSSEN = ['concept', 'bevestigd', 'verstuurd'] as const
export type RapportStatus = (typeof RAPPORT_STATUSSEN)[number]
export const STATUS_LABEL: Record<RapportStatus, string> = { concept: 'Concept', bevestigd: 'Bevestigd, nog niet verstuurd', verstuurd: 'Verstuurd' }

export type Wie = 'klant' | 'wij'
export const WIE_LABEL: Record<Wie, string> = { klant: 'De klant', wij: 'Wij' }

export type SparBevinding = { id: string; tekst: string }
export type SparStap = {
  id: string; wat: string; wie: Wie
  /** Tegen wanneer (JJJJ-MM-DD). */
  tegen: string | null
  /** Bij "wij": wie van ons (persoon in de agenda). */
  persoon_id: string | null
  /** Na één klik: de taak bij de klant (client_tasks) of in de agenda (ag_items). */
  klanttaak_id: string | null
  agenda_id: string | null
}

export type Sparrapport = {
  id: string; meeting_id: string | null; client_id: string; titel: string; notities: string
  bevindingen: SparBevinding[]; stappen: SparStap[]; status: RapportStatus; versie: number
  pdf_pad: string | null; bevestigd_op: string | null; bevestigd_door: string | null
  verstuurd_op: string | null; verstuurd_door: string | null; gemaakt_door: string | null
  created_at: string; updated_at: string
}

export const MAX = { titel: 160, notities: 30_000, bevinding: 1_000, wat: 300, lijst: 30 }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isDag = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`))
const tekst = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim().slice(0, max) : '')
const enkelRegel = (v: unknown, max: number) => tekst(v, max).replace(/\s+/g, ' ')
export function nieuwId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}
const idOf = (v: unknown) => (typeof v === 'string' && /^[\w-]{6,40}$/.test(v) ? v : nieuwId())

export function leesBevindingen(v: unknown): SparBevinding[] {
  if (!Array.isArray(v)) return []
  return v.slice(0, MAX.lijst).map((x) => {
    const o = (x ?? {}) as Record<string, unknown>
    const t = tekst(typeof x === 'string' ? x : o.tekst, MAX.bevinding)
    return t ? { id: idOf(o.id), tekst: t } : null
  }).filter((x): x is SparBevinding => !!x)
}

export function leesStappen(v: unknown): SparStap[] {
  if (!Array.isArray(v)) return []
  return v.slice(0, MAX.lijst).map((x) => {
    const o = (x ?? {}) as Record<string, unknown>
    const wat = enkelRegel(o.wat, MAX.wat)
    if (!wat) return null
    const wie: Wie = o.wie === 'wij' || o.wie === 'ons' ? 'wij' : 'klant'
    return {
      id: idOf(o.id), wat, wie, tegen: isDag(o.tegen) ? o.tegen : null,
      persoon_id: wie === 'wij' && typeof o.persoon_id === 'string' && UUID.test(o.persoon_id) ? o.persoon_id : null,
      klanttaak_id: typeof o.klanttaak_id === 'string' && UUID.test(o.klanttaak_id) ? o.klanttaak_id : null,
      agenda_id: typeof o.agenda_id === 'string' && UUID.test(o.agenda_id) ? o.agenda_id : null,
    }
  }).filter((x): x is SparStap => !!x)
}

/** Wat een mens bewaart: notities, bevindingen en stappen (koppelingen naar taken blijven zoals ze waren). */
export function leesInvoer(b: Record<string, unknown>, vorige: SparStap[] = []): { notities: string; bevindingen: SparBevinding[]; stappen: SparStap[] } {
  const stappen = leesStappen(b.stappen).map((s) => {
    const oud = vorige.find((x) => x.id === s.id)
    return { ...s, klanttaak_id: oud?.klanttaak_id ?? null, agenda_id: oud?.agenda_id ?? null }
  })
  return { notities: tekst(b.notities, MAX.notities), bevindingen: leesBevindingen(b.bevindingen), stappen }
}

/** Waarom een rapport (nog) niet bevestigd kan worden; null = in orde. */
export function waaromNietBevestigen(r: Pick<Sparrapport, 'bevindingen' | 'stappen'>): string | null {
  if (!r.bevindingen.length && !r.stappen.length) return 'Vul minstens één bevinding of volgende stap in.'
  const zonderDatum = r.stappen.filter((s) => !s.tegen)
  if (zonderDatum.length) return `Geef elke volgende stap een datum (${zonderDatum.length === 1 ? `"${zonderDatum[0].wat}"` : `${zonderDatum.length} stappen`}).`
  return null
}

const MAANDEN = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december']
/** De dag (JJJJ-MM-DD) van een tijdstip in Belgische tijd. */
export const dagBrussel = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Brussels', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))
export function datumLang(dag: string): string {
  if (!isDag(dag)) return ''
  const [j, m, d] = dag.split('-').map(Number)
  return `${d} ${MAANDEN[m - 1]} ${j}`
}
export function datumKort(dag: string | null | undefined): string {
  if (!isDag(dag)) return ''
  const [, m, d] = dag.split('-').map(Number)
  return `${d} ${MAANDEN[m - 1].slice(0, 3)}`
}
/** "Sparrapport november 2026" (de maand van de sessie). */
export function rapportTitel(meetingStart: string): string {
  const [j, m] = dagBrussel(meetingStart).split('-').map(Number)
  return `Sparrapport ${MAANDEN[m - 1]} ${j}`
}

export function plusDagen(dag: string, n: number): string {
  const d = new Date(`${dag}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** Is de sessie voorbij? Pas dan kan er een rapport komen. */
export const sessieVoorbij = (m: { ends_at: string; status?: string | null }, nu: Date = new Date()) => m.status !== 'geannuleerd' && Date.parse(m.ends_at) <= nu.getTime()

/**
 * Tegen wanneer het rapport verstuurd moet zijn: de dag van de sessie plus de
 * termijn uit Instellingen → Werking. Geen termijn (nog te beslissen) = null:
 * dan geeft de app geen signaal.
 */
export function rapportDeadline(meetingEinde: string, dagen: number | null): string | null {
  return dagen === null ? null : plusDagen(dagBrussel(meetingEinde), dagen)
}

/** Op te volgen: de termijn is vandaag of voorbij en er is nog niets verstuurd. */
export function rapportTeLaat(m: { ends_at: string; status?: string | null }, rapport: Pick<Sparrapport, 'status'> | null, dagen: number | null, vandaag: string): string | null {
  if (m.status === 'geannuleerd' || rapport?.status === 'verstuurd') return null
  const d = rapportDeadline(m.ends_at, dagen)
  return d && d <= vandaag ? d : null
}

// ── Wat de AI teruggeeft (enkel een voorstel) ───────────────────────────────

export type SparVoorstel = { bevindingen: SparBevinding[]; stappen: SparStap[] }

/** Het antwoord van de AI nakijken. Datums vóór de sessie of later dan 6 maanden erna vallen weg. */
export function leesAiVoorstel(antwoord: string, sessieDag: string): SparVoorstel | null {
  const m = antwoord.match(/\{[\s\S]*\}/)
  if (!m) return null
  let j: Record<string, unknown>
  try { j = JSON.parse(m[0]) as Record<string, unknown> } catch { return null }
  const bevindingen = leesBevindingen(j.bevindingen).map((b) => ({ ...b, id: nieuwId() }))
  const grens = plusDagen(sessieDag, 183)
  const stappen = leesStappen(j.stappen).map((s) => ({
    ...s, id: nieuwId(), persoon_id: null, klanttaak_id: null, agenda_id: null,
    tegen: s.tegen && s.tegen >= sessieDag && s.tegen <= grens ? s.tegen : null,
  }))
  return bevindingen.length || stappen.length ? { bevindingen, stappen } : null
}

/**
 * Het voorstel naast wat er al staat: lege lijsten worden gevuld, bestaande
 * regels blijven staan en wat nieuw is komt eronder. Nooit iets gewist.
 */
export function voegVoorstelToe(huidig: SparVoorstel, v: SparVoorstel): SparVoorstel {
  const norm = (s: string) => s.toLowerCase().replace(/\W+/g, ' ').trim()
  const bev = [...huidig.bevindingen]
  for (const b of v.bevindingen) if (!bev.some((x) => norm(x.tekst) === norm(b.tekst))) bev.push(b)
  const stappen = [...huidig.stappen]
  for (const s of v.stappen) if (!stappen.some((x) => norm(x.wat) === norm(s.wat))) stappen.push(s)
  return { bevindingen: bev.slice(0, MAX.lijst), stappen: stappen.slice(0, MAX.lijst) }
}

// ── Mail en klantapp ────────────────────────────────────────────────────────

/** De mail bij het rapport (enkel een voorstel; aanpasbaar in het mailvenster). */
export function sparMail(i: { titel: string; sessieDag: string; afzender: string | null; stappenKlant: number; bijTaken: boolean }): { onderwerp: string; tekst: string; knop: string } {
  const tekstDelen = [
    'Hallo [voornaam],',
    `Bedankt voor de sparsessie van ${datumLang(i.sessieDag)}. Het rapport met onze bevindingen en de volgende stappen staat klaar in de klantapp, bij Consultancy.`,
    i.stappenKlant > 0 ? `Er ${i.stappenKlant === 1 ? 'staat één stap' : `staan ${i.stappenKlant} stappen`} voor jou bij.${i.bijTaken ? ' Je vindt ze ook bij je taken.' : ''}` : 'Je kan het rapport daar altijd terugvinden en als pdf downloaden.',
    ['Groeten,', i.afzender, 'NextGenMedia'].filter(Boolean).join('\n'),
  ]
  return { onderwerp: `${i.titel}`, tekst: tekstDelen.join('\n\n'), knop: 'Rapport bekijken' }
}

/** De link in de mail: de tab Sparrapporten in de klantapp, met dit rapport open. */
export const klantLink = (basis: string, rapportId: string) => `${basis.replace(/\/$/, '')}/portal/consultancy?tab=sparrapporten&rapport=${rapportId}`

/** Wat de klant ziet: nooit de notities of wie van ons een stap doet. */
export type KlantRapport = { id: string; titel: string; sessieDag: string; verstuurd_op: string | null; bevindingen: string[]; stappen: { wat: string; wie: string; tegen: string | null; bijTaken: boolean }[] }
export function klantWeergave(r: Pick<Sparrapport, 'id' | 'titel' | 'bevindingen' | 'stappen' | 'verstuurd_op'>, sessieDag: string): KlantRapport {
  return {
    id: r.id, titel: r.titel, sessieDag, verstuurd_op: r.verstuurd_op,
    bevindingen: r.bevindingen.map((b) => b.tekst),
    stappen: r.stappen.map((s) => ({ wat: s.wat, wie: s.wie === 'klant' ? 'Jij' : 'NextGenMedia', tegen: s.tegen, bijTaken: s.wie === 'klant' && !!s.klanttaak_id })),
  }
}

/** De vaste sleutel van een taak uit een stap: dezelfde stap maakt nooit een tweede taak. */
export const stapRef = (rapportId: string, stapId: string) => `sparrapport:${rapportId}:${stapId}`
