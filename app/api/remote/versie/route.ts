import { NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { leesRelease } from '@/lib/remote/server'

export const dynamic = 'force-dynamic'

/** Nieuwste en minimumversie van de agent (geen gevoelige gegevens). */
export async function GET() {
  try {
    const r = await leesRelease(createAdminSupabaseClient())
    return NextResponse.json({ nieuwste: r.nieuwste, minimum: r.minimum }, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json({ nieuwste: null, minimum: null }, { headers: { 'Cache-Control': 'no-store' } })
  }
}
