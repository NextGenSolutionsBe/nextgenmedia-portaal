import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { cronToegang } from '@/lib/meetings/cron-toegang'
import { syncAkkoordTaken } from '@/lib/agenda/akkoord-taken-server'
import { AKKOORD_SOORTEN, isAkkoordSoort } from '@/lib/agenda/akkoord-taken'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Akkoorden en handtekeningen → Agenda (lib/agenda/akkoord-taken-server.ts),
 * enkel met het geheim van de scheduler. Body { proef, soorten }: met proef
 * wordt er niets geschreven, enkel gezegd wat er zou gebeuren.
 */
export async function POST(req: NextRequest) {
  const toegang = await cronToegang(req)
  if (toegang === 'onbereikbaar') return NextResponse.json({ error: 'Databank even niet bereikbaar' }, { status: 503 })
  if (toegang !== 'ja') return NextResponse.json({ error: 'Niet geautoriseerd' }, { status: 401 })
  const b = (await req.json().catch(() => ({}))) as { proef?: unknown; soorten?: unknown }
  const soorten = Array.isArray(b.soorten) ? b.soorten.filter(isAkkoordSoort) : []
  try {
    const r = await syncAkkoordTaken(createAdminSupabaseClient() as never, soorten.length ? soorten : AKKOORD_SOORTEN, { proef: b.proef === true })
    return NextResponse.json({ ok: true, ...r })
  } catch (e) {
    console.error('[cron:akkoord-taken]', e)
    return NextResponse.json({ ok: false, error: 'Niet gelukt' }, { status: 500 })
  }
}
