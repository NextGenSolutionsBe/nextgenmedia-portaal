import type { createAdminSupabaseClient } from '@/lib/supabase/server'
import { ilikeExact, zelfdeTekst } from '@/lib/ilike'
import { stopBijLeesfout } from '@/lib/leesfout'

/**
 * Kennen we deze lead al? Gedeeld door de websiteformulieren en de Meta-leads.
 * Alles komt van een vreemde, dus enkel een exact adres of een exacte naam telt.
 */

type Admin = ReturnType<typeof createAdminSupabaseClient>

/** Staat dit e-mailadres als geheel in de tekst? "jan@x.be" zit niet in "stefjan@x.be" of "jan@x.be.com". */
export function bevatAdres(tekst: string | null | undefined, email: string): boolean {
  const adres = email.trim().toLowerCase()
  if (!adres) return false
  const letterlijk = adres.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?<![a-z0-9._%+-])${letterlijk}(?![a-z0-9_%+-]|\\.[a-z0-9])`).test(String(tekst ?? '').toLowerCase())
}

/** Bedrijfsnaam om te vergelijken. Leeg bij "-" of een naam zonder Latijnse letters: die is dan nooit gelijk. */
export const naamSleutel = (v: string | null | undefined): string => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')

export function zelfdeNaam(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = naamSleutel(a)
  return !!x && x === naamSleutel(b)
}

/** De bestaande klant met exact dit e-mailadres, anders met exact deze bedrijfsnaam. Niet te lezen is een fout, geen "onbekend". */
export async function klantVoorLead(admin: Admin, l: { email: string; bedrijf: string }): Promise<string | null> {
  for (const [kolom, waarde] of [['email', l.email], ['company_name', l.bedrijf]] as const) {
    if (!waarde) continue
    const { data, error } = await admin.from('clients').select(`id, ${kolom}`).ilike(kolom, ilikeExact(waarde))
      .is('archived_at', null).order('id').limit(20)
    stopBijLeesfout({ error })
    const k = ((data ?? []) as unknown as Record<string, unknown>[]).find((r) => zelfdeTekst(r[kolom], waarde))
    if (k) return String(k.id)
  }
  return null
}
