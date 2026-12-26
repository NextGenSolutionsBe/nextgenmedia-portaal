import { safeMessage } from '@/lib/api-error'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { logAudit, requestMeta } from '@/lib/audit'
import { clientIp, rateLimitKijk, reserveerPoging, geefPogingVrij } from '@/lib/rate-limit'
import { TWO_FA_COOKIE } from '@/lib/two-factor'
import { controleerFactor } from '@/lib/twofa/kern'
import { accountRol, huidigeSessie, maakKern, markeerSessie } from '@/lib/twofa/server'
import { csrfFout } from '@/lib/twofa/route'
import { stuurBeveiligingsmelding } from '@/lib/twofa/meldingen'
import { naAntwoord } from '@/lib/na-antwoord'
import { rijOfFout } from '@/lib/leesfout'

export const dynamic = 'force-dynamic'

/**
 * POST { code } of { herstelcode } — de tweede stap van het inloggen: een code
 * uit de authenticator-app of een herstelcode. (Een mailcode bestaat niet meer;
 * wie nog geen app heeft, koppelt er eerst een via /api/auth/2fa/totp/*.)
 *
 * Bij succes wordt DEZE Supabase-sessie (session_id uit de JWT) gemarkeerd in
 * twofa_sessies. De middleware, de route-guards en de RLS lezen die rij; niets
 * in de browser (cookie, state, parameter) kan dat nabootsen.
 */
export async function POST(req: NextRequest) {
  try {
    const csrf = csrfFout(req); if (csrf) return csrf
    const sessie = await huidigeSessie()
    if (!sessie) return NextResponse.json({ error: 'Niet ingelogd' }, { status: 401 })
    if (!sessie.sessionId) return NextResponse.json({ error: 'Je sessie is ongeldig. Log opnieuw in.' }, { status: 401 })
    const user = sessie.user

    const role = await accountRol(user.id)
    if (!role) return NextResponse.json({ error: 'Niet van toepassing' }, { status: 403 })

    // Rem per IP bovenop de rem per account: zonder deze rem zou iemand steeds
    // eindeloos codes kunnen raden vanaf verschillende accounts.
    // Enkel mislukte pogingen tellen mee: een kantoor met één IP en veel juiste logins loopt nooit vast.
    const ip = clientIp(req)
    const ipSleutel = `2fa-verify:${ip}`
    if (!(await rateLimitKijk(ipSleutel, { limit: 20, windowSec: 15 * 60, failClosed: true }))) {
      return NextResponse.json(
        { error: 'Te veel foute pogingen vanaf dit netwerk. Probeer het over een kwartier opnieuw.' },
        { status: 429, headers: { 'Retry-After': String(15 * 60) } },
      )
    }

    const body = (await req.json().catch(() => ({}))) as { code?: unknown; herstelcode?: unknown }
    const code = typeof body.code === 'string' ? body.code.trim() : ''
    const herstelcode = typeof body.herstelcode === 'string' ? body.herstelcode.trim() : ''
    const admin = createAdminSupabaseClient()
    const meta = requestMeta(req)

    const totp = rijOfFout(await admin.from('user_totp').select('actief').eq('user_id', user.id).maybeSingle())
    if (!(totp as { actief?: boolean } | null)?.actief) {
      // Nog geen app: die wordt op het verificatiescherm eerst gekoppeld
      // (setup + bevestigen). Een mailcode bestaat niet meer.
      if (role === 'klant') return NextResponse.json({ error: 'Voor dit account staat geen tweestapsverificatie aan.', code: 'geen' }, { status: 409 })
      return NextResponse.json({ error: 'Koppel eerst een authenticator-app.', code: 'koppelen' }, { status: 409 })
    }
    const kern = maakKern()
    if (!kern) return NextResponse.json({ error: 'Tweestapsverificatie is tijdelijk niet beschikbaar. Neem contact op met een beheerder.' }, { status: 503 })
    // Eerst een plek nemen (zie reserveerPoging): enkel een foute code houdt die.
    const plek = await reserveerPoging(ipSleutel, { limit: 20, windowSec: 15 * 60 })
    if (plek === null) return NextResponse.json({ error: 'Te veel foute pogingen vanaf dit netwerk. Probeer het over een kwartier opnieuw.' }, { status: 429, headers: { 'Retry-After': String(15 * 60) } })
    let r: Awaited<ReturnType<typeof controleerFactor>> | null = null
    try { r = await controleerFactor(kern, user.id, { code, herstelcode }) } finally { if (!r || r.ok || r.status === 429) await geefPogingVrij([plek]) }
    if (!r.ok) return NextResponse.json({ error: r.fout }, { status: r.status })
    const methode = r.methode
    const herstelcodesOver = r.herstelcodesOver
    try { await markeerSessie(user.id, sessie.sessionId, methode) } catch (e) {
      // Met een code uit de app probeer je het gewoon opnieuw. Een herstelcode is dan al verbruikt, dus dat zeggen we.
      if (methode !== 'herstelcode') throw e
      console.error('[2fa] sessie markeren mislukt:', e instanceof Error ? e.message : e)
      return NextResponse.json({ error: 'Je herstelcode klopte, maar inloggen lukte even niet. Die code is nu verbruikt: probeer het zo opnieuw met een andere.' }, { status: 503 })
    }

    // Loggen mag het inloggen NOOIT ophouden: na het antwoord, en een fout stopt niets.
    naAntwoord(logAudit({
      action: methode === 'herstelcode' ? 'auth.2fa.herstelcode_gebruikt' : 'auth.2fa.verified',
      entityType: 'user', entityId: user.id,
      summary: methode === 'herstelcode'
        ? `Ingelogd met een herstelcode${herstelcodesOver == null ? '' : ` (${herstelcodesOver} over)`}`
        : `Tweestapsverificatie geslaagd via de authenticator-app (${role})`,
      actorUserId: user.id, actorEmail: user.email ?? null, actorRole: role,
      metadata: { methode }, ip: meta.ip, userAgent: meta.userAgent,
    }), 'logboek')

    if (role === 'klant' && methode === 'herstelcode') naAntwoord(stuurBeveiligingsmelding(user.email, 'herstelcode_gebruikt'), 'beveiligingsmail')

    const res = NextResponse.json({ ok: true, methode, herstelcodesOver })
    // Het oude verificatiecookie heeft geen betekenis meer; opruimen.
    res.cookies.set(TWO_FA_COOKIE, '', { httpOnly: true, path: '/', maxAge: 0 })
    return res
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
