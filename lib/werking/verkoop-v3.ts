/**
 * Werking versie 3, fase 5 (verkoop, 28 nov 2026): de instellingen van
 * klantcontact onder één sleutel van `werking` (`klantcontact`). Elke waarde
 * heeft een beginwaarde; leeg of ongeldig = die beginwaarde. Pure regels
 * (client-safe), getest in tests/werking-v3-fase5.test.ts.
 */

export type KlantcontactInstellingen = {
  /** Vanaf welke dag van de maand een klant die nog niet gebeld is in Op te volgen staat. */
  call_vanaf_dag: number
  /** Hoe lang de persoonlijke link naar het auditrapport werkt. */
  rapport_link_dagen: number
  /** Binnen hoeveel dagen na de handtekening de cadeautaak voor wie ons aanraadde klaar moet zijn. */
  cadeau_dagen: number
  /** Voorgestelde sms na een gemist belletje; leeg = de tekst uit de app (SMS_STANDAARD). */
  sms_tekst: string
}

export const STANDAARD_KLANTCONTACT: KlantcontactInstellingen = { call_vanaf_dag: 20, rapport_link_dagen: 30, cadeau_dagen: 7, sms_tekst: '' }

/** De sms als er niets ingesteld is. [voornaam], [afzender] en [bedrijf] vult de app in. */
export const SMS_STANDAARD = 'Hallo [voornaam], ik probeerde je net te bellen. Wanneer past het om even te praten? Groeten, [afzender] van [bedrijf]'

const getal = (v: unknown, std: number, min: number, max: number) => {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v)
  return Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : std
}

export function leesKlantcontact(ruw: unknown): KlantcontactInstellingen {
  const r = (ruw && typeof ruw === 'object' && !Array.isArray(ruw) ? ruw : {}) as Record<string, unknown>
  const S = STANDAARD_KLANTCONTACT
  return {
    call_vanaf_dag: getal(r.call_vanaf_dag, S.call_vanaf_dag, 1, 28),
    rapport_link_dagen: getal(r.rapport_link_dagen, S.rapport_link_dagen, 1, 120),
    cadeau_dagen: getal(r.cadeau_dagen, S.cadeau_dagen, 0, 60),
    sms_tekst: typeof r.sms_tekst === 'string' ? r.sms_tekst.replace(/\r\n/g, '\n').trim().slice(0, 500) : S.sms_tekst,
  }
}
