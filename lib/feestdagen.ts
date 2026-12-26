// De wettelijke feestdagen in België. Pure regels, client-safe, getest in tests/fiscaal.test.ts en tests/feestdagen.test.ts.
// Gebruikt door Boekhouding & Fiscaal (deadlines) en door wat klanten en prospecten zelf kunnen boeken.

const dagVan = (j: number, m: number, d: number) => `${j}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

/** Paaszondag (Gregoriaanse kalender). */
export function pasen(j: number): string {
  const a = j % 19, b = Math.floor(j / 100), c = j % 100, d = Math.floor(b / 4), e = b % 4
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451)
  const maand = Math.floor((h + l - 7 * m + 114) / 31), dag = ((h + l - 7 * m + 114) % 31) + 1
  return dagVan(j, maand, dag)
}

export function feestdagen(j: number): Set<string> {
  const p = pasen(j)
  return new Set([
    dagVan(j, 1, 1), plus(p, 1), dagVan(j, 5, 1), plus(p, 39), plus(p, 50),
    dagVan(j, 7, 21), dagVan(j, 8, 15), dagVan(j, 11, 1), dagVan(j, 11, 11), dagVan(j, 12, 25),
  ])
}

export const isFeestdag = (d: string) => feestdagen(Number(d.slice(0, 4))).has(d)
