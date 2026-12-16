import { NextRequest, NextResponse } from 'next/server'
import { waitUntil } from '@vercel/functions'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { clientIp, rateLimit } from '@/lib/rate-limit'
import { berekenReistijden } from '@/lib/agenda/reistijd-server'
import { momentenPerDag } from '@/lib/bellijsten/mail'
import { linkVoorToken, publiekeStand, vrijeMomenten, vraagAan, AfspraakFout, isVerlopen } from '@/lib/bellijsten/afspraak-server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Publiek: afspraak aanvragen via de persoonlijke link uit een mail van de bellijst.
 *  GET  → de stand van de aanvraag en de vrije momenten (enkel begintijden, nooit iets uit de agenda)
 *  POST { start, naam, email, telefoon?, bericht? } → aanvragen (wij bevestigen; geen mail)
 * Toegang = de link zelf (enkel de SHA-256 staat bewaard), met een rem per IP.
 */
const fout = (e: unknown, waar: string) => {
  if (e instanceof AfspraakFout) {
    if (e.intern) console.error(`[afspraak:${waar}]`, e.intern)
    return NextResponse.json({ error: e.publiek }, { status: e.status })
  }
  console.error(`[afspraak:${waar}]`, e)
  return NextResponse.json({ error: 'Er ging iets mis. Probeer het straks opnieuw.' }, { status: 500 })
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const rl = await rateLimit(`bel-afspraak:get:${clientIp(req)}`, { limit: 60, windowSec: 600 })
  if (!rl.allowed) return NextResponse.json({ error: 'Even te veel aanvragen. Probeer het zo meteen opnieuw.' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } })
  try {
    const { token } = await params
    const admin = createAdminSupabaseClient()
    const l = await linkVoorToken(admin, token)
    if (!l) return NextResponse.json({ error: 'Deze link werkt niet (meer).' }, { status: 404 })
    const stand = await publiekeStand(admin, l)
    const kiezen = stand.kanKiezen && !isVerlopen(l) && (!stand.aanvraag || stand.aanvraag.status !== 'bevestigd')
    let dagen: ReturnType<typeof momentenPerDag> | null = null
    let laadFout: string | null = null
    if (kiezen) {
      try {
        const v = await vrijeMomenten(admin, l)
        dagen = momentenPerDag(v.slots)
        // Adressen zonder gekende rijtijd (nu een halfuur gerekend): op de achtergrond uitrekenen.
        if (v.teBerekenen.length) waitUntil(berekenReistijden(admin, v.teBerekenen, 20_000).then(() => undefined, () => undefined))
      } catch (e) {
        if (!(e instanceof AfspraakFout)) throw e
        if (e.intern) console.error('[afspraak:momenten]', e.intern)
        laadFout = e.publiek
      }
    }
    return NextResponse.json({ ...stand, dagen, laadFout }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) { return fout(e, 'get') }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const rl = await rateLimit(`bel-afspraak:post:${clientIp(req)}`, { limit: 10, windowSec: 3600 })
  if (!rl.allowed) return NextResponse.json({ error: 'Even te veel aanvragen. Probeer het later opnieuw.' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } })
  try {
    const { token } = await params
    const admin = createAdminSupabaseClient()
    const l = await linkVoorToken(admin, token)
    if (!l) return NextResponse.json({ error: 'Deze link werkt niet (meer).' }, { status: 404 })
    const b = await req.json().catch(() => ({})) as Record<string, unknown>
    const r = await vraagAan(admin, l, { start: b.start, naam: b.naam, email: b.email, telefoon: b.telefoon, bericht: b.bericht, website: b.website })
    return NextResponse.json({ ok: true, ...r })
  } catch (e) { return fout(e, 'post') }
}
