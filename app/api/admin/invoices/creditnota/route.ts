import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { safeMessage } from '@/lib/api-error'
import { magItemZien } from '@/lib/facturatie/afscherming-server'
import { metFactuurTaken } from '@/lib/facturatie/factuur-taken-server'
import { logAudit, requestMeta } from '@/lib/audit'
import { creditStand, maakCreditnota } from '@/lib/facturen/creditnota-server'

export const dynamic = 'force-dynamic'

/**
 * Creditnota bij een verstuurde factuur (lib/facturen/creditnota*.ts).
 * GET ?id=<item>: wat er nog te crediteren is en welke creditnota's er al zijn.
 * POST { id, bedragen, reden }: maakt ze en zet ze bij Te factureren. Versturen blijft een aparte klik.
 */
export async function GET(req: NextRequest) {
  try {
    const actor = await magIk('invoices', 'bekijken')
    if (!actor) return NextResponse.json({ error: 'Je mag facturen niet bekijken.' }, { status: 403 })
    const id = req.nextUrl.searchParams.get('id') ?? ''
    if (!(await magItemZien(actor.userId, id))) return NextResponse.json({ error: 'Item niet gevonden' }, { status: 404 })
    const s = await creditStand(createAdminSupabaseClient(), id)
    return s ? NextResponse.json(s) : NextResponse.json({ error: 'Item niet gevonden' }, { status: 404 })
  } catch (e) { return NextResponse.json({ error: safeMessage(e, 'invoices.creditnota.GET') }, { status: 500 }) }
}

async function postHandler(req: NextRequest) {
  try {
    const actor = await magIk('invoices', 'goedkeuren')
    if (!actor) return NextResponse.json({ error: 'Je hebt geen recht om een creditnota te maken.' }, { status: 403 })
    const b = (await req.json().catch(() => ({}))) as { id?: unknown; bedragen?: unknown; reden?: unknown }
    const id = String(b.id ?? '')
    if (!(await magItemZien(actor.userId, id))) return NextResponse.json({ error: 'Item niet gevonden' }, { status: 404 })
    const bedragen = Array.isArray(b.bedragen) ? b.bedragen.map((x) => (typeof x === 'number' && Number.isFinite(x) ? x : x === null ? 0 : NaN)) : []
    const u = await maakCreditnota(createAdminSupabaseClient(), { id, bedragen, reden: String(b.reden ?? ''), door: { id: actor.userId, email: actor.email ?? null } })
    if (!u.ok) return NextResponse.json({ error: u.fout }, { status: u.status })
    await logAudit({
      action: 'invoice.creditnota', entityType: 'invoice', entityId: u.invoice_id, summary: `Creditnota op factuur ${u.nummer} gemaakt (€ ${u.bedrag_excl.toFixed(2)} excl. btw)`,
      actorUserId: actor.userId, actorEmail: actor.email, metadata: { factuur: id, bedrag_excl: u.bedrag_excl, reden: String(b.reden ?? '').slice(0, 300) }, ...requestMeta(req),
    }).catch(() => {})
    try { revalidatePath('/admin/invoices') } catch { /* */ }
    return NextResponse.json({ ok: true, id: u.id, invoice_id: u.invoice_id })
  } catch (e) { return NextResponse.json({ error: safeMessage(e, 'invoices.creditnota.POST') }, { status: 500 }) }
}
export const POST = metFactuurTaken(postHandler)
