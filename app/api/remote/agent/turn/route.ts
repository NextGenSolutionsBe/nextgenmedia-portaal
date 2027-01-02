import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { apparaatUitVerzoek, turnVoorSessie } from '@/lib/remote/server'
import { foutAntwoord, leesJson, GEEN_CACHE } from '@/lib/remote/route'

export const dynamic = 'force-dynamic'

/** Verse TURN-gegevens voor de laptop, enkel voor een lopende sessie op die laptop. */
export async function POST(req: NextRequest) {
  try {
    const admin = createAdminSupabaseClient()
    const apparaat = await apparaatUitVerzoek(admin, req)
    const body = await leesJson(req)
    return NextResponse.json(await turnVoorSessie(admin, String(body.sessie_id ?? ''), { apparaat: apparaat.id }), { headers: GEEN_CACHE })
  } catch (err) {
    return foutAntwoord(err)
  }
}
