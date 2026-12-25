import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { plannerRechten } from '@/lib/meetings/rechten'
import { leesAdminIdentiteit } from '@/lib/admin-identiteit'
import { vastVoor, magKlantZien, magMeetingZien } from '@/lib/bedrijven/afscherming-server'
import { leesMeeting } from '@/lib/meetings/server'
import { safeMessage } from '@/lib/api-error'
import { logAudit, requestMeta } from '@/lib/audit'
import {
  SparFout, rapportVoorMeeting, sparsessiesVanKlant, aiVoorstel, bewaarConcept, bevestig, heropen, mailVoorstel,
  markeerVerstuurd, naarKlantTaken, naarAgenda, leesRapport, pdfLink, zetMeetingSoort,
} from '@/lib/sparrapport/server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Het sparrapport (werking versie 3, fase 6b). Onder de Meeting Inplanner:
 * wie meetings mag zien, ziet de rapporten; wie meetings mag aanpassen, maakt ze.
 * Wie aan één bedrijf vastzit: enkel bij meetings en klanten die hij ook elders ziet.
 *  GET ?meeting=<id>  → de sessie, haar rapport (of null) en wie van ons een stap kan doen
 *  GET ?klant=<id>    → de sparsessies van een klant met de stand van hun rapport (klantfiche)
 *  GET ?mail=<id>     → voorstel voor de mail (enkel een voorstel; versturen = MailComposer)
 *  GET ?pdf=<id>      → kortlevende link naar de pdf
 *  PATCH { actie }    → soort | voorstel | bewaar | bevestig | heropen | verstuurd | klanttaken | agenda
 * Mails vertrekken nooit vanzelf; de AI stelt enkel voor; taken komen er pas na een klik.
 */

const fout = (e: unknown) => e instanceof SparFout ? NextResponse.json({ error: e.message }, { status: e.status }) : NextResponse.json({ error: safeMessage(e, 'sparrapport') }, { status: 500 })

async function wie(user: { email?: string | null }) {
  const ident = await leesAdminIdentiteit().catch(() => null)
  return ident?.naam || user.email || null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Zelfde regel als de Meeting Inplanner (en de klantfiche voor een klant). Een rapport volgt zijn meeting. */
async function magHier(admin: ReturnType<typeof createAdminSupabaseClient>, ik: { id: string; email?: string | null }, wat: 'meeting' | 'klant' | 'rapport', id: unknown): Promise<boolean> {
  if (!(await vastVoor(ik.id))) return true
  if (wat === 'klant') return magKlantZien(ik.id, String(id ?? ''))
  const rapport = wat === 'rapport' ? await leesRapport(admin, id) : null
  if (rapport && !rapport.meeting_id) return magKlantZien(ik.id, rapport.client_id)
  const meetingId = String((rapport ? rapport.meeting_id : id) ?? '')
  const m = UUID.test(meetingId) ? await leesMeeting(admin, meetingId) : null
  return !!m && magMeetingZien(ik, m)
}
const NIET_GEVONDEN = () => NextResponse.json({ error: 'Niet gevonden.' }, { status: 404 })

export async function GET(req: NextRequest) {
  const user = await requireStaff()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  const r = await plannerRechten()
  if (!r.meetings.bekijken) return NextResponse.json({ error: 'Geen toegang tot de Meeting Inplanner' }, { status: 403 })
  const sp = req.nextUrl.searchParams
  try {
    const admin = createAdminSupabaseClient()
    // Zelfde volgorde als hieronder: nakijken wat we ook echt teruggeven.
    const wat = sp.get('meeting') ? 'meeting' : sp.get('klant') ? 'klant' : 'rapport'
    const id = sp.get('meeting') || sp.get('klant') || sp.get('mail') || sp.get('pdf')
    if (id && !(await magHier(admin, { id: user.id, email: r.persoon?.email }, wat, id))) return NIET_GEVONDEN()
    if (sp.get('meeting')) return NextResponse.json({ ...(await rapportVoorMeeting(admin, String(sp.get('meeting')), user.id)), magAanpassen: r.meetings.aanpassen })
    if (sp.get('klant')) return NextResponse.json({ ...(await sparsessiesVanKlant(admin, String(sp.get('klant')))), magAanpassen: r.meetings.aanpassen })
    if (sp.get('mail')) return NextResponse.json(await mailVoorstel(admin, sp.get('mail'), await wie(user)))
    if (sp.get('pdf')) return NextResponse.json({ url: await pdfLink(admin, await leesRapport(admin, sp.get('pdf'))) })
    return NextResponse.json({ error: 'Kies een meeting of klant.' }, { status: 400 })
  } catch (e) { return fout(e) }
}

export async function PATCH(req: NextRequest) {
  const user = await requireStaff()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  const r = await plannerRechten()
  if (!r.meetings.aanpassen) return NextResponse.json({ error: 'Je mag geen sparrapporten opmaken.' }, { status: 403 })
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const actie = String(b.actie ?? '')
  try {
    const admin = createAdminSupabaseClient()
    // Dezelfde sleutel als de actie zelf gebruikt, zodat een extra veld in de vraag niets opent.
    const opMeeting = actie === 'soort' || actie === 'voorstel' || actie === 'bewaar'
    if (!(await magHier(admin, { id: user.id, email: r.persoon?.email }, opMeeting ? 'meeting' : 'rapport', opMeeting ? b.meeting : b.rapport))) return NIET_GEVONDEN()
    const door = await wie(user)
    const { ip, userAgent } = requestMeta(req)
    const audit = (action: string, id: string, metadata: Record<string, unknown> = {}) => logAudit({
      action, entityType: 'sparrapport', entityId: id, actorUserId: user.id, actorEmail: user.email ?? null, summary: action, ip, userAgent, metadata,
    }).catch(() => null)

    if (actie === 'soort') {
      const m = await zetMeetingSoort(admin, String(b.meeting ?? ''), b.soort)
      await audit('meeting.soort', m.id, { soort: m.meeting_soort })
      return NextResponse.json({ meeting: m })
    }
    if (actie === 'voorstel') return NextResponse.json({ voorstel: await aiVoorstel(admin, String(b.meeting ?? ''), b) })
    if (actie === 'bewaar') return NextResponse.json({ rapport: await bewaarConcept(admin, String(b.meeting ?? ''), b, door) })
    if (actie === 'bevestig') {
      const rapport = await bevestig(admin, b.rapport, door)
      await audit('sparrapport.bevestigd', rapport.id)
      return NextResponse.json({ rapport })
    }
    if (actie === 'heropen') return NextResponse.json({ rapport: await heropen(admin, b.rapport) })
    if (actie === 'verstuurd') {
      const rapport = await markeerVerstuurd(admin, b.rapport, b.email_id, door)
      await audit('sparrapport.verstuurd', rapport.id, { email_id: b.email_id })
      return NextResponse.json({ rapport })
    }
    if (actie === 'klanttaken') {
      const x = await naarKlantTaken(admin, b.rapport, user.id)
      if (x.nieuw) await audit('sparrapport.klanttaken', x.rapport.id, { nieuw: x.nieuw })
      return NextResponse.json(x)
    }
    if (actie === 'agenda') {
      const x = await naarAgenda(admin, b.rapport, { userId: user.id, naam: door })
      if (x.nieuw) await audit('sparrapport.agenda', x.rapport.id, { nieuw: x.nieuw })
      return NextResponse.json(x)
    }
    return NextResponse.json({ error: 'Onbekende actie.' }, { status: 400 })
  } catch (e) { return fout(e) }
}
