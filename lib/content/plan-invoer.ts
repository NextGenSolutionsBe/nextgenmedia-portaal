import type { MonthInput } from '@/lib/content-planner'

export type PlanInvoer = { months: MonthInput[]; postsPerMonth: number; reelsPerMonth: number; storiesPerMonth: number }

/** "Genereer planning": aantallen en maanden nakijken, want een tikfout (1200 in plaats van 12) maakt anders duizenden concepten. */
export function leesPlanInvoer(b: { months: unknown[]; postsPerMonth?: unknown; reelsPerMonth?: unknown; storiesPerMonth?: unknown }): PlanInvoer | null {
  const aantal = (v: unknown) => { const n = Number(v ?? 0); return Number.isInteger(n) && n >= 0 && n <= 100 ? n : null }
  const postsPerMonth = aantal(b.postsPerMonth), reelsPerMonth = aantal(b.reelsPerMonth), storiesPerMonth = aantal(b.storiesPerMonth)
  const maandOk = (m: unknown): m is MonthInput => {
    const { year, month } = (m ?? {}) as { year?: unknown; month?: unknown }
    return Number.isInteger(year) && Number(year) >= 2020 && Number(year) <= 2100 && Number.isInteger(month) && Number(month) >= 0 && Number(month) <= 11
  }
  if (postsPerMonth === null || reelsPerMonth === null || storiesPerMonth === null || b.months.length > 24 || !b.months.every(maandOk)) return null
  return { months: b.months as MonthInput[], postsPerMonth, reelsPerMonth, storiesPerMonth }
}
