import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { magKlantKoppelen, vastVoor } from '@/lib/bedrijven/afscherming-server'
import { kantVanMail } from '@/lib/opdrachten-koppelen'
import { logAudit, requestMeta } from '@/lib/audit'
import { safeMessage } from '@/lib/api-error'
import { MailProjectFout, mailProjectenLijst, maakKaartUitMail, zetMailProject } from '@/lib/mail-opvolging/projecten-server'

export const dynamic = 'force-dynamic'
const UUID = /^[0-9a-f-]{36}$/i
const KLANT_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/**
 * Nieuwe projecten uit de mail (Command Center).
 *  GET → open voorstellen en de beslissingen van de laatste weken.
 *  POST { actie: 'ja', id, titel, klant?, client_id?, diensten, merk, verantwoordelijke } → projectkaart in Opvolging.
 *  POST { actie: 'nee' | 'terug', id } → geen nieuw project, of een nee terugzetten.
 * Zelfde rechten als Projecten (module opdrachten).
 */
export async function GET() {
  try {
    const p = await magIk('opdrachten', 'bekijken')
    if (!p) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const [lijst, vast] = await Promise.all([mailProjectenLijst(createAdminSupabaseClient()), p.isAdmin ? null : vastVoor(p.userId)])
    // Vast aan één bedrijf (2 dec 2026): enkel wat in de mailbox van dat bedrijf binnenkwam.
    const projecten = vast ? lijst.filter((x) => (/nextgensolutions/i.test(x.merk) ? 'nextgensolutions' : 'nextgenmedia') === vast) : lijst
    return NextResponse.json({ projecten })
  } catch (e) { return NextResponse.json({ error: safeMessage(e) }, { status: 400 }) }
}

/** Vast aan één bedrijf: ook beslissen enkel over een voorstel van dat bedrijf, zoals in de lijst. Null = geen vast bedrijf. */
async function nakijken(admin: ReturnType<typeof createAdminSupabaseClient>, p: { userId: string; isAdmin: boolean }, id: string) {
  const vast = p.isAdmin ? null : await vastVoor(p.userId)
  if (!vast) return null
  const { data, error } = await admin.from('mail_projecten').select('mailbox, diensten, client_id').eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  const r = data as { mailbox: string | null; diensten: string[] | null; client_id: string | null } | null
  if (!r || kantVanMail(r.mailbox, r.diensten) !== vast) throw new MailProjectFout('Voorstel niet gevonden.', 404)
  return { vast, clientId: r.client_id }
}

export async function POST(req: NextRequest) {
  try {
    const b = await req.json().catch(() => ({})) as Record<string, unknown>
    const id = typeof b.id === 'string' && UUID.test(b.id) ? b.id : null
    if (!id) return NextResponse.json({ error: 'Ongeldige vraag.' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    if (b.actie === 'ja') {
      const p = await magIk('opdrachten', 'toevoegen')
      if (!p) return NextResponse.json({ error: 'Je mag geen projecten toevoegen.' }, { status: 403 })
      const eigen = await nakijken(admin, p, id)
      if (eigen) {
        // De databank aanvaardt een id ook met hoofdletters of andere streepjes, de controle op bedrijf niet: eerst één schrijfwijze.
        if (typeof b.client_id === 'string' && b.client_id) {
          b.client_id = b.client_id.trim().toLowerCase()
          if (!KLANT_ID.test(b.client_id as string)) return NextResponse.json({ error: 'Die klant bestaat niet.' }, { status: 400 })
        }
        // De klant uit de mail zelf mag altijd; een andere klant enkel als hij die mag koppelen.
        if (typeof b.client_id === 'string' && b.client_id !== eigen.clientId && !(await magKlantKoppelen(p.userId, b.client_id))) return NextResponse.json({ error: 'Deze klant hoort bij het andere bedrijf. Vraag het aan een zaakvoerder.' }, { status: 403 })
        b.merk = eigen.vast
      }
      const { opdrachtId, dealId } = await maakKaartUitMail(admin, id, b, { email: p.email ?? null, naam: p.naam ?? null })
      if (dealId) await logAudit({ action: 'ngs.nieuw', entityType: 'ngs_deal', entityId: dealId, summary: `Deal uit de mail: ${String(b.titel ?? '').slice(0, 120)}`, actorUserId: p.userId, actorEmail: p.email, ...requestMeta(req) })
      else await logAudit({ action: 'opdracht.create', entityType: 'opdracht', entityId: opdrachtId, summary: `Projectkaart uit de mail: ${String(b.titel ?? '').slice(0, 120)}`, actorUserId: p.userId, actorEmail: p.email, ...requestMeta(req) })
      try { revalidatePath('/admin') } catch { }
      return NextResponse.json({ ok: true, opdrachtId, dealId: dealId ?? null })
    }
    if (b.actie === 'nee' || b.actie === 'terug') {
      const p = await magIk('opdrachten', 'aanpassen')
      if (!p) return NextResponse.json({ error: 'Je mag dit niet aanpassen.' }, { status: 403 })
      await nakijken(admin, p, id)
      await zetMailProject(admin, id, b.actie === 'nee' ? 'nee' : 'voorstel', p.naam ?? p.email ?? null)
      try { revalidatePath('/admin') } catch { }
      return NextResponse.json({ ok: true })
    }
    return NextResponse.json({ error: 'Onbekende actie.' }, { status: 400 })
  } catch (e) {
    if (e instanceof MailProjectFout) return NextResponse.json({ error: e.publiek }, { status: e.status })
    return NextResponse.json({ error: safeMessage(e) }, { status: 400 })
  }
}
