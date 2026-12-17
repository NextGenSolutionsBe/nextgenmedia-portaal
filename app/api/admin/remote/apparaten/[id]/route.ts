import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { clientIp } from '@/lib/rate-limit'
import { hernoem, ontkoppelDoorEigenaar } from '@/lib/remote/server'
import { foutAntwoord, ikOfFout, leesJson } from '@/lib/remote/route'

export const dynamic = 'force-dynamic'

/** Hernoemen (enkel de eigenaar). */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const ik = await ikOfFout()
  if (ik instanceof NextResponse) return ik
  try {
    const body = await leesJson(req)
    return NextResponse.json(await hernoem(createAdminSupabaseClient(), ik, params.id, body.naam))
  } catch (err) {
    return foutAntwoord(err)
  }
}

/** Ontkoppelen (enkel de eigenaar): sessie stopt, het technische account verdwijnt, de agent wist zijn gegevens. */
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  const ik = await ikOfFout()
  if (ik instanceof NextResponse) return ik
  try {
    return NextResponse.json(await ontkoppelDoorEigenaar(createAdminSupabaseClient(), ik, params.id, clientIp(req)))
  } catch (err) {
    return foutAntwoord(err)
  }
}
