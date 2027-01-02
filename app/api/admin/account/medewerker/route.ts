import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff, getUserRole } from '@/lib/supabase/server'
import { leesPersoon } from '@/lib/instellingen/laden'
import { safeMessage } from '@/lib/api-error'
import { MedewerkerFout, wieBenIk, mijnWerking, vraagControle, trekControleIn, verschuifDeadline, verschuivingenVan } from '@/lib/team/medewerkers-server'
import { controleUitRef } from '@/lib/team/nakijken-server'

export const dynamic = 'force-dynamic'

/**
 * Mijn werking (werking versie 3, fase 4), voor elk intern account, enkel over jezelf:
 *  GET                → mijn tellers (de eerste keren nakijken), wat ik ter controle zette en mijn gebroken afspraken
 *  GET ?item=<id>     → de verschuivingen van een taak in de agenda (reden, oplossing)
 *  POST { actie }     → nakijken.aanvragen (Ter controle), nakijken.intrekken, deadline.verschuif (een taak waar ik op sta)
 */
async function ik() {
  const user = await requireStaff()
  if (!user) return null
  const admin = createAdminSupabaseClient()
  const [rol, p] = await Promise.all([getUserRole(user.id), leesPersoon()])
  return { admin, ik: await wieBenIk(admin, { userId: user.id, isAdmin: rol === 'admin', naam: p?.naam ?? null, email: user.email ?? null }) }
}

function fout(e: unknown, plek: string) {
  if (e instanceof MedewerkerFout) return NextResponse.json({ error: e.message }, { status: e.status })
  return NextResponse.json({ error: safeMessage(e, plek) }, { status: 500 })
}

export async function GET(req: NextRequest) {
  try {
    const c = await ik()
    if (!c) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const item = req.nextUrl.searchParams.get('item')
    if (item) {
      if (!/^[0-9a-f-]{36}$/i.test(item)) return NextResponse.json({ verschuivingen: [] })
      return NextResponse.json({ verschuivingen: await verschuivingenVan(c.admin, c.ik, item) })
    }
    return NextResponse.json(await mijnWerking(c.admin, c.ik), { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) { return fout(e, 'account.medewerker.GET') }
}

export async function POST(req: NextRequest) {
  try {
    const c = await ik()
    if (!c) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    if (b.actie === 'nakijken.aanvragen') return NextResponse.json({ ok: true, ...(await vraagControle(c.admin, c.ik, await controleUitRef(c.admin, b.soort, b.ref))) })
    if (b.actie === 'nakijken.intrekken') { await trekControleIn(c.admin, c.ik, b.id); return NextResponse.json({ ok: true }) }
    // Enkel taken in de agenda; beloftes uit het weekoverleg verschuift een vennoot in Ritme.
    if (b.actie === 'deadline.verschuif') return NextResponse.json({ ok: true, ...(await verschuifDeadline(c.admin, c.ik, { ...b, soort: 'agenda' })) })
    return NextResponse.json({ error: 'Onbekende actie.' }, { status: 400 })
  } catch (e) { return fout(e, 'account.medewerker.POST') }
}
