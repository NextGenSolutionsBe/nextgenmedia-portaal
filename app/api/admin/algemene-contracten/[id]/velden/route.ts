import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireAdmin } from '@/lib/supabase/server'
import { safeMessage } from '@/lib/api-error'
import { AcFout, laadContract, logEvent } from '@/lib/algemene-contracten/server'
import { bewaarVelden, laadVelden, VeldFout, zoekVelden } from '@/lib/algemene-contracten/velden-server'

export const dynamic = 'force-dynamic'
export const maxDuration = 90
const UUID = /^[0-9a-f-]{36}$/i

const fout = (e: unknown) => e instanceof AcFout || e instanceof VeldFout
  ? NextResponse.json({ error: e.message }, { status: e.status })
  : NextResponse.json({ error: safeMessage(e, 'algemene-contracten.velden') }, { status: 500 })

/** GET — de invulvelden van het contract en wat er al ingevuld is. Enkel zaakvoerders. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireAdmin())) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  const { id } = await params
  if (!UUID.test(id)) return NextResponse.json({ error: 'Ongeldig id' }, { status: 400 })
  try { return NextResponse.json(await laadVelden(createAdminSupabaseClient(), id), { headers: { 'Cache-Control': 'no-store' } }) } catch (e) { return fout(e) }
}

/**
 * POST { zoeken: true } — de AI zoekt de velden in de pdf en zet ze op de lijnen (enkel een voorstel om na te kijken).
 * Met `vanzelf: true` erbij (het scherm begon zelf te zoeken) blijft wat een collega intussen bewaarde.
 * POST { velden: [...], gezien: [...] }: de velden zoals je ze verplaatste, toevoegde of weghaalde (gezien = zoals het scherm ze toonde).
 * Wat al op de pdf staat, blijft altijd exact zoals het was.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireAdmin()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  const { id } = await params
  if (!UUID.test(id)) return NextResponse.json({ error: 'Ongeldig id' }, { status: 400 })
  try {
    const admin = createAdminSupabaseClient()
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const c = await laadContract(admin, id)
    if (c.gearchiveerd_op) return NextResponse.json({ error: 'Dit contract is gearchiveerd. Zet het eerst terug.' }, { status: 409 })
    if (b.zoeken === true) {
      const r = await zoekVelden(admin, c, b.vanzelf === true)
      await logEvent(admin, id, 'velden_gezocht', user.email ?? null, { aantal: r.velden.length })
      return NextResponse.json({ ok: true, ...r })
    }
    if (Array.isArray(b.velden)) return NextResponse.json({ ok: true, velden: await bewaarVelden(admin, id, c.paginas ?? 1, b.velden, b.gezien) })
    return NextResponse.json({ error: 'Niets te doen.' }, { status: 400 })
  } catch (e) { return fout(e) }
}
