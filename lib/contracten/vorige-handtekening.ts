/**
 * Je handtekening van het vorige contract staat klaar bij het volgende: enkel in dit tabblad en enkel voor je eigen
 * account. Logt een collega op dezelfde computer in, dan krijgt die nooit jouw handtekening te zien.
 */
const sleutel = (wie: string) => `ngm.tegenteken.handtekening:${wie.toLowerCase()}`

export function leesVorigeHandtekening(wie: string | null | undefined): string | null {
  try { return wie ? sessionStorage.getItem(sleutel(wie)) : null } catch { return null }
}

export function bewaarVorigeHandtekening(wie: string | null | undefined, png: string | null): void {
  if (!wie) return
  try { if (png) sessionStorage.setItem(sleutel(wie), png); else sessionStorage.removeItem(sleutel(wie)) } catch { /* geen opslag */ }
}
