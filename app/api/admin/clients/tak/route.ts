import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { safeMessage } from '@/lib/api-error'
import { logAudit, requestMeta } from '@/lib/audit'
import { leesAdminIdentiteit, vasteNaam } from '@/lib/admin-identiteit'
import { magKlantZien } from '@/lib/bedrijven/afscherming-server'
import { gunsten, geefGunst, stops, stopRechten, stopKlant, stopTerugzetten, werking, KlantFout } from '@/lib/klanten/v3-server'

export const dynamic = 'force-dynamic'
const UUID = /^[0-9a-f-]{36}$/i

/**
 * Gunsten en een klant stoppen per tak (werking versie 3, fase 8). Module Klanten (middleware).
 *  GET ?client_id=  →  gunsten, stops, wie mag stoppen
 *  POST { actie: 'gunst' | 'stop' | 'terugzetten', client_id, ... }
 */
export async function GET(req: NextRequest) {
  const user = await requireStaff()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  const clientId = req.nextUrl.searchParams.get('client_id') ?? ''
  if (!UUID.test(clientId)) return NextResponse.json({ error: 'Ongeldige klant' }, { status: 400 })
  try {
    if (!(await magKlantZien(user.id, clientId))) return NextResponse.json({ error: 'Klant niet gevonden' }, { status: 404 })
    const admin = createAdminSupabaseClient()
    const ik = await leesAdminIdentiteit().catch(() => null)
    const [g, s, rechten, w] = await Promise.all([gunsten(admin, clientId), stops(admin, clientId), vasteNaam(ik).then((naam) => stopRechten(admin, naam)), werking(admin)])
    return NextResponse.json({ gunsten: g, stops: s, rechten, gunsten_per_kwartaal: w.klanten.gunsten_per_kwartaal })
  } catch (e) { return NextResponse.json({ error: safeMessage(e) }, { status: 500 }) }
}

export async function POST(req: NextRequest) {
  const user = await requireStaff()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const clientId = String(b.client_id ?? '')
  if (!UUID.test(clientId)) return NextResponse.json({ error: 'Ongeldige klant' }, { status: 400 })
  try {
    if (!(await magKlantZien(user.id, clientId))) return NextResponse.json({ error: 'Klant niet gevonden' }, { status: 404 })
    const admin = createAdminSupabaseClient()
    const ident = await leesAdminIdentiteit().catch(() => null)
    const ik = { naam: ident?.naam ?? null, email: user.email ?? null }
    const meta = requestMeta(req)
    const audit = (action: string, summary: string, metadata: Record<string, unknown>) => logAudit({ action, entityType: 'client', entityId: clientId, summary, actorUserId: user.id, actorEmail: user.email ?? null, metadata, ip: meta.ip, userAgent: meta.userAgent })
    if (b.actie === 'gunst') {
      const g = await geefGunst(admin, clientId, b, ik.naam ?? ik.email)
      await audit('klant.gunst', `Gunst: ${g.wat}`, { normaal_bedrag: g.normaal_bedrag })
      return NextResponse.json({ ok: true, gunst: g })
    }
    if (b.actie === 'stop') {
      const s = await stopKlant(admin, clientId, b, { ...ik, magNaam: await vasteNaam(ident) })
      await audit('klant.stop', `${s.soort === 'gestopt' ? 'Gestopt' : 'Geweigerd'} bij ${s.bedrijf}`, { bedrijf: s.bedrijf, soort: s.soort })
      return NextResponse.json({ ok: true, stop: s })
    }
    if (b.actie === 'terugzetten') {
      await stopTerugzetten(admin, clientId, String(b.stop_id ?? ''), { ...ik, magNaam: await vasteNaam(ident) })
      await audit('klant.stop_terug', 'Stop teruggezet', { stop_id: b.stop_id })
      return NextResponse.json({ ok: true })
    }
    return NextResponse.json({ error: 'Onbekende actie' }, { status: 400 })
  } catch (e) {
    if (e instanceof KlantFout) return NextResponse.json({ error: e.message, waarschuwing: e.status === 409 }, { status: e.status })
    return NextResponse.json({ error: safeMessage(e) }, { status: 500 })
  }
}
