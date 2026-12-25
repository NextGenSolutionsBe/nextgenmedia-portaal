import type { SupabaseClient } from '@supabase/supabase-js'
import { rijOfFout } from '@/lib/leesfout'

/**
 * Posts met hun interne notitie erbij (aparte tabel, nooit zichtbaar voor de klant). Niet te lezen is een fout,
 * geen lege notitie: anders schrijf je over wat er stond.
 */
export async function metInterneNotities<T extends Record<string, unknown>>(admin: SupabaseClient, items: T[]): Promise<(T & { interne_notitie: string | null })[]> {
  const notities = new Map<string, string | null>()
  const ids = items.map((i) => String(i.id))
  for (let i = 0; i < ids.length; i += 200) {
    const n = rijOfFout(await admin.from('social_content_interne_notities').select('item_id, notitie').in('item_id', ids.slice(i, i + 200)))
    for (const r of (n ?? []) as { item_id: string; notitie: string | null }[]) notities.set(r.item_id, r.notitie)
  }
  return items.map((i) => ({ ...i, interne_notitie: notities.get(String(i.id)) ?? null }))
}
