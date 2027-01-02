import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { cronToegang } from '@/lib/meetings/cron-toegang'
import { leesAlleBronnen } from '@/lib/leads/meta-leads-server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Meta-leads uit de gekoppelde Google-bladen naar de Pipeline
 * (lib/leads/meta-leads-server.ts). Aangeroepen door pg_cron (job 'meta-leads',
 * elke 5 minuten) met het geheim van de scheduler (cron_geheimen 'klantmeetings').
 */
export async function POST(req: NextRequest) {
  const toegang = await cronToegang(req)
  if (toegang === 'onbereikbaar') return NextResponse.json({ error: 'Databank even niet bereikbaar' }, { status: 503 })
  if (toegang !== 'ja') return NextResponse.json({ error: 'Niet geautoriseerd' }, { status: 401 })
  const admin = createAdminSupabaseClient()
  const gedaan = await leesAlleBronnen(admin, 50_000)
  return NextResponse.json({ ok: true, gedaan })
}
