import { STANDAARD_METRICOOL, STANDAARD_KLANTEN, STANDAARD_AANWERVEN, STANDAARD_WERKOPDRACHTEN, leesMetricool, leesKlanten, leesAanwerven, leesWerkopdrachten, type MetricoolInstellingen, type KlantenInstellingen, type AanwervenInstellingen, type WerkopdrachtInstellingen } from './v3-instellingen'
/**
 * Instellingen van de nieuwe werking (28 nov 2026, docs/nieuwe-werking-plan.md).
 * Eén sleutel in app_settings: `werking`. Elke waarde heeft een beginwaarde en
 * wordt hier nagekeken; ongeldig of leeg = de beginwaarde. Nooit een bedrag,
 * termijn of drempel vast in de code: altijd via `leesWerking`.
 * Pure regels (client-safe), getest in tests/werking-instellingen.test.ts.
 */

import { STANDAARD_PRESETS, leesPresets, type PresetInstellingen } from './presets'
import { STANDAARD_UITVOERING, leesUitvoering, type UitvoeringInstellingen } from './uitvoering'
import { STANDAARD_MEDEWERKERS, leesMedewerkers, type MedewerkerInstellingen } from './medewerkers'
import { STANDAARD_KLANTCONTACT, leesKlantcontact, type KlantcontactInstellingen } from './verkoop-v3'

// ── Domeinen (fase 1) ───────────────────────────────────────────────────────

export const DOMEINEN = [
  { key: 'solutions', label: 'Solutions' },
  { key: 'media', label: 'Media' },
  { key: 'financien_legal', label: 'Financiën & legal' },
  { key: 'marketing', label: 'Marketing' },
  { key: 'interne_werking', label: 'Interne werking' },
] as const
export type Domein = (typeof DOMEINEN)[number]['key']
export const isDomein = (v: unknown): v is Domein => DOMEINEN.some((d) => d.key === v)
export const domeinLabel = (k: string | null | undefined) => DOMEINEN.find((d) => d.key === k)?.label ?? 'Meerdere domeinen'

// ── Planning Media (fase 1) ─────────────────────────────────────────────────

export const WERK_SOORTEN = [
  { key: 'management', label: 'Management', uitleg: 'planning, strategie, kalender, ad-hoc, meetings' },
  { key: 'uitvoering', label: 'Uitvoering', uitleg: 'posts, montage, visuals, folders, branding' },
  { key: 'shoot', label: 'Shoots', uitleg: 'de shoot en de shootbriefing' },
] as const
export type WerkSoort = (typeof WERK_SOORTEN)[number]['key']
export const isWerkSoort = (v: unknown): v is WerkSoort => WERK_SOORTEN.some((s) => s.key === v)

// ── Alle groepen ────────────────────────────────────────────────────────────

export type WerkingInstellingen = {
  /**
   * Verantwoordelijke per domein (voornaam). Geen alleenrecht: een kleine
   * beslissing in het domein neemt die persoon, een grote nemen de drie vennoten
   * samen, unaniem (versie 3, 28 nov 2026).
   */
  domeinen: Record<Domein, string>
  /** Wat een grote beslissing is: vanaf welk bedrag (excl. btw). `groot_vanaf_bevestigd` = de vennoten keurden het bedrag goed. */
  beslissen: { groot_vanaf: number; groot_vanaf_bevestigd: boolean }
  /** Het vaste moment van het weekoverleg (1 = maandag … 5 = vrijdag). `reeks_id` = het vaste blok in de agenda, als het er staat. */
  weekoverleg: { dag: number; van: string; duur_min: number; reeks_id: string | null }
  /** Wie standaard welk soort werk doet in Planning Media (voornaam). */
  planning: Record<WerkSoort, string>
  /** Verkoop bij Solutions (fase 2): auditprijs, opvolgritme, presentatie. */
  verkoop: {
    audit_basis: number; audit_per_proces: number; max_processen: number
    opvolg_dagen: number; presentatie_max_dagen: number; presentatie_min_per_proces: number
    /** Wie de auditdag doet en wie het rapport schrijft (voornaam). */
    auditdag_door: string; rapport_door: string
  }
  /** Prijs per workflow (fase 3): waarde voor de klant, nooit uren × tarief. De klant ziet nooit deze getallen. */
  prijzen: {
    weken: number; uurwaarde: number; min_uren: number; andere_uurprijs: number; afronding: number
    maten: Record<Maat, { van: number; tot: number | null; min: number; max: number | null }>
  }
  /** Levering per workflow (fase 4): bouwtermijn, nazorg en wie standaard bouwt (voornaam). */
  levering: { bouw_dagen: number; nazorg_weken: number; nazorg_call_min: number; verantwoordelijke: string }
  /** Bouwcapaciteit per uitvoerder (fase 8). */
  capaciteit: Bouwer[]
  /** Opleveringen (fase 9): hoeveel dagen gedeelde bestanden in de app blijven. */
  opleveringen: { bewaar_dagen: number }
  /** Versie 3, fase 6b: wie shoot, website-onderhoud met uren en de termijn van het sparrapport (lib/werking/uitvoering.ts). */
  uitvoering: UitvoeringInstellingen
  /**
   * Juridische teksten (fase 9): de jurist schrijft ze, de app toont ze waar ze
   * horen zodra tekst én versie ingevuld zijn. Leeg = alles blijft zoals het was.
   */
  juridisch: Record<JuridischKey, JuridischeTekst>
  /** Doelen (fase 8): startweek van de belletjes, jaardoelen, doelen van de trechter en aannames voor de calculator. */
  doelen: DoelInstellingen
  /** Care (fase 6): pakketten, werkuren voor de reactietijd en de prijs van een migratie. `bevestigd` = de zaakvoerders keurden de pakketten goed. */
  care: { pakketten: CarePakket[]; werkdag_van: string; werkdag_tot: string; migratie_vanaf: number; bevestigd: boolean }
  /** Media (fase 7): pakketten social media, Community management, losse foto en video, goedkeuring en looptijd. */
  media: MediaInstellingen
  /** Versie 3, fase 7: goedgekeurde posts inplannen in Metricool. */
  metricool: MetricoolInstellingen
  /** Versie 3, fase 8: klanten en betalingen. */
  klanten: KlantenInstellingen
  /** Versie 3, fase 9: aanwerven na rode weken. */
  aanwerven: AanwervenInstellingen
  /** Werkopdrachten voor medewerkers (29 nov 2026). */
  werkopdrachten: WerkopdrachtInstellingen
  /** Presets in de offerte-editor en de brandingpakketten (versie 3, fase 6a): lib/werking/presets.ts. */
  presets: PresetInstellingen
  /** Medewerkers (versie 3, fase 4): 1-op-1's, verlof, nakijken, aankopen en gebroken afspraken. */
  medewerkers: MedewerkerInstellingen
  /** Klantcontact (versie 3, fase 5): maandelijkse klantcall, link naar het auditrapport, cadeau, sms. */
  klantcontact: KlantcontactInstellingen
}

/** Bouwcapaciteit (fase 8): hoeveel dagen per week iemand bouwt en hoeveel workflows tegelijk. Leeg = nog niet ingesteld. */
export type Bouwer = { naam: string; dagen: number | null; tegelijk: number | null; /** Versie 3: op welke weekdagen hij bouwt (1 = ma … 5 = vr). Enkel als het ingesteld is. */ weekdagen?: number[] }
/**
 * Doelen (fase 8). De aannames zijn een schatting (versie 3, fase 5: voorstel →
 * audit 15% voorzichtig en 35% goed, audit → bouw 70%, omzet per klant € 7.500):
 * de calculator rekent eerst met de echte cijfers van de laatste 13 weken en
 * gebruikt een aanname enkel als er te weinig gegevens zijn.
 */
export type DoelInstellingen = {
  belletjes_start: string
  jaardoelen: { jaar: number; bedrag: number }[]
  trechter_doel: { belletje_afspraak: number; afspraak_voorstel: number }
  aannames: {
    /** Voorstel → audit: voorzichtig scenario (`voorstel_audit`) en goed scenario (`voorstel_audit_goed`), naast elkaar. */
    voorstel_audit: number | null; voorstel_audit_goed: number | null; audit_implementatie: number | null
    workflows_per_klant: number | null; prijs_per_workflow: number | null
    /** Zolang workflows per klant of prijs per workflow leeg zijn, rekent de calculator met de omzet per klant. */
    omzet_per_klant: number | null
  }
  /** Vanaf hoeveel gevallen een echte conversie telt. */
  min_gegevens: number
}

export const JURIDISCH = [
  { key: 'solutions_voorwaarden', label: 'Algemene voorwaarden van NextGenSolutions', waar: 'Tekenpagina en offertepagina van NextGenSolutions: het vinkje verwijst dan naar deze tekst en versie.' },
  { key: 'stil_akkoord_clausule', label: 'Clausule stil akkoord (zonder reactie binnen de termijn)', waar: 'Contentkalender in de klantapp, bij klanten met stil akkoord.' },
  { key: 'verwijlintrest', label: 'Verwijlintrest en betalingsvoorwaarden', waar: 'Tekenpagina en offertepagina, onder de voorwaarden.' },
  { key: 'care_voorwaarden', label: 'Voorwaarden van Care', waar: 'Care in de klantapp.' },
] as const
export type JuridischKey = (typeof JURIDISCH)[number]['key']
export type JuridischeTekst = { tekst: string; versie: string }
/** Een juridische tekst telt pas als tekst én versie ingevuld zijn. */
export const juridischIngevuld = (t: JuridischeTekst | null | undefined): t is JuridischeTekst => !!t && !!t.tekst.trim() && !!t.versie.trim()

export const MEDIA_PAKKET_KEYS = ['klein', 'middel', 'groot'] as const
export type MediaPakketKey = (typeof MEDIA_PAKKET_KEYS)[number]
/** `community` = de prijs van Community management bij dit pakket, per maand (versie 3: per pakket, niet één prijs). */
export type MediaPakket = { key: MediaPakketKey; naam: string; prijs: number; posts: number; reels: number; stories: number; community: number }
export type LosItem = { key: string; naam: string; prijs: number; eenheid: string; bevestigd: boolean }
export type MediaInstellingen = {
  pakketten: MediaPakket[]
  /** Bij elk pakket inbegrepen (één per regel op de offerte). */
  inbegrepen: string[]
  /** De prijs staat per pakket (`MediaPakket.community`). `bevestigd` = prijzen en fiche goedgekeurd. */
  community_management: { naam: string; uitleg: string; bevestigd: boolean }
  losse_items: LosItem[]
  /** Dagen die de klant heeft om goed te keuren. */
  goedkeuring_dagen: number
  /** Aanpassingsrondes per post; daarna vraagt een ronde een bevestiging van het team. */
  rondes: number
  looptijd_eerste_maanden: number
  verlenging_maanden: number
  /** De contracttemplate voor het verlengingsgesprek (Contract uit template). */
  verlenging_template_id: string | null
}

export const CARE_PAKKET_KEYS = ['basis', 'plus', 'pro'] as const
export type CarePakketKey = (typeof CARE_PAKKET_KEYS)[number]
/** Eén Care-pakket. De reactietijd staat in werkuren (een werkdag = de werkuren van één dag). */
export type CarePakket = {
  key: CarePakketKey; naam: string; prijs: number; db_gb: number; bestanden_gb: number
  reactie_werkuren: number; uren_per_maand: number; monitoring: boolean; maandrapport: boolean
}

export const MATEN = [
  { key: 'klein', label: 'Klein' },
  { key: 'middel', label: 'Middel' },
  { key: 'groot', label: 'Groot' },
] as const
export type Maat = (typeof MATEN)[number]['key']
export const maatLabel = (m: string | null | undefined) => MATEN.find((x) => x.key === m)?.label ?? null

export const STANDAARD_WERKING: WerkingInstellingen = {
  domeinen: { solutions: 'Marco', media: 'Bram', financien_legal: 'Bram', marketing: 'Chiara', interne_werking: 'Marco' },
  beslissen: { groot_vanaf: 1000, groot_vanaf_bevestigd: false },
  weekoverleg: { dag: 5, van: '16:00', duur_min: 30, reeks_id: null },
  planning: { management: 'Chiara', uitvoering: 'Yasmine', shoot: 'Bram' },
  verkoop: { audit_basis: 450, audit_per_proces: 295, max_processen: 5, opvolg_dagen: 7, presentatie_max_dagen: 7, presentatie_min_per_proces: 10, auditdag_door: 'Marco', rapport_door: 'Jonathan' },
  prijzen: {
    weken: 24, uurwaarde: 35, min_uren: 3, andere_uurprijs: 125, afronding: 50,
    maten: {
      klein: { van: 3, tot: 5, min: 2500, max: 4200 },
      middel: { van: 5, tot: 10, min: 4200, max: 8400 },
      groot: { van: 10, tot: null, min: 8400, max: null },
    },
  },
  // Hoeveel Jonathan per week bouwt en tegelijk aankan, staat nog open (Nog te beslissen).
  levering: { bouw_dagen: 14, nazorg_weken: 2, nazorg_call_min: 30, verantwoordelijke: 'Jonathan' },
  capaciteit: [{ naam: 'Jonathan', dagen: null, tegelijk: null }],
  opleveringen: { bewaar_dagen: 3 },
  uitvoering: STANDAARD_UITVOERING,
  // Nog te schrijven door de jurist (Nog te beslissen 6): leeg tot dan.
  juridisch: { solutions_voorwaarden: { tekst: '', versie: '' }, stil_akkoord_clausule: { tekst: '', versie: '' }, verwijlintrest: { tekst: '', versie: '' }, care_voorwaarden: { tekst: '', versie: '' } },
  // Uit de opdracht van 28 nov 2026: 150 belletjes per week vanaf 7 december 2026, € 1 miljoen in 2027, € 5 miljoen in 2028, 7% en 100%.
  doelen: {
    belletjes_start: '2026-12-07',
    jaardoelen: [{ jaar: 2027, bedrag: 1_000_000 }, { jaar: 2028, bedrag: 5_000_000 }],
    trechter_doel: { belletje_afspraak: 7, afspraak_voorstel: 100 },
    // Schatting (versie 3, fase 5) tot er echte cijfers zijn.
    aannames: { voorstel_audit: 15, voorstel_audit_goed: 35, audit_implementatie: 70, workflows_per_klant: null, prijs_per_workflow: null, omzet_per_klant: 7500 },
    min_gegevens: 5,
  },
  // Voorstel uit de opdracht van 28 nov 2026, nog te bevestigen (Nog te beslissen 3).
  care: {
    pakketten: [
      { key: 'basis', naam: 'Basis', prijs: 59, db_gb: 2, bestanden_gb: 10, reactie_werkuren: 16, uren_per_maand: 0, monitoring: false, maandrapport: false },
      { key: 'plus', naam: 'Plus', prijs: 149, db_gb: 5, bestanden_gb: 50, reactie_werkuren: 8, uren_per_maand: 1, monitoring: false, maandrapport: false },
      { key: 'pro', naam: 'Pro', prijs: 349, db_gb: 8, bestanden_gb: 100, reactie_werkuren: 4, uren_per_maand: 3, monitoring: true, maandrapport: true },
    ],
    // Bevestigd met de prijslijst van 30 nov 2026.
    werkdag_van: '09:00', werkdag_tot: '17:00', migratie_vanaf: 250, bevestigd: true,
  },
  // Uit de opdracht van 28 nov 2026. Video en foto per uur zijn bevestigd (versie 3); de halve dagen zijn een voorstel.
  // Community management per pakket (versie 3, fase 6): Klein € 125, Middel € 195, Groot € 295; fiche en prijzen nog een voorstel.
  media: {
    pakketten: [
      { key: 'klein', naam: 'Klein', prijs: 595, posts: 4, reels: 0, stories: 0, community: 125 },
      { key: 'middel', naam: 'Middel', prijs: 1195, posts: 6, reels: 2, stories: 2, community: 195 },
      { key: 'groot', naam: 'Groot', prijs: 1495, posts: 10, reels: 4, stories: 4, community: 295 },
    ],
    // Prijslijst van 30 nov 2026: altijd inbegrepen strategie, kalender en een shoot per kwartaal (alles bevestigd).
    inbegrepen: ['Strategie', 'Contentkalender', 'Eén shoot per kwartaal'],
    community_management: { naam: 'Community management', uitleg: 'Reacties en berichten worden op werkdagen binnen 24 uur beantwoord.', bevestigd: true },
    losse_items: [
      { key: 'video_uur', naam: 'Video: per uur shooten, montage inbegrepen', prijs: 300, eenheid: 'uur', bevestigd: true },
      { key: 'foto_uur', naam: 'Foto: per uur shooten, nabewerking inbegrepen', prijs: 195, eenheid: 'uur', bevestigd: true },
      { key: 'video_halve_dag', naam: 'Video: halve dag (4 uur)', prijs: 1200, eenheid: 'halve dag', bevestigd: true },
      { key: 'foto_halve_dag', naam: 'Foto: halve dag (4 uur)', prijs: 780, eenheid: 'halve dag', bevestigd: true },
    ],
    goedkeuring_dagen: 7, rondes: 2, looptijd_eerste_maanden: 6, verlenging_maanden: 12, verlenging_template_id: null,
  },
  metricool: STANDAARD_METRICOOL,
  klanten: STANDAARD_KLANTEN,
  aanwerven: STANDAARD_AANWERVEN,
  werkopdrachten: STANDAARD_WERKOPDRACHTEN,
  presets: STANDAARD_PRESETS,
  medewerkers: STANDAARD_MEDEWERKERS,
  klantcontact: STANDAARD_KLANTCONTACT,
}

// ── Nakijken ────────────────────────────────────────────────────────────────

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
/** Een voornaam of korte naam: hoogstens 40 tekens, enkel letters, spaties, streepjes. */
export function naamOf(v: unknown, std: string): string {
  const t = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 40) : ''
  return t && /^[\p{L}][\p{L} .'-]*$/u.test(t) ? t : std
}
/** Een geheel getal binnen grenzen, anders de beginwaarde. */
export function getalOf(v: unknown, std: number, min: number, max: number): number {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v)
  return Number.isFinite(n) && n >= min && n <= max ? n : std
}
export function uurOf(v: unknown, std: string): string {
  const t = typeof v === 'string' ? v.trim() : ''
  const m = /^(\d{1,2})[:.u](\d{2})$/.exec(t)
  if (!m) return std
  const u = Number(m[1]), mi = Number(m[2])
  return u <= 23 && mi <= 59 ? `${String(u).padStart(2, '0')}:${String(mi).padStart(2, '0')}` : std
}
const UUID = /^[0-9a-f-]{36}$/i

export function leesWerking(ruw: unknown): WerkingInstellingen {
  const r = obj(ruw)
  const S = STANDAARD_WERKING
  const dom = obj(r.domeinen), ov = obj(r.weekoverleg), pl = obj(r.planning), vk = obj(r.verkoop), pr = obj(r.prijzen), mt = obj(pr.maten)
  const V = S.verkoop, P = S.prijzen, L = S.levering, lv = obj(r.levering), C = S.care, cr = obj(r.care)
  const ruwePakketten = Array.isArray(cr.pakketten) ? (cr.pakketten as unknown[]) : []
  const pakket = (std: CarePakket): CarePakket => {
    const x = obj(ruwePakketten.find((p) => obj(p).key === std.key))
    const naam = typeof x.naam === 'string' && x.naam.trim() ? x.naam.replace(/\s+/g, ' ').trim().slice(0, 30) : std.naam
    return {
      key: std.key, naam,
      prijs: getalOf(x.prijs, std.prijs, 0, 100_000),
      db_gb: getalOf(x.db_gb, std.db_gb, 0, 10_000),
      bestanden_gb: getalOf(x.bestanden_gb, std.bestanden_gb, 0, 100_000),
      reactie_werkuren: getalOf(x.reactie_werkuren, std.reactie_werkuren, 1, 400),
      uren_per_maand: getalOf(x.uren_per_maand, std.uren_per_maand, 0, 200),
      monitoring: typeof x.monitoring === 'boolean' ? x.monitoring : std.monitoring,
      maandrapport: typeof x.maandrapport === 'boolean' ? x.maandrapport : std.maandrapport,
    }
  }
  const maat = (k: Maat) => {
    const x = obj(mt[k]), d = P.maten[k]
    const leegOf = (v: unknown, std: number | null) => (v === null || v === '' ? null : v === undefined ? std : getalOf(v, std ?? 0, 0, 10_000_000))
    return { van: getalOf(x.van, d.van, 0, 200), tot: leegOf(x.tot, d.tot), min: getalOf(x.min, d.min, 0, 10_000_000), max: leegOf(x.max, d.max) }
  }
  return {
    domeinen: Object.fromEntries(DOMEINEN.map((d) => [d.key, naamOf(dom[d.key], S.domeinen[d.key])])) as Record<Domein, string>,
    beslissen: (() => {
      const bs = obj(r.beslissen)
      return { groot_vanaf: getalOf(bs.groot_vanaf, S.beslissen.groot_vanaf, 0, 10_000_000), groot_vanaf_bevestigd: bs.groot_vanaf_bevestigd === true }
    })(),
    weekoverleg: {
      dag: getalOf(ov.dag, S.weekoverleg.dag, 1, 5),
      van: uurOf(ov.van, S.weekoverleg.van),
      duur_min: getalOf(ov.duur_min, S.weekoverleg.duur_min, 15, 180),
      reeks_id: typeof ov.reeks_id === 'string' && UUID.test(ov.reeks_id) ? ov.reeks_id : null,
    },
    planning: Object.fromEntries(WERK_SOORTEN.map((s) => [s.key, naamOf(pl[s.key], S.planning[s.key])])) as Record<WerkSoort, string>,
    verkoop: {
      audit_basis: getalOf(vk.audit_basis, V.audit_basis, 0, 100_000),
      audit_per_proces: getalOf(vk.audit_per_proces, V.audit_per_proces, 0, 100_000),
      max_processen: Math.round(getalOf(vk.max_processen, V.max_processen, 1, 20)),
      opvolg_dagen: Math.round(getalOf(vk.opvolg_dagen, V.opvolg_dagen, 1, 60)),
      presentatie_max_dagen: Math.round(getalOf(vk.presentatie_max_dagen, V.presentatie_max_dagen, 1, 60)),
      presentatie_min_per_proces: Math.round(getalOf(vk.presentatie_min_per_proces, V.presentatie_min_per_proces, 1, 120)),
      auditdag_door: naamOf(vk.auditdag_door, V.auditdag_door),
      rapport_door: naamOf(vk.rapport_door, V.rapport_door),
    },
    prijzen: {
      weken: getalOf(pr.weken, P.weken, 1, 104),
      uurwaarde: getalOf(pr.uurwaarde, P.uurwaarde, 1, 1000),
      min_uren: getalOf(pr.min_uren, P.min_uren, 0, 100),
      andere_uurprijs: getalOf(pr.andere_uurprijs, P.andere_uurprijs, 1, 10_000),
      afronding: getalOf(pr.afronding, P.afronding, 1, 10_000),
      maten: { klein: maat('klein'), middel: maat('middel'), groot: maat('groot') },
    },
    levering: {
      bouw_dagen: Math.round(getalOf(lv.bouw_dagen, L.bouw_dagen, 1, 120)),
      nazorg_weken: Math.round(getalOf(lv.nazorg_weken, L.nazorg_weken, 0, 26)),
      nazorg_call_min: Math.round(getalOf(lv.nazorg_call_min, L.nazorg_call_min, 5, 240)),
      verantwoordelijke: naamOf(lv.verantwoordelijke, L.verantwoordelijke),
    },
    capaciteit: Array.isArray(r.capaciteit)
        ? (r.capaciteit as unknown[]).map((x) => {
            const o = obj(x)
            const naam = naamOf(o.naam, '')
            const of = (v: unknown, min: number, max: number) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) && Number(v) >= min && Number(v) <= max ? Math.round(Number(v) * 10) / 10 : null)
            const wd = Array.isArray(o.weekdagen) ? [...new Set((o.weekdagen as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 7))].sort() : []
            return naam ? { naam, dagen: of(o.dagen, 0.5, 7), tegelijk: of(o.tegelijk, 1, 20), ...(wd.length ? { weekdagen: wd } : {}) } : null
          }).filter((x): x is Bouwer => !!x).slice(0, 10)
        : S.capaciteit,
    opleveringen: { bewaar_dagen: Math.round(getalOf(obj(r.opleveringen).bewaar_dagen, S.opleveringen.bewaar_dagen, 1, 60)) },
    uitvoering: leesUitvoering(r.uitvoering),
    juridisch: Object.fromEntries(JURIDISCH.map((j) => {
      const x = obj(obj(r.juridisch)[j.key])
      return [j.key, { tekst: typeof x.tekst === 'string' ? x.tekst.replace(/\r\n/g, '\n').slice(0, 60_000) : '', versie: typeof x.versie === 'string' ? x.versie.trim().slice(0, 40) : '' }]
    })) as Record<JuridischKey, JuridischeTekst>,
    doelen: (() => {
      const D = S.doelen, dl = obj(r.doelen), td = obj(dl.trechter_doel), an = obj(dl.aannames)
      // Leeg (null of '') = bewust leeg; niet ingevuld (ontbreekt) = de schatting uit de beginwaarde.
      const leeg = (v: unknown, min: number, max: number, std: number | null = null) => (v === undefined ? std : v === null || v === '' ? null : Number.isFinite(Number(v)) && Number(v) >= min && Number(v) <= max ? Number(v) : null)
      const A = D.aannames
      const start = typeof dl.belletjes_start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dl.belletjes_start) ? dl.belletjes_start : D.belletjes_start
      const jd = Array.isArray(dl.jaardoelen)
        ? (dl.jaardoelen as unknown[]).map((x) => { const o = obj(x); const jaar = Math.round(Number(o.jaar)); const bedrag = Number(o.bedrag); return jaar >= 2020 && jaar <= 2100 && bedrag > 0 ? { jaar, bedrag: Math.round(bedrag) } : null })
            .filter((x): x is { jaar: number; bedrag: number } => !!x).sort((a, b) => a.jaar - b.jaar).slice(0, 10)
        : D.jaardoelen
      return {
        belletjes_start: start,
        jaardoelen: jd,
        trechter_doel: { belletje_afspraak: getalOf(td.belletje_afspraak, D.trechter_doel.belletje_afspraak, 0.1, 100), afspraak_voorstel: getalOf(td.afspraak_voorstel, D.trechter_doel.afspraak_voorstel, 1, 100) },
        aannames: {
          voorstel_audit: leeg(an.voorstel_audit, 1, 100, A.voorstel_audit), voorstel_audit_goed: leeg(an.voorstel_audit_goed, 1, 100, A.voorstel_audit_goed),
          audit_implementatie: leeg(an.audit_implementatie, 1, 100, A.audit_implementatie),
          workflows_per_klant: leeg(an.workflows_per_klant, 0.1, 50, A.workflows_per_klant), prijs_per_workflow: leeg(an.prijs_per_workflow, 1, 10_000_000, A.prijs_per_workflow),
          omzet_per_klant: leeg(an.omzet_per_klant, 1, 100_000_000, A.omzet_per_klant),
        },
        min_gegevens: Math.round(getalOf(dl.min_gegevens, D.min_gegevens, 1, 100)),
      }
    })(),
    media: (() => {
      const M = S.media, md = obj(r.media)
      const rp = Array.isArray(md.pakketten) ? (md.pakketten as unknown[]) : []
      const ri = Array.isArray(md.losse_items) ? (md.losse_items as unknown[]) : []
      const cm = obj(md.community_management)
      const tekst = (v: unknown, std: string, max: number) => (typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim().slice(0, max) : std)
      const inbegrepen = Array.isArray(md.inbegrepen) ? (md.inbegrepen as unknown[]).map((x) => String(x ?? '').trim().slice(0, 120)).filter(Boolean).slice(0, 12) : M.inbegrepen
      return {
        pakketten: M.pakketten.map((std) => {
          const x = obj(rp.find((p) => obj(p).key === std.key))
          return { key: std.key, naam: tekst(x.naam, std.naam, 30), prijs: getalOf(x.prijs, std.prijs, 0, 100_000), posts: Math.round(getalOf(x.posts, std.posts, 0, 200)), reels: Math.round(getalOf(x.reels, std.reels, 0, 200)), stories: Math.round(getalOf(x.stories, std.stories, 0, 200)), community: getalOf(x.community, std.community, 0, 100_000) }
        }),
        inbegrepen: inbegrepen.length ? inbegrepen : M.inbegrepen,
        community_management: { naam: tekst(cm.naam, M.community_management.naam, 60), uitleg: tekst(cm.uitleg, M.community_management.uitleg, 300), bevestigd: typeof cm.bevestigd === 'boolean' ? cm.bevestigd : M.community_management.bevestigd },
        losse_items: M.losse_items.map((std) => {
          const x = obj(ri.find((p) => obj(p).key === std.key))
          return { key: std.key, naam: tekst(x.naam, std.naam, 80), prijs: getalOf(x.prijs, std.prijs, 0, 100_000), eenheid: tekst(x.eenheid, std.eenheid, 20), bevestigd: typeof x.bevestigd === 'boolean' ? x.bevestigd : std.bevestigd }
        }),
        goedkeuring_dagen: Math.round(getalOf(md.goedkeuring_dagen, M.goedkeuring_dagen, 1, 60)),
        rondes: Math.round(getalOf(md.rondes, M.rondes, 0, 10)),
        looptijd_eerste_maanden: Math.round(getalOf(md.looptijd_eerste_maanden, M.looptijd_eerste_maanden, 1, 60)),
        verlenging_maanden: Math.round(getalOf(md.verlenging_maanden, M.verlenging_maanden, 1, 60)),
        verlenging_template_id: typeof md.verlenging_template_id === 'string' && UUID.test(md.verlenging_template_id) ? md.verlenging_template_id : null,
      }
    })(),
    klantcontact: leesKlantcontact(r.klantcontact),
    care: (() => {
      const van = uurOf(cr.werkdag_van, C.werkdag_van), tot = uurOf(cr.werkdag_tot, C.werkdag_tot)
      const goed = tot > van
      return {
        pakketten: C.pakketten.map(pakket),
        werkdag_van: goed ? van : C.werkdag_van, werkdag_tot: goed ? tot : C.werkdag_tot,
        migratie_vanaf: getalOf(cr.migratie_vanaf, C.migratie_vanaf, 0, 100_000),
        bevestigd: typeof cr.bevestigd === 'boolean' ? cr.bevestigd : S.care.bevestigd,
      }
    })(),
    metricool: leesMetricool(r.metricool),
    klanten: leesKlanten(r.klanten),
    aanwerven: leesAanwerven(r.aanwerven),
    werkopdrachten: leesWerkopdrachten(r.werkopdrachten),
    presets: leesPresets(r.presets),
    medewerkers: leesMedewerkers(r.medewerkers),
  }
}

/** Auditprijs bij Solutions: basis + prijs per proces (instellingen, nooit vast in de code). */
export function auditPrijs(processen: number, v: Pick<WerkingInstellingen['verkoop'], 'audit_basis' | 'audit_per_proces'>): number {
  return Math.round((v.audit_basis + v.audit_per_proces * processen) * 100) / 100
}

/** Wie is verantwoordelijk voor dit domein? Leeg of "meerdere" = niemand (dan beslissen de drie samen). */
export const verantwoordelijkeVanDomein = (w: Pick<WerkingInstellingen, 'domeinen'>, domein: string | null | undefined) => eigenaarVanDomein(w, domein)
export function eigenaarVanDomein(w: Pick<WerkingInstellingen, 'domeinen'>, domein: string | null | undefined): string | null {
  return isDomein(domein) ? w.domeinen[domein] : null
}

/** Is deze persoon (voornaam of volledige naam) de eigenaar? Hoofdletters en achternaam tellen niet. */
export function isEigenaar(eigenaar: string | null, naam: string | null | undefined): boolean {
  if (!eigenaar || !naam) return false
  const v = (s: string) => s.trim().split(/\s+/)[0].toLowerCase()
  return v(eigenaar) === v(naam)
}

/** Einde van het weekoverleg ("16:00" + 30 = "16:30"). */
export function eindUur(van: string, duur: number): string {
  const [u, m] = van.split(':').map(Number)
  const t = Math.min(23 * 60 + 59, u * 60 + m + duur)
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}

/** Loopt het weekoverleg nu? `dag` 1–7 (maandag = 1), `uur` "HH:MM", beide in Brussel. */
export function overlegLoopt(w: Pick<WerkingInstellingen, 'weekoverleg'>, dag: number, uur: string): boolean {
  if (!w.weekoverleg.reeks_id || dag !== w.weekoverleg.dag) return false
  return uur >= w.weekoverleg.van && uur < eindUur(w.weekoverleg.van, w.weekoverleg.duur_min)
}
