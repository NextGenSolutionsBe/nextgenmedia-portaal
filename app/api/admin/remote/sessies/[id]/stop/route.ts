import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { clientIp } from '@/lib/rate-limit'
import { stopSessie } from '@/lib/remote/server'
import { foutAntwoord, ikOfFout, leesJson, UUID } from '@/lib/remote/route'

export const dynamic = 'force-dynamic'

/** Sessie stoppen (de gsm, ook via sendBeacon bij het sluiten, of de eigenaar). */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ik = await ikOfFout()
  if (ik instanceof NextResponse) return ik
  if (!UUID.test(params.id)) return NextResponse.json({ error: 'Onbekende sessie' }, { status: 400 })
  try {
    const body = await leesJson(req)
    return NextResponse.json(await stopSessie(createAdminSupabaseClient(), ik, params.id, body.reden, clientIp(req)))
  } catch (err) {
    return foutAntwoord(err)
  }
}
