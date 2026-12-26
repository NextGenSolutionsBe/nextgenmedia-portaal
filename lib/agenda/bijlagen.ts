/**
 * Bijlagen bij een taak in de agenda (1 dec 2026): bestanden (pdf, foto's,
 * Word, Excel …) en links naar websites. Enkel regels, geen netwerk: gedeeld
 * door het scherm en de server.
 */

export const MAX_BIJLAGE_MB = 50

/** Een link nakijken: enkel http(s), "www.voorbeeld.be" mag (wordt https). null = geen geldige link. */
export function leesLink(v: unknown): string | null {
  let s = typeof v === 'string' ? v.trim() : ''
  if (!s || s.length > 2000 || /\s/.test(s)) return null
  if (/^www\./i.test(s)) s = `https://${s}`
  else if (!/^https?:\/\//i.test(s) && /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(s)) s = `https://${s}`
  try {
    const u = new URL(s)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
    if (!u.hostname.includes('.') || u.username || u.password) return null
    return u.toString()
  } catch { return null }
}

/** Naam van een link zonder eigen titel: het domein, zonder www. */
export function linkNaam(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return url.slice(0, 80) }
}

/** Een titel voor een link: wat je zelf typte, anders het domein. */
export function linkTitel(url: string, titel?: unknown): string {
  const t = typeof titel === 'string' ? titel.replace(/\s+/g, ' ').trim().slice(0, 200) : ''
  return t || linkNaam(url)
}

/** Kan de browser deze bijlage als foto tonen? (heic niet: dat toont bijna geen browser) */
export function isBeeld(b: { naam: string; type?: string | null }): boolean {
  if (b.type && /^image\/(png|jpe?g|gif|webp|avif|svg\+xml)$/i.test(b.type)) return true
  return /\.(png|jpe?g|gif|webp|avif|svg)$/i.test(b.naam)
}

/** Geen programma's, scripts of webpagina's als bestand. */
export const VERBODEN_BESTAND = /\.(exe|msi|msix|bat|cmd|com|scr|pif|lnk|reg|ps1|psm1|sh|js|mjs|cjs|jse|vbs|vbe|wsf|wsh|hta|jar|apk|dmg|pkg|deb|rpm|app|[xs]?html?|mht|mhtml|php|svgz)[.\s]*$/i

export const magBestand = (f: { name: string; size: number }): string | null => {
  if (VERBODEN_BESTAND.test(f.name)) return 'Dit soort bestand kan niet als bijlage (geen programma\'s of webpagina\'s).'
  if (f.size <= 0) return 'Leeg bestand.'
  if (f.size > MAX_BIJLAGE_MB * 1024 * 1024) return `Het bestand is groter dan ${MAX_BIJLAGE_MB} MB.`
  return null
}

/** Een geplakte tekst die enkel een link is? Dan voegen we die toe als link. */
export function linkUitPlaksel(tekst: string): string | null {
  const t = tekst.trim()
  if (!t || /\s/.test(t)) return null
  return /^(https?:\/\/|www\.)/i.test(t) ? leesLink(t) : null
}

/**
 * Bestanden in een space, map of lijst (5 dec 2026): wie die plek ziet, ziet de bestanden.
 * Wie aan één bedrijf vastzit: zoals bij docs (een map enkel als die van dat bedrijf is, een space nooit).
 */
export function bestandZichtbaar(
  f: { space_id: string | null; map_id: string | null; lijst_id: string | null },
  z: { zichtbaar: { spaces: Set<string>; mappen: Set<string>; lijsten: Set<string> }; vast?: string | null; volledig?: Set<string> },
): boolean {
  if (f.lijst_id) return z.zichtbaar.lijsten.has(f.lijst_id)
  if (z.vast) return !!f.map_id && !!z.volledig?.has(f.map_id)
  if (f.map_id) return z.zichtbaar.mappen.has(f.map_id)
  if (f.space_id) return z.zichtbaar.spaces.has(f.space_id)
  return false
}
