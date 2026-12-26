import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { cronToegang } from '@/lib/meetings/cron-toegang'
import { planRonde } from '@/lib/content/metricool-plannen-server'
import { safeMessage } from '@/lib/api-error'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Goedgekeurde posts inplannen in Metricool (werking versie 3, fase 7): pg_cron
 * `metricool-plannen` elke 10 minuten. Enkel concepten die al in Metricool
 * staan; nooit een mail. Zie lib/content/metricool-plannen-server.ts.
 */
export async function POST(req: NextRequest) {
  const toegang = await cronToegang(req)
  if (toegang === 'onbereikbaar') return NextResponse.json({ error: 'Databank even niet bereikbaar' }, { status: 503 })
  if (toegang !== 'ja') return NextResponse.json({ error: 'Niet geautoriseerd' }, { status: 401 })
  try {
    return NextResponse.json({ ok: true, ...(await planRonde(createAdminSupabaseClient(), { maxKlanten: 12 })) })
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e, 'metricool-plannen') }, { status: 500 })
  }
}
