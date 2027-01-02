// Mogelijke dubbele facturen — PUUR (client-safe, getest in
// tests/facturatie-dubbels.test.ts).
//
// Enkel een waarschuwing: de app verwijdert, versmelt of wijzigt nooit iets.
// Twee items lijken een dubbel als:
//  · nummer — ze hetzelfde externe factuurnummer hebben;
//  · bedrag — zelfde klant en zelfde bedrag in dezelfde maand, of in de maand
//    ervoor of erna en hoogstens 21 dagen uit elkaar;
//  · tekst  — zelfde klant, bijna dezelfde titel of omschrijving en bijna
//    hetzelfde bedrag (ook als het ene incl. en het andere excl. btw is),
//    hoogstens 45 dagen uit elkaar.
// Nooit een dubbel: twee maanden van dezelfde reeks, een factuur en de maand
// waar ze bij hoort, geannuleerde items, titels met een andere periode
// ("november" tegenover "december", "Q1" tegenover "Q2", "termijn 2 van 6"
// tegenover "3 van 6") en een vast maandritme (zelfde dag in opeenvolgende
// maanden). Wat iemand als "Geen dubbel" aanduidde, telt niet meer.

export type DubbelKandidaat = {
  id: string
  client_id: string | null
  klant: string
  /** 'YYYY-MM-DD' */
  datum: string
  bedrag_excl: number
  /** Titel of project. */
  titel?: string | null
  omschrijving?: string | null
  extern_nr?: string | null
  recurring_id?: string | null
  invoice_id?: string | null
  status?: string | null
}

export type DubbelReden = 'nummer' | 'bedrag' | 'tekst'
export type DubbelMatch = {
  /** Het item zelf. */
  id: string
  /** Het andere item. */
  met: string
  reden: DubbelReden
  uitleg: string
  /** Sleutel om "Geen dubbel" te onthouden (zie paarVan). */
  paar: string
}

const UIT = new Set(['geannuleerd', 'gecrediteerd', 'contract_vervallen'])
const RANG: Record<DubbelReden, number> = { nummer: 0, bedrag: 1, tekst: 2 }

/** Sleutel van één kant: een reeks telt als geheel (eens "geen dubbel", altijd). */
export const kantVan = (k: Pick<DubbelKandidaat, 'id' | 'recurring_id'>): string => (k.recurring_id ? `rec:${k.recurring_id}` : k.id)
/** Volgorde-onafhankelijke sleutel van een paar. */
export const paarSleutel = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`)
export const paarVan = (a: DubbelKandidaat, b: DubbelKandidaat): string => paarSleutel(kantVan(a), kantVan(b))
/** Een geldige paarsleutel (wat de server aanvaardt). */
export const isPaar = (s: unknown): s is string => typeof s === 'string' && s.length <= 200 && /^[a-z]{3}:[^|\s]{1,90}\|[a-z]{3}:[^|\s]{1,90}$/.test(s)

// ── Normaliseren ────────────────────────────────────────────────────────────
const zonderAccenten = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '')

/** "2026-0123", "2026/123" en "2026 123" zijn hetzelfde nummer. */
export function normNummer(s: string | null | undefined): string | null {
  const delen = String(s ?? '').toLowerCase().match(/[a-z]+|\d+/g)
  if (!delen?.length) return null
  return delen.map((d) => (/^\d+$/.test(d) ? d.replace(/^0+(?=\d)/, '') : d)).join('-')
}

const RECHTSVORMEN = new Set(['bv', 'bvba', 'nv', 'vof', 'commv', 'cv', 'cvba', 'vzw', 'srl', 'sa', 'sprl', 'ltd', 'gmbh', 'ebvba'])
const GEEN_KLANT = new Set(['', 'geen klant', 'onbekende klant', 'onbekend'])
/** Klantnaam zonder hoofdletters, accenten en rechtsvorm. */
export function normKlant(s: string | null | undefined): string | null {
  const t = zonderAccenten(String(s ?? '').toLowerCase()).replace(/comm\.\s*v\.?/g, 'commv').replace(/[^a-z0-9]+/g, ' ').trim()
  if (GEEN_KLANT.has(t)) return null
  const woorden = t.split(' ').filter((w) => w && !RECHTSVORMEN.has(w))
  return woorden.length ? woorden.join(' ') : null
}

const STOP = new Set(['de', 'het', 'een', 'en', 'van', 'voor', 'in', 'op', 'met', 'aan', 'te', 'per', 'tot', 'factuur', 'excl', 'incl', 'btw'])
function woorden(s: string): string[] {
  return zonderAccenten(s.toLowerCase()).replace(/[^a-z0-9]+/g, ' ').split(' ').filter((w) => w.length > 1 && !STOP.has(w))
}
/** Gelijkenis (Dice) tussen twee teksten, 0 … 1. */
export function gelijkenis(a: string, b: string): number {
  const A = new Set(woorden(a)), B = new Set(woorden(b))
  if (!A.size || !B.size) return 0
  let samen = 0
  for (const w of A) if (B.has(w)) samen++
  return (2 * samen) / (A.size + B.size)
}

// ── Periodes in een titel ───────────────────────────────────────────────────
const MAAND_WOORDEN: Record<string, number> = {
  januari: 1, jan: 1, februari: 2, feb: 2, maart: 3, mrt: 3, april: 4, apr: 4, mei: 5, juni: 6, jun: 6, juli: 7, jul: 7,
  augustus: 8, aug: 8, september: 9, sep: 9, sept: 9, oktober: 10, okt: 10, november: 11, nov: 11, december: 12, dec: 12,
}
export type Periodes = { maanden: Set<number>; jaren: Set<number>; kwartalen: Set<number>; termijnen: Set<string>; soorten: Set<string> }
/** Welke maanden, jaren, kwartalen en termijnen een titel noemt. */
export function periodesIn(tekst: string): Periodes {
  const t = zonderAccenten(tekst.toLowerCase())
  const p: Periodes = { maanden: new Set(), jaren: new Set(), kwartalen: new Set(), termijnen: new Set(), soorten: new Set() }
  for (const w of t.split(/[^a-z0-9]+/)) {
    if (MAAND_WOORDEN[w]) p.maanden.add(MAAND_WOORDEN[w])
    if (/^20[23]\d$/.test(w)) p.jaren.add(Number(w))
    const q = /^q([1-4])$/.exec(w)
    if (q) p.kwartalen.add(Number(q[1]))
    if (w === 'voorschot' || w === 'saldo' || w === 'eindfactuur' || w === 'slotfactuur') p.soorten.add(w === 'voorschot' ? 'voorschot' : 'saldo')
  }
  for (const m of t.matchAll(/kwartaal\s*([1-4])\b/g)) p.kwartalen.add(Number(m[1]))
  for (const m of t.matchAll(/\b(\d{1,2})\s*(?:van|\/)\s*(\d{1,2})\b/g)) if (Number(m[1]) <= Number(m[2])) p.termijnen.add(`${Number(m[1])}/${Number(m[2])}`)
  for (const m of t.matchAll(/\b(?:termijn|deel|schijf)\s*(\d{1,2})\b/g)) p.termijnen.add(String(Number(m[1])))
  return p
}
/** Beide noemen iets, en niets ervan is hetzelfde. */
const verschilt = (a: Set<number | string>, b: Set<number | string>) => a.size > 0 && b.size > 0 && ![...a].some((x) => b.has(x))
/** Noemen beide titels een periode (of voorschot tegenover saldo), en is die anders? Dan zijn het verschillende facturen. */
export function anderePeriode(a: string, b: string): boolean {
  const pa = periodesIn(a), pb = periodesIn(b)
  return verschilt(pa.maanden, pb.maanden) || verschilt(pa.jaren, pb.jaren) || verschilt(pa.kwartalen, pb.kwartalen) || verschilt(pa.termijnen, pb.termijnen) || verschilt(pa.soorten, pb.soorten)
}

// ── Datums ──────────────────────────────────────────────────────────────────
const dag = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)))
export const dagenTussen = (a: string, b: string): number => Math.round(Math.abs(dag(a) - dag(b)) / 86_400_000)
const maandNr = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1
const isMaandEinde = (d: string) => new Date(dag(d) + 86_400_000).getUTCDate() === 1
/** Opeenvolgende maanden op dezelfde dag (of allebei de laatste dag): een vast maandritme. */
export function maandRitme(a: string, b: string): boolean {
  if (Math.abs(maandNr(a) - maandNr(b)) !== 1) return false
  return a.slice(8, 10) === b.slice(8, 10) || (isMaandEinde(a) && isMaandEinde(b))
}

const tekstVan = (k: DubbelKandidaat) => [k.titel, k.omschrijving].filter(Boolean).join(' ')
const r2 = (n: number) => Math.round(n * 100) / 100
/** Bijna hetzelfde bedrag: hoogstens 2% verschil, of het ene is het andere met btw (21, 12 of 6%). */
export function bijnaZelfdeBedrag(a: number, b: number): boolean {
  if (!(a > 0) || !(b > 0)) return false
  const [k, g] = a <= b ? [a, b] : [b, a]
  if ((g - k) / g <= 0.02) return true
  return [1.21, 1.12, 1.06].some((f) => Math.abs(k * f - g) <= Math.max(0.05, g * 0.005))
}

const zelfdeKlant = (a: DubbelKandidaat, b: DubbelKandidaat): boolean => {
  if (a.client_id && b.client_id) return a.client_id === b.client_id
  const na = normKlant(a.klant), nb = normKlant(b.klant)
  return !!na && na === nb
}

/** Waarom twee items op elkaar lijken, of null. Puur, zonder "geen dubbel". */
export function lijktDubbel(a: DubbelKandidaat, b: DubbelKandidaat): { reden: DubbelReden; uitleg: string } | null {
  if (a.id === b.id) return null
  if (a.invoice_id && b.invoice_id && a.invoice_id === b.invoice_id) return null
  if (UIT.has(String(a.status ?? '')) || UIT.has(String(b.status ?? ''))) return null
  const na = normNummer(a.extern_nr), nb = normNummer(b.extern_nr)
  if (na && na === nb) return { reden: 'nummer', uitleg: `Zelfde factuurnummer (${String(a.extern_nr).trim()})` }
  if (a.recurring_id && a.recurring_id === b.recurring_id) return null
  if (!zelfdeKlant(a, b)) return null
  // Een creditnota lijkt altijd op haar factuur.
  if (a.bedrag_excl < 0 || b.bedrag_excl < 0) return null
  const ta = tekstVan(a), tb = tekstVan(b)
  if (anderePeriode(ta, tb)) return null
  if (maandRitme(a.datum, b.datum)) return null
  const dagen = dagenTussen(a.datum, b.datum)
  const maandVerschil = Math.abs(maandNr(a.datum) - maandNr(b.datum))
  if (a.bedrag_excl > 0 && r2(a.bedrag_excl) === r2(b.bedrag_excl) && (maandVerschil === 0 || (maandVerschil === 1 && dagen <= 21))) {
    return { reden: 'bedrag', uitleg: maandVerschil === 0 ? 'Zelfde klant en bedrag in dezelfde maand' : `Zelfde klant en bedrag, ${dagen} ${dagen === 1 ? 'dag' : 'dagen'} uit elkaar` }
  }
  if (dagen <= 45 && bijnaZelfdeBedrag(a.bedrag_excl, b.bedrag_excl) && gelijkenis(ta, tb) >= 0.8) {
    return { reden: 'tekst', uitleg: 'Zelfde klant, bijna dezelfde omschrijving en bedrag' }
  }
  return null
}

/** Per item de mogelijke dubbels (sterkste reden eerst). `genegeerd` = paren met "Geen dubbel". */
export function vindDubbels(items: DubbelKandidaat[], genegeerd: Iterable<string> = []): Map<string, DubbelMatch[]> {
  const weg = new Set(genegeerd)
  const uit = new Map<string, DubbelMatch[]>()
  const zet = (a: DubbelKandidaat, b: DubbelKandidaat, r: { reden: DubbelReden; uitleg: string }) => {
    const paar = paarVan(a, b)
    if (weg.has(paar)) return
    for (const [x, y] of [[a, b], [b, a]] as const) {
      const lijst = uit.get(x.id) ?? []
      if (!lijst.some((l) => l.met === y.id)) lijst.push({ id: x.id, met: y.id, reden: r.reden, uitleg: r.uitleg, paar })
      uit.set(x.id, lijst)
    }
  }
  const actief = items.filter((k) => !UIT.has(String(k.status ?? '')))
  // Zelfde nummer, ook bij een andere klant.
  const perNummer = new Map<string, DubbelKandidaat[]>()
  for (const k of actief) { const n = normNummer(k.extern_nr); if (n) perNummer.set(n, [...(perNummer.get(n) ?? []), k]) }
  const gezien = new Set<string>()
  for (const groep of perNummer.values()) {
    for (let i = 0; i < groep.length; i++) for (let j = i + 1; j < groep.length; j++) {
      const r = lijktDubbel(groep[i], groep[j])
      if (r) { zet(groep[i], groep[j], r); gezien.add(paarSleutel(groep[i].id, groep[j].id)) }
    }
  }
  // De rest enkel binnen dezelfde klant (snel, ook met duizenden items).
  const perKlant = new Map<string, DubbelKandidaat[]>()
  for (const k of actief) {
    const sleutel = k.client_id ? `id:${k.client_id}` : (normKlant(k.klant) ? `naam:${normKlant(k.klant)}` : null)
    if (sleutel) perKlant.set(sleutel, [...(perKlant.get(sleutel) ?? []), k])
  }
  for (const groep of perKlant.values()) {
    if (groep.length < 2) continue
    const g = [...groep].sort((x, y) => x.datum.localeCompare(y.datum))
    for (let i = 0; i < g.length; i++) {
      for (let j = i + 1; j < g.length; j++) {
        if (dagenTussen(g[i].datum, g[j].datum) > 62) break   // verder dan elke regel kijkt
        if (gezien.has(paarSleutel(g[i].id, g[j].id))) continue
        const r = lijktDubbel(g[i], g[j])
        if (r) zet(g[i], g[j], r)
      }
    }
  }
  for (const lijst of uit.values()) lijst.sort((a, b) => RANG[a.reden] - RANG[b.reden])
  return uit
}

/** Mogelijke dubbels van een nieuw (nog niet bewaard) item tegenover wat er al is. */
export function dubbelsVoorNieuw(nieuw: DubbelKandidaat, bestaande: DubbelKandidaat[], genegeerd: Iterable<string> = []): DubbelMatch[] {
  const weg = new Set(genegeerd)
  const uit: DubbelMatch[] = []
  for (const b of bestaande) {
    if (b.id === nieuw.id) continue
    const r = lijktDubbel(nieuw, b)
    if (!r) continue
    const paar = paarVan(nieuw, b)
    if (!weg.has(paar)) uit.push({ id: nieuw.id, met: b.id, reden: r.reden, uitleg: r.uitleg, paar })
  }
  return uit.sort((a, b) => RANG[a.reden] - RANG[b.reden])
}

/** Van een planner-moment naar een kandidaat (titel = project, anders het type). */
export function kandidaatVan(m: {
  id: string; client_id: string | null; klant: string; datum: string; bedrag_excl: number; project: string | null; omschrijving: string | null
  extern_nr?: string | null; recurring_id: string | null; invoice_id: string | null; status: string
}): DubbelKandidaat {
  return {
    id: m.id, client_id: m.client_id, klant: m.klant, datum: m.datum, bedrag_excl: m.bedrag_excl,
    titel: m.project, omschrijving: m.omschrijving, extern_nr: m.extern_nr ?? null, recurring_id: m.recurring_id, invoice_id: m.invoice_id, status: m.status,
  }
}
