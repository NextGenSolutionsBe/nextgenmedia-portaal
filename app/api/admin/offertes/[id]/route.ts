import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { logAudit, requestMeta } from '@/lib/audit'
import { magIk } from '@/lib/instellingen/laden'
import { leesOfferte, trekIn, verwijderOfferte, publiekeLink, markeerAanvaard } from '@/lib/offertes-server'
import { naOfferteAkkoord } from '@/lib/opdrachten-offertes'
import { lijstOfFout } from '@/lib/leesfout'
import { waitUntil } from '@vercel/functions'
import { fout } from '../_fout'
import { magOfferte, nietGevonden } from '../_toegang'

export const dynamic = 'force-dynamic'

/** Eén offerte: GET (met tijdlijn), PATCH { actie: 'intrekken' }, DELETE (volledig verwijderen, elke status; recht offertes/verwijderen). */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireStaff()
    if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const { id } = await params
    if (!(await magOfferte(user.id, id))) return nietGevonden()
    const admin = createAdminSupabaseClient()
    const o = await leesOfferte(admin, id)
    if (!o) return nietGevonden()
    const events = await lijstOfFout(admin.from('offerte_events').select('soort, meta, created_at').eq('offerte_id', id).order('created_at', { ascending: false }).limit(50))
    return NextResponse.json({ offerte: { ...o, link: publiekeLink(o) }, events })
  } catch (e) { return fout(e, 'offerte.GET') }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireStaff()
    if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const { id } = await params
    if (!(await magOfferte(user.id, id))) return nietGevonden()
    const b = await req.json().catch(() => ({})) as { actie?: unknown; via?: unknown; bestelbon?: unknown; notitie?: unknown }
    if (b.actie === 'aanvaard') {
      // De klant aanvaardde buiten de app (mail, papier of bestelbon).
      const persoon = await magIk('offertes', 'aanpassen')
      if (!persoon) return NextResponse.json({ error: 'Je mag offertes niet aanpassen.' }, { status: 403 })
      const admin = createAdminSupabaseClient()
      const o = await markeerAanvaard(admin, id, { via: b.via, bestelbon: b.bestelbon, notitie: b.notitie }, { naam: persoon.naam ?? null, email: persoon.email ?? null })
      if (o.status === 'geaccepteerd') waitUntil(naOfferteAkkoord(admin, o.id).catch((e) => console.warn('[offertes] na akkoord mislukt:', e instanceof Error ? e.message : e)))
      await logAudit({ action: 'offerte.aanvaard_manueel', entityType: 'offerte', entityId: id, summary: `Offerte "${o.titel}" op aanvaard gezet (${String(b.via)}${b.bestelbon ? `, bestelbon ${String(b.bestelbon)}` : ''})`, actorUserId: persoon.userId, actorEmail: persoon.email, ...requestMeta(req) })
      return NextResponse.json({ ok: true })
    }
    if (b.actie !== 'intrekken') return NextResponse.json({ error: 'Onbekende actie.' }, { status: 400 })
    if (!(await magIk('offertes', 'aanpassen'))) return NextResponse.json({ error: 'Je mag offertes niet aanpassen.' }, { status: 403 })
    await trekIn(createAdminSupabaseClient(), id, user.email ?? null)
    await logAudit({ action: 'offerte.ingetrokken', entityType: 'offerte', entityId: id, summary: 'Offerte ingetrokken', actorUserId: user.id, actorEmail: user.email ?? null })
    return NextResponse.json({ ok: true })
  } catch (e) { return fout(e, 'offerte.PATCH') }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const persoon = await magIk('offertes', 'verwijderen')
    if (!persoon) return NextResponse.json({ error: 'Je mag offertes niet verwijderen.' }, { status: 403 })
    const { id } = await params
    if (!(await magOfferte(persoon.userId, id))) return nietGevonden()
    const r = await verwijderOfferte(createAdminSupabaseClient(), id, persoon.naam ?? persoon.email ?? null)
    await logAudit({ action: 'offerte.verwijderd', entityType: 'offerte', entityId: id, summary: `Offerte "${r.titel}"${r.klant ? ` (${r.klant})` : ''} verwijderd, status was ${r.status}`, actorUserId: persoon.userId, actorEmail: persoon.email, ...requestMeta(req) })
    return NextResponse.json({ ok: true })
  } catch (e) { return fout(e, 'offerte.DELETE') }
}
