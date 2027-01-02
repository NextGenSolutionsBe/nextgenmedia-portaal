import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { clientIp } from '@/lib/rate-limit'
import { zetToegang } from '@/lib/remote/server'
import { foutAntwoord, ikOfFout, leesJson } from '@/lib/remote/route'

export const dynamic = 'force-dynamic'

/** Toegang delen of intrekken (enkel de eigenaar): { gebruiker_id, actie: 'geef' | 'neem' }. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ik = await ikOfFout()
  if (ik instanceof NextResponse) return ik
  try {
    const body = await leesJson(req)
    return NextResponse.json(await zetToegang(createAdminSupabaseClient(), ik, params.id, body.gebruiker_id, body.actie, clientIp(req)))
  } catch (err) {
    return foutAntwoord(err)
  }
}
