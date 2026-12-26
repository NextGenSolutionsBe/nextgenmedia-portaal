import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { plannerRechten } from '@/lib/meetings/rechten'
import { kalenderData } from '@/lib/meetings/kalender-server'
import { veiligeFout } from '@/lib/meetings/server'
import { eigenAgenda } from '@/lib/meetings/model'
import { lijstOfFout } from '@/lib/leesfout'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Calendar: GET ?van=<ms>&tot=<ms>&agenda=<id>&vrij=1|0
 * Meetings, verkoopafspraken, ClickUp-meetings en Google-afspraken van één
 * persoon, plus de vrije momenten (strikt berekend). Voor wie de Meeting
 * Inplanner of Verkoop mag zien; verkoopafspraken enkel in detail met Verkoop,
 * en wat je in de agenda niet mag zien als "Bezet".
 */
export async function GET(req: NextRequest) {
  const r = await plannerRechten()
  if (!r.persoon || (!r.meetings.bekijken && !r.verkoop.bekijken)) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  const sp = req.nextUrl.searchParams
  const van = Number(sp.get('van')), tot = Number(sp.get('tot'))
  if (!Number.isFinite(van) || !Number.isFinite(tot) || tot <= van) return NextResponse.json({ error: 'van en tot zijn vereist' }, { status: 400 })
  // Een maand in beeld is 6 weken; meer hoeft één verzoek nooit op te halen.
  if (tot - van > 43 * 86400000) return NextResponse.json({ error: 'Venster te groot' }, { status: 400 })
  const agenda = sp.get('agenda')
  try {
    const admin = createAdminSupabaseClient()
    // Zonder keuze: de eigen agenda van wie kijkt (11 dec 2026), anders de standaardagenda zoals vroeger.
    let agendaId = agenda && UUID.test(agenda) ? agenda : null
    if (!agendaId) {
      const agendas = await lijstOfFout<{ id: string; status: string; provider: string; signature_email: string | null }>(admin.from('sales_calendar_connections').select('id, status, provider, signature_email').eq('active', true))
      agendaId = eigenAgenda(agendas, r.persoon.email)
    }
    const d = await kalenderData(admin, {
      agendaId, van, tot,
      vrij: sp.get('vrij') !== '0', verkoopDetails: r.verkoop.bekijken, kijker: r.persoon,
    })
    return NextResponse.json(d)
  } catch (e) {
    console.error('[meetings:kalender]', e)
    return NextResponse.json({ error: `Calendar laden mislukt: ${veiligeFout(e)}` }, { status: 500 })
  }
}
