/**
 * Dagelijkse controle van de planning (30 nov 2026). Een persoonlijke
 * managementcontrole, geen taak voor wie gecontroleerd wordt.
 *
 * - Enkel de controleur (CONTROLE_DOOR, vaste afspraak: Bram) ziet en vinkt het.
 *   Wie gecontroleerd wordt (de planningspersoon uit Instellingen, standaard
 *   Chiara) en alle anderen zien het nergens: de server geeft niets terug.
 * - Per dag één vinkje (CONTROLE_LABEL, zet beide velden): enkel voor de dag
 *   zelf. Elke dag begint leeg; niets schuift door naar de volgende.
 * - Bewaard in planning_controles (RLS aan, geen policies: enkel de server).
 */

/** Wie controleert. Identiteit, geen tekst: blijft in de code zoals de vennoten. */
export const CONTROLE_DOOR = 'Bram'

export type ControleVeld = 'bekeken' | 'uitgevoerd'
export const CONTROLE_VELDEN: { key: ControleVeld; label: string }[] = [
  { key: 'bekeken', label: 'Dagelijkse planning bekeken' },
  { key: 'uitgevoerd', label: 'Alle geplande taken voor vandaag uitgevoerd' },
]
export const isControleVeld = (v: unknown): v is ControleVeld => v === 'bekeken' || v === 'uitgevoerd'

/**
 * Sinds 11 dec 2026 één afvinkmoment per dag (bewaart beide velden samen) en
 * enkel voor de dag zelf: in de dagweergave de getoonde dag, anders vandaag als
 * die in beeld is. Nooit een dag in de toekomst, nooit een rij dagen boven de agenda.
 */
export const CONTROLE_LABEL = 'Takenlijst en Media Planning gecontroleerd'
/** Afgevinkt zodra één van beide velden staat: wat vroeger apart afgevinkt was, blijft afgevinkt. */
export const isGecontroleerd = (d: { bekeken: boolean; uitgevoerd: boolean }) => d.bekeken || d.uitgevoerd
export function controleDag(dagen: string[], vandaag: string): string | null {
  const dag = dagen.length === 1 ? dagen[0] : dagen.includes(vandaag) ? vandaag : null
  return dag && dag <= vandaag ? dag : null
}

export type DagControle = { datum: string; bekeken: boolean; uitgevoerd: boolean; door: string | null }

/** Elke gevraagde dag met zijn eigen stand; een dag zonder rij is leeg (nooit die van gisteren). */
export function controlesVoorDagen(dagen: string[], rijen: { datum: string; bekeken: boolean; uitgevoerd: boolean; door?: string | null }[]): DagControle[] {
  const per = new Map(rijen.map((r) => [String(r.datum).slice(0, 10), r]))
  return dagen.map((d) => {
    const r = per.get(d)
    return { datum: d, bekeken: !!r?.bekeken, uitgevoerd: !!r?.uitgevoerd, door: r?.door ?? null }
  })
}

/** Taken van die persoon die op die dag stonden: hoeveel af (een hulp bij het tweede vinkje). */
export function takenVanDag(
  items: { soort: string; status: string; toegewezen: string[]; start_op: string | null; eind_op: string | null; deadline_op: string | null; bron: string }[],
  persoon: string, dag: string, dagVan: (iso: string) => string,
): { totaal: number; klaar: number } {
  const op = items.filter((i) => i.soort === 'taak' && (i.bron === 'ag' || i.bron === 'reeks') && i.toegewezen.includes(persoon)
    && ((i.start_op ?? i.eind_op ?? i.deadline_op) ? dagVan((i.start_op ?? i.eind_op ?? i.deadline_op)!) === dag : false))
  return { totaal: op.length, klaar: op.filter((i) => i.status === 'klaar').length }
}

/** Alleen geldige dagen, hoogstens zes weken in één vraag. */
export function geldigeDagen(van: string | null, tot: string | null): string[] | null {
  const ok = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(`${s}T12:00:00Z`))
  if (!ok(van) || !ok(tot) || tot < van) return null
  const uit: string[] = []
  for (let t = Date.parse(`${van}T12:00:00Z`); t <= Date.parse(`${tot}T12:00:00Z`) && uit.length <= 42; t += 86_400_000) uit.push(new Date(t).toISOString().slice(0, 10))
  return uit.length > 42 ? null : uit
}
