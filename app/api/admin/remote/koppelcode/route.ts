import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { koppelcodeStand, maakKoppelcode } from '@/lib/remote/server'
import { foutAntwoord, ikOfFout, GEEN_CACHE } from '@/lib/remote/route'

export const dynamic = 'force-dynamic'

/** Nieuwe koppelcode (8 tekens, 10 minuten, eenmalig, enkel de hash bewaard). */
export async function POST() {
  const ik = await ikOfFout()
  if (ik instanceof NextResponse) return ik
  try {
    return NextResponse.json(await maakKoppelcode(createAdminSupabaseClient(), ik), { headers: GEEN_CACHE })
  } catch (err) {
    return foutAntwoord(err)
  }
}

/** ?id=<code-id>: werd de code al gebruikt en is de laptop online? */
export async function GET(req: NextRequest) {
  const ik = await ikOfFout()
  if (ik instanceof NextResponse) return ik
  try {
    return NextResponse.json(await koppelcodeStand(createAdminSupabaseClient(), ik, req.nextUrl.searchParams.get('id') ?? ''), { headers: GEEN_CACHE })
  } catch (err) {
    return foutAntwoord(err)
  }
}
