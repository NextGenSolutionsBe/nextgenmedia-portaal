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
  /** Deadline, anders wanneer je eraan werkt. */
  wanneer: string | null
  soortDatum: 'deadline' | 'gepland' | null
  /** Een deadline heeft altijd een uur; een taak zonder uur niet (haar tijdstip in de databank zegt niets). */
  metUur: boolean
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

type Tijden = { deadline_op: string | null; start_op: string | null; eind_op: string | null; heel_dag: boolean | null }

/** Tot wanneer je eraan werkt. Een taak tot middernacht (22:00–00:00) hoort nog bij de dag ervoor, zoals in de kalender. */
const eindVan = (t: Omit<Tijden, 'deadline_op'>): string | null =>
  t.eind_op && !t.heel_dag && t.start_op && Date.parse(t.eind_op) > Date.parse(t.start_op) ? new Date(Date.parse(t.eind_op) - 1).toISOString() : t.eind_op

/** Wat er op het scherm staat als "wanneer": de deadline, anders het begin op die dag, en bij meerdere dagen de laatste. */
export function wanneerVan(t: Tijden): Pick<MijnTaak, 'wanneer' | 'soortDatum' | 'metUur'> {
  if (t.deadline_op) return { wanneer: t.deadline_op, soortDatum: 'deadline', metUur: true }
  const eind = eindVan(t)
  const eenDag = t.start_op && eind && dagVan(t.start_op) === dagVan(eind)
  const tot = eind && t.eind_op && dagVan(eind) === dagVan(t.eind_op) ? t.eind_op : eind
  const wanneer = (eenDag ? t.start_op : tot ?? t.start_op) ?? null
  return { wanneer, soortDatum: wanneer ? 'gepland' : null, metUur: !!wanneer && !t.heel_dag }
}

/** In welke groep valt een taak? `vandaag` = yyyy-mm-dd in Belgische tijd. Een deadline die al voorbij is (ook vandaag) = te laat. */
export function groepVan(t: Tijden, vandaag: string, nu: Date = new Date()): Groep {
  const wanneer = t.deadline_op ?? eindVan(t) ?? t.start_op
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

