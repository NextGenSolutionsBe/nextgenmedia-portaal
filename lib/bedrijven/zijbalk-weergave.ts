import type { BedrijfFilter } from './model'

/**
 * Zijbalk per weergave. Agency = alles behalve de secties van NextGenMedia en
 * NextGenSolutions. Media of Solutions (2 dec 2026) = de secties zonder titel
 * (Command Center, Agenda, Meeting Inplanner), de sectie van dat bedrijf en de
 * items die ook per bedrijf werken (`ookPerBedrijf`: Klanten, Pipeline, Offertes,
 * Klantcontracten, Facturen; die openen gefilterd op dat bedrijf). Personeel,
 * vesting, aankopen en de rest van Agency staan er niet.
 * Wie aan één bedrijf vastzit, houdt alle secties (zonder die van het andere bedrijf).
 */
export type WeergaveItem = { alleenAgency?: boolean; nietIn?: string; ookPerBedrijf?: boolean }
type WeergaveSectie = { title?: string; bedrijf?: string; items?: WeergaveItem[] }

export function sectieInWeergave(s: WeergaveSectie, filter: BedrijfFilter, vast: boolean): boolean {
  if (s.bedrijf) return s.bedrijf === filter
  if (vast || filter === 'alles' || !s.title) return true
  return (s.items ?? []).some((it) => it.ookPerBedrijf)
}

/** Staat dit item in de zijbalk van deze weergave? */
export function itemInWeergave(s: WeergaveSectie, it: WeergaveItem, filter: BedrijfFilter, vast: boolean): boolean {
  if (vast || filter === 'alles') return true
  if (it.alleenAgency || it.nietIn === filter) return false
  if (s.bedrijf || !s.title) return true
  return !!it.ookPerBedrijf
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
