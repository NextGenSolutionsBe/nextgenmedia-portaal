import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { clientIp } from '@/lib/rate-limit'
import { downloadLink } from '@/lib/remote/server'
import { foutAntwoord, ikOfFout, GEEN_CACHE } from '@/lib/remote/route'

export const dynamic = 'force-dynamic'

/** ?platform=mac|windows: link van 5 minuten naar de nieuwste installer (gelogd). Met &ga=1 meteen doorsturen. */
export async function GET(req: NextRequest) {
  const ik = await ikOfFout()
  if (ik instanceof NextResponse) return ik
  try {
    const r = await downloadLink(createAdminSupabaseClient(), ik, req.nextUrl.searchParams.get('platform'), clientIp(req))
    if (req.nextUrl.searchParams.get('ga') === '1') return NextResponse.redirect(r.url, { headers: GEEN_CACHE })
    return NextResponse.json(r, { headers: GEEN_CACHE })
  } catch (err) {
    return foutAntwoord(err)
  }
}
