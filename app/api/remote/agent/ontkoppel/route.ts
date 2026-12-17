import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { clientIp } from '@/lib/rate-limit'
import { apparaatUitVerzoek, ontkoppel } from '@/lib/remote/server'
import { foutAntwoord } from '@/lib/remote/route'

export const dynamic = 'force-dynamic'

/** De laptop ontkoppelt zichzelf (menu van de agent). De computer is daarna weer vrij. */
export async function POST(req: NextRequest) {
  try {
    const admin = createAdminSupabaseClient()
    const a = await apparaatUitVerzoek(admin, req)
    return NextResponse.json(await ontkoppel(admin, a, { id: null, via: 'agent' }, clientIp(req)))
  } catch (err) {
    return foutAntwoord(err)
  }
}
