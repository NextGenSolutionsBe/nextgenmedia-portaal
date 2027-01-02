/**
 * Instellingen van werking versie 3 (28 nov 2026) voor fase 7, 8 en 9:
 * Metricool inplannen, klanten en betalingen, capaciteit en aanwerven.
 * Zelfde regels als `lib/werking/instellingen.ts`: elke waarde heeft een
 * beginwaarde, leeg of ongeldig = die beginwaarde. Namen staan hier nooit: wie
 * iets doet komt uit de domeinen (Instellingen → Werking) of uit Personeel.
 */

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const getal = (v: unknown, std: number, min: number, max: number): number => {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v)
  return Number.isFinite(n) && n >= min && n <= max ? n : std
}
const uur = (v: unknown, std: string): string => {
  const m = /^(\d{1,2})[:.u](\d{2})$/.exec(typeof v === 'string' ? v.trim() : '')
  if (!m) return std
  const u = Number(m[1]), mi = Number(m[2])
  return u <= 23 && mi <= 59 ? `${String(u).padStart(2, '0')}:${String(mi).padStart(2, '0')}` : std
}
const naam = (v: unknown): string => {
  const t = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 40) : ''
  return t && /^[\p{L}][\p{L} .'-]*$/u.test(t) ? t : ''
}

/** Fase 7: wat goedgekeurd is, plant de app in Metricool in. */
export type MetricoolInstellingen = {
  /** Aan = goedgekeurde posts gaan vanzelf naar Metricool (het concept daar wordt ingepland). */
  inplannen: boolean
  /** Het uur als de post in de app geen uur heeft en het concept in Metricool op een andere dag staat. */
  standaard_uur: string
  /** Minstens zoveel minuten vóór het moment, anders plant de app niet meer in (te laat). */
  min_minuten_vooraf: number
}

/** Fase 8: klanten en betalingen. Leeg bij een naam = de verantwoordelijke van het domein. */
export type KlantenInstellingen = {
  /** "Klant wacht op ons" wordt dringend na zoveel werkdagen. */
  eerste_antwoord_werkdagen: number
  /** Wie onbetaalde facturen bewaakt; leeg = de verantwoordelijke van Financiën & legal. */
  betalingen_bewaker: string
  /** Wie een klant mag stoppen, per tak; leeg = de verantwoordelijke van dat domein. */
  stoppen_media: string
  stoppen_solutions: string
  /** Een gunst per klant per kwartaal: daarboven een waarschuwing. */
  gunsten_per_kwartaal: number
}

/** Fase 9: na zoveel weken op rij rood: "Tijd om aan te werven". */
export type AanwervenInstellingen = { rode_weken: number }

export const STANDAARD_METRICOOL: MetricoolInstellingen = { inplannen: true, standaard_uur: '10:00', min_minuten_vooraf: 15 }
export const STANDAARD_KLANTEN: KlantenInstellingen = { eerste_antwoord_werkdagen: 1, betalingen_bewaker: '', stoppen_media: '', stoppen_solutions: '', gunsten_per_kwartaal: 1 }
export const STANDAARD_AANWERVEN: AanwervenInstellingen = { rode_weken: 4 }

/** Werkopdrachten voor medewerkers (29 nov 2026). */
export type WerkopdrachtInstellingen = {
  /** Opleveren door de medewerker zet de projectkaart op Afgerond (als alle werkopdrachten van de kaart klaar zijn). */
  project_afronden: boolean
  /** De medewerker zet taken op Ter controle; enkel wij zetten ze op Klaar. */
  taken_nakijken: boolean
  /** Nog niet geaccepteerd na zoveel dagen = Op te volgen. */
  antwoord_dagen: number
}
export const STANDAARD_WERKOPDRACHTEN: WerkopdrachtInstellingen = { project_afronden: true, taken_nakijken: false, antwoord_dagen: 2 }
export function leesWerkopdrachten(ruw: unknown): WerkopdrachtInstellingen {
  const r = obj(ruw), S = STANDAARD_WERKOPDRACHTEN
  return {
    project_afronden: typeof r.project_afronden === 'boolean' ? r.project_afronden : S.project_afronden,
    taken_nakijken: typeof r.taken_nakijken === 'boolean' ? r.taken_nakijken : S.taken_nakijken,
    antwoord_dagen: Math.round(getal(r.antwoord_dagen, S.antwoord_dagen, 0, 30)),
  }
}

export function leesMetricool(ruw: unknown): MetricoolInstellingen {
  const r = obj(ruw), S = STANDAARD_METRICOOL
  return {
    inplannen: typeof r.inplannen === 'boolean' ? r.inplannen : S.inplannen,
    standaard_uur: uur(r.standaard_uur, S.standaard_uur),
    min_minuten_vooraf: Math.round(getal(r.min_minuten_vooraf, S.min_minuten_vooraf, 0, 24 * 60)),
  }
}

export function leesKlanten(ruw: unknown): KlantenInstellingen {
  const r = obj(ruw), S = STANDAARD_KLANTEN
  return {
    eerste_antwoord_werkdagen: Math.round(getal(r.eerste_antwoord_werkdagen, S.eerste_antwoord_werkdagen, 0, 30)),
    betalingen_bewaker: naam(r.betalingen_bewaker),
    stoppen_media: naam(r.stoppen_media),
    stoppen_solutions: naam(r.stoppen_solutions),
    gunsten_per_kwartaal: Math.round(getal(r.gunsten_per_kwartaal, S.gunsten_per_kwartaal, 0, 20)),
  }
}

export function leesAanwerven(ruw: unknown): AanwervenInstellingen {
  return { rode_weken: Math.round(getal(obj(ruw).rode_weken, STANDAARD_AANWERVEN.rode_weken, 1, 26)) }
}
