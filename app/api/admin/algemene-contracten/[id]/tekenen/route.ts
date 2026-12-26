import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireAdmin } from '@/lib/supabase/server'
import { safeMessage } from '@/lib/api-error'
import { requestMeta } from '@/lib/audit'
import { leesProfiel } from '@/lib/account-server'
import { AcFout, tekenOns } from '@/lib/algemene-contracten/server'
import { bewaakVelden, bewaarStandaardplaats, laadVelden, VeldFout } from '@/lib/algemene-contracten/velden-server'
import { metAkkoordTaken } from '@/lib/agenda/akkoord-taken-server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** POST { handtekening (PNG data-URL), zone, partij_zone? (of partij_standaard?: enkel als er nog geen gekozen is), velden?, veld_defs?, gezien? (de velden zoals het scherm ze toonde) }: een zaakvoerder tekent namens NextGenMedia. */
async function postMetAkkoord(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireAdmin()
  if (!user) return NextResponse.json({ error: 'Enkel een zaakvoerder kan namens NextGenMedia tekenen.' }, { status: 403 })
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Ongeldig id' }, { status: 400 })
  try {
    const profiel = await leesProfiel(user).catch(() => null)
    const naam = (profiel ? `${profiel.voornaam} ${profiel.achternaam}`.trim() : '') || (user.email ?? '').split('@')[0]
    const m = requestMeta(req), admin = createAdminSupabaseClient()
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    // Wie bij het tekenen ook de velden aanpaste, haalt nooit weg wat een collega er intussen bij zette.
    if (b.veld_defs && b.gezien !== undefined) bewaakVelden((await laadVelden(admin, id)).velden, b.gezien)
    await bewaarStandaardplaats(admin, id, b.partij_standaard)
    const r = await tekenOns(admin, id, b, { userId: user.id, email: user.email ?? null, naam, ip: m.ip, ua: m.userAgent })
    return NextResponse.json({ ok: true, ...r })
  } catch (e) {
    return e instanceof AcFout || e instanceof VeldFout ? NextResponse.json({ error: e.message }, { status: e.status }) : NextResponse.json({ error: safeMessage(e, 'algemene-contracten.tekenen') }, { status: 500 })
  }
}

// Akkoorden en handtekeningen → Agenda: na een geslaagde wijziging volgt de taak in de agenda (lib/agenda/akkoord-taken-server.ts).
export const POST = metAkkoordTaken(['bibliotheek'], postMetAkkoord)
