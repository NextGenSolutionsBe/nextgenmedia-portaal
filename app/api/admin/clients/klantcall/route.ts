import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { magKlantZien } from '@/lib/bedrijven/afscherming-server'
import { safeMessage } from '@/lib/api-error'
import { magIk } from '@/lib/instellingen/laden'
import { logAudit } from '@/lib/audit'
import { leesAdminIdentiteit } from '@/lib/admin-identiteit'
import { KlantcallFout, klantcallStand, logCall, verwijderCall } from '@/lib/klantcall-server'

export const dynamic = 'force-dynamic'

/**
 * Maandelijkse klantcall (werking versie 3, fase 5). Toegang: module klanten.
 *  GET ?client_id=  → telt de klant mee, wie belt, al gebeld deze maand, de laatste calls
 *  POST { client_id, uitkomst, notitie, doorverwijzing_gevraagd } → een call loggen
 *  POST { actie: 'weg', client_id, id } → een call weghalen (de rij blijft)
 * Er wordt nooit iets ingepland of gemaild.
 */
export async function GET(req: NextRequest) {
  const user = await requireStaff()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const clientId = req.nextUrl.searchParams.get('client_id')
    if (!(await magKlantZien(user.id, clientId))) throw new KlantcallFout('Klant niet gevonden.', 404)
    return NextResponse.json(await klantcallStand(createAdminSupabaseClient(), clientId), { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    if (e instanceof KlantcallFout) return NextResponse.json({ error: e.message }, { status: e.status })
    return NextResponse.json({ error: safeMessage(e, 'klantcall.GET') }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const user = await requireStaff()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    if (!(await magKlantZien(user.id, typeof b.client_id === 'string' ? b.client_id : null))) throw new KlantcallFout('Klant niet gevonden.', 404)
    const admin = createAdminSupabaseClient()
    if (b.actie === 'weg') {
      if (!(await magIk('clients', 'verwijderen'))) return NextResponse.json({ error: 'Je hebt geen recht om een call weg te halen.' }, { status: 403 })
      await verwijderCall(admin, b.client_id, b.id)
      return NextResponse.json({ ok: true })
    }
    const ident = await leesAdminIdentiteit().catch(() => null)
    const id = await logCall(admin, b.client_id, b, { naam: ident?.naam ?? user.email ?? null, userId: user.id })
    await logAudit({ action: 'klantcall.log', entityType: 'client', entityId: String(b.client_id), summary: `Maandelijkse klantcall: ${String(b.uitkomst ?? '')}${b.doorverwijzing_gevraagd === true ? ', doorverwijzing gevraagd' : ''}`, actorUserId: user.id, actorEmail: user.email ?? null }).catch(() => null)
    return NextResponse.json({ ok: true, id })
  } catch (e) {
    if (e instanceof KlantcallFout) return NextResponse.json({ error: e.message }, { status: e.status })
    return NextResponse.json({ error: safeMessage(e, 'klantcall.POST') }, { status: 500 })
  }
}
