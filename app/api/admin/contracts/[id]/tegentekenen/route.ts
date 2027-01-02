import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { safeMessage } from '@/lib/api-error'
import { createAdminSupabaseClient, requireAdmin } from '@/lib/supabase/server'
import { logAudit, requestMeta } from '@/lib/audit'
import { waitUntil } from '@vercel/functions'
import { leesProfiel } from '@/lib/account-server'
import { TegentekenFout, naTegentekenen, tegenteken } from '@/lib/contracten/tegenhandtekening-server'
import { metAkkoordTaken } from '@/lib/agenda/akkoord-taken-server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * POST { handtekening (PNG data-URL), zone { page, x, y, w, h }, document_versie (de pdf op het scherm), velden? { label: waarde }, veld_defs? [onze velden] }
 * Een zaakvoerder (admin) tekent het contract namens NextGenMedia, na de klant.
 * Naam (uit het account) en datum en uur (het moment van tekenen) vult de server zelf in.
 */
async function postMetAkkoord(req: NextRequest, { params }: { params: { id: string } }) {
  const ik = await requireAdmin()
  if (!ik) return NextResponse.json({ error: 'Enkel een zaakvoerder kan namens NextGenMedia tekenen.' }, { status: 403 })
  if (!UUID.test(params.id)) return NextResponse.json({ error: 'Ongeldig contract.' }, { status: 400 })
  try {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const meta = requestMeta(req)
    const admin = createAdminSupabaseClient()
    const profiel = await leesProfiel(ik).catch(() => null)
    const naam = (profiel ? `${profiel.voornaam} ${profiel.achternaam}`.trim() : '') || (ik.email ?? '').split('@')[0]
    const uit = await tegenteken(admin, params.id, {
      handtekening: b.handtekening, zone: b.zone, documentVersie: b.document_versie, naam, velden: b.velden, veldDefs: b.veld_defs,
      door: { userId: ik.id, email: ik.email ?? null }, ip: meta.ip, ua: meta.userAgent,
    })
    // Archief, certificaat, Legal, notitie en ClickUp op de achtergrond: zo kan je meteen door naar het volgende contract.
    waitUntil(naTegentekenen(admin, params.id, { userId: ik.id, email: ik.email ?? null, naam }).catch((e) => console.error('[tegentekenen] na het tekenen:', e instanceof Error ? e.message : e)))
    await logAudit({
      action: 'contract.tegengetekend', entityType: 'contract', entityId: params.id,
      summary: `Contract ondertekend namens NextGenMedia door ${naam}`,
      actorUserId: ik.id, actorEmail: ik.email ?? null, actorRole: 'admin', ip: meta.ip, userAgent: meta.userAgent,
    })
    try {
      revalidatePath('/admin/contracts'); revalidatePath(`/admin/contracts/${params.id}`)
      revalidatePath('/portal/contracts'); revalidatePath('/portal'); revalidatePath('/admin')
    } catch { }
    return NextResponse.json({ ok: true, ...uit })
  } catch (e) {
    if (e instanceof TegentekenFout) return NextResponse.json({ error: e.message }, { status: e.status })
    return NextResponse.json({ error: safeMessage(e, 'Tekenen mislukt') }, { status: 500 })
  }
}

// Akkoorden en handtekeningen → Agenda: na een geslaagde wijziging volgt de taak in de agenda (lib/agenda/akkoord-taken-server.ts).
export const POST = metAkkoordTaken(['tegentekenen'], postMetAkkoord)
