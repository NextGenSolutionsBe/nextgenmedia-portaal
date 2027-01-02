import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { appPersonen, kiesPersoon } from '@/lib/agenda/app-taken-server'
import { leesInstellingen } from '@/lib/instellingen/laden'
import { CONTROLE_DOOR, controlesVoorDagen, type ControleVeld, type DagControle } from '@/lib/agenda/controle'

type Admin = SupabaseClient

/**
 * Is deze kijker de controleur? Dan wie hij controleert (de planningspersoon).
 * Iedereen anders (ook wie gecontroleerd wordt): null, en dan bestaat de
 * controle voor die persoon gewoon niet. Bij twijfel over een naam: niemand.
 */
export async function controleVoor(admin: Admin, kijkerPersoonId: string): Promise<{ van: string; naam: string } | null> {
  const personen = await appPersonen(admin)
  const door = kiesPersoon(personen, { naam: CONTROLE_DOOR })
  if (!door || door !== kijkerPersoonId) return null
  const inst = await leesInstellingen()
  const van = kiesPersoon(personen, { naam: inst.organisatie.planning_persoon || 'Chiara' })
  if (!van || van === door) return null
  return { van, naam: personen.find((p) => p.id === van)?.naam ?? 'Planning' }
}

export async function leesControles(admin: Admin, van: string, dagen: string[]): Promise<DagControle[]> {
  if (!dagen.length) return []
  const { data, error } = await admin.from('planning_controles').select('datum, bekeken, uitgevoerd, door')
    .eq('persoon_id', van).gte('datum', dagen[0]).lte('datum', dagen[dagen.length - 1])
  if (error) throw new Error(/planning_controles/.test(error.message) ? 'De controle is nog niet klaar in de databank.' : error.message)
  return controlesVoorDagen(dagen, (data ?? []) as { datum: string; bekeken: boolean; uitgevoerd: boolean; door: string | null }[])
}

/** Eén vinkje van één dag; de andere dag en het andere vinkje blijven zoals ze zijn. */
export async function zetControle(admin: Admin, van: string, datum: string, veld: ControleVeld, aan: boolean, door: string): Promise<void> {
  const nu = new Date().toISOString()
  // Upsert met enkel dit vinkje: bij een bestaande dag blijft het andere vinkje staan.
  const { error } = await admin.from('planning_controles')
    .upsert({ persoon_id: van, datum, [veld]: aan, [`${veld}_op`]: aan ? nu : null, door, updated_at: nu }, { onConflict: 'persoon_id,datum' })
  if (error) throw new Error(error.message)
}
