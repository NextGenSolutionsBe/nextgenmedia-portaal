import { MEDIA, SOLUTIONS } from './model'

/**
 * De regels voor wie aan één bedrijf vastzit (geen databank, dus te testen).
 * Zonder vast bedrijf (hoofdbeheerders en wie bij beide hoort) mag altijd alles.
 */

type Rij = { bedrijf?: string | null; merk?: string | null; created_by?: string | null; aangemaakt_door?: string | null }

/**
 * Een contract, offerte, factuur …: enkel wat zeker van het vaste bedrijf is. Heeft de rij nog
 * geen bedrijf (of Algemeen), dan enkel als hij ze zelf maakte. Van het andere bedrijf nooit.
 */
export function rijVanVast(vast: string | null | undefined, userId: string | null | undefined, rij: Rij): boolean {
  if (!vast) return true
  const b = rij.bedrijf || rij.merk || null
  if (b === vast) return true
  if (b === MEDIA || b === SOLUTIONS) return false
  return !!userId && (rij.created_by === userId || rij.aangemaakt_door === userId)
}

type Meeting = {
  bedrijf?: string | null; created_by?: string | null; created_by_email?: string | null; organisator_email?: string | null
  deelnemers?: unknown; klant_ontvangers?: unknown
}
const adressen = (v: unknown): string[] => Array.isArray(v) ? v.map((d) => String((d as { email?: unknown } | null)?.email ?? '')) : []

/** Een meeting: van het vaste bedrijf, of hij plande ze, is organisator of staat erbij. */
export function meetingVanVast(vast: string | null | undefined, ik: { id?: string | null; email?: string | null }, m: Meeting): boolean {
  if (!vast || m.bedrijf === vast) return true
  if (ik.id && m.created_by === ik.id) return true
  const mail = String(ik.email ?? '').trim().toLowerCase()
  return !!mail && [m.organisator_email, m.created_by_email, ...adressen(m.deelnemers), ...adressen(m.klant_ontvangers)]
    .some((e) => String(e ?? '').trim().toLowerCase() === mail)
}

/** Een id zoals het in de databank staat (kleine letters), of null als het geen gewoon uuid is. */
export function netteId(id: unknown): string | null {
  const s = String(id ?? '').trim().toLowerCase()
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s) ? s : null
}
