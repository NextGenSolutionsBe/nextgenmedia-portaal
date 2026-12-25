import 'server-only'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magKlantZien, magRijZien } from '@/lib/bedrijven/afscherming-server'

/**
 * Mag deze gebruiker deze oplevering zien? Wie aan één bedrijf vastzit: enkel van dat bedrijf. Een
 * oplevering zonder bedrijf (documenten krijgen er geen vanzelf) volgt de klant, zoals in de lijst.
 */
export async function magOpleveringZien(userId: string, id: string): Promise<boolean> {
  if (await magRijZien(userId, 'opleveringen', id)) return true
  const { data } = await createAdminSupabaseClient().from('opleveringen').select('bedrijf, client_id').eq('id', id).maybeSingle()
  return !!data && !data.bedrijf && magKlantZien(userId, data.client_id)
}
