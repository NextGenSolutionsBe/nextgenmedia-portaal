/**
 * Doorverwijzingen (werking versie 3, fase 5, 28 nov 2026). Bij de bron
 * Doorverwezen kies je wie ons aanraadde: een klant of een vrije naam. Wordt de
 * nieuwe klant getekend, dan krijgt de verantwoordelijke een taak in de Agenda
 * "Persoonlijk cadeau voor …". Nooit een korting. Pure regels, getest in
 * tests/werking-v3-fase5.test.ts.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Doorverwezen: de nieuwe sleutel en die van vroeger. */
export const isDoorverwezen = (bron: string | null | undefined) => bron === 'doorverwezen' || bron === 'doorverwijzing'

export type Doorverwijzing = { door_client_id: string | null; door_naam: string | null }

/** Wie ons aanraadde: een klant (id) of een vrije naam. Een van beide is verplicht. */
export function controleerDoorverwijzing(b: { door_client_id?: unknown; door_naam?: unknown }): { ok: true; waarde: Doorverwijzing } | { ok: false; fout: string } {
  const id = typeof b.door_client_id === 'string' && UUID.test(b.door_client_id) ? b.door_client_id : null
  const naam = String(b.door_naam ?? '').replace(/\s+/g, ' ').trim().slice(0, 120) || null
  if (!id && (!naam || naam.length < 2)) return { ok: false, fout: 'Wie raadde ons aan? Kies een klant of vul een naam in.' }
  return { ok: true, waarde: { door_client_id: id, door_naam: id ? null : naam } }
}

/** De taak voor de verantwoordelijke: een persoonlijk cadeau, nooit een korting. */
export function cadeauTaak(i: { door: string; nieuweKlant: string; getekendOp: string }): { titel: string; beschrijving: string } {
  const dag = new Date(i.getekendOp).toLocaleDateString('nl-BE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Brussels' })
  return {
    titel: `Persoonlijk cadeau voor ${i.door}`,
    beschrijving: `${i.door} raadde ons ${i.nieuweKlant} aan. ${i.nieuweKlant} tekende op ${dag}.\n\nBedank met een persoonlijk cadeau. Nooit met een korting.`,
  }
}

/** De deadline van de cadeautaak: zoveel dagen na de handtekening (Instellingen → Werking → Klantcontact). */
export function cadeauDeadline(vandaag: string, dagen: number): string {
  const d = new Date(`${vandaag}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + Math.max(0, dagen))
  return d.toISOString().slice(0, 10)
}
