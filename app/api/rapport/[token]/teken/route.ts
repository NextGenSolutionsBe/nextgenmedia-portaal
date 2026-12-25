import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { requestMeta } from '@/lib/audit'
import { safeMessage } from '@/lib/api-error'
import { rateLimit } from '@/lib/rate-limit'
import { tekenRapport, RapportLinkFout } from '@/lib/ngs/rapport-link-server'

export const dynamic = 'force-dynamic'

/**
 * Publiek: de klant kiest de workflows en tekent het auditrapport. Token-gated
 * (enkel wie de persoonlijke link heeft); twee keer tekenen telt één keer.
 * Daarna enkel een interne melding, nooit een mail naar de klant.
 */
export async function POST(req: NextRequest, { params }: { params: { token: string } }) {
  const meta = requestMeta(req)
  const rl = await rateLimit(`rapport:teken:${meta.ip ?? 'onbekend'}`, { limit: 20, windowSec: 3600 })
  if (!rl.allowed) return NextResponse.json({ error: 'Even te veel tegelijk. Probeer het zo meteen opnieuw.' }, { status: 429 })
  try {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const r = await tekenRapport(createAdminSupabaseClient(), params.token, b, { ip: meta.ip, ua: meta.userAgent })
    return NextResponse.json({ ok: true, ...r })
  } catch (e) {
    if (e instanceof RapportLinkFout) return NextResponse.json({ error: e.status < 500 ? e.message : safeMessage(e, 'rapport.teken') }, { status: e.status })
    return NextResponse.json({ error: 'Er ging iets mis. Probeer het zo opnieuw.' }, { status: 500 })
  }
}
