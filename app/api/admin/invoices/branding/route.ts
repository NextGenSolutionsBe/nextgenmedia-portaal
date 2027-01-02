import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { safeMessage } from '@/lib/api-error'
import { logAudit, requestMeta } from '@/lib/audit'
import { geefFactuurVrij } from '@/lib/branding/server'
import { magRijZien } from '@/lib/bedrijven/afscherming-server'

export const dynamic = 'force-dynamic'

/**
 * POST { invoice_id }: een factuur die wacht op Opleveringen (branding) zelf
 * klaarzetten bij Te factureren: factuurdatum vandaag. Versturen blijft een
 * aparte, handmatige stap.
 */
export async function POST(req: NextRequest) {
  try {
    const actor = await magIk('invoices', 'aanpassen')
    if (!actor) return NextResponse.json({ error: 'Je mag facturen niet aanpassen.' }, { status: 403 })
    const b = await req.json().catch(() => ({})) as Record<string, unknown>
    const id = String(b.invoice_id ?? '')
    if (!(await magRijZien(actor.userId, 'invoices', id))) return NextResponse.json({ error: 'Factuur niet gevonden' }, { status: 404 })
    const ok = await geefFactuurVrij(createAdminSupabaseClient(), id, actor.email ?? null)
    if (!ok) return NextResponse.json({ error: 'Deze factuur wacht niet (meer).' }, { status: 409 })
    await logAudit({ action: 'invoice.vrijgegeven', entityType: 'invoice', entityId: id, summary: 'Wachtende brandingfactuur zelf klaargezet bij Te factureren', actorUserId: actor.userId, actorEmail: actor.email, ...requestMeta(req) }).catch(() => {})
    return NextResponse.json({ ok: true })
  } catch (e) { return NextResponse.json({ error: safeMessage(e, 'invoices.branding.POST') }, { status: 500 }) }
}
