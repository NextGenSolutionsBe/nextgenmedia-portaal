import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { vastVoor } from '@/lib/bedrijven/afscherming-server'
import { safeMessage } from '@/lib/api-error'
import { leesJaar, leesMaand, brusselDag } from '@/lib/bellijsten/model'
import { statistieken } from '@/lib/bellijsten/server'

export const dynamic = 'force-dynamic'

/**
 * Verkoopstatistieken (module verkoop_statistieken), enkel lezen.
 *  GET ?jaar=2027&maand=-1..12&persoon=<sleutel>  (maand 0 = het hele jaar, -1 = december 2026; telt vanaf 1 december 2026, bij 2027)
 *  &detail=1 = ook de rijen achter de tegels (afspraken, geen hit, terugbellen)
 * Klantwaarde enkel voor wie de financiën mag zien.
 */
export async function GET(req: NextRequest) {
  try {
    const p = await magIk('verkoop_statistieken', 'bekijken')
    if (!p) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const sp = req.nextUrl.searchParams
    const jaar = leesJaar(sp.get('jaar'), brusselDag())
    const maand = leesMaand(sp.get('maand'), jaar)
    const persoon = (sp.get('persoon') ?? '').slice(0, 200) || null
    const [vast, geld] = await Promise.all([vastVoor(p.userId), magIk('finance', 'bekijken')])
    return NextResponse.json(await statistieken(createAdminSupabaseClient(), { jaar, maand, persoon, vast, metGeld: !!geld, detail: sp.get('detail') === '1' }))
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e, 'verkoopstatistieken') }, { status: 500 })
  }
}
