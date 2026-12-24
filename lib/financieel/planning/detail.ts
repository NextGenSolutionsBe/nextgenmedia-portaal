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
