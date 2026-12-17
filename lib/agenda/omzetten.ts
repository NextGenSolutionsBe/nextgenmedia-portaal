/**
 * Een taak of interne meeting uit de agenda omzetten (9 dec 2026, op vraag):
 * naar een afspraak met iemand van buiten (Google Meet of op locatie, met
 * uitnodiging) of naar een contentshoot. De nieuwe meeting of shoot krijgt
 * wat er op de taak stond; de taak zelf wordt nooit verwijderd: ze wordt
 * afgevinkt met een regel onderaan "Omgezet naar …", zodat ze bij Afgevinkt
 * blijft staan en niet dubbel in de kalender.
 */
import { plaatsVan, type Item } from './model'
import { KANTOOR } from '@/lib/meetings/model'

export type OmzetNaar = 'meet' | 'locatie' | 'shoot'

export const OMZET_LABEL: Record<OmzetNaar, string> = {
  meet: 'Afspraak met Google Meet',
  locatie: 'Afspraak op locatie',
  shoot: 'Contentshoot',
}

/** Dag en uur voor de nieuwe afspraak of shoot. Zonder uur: die dag, 10:00 tot 11:00. */
export function omzetMoment(i: Pick<Item, 'start_op' | 'eind_op' | 'heel_dag' | 'deadline_op'>, vandaag: string): { dag: string; vanMin: number; totMin: number; metUur: boolean } {
  const p = plaatsVan(i)
  if (p?.soort === 'rooster') return { dag: p.dag, vanMin: p.vanMin, totMin: Math.min(p.totMin, 1439), metUur: true }
  const d = p?.soort === 'dag' ? p.van : vandaag
  return { dag: d < vandaag ? vandaag : d, vanMin: 600, totMin: 660, metUur: false }
}

/** Een adres om mee te starten bij "op locatie": wat op de taak staat, anders ons kantoor. Online-links tellen niet. */
export function omzetLocatie(locatie: string | null | undefined): string {
  const l = (locatie ?? '').trim()
  return l && !/^https?:\/\//i.test(l) ? l : KANTOOR.adres
}

/** De regel onderaan de beschrijving van de oude taak. */
export function omzetNotitie(beschrijving: string | null, naar: OmzetNaar, wat: string, datum: string): string {
  const d = new Date(`${datum}T12:00:00Z`).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', timeZone: 'UTC' })
  const oud = (beschrijving ?? '').trimEnd()
  const regel = `**Omgezet ${d}:** naar ${OMZET_LABEL[naar].toLowerCase()}${wat.trim() ? ` (${wat.trim()})` : ''}. Deze taak blijft bewaard bij Afgevinkt.`
  return `${oud ? `${oud}\n\n` : ''}${regel}`
}

const tweeCijfers = (n: number) => String(n).padStart(2, '0')
const hhmm = (min: number) => `${tweeCijfers(Math.floor(min / 60) % 24)}:${tweeCijfers(min % 60)}`

/** Link naar de Shoot planner met dag, uur, titel, lijst, wie en de taak die omgezet wordt. */
export function shootOmzetLink(i: Pick<Item, 'id' | 'titel' | 'start_op' | 'eind_op' | 'heel_dag' | 'deadline_op' | 'lijst_id'>, emails: string[], vandaag: string): string {
  const m = omzetMoment(i, vandaag)
  const q = new URLSearchParams({ datum: m.dag })
  if (m.metUur) { q.set('van', hhmm(m.vanMin)); q.set('tot', hhmm(m.totMin)) }
  q.set('terug', 'agenda')
  if (i.lijst_id) q.set('lijst', i.lijst_id)
  if (emails.length) q.set('wie', emails.join(','))
  if (i.titel.trim()) q.set('titel', i.titel.trim().slice(0, 160))
  q.set('omzet', i.id)
  return `/admin/shoots/nieuw?${q.toString()}`
}

/** Mag deze taak omgezet worden? Enkel gewone agendataken (geen meetings uit de Inplanner, shoots of keren van een reeks). */
export function kanOmzetten(i: Pick<Item, 'bron' | 'status' | 'reeks'>): boolean {
  return i.bron === 'ag' && i.status !== 'klaar' && !i.reeks
}
