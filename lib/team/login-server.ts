import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { BAN_DUUR } from '@/lib/instellingen/medewerkers'
import { trekAlleSessiesIn } from '@/lib/twofa/server'

/**
 * De login van een medewerker blokkeren of weer toelaten. Supabase gooit bij een weigering
 * geen fout maar geeft ze terug: daarom hier altijd nagekeken. Geeft de foutmelding, of null.
 */
export async function blokkeerLogin(admin: SupabaseClient, uid: string): Promise<string | null> {
  const fout = await zetBlokkering(admin, uid, BAN_DUUR)
  // Een blokkering stopt enkel nieuwe aanmeldingen: wat nog openstaat trekken we apart in, ook als blokkeren mislukte.
  try { await trekAlleSessiesIn(uid) } catch (e) { console.error('[login-blokkeren] sessies', e instanceof Error ? e.message : e) }
  return fout
}

export const laatLoginToe = (admin: SupabaseClient, uid: string): Promise<string | null> => zetBlokkering(admin, uid, 'none')

async function zetBlokkering(admin: SupabaseClient, uid: string, duur: string): Promise<string | null> {
  try {
    const { error } = await admin.auth.admin.updateUserById(uid, { ban_duration: duur })
    return error ? error.message || 'onbekende fout' : null
  } catch (e) { return e instanceof Error ? e.message : 'onbekende fout' }
}
