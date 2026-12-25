import 'server-only'
import type { createAdminSupabaseClient } from '@/lib/supabase/server'
import { stopBijLeesfout } from '@/lib/leesfout'

type VanWie = { auth_user_id?: string | null; van_team?: boolean | null }

/**
 * Lezen met de kolom van_team: vastgelegd bij het opladen, zodat een bestand van ons blijft ook als die collega later uit de
 * app verdwijnt. Bestaat de kolom nog niet, dan lezen we zonder.
 */
export async function metVanTeam<R extends { error: { message: string } | null }>(haal: (extra: string) => PromiseLike<R>): Promise<R> {
  const r = await haal(', van_team')
  return r.error && /van_team/.test(r.error.message) ? haal('') : r
}

/** Zette ons team dit bestand erbij? Zo aangeduid bij het opladen, anders (bestanden van vroeger) op de login. */
export async function vanOnsTeam(admin: ReturnType<typeof createAdminSupabaseClient>, rijen: VanWie[]): Promise<(rij: VanWie) => boolean> {
  const team = await teamLogins(admin, rijen.filter((r) => !r.van_team).map((r) => r.auth_user_id))
  return (r) => !!r.van_team || team.has(String(r.auth_user_id))
}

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
