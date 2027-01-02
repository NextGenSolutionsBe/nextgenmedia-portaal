/**
 * Een duur zoals mensen ze typen: 2, 1,5, 1u30, 1:30, 90m, 45 min → minuten.
 * Klein en zonder afhankelijkheden, zodat het ook in de timer bovenaan kan.
 */
export function leesDuur(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? Math.round(v * 60) : null
  const s = String(v ?? '').trim().toLowerCase().replace(/\s+/g, '')
  if (!s) return null
  let m = s.match(/^(\d{1,2})(?:u|h|:)(\d{1,2})?(?:m|min)?$/)
  if (m) return Number(m[1]) * 60 + Number(m[2] ?? 0)
  m = s.match(/^(\d{1,4})(?:m|min)$/)
  if (m) return Number(m[1])
  m = s.match(/^(\d{1,2})(?:[.,](\d{1,2}))?(?:u|h|uur)?$/)
  if (m) return Math.round(Number(`${m[1]}.${m[2] ?? 0}`) * 60)
  return null
}
