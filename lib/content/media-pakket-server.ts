import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { logAudit } from '@/lib/audit'
import { rijOfFout } from '@/lib/leesfout'
import { leesInhoud } from '@/lib/offerte-fiche'
import { pakketUitFiche } from '@/lib/offerte-pakket'
import { mediaOfFout } from './stil-akkoord-server'

/**
 * Na het akkoord op een offerte van NextGenMedia met een pakket social media
 * (nieuwe werking fase 7): het pakket en Community management komen op de klant,
 * en de dienst Social media van de klant krijgt het aantal posts, reels en
 * stories van het pakket (de standaard-deliverables). Bestaande instellingen
 * van de dienst blijven staan; een dienst die uit stond, blijft uit.
 */
export async function pakketNaAkkoord(admin: SupabaseClient, offerteId: string): Promise<{ pakket: string | null }> {
  const o = rijOfFout(await admin.from('offertes').select('id, client_id, merk, status, inhoud, bron').eq('id', offerteId).maybeSingle())
  if (!o || o.status !== 'geaccepteerd' || !o.client_id || o.merk === 'nextgensolutions' || o.bron !== 'opgemaakt') return { pakket: null }
  const inhoud = leesInhoud(o.inhoud)
  if (!inhoud.diensten.includes('social_media')) return { pakket: null }
  const media = await mediaOfFout(admin)
  const { pakket, community } = pakketUitFiche(inhoud.fiches.social_media, media.pakketten)
  if (!pakket) return { pakket: null }
  // Eén keer per offerte: wie een oude offerte nog eens aanvaardt, zet een nieuwer of met de hand aangepast pakket niet terug.
  const { data: al, error: leesFout } = await admin.from('offerte_events').select('id').eq('offerte_id', o.id).eq('soort', 'pakket_toegepast').limit(1)
  if (leesFout) throw new Error(leesFout.message)
  if (al?.length) return { pakket: null }

  const { error } = await admin.from('clients').update({ media_pakket: pakket.key, media_opties: community ? ['community_management'] : [] }).eq('id', o.client_id)
  if (error) throw new Error(error.message)

  const aantallen = { posts: pakket.posts, reels: pakket.reels, stories: pakket.stories }
  const svc = rijOfFout(await admin.from('client_services').select('id, config').eq('client_id', o.client_id).eq('service_slug', 'social-media').maybeSingle())
  if (svc) {
    const config = svc.config && typeof svc.config === 'object' && !Array.isArray(svc.config) ? svc.config as Record<string, unknown> : {}
    const { error: fout } = await admin.from('client_services').update({ config: { ...config, ...aantallen } }).eq('id', svc.id)
    if (fout) throw new Error(fout.message)
  } else {
    const { error: fout } = await admin.from('client_services').insert({ client_id: o.client_id, service_slug: 'social-media', active: true, config: aantallen })
    if (fout) throw new Error(fout.message)
  }
  // Zonder deze regel zet een volgende klik op de oude link het pakket opnieuw, dus nog één keer proberen.
  const onthoud = () => admin.from('offerte_events').insert({ offerte_id: o.id, soort: 'pakket_toegepast', meta: { pakket: pakket.key, community } })
  let { error: evFout } = await onthoud()
  if (evFout) ({ error: evFout } = await onthoud())
  if (evFout) console.warn('[offertes] pakket_toegepast bewaren mislukt:', o.id, evFout.message)
  await logAudit({ action: 'content.pakket_uit_offerte', entityType: 'client', entityId: o.client_id, summary: `Pakket ${pakket.naam}${community ? ' met Community management' : ''} uit de aanvaarde offerte`, metadata: { offerte_id: o.id, pakket: pakket.key, community } })
  return { pakket: pakket.key }
}
