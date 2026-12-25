import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { logAudit, requestMeta } from '@/lib/audit'
import { sjablonen, bewaarSjabloon, verwijderSjabloon } from '@/lib/offertes-server'
import { vastVoor, vanVast } from '@/lib/bedrijven/afscherming-server'
import { magIk } from '@/lib/instellingen/laden'
import { fout } from '../_fout'
import { magSjabloon } from '../_toegang'

export const dynamic = 'force-dynamic'

/**
 * Offertesjablonen: de achterliggende pdf's (offerte reel, website …).
 *  GET → alle sjablonen (ook uitgezette) · POST → nieuw of bijwerken ({ id? , naam, merk, dienst?, beschrijving?, pdf_pad?, pdf_naam?, actief? })
 *  DELETE ?id= → weg (verstuurde offertes houden hun eigen kopie).
 */
export async function GET() {
  try {
    const user = await requireStaff()
    if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const vast = await vastVoor(user.id)
    return NextResponse.json({ sjablonen: (await sjablonen(createAdminSupabaseClient(), true)).filter((s) => vanVast(vast, s.merk)) })
  } catch (e) { return fout(e, 'sjablonen.GET') }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireStaff()
    if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const b = await req.json().catch(() => ({}))
    // De route staat ook open voor Pipeline en Klanten (een offerte versturen); een sjabloon beheren hoort bij Offertes.
    if (!(await magIk('offertes', b.id ? 'aanpassen' : 'toevoegen'))) return NextResponse.json({ error: 'Je mag offertesjablonen niet aanpassen.' }, { status: 403 })
    if (typeof b.id === 'string' && !(await magSjabloon(user.id, b.id))) return NextResponse.json({ error: 'Sjabloon niet gevonden.' }, { status: 404 })
    const vast = await vastVoor(user.id)
    if (vast) b.merk = vast
    const s = await bewaarSjabloon(createAdminSupabaseClient(), b, user.email ?? null)
    const meta = requestMeta(req)
    await logAudit({ action: b.id ? 'offerte.sjabloon_gewijzigd' : 'offerte.sjabloon_aangemaakt', entityType: 'offerte_sjabloon', entityId: s.id, summary: `Offertesjabloon "${s.naam}"${b.pdf_pad ? ' (nieuwe pdf)' : ''}`, actorUserId: user.id, actorEmail: user.email ?? null, ip: meta.ip, userAgent: meta.userAgent })
    return NextResponse.json({ sjabloon: s })
  } catch (e) { return fout(e, 'sjablonen.POST') }
}

export async function DELETE(req: NextRequest) {
  try {
    const user = await requireStaff()
    if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    if (!(await magIk('offertes', 'verwijderen'))) return NextResponse.json({ error: 'Je mag offertesjablonen niet verwijderen.' }, { status: 403 })
    const id = req.nextUrl.searchParams.get('id') ?? ''
    if (!/^[0-9a-f-]{36}$/i.test(id) || !(await magSjabloon(user.id, id))) return NextResponse.json({ error: 'Sjabloon niet gevonden.' }, { status: 404 })
    await verwijderSjabloon(createAdminSupabaseClient(), id)
    await logAudit({ action: 'offerte.sjabloon_verwijderd', entityType: 'offerte_sjabloon', entityId: id, summary: 'Offertesjabloon verwijderd', actorUserId: user.id, actorEmail: user.email ?? null })
    return NextResponse.json({ ok: true })
  } catch (e) { return fout(e, 'sjablonen.DELETE') }
}
