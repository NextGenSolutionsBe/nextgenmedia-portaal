import { NextRequest, NextResponse } from 'next/server'
import { safeMessage } from '@/lib/api-error'
import { eisTeamLid } from '@/lib/personeel/server'
import { MedewerkerFout, mijnVerlof, vraagVerlof, trekVerlofIn } from '@/lib/team/medewerkers-server'
import { metAkkoordTaken } from '@/lib/agenda/akkoord-taken-server'

export const dynamic = 'force-dynamic'

/**
 * Mijn verlof (Mijn werk). Enkel de eigen aanvragen.
 *  GET                        → mijn aanvragen, wie goedkeurt en de termijnen uit Werking
 *  POST { van, tot, notitie } → een aanvraag (de server kijkt de termijnen na)
 *  POST { intrekken: id }     → een aanvraag die nog wacht, of verlof dat nog niet begon
 */
export async function GET() {
  try {
    const g = await eisTeamLid(); if (!g.ok) return g.response
    return NextResponse.json(await mijnVerlof(g.admin, g.lid), { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) { return NextResponse.json({ error: safeMessage(e, 'team.verlof.GET') }, { status: 500 }) }
}

async function postMetAkkoord(req: NextRequest) {
  try {
    const g = await eisTeamLid(); if (!g.ok) return g.response
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    if (b.intrekken) { await trekVerlofIn(g.admin, g.lid, b.intrekken); return NextResponse.json({ ok: true }) }
    return NextResponse.json({ ok: true, ...(await vraagVerlof(g.admin, g.lid, b)) })
  } catch (e) {
    if (e instanceof MedewerkerFout) return NextResponse.json({ error: e.message }, { status: e.status })
    return NextResponse.json({ error: safeMessage(e, 'team.verlof.POST') }, { status: 500 })
  }
}

// Akkoorden en handtekeningen → Agenda: na een geslaagde wijziging volgt de taak in de agenda (lib/agenda/akkoord-taken-server.ts).
export const POST = metAkkoordTaken(['verlof'], postMetAkkoord)
