import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { safeMessage } from '@/lib/api-error'
import { logAudit, requestMeta } from '@/lib/audit'
import { leesAdminIdentiteit } from '@/lib/admin-identiteit'
import { magRijZien, vastVoor } from '@/lib/bedrijven/afscherming-server'
import { rijVanVast } from '@/lib/bedrijven/afscherming'
import { doorgevenAanSolutions, onbetaaldeFacturen, KlantFout } from '@/lib/klanten/v3-server'

export const dynamic = 'force-dynamic'

/**
 * Onbetaalde facturen (werking versie 3, fase 8). Module Facturen (middleware).
 *  GET  →  de onbetaalde facturen (na de betaaltermijn)
 *  POST { invoice_id }  →  Doorgeven aan Solutions: een taak in de Agenda bij de verantwoordelijke van Solutions.
 * Nooit een mail, en de app stopt nooit werk.
 */
export async function GET() {
  const user = await requireStaff()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const [facturen, vast] = await Promise.all([onbetaaldeFacturen(createAdminSupabaseClient()), vastVoor(user.id)])
    return NextResponse.json({ facturen: facturen.filter((f) => rijVanVast(vast, user.id, { bedrijf: f.bedrijf })) })
  }
  catch (e) { return NextResponse.json({ error: safeMessage(e) }, { status: 500 }) }
}

export async function POST(req: NextRequest) {
  const user = await requireStaff()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  const b = (await req.json().catch(() => ({}))) as { invoice_id?: string }
  if (!/^[0-9a-f-]{36}$/i.test(b.invoice_id ?? '')) return NextResponse.json({ error: 'Ongeldige factuur' }, { status: 400 })
  if (!(await magRijZien(user.id, 'invoices', b.invoice_id))) return NextResponse.json({ error: 'Factuur niet gevonden' }, { status: 404 })
  try {
    const ident = await leesAdminIdentiteit().catch(() => null)
    const r = await doorgevenAanSolutions(createAdminSupabaseClient(), b.invoice_id!, { naam: ident?.naam ?? null, email: user.email ?? null })
    const meta = requestMeta(req)
    await logAudit({ action: 'factuur.doorgegeven', entityType: 'invoice', entityId: b.invoice_id!, summary: 'Onbetaalde factuur doorgegeven aan Solutions', actorUserId: user.id, actorEmail: user.email ?? null, ip: meta.ip, userAgent: meta.userAgent })
    return NextResponse.json({ ok: true, ...r })
  } catch (e) {
    if (e instanceof KlantFout) return NextResponse.json({ error: e.message }, { status: e.status })
    return NextResponse.json({ error: safeMessage(e) }, { status: 500 })
  }
}
