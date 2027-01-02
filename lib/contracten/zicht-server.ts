import 'server-only'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { alleRijen } from '@/lib/alle-rijen'
import { rijVanVast } from '@/lib/bedrijven/afscherming'
import { vastVoor } from '@/lib/bedrijven/afscherming-server'

/**
 * De contracten die deze gebruiker mag zien, voor lijsten. Null = alles (hoofdbeheerders en
 * wie bij beide bedrijven hoort), zonder iets te lezen. Zelfde regel als magRijZien voor één contract.
 */
export async function mijnContractIds(userId: string): Promise<Set<string> | null> {
  const vast = await vastVoor(userId)
  if (!vast) return null
  const rijen = await alleRijen<{ id: string; bedrijf: string | null; created_by: string | null }>((a, b) =>
    createAdminSupabaseClient().from('contracts').select('id, bedrijf, created_by').order('id').range(a, b))
  return new Set(rijen.filter((r) => rijVanVast(vast, userId, r)).map((r) => r.id))
}
