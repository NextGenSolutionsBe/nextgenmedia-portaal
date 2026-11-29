import { NextRequest, NextResponse } from 'next/server'
import { eisTeamLid } from '@/lib/personeel/server'
import { safeMessage } from '@/lib/api-error'
import * as wo from '@/lib/werkopdrachten/server'

export const dynamic = 'force-dynamic'

/**
 * Werkopdrachten voor de medewerker (Mijn werk). Enkel eigen opdrachten, nooit
 * bedragen, contracten of interne bestanden (zie voorMedewerker in het model).
 * GET: lijst, ?id= detail, ?id=&bestand= link. POST { actie, id, … }.
 */
export async function GET(req: NextRequest) {
  try {
    const g = await eisTeamLid(); if (!g.ok) return g.response
    const door = { soort: 'medewerker' as const, naam: g.lid.voornaam, personeelId: g.lid.id }
    const sp = req.nextUrl.searchParams
    const id = sp.get('id')
    const bestand = sp.get('bestand')
    if (id && bestand) {
      const url = await wo.bestandUrl(g.admin, id, bestand, door, sp.get('download') === '1')
      return sp.get('json') === '1' ? NextResponse.json({ url }) : NextResponse.redirect(url)
    }
    if (id) return NextResponse.json(await wo.voorMedewerkerDetail(g.admin, id, g.lid.id))
    return NextResponse.json(await wo.voorMedewerkerLijst(g.admin, g.lid.id))
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e) }, { status: 400 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const g = await eisTeamLid(); if (!g.ok) return g.response
    const door = { soort: 'medewerker' as const, naam: g.lid.voornaam, personeelId: g.lid.id }
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const id = typeof b.id === 'string' && /^[0-9a-f-]{36}$/i.test(b.id) ? b.id : ''
    if (!id) return NextResponse.json({ error: 'Geen opdracht.' }, { status: 400 })
    switch (String(b.actie ?? '')) {
      case 'accepteren': await wo.beslis(g.admin, id, 'accepteren', null, door); break
      case 'weigeren': await wo.beslis(g.admin, id, 'weigeren', b.reden, door); break
      case 'opleveren': await wo.opleveren(g.admin, id, b.notitie, door); break
      case 'taak': return NextResponse.json({ ok: true, ...(await wo.taak(g.admin, id, b, door)) })
      case 'uren': await wo.uren(g.admin, id, b, door); break
      case 'bestand.link': return NextResponse.json({ ok: true, ...(await wo.bestandLink(g.admin, id, b, door)) })
      case 'bestand.bewaar': await wo.bestandBewaar(g.admin, id, b, door); break
      case 'bestand.weg': await wo.bestandWeg(g.admin, id, String(b.bestand_id ?? ''), door); break
      case 'bericht': await wo.bericht(g.admin, id, b.tekst, door); break
      case 'update': return NextResponse.json({ ok: true, ...(await wo.update(g.admin, id, b, door)) })
      default: return NextResponse.json({ error: 'Onbekende actie.' }, { status: 400 })
    }
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e) }, { status: 400 })
  }
}
