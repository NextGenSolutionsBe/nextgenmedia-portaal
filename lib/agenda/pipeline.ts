/**
 * Agenda → Pipeline (4 dec 2026). Vanuit een taak of interne meeting in de
 * agenda met één knop een kaart in de Pipeline maken (een mogelijk project, in
 * Afspraak) of de taak aan een bestaande kaart hangen.
 *
 * De koppeling is een gewone taak van de kaart (`opdracht_taken` met
 * `ag_item_id`), dezelfde als "Taak toevoegen" op de kaart. Zo staat de taak
 * meteen bij Taken op de kaart en volgt ze de agenda: afvinken, wie en de
 * deadline komen vanzelf mee. Eén kaart per taak (`aanvraag_sleutel`
 * `agenda:<item>`); nooit wordt er iets verwijderd.
 *
 * Pure regels, getest in tests/agenda-pipeline.test.ts.
 */
import { PROJECT_VERANTWOORDELIJKEN, projectVerantwoordelijke, type ProjectVerantwoordelijke } from '@/lib/opdrachten-kanban'

export type PipelineBedrijf = 'nextgenmedia' | 'nextgensolutions'

/** Wat iemand koos bij "In de Pipeline zetten". */
export type PipelineKeuze =
  | { soort: 'nieuw'; titel: string; client_id: string | null; klant_vrij: string | null; merk: PipelineBedrijf; verantwoordelijke: ProjectVerantwoordelijke | null }
  | { soort: 'bestaand'; id: string; naam: string }

/** Een kaart zoals de agenda ze toont (zoeken en de gekoppelde kaart). */
export type PipelineKaart = { id: string; naam: string; fase: string; bedrijf: PipelineBedrijf | null; verantwoordelijke: string | null }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** De sleutel van de koppeling: één kaart per agendataak. */
export const koppelSleutel = (itemId: string) => `agenda:${itemId}`

/** Wat er nog ontbreekt voor een nieuwe kaart; null = in orde. */
export function nieuweKaartFout(k: Extract<PipelineKeuze, { soort: 'nieuw' }>): string | null {
  if (!k.client_id && !(k.klant_vrij ?? '').trim()) return 'Wie is de klant of prospect?'
  if (k.client_id && !UUID.test(k.client_id)) return 'Kies de klant opnieuw.'
  if (!k.titel.trim()) return 'Waarover gaat het project?'
  if (k.merk !== 'nextgenmedia' && k.merk !== 'nextgensolutions') return 'Kies NextGenMedia of NextGenSolutions.'
  if (!k.verantwoordelijke || !(PROJECT_VERANTWOORDELIJKEN as readonly string[]).includes(k.verantwoordelijke)) return 'Kies wie verantwoordelijk is.'
  return null
}

/**
 * De vraag voor de Pipeline (POST /api/admin/opdrachten), exact zoals een
 * nieuwe kaart daar: in Afspraak (status open), met bron niet ingevuld.
 */
export function nieuweKaartBody(k: Extract<PipelineKeuze, { soort: 'nieuw' }>): Record<string, unknown> {
  return {
    titel: k.titel.trim().slice(0, 200),
    ...(k.client_id ? { client_id: k.client_id } : { klant_vrij: (k.klant_vrij ?? '').trim().slice(0, 120) }),
    merk: k.merk,
    verantwoordelijke: k.verantwoordelijke,
    status: 'open',
  }
}

/** Wie standaard verantwoordelijk is: jijzelf als je Marco, Bram of Chiara bent, anders nog niemand. */
export function standaardVerantwoordelijke(mijnNaam: string | null | undefined): ProjectVerantwoordelijke | null {
  const v = projectVerantwoordelijke((mijnNaam ?? '').trim().split(/\s+/)[0] ?? '')
  return v && v !== 'Gezamenlijke lead' ? v : null
}

/** De dag (Belgische tijd, JJJJ-MM-DD) van een agendataak: de deadline, anders wanneer je eraan werkt. */
export function taakDag(i: { deadline_op?: string | null; start_op?: string | null }): string | null {
  const iso = i.deadline_op || i.start_op
  if (!iso || !Number.isFinite(Date.parse(iso))) return null
  return new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
}

/** De regel op de kaart: "Taak uit de agenda: …" of "Meeting uit de agenda: …", met wanneer. */
export function koppelRegel(i: { titel: string; soort?: string | null; deadline_op?: string | null; start_op?: string | null }): string {
  const wat = i.soort === 'meeting' ? 'Meeting uit de agenda' : 'Taak uit de agenda'
  const iso = i.soort === 'meeting' ? i.start_op || i.deadline_op : i.deadline_op || i.start_op
  let wanneer = ''
  if (iso && Number.isFinite(Date.parse(iso))) {
    const d = new Date(iso)
    const dagTekst = d.toLocaleDateString('nl-BE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Brussels' })
    const uur = d.toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Brussels' })
    wanneer = i.soort === 'meeting' || (!i.deadline_op && i.start_op) ? `, ${dagTekst} ${uur}` : `, deadline ${dagTekst}`
  }
  return `${wat}: ${i.titel.trim().slice(0, 200)}${wanneer}`
}

/** Kaarten om aan te koppelen: zoeken op klant en titel, lopende kaarten eerst; afgerond en verloren niet. */
export function zoekKaarten<T extends { naam: string; afgesloten: boolean; bijgewerkt: string }>(kaarten: T[], zoek: string, max = 20): T[] {
  const woorden = zoek.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/\s+/).filter(Boolean)
  const plat = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  return kaarten
    .filter((k) => !k.afgesloten)
    .filter((k) => woorden.every((w) => plat(k.naam).includes(w)))
    .sort((a, b) => (a.bijgewerkt < b.bijgewerkt ? 1 : a.bijgewerkt > b.bijgewerkt ? -1 : 0))
    .slice(0, max)
}
