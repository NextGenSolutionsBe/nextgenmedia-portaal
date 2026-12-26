import { NextRequest, NextResponse } from 'next/server'
import { leesBedrijfFilter } from '@/lib/bedrijven/weergave'
import { pastBijFilter } from '@/lib/bedrijven/model'
import { vastVoor, vanVast } from '@/lib/bedrijven/afscherming-server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { safeMessage } from '@/lib/api-error'
import { teamOverzicht } from '@/lib/aanvragen/server'
import { soortUit } from '@/lib/aanvragen/portaal'

export const dynamic = 'force-dynamic'

/** Aanvragen uit het klantportaal. GET ?soort=dienst|consultancy (diensten en consultancy apart). */
export async function GET(req: NextRequest) {
  try {
    const persoon = await magIk('aanvragen', 'bekijken')
    if (!persoon) return NextResponse.json({ error: 'Geen toegang tot Aanvragen.' }, { status: 403 })
    const [lijst, weergave, vast] = await Promise.all([
      teamOverzicht(createAdminSupabaseClient(), soortUit(req.nextUrl.searchParams.get('soort'))),
      leesBedrijfFilter(persoon.userId).catch(() => 'alles' as const),
      vastVoor(persoon.userId),
    ])
    // De lijst volgt de weergave Alles / Media / Solutions; wie aan één bedrijf vastzit, ziet enkel wat zeker van dat bedrijf is.
    const aanvragen = (lijst as { bedrijf?: string | null }[]).filter((a) => vanVast(vast, a.bedrijf) && pastBijFilter(weergave, a.bedrijf ?? null))
    return NextResponse.json({ aanvragen }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) { return NextResponse.json({ error: safeMessage(e, 'aanvragen.GET') }, { status: 500 }) }
}
