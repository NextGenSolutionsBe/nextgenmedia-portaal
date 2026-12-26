// Budget van de vennoten als kost in de financiële planning (24 dec 2026, op vraag).
// Puur: dezelfde gegevens als Uitgaven vennoten (maandbudget uit de regels,
// extra budget met het akkoord van alle drie, uitgaven en betalingen van
// terugkerende uitgaven, een verdeeld bonnetje per vennoot voor zijn deel).
//
// Per vennoot en per maand:
// - een maand die voorbij is: de kost is wat effectief uitgegeven werd; wat
//   overblijft schuift door naar de volgende maand (te veel uitgegeven = minder);
// - de lopende maand en later: de kost is het hele budget dat er die maand is
//   (wat doorschoof + het maandbudget + extra budget), want dat mag nog
//   uitgegeven worden; is er al meer uitgegeven, dan dat.
// Een uitgave die ook in de kosten staat (zelfde bedrag, binnen 2 dagen) telt
// één keer: haar deel gaat van de budgetkost af.

import {
  VENNOTEN, delenVan, extraTelt, terugkerendeUitgaven, eindeVanMaand, isVanaf, vanafStappen, budgetVoor,
  type Vennoot, type Uitgave, type BudgetExtra, type ExtraAkkoord, type Terugkerend, type Budget,
} from '@/lib/vennoot-uitgaven'

export type VennootBudgetMaand = {
  maand: string
  vennoot: Vennoot
  /** Wat van vorige maanden overbleef (negatief = te veel uitgegeven). */
  over: number
  /** Maandbudget van deze maand (0 vóór de start). */
  budget: number
  /** Goedgekeurd extra budget van deze maand. */
  extra: number
  /** Wat er deze maand al uitgegeven werd (zijn deel). */
  besteed: number
  /** Daarvan ook in de kosten (telt daar al). */
  inKosten: number
  /** besteed = wat uitgegeven werd (maand voorbij), budget = het hele budget (lopend of later). */
  soort: 'besteed' | 'budget'
  /** De kost in de planning (zonder wat al in de kosten staat). */
  kost: number
}

export type KostRegel = { datum: string | null; bedrag: number }

const rond = (x: number) => Math.round(x * 100) / 100
const dagVerschil = (a: string, b: string) => Math.abs(Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86_400_000

/**
 * De uitgaven die ook als kost geboekt staan: zelfde bedrag (op een cent) en
 * hoogstens 2 dagen ertussen. Elke kost hoort bij hoogstens één uitgave.
 */
export function uitgavenInKosten(uitgaven: Pick<Uitgave, 'id' | 'datum' | 'bedrag'>[], kosten: KostRegel[]): Set<string> {
  const vrij = kosten.filter((k) => k.datum).map((k) => ({ ...k, gebruikt: false }))
  const uit = new Set<string>()
  for (const u of [...uitgaven].sort((a, b) => a.datum.localeCompare(b.datum))) {
    const k = vrij.find((x) => !x.gebruikt && Math.abs(x.bedrag - u.bedrag) <= 0.01 && dagVerschil(x.datum!, u.datum) <= 2)
    if (k) { k.gebruikt = true; uit.add(u.id) }
  }
  return uit
}

export function vennootBudgetKosten(d: {
  maanden: string[]
  /** Lopende maand (JJJJ-MM): die en later rekenen met het hele budget. */
  lopend: string
  budget: Budget | null
  uitgaven: Uitgave[]
  terugkerend: Terugkerend[]
  extras: BudgetExtra[]
  extraAkkoorden: ExtraAkkoord[]
  /** Ids van uitgaven die ook in de kosten staan. */
  inKosten?: Set<string>
}): VennootBudgetMaand[] {
  if (!d.budget || !d.maanden.length) return []
  const budget = d.budget
  const laatste = d.maanden[d.maanden.length - 1]
  const alle = [...d.uitgaven.filter((u) => !u.gearchiveerd_op), ...terugkerendeUitgaven(d.terugkerend, eindeVanMaand(laatste))]
  const extras = d.extras.filter((e) => !isVanaf(e) && extraTelt(e, d.extraAkkoorden))
  // Een vast budget vanaf een maand vervangt het maandbudget uit de regels.
  const stappen = vanafStappen(d.extras, d.extraAkkoorden)
  const uit: VennootBudgetMaand[] = []
  const eerste = d.maanden[0]
  const ervoor: string[] = []
  // Wat vóór de start van het budget uitgegeven of toegekend werd, telt mee in het tegoed: dus ook in wat er doorschuift.
  const vroegst = [budget.start_maand, ...alle.map((u) => u.datum.slice(0, 7)), ...extras.map((e) => e.maand)].sort()[0]
  for (let m = vroegst; m < eerste; m = volgende(m)) ervoor.push(m)
  for (const v of VENNOTEN) {
    const besteedIn = (m: string) => rond(alle.filter((u) => u.datum.slice(0, 7) === m).reduce((t, u) => t + (delenVan(u).find((x) => x.vennoot === v)?.bedrag ?? 0), 0))
    const inKostenIn = (m: string) => rond(alle.filter((u) => u.datum.slice(0, 7) === m && d.inKosten?.has(u.id)).reduce((t, u) => t + (delenVan(u).find((x) => x.vennoot === v)?.bedrag ?? 0), 0))
    const extraIn = (m: string) => rond(extras.filter((e) => e.maand === m && e.vennoten.includes(v)).reduce((t, e) => t + e.bedrag, 0))
    let over = 0
    // Ook de maanden vóór het boekjaar, met dezelfde regels: het budget van een maand die nog moet komen, telt dan al
    // als kost in het jaar ervoor en schuift niet nog eens door.
    for (const m of [...ervoor, ...d.maanden]) {
      const b = budgetVoor(budget, stappen, v, m)
      const extra = extraIn(m)
      const besteed = besteedIn(m)
      const dubbel = inKostenIn(m)
      const beschikbaar = rond(over + b + extra)
      const voorbij = m < d.lopend
      const bruto = voorbij ? besteed : Math.max(besteed, beschikbaar, 0)
      if (m >= eerste) uit.push({ maand: m, vennoot: v, over, budget: b, extra, besteed, inKosten: dubbel, soort: voorbij ? 'besteed' : 'budget', kost: rond(Math.max(0, bruto - dubbel)) })
      over = rond(beschikbaar - bruto)
    }
  }
  return uit
}

function volgende(ym: string): string {
  const [j, m] = ym.split('-').map(Number)
  return m === 12 ? `${j + 1}-01` : `${j}-${String(m + 1).padStart(2, '0')}`
}
