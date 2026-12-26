export const dynamic = 'force-dynamic'

import { requirePortalView, sessionCan } from '@/lib/portal-auth'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { laadOpleveringen } from '@/lib/opleveringen-server'
import { voorKlant } from '@/lib/opleveringen-portaal'
import { OpleveringenKlant } from '@/components/portal/opleveringen/opleveringen-klant'
import { leesInstellingen } from '@/lib/instellingen/laden'
import { stopBijLeesfout } from '@/lib/leesfout'

/**
 * Klantapp — Opleveringen: losse video's (aftermovies, promotievideo's,
 * testimonials) bekijken, in volle kwaliteit downloaden en feedback geven,
 * met twee revisierondes. Bestanden blijven beschikbaar volgens de bewaartermijn (Instellingen → Werking).
 */
export default async function PortalOpleveringenPage() {
  const session = await requirePortalView('opleveringen')
  // Vóór de migratie is er niets; niet te lezen is wel een fout (error.tsx), geen "er staat nog niets klaar".
  const [lijst, inst] = await Promise.all([laadOpleveringen(createAdminSupabaseClient(), { klant: session.clientId }).catch((error: Error) => { stopBijLeesfout({ error }); return [] }), leesInstellingen()])
  return (
    <OpleveringenKlant
      opleveringen={lijst.filter((o) => o.versies.length).map((o) => voorKlant(o))}
      magDownloaden={sessionCan(session, 'opleveringen', 'download')}
      magFeedback={sessionCan(session, 'opleveringen', 'feedback')}
      bewaarDagen={inst.werking.opleveringen.bewaar_dagen}
    />
  )
}
