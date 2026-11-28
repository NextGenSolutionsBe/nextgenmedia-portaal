/**
 * Capaciteit en aanwerven (werking versie 3, fase 9). Pure regels, getest in
 * tests/werking-v3-fase9.test.ts. De server staat in `capaciteit-v3-server.ts`.
 *
 * - Solutions: per bouwer hoeveel workflows tegelijk in bouw kunnen (instelling).
 *   Nazorg telt niet: een volgende bouw mag starten terwijl de vorige in nazorg zit.
 *   Rood = meer in bouw dan hij tegelijk aankan, of meer dan één volle ronde die wacht.
 * - Media: de teamagenda, gepland tegenover beschikbaar van wie Media doet, per week.
 * - Aanwerven: zoveel weken op rij rood (instelling) = "Tijd om aan te werven".
 */
import type { Bouwer } from '@/lib/werking/instellingen'

export type BouwRij = { naam: string; inBouw: number; wachtrij: number; tegelijk: number | null; dagen: number | null; weekdagen: number[]; rood: boolean; workflows: string[] }

export function bouwStand(bouwers: Bouwer[], workflows: { naam: string; verantwoordelijke: string | null; fase: string | null }[], standaard: string): BouwRij[] {
  const sleutel = (n: string) => n.trim().toLowerCase()
  const rijen = new Map<string, BouwRij>()
  for (const b of bouwers) rijen.set(sleutel(b.naam), { naam: b.naam, inBouw: 0, wachtrij: 0, tegelijk: b.tegelijk, dagen: b.dagen, weekdagen: b.weekdagen ?? [], rood: false, workflows: [] })
  for (const w of workflows) {
    if (w.fase !== 'bouw' && w.fase !== 'gepland') continue
    const wie = (w.verantwoordelijke ?? '').trim() || standaard
    const k = sleutel(wie)
    const r = rijen.get(k) ?? { naam: wie, inBouw: 0, wachtrij: 0, tegelijk: null, dagen: null, weekdagen: [], rood: false, workflows: [] }
    if (w.fase === 'bouw') r.inBouw++; else r.wachtrij++
    r.workflows.push(w.naam)
    rijen.set(k, r)
  }
  return [...rijen.values()].map((r) => ({ ...r, rood: r.tegelijk !== null && (r.inBouw > r.tegelijk || r.wachtrij > r.tegelijk) }))
}

/** Hoeveel weken op rij (vanaf de laatste) rood stonden. */
export function wekenOpRijRood(weken: { week: string; rood: boolean }[]): number {
  const lijst = [...weken].sort((a, b) => b.week.localeCompare(a.week))
  let n = 0
  for (const w of lijst) { if (!w.rood) break; n++ }
  return n
}

/** Maandag van de week van een dag (YYYY-MM-DD). */
export function maandag(dag: string): string {
  const d = new Date(`${dag}T12:00:00Z`)
  const wd = (d.getUTCDay() + 6) % 7
  return new Date(d.getTime() - wd * 86_400_000).toISOString().slice(0, 10)
}
export const dagenVanWeek = (ma: string) => Array.from({ length: 7 }, (_, i) => new Date(Date.parse(`${ma}T12:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10))
export const vorigeWeken = (dag: string, n: number) => Array.from({ length: n }, (_, i) => new Date(Date.parse(`${maandag(dag)}T12:00:00Z`) - i * 7 * 86_400_000).toISOString().slice(0, 10))

/** Weekdagen als tekst: [4, 5] → "do en vr". */
export function weekdagenTekst(dagen: number[]): string {
  const k = ['', 'ma', 'di', 'wo', 'do', 'vr', 'za', 'zo']
  const d = [...new Set(dagen)].filter((x) => x >= 1 && x <= 7).sort().map((x) => k[x])
  return d.length <= 1 ? d.join('') : `${d.slice(0, -1).join(', ')} en ${d[d.length - 1]}`
}
