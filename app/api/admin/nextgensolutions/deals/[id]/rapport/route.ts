import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { safeMessage } from '@/lib/api-error'
import { logAudit, requestMeta } from '@/lib/audit'
import { leesAdminIdentiteit } from '@/lib/admin-identiteit'
import { RapportLinkFout, rapportMailVoorstel, verstuurRapportMail } from '@/lib/ngs/rapport-link-server'
import { auditControle } from '@/lib/team/nakijken-server'

export const dynamic = 'force-dynamic'

/**
 * Het auditrapport naar de klant (werking versie 3, fase 5). Toegang: module
 * nextgensolutions (middleware) en actief teamlid.
 *  GET  → het voorstel voor de mail (enkel een voorstel)
 *  POST → versturen vanuit de MailComposer (na voorbeeld en klik): een nieuwe
 *         persoonlijke link per mail; in het E-mail Center zonder de link.
 */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const user = await requireStaff()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const ident = await leesAdminIdentiteit().catch(() => null)
    return NextResponse.json(await rapportMailVoorstel(createAdminSupabaseClient(), params.id, ident?.naam ?? null), { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    if (e instanceof RapportLinkFout) return NextResponse.json({ error: e.message }, { status: e.status })
    return NextResponse.json({ error: safeMessage(e, 'ngs-rapport-mail.GET') }, { status: 500 })
  }
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const user = await requireStaff()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const ident = await leesAdminIdentiteit().catch(() => null)
    // De eerste keren nakijken (versie 3, fase 4): wie nog nagekeken wordt, verstuurt het rapport niet zelf.
    const controle = await auditControle(createAdminSupabaseClient(), user.id, params.id)
    if (controle) return NextResponse.json(controle.body, { status: controle.status })
    const r = await verstuurRapportMail(createAdminSupabaseClient(), params.id, b, { userId: user.id, email: user.email ?? null, naam: ident?.naam ?? null })
    if (!r.al_verstuurd) {
      const meta = requestMeta(req)
      await logAudit({ action: 'ngs.rapport.mail', entityType: 'ngs_deal', entityId: params.id, summary: `Auditrapport gestuurd naar ${String(b.to_email ?? '')}`.slice(0, 300), actorUserId: user.id, actorEmail: user.email ?? null, ip: meta.ip, userAgent: meta.userAgent })
    }
    return NextResponse.json(r)
  } catch (e) {
    if (e instanceof RapportLinkFout) return NextResponse.json({ error: e.message }, { status: e.status })
    return NextResponse.json({ error: safeMessage(e, 'ngs-rapport-mail.POST') }, { status: 500 })
  }
}
