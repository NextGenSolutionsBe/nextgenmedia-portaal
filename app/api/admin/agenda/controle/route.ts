import { NextRequest, NextResponse } from 'next/server'
import { safeMessage } from '@/lib/api-error'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { kijkerVan } from '@/lib/agenda/server'
import { controleVoor, leesControles, zetControle } from '@/lib/agenda/controle-server'
import { geldigeDagen, isControleVeld } from '@/lib/agenda/controle'

export const dynamic = 'force-dynamic'

/**
 * Dagelijkse controle van de planning (lib/agenda/controle.ts): enkel voor de
 * controleur. Voor iedereen anders bestaat deze route niet (404), zodat niemand
 * kan zien dat er gecontroleerd wordt.
 * GET  ?van=JJJJ-MM-DD&tot=JJJJ-MM-DD  → { persoon, naam, dagen: [{ datum, bekeken, uitgevoerd }] }
 * POST { datum, veld: 'bekeken'|'uitgevoerd', aan }
 */
async function wie() {
  const persoon = await magIk('agenda', 'bekijken')
  if (!persoon) return null
  const admin = createAdminSupabaseClient()
  const k = await kijkerVan(admin, persoon)
  if (!k) return null
  const c = await controleVoor(admin, k.persoonId)
  return c ? { admin, k, c } : null
}
const bestaatNiet = () => NextResponse.json({ error: 'Niet gevonden' }, { status: 404 })

export async function GET(req: NextRequest) {
  const w = await wie()
  if (!w) return bestaatNiet()
  const dagen = geldigeDagen(req.nextUrl.searchParams.get('van'), req.nextUrl.searchParams.get('tot'))
  if (!dagen) return NextResponse.json({ error: 'Ongeldige periode' }, { status: 400 })
  try {
    return NextResponse.json({ persoon: w.c.van, naam: w.c.naam, dagen: await leesControles(w.admin, w.c.van, dagen) })
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e, 'agenda.controle') }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const w = await wie()
  if (!w) return bestaatNiet()
  const b = (await req.json().catch(() => ({}))) as { datum?: unknown; veld?: unknown; aan?: unknown }
  const datum = typeof b.datum === 'string' && geldigeDagen(b.datum, b.datum) ? b.datum : null
  if (!datum || !isControleVeld(b.veld) || typeof b.aan !== 'boolean') return NextResponse.json({ error: 'Ongeldige vraag' }, { status: 400 })
  try {
    await zetControle(w.admin, w.c.van, datum, b.veld, b.aan, w.k.naam)
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e, 'agenda.controle') }, { status: 500 })
  }
}
