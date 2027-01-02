import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { safeMessage } from '@/lib/api-error'
import { magKaartZien, magKlantZien } from '@/lib/bedrijven/afscherming-server'
import { kaartenVoorKeuze, klantVoorKaart } from '@/lib/opdrachten-keuze-server'

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f-]{36}$/i

/**
 * Pipeline bij een contract of voorstel (21 dec 2026): wat er bij de klant nog ontbreekt
 * voor een kaart (bedrijfsnaam, btw-nummer, adres) en de kaarten om aan te koppelen.
 * GET ?client=<id>&voor=contract|offerte&q=<zoeken>. Enkel lezen.
 */
export async function GET(req: NextRequest) {
  try {
    const alles = (await magIk('contracts', 'toevoegen')) ?? (await magIk('offertes', 'toevoegen')) ?? (await magIk('opdrachten', 'bekijken'))
    // Met enkel Klanten maak je een offerte vanuit de klantfiche: dan de kaarten van die klant, zonder zoeken in heel de Pipeline.
    const persoon = alles ?? (await magIk('clients', 'toevoegen'))
    if (!persoon) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const s = req.nextUrl.searchParams
    const client = s.get('client') ?? ''
    const clientId = UUID.test(client) ? client : null
    const voor = s.get('voor') === 'offerte' ? 'offerte' : 'contract'
    if (clientId && !(await magKlantZien(persoon.userId, clientId))) return NextResponse.json({ error: 'Geen toegang tot deze klant' }, { status: 403 })
    const admin = createAdminSupabaseClient()
    const [klant, kaarten] = await Promise.all([
      klantVoorKaart(admin, clientId),
      kaartenVoorKeuze(admin, { clientId, voor, q: alles ? s.get('q') : null, mag: (id) => magKaartZien(persoon.userId, id) }),
    ])
    return NextResponse.json({ klant, kaarten, zoeken: !!alles })
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e, 'opdrachten.keuze.GET') }, { status: 500 })
  }
}
