import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { turnVoorSessie } from '@/lib/remote/server'
import { foutAntwoord, ikOfFout, leesJson, GEEN_CACHE } from '@/lib/remote/route'

export const dynamic = 'force-dynamic'

/** Verse TURN-gegevens voor de gsm van een lopende sessie. */
export async function POST(req: NextRequest) {
  const ik = await ikOfFout()
  if (ik instanceof NextResponse) return ik
  try {
    const body = await leesJson(req)
    return NextResponse.json(await turnVoorSessie(createAdminSupabaseClient(), String(body.sessie_id ?? ''), { gebruiker: ik.id }), { headers: GEEN_CACHE })
  } catch (err) {
    return foutAntwoord(err)
  }
}
