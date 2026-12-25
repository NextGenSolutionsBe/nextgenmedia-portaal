import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { BAN_DUUR } from '@/lib/instellingen/medewerkers'
import { trekAlleSessiesIn } from '@/lib/twofa/server'
import { trekConnectorsIn } from '@/lib/mcp/intrekken'
import { stopSessiesVan } from '@/lib/remote/server'

/**
 * De login van een medewerker blokkeren of weer toelaten. Supabase gooit bij een weigering
 * geen fout maar geeft ze terug: daarom hier altijd nagekeken. banFout = de foutmelding, of null;
 * sessiesFout = wie nog ingelogd is, kon niet uitgelogd worden (of een Claude-connector of lopende Remote control niet gestopt).
 */
export async function blokkeerLogin(admin: SupabaseClient, uid: string): Promise<{ banFout: string | null; sessiesFout: boolean }> {
  const banFout = await zetBlokkering(admin, uid, BAN_DUUR)
  // Een blokkering stopt enkel nieuwe aanmeldingen: wat nog openstaat trekken we apart in, ook als blokkeren mislukte.
  let sessiesFout = true
  try { sessiesFout = !(await trekAlleSessiesIn(uid)) } catch (e) { console.error('[login-blokkeren] sessies', e instanceof Error ? e.message : e) }
  // Een toegangstoken van een Claude-connector kijkt de blokkering niet na en werkt anders nog tot een uur.
  if (!(await trekConnectorsIn(admin, uid).catch(() => false))) sessiesFout = true
  // Neemt hij op dit moment een laptop over (Remote control), dan stopt dat ook.
  if (!(await stopSessiesVan(admin, uid))) sessiesFout = true
  return { banFout, sessiesFout }
}

/** Geeft de foutmelding, of null. */
export const laatLoginToe = (admin: SupabaseClient, uid: string): Promise<string | null> => zetBlokkering(admin, uid, 'none')

async function zetBlokkering(admin: SupabaseClient, uid: string, duur: string): Promise<string | null> {
  try {
    const { error } = await admin.auth.admin.updateUserById(uid, { ban_duration: duur })
    return error ? error.message || 'onbekende fout' : null
  } catch (e) { return e instanceof Error ? e.message : 'onbekende fout' }
}
