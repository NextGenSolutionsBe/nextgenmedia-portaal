import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { requireStaff, createAdminSupabaseClient } from '@/lib/supabase/server'
import { safeMessage } from '@/lib/api-error'
import { logAudit, requestMeta } from '@/lib/audit'
import { leesProfiel, geldigEmail, wachtwoordFout, magLoginAdresKiezen } from '@/lib/account-server'
import { huidigeSessie, trekAndereSessiesIn, wachtwoordMetLimiet, type Sessie } from '@/lib/twofa/server'
import { rijOfFout } from '@/lib/leesfout'

export const dynamic = 'force-dynamic'

/** Wie elders nog ingelogd is, moet na een ander adres of wachtwoord opnieuw inloggen. Lukt dat niet, dan blijft de wijziging zelf gelden en zegt het antwoord het. */
async function anderenUitloggen(sessie: Sessie | null, uitweg = ''): Promise<string | undefined> {
  if (sessie && (await trekAndereSessiesIn(sessie))) return undefined
  return `Je andere toestellen konden niet uitgelogd worden. Log daar zelf uit${uitweg}.`
}

/** Mijn account: eigen naam, e-mail en wachtwoord. Enkel voor de ingelogde gebruiker zelf. */
export async function GET() {
  const user = await requireStaff()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try { return NextResponse.json({ profiel: await leesProfiel(user) }) }
  catch (e) { return NextResponse.json({ error: safeMessage(e, 'account.profiel') }, { status: 500 }) }
}

export async function PATCH(req: NextRequest) {
  const user = await requireStaff()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const b = (await req.json().catch(() => null)) as Record<string, unknown> | null
    if (!b) return NextResponse.json({ error: 'Ongeldige gegevens.' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    const actie = String(b.actie ?? '')
    // Naam en e-mail staan ook op de werknemersfiche: is die niet te lezen, dan veranderen we de login ook niet.
    const staff = actie === 'wachtwoord' ? null : rijOfFout(await admin.from('staff_members').select('id').eq('auth_user_id', user.id).maybeSingle())

    if (actie === 'naam') {
      const voornaam = String(b.voornaam ?? '').trim().slice(0, 80)
      const achternaam = String(b.achternaam ?? '').trim().slice(0, 120)
      if (!voornaam) return NextResponse.json({ error: 'Vul je voornaam in.' }, { status: 400 })
      const naam = `${voornaam} ${achternaam}`.trim()
      const { error } = await admin.auth.admin.updateUserById(user.id, { user_metadata: { ...(user.user_metadata ?? {}), name: naam, full_name: naam, voornaam, achternaam } })
      if (error) throw new Error(error.message)
      if (staff) {
        const { error: sErr } = await admin.from('staff_members').update({ name: naam, voornaam, achternaam, updated_at: new Date().toISOString() }).eq('id', (staff as { id: string }).id)
        if (sErr) throw new Error(sErr.message)
      }
      await logAudit({ actorUserId: user.id, actorEmail: user.email ?? null, action: 'account.naam', entityType: 'account', entityId: user.id, summary: `Naam gewijzigd naar ${naam}`, ...requestMeta(req) })
      try { revalidatePath('/admin', 'layout') } catch { /* */ }
      return NextResponse.json({ ok: true, profiel: await leesProfiel((await admin.auth.admin.getUserById(user.id)).data.user ?? user) })
    }

    if (actie === 'email' || actie === 'wachtwoord') {
      const huidig = String(b.huidigWachtwoord ?? '')
      if (!huidig) return NextResponse.json({ error: 'Vul je huidige wachtwoord in.' }, { status: 400 })
      const ww = await wachtwoordMetLimiet(user.id, user.email, huidig)
      if (ww === 'te_veel') return NextResponse.json({ error: 'Te veel foute pogingen. Probeer het over een kwartier opnieuw.' }, { status: 429 })
      if (ww !== 'ok') return NextResponse.json({ error: 'Je huidige wachtwoord klopt niet.' }, { status: 400 })
      // Vóór de wijziging lezen: daarna kan Supabase de sessie al beëindigd hebben.
      const sessie = await huidigeSessie()

      if (actie === 'email') {
        const nieuw = String(b.email ?? '').trim().toLowerCase()
        if (!geldigEmail(nieuw)) return NextResponse.json({ error: 'Dat is geen geldig e-mailadres.' }, { status: 400 })
        if (nieuw === (user.email ?? '').toLowerCase()) return NextResponse.json({ error: 'Dat is al je e-mailadres.' }, { status: 400 })
        const bezet = rijOfFout(await admin.from('staff_members').select('id, auth_user_id').eq('email', nieuw).maybeSingle())
        if (bezet && (bezet as { auth_user_id: string | null }).auth_user_id !== user.id) return NextResponse.json({ error: 'Dat adres is al van een andere werknemer.' }, { status: 409 })
        if (!(await magLoginAdresKiezen(user.id, nieuw))) return NextResponse.json({ error: 'Dat adres kan je niet als login kiezen. Vraag het aan een zaakvoerder.' }, { status: 409 })
        const { error } = await admin.auth.admin.updateUserById(user.id, { email: nieuw, email_confirm: true })
        if (error) return NextResponse.json({ error: /already|exists|registered/i.test(error.message) ? 'Dat adres is al in gebruik als login.' : error.message }, { status: 400 })
        if (staff) {
          const { error: sErr } = await admin.from('staff_members').update({ email: nieuw, updated_at: new Date().toISOString() }).eq('id', (staff as { id: string }).id)
          if (sErr) {
            // De login terugzetten, anders verschillen login en werknemersfiche.
            const { error: tErr } = await admin.auth.admin.updateUserById(user.id, { email: user.email, email_confirm: true })
            if (tErr) {
              console.error('[account] e-mail terugzetten mislukt:', tErr.message)
              return NextResponse.json({ error: `Je logt nu in met ${nieuw}, maar je werknemersfiche heeft nog het oude adres. Laat het aan een zaakvoerder weten.` }, { status: 500 })
            }
            return NextResponse.json({ error: 'Je e-mailadres is niet gewijzigd. Probeer het zo opnieuw.' }, { status: 500 })
          }
        }
        await logAudit({ actorUserId: user.id, actorEmail: user.email ?? null, action: 'account.email', entityType: 'account', entityId: user.id, summary: `E-mailadres gewijzigd naar ${nieuw}`, ...requestMeta(req) })
        const waarschuwing = await anderenUitloggen(sessie, ', of kies een nieuw wachtwoord: dat logt overal uit')
        try { revalidatePath('/admin', 'layout') } catch { /* */ }
        return NextResponse.json({ ok: true, email: nieuw, waarschuwing })
      }

      const nieuw = String(b.nieuwWachtwoord ?? '')
      const fout = wachtwoordFout(nieuw)
      if (fout) return NextResponse.json({ error: fout }, { status: 400 })
      if (nieuw === huidig) return NextResponse.json({ error: 'Kies een ander wachtwoord dan je huidige.' }, { status: 400 })
      const { error } = await admin.auth.admin.updateUserById(user.id, { password: nieuw })
      if (error) return NextResponse.json({ error: error.message }, { status: 400 })
      await logAudit({ actorUserId: user.id, actorEmail: user.email ?? null, action: 'account.wachtwoord', entityType: 'account', entityId: user.id, summary: 'Wachtwoord gewijzigd', ...requestMeta(req) })
      const waarschuwing = await anderenUitloggen(sessie)
      return NextResponse.json({ ok: true, waarschuwing })
    }

    return NextResponse.json({ error: 'Onbekende actie.' }, { status: 400 })
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e, 'Opslaan mislukt') }, { status: 500 })
  }
}
