// Onderhoud en hosting bij een contract — pure module (client-safe, getest in tests/onderhoud.test.ts).
//
// Onderhoud start pas als de website loopt, en die datum verschuift vaak. Daarom is het een eigen reeks met een start
// en een einde (of zonder einde). Verschuift de start, dan schuift elke factuur die nog openstaat evenveel maanden mee:
// altijd één per maand, in volgorde, op de laatste dag van haar maand. Wat de klant al kreeg, blijft staan.

import { lastDayOfMonth, shiftYM } from '@/lib/invoices'
import { maandPlus, type Frequentie } from './factuurvoorstellen'
import { periodeNaam, type PlanPost } from './contract-plan'
import { maandenTussen, verschuifMaanden } from './maanden'

const YM = /^\d{4}-(0[1-9]|1[0-2])$/
export const isMaand = (v: unknown): v is string => typeof v === 'string' && YM.test(v)

/** Gaat deze titel over onderhoud of hosting van een website? "Beheer van de sociale media" niet. */
export function isOnderhoudTekst(tekst: string | null | undefined): boolean {
  const t = String(tekst ?? '')
  return /onderhoud|hosting|maintenance/i.test(t) || /\b(website|webshop|shopify|wordpress|technisch)[\s-]*beheer/i.test(t) || /beheer (van )?(de |het |je |uw )?(website|webshop|shopify|wordpress)/i.test(t)
}
export const isOnderhoudReeks = (r: { soort?: string | null; description?: string | null }): boolean => r.soort === 'onderhoud' || isOnderhoudTekst(r.description)

/** Wat het contract over onderhoud zegt, zoals het venster het nodig heeft. */
export type OnderhoudPost = { naam: string; bedrag: number | null; frequentie: Frequentie | null; perioden: number | null; start: string | null; omschrijving: string | null }
export const naarOnderhoudPost = (p: PlanPost): OnderhoudPost => ({ naam: p.naam, bedrag: p.bedrag, frequentie: p.frequentie, perioden: p.perioden, start: p.start, omschrijving: p.omschrijving ?? null })
export const isOnderhoudPost = (p: PlanPost): boolean => p.soort === 'terugkerend' && isOnderhoudTekst(p.naam)

/**
 * Staat er naast het onderhoud ook iets eenmaligs in het contract (de website zelf), dan plant de app het onderhoud niet
 * vanzelf: het start pas als het werk af is, en die dag kiest een mens.
 */
export function laatOnderhoudWachten(posten: PlanPost[]): PlanPost[] {
  if (!posten.some((p) => p.soort === 'eenmalig' && !isOnderhoudTekst(p.naam))) return posten
  return posten.map((p) => (isOnderhoudPost(p) ? { ...p, wacht: true } : p))
}

// ── Een reeks verschuiven ───────────────────────────────────────────────────

/** `vast` = gefactureerd, vertrokken of samengevoegd; `weg` = geannuleerd of weggehaald; `open` = nog te factureren. */
export type MaandStand = 'vast' | 'open' | 'weg'
export type OnderhoudMaand = { id: string; maand: string; stand: MaandStand; datum: string | null; factuur: string | null }
export type SchuifInvoer = {
  start: string; eind: string | null; maanden: OnderhoudMaand[]
  /** De maand waarvan het verschuiven begint; leeg = de eerste die nog openstaat. */
  vanaf?: string
  naar: string
  /** Eigen dag voor die eerste maand (bv. gesleept naar de 12de); anders de laatste dag van de maand. */
  datum?: string
  /** Het nieuwe einde; niet meegegeven = het einde schuift mee, zodat de looptijd gelijk blijft. */
  nieuwEind?: string | null
}
export type SchuifPlan = {
  start: string; eind: string | null
  /** Hoeveel maanden de open facturen opschuiven. */
  delta: number
  /** `id` leeg = een maand die nog geen eigen rij had maar wel een eigen dag krijgt. */
  rijen: { id: string | null; van: string; maand: string; datum: string; factuur: string | null }[]
  /** Maanden zonder factuur: wie één factuur naar later schuift, laat hier een maand over. */
  overslaan: string[]
  /** Merktekens van weggehaalde maanden waar nu weer een factuur komt. */
  wegMarkering: string[]
}

const naam = (m: string) => periodeNaam(m, 1)
const TE_LANG = 240

/** De eerste maand van de reeks die nog te factureren is; null = alles is gefactureerd of weggehaald. */
export function eersteOpen(r: { start: string; eind: string | null; maanden: OnderhoudMaand[] }): string | null {
  const stand = new Map(r.maanden.map((m) => [m.maand, m.stand]))
  for (let m = r.start, i = 0; i < TE_LANG && (!r.eind || m <= r.eind); m = shiftYM(m, 1), i++) if ((stand.get(m) ?? 'open') === 'open') return m
  return null
}

/** De datums van de volgende facturen, in volgorde. */
export function komendeDatums(r: { start: string; eind: string | null; maanden: OnderhoudMaand[] }, aantal = 6, dagVan: (m: string) => string = lastDayOfMonth): { maand: string; datum: string }[] {
  const per = new Map(r.maanden.map((m) => [m.maand, m]))
  const uit: { maand: string; datum: string }[] = []
  for (let m = r.start, i = 0; i < TE_LANG && uit.length < aantal && (!r.eind || m <= r.eind); m = shiftYM(m, 1), i++) {
    const rij = per.get(m)
    if (!rij || rij.stand === 'open') uit.push({ maand: m, datum: rij?.datum ?? dagVan(m) })
  }
  return uit.sort((a, b) => a.datum.localeCompare(b.datum))
}

/** Wat er verandert als het onderhoud (of één factuur ervan) naar een andere maand gaat. Nooit twee facturen in één maand. */
export function schuifPlan(r: SchuifInvoer): { plan: SchuifPlan } | { fout: string } {
  if (!isMaand(r.naar)) return { fout: 'Kies een geldige startmaand.' }
  if (r.nieuwEind && !isMaand(r.nieuwEind)) return { fout: 'Kies een geldige eindmaand.' }
  const vast = r.maanden.filter((m) => m.stand === 'vast').map((m) => m.maand).sort()
  const laatsteVast = vast[vast.length - 1] ?? null
  const eerste = eersteOpen(r) ?? shiftYM(laatsteVast ?? r.start, laatsteVast ? 1 : 0)
  const bron = r.vanaf ?? eerste
  const delta = maandenTussen(bron, r.naar)
  if (delta) {
    if (laatsteVast && r.naar <= laatsteVast) return { fout: `De factuur van ${naam(laatsteVast)} is al gefactureerd. Kies een maand erna.` }
    const stand = new Map(r.maanden.map((m) => [m.maand, m.stand]))
    const ervoor = shiftYM(bron, -1)
    for (let m = r.naar; bron !== eerste && m <= ervoor; m = shiftYM(m, 1)) {
      if (m >= r.start && (stand.get(m) ?? 'open') === 'open') return { fout: `In ${naam(m)} staat al een onderhoudsfactuur. Er komt er maar één per maand.` }
    }
  }
  const startMee = delta !== 0 && bron === eerste
  const start = startMee ? r.naar : r.start
  const eind = r.nieuwEind !== undefined ? r.nieuwEind : r.eind && delta ? shiftYM(r.eind, delta) : r.eind
  if (eind && eind < (delta ? r.naar : start)) return { fout: 'Het einde ligt vóór de start.' }

  const rijen: SchuifPlan['rijen'] = []
  for (const m of r.maanden) {
    if (m.stand === 'vast' || m.maand < bron) continue
    const maand = shiftYM(m.maand, delta)
    if (m.stand === 'open' && m.factuur && eind && maand > eind) return { fout: `De factuur van ${naam(maand)} staat al klaar en valt na het einde. Kies een later einde.` }
    const eigen = m.maand === bron && r.datum?.slice(0, 7) === maand ? r.datum : null
    const datum = eigen ?? (!delta && m.datum?.slice(0, 7) === maand ? m.datum : lastDayOfMonth(maand))
    if (delta || datum !== m.datum) rijen.push({ id: m.id, van: m.maand, maand, datum, factuur: m.stand === 'open' ? m.factuur : null })
  }
  if (delta && r.datum?.slice(0, 7) === r.naar && r.datum !== lastDayOfMonth(r.naar) && !r.maanden.some((m) => m.maand === bron)) rijen.push({ id: null, van: bron, maand: r.naar, datum: r.datum, factuur: null })
  rijen.sort((a, b) => a.maand.localeCompare(b.maand))
  const overslaan: string[] = []
  if (!startMee && delta > 0) for (let m = bron; m < r.naar; m = shiftYM(m, 1)) if (!vast.includes(m)) overslaan.push(m)
  const wegMarkering = delta < 0 ? r.maanden.filter((m) => m.stand === 'weg' && m.maand < bron && m.maand >= r.naar).map((m) => m.id) : []
  return { plan: { start, eind, delta, rijen, overslaan, wegMarkering } }
}

// ── Teksten en losse facturen ───────────────────────────────────────────────

/** De periode in een titel of omschrijving mee verzetten: "Hosting Q1 2027" wordt "Hosting Q2 2027". */
export function schuifTekst(tekst: string | null, delta: number, periode?: { van: string | null; tot: string | null } | null): string | null {
  if (!tekst || !delta) return tekst
  if (periode?.van && periode.tot) {
    const vanM = periode.van.slice(0, 7), n = maandenTussen(vanM, periode.tot.slice(0, 7)) + 1
    const oud = periodeNaam(vanM, n)
    if (n > 0 && tekst.includes(oud)) return tekst.split(oud).join(periodeNaam(maandPlus(vanM, delta), n))
  }
  return verschuifMaanden(tekst, delta)
}

export type LosseFactuur = { id: string; datum: string; van?: string | null; tot?: string | null }
/** Onderhoud dat als losse facturen klaarstaat (per kwartaal, per jaar): allemaal evenveel maanden opschuiven. */
export function schuifLos(facturen: LosseFactuur[], naar: string): { delta: number; rijen: { id: string; oud: string; datum: string; van: string | null; tot: string | null }[] } {
  const op = [...facturen].sort((a, b) => a.datum.localeCompare(b.datum))
  const delta = op.length && isMaand(naar) ? maandenTussen(op[0].datum.slice(0, 7), naar) : 0
  return {
    delta,
    rijen: delta ? op.map((f) => ({
      id: f.id, oud: f.datum, datum: lastDayOfMonth(shiftYM(f.datum.slice(0, 7), delta)),
      van: f.van ? `${shiftYM(f.van.slice(0, 7), delta)}-01` : null, tot: f.tot ? lastDayOfMonth(shiftYM(f.tot.slice(0, 7), delta)) : null,
    })) : [],
  }
}

const WOORDEN = [/onderhoud|maintenance|beheer/i, /hosting/i]
/** Gaat het om hetzelfde onderhoud? Zelfde naam, zelfde bedrag, of allebei onderhoud (of allebei hosting). Dan mag het maar één keer lopen. */
export function zelfdeOnderhoud(a: { naam: string | null; bedrag: number | string | null }, b: { naam: string | null; bedrag: number | string | null }): boolean {
  const n = (x: string | null) => String(x ?? '').trim().toLowerCase()
  return n(a.naam) === n(b.naam) || Math.abs((Number(a.bedrag) || 0) - (Number(b.bedrag) || 0)) < 0.005 || WOORDEN.some((w) => w.test(n(a.naam)) && w.test(n(b.naam)))
}

/** Lopen twee periodes door elkaar? Zonder einde = altijd door. */
export const overlapt = (a: { start: string; eind: string | null }, b: { start: string; eind: string | null }): boolean => (!b.eind || a.start <= b.eind) && (!a.eind || b.start <= a.eind)

export const FREQ_LABEL: Record<string, string> = { maandelijks: 'per maand', kwartaal: 'per kwartaal', jaarlijks: 'per jaar' }
export const FREQ_MAANDEN: Record<string, number> = { maandelijks: 1, kwartaal: 3, jaarlijks: 12 }
