import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { safeMessage } from '@/lib/api-error'
import { magItemZien } from '@/lib/facturatie/afscherming-server'
import { logAudit, requestMeta } from '@/lib/audit'
import { leesAdminIdentiteit } from '@/lib/admin-identiteit'
import { factuurMailVoorbereid, verstuurFactuurMail } from '@/lib/facturen/factuur-mail-server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * De factuur per mail (lib/facturen/factuur-mail*.ts), vanuit Factuur maken.
 * GET ?id=<item>&nummer=&merk= : het voorstel voor de MailComposer (aan, onderwerp, tekst, bijlagen).
 * POST { id, nummer, merk, to_email, subject, body, cta_text, verzend_sleutel }: versturen, enkel op een klik.
 * De mail heeft de pdf (en de xml als de factuur via Peppol ging), de knop "Bekijk factuur"
 * (persoonlijke link), de QR-code om te betalen en een linkje naar de algemene voorwaarden.
 * Geen enkele factuur wordt hier aangepast.
 */
export async function GET(req: NextRequest) {
  try {
    const persoon = await magIk('invoices', 'bekijken')
    if (!persoon) return NextResponse.json({ error: 'Je mag facturen niet bekijken.' }, { status: 403 })
    const s = req.nextUrl.searchParams
    if (!(await magItemZien(persoon.userId, s.get('id') ?? ''))) return NextResponse.json({ error: 'Item niet gevonden' }, { status: 404 })
    const ident = await leesAdminIdentiteit().catch(() => null)
    const r = await factuurMailVoorbereid(createAdminSupabaseClient(), { id: s.get('id') ?? '', nummer: s.get('nummer'), merk: s.get('merk'), naam: ident?.naam ?? null })
    return NextResponse.json(r.body, { status: r.status })
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e, 'invoices.mail.GET') }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    // Een open factuur mailen is ze uitreiken: hetzelfde recht als markeren als gefactureerd. Een verstuurde nog eens mailen niet.
    const [actor, uitreiken] = await Promise.all([magIk('invoices', 'aanpassen'), magIk('invoices', 'goedkeuren')])
    if (!actor) return NextResponse.json({ error: 'Je mag facturen niet versturen.' }, { status: 403 })
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    if (!(await magItemZien(actor.userId, String(b.id ?? '')))) return NextResponse.json({ error: 'Item niet gevonden' }, { status: 404 })
    const sleutel = typeof b.verzend_sleutel === 'string' && /^[0-9a-zA-Z-]{8,64}$/.test(b.verzend_sleutel) ? b.verzend_sleutel : null
    const r = await verstuurFactuurMail(createAdminSupabaseClient(), {
      id: String(b.id ?? ''), nummer: typeof b.nummer === 'string' ? b.nummer : null, merk: typeof b.merk === 'string' ? b.merk : null,
      aan: String(b.to_email ?? ''), onderwerp: String(b.subject ?? ''), tekst: String(b.body ?? ''), knop: String(b.cta_text ?? ''),
      sleutel, magUitreiken: !!uitreiken, door: { id: actor.userId, email: actor.email ?? null },
    })
    if (r.status === 200 && r.body.ok && !r.body.al_verstuurd) {
      await logAudit({
        action: 'invoice.mail', entityType: 'invoice', entityId: null,
        summary: `${r.body.credit ? 'Creditnota' : 'Factuur'} ${String(r.body.nummer ?? '')} per mail verstuurd naar ${String(b.to_email ?? '')}`,
        actorUserId: actor.userId, actorEmail: actor.email, metadata: { item: String(b.id ?? ''), nummer: r.body.nummer, xml: r.body.xml }, ...requestMeta(req),
      }).catch(() => {})
    }
    return NextResponse.json(r.body, { status: r.status })
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e, 'invoices.mail.POST') }, { status: 500 })
  }
}
