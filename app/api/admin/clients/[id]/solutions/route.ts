import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { vastVoor, magKlantZien } from '@/lib/bedrijven/afscherming-server'
import { logAudit, requestMeta } from '@/lib/audit'
import { safeMessage } from '@/lib/api-error'
import { ngsDienstenVan, zetNgsDiensten, urenProjectenVan } from '@/lib/klanten/solutions-server'
import { NGS_DIENSTEN } from '@/lib/klanten/solutions'

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f-]{36}$/i

/**
 * Klant van NextGenSolutions (13 dec 2026): wat de klant afneemt (AI software op
 * maat, Opleiding). Lezen met klanten of NextGenSolutions bekijken; aanpassen met
 * klanten aanpassen. Wie aan Media vastzit, niet; wie aan Solutions vastzit enkel
 * voor zijn klanten.
 */
async function toegang(id: string, actie: 'bekijken' | 'aanpassen') {
  const p = actie === 'aanpassen' ? await magIk('clients', 'aanpassen') : (await magIk('clients', 'bekijken')) ?? (await magIk('nextgensolutions', 'bekijken'))
  if (!p) return null
  const vast = await vastVoor(p.userId)
  if (vast === 'nextgenmedia') return null
  if (vast && !(await magKlantZien(p.userId, id))) return null
  return p
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Onbekende klant' }, { status: 400 })
    if (!(await toegang(id, 'bekijken'))) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const admin = createAdminSupabaseClient()
    const [diensten, projecten, kanAanpassen] = await Promise.all([
      ngsDienstenVan(admin, id),
      urenProjectenVan(admin, id).catch(() => []),
      toegang(id, 'aanpassen').then((p) => !!p),
    ])
    return NextResponse.json({ diensten, keuzes: NGS_DIENSTEN, urenProjecten: projecten.map((p) => ({ id: p.id, titel: p.titel })), kanAanpassen }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e) }, { status: 500 })
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Onbekende klant' }, { status: 400 })
    const p = await toegang(id, 'aanpassen')
    if (!p) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const b = (await req.json().catch(() => ({}))) as { diensten?: unknown; dienst?: unknown; aan?: unknown }
    const admin = createAdminSupabaseClient()
    // Eén dienst aan of uit, op wat er nu staat: wat een collega intussen aanduidde, blijft.
    const keuze = typeof b.dienst === 'string' ? [...(await ngsDienstenVan(admin, id)).filter((d) => d !== b.dienst), ...(b.aan === true ? [b.dienst] : [])] : b.diensten
    const diensten = await zetNgsDiensten(admin, id, keuze)
    const namen = NGS_DIENSTEN.filter((d) => diensten.includes(d.key)).map((d) => d.label)
    await logAudit({ action: 'client.ngs_diensten', entityType: 'client', entityId: id, summary: namen.length ? `NextGenSolutions: ${namen.join(', ')}` : 'Geen klant meer van NextGenSolutions', actorUserId: p.userId, actorEmail: p.email, ...requestMeta(req) })
    return NextResponse.json({ ok: true, diensten })
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e) }, { status: 400 })
  }
}
