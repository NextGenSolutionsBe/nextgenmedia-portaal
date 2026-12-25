import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { laadTraject, vorigeBranding } from '@/lib/branding/server'
import { andersBedrijfFout } from '@/lib/bedrijven/afscherming-server'
import { magIk } from '@/lib/instellingen/laden'
import { MEDIA } from '@/lib/bedrijven/model'
import { fout } from '../_fout'
import { magOfferte } from '../_toegang'

export const dynamic = 'force-dynamic'
const UUID = /^[0-9a-f-]{36}$/i

/**
 * Branding bij offertes (werking versie 3, fase 6a).
 *  GET ?client=<id>  → de vorige aanvaarde brandingofferte van de klant (upgradegarantie in de editor).
 *  GET ?offerte=<id> → het traject: starttoestand, facturen van het schema, verwachte opleverdatum, en of de
 *                      kijker het voorschot op ontvangen mag zetten (mag_betaling: facturen aanpassen).
 * Enkel lezen.
 */
export async function GET(req: NextRequest) {
  try {
    const user = await requireStaff()
    if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    // Branding is altijd van NextGenMedia.
    const anders = await andersBedrijfFout(user.id, MEDIA)
    if (anders) return anders
    const admin = createAdminSupabaseClient()
    const client = req.nextUrl.searchParams.get('client') ?? ''
    const offerte = req.nextUrl.searchParams.get('offerte') ?? ''
    if (UUID.test(offerte)) {
      const [traject, mag] = (await magOfferte(user.id, offerte)) ? await Promise.all([laadTraject(admin, offerte), magIk('invoices', 'aanpassen')]) : [null, null]
      if (!traject) return NextResponse.json({ error: 'Deze offerte heeft geen aanvaard brandingpakket.' }, { status: 404 })
      return NextResponse.json({ traject, mag_betaling: !!mag }, { headers: { 'Cache-Control': 'no-store' } })
    }
    if (UUID.test(client)) return NextResponse.json({ vorige: await vorigeBranding(admin, client) }, { headers: { 'Cache-Control': 'no-store' } })
    return NextResponse.json({ error: 'Geef een klant of een offerte mee.' }, { status: 400 })
  } catch (e) { return fout(e, 'offertes.branding.GET') }
}
