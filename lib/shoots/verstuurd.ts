/**
 * Kreeg iedereen bij "Wie is erbij" het shootplan al? (8 dec 2026)
 *
 * Een geplande shoot die nog moet komen, met mensen met een e-mailadres, hoort
 * verstuurd te zijn. De app stuurt nooit zelf: ze zegt enkel wat nog openstaat
 * (banner in de editor, Op te volgen, het belletje, de planner en de agenda).
 * Pure regels, client-safe, getest in tests/shoot-verstuurd.test.ts.
 */
import { isEmail, statusVan } from './model'
import { plusDagen } from '@/lib/opvolging-label'

export type OpenPersoon = { naam: string; email: string }
export type VerstuurStand =
  | { soort: 'niet_nodig' }
  | { soort: 'iedereen' }
  | { soort: 'niemand' | 'deels'; open: OpenPersoon[] }

type ShootVelden = { status: unknown; datum: string | null | undefined; betrokkenen: { naam?: string | null; email?: string | null }[] | null | undefined }

/**
 * Niet nodig: geen geplande shoot (concept, afgerond, geannuleerd), voorbij of
 * zonder iemand met een e-mailadres. Anders wie het nog niet kreeg.
 */
export function verstuurStand(s: ShootVelden, verstuurdNaar: (string | null | undefined)[], vandaag: string): VerstuurStand {
  if (statusVan(s.status) !== 'gepland' || !s.datum || s.datum.slice(0, 10) < vandaag) return { soort: 'niet_nodig' }
  const mensen: OpenPersoon[] = []
  for (const b of s.betrokkenen ?? []) {
    const email = (b.email ?? '').trim()
    if (!isEmail(email) || mensen.some((m) => m.email.toLowerCase() === email.toLowerCase())) continue
    mensen.push({ naam: (b.naam ?? '').trim(), email })
  }
  if (!mensen.length) return { soort: 'niet_nodig' }
  const gehad = new Set(verstuurdNaar.filter((e): e is string => !!e).map((e) => e.trim().toLowerCase()))
  const open = mensen.filter((m) => !gehad.has(m.email.toLowerCase()))
  if (!open.length) return { soort: 'iedereen' }
  return { soort: mensen.some((m) => gehad.has(m.email.toLowerCase())) ? 'deels' : 'niemand', open }
}

export const moetVersturen = (s: VerstuurStand): s is Extract<VerstuurStand, { open: OpenPersoon[] }> => s.soort === 'niemand' || s.soort === 'deels'

/** "Jan", "Jan en Chiara", "Jan, Chiara en Bram", "Jan, Chiara en 3 anderen". */
export function namenLijst(open: OpenPersoon[]): string {
  const namen = open.map((p) => p.naam.split(/\s+/)[0] || p.email)
  if (namen.length <= 1) return namen[0] ?? ''
  if (namen.length <= 3) return `${namen.slice(0, -1).join(', ')} en ${namen[namen.length - 1]}`
  return `${namen.slice(0, 2).join(', ')} en ${namen.length - 2} anderen`
}

/** Eén zin over wat nog openstaat. */
export function verstuurZin(s: VerstuurStand): string | null {
  if (!moetVersturen(s)) return null
  return s.soort === 'niemand' ? 'Het shootplan is nog naar niemand verstuurd.' : `${namenLijst(s.open)} ${s.open.length === 1 ? 'kreeg' : 'kregen'} het shootplan nog niet.`
}

/**
 * Tegen wanneer: de dag na het aanmaken, en zeker 3 dagen voor de shoot.
 * Nooit vóór de dag van het aanmaken (een shoot binnen 3 dagen = vandaag).
 */
export function verstuurDeadline(aangemaakt: string, shootDag: string): string {
  const na = plusDagen(aangemaakt.slice(0, 10), 1)
  const voor = plusDagen(shootDag.slice(0, 10), -3)
  const vroegst = na < voor ? na : voor
  return vroegst < aangemaakt.slice(0, 10) ? aangemaakt.slice(0, 10) : vroegst
}

/** Dringend: de shoot is binnen 3 dagen. */
export function verstuurDringend(shootDag: string, vandaag: string): boolean {
  return shootDag.slice(0, 10) <= plusDagen(vandaag, 3)
}
