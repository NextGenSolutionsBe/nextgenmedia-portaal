import { NextRequest, NextResponse } from 'next/server'
import { safeMessage } from '@/lib/api-error'
import { bevestigHerSetup, bevestigSetup } from '@/lib/twofa/kern'
import { markeerSessie } from '@/lib/twofa/server'
import { anderenUitloggen, csrfFout, eigenAccount, logSecurity } from '@/lib/twofa/route'
import { stuurBeveiligingsmelding } from '@/lib/twofa/meldingen'
import { naAntwoord } from '@/lib/na-antwoord'

export const dynamic = 'force-dynamic'

/**
 * POST { code } — de instelling bevestigen. PAS HIER wordt de app-2FA actief,
 * en enkel met een geldige code uit de app. Geeft de herstelcodes één keer
 * terug (in de databank staan enkel hun hashes). Andere sessies van dit account
 * worden ingetrokken: die zijn met een zwakkere factor aangemeld.
 * Loopt er een "opnieuw instellen" (app al actief + nieuwe setup), dan vervangt
 * een code uit de NIEUWE app het oude geheim.
 * Staat de app eenmaal aan, dan houdt een latere stap die mislukt de herstelcodes nooit tegen.
 */
export async function POST(req: NextRequest) {
  try {
    const csrf = csrfFout(req); if (csrf) return csrf
    const g = await eigenAccount({ kernNodig: true, koppelenBijInloggen: true })
    if (!g.ok) return g.res
    const { code } = (await req.json().catch(() => ({}))) as { code?: unknown }
    const invoer = typeof code === 'string' ? code : ''
    const opnieuw = !!(await g.kern!.opslag.lees(g.sessie.user.id))?.actief
    const r = opnieuw
      ? await bevestigHerSetup(g.kern!, g.sessie.user.id, invoer)
      : await bevestigSetup(g.kern!, g.sessie.user.id, invoer)
    if (!r.ok) return NextResponse.json({ error: r.fout }, { status: r.status })
    // Deze sessie heeft net een geldige app-code getoond: de tweede stap is voltooid
    // (ook als dit het koppelen tijdens het inloggen was).
    let gemarkeerd = true
    if (g.sessie.sessionId) {
      try { await markeerSessie(g.sessie.user.id, g.sessie.sessionId, 'totp') } catch (e) {
        console.error('[2fa] sessie markeren mislukt:', e instanceof Error ? e.message : e)
        gemarkeerd = false
      }
    }
    const nogIngelogd = await anderenUitloggen(g.sessie)
    if (opnieuw) logSecurity(req, g.sessie, g.rol, 'auth.2fa.totp_opnieuw', 'Authenticator-app opnieuw ingesteld (vorige app en herstelcodes ongeldig)')
    else logSecurity(req, g.sessie, g.rol, 'auth.2fa.totp_geactiveerd', 'Tweestapsverificatie met een authenticator-app ingeschakeld')
    if (g.rol === 'klant') naAntwoord(stuurBeveiligingsmelding(g.sessie.user.email, opnieuw ? 'opnieuw' : 'aangezet'), 'beveiligingsmail')
    // Eerste app: elk ander toestel vraagt vanzelf een code, en zonder markering deze sessie ook.
    // Nieuwe telefoon: deze sessie mocht al door, enkel de andere toestellen kunnen nog ingelogd zijn.
    const waarschuwing = opnieuw ? nogIngelogd : gemarkeerd ? undefined : 'Bewaar je herstelcodes. Het kan dat we daarna nog één keer een code uit je app vragen.'
    if (!r.herstelcodes.length) {
      const fout = 'Je app is gekoppeld, maar je nieuwe herstelcodes konden niet bewaard worden. Herlaad de pagina en maak ze aan bij Beveiliging, met Nieuwe herstelcodes.'
      return NextResponse.json({ error: opnieuw && nogIngelogd ? `${fout} ${nogIngelogd}` : fout }, { status: 503 })
    }
    return NextResponse.json({ ok: true, herstelcodes: r.herstelcodes, waarschuwing }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
