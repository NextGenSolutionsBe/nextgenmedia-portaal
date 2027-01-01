// De opbouw achter de cijfers van de financiële planning (24 dec 2026): welke
// kosten in welke maand vallen, met dezelfde regels als Financiën
// (costActive/toMonthly en de maand van een eenmalige kost), zodat de lijst
// altijd optelt tot het bedrag op het blokje. Puur: scherm en server gebruiken
// dezelfde functies.

import { costActive, toMonthly, type CostEntry } from '@/lib/finance'

export type KostPost = {
  id: string
  naam: string
  categorie: string
  soort: 'vast' | 'eenmalig'
  /** monthly | quarterly | semi-annual | annual (enkel vast). */
  frequentie: string | null
  /** Het bedrag zoals ingevuld (per maand, kwartaal, jaar of eenmalig), excl. btw. */
  bedrag: number
  /** Wat het per maand kost (vast) of het bedrag (eenmalig). */
  perMaand: number
  /** De maanden (JJJJ-MM) waarin deze post meetelt. */
  maanden: string[]
  totaal: number
  btwPct: number
  /** Btw die we terugkrijgen (raming uit het btw-%). */
  btw: number
  datum: string | null
}

export const FREQUENTIE_LABEL: Record<string, string> = { monthly: 'per maand', quarterly: 'per kwartaal', 'semi-annual': 'per half jaar', annual: 'per jaar' }

const deel = (maand: string) => ({ jaar: Number(maand.slice(0, 4)), mi: Number(maand.slice(5, 7)) - 1 })

/** Wat één kost uit Kosten in één maand (JJJJ-MM) kost, excl. btw. */
export function kostInMaand(c: CostEntry, maand: string): number {
  const { jaar, mi } = deel(maand)
  if (c.type === 'recurring') return costActive(c, jaar, mi) ? toMonthly(Number(c.amount_excl) || 0, c.billing_frequency) : 0
  if (c.type === 'one_time' && c.cost_date) {
    const d = new Date(c.cost_date)
    return d.getFullYear() === jaar && d.getMonth() === mi ? Number(c.amount_excl) || 0 : 0
  }
  return 0
}

/** Alle posten uit Kosten die in de gekozen maanden meetellen, met hun totaal over die maanden. */
export function kostenPosten(costs: CostEntry[], maanden: string[]): KostPost[] {
  const uit: KostPost[] = []
  for (const c of costs) {
    const telt = maanden.filter((m) => kostInMaand(c, m) > 0)
    if (!telt.length) continue
    const totaal = telt.reduce((t, m) => t + kostInMaand(c, m), 0)
    const btwPct = Number(c.vat_pct) || 0
    uit.push({
      id: c.id, naam: c.name || 'Zonder naam', categorie: c.category || 'Overig',
      soort: c.type === 'recurring' ? 'vast' : 'eenmalig', frequentie: c.type === 'recurring' ? (c.billing_frequency ?? 'monthly') : null,
      bedrag: Number(c.amount_excl) || 0, perMaand: c.type === 'recurring' ? toMonthly(Number(c.amount_excl) || 0, c.billing_frequency) : Number(c.amount_excl) || 0,
      maanden: telt, totaal, btwPct, btw: (totaal * btwPct) / 100, datum: c.type === 'one_time' ? c.cost_date : null,
    })
  }
  return uit.sort((a, b) => b.totaal - a.totaal)
}

/** Kosten van een maand uit Kosten: vast, eenmalig en de btw die we terugkrijgen. */
export function kostenVanMaand(costs: CostEntry[], maand: string): { vast: number; eenmalig: number; btw: number } {
  let vast = 0, eenmalig = 0, btw = 0
  for (const c of costs) {
    const v = kostInMaand(c, maand)
    if (!v) continue
    if (c.type === 'recurring') vast += v; else eenmalig += v
    btw += (v * (Number(c.vat_pct) || 0)) / 100
  }
  return { vast, eenmalig, btw }
}

/** Kosten per soort (categorie) over de gekozen maanden. */
export function perCategorie(posten: KostPost[]): { categorie: string; terugkerend: number; eenmalig: number }[] {
  const m = new Map<string, { categorie: string; terugkerend: number; eenmalig: number }>()
  for (const p of posten) {
    const k = m.get(p.categorie) ?? { categorie: p.categorie, terugkerend: 0, eenmalig: 0 }
    if (p.soort === 'vast') k.terugkerend += p.totaal; else k.eenmalig += p.totaal
    m.set(p.categorie, k)
  }
  return Array.from(m.values()).sort((a, b) => (b.terugkerend + b.eenmalig) - (a.terugkerend + a.eenmalig))
}

/**
 * Lijkt een kost uit Kosten het loon van de vennoten? Dat loon rekent de
 * planning al via het tabblad Lonen, dus dan telt het twee keer. Enkel een
 * waarschuwing: de app haalt nooit zelf een kost weg.
 */
export function lijktVennootLoon(c: Pick<CostEntry, 'name' | 'category'> & { notes?: string | null }, namen: string[] = []): boolean {
  const cat = (c.category ?? '').toLowerCase()
  if (!/loon|lonen|bezoldig|personeel/.test(cat)) return false
  const tekst = `${c.name ?? ''} ${c.notes ?? ''}`.toLowerCase()
  if (/student|werknemer|bediende|arbeider|freelanc|interim|stagiair/.test(tekst)) return false
  if (/bezoldig|zaakvoerder|bedrijfsleider|vennoot|vennoten|bestuurder/.test(tekst)) return true
  const woorden = tekst.split(/[^a-zà-ÿ]+/)
  return namen.some((n) => !!n && woorden.includes(n.toLowerCase()))
}

// ── Omzet van de BV, factuur per factuur (24 dec 2026) ───────────────────────
// Vóór de eerste factuur via Peppol (21 dec 2026) vertrok alles uit de oude
// boekhouding: die facturen tellen niet vanzelf, de zaakvoerders voeren ze zelf
// in (financiele_planning_facturen). Vanaf die eerste Peppol-factuur telt wat
// uit de app vertrok, en altijd wat nog te factureren is.

export type PlanFactuurVia = 'peppol' | 'app' | 'open' | 'hand'

export type PlanFactuur = {
  bron: 'invoice' | 'recurring' | 'hand'
  /** peppol = via Peppol uit de app, app = uit de app (bv. per mail), open = nog te factureren, hand = zelf ingevoerd. */
  via: PlanFactuurVia
  id: string
  /** JJJJ-MM waarin het meetelt. */
  maand: string
  /** Factuurdatum (JJJJ-MM-DD), als die gekend is. */
  datum: string | null
  /** Maand van een reeks (JJJJ-MM). Twee maanden van één reeks kunnen in dezelfde kalendermaand vallen. */
  reeksMaand?: string
  /** JJJJ-MM waarin de btw hoort: de maand van de datum op de factuur zelf. Leeg = `maand`. */
  btwMaand?: string
  client_id: string | null
  /** Klantnaam zoals ingevuld (zelf ingevoerd); anders via client_id. */
  klant: string | null
  /** Het contract waar de factuur bij hoort (titel), als dat gekend is. */
  contract?: string | null
  omschrijving: string
  nummer: string | null
  bedrag: number
  btw: number
  /** Enkel bij zelf ingevoerd: het gekozen btw-tarief. */
  btwPct?: number
  gefactureerd: boolean
  /** Wacht op een goedkeuring in Opleveringen (branding). */
  wacht?: boolean
}

/** Unieke sleutel voor een lijst. */
export const factuurSleutel = (f: PlanFactuur) => `${f.bron}-${f.id}-${f.reeksMaand ?? f.maand}`

export const VIA_LABEL: Record<PlanFactuurVia, string> = { peppol: 'Via Peppol', app: 'Uit de app', open: 'Te factureren', hand: 'Zelf ingevoerd' }

/**
 * Telt een regel uit Facturen mee in de omzet van de BV? Nog te factureren:
 * altijd. Gefactureerd: als het via Peppol vertrok, of vanaf de eerste factuur
 * via Peppol uit de app vertrok. Nog geen enkele Peppol-factuur = alles telt
 * zoals in Financiën.
 */
export function teltVoorBv(r: { gefactureerd: boolean; peppol: boolean; verstuurd_op: string | null }, start: string | null): boolean {
  if (!r.gefactureerd || r.peppol || !start) return true
  const t = r.verstuurd_op ? Date.parse(r.verstuurd_op) : NaN
  return Number.isFinite(t) && t >= Date.parse(start)
}

export const BTW_KEUZES = [21, 12, 6, 0] as const

export type HandFactuurInvoer = {
  factuurnummer: string
  factuurdatum: string
  klant: string | null
  omschrijving: string | null
  bedrag_excl: number
  btw_pct: number
}

const rond2 = (x: number) => Math.round(x * 100) / 100
const tekst = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '')
const isDatum = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`)) && new Date(`${v}T12:00:00Z`).toISOString().slice(0, 10) === v

/** Een zelf ingevoerde factuur nakijken. Een creditnota mag (negatief bedrag). */
export function leesHandFactuur(ruw: unknown): { ok: true; waarde: HandFactuurInvoer } | { ok: false; fout: string } {
  const r = (ruw && typeof ruw === 'object' ? ruw : {}) as Record<string, unknown>
  const factuurnummer = tekst(r.factuurnummer, 40)
  if (!factuurnummer) return { ok: false, fout: 'Vul het factuurnummer in.' }
  const factuurdatum = tekst(r.factuurdatum, 10)
  if (!isDatum(factuurdatum)) return { ok: false, fout: 'Kies de factuurdatum.' }
  const bedrag = typeof r.bedrag_excl === 'number' ? r.bedrag_excl : Number(String(r.bedrag_excl ?? '').replace(/\s/g, '').replace(/\./g, '').replace(',', '.'))
  if (!Number.isFinite(bedrag) || bedrag === 0) return { ok: false, fout: 'Vul het bedrag excl. btw in.' }
  if (Math.abs(bedrag) > 10_000_000) return { ok: false, fout: 'Dat bedrag lijkt niet te kloppen.' }
  const pct = Number(r.btw_pct ?? 21)
  if (!(BTW_KEUZES as readonly number[]).includes(pct)) return { ok: false, fout: 'Kies het btw-tarief: 21, 12, 6 of 0%.' }
  return {
    ok: true,
    waarde: { factuurnummer, factuurdatum, klant: tekst(r.klant, 200) || null, omschrijving: tekst(r.omschrijving, 500) || null, bedrag_excl: rond2(bedrag), btw_pct: pct },
  }
}

export type HandFactuurRij = HandFactuurInvoer & { id: string }

export function handNaarFactuur(h: HandFactuurRij): PlanFactuur {
  const bedrag = Number(h.bedrag_excl)
  return {
    bron: 'hand', via: 'hand', id: h.id, maand: h.factuurdatum.slice(0, 7), datum: h.factuurdatum,
    client_id: null, klant: h.klant, omschrijving: h.omschrijving ?? '', nummer: h.factuurnummer,
    bedrag, btw: rond2(bedrag * Number(h.btw_pct) / 100), btwPct: Number(h.btw_pct), gefactureerd: true,
  }
}

/** Volgorde van de lijst: op datum (zonder datum: de maand), dan op nummer. */
export function sorteerFacturen(xs: PlanFactuur[]): PlanFactuur[] {
  const dag = (f: PlanFactuur) => f.datum ?? `${f.maand}-99`
  return [...xs].sort((a, b) => dag(a).localeCompare(dag(b)) || (a.nummer ?? '~').localeCompare(b.nummer ?? '~', 'nl', { numeric: true }) || b.bedrag - a.bedrag)
}

// ── Potentiële opdrachten: verstuurde contracten die nog niet getekend zijn ──

export type PotentieelFactuur = { datum: string; titel: string; bedrag: number }
export type PotentieelContract = {
  id: string
  titel: string
  client_id: string | null
  klant: string
  /** Verstuurd op (JJJJ-MM-DD). */
  verstuurd: string | null
  /** Door de klant geopend op (JJJJ-MM-DD). */
  geopend: string | null
  /** Contractwaarde excl. btw (of het voorstel uit het contract). */
  waarde: number | null
  waardeIsVoorstel: boolean
  /** De facturen als het vandaag getekend wordt (uit de contractgegevens); leeg = nog niet te verdelen. */
  facturen: PotentieelFactuur[]
  /** Er vertrok al een factuur van dit contract: na het tekenen plant de app dan niets meer bij. */
  deelGefactureerd: boolean
  /** Nog niet verstuurd om te tekenen (klaar voor verzenden). */
  nietVerstuurd?: boolean
}

/**
 * Een contract dat nog niet verstuurd is, hoort er enkel bij als er al facturen klaarstaan: die tellen nog niet bij Nog te
 * factureren, en zonder dit stonden ze nergens.
 */
export function nogTeVersturen(c: { status: string | null; enkel_ons?: boolean | null }): boolean {
  return !c.enkel_ons && ['draft', 'klaar_voor_verzenden'].includes(String(c.status ?? '').toLowerCase())
}

/** Een verstuurd contract telt als potentieel zolang het niet getekend, geannuleerd of verlopen is. */
export function isPotentieel(c: { status: string | null; expires_at?: string | null; enkel_ons?: boolean | null }, vandaag: string): boolean {
  const s = String(c.status ?? '').toLowerCase()
  if (!['sent', 'viewed', 'verstuurd', 'bekeken'].includes(s)) return false
  if (c.enkel_ons) return false
  if (c.expires_at && String(c.expires_at).slice(0, 10) < vandaag) return false
  return true
}
