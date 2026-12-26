import { NextRequest, NextResponse } from 'next/server'
import { lijstWeergave } from '@/lib/bedrijven/weergave'
import { pastBijFilter } from '@/lib/bedrijven/model'
import { rijVanVast } from '@/lib/bedrijven/afscherming'
import { vastVoor, vanVast } from '@/lib/bedrijven/afscherming-server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { logAudit, requestMeta } from '@/lib/audit'
import { maakOfferte, offertesLijst, sjablonen, publiekeLink } from '@/lib/offertes-server'
import { fout } from './_fout'
import { controleerInvoer } from './_toegang'

export const dynamic = 'force-dynamic'

/**
 * Offertes.
 *  GET                       → alle offertes (?opdracht_id= of ?client_id= voor één project of klant)
 *  GET ?sjablonen=1          → de actieve sjablonen (voor "Stuur offerte")
 *  POST                      → nieuwe offerte (concept): { titel, bedrag_excl?, geldig_tot?, merk, sjabloon_id | eigen_pad, client_id | klant_naam, opdracht_id? }
 * Versturen gebeurt daarna via de MailComposer (/api/admin/offertes/<id>/send-mail).
 * Toegang: module Offertes, Projecten of Klanten (middleware) + teamlid.
 */
export async function GET(req: NextRequest) {
  try {
    const user = await requireStaff()
    if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const admin = createAdminSupabaseClient()
    const sp = req.nextUrl.searchParams
    const vast = await vastVoor(user.id)
    if (sp.get('sjablonen') === '1') return NextResponse.json({ sjablonen: (await sjablonen(admin)).filter((s) => vanVast(vast, s.merk)) })
    const lijst = await offertesLijst(admin, { opdracht_id: sp.get('opdracht_id') ?? undefined, client_id: sp.get('client_id') ?? undefined })
    // De lijst volgt de weergave Alles / Media / Solutions (bij een project of klant: alles van dat project).
    const opBedrijf = !sp.get('opdracht_id') && !sp.get('client_id')
    // Standaard de weergave; ?bedrijf=alle toont alle bedrijven. Wie aan één bedrijf vastzit, ziet altijd enkel dat bedrijf, ook bij een project of klant.
    const weergave = opBedrijf ? (await lijstWeergave(user.id, sp.get('bedrijf'))).filter : 'alles'
    const zichtbaar = lijst.filter((o) => rijVanVast(vast, user.id, o) && pastBijFilter(weergave, (o as { bedrijf?: string | null; merk?: string | null }).bedrijf ?? (o as { merk?: string | null }).merk ?? null))
    return NextResponse.json({ offertes: zichtbaar.map((o) => ({ ...o, link: publiekeLink(o) })) })
  } catch (e) { return fout(e, 'offertes.GET') }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireStaff()
    if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const b = await req.json().catch(() => ({}))
    const mis = await controleerInvoer(user.id, b)
    if (mis) return mis
    const admin = createAdminSupabaseClient()
    const o = await maakOfferte(admin, b, { userId: user.id, email: user.email ?? null })
    const meta = requestMeta(req)
    await logAudit({ action: 'offerte.aangemaakt', entityType: 'offerte', entityId: o.id, summary: `Offerte "${o.titel}" voor ${o.klant_naam ?? '?'} (concept)`, actorUserId: user.id, actorEmail: user.email ?? null, ip: meta.ip, userAgent: meta.userAgent })
    return NextResponse.json({ offerte: { ...o, link: publiekeLink(o) } })
  } catch (e) { return fout(e, 'offertes.POST') }
}
