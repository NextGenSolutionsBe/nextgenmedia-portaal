/**
 * Een adres als link naar een kaart (2 dec 2026). Op een iPhone opent Apple
 * Kaarten (die vraagt zelf of je Google Maps of Waze wil), elders Google Maps.
 * Enkel het adres zit in de link, geen sleutel of code.
 */
export function kaartLink(adres: string | null | undefined): string | null {
  const a = (adres ?? '').trim()
  if (!a) return null
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(a)}`
}

export function wazeLink(adres: string | null | undefined): string | null {
  const a = (adres ?? '').trim()
  if (!a) return null
  return `https://waze.com/ul?q=${encodeURIComponent(a)}&navigate=yes`
}
