import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireAdmin, requireStaff, getSessionUser } from '@/lib/supabase/server'
import { leesBedrijfFilter } from '@/lib/bedrijven/weergave'
import { pastBijFilter } from '@/lib/bedrijven/model'
import { vastVoor } from '@/lib/bedrijven/afscherming-server'
import { magTaak } from '@/lib/agenda/taak-toegang'
import { leesPersoon, magIk } from '@/lib/instellingen/laden'
import { persoonVanGebruiker } from '@/lib/agenda/personen-server'
import { teTekenenOverzicht } from '@/lib/te-tekenen-server'
import { tegentekenSleutel } from '@/lib/contracten/tegenhandtekening-server'
import { safeMessage } from '@/lib/api-error'
import { logAudit, requestMeta } from '@/lib/audit'
import { merkNaam, kiesClickupLid } from '@/lib/sales/lead-taken'
import { leesAdminIdentiteit } from '@/lib/admin-identiteit'
import {
  takenOverzicht, leadTaakOpties, maakTeamTaak, teamTaakOpnieuw, teamTaakVerantwoordelijke, taakAfvinken, opdrachtTaakVerantwoordelijke, LeadTaakFout,
} from '@/lib/sales/lead-taken-server'
import { nietTeLezen } from '@/lib/leesfout'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

/**
 * Taken in het Command Center: aan elkaar toewijzen, gesynchroniseerd met ClickUp.
 *  GET            → open taken (teamtaken en taken bij projecten), meteen uit de databank,
 *                   met `teVerversen`; GET ?vernieuw=1 kijkt die daarna na in ClickUp,
 *                   plus `teTekenen`: wat nog op een handtekening van ons wacht (enkel voor admins)
 *  GET ?opties=1  → ClickUp-leden, de lijsten (NextGenMedia/NextGenSolutions) en wie ik ben
 *  POST           → nieuwe teamtaak: { aanvraag_sleutel, omschrijving, deadline, notitie, assignee_id, merk, client_id? }
 *  PATCH          → { taak_id, soort, actie: 'af' | 'opnieuw' | 'verantwoordelijke', assignee_id? }
 * Elke interne gebruiker (admin of actief teamlid); wie enkel mag lezen, past niets aan.
 */

function fout(e: unknown, plek: string) {
  if (e instanceof LeadTaakFout) return NextResponse.json({ error: e.publiek }, { status: e.status })
  return NextResponse.json({ error: safeMessage(e, plek) }, { status: 500 })
}

/** De middleware kijkt op deze open route niet naar de rol: "Alleen lezen" mag hier niets aanmaken of aanpassen. */
async function enkelLezen(): Promise<boolean> {
  const p = await leesPersoon()
  return !!p && !p.isAdmin && p.rol === 'alleen_lezen'
}

export async function GET(req: NextRequest) {
  try {
    const user = await requireStaff()
    if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const admin = createAdminSupabaseClient()
    if (req.nextUrl.searchParams.get('opties') === '1') {
      const o = await leadTaakOpties(admin, user.email ?? null)
      // Wie ben ik: eerst de persoon die aan mijn account hangt, dan op voornaam (login is soms info@).
      if (!o.ik) o.ik = (await persoonVanGebruiker(admin, user.id).catch(() => null))?.id ?? null
      if (!o.ik) {
        const ident = await leesAdminIdentiteit().catch(() => null)
        o.ik = ident?.naam ? kiesClickupLid(o.leden, { naam: ident.naam }) : null
      }
      return NextResponse.json(o)
    }
    // ?vernieuw=1 blijft bestaan voor het scherm; de stand komt nu uit de agenda van de app.
    const live = req.nextUrl.searchParams.get('vernieuw') === '1'
    // Nog te tekenen (regels, vesting, uitgaven, tegentekenen): enkel voor de zaakvoerders.
    const isAdmin = !!(await requireAdmin())
    const nietGelezen: string[] = []
    const [{ taken: alleTaken, statusFout, teVerversen }, teTekenen, weergave, vast, magKaarten] = await Promise.all([
      takenOverzicht(admin, { live }),
      isAdmin ? teTekenenOverzicht(admin, nietGelezen) : Promise.resolve([]),
      leesBedrijfFilter(user.id).catch(() => 'alles' as const),
      isAdmin ? null : vastVoor(user.id),
      isAdmin ? true : magIk('opdrachten', 'bekijken').then((p) => !!p),
    ])
    // Vast aan één bedrijf (2 dec 2026): enkel de taken van dat bedrijf, of die van hem zijn.
    // Taken bij een kaart enkel voor wie de Pipeline mag zien, of als ze van hem zijn.
    const mijnPersoon = vast || !magKaarten ? (await persoonVanGebruiker(admin, user.id).catch(() => null))?.id ?? null : null
    // De weergave Alles / Media / Solutions (versie 3): enkel de taken van het gekozen bedrijf.
    const taken = alleTaken.filter((t) => {
      if (!magTaak(t.soort, t, { userId: user.id, persoonId: mijnPersoon, vast, magKaarten })) return false
      return !!vast || pastBijFilter(weergave, (t as { bedrijf?: string | null }).bedrijf ?? t.merk ?? null)
    })
    // Een tegenteken-taak staat al in "Nog te tekenen": niet dubbel tonen.
    const tegenSleutels = new Set(teTekenen.flatMap((t) => (t.soort === 'tegentekenen' ? (t.lijst ?? []).map((c) => tegentekenSleutel(c.id)) : [])))
    return NextResponse.json({ taken: taken.filter((t) => !t.aanvraag_sleutel || !tegenSleutels.has(t.aanvraag_sleutel)), statusFout, teTekenen, teTekenenFout: nietGelezen.length > 0, teVerversen })
  } catch (e) { return fout(e, 'taken.GET') }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireStaff()
    if (!user || await enkelLezen()) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const b = await req.json().catch(() => ({}))
    const admin = createAdminSupabaseClient()
    const { taak, herhaald } = await maakTeamTaak(admin, b, { userId: user.id, email: user.email ?? null })
    if (!herhaald) {
      const meta = requestMeta(req)
      await logAudit({
        action: 'teamtaak.aangemaakt', entityType: 'team_taak', entityId: taak.id,
        summary: `Taak "${taak.omschrijving}" voor ${taak.clickup_assignee_naam ?? '?'} (${merkNaam(taak.merk)})`,
        actorUserId: user.id, actorEmail: user.email ?? null, ip: meta.ip, userAgent: meta.userAgent,
      })
    }
    return NextResponse.json({ taak, herhaald })
  } catch (e) { return fout(e, 'taken.POST') }
}

export async function PATCH(req: NextRequest) {
  try {
    const user = await requireStaff()
    if (!user || await enkelLezen()) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const b = await req.json().catch(() => ({})) as { taak_id?: unknown; soort?: unknown; actie?: unknown; assignee_id?: unknown }
    const id = String(b.taak_id ?? '')
    const soort = b.soort === 'opdracht' ? 'opdracht' : 'team'
    const admin = createAdminSupabaseClient()
    const isAdmin = !!(await leesPersoon())?.isAdmin
    const [vast, magKaarten] = isAdmin ? [null, true] : await Promise.all([vastVoor(user.id), magIk('opdrachten', 'aanpassen').then((p) => !!p)])
    if (vast || !magKaarten) {
      const [{ data: rij, error: rijFout }, persoon] = await Promise.all([
        admin.from(soort === 'team' ? 'team_taken' : 'opdracht_taken').select('*').eq('id', id).maybeSingle(),
        persoonVanGebruiker(admin, user.id).catch(() => null),
      ])
      nietTeLezen(rijFout)
      if (!rij || !magTaak(soort, rij, { userId: user.id, persoonId: persoon?.id ?? null, vast, magKaarten })) return NextResponse.json({ error: 'Taak niet gevonden.' }, { status: 404 })
    }
    if (b.actie === 'af') {
      const ident = await leesAdminIdentiteit().catch(() => null)
      const taak = await taakAfvinken(admin, soort, id, ident?.naam || user.email || null)
      await logAudit({ action: 'teamtaak.af', entityType: soort === 'team' ? 'team_taak' : 'opdracht_taak', entityId: id, summary: `Taak "${taak.omschrijving}" afgevinkt`, actorUserId: user.id, actorEmail: user.email ?? null })
      return NextResponse.json({ taak })
    }
    if (b.actie === 'opnieuw' && soort === 'team') return NextResponse.json({ taak: await teamTaakOpnieuw(admin, id) })
    if (b.actie === 'verantwoordelijke') {
      if (soort === 'team') return NextResponse.json({ taak: await teamTaakVerantwoordelijke(admin, id, b.assignee_id) })
      const { data, error: leesFout } = await admin.from('opdracht_taken').select('opdracht_id').eq('id', id).maybeSingle()
      nietTeLezen(leesFout)
      if (!data) return NextResponse.json({ error: 'Taak niet gevonden.' }, { status: 404 })
      return NextResponse.json({ taak: await opdrachtTaakVerantwoordelijke(admin, String((data as { opdracht_id: string }).opdracht_id), id, b.assignee_id) })
    }
    return NextResponse.json({ error: 'Onbekende actie.' }, { status: 400 })
  } catch (e) { return fout(e, 'taken.PATCH') }
}
