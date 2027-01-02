import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { clientIp } from '@/lib/rate-limit'
import { sessieGeschiedenis, startSessie } from '@/lib/remote/server'
import { foutAntwoord, ikOfFout, leesJson, GEEN_CACHE, UUID } from '@/lib/remote/route'

export const dynamic = 'force-dynamic'

/** Een sessie starten: toegang, tweede stap, laptop klaar. Geeft het kanaal en de ICE-servers. */
export async function POST(req: NextRequest) {
  const ik = await ikOfFout()
  if (ik instanceof NextResponse) return ik
  try {
    const body = await leesJson(req)
    const id = typeof body.apparaat_id === 'string' ? body.apparaat_id : ''
    if (!UUID.test(id)) return NextResponse.json({ error: 'Kies een laptop' }, { status: 400 })
    return NextResponse.json(await startSessie(createAdminSupabaseClient(), ik, id, clientIp(req)), { headers: GEEN_CACHE })
  } catch (err) {
    return foutAntwoord(err)
  }
}

/** ?apparaat=<id>: sessiegeschiedenis (de eigenaar ziet alles, anderen hun eigen sessies). */
export async function GET(req: NextRequest) {
  const ik = await ikOfFout()
  if (ik instanceof NextResponse) return ik
  try {
    const id = req.nextUrl.searchParams.get('apparaat') ?? ''
    if (!UUID.test(id)) return NextResponse.json({ error: 'Kies een laptop' }, { status: 400 })
    return NextResponse.json({ sessies: await sessieGeschiedenis(createAdminSupabaseClient(), ik, id) }, { headers: GEEN_CACHE })
  } catch (err) {
    return foutAntwoord(err)
  }
}
