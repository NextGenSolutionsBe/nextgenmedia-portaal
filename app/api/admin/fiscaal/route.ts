import { NextRequest, NextResponse } from 'next/server'
import { safeMessage } from '@/lib/api-error'
import { createAdminSupabaseClient, requireAdmin } from '@/lib/supabase/server'
import { logAudit, requestMeta } from '@/lib/audit'
import { leesAdminIdentiteit } from '@/lib/admin-identiteit'
import {
  FiscaalFout, actueleSleutels, alleTaken, bewaarInstellingen, leesFiscaal, personenNamen, registreerGebeurtenis, synchroniseer,
  synchroniseerAlsNodig, wijzigTaak, zetHerhaling,
} from '@/lib/fiscaal/server'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const UUID = /^[0-9a-f-]{36}$/i

/**
 * Boekhouding & Fiscaal (enkel zaakvoerders). GET = alle fiscale taken, de
 * instellingen en wie verantwoordelijk kan zijn (na een synchronisatie als die
 * langer dan een uur geleden is). POST = een taak aanpassen, activeren, een
 * gebeurtenis registreren (UBO-wijziging, Dimona, dividend), de herhaling van
 * een reeks stoppen of hervatten, de instellingen bewaren of nu synchroniseren.
 */
export async function GET() {
  const ik = await requireAdmin()
  if (!ik) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  const admin = createAdminSupabaseClient()
  try {
    await synchroniseerAlsNodig(admin, 60).catch((e) => console.error('[fiscaal:sync]', e))
    const [taken, instellingen, personen, actueel] = await Promise.all([alleTaken(admin), leesFiscaal(admin), personenNamen(admin), actueleSleutels(admin)])
    return NextResponse.json({ taken, instellingen, personen, actueel }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e) }, { status: 400 })
  }
}

export async function POST(req: NextRequest) {
  const ik = await requireAdmin()
  if (!ik) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  const admin = createAdminSupabaseClient()
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const actie = String(b.actie ?? '')
  const door = ((await leesAdminIdentiteit().catch(() => null))?.naam || ik.email || 'Zaakvoerder').slice(0, 120)
  const meta = requestMeta(req)
  try {
    if (actie === 'taak.wijzig') {
      if (typeof b.id !== 'string' || !UUID.test(b.id)) throw new FiscaalFout('Onbekende taak.')
      const velden = (b.velden && typeof b.velden === 'object' ? b.velden : {}) as Record<string, unknown>
      const taak = await wijzigTaak(admin, b.id, { ...velden, versie: b.versie }, door)
      await logAudit({ action: 'fiscaal.taak_gewijzigd', entityType: 'fiscale_taak', entityId: b.id, actorUserId: ik.id, actorEmail: ik.email ?? null, actorRole: 'admin', metadata: { velden: Object.keys(velden) }, ...meta }).catch(() => null)
      return NextResponse.json({ ok: true, taak })
    }
    if (actie === 'gebeurtenis') {
      const aantal = await registreerGebeurtenis(admin, b, door)
      await logAudit({ action: 'fiscaal.gebeurtenis', entityType: 'fiscale_taak', entityId: null, actorUserId: ik.id, actorEmail: ik.email ?? null, actorRole: 'admin', metadata: { soort: b.soort, datum: b.datum }, ...meta }).catch(() => null)
      return NextResponse.json({ ok: true, aantal })
    }
    if (actie === 'herhaling') {
      await zetHerhaling(admin, String(b.serie ?? ''), b.aan === true)
      return NextResponse.json({ ok: true })
    }
    if (actie === 'instellingen') {
      const instellingen = await bewaarInstellingen(admin, b.instellingen, b.gezien)
      await logAudit({ action: 'fiscaal.instellingen', entityType: 'app_settings', entityId: 'fiscaal', actorUserId: ik.id, actorEmail: ik.email ?? null, actorRole: 'admin', ...meta }).catch(() => null)
      return NextResponse.json({ ok: true, instellingen })
    }
    if (actie === 'sync') return NextResponse.json({ ok: true, ...(await synchroniseer(admin)) })
    return NextResponse.json({ error: 'Onbekende actie' }, { status: 400 })
  } catch (e) {
    const fout = e instanceof FiscaalFout ? e.message : safeMessage(e)
    return NextResponse.json({ error: fout }, { status: e instanceof FiscaalFout && /intussen/.test(fout) ? 409 : 400 })
  }
}
