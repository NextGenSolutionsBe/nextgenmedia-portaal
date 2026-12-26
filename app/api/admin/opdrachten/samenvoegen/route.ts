import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { magKaartZien } from '@/lib/bedrijven/afscherming-server'
import { magIk } from '@/lib/instellingen/laden'
import { safeMessage } from '@/lib/api-error'
import { leesAdminIdentiteit } from '@/lib/admin-identiteit'
import { logAudit, requestMeta } from '@/lib/audit'
import { voegKaartenSamen } from '@/lib/opdrachten-dubbel-server'

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * POST { a, b } — twee dubbele kaarten samenvoegen (23 dec 2026). De kaart met het
 * contract (of de deal, of die het verst staat) blijft; al de rest verhuist mee. De
 * lege kaart verdwijnt pas als alles verhuisd is; haar gegevens staan in het logboek.
 */
export async function POST(req: NextRequest) {
  const ik = await requireStaff()
  if (!ik) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  if (!(await magIk('opdrachten', 'aanpassen'))) return NextResponse.json({ error: 'Je mag kaarten in de Pipeline niet aanpassen.' }, { status: 403 })
  try {
    const b = (await req.json().catch(() => ({}))) as { a?: unknown; b?: unknown }
    const a = typeof b.a === 'string' && UUID.test(b.a) ? b.a : null
    const c = typeof b.b === 'string' && UUID.test(b.b) ? b.b : null
    if (!a || !c) return NextResponse.json({ error: 'Ongeldige vraag.' }, { status: 400 })
    if (!(await magKaartZien(ik.id, a)) || !(await magKaartZien(ik.id, c))) return NextResponse.json({ error: 'Kaart niet gevonden.' }, { status: 404 })

    const admin = createAdminSupabaseClient()
    const ident = await leesAdminIdentiteit().catch(() => null)
    const uit = await voegKaartenSamen(admin, a, c, { id: ik.id, email: ik.email ?? null, naam: ident?.naam || null })
    if (!uit.ok) return NextResponse.json({ error: uit.reden }, { status: uit.status })

    const meta = requestMeta(req)
    await logAudit({
      action: 'opdracht.samengevoegd', entityType: 'opdracht', entityId: uit.blijft.id,
      summary: `Kaart "${String(uit.weg.titel ?? '')}" samengevoegd met "${uit.blijft.titel}"`,
      actorUserId: ik.id, actorEmail: ik.email ?? null, actorRole: 'admin',
      metadata: { weg: uit.weg },
      ip: meta.ip, userAgent: meta.userAgent,
    })
    return NextResponse.json({ ok: true, blijft: uit.blijft })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
