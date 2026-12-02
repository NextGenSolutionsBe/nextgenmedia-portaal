/**
 * Medewerkers (werking versie 3, fase 4, 28 nov 2026): 1-op-1's, verlof en
 * ziekte, aankopen, de eerste keren nakijken, groeifase en gebroken afspraken.
 *
 * Eén sleutel in Instellingen → Werking: `medewerkers`. Elke termijn en drempel
 * heeft een beginwaarde; ongeldig of leeg = die beginwaarde. Pure regels
 * (client-safe), getest in tests/werking-v3-fase4.test.ts.
 *
 * Bewust zonder import uit ./instellingen: dat bestand neemt deze beginwaarden
 * over, en een kring tussen de twee laat de beginwaarden leeg.
 */
import { plusDagen, plusWerkdagen } from '@/lib/opvolging-label'

// ── Instellingen ────────────────────────────────────────────────────────────

export type MedewerkerInstellingen = {
  /** 1-op-1's: voorstel voor het vaste gesprek, en na hoeveel dagen zonder gesprek het in Op te volgen staat. */
  een_op_een: { interval_weken: number; duur_min: number; max_dagen_zonder: number }
  /** Verlof: hoe lang vooraf aanvragen. Een periode in kalenderdagen, een losse dag in werkdagen. */
  verlof: { periode_dagen_vooraf: number; losse_dag_werkdagen_vooraf: number }
  /** Ziekte: tegen welk uur de medewerker belt (enkel als tekst in het dossier). */
  ziekte: { bellen_voor: string }
  /** De eerste keren nakijken: na zoveel goedkeuringen per soort verstuurt de medewerker zelf. */
  nakijken: { drempel: number }
  /** Aankopen: vanaf welk bedrag (incl. btw) een zaakvoerder goedkeuring nodig heeft. */
  aankopen: { drempel_incl: number }
  /** Gebroken afspraken: over hoeveel dagen de app telt, en vanaf welke dag ze kijkt. */
  afspraken: { telperiode_dagen: number; vanaf: string }
}

export const STANDAARD_MEDEWERKERS: MedewerkerInstellingen = {
  een_op_een: { interval_weken: 2, duur_min: 30, max_dagen_zonder: 14 },
  verlof: { periode_dagen_vooraf: 14, losse_dag_werkdagen_vooraf: 2 },
  ziekte: { bellen_voor: '09:00' },
  nakijken: { drempel: 5 },
  aankopen: { drempel_incl: 1000 },
  afspraken: { telperiode_dagen: 30, vanaf: '2026-11-28' },
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const getal = (v: unknown, std: number, min: number, max: number): number => {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v)
  return v !== null && v !== '' && Number.isFinite(n) && n >= min && n <= max ? n : std
}
const heel = (v: unknown, std: number, min: number, max: number) => Math.round(getal(v, std, min, max))
const DATUM = /^\d{4}-\d{2}-\d{2}$/
const uur = (v: unknown, std: string): string => {
  const m = typeof v === 'string' ? /^(\d{1,2})[:.u](\d{2})$/.exec(v.trim()) : null
  if (!m) return std
  const u = Number(m[1]), mi = Number(m[2])
  return u <= 23 && mi <= 59 ? `${String(u).padStart(2, '0')}:${String(mi).padStart(2, '0')}` : std
}

export function leesMedewerkers(ruw: unknown): MedewerkerInstellingen {
  const r = obj(ruw), S = STANDAARD_MEDEWERKERS
  const eo = obj(r.een_op_een), vl = obj(r.verlof), zk = obj(r.ziekte), nk = obj(r.nakijken), ak = obj(r.aankopen), af = obj(r.afspraken)
  return {
    een_op_een: {
      interval_weken: heel(eo.interval_weken, S.een_op_een.interval_weken, 1, 8),
      duur_min: heel(eo.duur_min, S.een_op_een.duur_min, 15, 120),
      max_dagen_zonder: heel(eo.max_dagen_zonder, S.een_op_een.max_dagen_zonder, 1, 120),
    },
    verlof: {
      periode_dagen_vooraf: heel(vl.periode_dagen_vooraf, S.verlof.periode_dagen_vooraf, 0, 120),
      losse_dag_werkdagen_vooraf: heel(vl.losse_dag_werkdagen_vooraf, S.verlof.losse_dag_werkdagen_vooraf, 0, 30),
    },
    ziekte: { bellen_voor: uur(zk.bellen_voor, S.ziekte.bellen_voor) },
    nakijken: { drempel: heel(nk.drempel, S.nakijken.drempel, 0, 50) },
    aankopen: { drempel_incl: getal(ak.drempel_incl, S.aankopen.drempel_incl, 0, 1_000_000) },
    afspraken: {
      telperiode_dagen: heel(af.telperiode_dagen, S.afspraken.telperiode_dagen, 7, 120),
      vanaf: typeof af.vanaf === 'string' && DATUM.test(af.vanaf) ? af.vanaf : S.afspraken.vanaf,
    },
  }
}

// ── Groeifase ───────────────────────────────────────────────────────────────

export const GROEIFASES = [
  { key: 'nu', label: 'Nu' },
  { key: 'daarna', label: 'Daarna' },
  { key: 'op_termijn', label: 'Op termijn' },
] as const
export type Groeifase = (typeof GROEIFASES)[number]['key']
export const isGroeifase = (v: unknown): v is Groeifase => GROEIFASES.some((g) => g.key === v)
export const groeifaseLabel = (g: string | null | undefined) => GROEIFASES.find((x) => x.key === g)?.label ?? 'Nu'

/** Vanaf "Daarna" verstuurt de medewerker zelf: geen nakijken meer. */
export const verstuurtZelf = (g: string | null | undefined) => g === 'daarna' || g === 'op_termijn'

/**
 * Wat elke fase aanzet, per rolsjabloon (uit de opdracht van 28 nov 2026). Wat
 * de app afdwingt: het nakijken (tot "Daarna") en voor Uitvoerder Solutions nooit
 * de pipeline of de cijfers. De rest is een afspraak die hier zichtbaar staat.
 */
export const GROEIPAD: Record<string, { naam: string; fases: Record<Groeifase, string> }> = {
  uitvoerder_solutions: {
    naam: 'Uitvoerder Solutions',
    fases: {
      nu: 'Bouwt en schrijft rapporten. De eerste keren worden nagekeken.',
      daarna: 'Verstuurt zelf. Maakt zelf offertes voor extra werk bij bestaande klanten van Solutions en behandelt klachten. Ziet nooit dealwaarden of cijfers.',
      op_termijn: 'Kan verantwoordelijke zijn voor een deel van de klanten van Solutions.',
    },
  },
  uitvoerder_media: {
    naam: 'Uitvoerder Media',
    fases: {
      nu: 'Posts, montage en visuals. Shoots samen met een vennoot. De eerste keren worden nagekeken.',
      daarna: 'Shoot alleen en verstuurt zelf.',
      op_termijn: 'Heeft eigen klantrelaties en kan aanspreekpunt zijn op de klantfiche.',
    },
  },
}

/** Uitvoerder Solutions ziet nooit dealwaarden of cijfers: de module NextGenSolutions (pipeline en Cijfers) gaat er altijd af. */
export const SJABLOON_ZONDER_DEALWAARDEN = 'uitvoerder_solutions'
export function zonderDealwaarden(modules: string[], sjabloon: string | null | undefined): string[] {
  return sjabloon === SJABLOON_ZONDER_DEALWAARDEN ? modules.filter((m) => m !== 'nextgensolutions') : modules
}

/**
 * Sinds 2 dec 2026 ziet de Uitvoerder Solutions de Pipeline (enkel Solutions) om
 * voorstellen voor te bereiden, maar nooit bedragen: elke kaart gaat hierdoor.
 */
export function pipelineZonderBedragen<T extends Record<string, unknown>>(o: T): T {
  const offerte = o.offerte && typeof o.offerte === 'object' ? { ...(o.offerte as Record<string, unknown>), bedrag_excl: null, bedrag: null } : o.offerte
  return { ...o, bedrag_excl: null, waarde: null, waarde_bron: null, facturatie: null, facturen: [], ngs_waarde: null, offerte } as T
}

// ── De eerste keren nakijken ────────────────────────────────────────────────

export const NAKIJK_SOORTEN = [
  { key: 'media_oplevering', label: 'Oplevering bij Media', meervoud: 'opleveringen bij Media', tak: 'media', domein: 'marketing' },
  { key: 'media_content', label: 'Content voor de kalender', meervoud: 'contentkalenders', tak: 'media', domein: 'marketing' },
  { key: 'solutions_audit', label: 'Auditrapport bij Solutions', meervoud: 'auditrapporten', tak: 'solutions', domein: 'solutions' },
  { key: 'solutions_oplevering', label: 'Oplevering bij Solutions', meervoud: 'opleveringen bij Solutions', tak: 'solutions', domein: 'solutions' },
] as const
export type NakijkSoort = (typeof NAKIJK_SOORTEN)[number]['key']
export const isNakijkSoort = (v: unknown): v is NakijkSoort => NAKIJK_SOORTEN.some((s) => s.key === v)
export const nakijkSoort = (k: string) => NAKIJK_SOORTEN.find((s) => s.key === k) ?? NAKIJK_SOORTEN[0]

/** Wie keurt goed: bij Solutions de verantwoordelijke van Solutions, bij Media de CMO (verantwoordelijke van Marketing). */
export const nakijkDomein = (soort: NakijkSoort): 'marketing' | 'solutions' => nakijkSoort(soort).domein

export type NakijkAanvraag = { soort: string; aanvrager_user_id: string; status: string; beoordeeld_op: string | null; created_at: string }
export type Terugzetting = { auth_user_id: string; soort: string; created_at: string }

/** Hoeveel keer werd het werk van deze persoon van deze soort goedgekeurd, sinds de laatste keer dat een zaakvoerder de teller terugzette? */
export function teller(aanvragen: NakijkAanvraag[], terug: Terugzetting[], userId: string, soort: string): number {
  const sinds = terug.filter((t) => t.auth_user_id === userId && t.soort === soort).map((t) => t.created_at).sort().pop() ?? ''
  return aanvragen.filter((a) => a.aanvrager_user_id === userId && a.soort === soort && a.status === 'goedgekeurd' && (a.beoordeeld_op ?? a.created_at) > sinds).length
}

/** Moet dit eerst nagekeken worden? Nooit voor een zaakvoerder, nooit vanaf groeifase "Daarna", anders tot de drempel. */
export function moetNagekeken(p: { isZaakvoerder: boolean; groeifase: string | null | undefined }, tel: number, drempel: number): boolean {
  if (p.isZaakvoerder || verstuurtZelf(p.groeifase)) return false
  return tel < drempel
}

/** "Je eerste 5 opleveringen bij Media worden nagekeken (2 van 5)." */
export function nakijkTekst(soort: NakijkSoort, tel: number, drempel: number): string {
  return `Je eerste ${drempel} ${nakijkSoort(soort).meervoud} worden nagekeken (${Math.min(tel, drempel)} van ${drempel} goedgekeurd). Zet dit op Ter controle.`
}

/** Een voornaam of volledige naam tegenover een andere: enkel de voornaam telt, hoofdletters niet. */
const zelfdeVoornaam = (a: string | null | undefined, b: string | null | undefined) => {
  const v = (s: string | null | undefined) => (s ?? '').trim().split(/\s+/)[0].toLowerCase()
  return !!v(a) && v(a) === v(b)
}

/**
 * Mag deze zaakvoerder dit nakijken? De verantwoordelijke van het domein (bij
 * Media de CMO, bij Solutions de verantwoordelijke van Solutions). Is die naam
 * van geen enkele zaakvoerder (leeg of iemand anders), dan mag elke zaakvoerder:
 * er moet altijd iemand kunnen goedkeuren.
 */
export function magBeoordelen(ik: { isAdmin: boolean; naam: string }, verantwoordelijke: string | null, vennoten: { naam: string }[]): boolean {
  if (!ik.isAdmin) return false
  if (zelfdeVoornaam(verantwoordelijke, ik.naam)) return true
  return !vennoten.some((v) => zelfdeVoornaam(verantwoordelijke, v.naam))
}

// ── Verlof en ziekte ────────────────────────────────────────────────────────

/** Mag deze zaakvoerder dit verlof beslissen? De goedkeurder van de medewerker; zonder goedkeurder elke zaakvoerder. */
export const magVerlofBeslissen = (ik: { isAdmin: boolean; userId: string }, goedkeurder: string | null) => ik.isAdmin && (!goedkeurder || goedkeurder === ik.userId)

/** Wie keurt het verlof goed: de ingestelde persoon, anders de vennoot van de 1-op-1. */
export const goedkeurderVan = (p: { verlof_goedkeurder?: string | null; een_op_een_door?: string | null }): string | null =>
  p.verlof_goedkeurder || p.een_op_een_door || null

/** Een losse dag of een langere periode? */
export const isLosseDag = (van: string, tot: string) => van === tot

/**
 * Kan dit verlof nog aangevraagd worden? Een losse dag minstens x werkdagen
 * vooraf, een langere periode minstens y dagen vooraf. Geeft de fout in gewone
 * taal, of null.
 */
export function verlofFout(van: string, tot: string, vandaag: string, inst: Pick<MedewerkerInstellingen, 'verlof'>): string | null {
  if (!DATUM.test(van) || !DATUM.test(tot)) return 'Kies van wanneer tot wanneer.'
  if (tot < van) return 'De laatste dag ligt na de eerste.'
  if (van <= vandaag) return 'Verlof vraag je vooraf aan.'
  if (isLosseDag(van, tot)) {
    const n = inst.verlof.losse_dag_werkdagen_vooraf
    const vroegst = plusWerkdagen(vandaag, n)
    if (van < vroegst) return `Een losse dag vraag je minstens ${n} ${n === 1 ? 'werkdag' : 'werkdagen'} vooraf aan (vanaf ${vroegst.split('-').reverse().join('/')}).`
    return null
  }
  const n = inst.verlof.periode_dagen_vooraf
  const vroegst = plusDagen(vandaag, n)
  if (van < vroegst) return `Een langere periode vraag je minstens ${n} dagen vooraf aan (vanaf ${vroegst.split('-').reverse().join('/')}).`
  return null
}

/** Werkdagen (ma–vr) in een periode, beide grenzen inbegrepen, beperkt tot [bereikVan, bereikTot]. */
export function dagenInPeriode(van: string, tot: string, bereikVan: string, bereikTot: string, werkdagen: number[] = [1, 2, 3, 4, 5]): string[] {
  const begin = van > bereikVan ? van : bereikVan
  const einde = tot < bereikTot ? tot : bereikTot
  const uit: string[] = []
  for (let d = begin, n = 0; d <= einde && n < 400; d = plusDagen(d, 1), n++) {
    const wd = ((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7) + 1
    if (werkdagen.includes(wd)) uit.push(d)
  }
  return uit
}

export const AFWEZIG_STATUS: Record<string, string> = { aangevraagd: 'Wacht op goedkeuring', goedgekeurd: 'Goedgekeurd', afgekeurd: 'Niet goedgekeurd', ingetrokken: 'Ingetrokken' }

// ── 1-op-1's ────────────────────────────────────────────────────────────────

/**
 * Staat de 1-op-1 te laat? Na `maxDagen` zonder gesprek (vanaf het laatste
 * gesprek, of vanaf de start van de medewerker als er nog geen was). Geeft de
 * dag waarop het moest, of null als het nog niet te laat is.
 */
export function eenOpEenTeLaat(laatste: string | null, start: string | null, vandaag: string, maxDagen: number): string | null {
  const basis = laatste ?? start
  if (!basis) return null
  const moest = plusDagen(basis.slice(0, 10), maxDagen)
  return moest < vandaag ? moest : null
}

/** De vennoot die de 1-op-1's doet: ingesteld, anders wie het laatste gesprek voerde. */
export const eenOpEenVennoot = (p: { een_op_een_door?: string | null }, laatsteMet: string | null | undefined): string | null => p.een_op_een_door || laatsteMet || null

// ── Aankopen ────────────────────────────────────────────────────────────────

/** Heeft een aankoop goedkeuring nodig? Een medewerker altijd, een zaakvoerder boven de drempel (incl. btw). */
export function aankoopNodigGoedkeuring(incl: number, drempel: number, aanvragerIsZaakvoerder: boolean): boolean {
  return !aanvragerIsZaakvoerder || incl > drempel
}

/**
 * Wie keurt goed: voor een zaakvoerder de andere zaakvoerders (zoals vroeger),
 * voor een medewerker de vennoot die zijn verlof goedkeurt. Is die niet gekend,
 * dan de zaakvoerders (nooit niemand).
 */
export function aankoopGoedkeurders(o: { aanvragerEmail: string | null; aanvragerIsZaakvoerder: boolean; zaakvoerders: string[]; goedkeurderEmail: string | null }): string[] {
  const aanvrager = (o.aanvragerEmail ?? '').toLowerCase()
  const andere = o.zaakvoerders.map((e) => e.toLowerCase()).filter((e) => e && e !== aanvrager)
  if (o.aanvragerIsZaakvoerder) return andere
  const g = (o.goedkeurderEmail ?? '').toLowerCase()
  return g && g !== aanvrager ? [g] : andere
}

// ── Gebroken afspraken ──────────────────────────────────────────────────────

/** Vóór de deadline kan je ze verschuiven (met reden, nieuwe deadline en oplossing). */
export const kanVerschuiven = (deadline: string | null | undefined, nu: Date = new Date()) => !!deadline && Date.parse(deadline) > nu.getTime()

export function controleerVerschuiving(b: Record<string, unknown>, oud: string | null | undefined, nu: Date = new Date()): { ok: true; reden: string; oplossing: string; nieuwe: string } | { ok: false; fout: string } {
  if (!kanVerschuiven(oud, nu)) return { ok: false, fout: 'De deadline is al voorbij. Verschuiven kan enkel vóór de deadline.' }
  const reden = String(b.reden ?? '').replace(/\s+/g, ' ').trim().slice(0, 500)
  const oplossing = String(b.oplossing ?? '').replace(/\s+/g, ' ').trim().slice(0, 500)
  const nieuwe = typeof b.nieuwe_deadline === 'string' ? b.nieuwe_deadline : ''
  if (reden.length < 3) return { ok: false, fout: 'Geef een reden.' }
  if (oplossing.length < 3) return { ok: false, fout: 'Zeg wat de oplossing is.' }
  const t = Date.parse(nieuwe)
  if (!Number.isFinite(t)) return { ok: false, fout: 'Kies de nieuwe deadline.' }
  if (t <= Date.parse(oud!)) return { ok: false, fout: 'De nieuwe deadline ligt later dan de oude.' }
  return { ok: true, reden, oplossing, nieuwe: new Date(t).toISOString() }
}

/** De nieuwe afspraak bij het registreren: het enige verplichte veld (geen veld voor redenen). */
export function controleerRegistratie(b: Record<string, unknown>): { ok: true; nieuwe_afspraak: string } | { ok: false; fout: string } {
  const t = String(b.nieuwe_afspraak ?? '').replace(/\s+/g, ' ').trim().slice(0, 500)
  return t.length < 3 ? { ok: false, fout: 'Schrijf de nieuwe afspraak.' } : { ok: true, nieuwe_afspraak: t }
}

export type Geregistreerd = { persoon_user_id: string; deadline: string; status: string }

/** Hoeveel gebroken afspraken van deze persoon in de telperiode (op de dag van de deadline)? */
export function telGebroken(lijst: Geregistreerd[], userId: string, nu: Date, dagen: number): number {
  const sinds = nu.getTime() - dagen * 86_400_000
  return lijst.filter((g) => g.persoon_user_id === userId && g.status === 'geregistreerd' && Date.parse(g.deadline) >= sinds).length
}

export type Stap = 1 | 2 | 3
/** De volgende stap bij de zoveelste gebroken afspraak binnen de telperiode. */
export const volgendeStap = (aantal: number): Stap => (aantal >= 3 ? 3 : aantal === 2 ? 2 : 1)

export const STAP_TEKST: Record<Stap, { titel: string; uitleg: string; knop: string }> = {
  1: { titel: 'Gesprek van 5 minuten, vandaag', uitleg: 'Wat was de afspraak, wat is er gebeurd, wat is de nieuwe afspraak?', knop: 'Taak maken' },
  2: { titel: 'Punt op de agenda van de volgende 1-op-1', uitleg: 'De tweede keer binnen de telperiode: een patroon, dat bespreek je in de 1-op-1.', knop: 'Op de agenda zetten' },
  3: { titel: 'Gesprek met twee vennoten', uitleg: 'Twee vennoten zitten samen met de persoon en bekijken of de samenwerking klopt.', knop: 'Taak maken en de andere vennoten verwittigen' },
}

/** Voor een vennoot is er geen 1-op-1: de tweede stap is het weekoverleg, waar hun gebroken afspraken bovenaan staan. */
export const STAP2_VENNOOT = { titel: 'Bovenaan het volgende weekoverleg', uitleg: 'Gebroken afspraken van vennoten staan bovenaan het weekoverleg.', knop: 'Gezien' }

/** Een missed deadline van één persoon: de sleutel waarop een beslissing (registreren of niet) bewaard wordt. */
export const gebrokenRef = (bron: 'ag' | 'ov', id: string, deadline: string, userId: string) => `${bron}:${id}:${Date.parse(deadline)}:${userId}`

export type DeadlineItem = { id: string; titel: string; deadline_op: string; status: string; afgerond_op: string | null; personen: string[] }

/**
 * Welke deadlines zijn voorbij zonder dat de taak af was? Een open taak met een
 * voorbije deadline, of een taak die pas na de deadline afgevinkt werd. Enkel
 * binnen [vanaf, nu]. Per persoon (user id) één voorstel; wat al beslist is
 * (registreren of niet) komt niet terug.
 */
export function gemisteDeadlines(items: DeadlineItem[], vanaf: Date, nu: Date, beslist: Set<string>): { ref: string; item: DeadlineItem; userId: string; laatAf: boolean }[] {
  const uit: { ref: string; item: DeadlineItem; userId: string; laatAf: boolean }[] = []
  for (const i of items) {
    const d = Date.parse(i.deadline_op)
    if (!Number.isFinite(d) || d < vanaf.getTime() || d >= nu.getTime()) continue
    const klaar = i.status === 'klaar'
    const laatAf = klaar && !!i.afgerond_op && Date.parse(i.afgerond_op) > d
    if (klaar && !laatAf) continue
    for (const u of new Set(i.personen)) {
      const ref = gebrokenRef('ag', i.id, i.deadline_op, u)
      if (!beslist.has(ref)) uit.push({ ref, item: i, userId: u, laatAf })
    }
  }
  return uit.sort((a, b) => b.item.deadline_op.localeCompare(a.item.deadline_op))
}
