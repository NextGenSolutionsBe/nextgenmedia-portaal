import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { laadTraject, vorigeBranding } from '@/lib/branding/server'
import { fout } from '../_fout'

export const dynamic = 'force-dynamic'
const UUID = /^[0-9a-f-]{36}$/i

/**
 * Branding bij offertes (werking versie 3, fase 6a).
 *  GET ?client=<id>  → de vorige aanvaarde brandingofferte van de klant (upgradegarantie in de editor).
 *  GET ?offerte=<id> → het traject: starttoestand, facturen van het schema, verwachte opleverdatum.
 * Enkel lezen.
 */
export async function GET(req: NextRequest) {
  try {
    if (!(await requireStaff())) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const admin = createAdminSupabaseClient()
    const client = req.nextUrl.searchParams.get('client') ?? ''
    const offerte = req.nextUrl.searchParams.get('offerte') ?? ''
    if (UUID.test(offerte)) {
      const traject = await laadTraject(admin, offerte)
      if (!traject) return NextResponse.json({ error: 'Deze offerte heeft geen aanvaard brandingpakket.' }, { status: 404 })
      return NextResponse.json({ traject }, { headers: { 'Cache-Control': 'no-store' } })
    }
    if (UUID.test(client)) return NextResponse.json({ vorige: await vorigeBranding(admin, client) }, { headers: { 'Cache-Control': 'no-store' } })
    return NextResponse.json({ error: 'Geef een klant of een offerte mee.' }, { status: 400 })
  } catch (e) { return fout(e, 'offertes.branding.GET') }
}
