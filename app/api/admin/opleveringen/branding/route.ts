import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { safeMessage } from '@/lib/api-error'
import { magKlantZien, magRijZien } from '@/lib/bedrijven/afscherming-server'
import { laadTraject, trajectenVanKlant } from '@/lib/branding/server'

export const dynamic = 'force-dynamic'
const UUID = /^[0-9a-f-]{36}$/i

/**
 * Branding in Opleveringen (werking versie 3, fase 6a).
 *  GET ?client=<id>  → de brandingtrajecten van de klant (om een oplevering te koppelen, met de inbegrepen rondes).
 *  GET ?offerte=<id> → het traject zelf (checklist, facturen, verwachte opleverdatum), en of de kijker het
 *                      voorschot op ontvangen mag zetten (mag_betaling: facturen aanpassen).
 */
export async function GET(req: NextRequest) {
  try {
    const persoon = await magIk('opleveringen', 'bekijken')
    if (!persoon) return NextResponse.json({ error: 'Geen toegang.' }, { status: 403 })
    const admin = createAdminSupabaseClient()
    const client = req.nextUrl.searchParams.get('client') ?? ''
    const offerte = req.nextUrl.searchParams.get('offerte') ?? ''
    if (UUID.test(offerte)) {
      if (!(await magRijZien(persoon.userId, 'offertes', offerte))) return NextResponse.json({ error: 'Offerte niet gevonden.' }, { status: 404 })
      const [traject, mag] = await Promise.all([laadTraject(admin, offerte), magIk('invoices', 'aanpassen')])
      return NextResponse.json({ traject, mag_betaling: !!mag }, { headers: { 'Cache-Control': 'no-store' } })
    }
    if (UUID.test(client) && !(await magKlantZien(persoon.userId, client))) return NextResponse.json({ error: 'Klant niet gevonden.' }, { status: 404 })
    if (UUID.test(client)) return NextResponse.json({ trajecten: await trajectenVanKlant(admin, client) }, { headers: { 'Cache-Control': 'no-store' } })
    return NextResponse.json({ error: 'Geef een klant of een offerte mee.' }, { status: 400 })
  } catch (e) { return NextResponse.json({ error: safeMessage(e, 'opleveringen.branding.GET') }, { status: 500 }) }
}
