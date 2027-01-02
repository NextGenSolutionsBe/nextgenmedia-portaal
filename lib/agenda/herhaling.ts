/**
 * Terugkerende taken (30 nov 2026). Per taak: elke dag, week, maand of jaar.
 *
 * Het echte werk gebeurt in de databank (trigger `ag_items_herhaal`, functie
 * `ag_items_volgende_keer`): zodra een taak met een herhaling afgevinkt wordt,
 * komt de volgende keer erbij, met dezelfde titel, beschrijving, map, klant,
 * labels en mensen. Overal waar je afvinkt (taakvenster, kalender, Dag afsluiten,
 * Command Center) werkt het dus hetzelfde. Eén opvolger per taak (unieke sleutel
 * op `herhaald_van`): twee keer afvinken of heropenen en opnieuw afvinken maakt
 * nooit een tweede.
 *
 * De volgende keer = de datum van de taak plus de stap, en nooit in het verleden:
 * staat die nog vóór vandaag (te laat afgevinkt), dan schuift ze verder tot
 * vandaag of later. Een taak op de 29ste, 30ste of 31ste houdt die dag: na 28 feb komt
 * weer 31 mrt (`velden.herhaal_dag`, gezet door de databank zolang de maand te kort is).
 * Uren blijven gelijk (Brusselse tijd). Deze functie rekent
 * hetzelfde, enkel om het in het scherm te tonen.
 */

export type Herhaling = 'dag' | 'week' | 'maand' | 'jaar'
export const HERHALINGEN: { key: Herhaling; label: string; kort: string }[] = [
  { key: 'dag', label: 'Elke dag', kort: 'dagelijks' },
  { key: 'week', label: 'Elke week', kort: 'wekelijks' },
  { key: 'maand', label: 'Elke maand', kort: 'maandelijks' },
  { key: 'jaar', label: 'Elk jaar', kort: 'jaarlijks' },
]
export const isHerhaling = (v: unknown): v is Herhaling => v === 'dag' || v === 'week' || v === 'maand' || v === 'jaar'
export const herhalingLabel = (h: Herhaling | null | undefined) => HERHALINGEN.find((x) => x.key === h)?.label ?? null

const ymd = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
const dagenIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()

/** De dag van de maand waar de taak eigenlijk op valt: de eigen dag, of de bewaarde als ze nu op het einde van een te korte maand staat. */
export function herhaalDag(datum: string, velden: Record<string, unknown> | null | undefined): number {
  const [y, m, d] = datum.split('-').map(Number)
  const v = Number(velden?.herhaal_dag)
  return d === dagenIn(y, m) && v > d && v <= 31 ? v : d
}

/** Datum (jjjj-mm-dd) plus n stappen, zoals Postgres: een maand na 31 jan = 28/29 feb. `opDag` = de dag van de maand (standaard die van de datum). */
export function plusStap(datum: string, h: Herhaling, n: number, opDag?: number): string {
  const [y, m, d] = datum.split('-').map(Number)
  if (h === 'dag' || h === 'week') {
    const t = Date.UTC(y, m - 1, d) + (h === 'dag' ? 1 : 7) * n * 86_400_000
    return new Date(t).toISOString().slice(0, 10)
  }
  const maanden = h === 'maand' ? n : 12 * n
  const totaal = (y * 12 + (m - 1)) + maanden
  const ny = Math.floor(totaal / 12), nm = (totaal % 12) + 1
  return ymd(ny, nm, Math.min(opDag ?? d, dagenIn(ny, nm)))
}

/** De dag van de volgende keer: de datum van de taak plus stappen tot vandaag of later. Zonder datum: vanaf vandaag. */
export function volgendeKeer(datum: string | null, h: Herhaling, vandaag: string, velden?: Record<string, unknown> | null): string {
  const basis = datum ?? vandaag
  const opDag = herhaalDag(basis, velden)
  let n = 1
  let uit = plusStap(basis, h, n, opDag)
  while (uit < vandaag && n < 2000) uit = plusStap(basis, h, ++n, opDag)
  return uit
}
