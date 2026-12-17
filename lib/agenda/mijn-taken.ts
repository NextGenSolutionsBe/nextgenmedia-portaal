/**
 * Mijn taken (2 dec 2026): regels die zowel de server als het scherm gebruiken.
 * Server: lib/agenda/mijn-taken-server.ts. Scherm: app/admin/agenda/mijn-taken-blok.tsx.
 */

export type Groep = 'telaat' | 'vandaag' | 'week' | 'later' | 'geen'
export const GROEPEN: { key: Groep; label: string }[] = [
  { key: 'telaat', label: 'Te laat' },
  { key: 'vandaag', label: 'Vandaag' },
  { key: 'week', label: 'Deze week' },
  { key: 'later', label: 'Later' },
  { key: 'geen', label: 'Zonder datum' },
]

export type MijnTaak = {
  id: string
  titel: string
  /** Deadline, anders het einde of begin van wanneer je eraan werkt. */
  wanneer: string | null
  soortDatum: 'deadline' | 'gepland' | null
  groep: Groep
  urgent: boolean
  pad: string
  /** Waar de taak vandaan komt: een projectkaart of een voorstel in de Pipeline. */
  link: { href: string; label: string } | null
  van: string | null
  nodig: { tekst: string; op: string } | null
}

export const TZ = 'Europe/Brussels'
const dagVan = (iso: string) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: TZ })
const plus = (dag: string, n: number) => { const d = new Date(`${dag}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

/** In welke groep valt een taak? `vandaag` = yyyy-mm-dd in Belgische tijd. Een deadline die al voorbij is (ook vandaag) = te laat. */
export function groepVan(t: { deadline_op: string | null; start_op: string | null; eind_op: string | null }, vandaag: string, nu: Date = new Date()): Groep {
  const wanneer = t.deadline_op ?? t.eind_op ?? t.start_op
  if (!wanneer) return 'geen'
  const d = dagVan(wanneer)
  if (d < vandaag) return 'telaat'
  if (d === vandaag) return t.deadline_op && Date.parse(t.deadline_op) < nu.getTime() ? 'telaat' : 'vandaag'
  // Deze week = tot en met zondag.
  const wd = new Date(`${vandaag}T12:00:00Z`).getUTCDay() || 7
  return d <= plus(vandaag, 7 - wd) ? 'week' : 'later'
}

/** Een regel "Nodig" onderaan de beschrijving: zichtbaar voor wie de taak opent, ook in de pdf en bij Dag afsluiten. */
export function nodigErbij(beschrijving: string | null, tekst: string, wie: string, op: Date = new Date()): string {
  const datum = op.toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', timeZone: TZ })
  const oud = (beschrijving ?? '').trimEnd()
  return `${oud ? `${oud}\n\n` : ''}**Nodig (${wie.split(' ')[0]}, ${datum}):** ${tekst.trim()}`
}

