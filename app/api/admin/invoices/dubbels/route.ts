import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { logAudit, requestMeta } from '@/lib/audit'
import { safeMessage } from '@/lib/api-error'
import { leesOmTeWijzigen } from '@/lib/app-instelling'
import { rijOfFout } from '@/lib/leesfout'
import { isPaar } from '@/lib/facturatie/dubbels'
import { magItemZien } from '@/lib/facturatie/afscherming-server'

export const dynamic = 'force-dynamic'
const SLEUTEL = 'factuur_geen_dubbel'
const MAX = 3000

type Rij = { p: string; door: string | null; op: string }
const leesRijen = (v: unknown): Rij[] => {
  const lijst = (v as { paren?: unknown } | null)?.paren
  return Array.isArray(lijst) ? lijst.filter((r): r is Rij => !!r && isPaar((r as Rij).p)) : []
}

/**
 * "Geen dubbel" bij een mogelijke dubbele factuur (lib/facturatie/dubbels.ts).
 * Enkel een onthouden keuze in app_settings: er wordt nooit een factuur
 * gewijzigd, samengevoegd of verwijderd.
 * GET: wie Facturen mag zien. POST { paar, terug? }: wie Facturen mag aanpassen.
 */
export async function GET() {
  try {
    if (!(await magIk('invoices', 'bekijken'))) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    // Een leeg antwoord zou ook de kopie in de browser wissen.
    const data = rijOfFout(await createAdminSupabaseClient().from('app_settings').select('value').eq('key', SLEUTEL).maybeSingle())
    return NextResponse.json({ paren: leesRijen(data?.value).map((r) => r.p) })
  } catch (e) { return NextResponse.json({ error: safeMessage(e) }, { status: 400 }) }
}

export async function POST(req: NextRequest) {
  try {
    const p = await magIk('invoices', 'aanpassen')
    if (!p) return NextResponse.json({ error: 'Je hebt geen recht om facturen aan te passen.' }, { status: 403 })
    const b = (await req.json().catch(() => null)) as { paar?: unknown; terug?: unknown } | null
    if (!isPaar(b?.paar)) return NextResponse.json({ error: 'Onbekend paar.' }, { status: 400 })
    const paar = b!.paar as string
    if (!(await Promise.all(paar.split('|').map((id) => magItemZien(p.userId, id)))).every(Boolean)) return NextResponse.json({ error: 'Onbekend paar.' }, { status: 404 })
    const admin = createAdminSupabaseClient()
    let rijen = leesRijen(await leesOmTeWijzigen(admin, SLEUTEL)).filter((r) => r.p !== paar)
    if (b?.terug !== true) rijen = [{ p: paar, door: p.email ?? null, op: new Date().toISOString() }, ...rijen].slice(0, MAX)
    const { error } = await admin.from('app_settings').upsert({ key: SLEUTEL, value: { paren: rijen }, updated_at: new Date().toISOString(), updated_by_email: p.email ?? null }, { onConflict: 'key' })
    if (error) throw new Error(error.message)
    await logAudit({
      action: b?.terug === true ? 'factuur.dubbel_terug' : 'factuur.geen_dubbel', entityType: 'invoice', entityId: paar.slice(0, 120),
      summary: b?.terug === true ? 'Mogelijke dubbel opnieuw getoond' : 'Aangeduid als geen dubbel', actorUserId: p.userId, actorEmail: p.email ?? null, metadata: { paar }, ...requestMeta(req),
    })
    return NextResponse.json({ paren: rijen.map((r) => r.p) })
  } catch (e) { return NextResponse.json({ error: safeMessage(e) }, { status: 400 }) }
}
