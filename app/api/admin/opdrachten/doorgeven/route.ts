import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { magKaartZien, magKlantZien } from '@/lib/bedrijven/afscherming-server'
import { safeMessage } from '@/lib/api-error'
import { logAudit, requestMeta } from '@/lib/audit'
import { leesAdminIdentiteit } from '@/lib/admin-identiteit'
import { doorgeven, DoorgevenFout } from '@/lib/sales/doorgeven-server'
import { leesInstellingen } from '@/lib/instellingen/laden'
import { rijOfFout } from '@/lib/leesfout'

export const dynamic = 'force-dynamic'

/** Wie standaard opvolgt bij elk bedrijf: de verantwoordelijke van het domein (Instellingen → Werking). */
export async function GET() {
  const user = await requireStaff()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  const w = (await leesInstellingen()).werking
  return NextResponse.json({ nextgenmedia: w.domeinen.media, nextgensolutions: w.domeinen.solutions })
}

/** Staat deze klant op deze kaart? (Of je de kaart mag zien, is dan al nagekeken.) */
async function klantVanKaart(opdrachtId: unknown, clientId: string): Promise<boolean> {
  if (typeof opdrachtId !== 'string' || !/^[0-9a-f-]{36}$/i.test(opdrachtId)) return false
  const kaart = rijOfFout(await createAdminSupabaseClient().from('opdrachten').select('client_id').eq('id', opdrachtId).maybeSingle())
  return (kaart as { client_id: string | null } | null)?.client_id === clientId
}

/** Doorgeven aan het andere bedrijf (fase 6, punt 75). Module Projecten (middleware). */
export async function POST(req: NextRequest) {
  const user = await requireStaff()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    // Wie aan één bedrijf vastzit, geeft enkel een kaart van zijn eigen bedrijf door.
    if (typeof b.opdracht_id === 'string' && !(await magKaartZien(user.id, b.opdracht_id))) return NextResponse.json({ error: 'Kaart niet gevonden.' }, { status: 404 })
    // En enkel een klant die hij mag zien, of de klant die op die kaart staat: anders kwamen de contactgegevens van elke klant op zijn bord.
    if (typeof b.client_id === 'string' && b.client_id && !(await magKlantZien(user.id, b.client_id)) && !(await klantVanKaart(b.opdracht_id, b.client_id))) return NextResponse.json({ error: 'Klant niet gevonden.' }, { status: 404 })
    const ident = await leesAdminIdentiteit().catch(() => null)
    const r = await doorgeven(createAdminSupabaseClient(), b, { naam: ident?.naam ?? null, email: user.email ?? null })
    const meta = requestMeta(req)
    await logAudit({ action: 'sales.doorgeven', entityType: r.naar === 'nextgensolutions' ? 'ngs_deal' : 'opdracht', entityId: r.id, summary: `Doorgegeven aan ${r.naar === 'nextgensolutions' ? 'NextGenSolutions' : 'NextGenMedia'}`, actorUserId: user.id, actorEmail: user.email ?? null, ip: meta.ip, userAgent: meta.userAgent })
    return NextResponse.json({ ok: true, ...r })
  } catch (e) {
    if (e instanceof DoorgevenFout) return NextResponse.json({ error: e.message }, { status: 400 })
    return NextResponse.json({ error: safeMessage(e) }, { status: 500 })
  }
}
