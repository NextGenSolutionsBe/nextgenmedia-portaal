import type { BedrijfFilter } from './model'

/**
 * Zijbalk per weergave (1 dec 2026). Agency = alles behalve de secties van
 * NextGenMedia en NextGenSolutions. Media of Solutions = de secties zonder titel
 * (Command Center, Agenda, Meeting Inplanner) en enkel de sectie van dat bedrijf;
 * Klanten & legal, Financieel, Team & partners en Overig horen bij Agency.
 * Wie aan één bedrijf vastzit, houdt alle secties (zonder die van het andere bedrijf).
 */
export function sectieInWeergave(s: { title?: string; bedrijf?: string }, filter: BedrijfFilter, vast: boolean): boolean {
  if (s.bedrijf) return s.bedrijf === filter
  return vast || filter === 'alles' || !s.title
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
