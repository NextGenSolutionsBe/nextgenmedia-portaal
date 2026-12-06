import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { cronToegang } from '@/lib/meetings/cron-toegang'
import { contactregelOpKomendeMeetings } from '@/lib/meetings/server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Eenmalig, op vraag, met het geheim van de scheduler: het eigen adres van de
 * organisator in de Google-omschrijving van komende meetings zetten (stil, niemand
 * krijgt een mail). Body { toepassen }: zonder = proef. Zie contactregelOpKomendeMeetings.
 */
export async function POST(req: NextRequest) {
  const toegang = await cronToegang(req)
  if (toegang === 'onbereikbaar') return NextResponse.json({ error: 'Databank even niet bereikbaar' }, { status: 503 })
  if (toegang !== 'ja') return NextResponse.json({ error: 'Niet geautoriseerd' }, { status: 401 })
  const b = (await req.json().catch(() => ({}))) as { toepassen?: unknown }
  const r = await contactregelOpKomendeMeetings(createAdminSupabaseClient(), { toepassen: b.toepassen === true })
  return NextResponse.json(r)
}
