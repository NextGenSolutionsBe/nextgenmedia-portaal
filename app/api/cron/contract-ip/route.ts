import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { cronToegang } from '@/lib/meetings/cron-toegang'
import { ipVanContractPdf } from '@/lib/contracten/ip-weghalen-server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Het IP-adres uit de getekende pdf van één contract halen (lib/contracten/ip-weghalen-server.ts).
 * Enkel op vraag, met het geheim van de scheduler. Body { contract_id, toepassen }: zonder
 * toepassen = proef (enkel nakijken). Het antwoord bevat nooit het IP-adres zelf.
 */
export async function POST(req: NextRequest) {
  const toegang = await cronToegang(req)
  if (toegang === 'onbereikbaar') return NextResponse.json({ error: 'Databank even niet bereikbaar' }, { status: 503 })
  if (toegang !== 'ja') return NextResponse.json({ error: 'Niet geautoriseerd' }, { status: 401 })
  const b = (await req.json().catch(() => ({}))) as { contract_id?: unknown; toepassen?: unknown; door?: unknown }
  const id = typeof b.contract_id === 'string' && /^[0-9a-f-]{36}$/i.test(b.contract_id) ? b.contract_id : null
  if (!id) return NextResponse.json({ error: 'contract_id ontbreekt' }, { status: 400 })
  const r = await ipVanContractPdf(createAdminSupabaseClient(), id, { toepassen: b.toepassen === true, door: typeof b.door === 'string' ? b.door.slice(0, 120) : null })
  return NextResponse.json(r, { status: r.ok ? 200 : 409 })
}
