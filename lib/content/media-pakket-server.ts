import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { logAudit } from '@/lib/audit'
import { leesInhoud } from '@/lib/offerte-fiche'
import { pakketUitFiche } from '@/lib/offerte-pakket'
import { leesMedia } from './stil-akkoord-server'

/**
 * Na het akkoord op een offerte van NextGenMedia met een pakket social media
 * (nieuwe werking fase 7): het pakket en Community management komen op de klant,
 * en de dienst Social media van de klant krijgt het aantal posts, reels en
 * stories van het pakket (de standaard-deliverables). Bestaande instellingen
 * van de dienst blijven staan; een dienst die uit stond, blijft uit.
 */
export async function pakketNaAkkoord(admin: SupabaseClient, offerteId: string): Promise<{ pakket: string | null }> {
  const { data: o } = await admin.from('offertes').select('id, client_id, merk, status, inhoud, bron').eq('id', offerteId).maybeSingle()
  if (!o || o.status !== 'geaccepteerd' || !o.client_id || o.merk === 'nextgensolutions' || o.bron !== 'opgemaakt') return { pakket: null }
  const inhoud = leesInhoud(o.inhoud)
  if (!inhoud.diensten.includes('social_media')) return { pakket: null }
  const media = await leesMedia(admin)
  const { pakket, community } = pakketUitFiche(inhoud.fiches.social_media, media.pakketten)
  if (!pakket) return { pakket: null }

  const { error } = await admin.from('clients').update({ media_pakket: pakket.key, media_opties: community ? ['community_management'] : [] }).eq('id', o.client_id)
  if (error) throw new Error(error.message)

  const aantallen = { posts: pakket.posts, reels: pakket.reels, stories: pakket.stories }
  const { data: svc } = await admin.from('client_services').select('id, config').eq('client_id', o.client_id).eq('service_slug', 'social-media').maybeSingle()
  if (svc) {
    const config = svc.config && typeof svc.config === 'object' && !Array.isArray(svc.config) ? svc.config as Record<string, unknown> : {}
    await admin.from('client_services').update({ config: { ...config, ...aantallen } }).eq('id', svc.id)
  } else {
    await admin.from('client_services').insert({ client_id: o.client_id, service_slug: 'social-media', active: true, config: aantallen })
  }
  await logAudit({ action: 'content.pakket_uit_offerte', entityType: 'client', entityId: o.client_id, summary: `Pakket ${pakket.naam}${community ? ' met Community management' : ''} uit de aanvaarde offerte`, metadata: { offerte_id: o.id, pakket: pakket.key, community } })
  return { pakket: pakket.key }
}
