import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { clientIp, rateLimit } from '@/lib/rate-limit'
import { koppel } from '@/lib/remote/server'
import { foutAntwoord, leesJson, GEEN_CACHE } from '@/lib/remote/route'

export const dynamic = 'force-dynamic'

/**
 * De agent koppelt de laptop met een code uit de app (zonder login).
 * Hoogstens 5 pogingen per IP per 10 minuten. Geeft de inloggegevens van het
 * technische account één keer terug. Een computer die al bij iemand anders
 * hoort, weigert met 409 (al_gekoppeld).
 */
export async function POST(req: NextRequest) {
  const ip = clientIp(req)
  const rem = await rateLimit(`remote-koppel:${ip}`, { limit: 5, windowSec: 600, failClosed: true })
  if (!rem.allowed) {
    return NextResponse.json({ error: 'Te veel pogingen. Probeer over 10 minuten opnieuw.', code: 'te_veel' }, { status: 429, headers: { 'Retry-After': String(rem.retryAfterSec) } })
  }
  try {
    const body = await leesJson(req)
    const r = await koppel(createAdminSupabaseClient(), {
      code: body.code, naam: body.naam, platform: body.platform, os_versie: body.os_versie,
      agent_versie: body.agent_versie, schermen: body.schermen, machine_id: body.machine_id,
    }, ip)
    return NextResponse.json(r, { headers: GEEN_CACHE })
  } catch (err) {
    return foutAntwoord(err)
  }
}
