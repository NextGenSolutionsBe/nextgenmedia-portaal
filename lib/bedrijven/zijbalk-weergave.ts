import type { BedrijfFilter } from './model'

/**
 * Zijbalk per weergave. Agency = alles behalve de secties van NextGenMedia en
 * NextGenSolutions. Media of Solutions (2 dec 2026, tweede versie op vraag van
 * Bram) = enkel de bovenste items (Command Center, Agenda, Meeting Inplanner) en
 * de sectie van dat bedrijf. Klanten, Pipeline, Offertes, Klantcontracten,
 * Facturen en de rest van Agency staan er niet (`ookPerBedrijf` blijft bestaan
 * voor het standaardfilter op die pagina's, maar zet ze niet meer in de zijbalk).
 * Wie aan één bedrijf vastzit, houdt alle secties (zonder die van het andere bedrijf).
 * Sinds 3 dec 2026 staat Pipeline (gefilterd op dat bedrijf) bovenaan de sectie van
 * Media en Solutions, naast Projecten. Facturen blijft bij Agency.
 */
export type WeergaveItem = { alleenAgency?: boolean; nietIn?: string; ookPerBedrijf?: boolean }
type WeergaveSectie = { title?: string; bedrijf?: string; items?: WeergaveItem[] }

export function sectieInWeergave(s: WeergaveSectie, filter: BedrijfFilter, vast: boolean): boolean {
  if (s.bedrijf) return s.bedrijf === filter
  return vast || filter === 'alles' || !s.title
}

/** Staat dit item in de zijbalk van deze weergave? */
export function itemInWeergave(s: WeergaveSectie, it: WeergaveItem, filter: BedrijfFilter, vast: boolean): boolean {
  if (vast || filter === 'alles') return true
  if (it.alleenAgency || it.nietIn === filter) return false
  return !!s.bedrijf || !s.title
}

/**
 * Een link die in de sectie van een bedrijf staat, staat niet nog eens in een
 * algemene sectie (3 dec 2026). Pipeline staat bij Media en Solutions naast
 * Projecten; wie aan één bedrijf vastzit ziet ook Klanten & legal en zou ze
 * anders twee keer zien. De sectie van het bedrijf gaat voor.
 */
export function zonderDubbeleLinks<S extends { bedrijf?: string; items: { href: string }[] }>(secties: S[]): S[] {
  const inBedrijf = new Set(secties.filter((s) => s.bedrijf).flatMap((s) => s.items.map((i) => i.href)))
  return secties.map((s) => (s.bedrijf ? s : { ...s, items: s.items.filter((i) => !inBedrijf.has(i.href)) }))
}

/** De link in de zijbalk waar dit pad onder valt (de langste), of null als de pagina niet in de zijbalk staat. */
function linkVan(pad: string, alle: string[]): string | null {
  let beste: string | null = null
  for (const h of alle) {
    if (h === '/admin') continue
    if ((pad === h || pad.startsWith(h + '/')) && (!beste || h.length > beste.length)) beste = h
  }
  return beste
}

/**
 * Blijft de pagina waar je bent in de zijbalk van de nieuwe weergave? Een pagina
 * die nergens in de zijbalk staat (Mijn account, Care en rapporten …) blijft altijd.
 */
export function blijftZichtbaar(pad: string, links: Record<BedrijfFilter, string[]>, naar: BedrijfFilter): boolean {
  if (pad === '/admin') return true
  const link = linkVan(pad, Object.values(links).flat())
  return !link || links[naar].includes(link)
}
