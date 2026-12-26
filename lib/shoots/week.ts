// Weekweergave van de Shoot planner (2 dec 2026): het uurrooster, een shoot
// plannen door te slepen (stappen van 15 minuten) en shoots die elkaar
// overlappen naast elkaar. Puur, getest in tests/shoots-agenda.test.ts.

import { isDatum, plusDagen, tijd } from './model'

export const ROOSTER = { vanUur: 7, totUur: 21, stap: 15 } as const
export type Rooster = { vanUur: number; totUur: number; stap: number }

const MAANDEN = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec']
const dagVan = (iso: string) => new Date(`${iso}T12:00:00Z`)

/** De maandag van de week waarin de dag valt. */
export function maandagVan(dag: string): string {
  if (!isDatum(dag)) return dag
  return plusDagen(dag, -((dagVan(dag).getUTCDay() + 6) % 7))
}

export const weekDagen = (maandag: string): string[] => Array.from({ length: 7 }, (_, i) => plusDagen(maandag, i))

/** "30 nov – 6 dec 2026", of "7 – 13 dec 2026" binnen één maand. */
export function weekLabel(maandag: string): string {
  const a = dagVan(maandag), z = dagVan(plusDagen(maandag, 6))
  const jaar = z.getUTCFullYear()
  if (a.getUTCMonth() === z.getUTCMonth()) return `${a.getUTCDate()} – ${z.getUTCDate()} ${MAANDEN[z.getUTCMonth()]} ${jaar}`
  const jaarA = a.getUTCFullYear() !== jaar ? ` ${a.getUTCFullYear()}` : ''
  return `${a.getUTCDate()} ${MAANDEN[a.getUTCMonth()]}${jaarA} – ${z.getUTCDate()} ${MAANDEN[z.getUTCMonth()]} ${jaar}`
}

/** "HH:MM" (ook zoals mensen het typen) naar minuten sinds middernacht; onleesbaar = null. */
export function minVan(t: string | null | undefined): number | null {
  const u = tijd(t)
  return u ? Number(u.slice(0, 2)) * 60 + Number(u.slice(3, 5)) : null
}

export const uurVan = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`

/** Afronden op de stap (15 minuten), binnen het rooster. */
export function snap(min: number, r: Rooster = ROOSTER): number {
  const s = Math.round(min / r.stap) * r.stap
  return Math.min(r.totUur * 60, Math.max(r.vanUur * 60, s))
}

/** De minuut op een hoogte in het rooster (px vanaf de bovenkant, px per uur). */
export const minOpHoogte = (y: number, pxPerUur: number, r: Rooster = ROOSTER) => r.vanUur * 60 + (y / pxPerUur) * 60

/**
 * Van waar je drukte tot waar je losliet: een tijdsvak in stappen van 15
 * minuten, ook als je naar boven sleepte. Niet gesleept (zelfde plek) = een uur.
 * Altijd minstens één stap en binnen het rooster.
 */
export function selectie(a: number, b: number, r: Rooster = ROOSTER): { van: string; tot: string; vanMin: number; totMin: number } {
  const klik = Math.abs(a - b) < r.stap / 2
  const begin = Math.floor(Math.min(a, b) / r.stap) * r.stap
  let eind = klik ? begin + 60 : Math.ceil(Math.max(a, b) / r.stap) * r.stap
  if (eind - begin < r.stap) eind = begin + r.stap
  const min = r.vanUur * 60, max = r.totUur * 60
  let vanMin = Math.max(min, Math.min(begin, max - r.stap))
  let totMin = Math.min(max, Math.max(eind, vanMin + r.stap))
  if (totMin <= vanMin) { vanMin = max - r.stap; totMin = max }
  return { van: uurVan(vanMin), tot: uurVan(totMin), vanMin, totMin }
}

/** Waar een shoot in het rooster staat (minuten vanaf de bovenkant en de duur); zonder uur = null (bovenaan bij "hele dag"). */
export function blokVan(s: { start: string | null; einde: string | null }, r: Rooster = ROOSTER): { top: number; duur: number } | null {
  const van = minVan(s.start)
  if (van === null) return null
  const eindRuw = minVan(s.einde)
  const eind = eindRuw !== null && eindRuw > van ? eindRuw : van + 60
  const min = r.vanUur * 60, max = r.totUur * 60
  const a = Math.max(min, Math.min(van, max - r.stap))
  const z = Math.max(a + r.stap, Math.min(eind, max))
  return { top: a - min, duur: z - a }
}

/**
 * Shoots die elkaar overlappen naast elkaar: per shoot de baan en het aantal
 * banen in zijn groep (een groep = alles wat aan elkaar raakt).
 */
export function banen<T extends { id: string; top: number; duur: number }>(items: T[]): Map<string, { baan: number; banen: number }> {
  const uit = new Map<string, { baan: number; banen: number }>()
  const lijst = [...items].sort((a, b) => a.top - b.top || b.duur - a.duur)
  let groep: { id: string; baan: number; eind: number }[] = []
  let groepEind = -1
  const sluit = () => { const n = Math.max(1, ...groep.map((g) => g.baan + 1)); for (const g of groep) uit.set(g.id, { baan: g.baan, banen: n }); groep = [] }
  for (const it of lijst) {
    if (groep.length && it.top >= groepEind) sluit()
    const bezet = new Set(groep.filter((g) => g.eind > it.top).map((g) => g.baan))
    let baan = 0
    while (bezet.has(baan)) baan++
    groep.push({ id: it.id, baan, eind: it.top + it.duur })
    groepEind = Math.max(groep.length === 1 ? 0 : groepEind, it.top + it.duur)
  }
  if (groep.length) sluit()
  return uit
}
