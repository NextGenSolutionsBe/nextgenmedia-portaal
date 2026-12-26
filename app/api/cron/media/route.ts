import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { cronToegang } from '@/lib/meetings/cron-toegang'
import { stilAkkoordRonde } from '@/lib/content/stil-akkoord-server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Stil akkoord (nieuwe werking fase 7): elke ochtend via pg_cron
 * (`media-stil-akkoord`). Enkel klanten met stil akkoord aan; wat na de deadline
 * nog op de klant wacht wordt "Goedgekeurd (geen reactie)". Nooit een mail.
 */
export async function POST(req: NextRequest) {
  const toegang = await cronToegang(req)
  if (toegang === 'onbereikbaar') return NextResponse.json({ error: 'Databank even niet bereikbaar' }, { status: 503 })
  if (toegang !== 'ja') return NextResponse.json({ error: 'Niet geautoriseerd' }, { status: 401 })
  const r = await stilAkkoordRonde(createAdminSupabaseClient())
  return NextResponse.json({ ok: true, ...r })
}
