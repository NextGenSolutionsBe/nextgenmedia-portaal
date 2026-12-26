import 'server-only'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { safeMessage } from '@/lib/api-error'
import { logAudit } from '@/lib/audit'
import { leesAdminIdentiteit } from '@/lib/admin-identiteit'
import { magKaartZien, magKlantZien, vastVoor } from '@/lib/bedrijven/afscherming-server'
import { DoorverwijzingFout, leesDoorverwijzing, waarbijVan, zetDoorverwijzing, type Waarbij } from './doorverwijzing-server'

/** Vast aan één bedrijf: enkel een kaart (of deal) van dat bedrijf. */
const magErbij = async (userId: string, w: Waarbij) => ('opdracht_id' in w ? magKaartZien(userId, w.opdracht_id) : (await vastVoor(userId)) !== 'nextgenmedia')
const GEEN_TOEGANG = () => NextResponse.json({ error: 'Geen toegang' }, { status: 403 })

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
    if (!(await magErbij(user.id, w))) return GEEN_TOEGANG()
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
    if (!(await magErbij(user.id, w))) return GEEN_TOEGANG()
    const admin = createAdminSupabaseClient()
    // Ook wie ons aanraadde: enkel een klant die hij mag zien, of die er al stond. Het antwoord geeft de naam van die klant.
    const wie = typeof b.door_client_id === 'string' && b.door_client_id ? b.door_client_id : null
    if (wie && !(await magKlantZien(user.id, wie)) && (await leesDoorverwijzing(admin, w))?.door_client_id !== wie) throw new DoorverwijzingFout('Klant niet gevonden.', 404)
    const ident = await leesAdminIdentiteit().catch(() => null)
    await zetDoorverwijzing(admin, w, b, ident?.naam ?? user.email ?? null)
    await logAudit({ action: 'doorverwijzing.zet', entityType: 'opdracht_id' in w ? 'opdracht' : 'ngs_deal', entityId: 'opdracht_id' in w ? w.opdracht_id : w.ngs_deal_id, summary: 'Wie ons aanraadde', actorUserId: user.id, actorEmail: user.email ?? null }).catch(() => null)
    // Het staat al bewaard: kan het net niet teruggelezen worden, dan is dat geen mislukking.
    return NextResponse.json({ doorverwijzing: await leesDoorverwijzing(admin, w).catch(() => null) })
  } catch (e) {
    if (e instanceof DoorverwijzingFout) return NextResponse.json({ error: e.message }, { status: e.status })
    return NextResponse.json({ error: safeMessage(e, 'doorverwijzing.POST') }, { status: 500 })
  }
}
