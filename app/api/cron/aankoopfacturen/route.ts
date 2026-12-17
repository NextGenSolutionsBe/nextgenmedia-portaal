import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { cronToegang } from '@/lib/meetings/cron-toegang'
import { haalFacturenOp } from '@/lib/aankoopfacturen/server'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

/**
 * Aankoopfacturen uit info@ en invoices@ (lib/aankoopfacturen/server.ts).
 * Aangeroepen door pg_cron (job 'aankoopfacturen', elke 10 minuten) met het
 * geheim van de scheduler (cron_geheimen 'klantmeetings'). Enkel lezen in de mail.
 */
export async function POST(req: NextRequest) {
  const toegang = await cronToegang(req)
  if (toegang === 'onbereikbaar') return NextResponse.json({ error: 'Databank even niet bereikbaar' }, { status: 503 })
  if (toegang !== 'ja') return NextResponse.json({ error: 'Niet geautoriseerd' }, { status: 401 })
  const rondes = await haalFacturenOp(createAdminSupabaseClient(), 95_000)
  return NextResponse.json({ ok: true, rondes })
}
