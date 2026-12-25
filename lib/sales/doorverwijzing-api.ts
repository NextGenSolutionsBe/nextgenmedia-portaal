import 'server-only'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { safeMessage } from '@/lib/api-error'
import { logAudit } from '@/lib/audit'
import { leesAdminIdentiteit } from '@/lib/admin-identiteit'
import { magKaartZien, magKlantKoppelen, vanVast, vastVoor } from '@/lib/bedrijven/afscherming-server'
import { DoorverwijzingFout, leesDoorverwijzing, waarbijVan, zetDoorverwijzing, type Waarbij } from './doorverwijzing-server'

/** Wie aan één bedrijf vastzit: enkel kaarten van dat bedrijf, en deals enkel bij NextGenSolutions. */
async function eisZicht(userId: string, w: Waarbij): Promise<void> {
  const mag = 'opdracht_id' in w ? await magKaartZien(userId, w.opdracht_id) : vanVast(await vastVoor(userId), 'nextgensolutions')
  if (!mag) throw new DoorverwijzingFout('Kaart of deal niet gevonden.', 404)
}

/**
 * Wie ons aanraadde (werking versie 3, fase 5). Gedeeld door
 * /api/admin/opdrachten/doorverwijzing (module opdrachten) en
 * /api/admin/nextgensolutions/doorverwijzing (module nextgensolutions).
 *  GET ?opdracht_id= | ?ngs_deal_id=  → de doorverwijzing (of null)
 *  POST { opdracht_id | ngs_deal_id, door_client_id | door_naam } → bewaren
 */
export async function doorverwijzingGET(req: NextRequest) {
  const user = await requireStaff()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const sp = req.nextUrl.searchParams
    const w = waarbijVan({ opdracht_id: sp.get('opdracht_id'), ngs_deal_id: sp.get('ngs_deal_id') })
    await eisZicht(user.id, w)
    return NextResponse.json({ doorverwijzing: await leesDoorverwijzing(createAdminSupabaseClient(), w) }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    if (e instanceof DoorverwijzingFout) return NextResponse.json({ error: e.message }, { status: e.status })
    return NextResponse.json({ error: safeMessage(e, 'doorverwijzing.GET') }, { status: 500 })
  }
}

export async function doorverwijzingPOST(req: NextRequest) {
  const user = await requireStaff()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const w = waarbijVan(b)
    await eisZicht(user.id, w)
    if (typeof b.door_client_id === 'string' && b.door_client_id && !(await magKlantKoppelen(user.id, b.door_client_id))) throw new DoorverwijzingFout('Deze klant is niet gevonden.', 404)
    const ident = await leesAdminIdentiteit().catch(() => null)
    const admin = createAdminSupabaseClient()
    await zetDoorverwijzing(admin, w, b, ident?.naam ?? user.email ?? null)
    await logAudit({ action: 'doorverwijzing.zet', entityType: 'opdracht_id' in w ? 'opdracht' : 'ngs_deal', entityId: 'opdracht_id' in w ? w.opdracht_id : w.ngs_deal_id, summary: 'Wie ons aanraadde', actorUserId: user.id, actorEmail: user.email ?? null }).catch(() => null)
    return NextResponse.json({ doorverwijzing: await leesDoorverwijzing(admin, w) })
  } catch (e) {
    if (e instanceof DoorverwijzingFout) return NextResponse.json({ error: e.message }, { status: e.status })
    return NextResponse.json({ error: safeMessage(e, 'doorverwijzing.POST') }, { status: 500 })
  }
}
