import 'server-only'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magKaartZien, magKlantKoppelen, vastVoor } from '@/lib/bedrijven/afscherming-server'
import { MEDIA } from '@/lib/bedrijven/model'
import { redenAndereKlant, type KoppelFout } from './koppeling'

/**
 * Nakijken vóór er een contract gemaakt wordt: mag deze gebruiker het aan deze klant, kaart en deal
 * hangen, en horen die bij dezelfde klant? Null = in orde.
 */
export async function controleerKoppeling(admin: ReturnType<typeof createAdminSupabaseClient>, userId: string, o: { clientId: string | null; opdrachtId: string | null; dealId?: string | null }): Promise<KoppelFout | null> {
  const [klantOk, kaartOk, vast, kaart, deal] = await Promise.all([
    magKlantKoppelen(userId, o.clientId),
    magKaartZien(userId, o.opdrachtId),
    vastVoor(userId),
    o.opdrachtId ? admin.from('opdrachten').select('client_id').eq('id', o.opdrachtId).maybeSingle().then((r) => r.data as { client_id: string | null } | null) : null,
    o.dealId ? admin.from('ngs_deals').select('client_id').eq('id', o.dealId).is('verwijderd_op', null).maybeSingle().then((r) => r.data as { client_id: string | null } | null) : null,
  ])
  if (!klantOk) return { error: 'Geen toegang tot deze klant', status: 403 }
  if (!kaartOk) return { error: 'Geen toegang tot deze kaart', status: 403 }
  if (o.dealId && vast === MEDIA) return { error: 'Geen toegang tot deze deal', status: 403 }
  return redenAndereKlant({ clientId: o.clientId, kaart, dealGevraagd: !!o.dealId, deal })
}
