import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { metFactuurTaken } from '@/lib/facturatie/factuur-taken-server'
import { safeMessage } from '@/lib/api-error'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { logAudit, requestMeta } from '@/lib/audit'
import { magRijZien } from '@/lib/bedrijven/afscherming-server'
import { BundelFout, bundel, bundelStand, ontbundel, samenvoegen } from '@/lib/facturen/bundel-server'

export const dynamic = 'force-dynamic'

/**
 * Facturen bundelen: meerdere facturen van dezelfde klant (en hetzelfde bedrijf,
 * ook over contracten heen) samen op één factuur. Elke regel houdt zijn contract,
 * dus de aflettering per contract blijft juist. De andere facturen gaan op
 * geannuleerd met een verwijzing; er wordt nooit een factuur verwijderd en terug
 * apart kan zolang de hoofdfactuur bij Te factureren staat.
 *  GET ?id=<invoice>                          → wat er bij kan en wat er al in zit
 *  POST { hoofd, andere[], titel }            → bundelen
 *  POST { actie: 'ontbundel', hoofd }         → terug apart
 *  POST { actie: 'samenvoegen', ids[], titel } → de gekozen facturen uit de lijst samen
 */
/** Wie aan één bedrijf vastzit, voegt enkel facturen van dat bedrijf samen. */
const magAlle = async (userId: string, ids: string[]) => (await Promise.all(ids.map((id) => magRijZien(userId, 'invoices', id)))).every(Boolean)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(req: NextRequest) {
  try {
    const actor = await magIk('invoices', 'bekijken')
    if (!actor) return NextResponse.json({ error: 'Je mag facturen niet bekijken.' }, { status: 403 })
    const id = req.nextUrl.searchParams.get('id') ?? ''
    if (!UUID.test(id)) return NextResponse.json({ error: 'Ongeldige factuur' }, { status: 400 })
    if (!(await magRijZien(actor.userId, 'invoices', id))) return NextResponse.json({ error: 'Factuur niet gevonden' }, { status: 404 })
    const stand = await bundelStand(createAdminSupabaseClient(), id)
    if (!stand) return NextResponse.json({ error: 'Factuur niet gevonden' }, { status: 404 })
    return NextResponse.json(stand)
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e, 'invoices.bundel.GET') }, { status: 500 })
  }
}

async function postHandler(req: NextRequest) {
  try {
    const actor = await magIk('invoices', 'aanpassen')
    if (!actor) return NextResponse.json({ error: 'Je mag facturen niet aanpassen.' }, { status: 403 })
    const b = (await req.json().catch(() => ({}))) as { actie?: unknown; hoofd?: unknown; andere?: unknown; titel?: unknown; ids?: unknown }
    if (b.actie === 'samenvoegen') {
      const ids = Array.isArray(b.ids) ? b.ids.map(String).filter((x) => UUID.test(x)) : []
      if (!(await magAlle(actor.userId, ids))) return NextResponse.json({ error: 'Factuur niet gevonden' }, { status: 404 })
      const admin = createAdminSupabaseClient()
      const u = await samenvoegen(admin, { ids, titel: typeof b.titel === 'string' ? b.titel : null, door: actor.email ?? null })
      const meta = requestMeta(req)
      await logAudit({ action: 'invoice.gebundeld', entityType: 'invoice', entityId: u.hoofd, summary: `${u.facturen} facturen samengevoegd tot één factuur (${u.regels} regels erbij, € ${u.totaal.toFixed(2)} excl. btw)`, actorUserId: actor.userId, actorEmail: actor.email, actorRole: 'staff', metadata: { ids }, ip: meta.ip, userAgent: meta.userAgent }).catch(() => {})
      const { data: inv } = await admin.from('invoices').select('client_id, contract_id').eq('id', u.hoofd).maybeSingle()
      ververs(inv)
      return NextResponse.json({ ok: true, ...u })
    }
    const hoofd = String(b.hoofd ?? '')
    if (!UUID.test(hoofd)) return NextResponse.json({ error: 'Ongeldige factuur' }, { status: 400 })
    const andere = Array.isArray(b.andere) ? b.andere.map(String).filter((x) => UUID.test(x)) : []
    if (!(await magAlle(actor.userId, [hoofd, ...andere]))) return NextResponse.json({ error: 'Factuur niet gevonden' }, { status: 404 })
    const admin = createAdminSupabaseClient()
    const { data: inv } = await admin.from('invoices').select('client_id, contract_id').eq('id', hoofd).maybeSingle()
    const meta = requestMeta(req)
    if (b.actie === 'ontbundel') {
      const u = await ontbundel(admin, { hoofd, door: actor.email ?? null })
      await logAudit({ action: 'invoice.ontbundeld', entityType: 'invoice', entityId: hoofd, summary: `${u.facturen} factuur/facturen terug apart gezet`, actorUserId: actor.userId, actorEmail: actor.email, actorRole: 'staff', ip: meta.ip, userAgent: meta.userAgent }).catch(() => {})
      ververs(inv)
      return NextResponse.json({ ok: true, ...u })
    }
    const u = await bundel(admin, { hoofd, andere, titel: typeof b.titel === 'string' ? b.titel : null, door: actor.email ?? null })
    await logAudit({ action: 'invoice.gebundeld', entityType: 'invoice', entityId: hoofd, summary: `${andere.length} factuur/facturen samen op één factuur (${u.regels} regels, € ${u.totaal.toFixed(2)} excl. btw)`, actorUserId: actor.userId, actorEmail: actor.email, actorRole: 'staff', metadata: { andere }, ip: meta.ip, userAgent: meta.userAgent }).catch(() => {})
    ververs(inv)
    return NextResponse.json({ ok: true, ...u })
  } catch (e) {
    if (e instanceof BundelFout) return NextResponse.json({ error: e.message }, { status: e.status })
    return NextResponse.json({ error: safeMessage(e, 'invoices.bundel.POST') }, { status: 500 })
  }
}

function ververs(inv: { client_id?: string | null; contract_id?: string | null } | null) {
  try {
    revalidatePath('/admin/invoices')
    if (inv?.contract_id) revalidatePath(`/admin/contracts/${inv.contract_id}`)
    if (inv?.client_id) revalidatePath(`/admin/clients/${inv.client_id}`)
  } catch { /* */ }
}

export const POST = metFactuurTaken(postHandler)
