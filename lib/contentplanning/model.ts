// Contentplanning — PUUR model (client-safe, getest in tests/contentplanning.test.ts).
//
// Chiara’s workflow: drie reeksen per maand (1 scripts & kwartaalmeetings,
// 2 content maken & shoots, 3 aanpassingen, definitief inplannen &
// statistieken), klanten in batches, per klant een ritme (maandelijks of
// driemaandelijks) en per activiteit een eigen afspraak. Een cyclus = één
// maand voor één klant; de taken daarvan worden één keer klaargezet en zijn
// daarna gewoon bewerkbaar. Niets hieronder verzint datums: reeksen per dag
// komen uit de bestaande Maandplanning (standaard + handmatige aanpassingen).

// ── Maandplanning-fases (bron van de reeksen per dag) ───────────────────────
import type { WerkSoort } from '@/lib/werking/instellingen'
export type FaseKey = 'ideeen' | 'intakes' | 'scripts' | 'shoots' | 'edit' | 'feedback' | 'aanpassingen' | 'stats'
export const FASE_KEYS: FaseKey[] = ['ideeen', 'intakes', 'scripts', 'shoots', 'edit', 'feedback', 'aanpassingen', 'stats']
export const FASE_LABEL: Record<FaseKey, string> = {
  ideeen: 'Contentkalender & scripts', intakes: 'Intakes & meetings', scripts: 'Aanpassingen kalender/scripts', shoots: 'Contentshoots',
  edit: 'Editen & inplannen', feedback: 'Klantfeedback', aanpassingen: 'Aanpassingen verwerken', stats: 'Statistieken',
}

/** Standaardfases voor werkdag i (1-based) van `totaal` werkdagen — exact de bestaande Maandplanning. */
export function standaardFases(i: number, totaal: number): FaseKey[] {
  const c: FaseKey[] = []
  if (i >= 1 && i <= 2) c.push('ideeen')
  if (i >= 3 && i <= 5) c.push('intakes')
  if (i >= 6 && i <= 8) c.push('scripts')
  if (i >= 6 && i <= 13) c.push('shoots')
  if (i >= 11 && i <= 18) c.push('edit')
  if (i >= 19 && i <= 21) c.push('feedback')
  if (i >= 19 && i <= 22) c.push('aanpassingen')
  if (i === totaal) c.push('stats')
  return c
}

// ── Datums (strings, UTC-rekenen) ───────────────────────────────────────────
const ms = (d: string) => { const [y, m, dd] = d.split('-').map(Number); return Date.UTC(y, m - 1, dd) }
const iso = (t: number) => new Date(t).toISOString().slice(0, 10)
export const plusDagen = (d: string, n: number) => iso(ms(d) + n * 86_400_000)
/** 1 = maandag … 7 = zondag. */
export const weekdagNr = (d: string) => ((new Date(ms(d)).getUTCDay() + 6) % 7) + 1
export const isWerkdag = (d: string) => weekdagNr(d) <= 5
export const maandVan = (d: string) => d.slice(0, 7)
export const maandStart = (ym: string) => `${ym}-01`
export function maandEind(ym: string): string { const [y, m] = ym.split('-').map(Number); return iso(Date.UTC(y, m, 0)) }
export function plusMaanden(ym: string, n: number): string { const [y, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7) }
export const maandag = (d: string) => plusDagen(d, -(weekdagNr(d) - 1))
export function werkdagenVanMaand(ym: string): string[] {
  const uit: string[] = []
  for (let d = maandStart(ym); maandVan(d) === ym; d = plusDagen(d, 1)) if (isWerkdag(d)) uit.push(d)
  return uit
}
/** n werkdagen na `d` (weekends tellen niet). 0 = dezelfde dag. */
export function plusWerkdagen(d: string, n: number): string {
  let x = d, over = Math.max(0, Math.round(n))
  while (over > 0) { x = plusDagen(x, 1); if (isWerkdag(x)) over-- }
  return x
}

// ── Reeksen ─────────────────────────────────────────────────────────────────
export type Reeks = 1 | 2 | 3
export const REEKSEN: { nr: Reeks; label: string; kort: string; kleur: string; zacht: string }[] = [
  // Kleuren komen uit de --cp-r*-variabelen (app/globals.css).
  { nr: 1, label: 'Reeks 1 · Contentkalender en meeting', kort: 'R1', kleur: 'bg-cp-r1', zacht: 'bg-cp-r1-zacht' },
  { nr: 2, label: 'Reeks 2 · Shoot en editen', kort: 'R2', kleur: 'bg-cp-r2', zacht: 'bg-cp-r2-zacht' },
  { nr: 3, label: 'Reeks 3 · Feedback, verwerken en statistieken', kort: 'R3', kleur: 'bg-cp-r3', zacht: 'bg-cp-r3-zacht' },
]
export const isReeks = (v: unknown): v is Reeks => v === 1 || v === 2 || v === 3

/** Fases van elke dag in de maand: standaard per werkdag, tenzij de Maandplanning ze aanpaste. */
export function fasesVanMaand(ym: string, aanpassingen: Record<string, string[]>): Map<string, FaseKey[]> {
  const uit = new Map<string, FaseKey[]>()
  const wd = werkdagenVanMaand(ym)
  wd.forEach((d, i) => uit.set(d, standaardFases(i + 1, wd.length)))
  for (const [d, cats] of Object.entries(aanpassingen)) if (maandVan(d) === ym) uit.set(d, cats.filter((c): c is FaseKey => (FASE_KEYS as string[]).includes(c)))
  return uit
}
export function reeksenVanDag(fases: FaseKey[], koppeling: Record<string, Reeks>): Reeks[] {
  return [...new Set(fases.map((f) => koppeling[f]).filter(isReeks))].sort()
}

// ── Onderdelen, statussen, routine: allemaal aanpasbaar ─────────────────────
export type Ritme = 'maandelijks' | 'driemaandelijks'
export type ActiviteitRitme = 'elke_cyclus' | 'per_kwartaal' | 'nvt'
export const ACTIVITEIT_RITME_LABEL: Record<ActiviteitRitme, string> = { elke_cyclus: 'Elke cyclus', per_kwartaal: 'Per kwartaal', nvt: 'Niet van toepassing' }
export type Onderdeel = { key: string; label: string; reeks: Reeks | null; standaard: ActiviteitRitme; actief: boolean }
export type Status = { key: string; label: string; kleur: string; klaar: boolean }
export type Routine = { key: string; titel: string; dagen: number[] }
export type Link = { label: string; url: string }

export type CpInstellingen = {
  onderdelen: Onderdeel[]
  statussen: Status[]
  /** Termijn voor aanpassingen in werkdagen, vanaf het moment dat de feedback binnen is. */
  aanpassing_werkdagen: number
  /** Standaard goedkeuringstermijn in werkdagen; null = per klant in te vullen. */
  goedkeuring_werkdagen: number | null
  /** Welke Maandplanning-fase hoort bij welke reeks. */
  fase_reeks: Record<string, Reeks>
  routine_naam: string
  routine: Routine[]
  routine_links: Link[]
  /** Werkwijze (stappenplan) per reeks, sleutel '1' | '2' | '3', in het tekstformaat van `leesWerkwijze`. */
  reeks_detail: Record<string, string>
  /** Wie de reeks doet (rol of naam), sleutel '1' | '2' | '3' (fase 6, punt 68). Leeg = de planningspersoon. */
  reeks_rol: Record<string, string>
  /** Vaste klant met een eigen workflow (INN · K · J): taken op vaste weekdagen (of één keer per week). */
  vaste_naam: string
  vaste_sub: string
  vaste_taken: VasteTaak[]
  /** Klanten die niet op het Klantenbatches-bord horen (bv. geen social media). */
  bord_verborgen: string[]
  /** Meetings inplannen (reeks 3): klanten die niet in de lijst horen (bv. de eigen merken). */
  meeting_verborgen: string[]
  /** Meetings inplannen: extra rijen zonder eigen socialmediadienst (INN · K · J, samen één klant). client_id = link naar de klantfiche, of null. */
  meeting_extra: MeetingExtra[]
  /** Vervolgstappen bij elke klant in een reeks (bv. reeks 1: kalender naar Bram, shootbriefing), afvinken per maand. */
  reeks_vervolg: KlantTaak[]
}
export type MeetingExtra = { key: string; naam: string; client_id: string | null }

/** Reeks 3: samen met Meetings inplannen (zelfde klanten), per rij af te vinken voor de volgende maand. */
export const shootHerinnering = (maandNaam: string) => `Contentshoots voor ${maandNaam} vastleggen`
/**
 * De klanten waarvoor we social media doen, één lijst voor de hele Media Planning
 * (11 dec 2026): Meetings inplannen, Contentshoots, Feedback mondeling en Ideeën &
 * concepten gebruiken exact dezelfde rijen. = klanten met de dienst social media,
 * zonder wie niet op het klantenbord hoort of geen meeting krijgt (eigen merken),
 * plus de extra rijen (INN · K · J, samen één klant). Alfabetisch, extra rijen achteraan.
 */
export type KlantRij = { sleutel: string; naam: string; clientId: string | null; extra: boolean }
export function klantRijen(p: {
  klanten: { id: string; company_name: string }[]; socialKlanten: string[]
  bord_verborgen: string[]; meeting_verborgen: string[]; meeting_extra: MeetingExtra[]
}): KlantRij[] {
  const weg = new Set([...p.bord_verborgen, ...p.meeting_verborgen])
  const viaExtra = new Set(p.meeting_extra.map((e) => e.client_id).filter(Boolean))
  const social = new Set(p.socialKlanten)
  const gewoon = p.klanten.filter((k) => social.has(k.id) && !weg.has(k.id) && !viaExtra.has(k.id))
    .sort((a, b) => a.company_name.localeCompare(b.company_name, 'nl'))
    .map((k) => ({ sleutel: k.id, naam: k.company_name, clientId: k.id, extra: false }))
  return [...gewoon, ...p.meeting_extra.map((e) => ({ sleutel: e.key, naam: e.naam, clientId: e.client_id, extra: true }))]
}

/**
 * Feedback mondeling (11 dec 2026): de klanten waarvoor we die maand content maken.
 * Staat het klantenbord van die maand ingevuld (minstens één ✓), dan wie erop staat;
 * anders iedereen. Extra rijen (INN · K · J, wekelijks werk) en wie die maand al
 * feedback heeft, staan er altijd. Enkel rijen met een klant: feedback hoort bij een klant.
 */
export function feedbackRijen(rijen: KlantRij[], bord: { client_id: string; maand: string; actief: boolean }[], maand: string, metFeedback: Set<string>): KlantRij[] {
  const aan = new Set(bord.filter((c) => c.maand === maand && c.actief).map((c) => c.client_id))
  return rijen.filter((r) => !!r.clientId && (aan.size === 0 || r.extra || aan.has(r.clientId) || metFeedback.has(r.clientId)))
}

/** Ideeën & concepten: optioneel voor welke maand, vanaf deze maand tot een jaar verder. */
export function ideeMaanden(vandaagMaand: string): string[] {
  return Array.from({ length: 13 }, (_, i) => plusMaanden(vandaagMaand, i))
}

/** Afvinken van een contentshoot: per rij (klant-id of extra sleutel) en shootmaand, datum = eerste dag van deze maand. */
export const shootSleutel = (rij: string) => `shoot:${rij}`

/**
 * Contentshoots: dezelfde drie keuzes als de meetings (30 nov 2026). Bewaard in
 * cp_routine_checks: Ingepland = de oude afvinking (`shoot:<rij>:<maand>`, dus
 * wat al vastgelegd was blijft Ingepland), de andere twee met hun status erachter.
 */
export type ShootStatus = 'nodig' | 'ingepland' | 'niet_nodig'
export const SHOOT_STATUSSEN: ShootStatus[] = ['nodig', 'ingepland', 'niet_nodig']
export const shootStatusSleutel = (rij: string, shootMaand: string, s: ShootStatus) =>
  s === 'ingepland' ? `${shootSleutel(rij)}:${shootMaand}` : `${shootSleutel(rij)}:${shootMaand}:${s}`
/** De status van een rij uit de afvinkingen van die maand (Ingepland gaat voor als er toch twee staan). */
export function shootStatusUit(keys: Set<string>, rij: string, shootMaand: string): ShootStatus | null {
  for (const s of ['ingepland', 'niet_nodig', 'nodig'] as ShootStatus[]) if (keys.has(shootStatusSleutel(rij, shootMaand, s))) return s
  return null
}
/** Beslist = Ingepland of Niet nodig, net als bij de meetings. */
export const shootBeslist = (s: ShootStatus | null) => s === 'ingepland' || s === 'niet_nodig'
/** Afvinken van een vervolgstap: per klant en stap, datum = eerste dag van de maand. */
export const vervolgSleutel = (clientId: string, key: string) => `vs:${clientId}:${key}`

/**
 * Geldt een aandachtspunt voor de contentkalender (cp_notities, soort 'kalender')
 * in de periode van–tot (maanden 'JJJJ-MM', null = open)? Zonder maand: altijd.
 */
export function kalenderPuntGeldt(p: { maand: string | null; tot_maand?: string | null }, van: string | null, tot: string | null): boolean {
  if (!p.maand) return true
  const eind = p.tot_maand && p.tot_maand >= p.maand ? p.tot_maand : p.maand
  return (!tot || p.maand <= tot) && (!van || eind >= van)
}

/** Extra meetingrijen nakijken: sleutel, naam, eventueel een klant-id. */
export function leesMeetingExtra(v: unknown): MeetingExtra[] {
  if (!Array.isArray(v)) return []
  return v.slice(0, 20).map((x) => {
    const r = (x ?? {}) as Record<string, unknown>
    const key = String(r.key ?? '').replace(/[^a-z0-9_]/gi, '').slice(0, 30)
    const naam = String(r.naam ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)
    const cid = typeof r.client_id === 'string' && /^[0-9a-f-]{36}$/i.test(r.client_id) ? r.client_id : null
    return key && naam ? { key, naam, client_id: cid } : null
  }).filter((x): x is MeetingExtra => !!x)
}
/** `dagen`: 1 = maandag … 5 = vrijdag. Leeg = één keer per week, op een dag naar keuze. */
/** `rol`: wie de taak doet (rolsjabloon of naam, verbeterplan fase 6, punt 68). Leeg = de planningspersoon. */
export type VasteTaak = { key: string; titel: string; detail: string; dagen?: number[]; rol?: string; soort?: WerkSoort }

/** Een rol netjes: tekst, hoogstens 40 tekens; leeg = niets. */
export const leesRol = (v: unknown): string | undefined => { const t = typeof v === 'string' ? v.trim().slice(0, 40) : ''; return t || undefined }
export const leesSoort = (v: unknown): WerkSoort | undefined => (v === 'management' || v === 'uitvoering' || v === 'shoot' ? v : undefined)

/** Planning Media (28 nov 2026): het soort werk van een reeks, als de reeks zelf geen naam heeft. */
export const REEKS_SOORT: Record<Reeks, WerkSoort> = { 1: 'management', 2: 'uitvoering', 3: 'management' }

/**
 * Wie doet deze taak? Een eigen naam op de taak gaat voor, dan de eigenaar van
 * het soort werk (Instellingen → Werking). Zonder soort: management. De oude
 * tekst "Taak Bram: …" in een titel telt niet meer: de eigenaar komt uit het soort.
 */
export function wieDoet(t: { rol?: string; soort?: WerkSoort }, eigenaars: Record<WerkSoort, string>, std: WerkSoort = 'management'): string {
  return t.rol?.trim() || eigenaars[t.soort ?? std]
}

/**
 * Extra taak bij één klant, telkens die klant in de gekozen reeks zit. Afvinken
 * per maand. Staat in cp_klanten.extra_taken. `algemeen`: een reminder die
 * bovenaan de reeks staat zodra die begint, ook als de klant er die maand niet
 * in zit (bv. Verheyen bij reeks 1: meeting einde van de maand vastleggen).
 */
export type KlantTaak = { key: string; titel: string; reeks: Reeks; algemeen?: boolean; soort?: WerkSoort; rol?: string }

/** Weekdagen nakijken: enkel 1 tot 5, zonder dubbels, gesorteerd. */
export function leesDagen(v: unknown): number[] {
  if (!Array.isArray(v)) return []
  return [...new Set(v.map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 5))].sort((a, b) => a - b)
}
export const isDagtaak = (t: Pick<VasteTaak, 'dagen'>) => !!t.dagen?.length
/** Welke vaste taken horen bij deze dag? Dagtaken van die weekdag plus de weektaken. */
export const vasteTakenVanDag = (taken: VasteTaak[], datum: string): VasteTaak[] =>
  taken.filter((t) => !isDagtaak(t) || t.dagen!.includes(weekdagNr(datum)))
const DAG_NAAM = ['maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag']
/** "Elke dag", "dinsdag", "dinsdag en vrijdag", of "één keer per week". */
export function dagenLabel(dagen: number[] | undefined): string {
  const d = leesDagen(dagen)
  if (!d.length) return 'één keer per week'
  if (d.length === 5) return 'elke dag'
  const n = d.map((x) => DAG_NAAM[x - 1])
  return n.length === 1 ? n[0] : `${n.slice(0, -1).join(', ')} en ${n[n.length - 1]}`
}

export function leesKlantTaken(v: unknown): KlantTaak[] {
  if (!Array.isArray(v)) return []
  return v.slice(0, 20).map((t) => {
    const r = (t ?? {}) as Record<string, unknown>
    const titel = String(r.titel ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)
    const reeks = Number(r.reeks)
    const key = String(r.key ?? '').replace(/[^a-z0-9_]/gi, '').slice(0, 30)
    const soort = leesSoort(r.soort)
    const rol = leesRol(r.rol)
    return titel && isReeks(reeks) && key ? { key, titel, reeks, ...(r.algemeen === true ? { algemeen: true } : {}), ...(soort ? { soort } : {}), ...(rol ? { rol } : {}) } : null
  }).filter((t): t is KlantTaak => !!t)
}
/** Afvinken van een klanttaak: per klant, taak en maand (datum = eerste dag van de maand). */
export const klantTaakSleutel = (clientId: string, key: string) => `kt:${clientId}:${key}`

export const STANDAARD_STATUSSEN: Status[] = [
  { key: 'nog_in_te_plannen', label: 'Nog in te plannen', kleur: 'bg-white text-gray-800 border-gray-300', klaar: false },
  { key: 'ingepland', label: 'Ingepland', kleur: 'bg-blue-50 text-blue-800 border-blue-300', klaar: false },
  { key: 'in_uitvoering', label: 'In uitvoering', kleur: 'bg-amber-50 text-amber-900 border-amber-300', klaar: false },
  { key: 'wacht_op_klant', label: 'Wacht op klant', kleur: 'bg-purple-50 text-purple-800 border-purple-300', klaar: false },
  { key: 'afgerond', label: 'Afgerond', kleur: 'bg-[#166534] text-white border-[#166534]', klaar: true },
  { key: 'nvt', label: 'Niet van toepassing', kleur: 'bg-gray-100 text-gray-500 border-gray-200', klaar: true },
]

export const STANDAARD_CP: CpInstellingen = {
  onderdelen: [
    { key: 'script', label: 'Contentkalender en scripts', reeks: 1, standaard: 'elke_cyclus', actief: true },
    { key: 'meeting', label: 'Kwartaalmeeting', reeks: 1, standaard: 'per_kwartaal', actief: true },
    { key: 'shoot', label: 'Shoot', reeks: 2, standaard: 'elke_cyclus', actief: true },
    { key: 'edit', label: 'Editen', reeks: 2, standaard: 'elke_cyclus', actief: true },
    { key: 'feedback', label: 'Feedback en goedkeuring', reeks: 3, standaard: 'elke_cyclus', actief: true },
    { key: 'aanpassingen', label: 'Aanpassingen', reeks: 3, standaard: 'elke_cyclus', actief: true },
    { key: 'inplannen', label: 'Definitief inplannen', reeks: 3, standaard: 'elke_cyclus', actief: true },
    { key: 'statistieken', label: 'Statistieken', reeks: 3, standaard: 'elke_cyclus', actief: true },
  ],
  statussen: STANDAARD_STATUSSEN,
  aanpassing_werkdagen: 3,
  goedkeuring_werkdagen: null,
  fase_reeks: { ideeen: 1, intakes: 1, scripts: 1, shoots: 2, edit: 2, feedback: 3, aanpassingen: 3, stats: 3 },
  routine_naam: 'Inner Stance',
  // De dagelijkse Inner Stance-checks zijn vervangen door de weektaken van INN · K · J (vaste_taken).
  routine: [],
  routine_links: [
    { label: 'Notion', url: 'https://www.notion.so' },
    { label: 'Frame.io', url: 'https://app.frame.io' },
    { label: 'Metricool', url: 'https://app.metricool.com/login' },
  ],
  reeks_detail: {
    // Welke klanten aan de beurt zijn (1 of 3 maanden, meeting of niet), toont de app zelf
    // bovenaan reeks 1 (werkwijze1Beurten); daar is geen aparte stap meer voor nodig.
    1: `! Eerste werkdag van de maand: reeksen verschuiven en de klantenbatches (badges) van de klanten aanpassen.
# Contentkalender genereren [portaal]
- Per klant genereren voor 1 of 3 maanden
# Content invullen [Claude]
- Bestaande klant: eerst evalueren wat beter kan dan vorige periode
- De aandachtspunten van de klant komen vanzelf mee (klantfiche → Voor de contentkalender)
- Richting meegeven
- Claude levert: concept per post, concept per story, scripts bij reels
# Reelscripts doornemen met de verantwoordelijke van Media
# Contentkalender nakijken in de app [portaal]
- Nakijken of elke post een datum, kanaal en type heeft
# Contentkalender doorgeven aan de verantwoordelijke van Media
- Na elke klant: de kalender doorgeven aan de verantwoordelijke van Media
- Afvinken bij de klant in reeks 1
# Shootbriefings opstellen en doorsturen
- Per klant de shootbriefing opstellen
- Doorsturen naar de klant
- Afvinken bij de klant in reeks 1
# Meetings
- Werk inplannen 1 à 2 dagen vóór elke meeting
## Onboarding
- Verloop volgen uit het portaal
## Kwartaalmeeting
- Statistieken
- Ontbrekende content opvragen
- Content shoot vastleggen
# Laatste dag: alle aanpassingen doorvoeren [Claude]
- Aparte taak: van alle klanten, in alle kalenders tegelijk
- Alles uit de meetings meenemen
- Posts en scripts worden aangepast in het portaal`,
    // Materiaal zoeken staat eerst: je moet weten waar het materiaal staat voor je kan plannen of editen.
    2: `! Pitch Please als eerste editen.
# Materiaal zoeken
- Altijd eerst de app checken voor nieuwe foto's van projecten
- Contentshoots: in de map met naam 'video's RAW F maand x V maand x - maand y'
- Per klant: zie "Materiaal per klant" bovenaan
# Volgorde bepalen
- Per klant vastleggen wanneer je edit, op basis van de shootdata
# Posts & stories [Claude Design]
- Input geven: welke foto's, aantal slides
- Bijsturen
- Inplannen als draft
# Reels
- Zelf editen
- Captions door AI, met input over de inhoud
- Als draft in Metricool
# Afronden per klant
- Alles compleet: posts, stories, reels, captions
- Metricool nakijken
- Doorsturen ter goedkeuring
# Opvolgtaak zetten [Agenda]
- Werkdagen tellen vanaf het versturen
- Op die datum: "Aanpassingen + definitief inplannen"
## Termijn
- 3 werkdagen · alle klanten
- 7 werkdagen · Pitch Please
# Goedkeuringstermijn aanduiden [portaal]
- Aanduiden dat de termijn loopt vanaf vandaag
- Klant krijgt zo te zien hoeveel dagen er nog zijn
- Mail sturen naar de klant`,
    3: `# Meetings inplannen voor begin volgende maand (eerste dag van reeks 3)
- Per klant bekijken of er een meeting nodig is
- Link en mail sturen
# Contentshoots vastleggen voor volgende maand (eerste dag van reeks 3)
- Afvinken in de lijst zodra de datum vastligt
# Aanpassingen + definitief inplannen
- Feedback verwerken
- Definitief inplannen in Metricool
- Afvinken in Content Calendar
# Statistieken [Metricool]
## Nieuwe klant
- Automatische stats aanvinken
- Doorsturing instellen
## Bestaande klant
- Doorsturing checken`,
  },
  reeks_rol: {},
  vaste_naam: 'INN · K · J',
  vaste_sub: 'Inner Stance en de persoonlijke kanalen van Kristof en Johan',
  // Straight Line Leadership, community management en content inplannen horen niet meer in de planning (11 dec 2026).
  vaste_taken: [
    { key: 'inn_kristof', titel: 'Content van Kristof inplannen', detail: '', dagen: [2] },
    { key: 'inn_copy', titel: "Copy's aanpassen", dagen: [4], detail: `# In Notion controleren
- Staat er voor de week erna ‘Copy changes needed’?
# Indien nodig [Claude]
- Claude inschakelen om de copy aan te passen
- De wijzigingen controleren
- Status op ‘Copy ready for review’ zetten` },
  ],
  bord_verborgen: [],
  meeting_verborgen: [],
  // INN, K en J zijn samen één klant: één rij (de sleutel bleef, zodat wat al afgevinkt is blijft staan).
  meeting_extra: [{ key: 'inn_sll_k_j', naam: 'INN · K · J', client_id: null }],
  reeks_vervolg: [
    { key: 'kalender_bram', titel: 'Contentkalender genereren', reeks: 1, soort: 'management' },
    { key: 'shootbriefing', titel: 'Shootbriefing opstellen & doorsturen', reeks: 1, soort: 'shoot' },
  ],
}

/** Instellingen uit de databank, aangevuld met de standaard (nooit een leeg scherm). */
export function leesCp(ruw: unknown): CpInstellingen {
  const r = (ruw && typeof ruw === 'object' ? ruw : {}) as Partial<CpInstellingen>
  const s = { ...STANDAARD_CP, ...r }
  return {
    ...s,
    onderdelen: Array.isArray(r.onderdelen) && r.onderdelen.length ? r.onderdelen : STANDAARD_CP.onderdelen,
    statussen: Array.isArray(r.statussen) && r.statussen.length ? r.statussen : STANDAARD_CP.statussen,
    routine: Array.isArray(r.routine) ? r.routine : STANDAARD_CP.routine,
    routine_links: Array.isArray(r.routine_links) ? r.routine_links : STANDAARD_CP.routine_links,
    fase_reeks: { ...STANDAARD_CP.fase_reeks, ...(r.fase_reeks ?? {}) },
    reeks_detail: { ...STANDAARD_CP.reeks_detail, ...(r.reeks_detail && typeof r.reeks_detail === 'object' ? r.reeks_detail : {}) },
    vaste_naam: typeof r.vaste_naam === 'string' && r.vaste_naam.trim() ? r.vaste_naam : STANDAARD_CP.vaste_naam,
    vaste_sub: typeof r.vaste_sub === 'string' ? r.vaste_sub : STANDAARD_CP.vaste_sub,
    vaste_taken: Array.isArray(r.vaste_taken) ? r.vaste_taken.filter((t) => t && typeof t.key === 'string').map((t) => ({ key: t.key, titel: String(t.titel ?? ''), detail: String(t.detail ?? ''), dagen: leesDagen(t.dagen), ...(leesRol(t.rol) ? { rol: leesRol(t.rol) } : {}), ...(leesSoort(t.soort) ? { soort: leesSoort(t.soort) } : {}) })) : STANDAARD_CP.vaste_taken,
    reeks_rol: Object.fromEntries(['1', '2', '3'].flatMap((k) => { const v = leesRol((r.reeks_rol as Record<string, unknown> | undefined)?.[k]); return v ? [[k, v]] : [] })),
    bord_verborgen: Array.isArray(r.bord_verborgen) ? r.bord_verborgen.filter((x): x is string => typeof x === 'string') : [],
    meeting_verborgen: Array.isArray(r.meeting_verborgen) ? r.meeting_verborgen.filter((x): x is string => typeof x === 'string') : [],
    meeting_extra: Array.isArray(r.meeting_extra) ? leesMeetingExtra(r.meeting_extra) : STANDAARD_CP.meeting_extra,
    reeks_vervolg: Array.isArray(r.reeks_vervolg) ? leesKlantTaken(r.reeks_vervolg) : STANDAARD_CP.reeks_vervolg,
    aanpassing_werkdagen: Number.isFinite(Number(r.aanpassing_werkdagen)) ? Math.max(0, Math.round(Number(r.aanpassing_werkdagen))) : 3,
    goedkeuring_werkdagen: r.goedkeuring_werkdagen === null || r.goedkeuring_werkdagen === undefined ? null : Math.max(0, Math.round(Number(r.goedkeuring_werkdagen))),
  }
}

export const isKlaar = (status: string, statussen: Status[]) => statussen.find((s) => s.key === status)?.klaar ?? false
export const statusVan = (status: string, statussen: Status[]): Status => statussen.find((s) => s.key === status) ?? { key: status, label: status, kleur: 'bg-white text-gray-800 border-gray-300', klaar: false }

// ── Wie is aan de beurt? ────────────────────────────────────────────────────
export type KlantInstelling = { ritme: Ritme | null; activiteiten: Record<string, ActiviteitRitme>; batch_start_maand: number | null }
export type Beurt = { onderdeel: string; aanDeBeurt: boolean | null; reden: string | null }

/** Is `ym` een kwartaalmaand voor een batch die start in maand `start` (0 = januari)? */
export function isKwartaalmaand(ym: string, start: number): boolean {
  const m = Number(ym.slice(5, 7)) - 1
  return ((m - start) % 3 + 3) % 3 === 0
}

/** Het ritme dat telt voor één activiteit: klantafspraak per activiteit gaat voor. */
export function ritmeVan(o: Onderdeel, k: KlantInstelling): ActiviteitRitme | null {
  const eigen = k.activiteiten?.[o.key]
  if (eigen) return eigen
  if (!k.ritme) return null
  if (k.ritme === 'driemaandelijks') return o.standaard === 'nvt' ? 'nvt' : 'per_kwartaal'
  return o.standaard
}

/**
 * Per onderdeel: hoort het deze maand bij de klant? `null` = kan niet bepaald
 * worden omdat er een instelling ontbreekt (dan zeggen we dat, we gokken niet).
 */
export function beurten(ym: string, onderdelen: Onderdeel[], k: KlantInstelling): Beurt[] {
  return onderdelen.filter((o) => o.actief).map((o) => {
    const r = ritmeVan(o, k)
    if (r === null) return { onderdeel: o.key, aanDeBeurt: null, reden: 'Ritme van de klant is nog niet ingesteld.' }
    if (r === 'nvt') return { onderdeel: o.key, aanDeBeurt: false, reden: null }
    if (r === 'elke_cyclus') return { onderdeel: o.key, aanDeBeurt: true, reden: null }
    if (k.batch_start_maand === null || k.batch_start_maand === undefined) return { onderdeel: o.key, aanDeBeurt: null, reden: 'Batch (met startmaand) ontbreekt; nodig voor wat per kwartaal gebeurt.' }
    return { onderdeel: o.key, aanDeBeurt: isKwartaalmaand(ym, k.batch_start_maand), reden: null }
  })
}

/**
 * Klantenbatches: per maand duidt Chiara per klant aan welke reeksen die maand
 * van toepassing zijn (✓ / ✗). Dat bord gaat VOOR op ritme en batch:
 *  · reeks ✗ → geen taken van die reeks
 *  · reeks ✓ → de onderdelen van die reeks (behalve wat voor de klant "niet van
 *    toepassing" is); iets dat per kwartaal gebeurt (bv. kwartaalmeeting) volgt
 *    nog altijd de batch
 *  · niets aangeduid → de gewone regel (ritme + batch)
 */
export type Bord = Partial<Record<Reeks, boolean>>
export function beurtenMetBord(ym: string, onderdelen: Onderdeel[], k: KlantInstelling, bord: Bord): Beurt[] {
  const gewoon = new Map(beurten(ym, onderdelen, k).map((b) => [b.onderdeel, b]))
  return onderdelen.filter((o) => o.actief).map((o) => {
    const keuze = o.reeks ? bord[o.reeks] : undefined
    if (keuze === undefined) return gewoon.get(o.key)!
    if (keuze === false) return { onderdeel: o.key, aanDeBeurt: false, reden: null }
    const eigen = k.activiteiten?.[o.key] ?? o.standaard
    if (eigen === 'nvt') return { onderdeel: o.key, aanDeBeurt: false, reden: null }
    if (eigen === 'elke_cyclus') return { onderdeel: o.key, aanDeBeurt: true, reden: null }
    if (k.batch_start_maand === null || k.batch_start_maand === undefined) return { onderdeel: o.key, aanDeBeurt: null, reden: `Batch ontbreekt; nodig voor ${o.label.toLowerCase()} (per kwartaal).` }
    return { onderdeel: o.key, aanDeBeurt: isKwartaalmaand(ym, k.batch_start_maand), reden: null }
  })
}

// ── Werkwijze 1: wie is deze maand aan de beurt? ────────────────────────────
// Reeks 1 van maand M = de contentkalender voor M+1 maken en de meetings van M.
// Bepaald uit wat al bestaat: het ritme per klant (+ eigen afspraak per
// activiteit), de kwartaalmaand van de batch, de meetingplanning (reeks 3 van
// vorige maand) en of er voor M+1 al content gepland staat. Een klant met een
// kalender voor drie maanden staat dus niet opnieuw op de lijst zolang die loopt.
export type Werk1Kalender = 'nodig' | 'al_gepland' | 'controleren' | 'niet_aan_de_beurt' | 'onbekend'
export type Werk1Meeting = 'nodig' | 'ingepland' | 'niet_nodig' | 'niet_aan_de_beurt' | 'onbekend'
export type Werk1Beurt = {
  client_id: string
  /** Moet er een (nieuwe) contentkalender komen voor de volgende maand? */
  kalender: Werk1Kalender
  meeting: Werk1Meeting
  /** Laatste maand (YYYY-MM) waarvoor al content gepland staat, vanaf volgende maand. */
  geplandTot: string | null
  /** Eerstvolgende kwartaalmaand vanaf volgende maand (voor wat per kwartaal gebeurt). */
  volgendeKwartaal: string | null
  reden: string | null
  /** Welke instelling ontbreekt om alles te bepalen (ritme of batch); de klant valt daardoor niet weg. */
  instellingOntbreekt: string | null
}
export type Werk1Klant = { client_id: string; instelling: KlantInstelling; contentMaanden: string[]; meetingStatus?: 'nodig' | 'ingepland' | 'niet_nodig' | null }

const MAAND_NL = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december']
const maandNl = (ym: string) => MAAND_NL[Number(ym.slice(5, 7)) - 1]

/** Het onderdeel "contentkalender" en "meeting" van reeks 1 (op sleutel, anders op ritme). */
function onderdelenReeks1(onderdelen: Onderdeel[]): { kalender: Onderdeel | null; meeting: Onderdeel | null } {
  const r1 = onderdelen.filter((o) => o.actief && o.reeks === 1)
  return {
    kalender: r1.find((o) => o.key === 'script') ?? r1.find((o) => o.standaard !== 'per_kwartaal') ?? null,
    meeting: r1.find((o) => o.key === 'meeting') ?? r1.find((o) => o.standaard === 'per_kwartaal') ?? null,
  }
}

export function werkwijze1Beurten(maand: string, onderdelen: Onderdeel[], klanten: Werk1Klant[]): Werk1Beurt[] {
  const voor = plusMaanden(maand, 1)
  const { kalender: oK, meeting: oM } = onderdelenReeks1(onderdelen)
  return klanten.map((k) => {
    const inst = k.instelling
    const b = new Map(beurten(maand, [oK, oM].filter((o): o is Onderdeel => !!o), inst).map((x) => [x.onderdeel, x]))
    const later = [...new Set(k.contentMaanden)].filter((m) => m >= voor).sort()
    const geplandTot = later.length ? later[later.length - 1] : null
    const start = inst.batch_start_maand
    let volgendeKwartaal: string | null = null
    if (start !== null && start !== undefined) for (let i = 0; i < 3; i++) { const m = plusMaanden(voor, i); if (isKwartaalmaand(m, start)) { volgendeKwartaal = m; break } }

    // Contentkalender voor volgende maand.
    let kalender: Werk1Kalender, reden: string | null = null
    const bk = oK ? b.get(oK.key) : undefined
    if (later.includes(voor)) { kalender = 'al_gepland'; reden = `Content staat al gepland tot ${maandNl(geplandTot!)}.` }
    else if (!oK) { kalender = 'onbekend'; reden = 'Geen onderdeel voor de contentkalender in reeks 1.' }
    // Ritme of batch onbekend, maar voor volgende maand staat niets gepland: dat is hoe dan ook werk.
    // Het ritme bepaalt enkel of de kalender voor 1 of 3 maanden is.
    else if (!bk || bk.aanDeBeurt === null) { kalender = 'nodig'; reden = `Voor ${maandNl(voor)} staat nog niets gepland.` }
    else if (bk.aanDeBeurt) { kalender = 'nodig'; reden = ritmeVan(oK, inst) === 'per_kwartaal' ? `Kwartaalmaand: kalender voor ${maandNl(voor)} en de twee maanden erna.` : `Kalender voor ${maandNl(voor)}.` }
    else if (ritmeVan(oK, inst) === 'nvt') { kalender = 'niet_aan_de_beurt'; reden = 'Contentkalender is voor deze klant niet van toepassing.' }
    // Volgens het ritme niet aan de beurt, maar er loopt ook geen kalender meer: niet stil laten vallen.
    else { kalender = 'controleren'; reden = `Volgens het ritme pas weer aan de beurt${volgendeKwartaal ? ` in ${maandNl(volgendeKwartaal)}` : ''}, maar voor ${maandNl(voor)} staat nog niets gepland.` }

    // Meeting deze maand: de keuze uit de meetingplanning gaat voor, anders het ritme.
    let meeting: Werk1Meeting
    const bm = oM ? b.get(oM.key) : undefined
    if (k.meetingStatus) meeting = k.meetingStatus
    else if (!oM) meeting = 'niet_aan_de_beurt'
    else if (!bm || bm.aanDeBeurt === null) meeting = 'onbekend'
    else meeting = bm.aanDeBeurt ? 'nodig' : 'niet_aan_de_beurt'

    const perKwartaal = (oK && ritmeVan(oK, inst) === 'per_kwartaal') || (oM && ritmeVan(oM, inst) === 'per_kwartaal')
    const instellingOntbreekt = !inst.ritme && !Object.keys(inst.activiteiten ?? {}).length
      ? 'Ritme (1 of 3 maanden) is nog niet ingesteld.'
      : perKwartaal && (start === null || start === undefined) ? 'Batch ontbreekt; nodig voor wat per kwartaal gebeurt.' : null
    return { client_id: k.client_id, kalender, meeting, geplandTot, volgendeKwartaal, reden, instellingOntbreekt }
  })
}

/** Moet deze klant in reeks 1 van deze maand? (kalender of meeting) */
export const inReeks1 = (b: Werk1Beurt) => b.kalender === 'nodig' || b.kalender === 'controleren' || b.meeting === 'nodig' || b.meeting === 'ingepland'

/**
 * Welke taken moeten er voor een cyclus nog klaargezet worden? Enkel wat aan
 * de beurt is én nog niet bestaat — ook niet als (zacht) verwijderde taak:
 * wat Chiara bewust weghaalde, komt niet terug.
 */
export function teMakenTaken(onderdelen: Onderdeel[], b: Beurt[], bestaandeSleutels: Set<string>): { onderdeel: string; titel: string; reeks: Reeks | null; sjabloon_sleutel: string; volgorde: number }[] {
  const per = new Map(onderdelen.map((o, i) => [o.key, { o, i }]))
  return b.filter((x) => x.aanDeBeurt === true && !bestaandeSleutels.has(x.onderdeel)).map((x) => {
    const { o, i } = per.get(x.onderdeel)!
    return { onderdeel: o.key, titel: o.label, reeks: o.reeks, sjabloon_sleutel: o.key, volgorde: i }
  })
}

// ── Termijnen ───────────────────────────────────────────────────────────────
/** Verwachte reactiedatum: vanaf het vastgelegde startmoment + N werkdagen. Geen startmoment = geen datum. */
export const verwachteDatum = (startmoment: string | null | undefined, werkdagen: number | null | undefined): string | null =>
  startmoment && werkdagen !== null && werkdagen !== undefined ? plusWerkdagen(startmoment, werkdagen) : null

export type TaakLicht = { werkdatum: string | null; deadline: string | null; status: string; verwijderd_op?: string | null }
export function isAchterstallig(t: TaakLicht, vandaag: string, statussen: Status[]): boolean {
  if (t.verwijderd_op || isKlaar(t.status, statussen)) return false
  return (!!t.werkdatum && t.werkdatum < vandaag) || (!!t.deadline && t.deadline < vandaag)
}
export const deadlineVerstreken = (t: TaakLicht, vandaag: string, statussen: Status[]) => !t.verwijderd_op && !isKlaar(t.status, statussen) && !!t.deadline && t.deadline < vandaag

// ── Inner Stance-routine ────────────────────────────────────────────────────
export const routineVoorDag = (routine: Routine[], datum: string) => routine.filter((r) => r.dagen.includes(weekdagNr(datum)))
export const DAG_KORT = ['ma', 'di', 'wo', 'do', 'vr', 'za', 'zo']

// ── Reeksen per maand aanpassen (stap 2) ────────────────────────────────────
//
// Een fase loopt over werkdagen van de maand (1 = eerste werkdag). Verleng,
// verkort of verschuif je een fase, dan schuiven de fases die NA haar oude
// einde beginnen evenveel werkdagen mee (instelbaar). Alles wordt bewaard als
// de bestaande Maandplanning-aanpassingen, zodat elke weergave meeloopt.
export type FasePlan = Record<FaseKey, number[]>

export const eersteWerkdag = (ym: string): string => werkdagenVanMaand(ym)[0]

/** Per fase de werkdag-indexen (1-based) van de maand. */
export function faseplanVanMaand(ym: string, aanpassingen: Record<string, string[]>): FasePlan {
  const wd = werkdagenVanMaand(ym)
  const f = fasesVanMaand(ym, aanpassingen)
  const plan = Object.fromEntries(FASE_KEYS.map((k) => [k, [] as number[]])) as FasePlan
  wd.forEach((d, i) => { for (const k of f.get(d) ?? []) plan[k].push(i + 1) })
  return plan
}

/** Aaneensluitende stukken: [3,4,5,9] → [[3,5],[9,9]]. */
export function segmenten(idx: number[]): [number, number][] {
  const s = [...new Set(idx)].sort((a, b) => a - b)
  const uit: [number, number][] = []
  for (const i of s) { const l = uit[uit.length - 1]; if (l && i === l[1] + 1) l[1] = i; else uit.push([i, i]) }
  return uit
}

/**
 * Eén stuk van een fase aanpassen: van [oudVan, oudTot] naar [nieuwVan, nieuwTot].
 * Met meeschuiven verplaatsen fases die pas na het oude einde beginnen mee met
 * het verschil van het einde. Alles blijft binnen de werkdagen van de maand.
 */
export function pasFaseAan(plan: FasePlan, fase: FaseKey, oud: [number, number], nieuw: [number, number], meeschuiven: boolean, totaal: number): FasePlan {
  const klem = (i: number) => Math.max(1, Math.min(totaal, i))
  const [nv, nt] = [klem(Math.min(nieuw[0], nieuw[1])), klem(Math.max(nieuw[0], nieuw[1]))]
  const uit = Object.fromEntries(FASE_KEYS.map((k) => [k, [...plan[k]]])) as FasePlan
  const rest = uit[fase].filter((i) => i < oud[0] || i > oud[1])
  uit[fase] = [...new Set([...rest, ...Array.from({ length: nt - nv + 1 }, (_, j) => nv + j)])].sort((a, b) => a - b)
  const delta = nt - oud[1]
  if (meeschuiven && delta !== 0) {
    for (const k of FASE_KEYS) {
      if (k === fase || !uit[k].length) continue
      if (Math.min(...plan[k]) > oud[1]) uit[k] = [...new Set(plan[k].map((i) => klem(i + delta)))].sort((a, b) => a - b)
    }
  }
  return uit
}

/** Eén dag van een fase aan/uit zetten (fijnregelen). */
export function wisselDag(plan: FasePlan, fase: FaseKey, dag: number): FasePlan {
  const uit = Object.fromEntries(FASE_KEYS.map((k) => [k, [...plan[k]]])) as FasePlan
  uit[fase] = uit[fase].includes(dag) ? uit[fase].filter((i) => i !== dag) : [...uit[fase], dag].sort((a, b) => a - b)
  return uit
}

/** Plan → per werkdag de fases (zoals de Maandplanning ze bewaart). */
export function planNaarDagen(ym: string, plan: FasePlan): Record<string, FaseKey[]> {
  const wd = werkdagenVanMaand(ym)
  const uit: Record<string, FaseKey[]> = Object.fromEntries(wd.map((d) => [d, [] as FaseKey[]]))
  for (const k of FASE_KEYS) for (const i of plan[k]) { const d = wd[i - 1]; if (d) uit[d].push(k) }
  return uit
}

/** Van wanneer tot wanneer loopt elke reeks deze maand (eerste en laatste werkdag)? */
export function reeksPeriodes(ym: string, plan: FasePlan, koppeling: Record<string, Reeks>): Record<Reeks, { van: string; tot: string; dagen: number } | null> {
  const wd = werkdagenVanMaand(ym)
  const uit = { 1: null, 2: null, 3: null } as Record<Reeks, { van: string; tot: string; dagen: number } | null>
  for (const r of [1, 2, 3] as Reeks[]) {
    const idx = [...new Set(FASE_KEYS.filter((k) => koppeling[k] === r).flatMap((k) => plan[k]))].sort((a, b) => a - b)
    if (idx.length) uit[r] = { van: wd[idx[0] - 1], tot: wd[idx[idx.length - 1] - 1], dagen: idx.length }
  }
  return uit
}

/** Maandstart: op de eerste werkdag van ELKE maand vult Chiara Klantenbatches in en bekijkt ze de reeksen. */
export const MAANDSTART = [
  { key: 'maandstart_reeksen', titel: 'De reeksen van deze maand bepalen', weergave: 'reeksen' as const },
  { key: 'maandstart_batches', titel: 'De batches aanpassen en het klantenbord bijwerken bij een nieuwe klant', weergave: 'batches' as const },
]

/**
 * Laatste werkdag van reeks 1: één aparte taak voor alle klanten samen, namelijk
 * alle aanpassingen (uit de meetings) doorvoeren in alle kalenders. Afgevinkt per
 * maand: de check bewaart de eerste dag van de maand, zodat ze blijft staan als de
 * Maandplanning de reeks later verschuift.
 */
export const REEKS1_AANPASSINGEN = { key: 'reeks1_aanpassingen', titel: 'Alle aanpassingen van alle klanten doorvoeren in alle kalenders' } as const
export const reeks1AanpassingenCheckDatum = (ym: string) => maandStart(ym)

/**
 * Klantenbatches → bord van één klant. Zodra het bord van de maand in gebruik is
 * (minstens één ✓), betekent "niet aangevinkt" = deze maand niet. Is er nog
 * niets aangevinkt, dan volgt de app het ritme en de batch van de klant.
 */
export function bordVanKlant(rijen: { client_id: string; reeks: Reeks; actief: boolean }[], cid: string): Bord {
  const b: Bord = {}
  if (rijen.some((x) => x.actief)) for (const r of [1, 2, 3] as Reeks[]) b[r] = false
  for (const x of rijen) if (x.client_id === cid) b[x.reeks] = x.actief
  return b
}

// ── Werkwijze per reeks: eenvoudig tekstformaat ─────────────────────────────
//   ! tekst          → let-op-melding
//   # Stap [badge]   → nieuwe stap (badge optioneel, bv. [portaal])
//   ## Blok          → deelblok binnen de stap (bv. Onboarding / Kwartaalmeeting)
//   - punt           → opsommingspunt (in het blok of in de stap)
//   andere tekst     → gewone uitleg
export type WerkStap = { titel: string; badge: string | null; punten: string[]; blokken: { titel: string; punten: string[] }[] }
export type Werkwijze = { letOp: string[]; intro: string[]; stappen: WerkStap[] }
export function leesWerkwijze(tekst: string): Werkwijze {
  const w: Werkwijze = { letOp: [], intro: [], stappen: [] }
  let stap: WerkStap | null = null
  let blok: { titel: string; punten: string[] } | null = null
  for (const ruw of (tekst ?? '').split(/\r?\n/)) {
    const l = ruw.trim(); if (!l) continue
    if (l.startsWith('!')) { w.letOp.push(l.slice(1).trim()); continue }
    if (l.startsWith('## ')) { if (!stap) { stap = { titel: '', badge: null, punten: [], blokken: [] }; w.stappen.push(stap) } blok = { titel: l.slice(3).trim(), punten: [] }; stap.blokken.push(blok); continue }
    if (l.startsWith('# ')) {
      const m = l.slice(2).trim().match(/^(.*?)\s*\[([^\]]+)\]\s*$/)
      stap = { titel: (m ? m[1] : l.slice(2)).trim(), badge: m ? m[2].trim() : null, punten: [], blokken: [] }; blok = null
      w.stappen.push(stap); continue
    }
    const punt = l.startsWith('- ') ? l.slice(2).trim() : l
    if (blok) blok.punten.push(punt); else if (stap) stap.punten.push(punt); else w.intro.push(punt)
  }
  return w
}

// ── Klantenbord: altijd Batch 1, 2 en 3 ─────────────────────────────────────
export const BORD_BATCHES = [1, 2, 3] as const
export type BordBatch = (typeof BORD_BATCHES)[number]
/**
 * Naast Batch 1, 2 en 3 heeft het bord een kolom "Maandelijks". Die kolom IS het
 * ritme van de klant (cp_klanten.ritme): het bord en de klantfiche beheren
 * hetzelfde veld, geen tweede systeem.
 */
export const BORD_MAANDELIJKS = 'maandelijks' as const
export type BordKolom = BordBatch | typeof BORD_MAANDELIJKS | null
/**
 * Ritme na het verslepen op het bord:
 *  · naar Maandelijks → maandelijks (de batch blijft: die bepaalt nog wat per kwartaal gebeurt)
 *  · naar Batch 1/2/3 → driemaandelijks (de batches zijn de cycli van drie maanden)
 *  · naar "Nog geen batch" → een maandelijkse klant verliest dat ook; anders blijft het ritme
 */
export function ritmeNaVerplaatsen(naar: BordKolom, huidig: Ritme | null): Ritme | null {
  if (naar === BORD_MAANDELIJKS) return 'maandelijks'
  if (naar === null) return huidig === 'maandelijks' ? null : huidig
  return 'driemaandelijks'
}
/** Staat een klant in de kolom Maandelijks? */
export const opBordMaandelijks = (ritme: Ritme | null | undefined) => ritme === 'maandelijks'

/** "Batch 2" → 2; een andere naam → null. */
export function batchNr(naam: string | null | undefined): number | null {
  const m = (naam ?? '').trim().match(/^batch\s*(\d+)$/i)
  return m ? Number(m[1]) : null
}
/**
 * Startmaand (0 = januari) voor een nog niet bestaande batch n: de batches
 * volgen elkaar telkens een maand op, gerekend vanaf een bestaande batch.
 * Zonder bestaande batch: maand n − 1.
 */
export function startmaandVoorBatch(n: number, bestaand: { naam: string; start_month: number }[]): number {
  const ref = bestaand.map((b) => ({ nr: batchNr(b.naam), m: b.start_month })).find((b) => b.nr !== null)
  return ref ? (((ref.m + (n - (ref.nr as number))) % 12) + 12) % 12 : (n - 1) % 12
}
