import 'server-only'
import type { createAdminSupabaseClient } from '@/lib/supabase/server'
import { stopBijLeesfout } from '@/lib/leesfout'

/**
 * Welke van deze logins zijn van ons team (beheerder of medewerker)? Wat wij in de map van een klant zetten, ziet en
 * downloadt de klant, maar enkel wij halen het weg: verwijderen gaat ook uit de opslag. Niet te lezen is een fout.
 */
export async function teamLogins(admin: ReturnType<typeof createAdminSupabaseClient>, logins: (string | null | undefined)[]): Promise<Set<string>> {
  const ids = [...new Set(logins.filter((x): x is string => !!x))]
  if (!ids.length) return new Set()
  const [beheer, medewerkers] = await Promise.all([
    admin.from('user_roles').select('user_id').eq('role', 'admin').in('user_id', ids),
    admin.from('staff_members').select('auth_user_id').in('auth_user_id', ids),
  ])
  stopBijLeesfout(beheer, medewerkers)
  return new Set([...((beheer.data ?? []) as { user_id: string }[]).map((r) => r.user_id), ...((medewerkers.data ?? []) as { auth_user_id: string }[]).map((r) => r.auth_user_id)])
}
