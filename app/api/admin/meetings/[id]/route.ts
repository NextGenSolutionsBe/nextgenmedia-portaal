import { NextRequest, NextResponse } from 'next/server'
import { controleerConflicten } from '@/lib/meetings/kalender-server'
import { GSM_MELDING_MIN } from '@/lib/meetings/kalender'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { plannerRechten, magMeeting } from '@/lib/meetings/rechten'
import { bevestigingOpnieuw } from '@/lib/meetings/klantboeking-server'
import { safeMessage } from '@/lib/api-error'
import { samenLijst } from '@/lib/samen-wijzigen'
import { logAudit, requestMeta } from '@/lib/audit'
import { clickupTaakIdUit } from '@/lib/clickup'
import { haalMeetingEvent, zetGsmMelding } from '@/lib/sales/google-calendar'
import { valideerMeeting, wijzigingen, dag, uur, duurMinuten, naamZonderKlant } from '@/lib/meetings/model'
import {
  leesMeeting, bewaarMeeting, stapGoogle, meldWijzigingKlantboeking, stapClickup, planHerinnering, herinneringOpnieuw, annuleer, annuleerGoogle,
  annuleerClickup, bouwHerinnering, laatsteHerinnering, veiligeFout, type HerinneringRij, type MeetingRij,
} from '@/lib/meetings/server'
import { laadMerkGegevens } from '@/lib/merk-mail-server'
import { leesMeetingSoort } from '@/lib/sparrapport/model'
import { agLijstUit, lijstPad } from '@/lib/agenda/lijst-koppeling'
import { kaartVanId, meldMeetingOpKaart } from '@/lib/agenda/pipeline-server'
import type { PipelineKaart } from '@/lib/agenda/pipeline'
import { magIk } from '@/lib/instellingen/laden'
import { magKaartZien, magKlantKoppelen, magMeetingZien, vastVoor } from '@/lib/bedrijven/afscherming-server'
import { leadVoorMeeting, type MeetingLead } from '@/lib/bellijsten/server'
import { lijstOfFout, nietTeLezen, stopBijLeesfout } from '@/lib/leesfout'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Eén meeting.
 *  GET   → meeting, herinneringen, de mail zoals hij nu zou vertrekken en de
 *          antwoorden van de genodigden (live uit Google)
 *  PATCH → { actie: 'wijzig' | 'annuleer' | 'opnieuw' | 'herinnering_opnieuw', ... }
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
type Antw<T> = { data: T | null; error: { message: string } | null }

async function herinneringen(admin: ReturnType<typeof createAdminSupabaseClient>, id: string): Promise<HerinneringRij[]> {
  return lijstOfFout<HerinneringRij>(admin.from('klant_meeting_herinneringen').select('*').eq('meeting_id', id).order('created_at', { ascending: true }))
}

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireStaff()
    if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const r = await plannerRechten()
    if (!UUID.test(params.id)) return NextResponse.json({ error: 'Meeting niet gevonden' }, { status: 404 })
    const admin = createAdminSupabaseClient()
    const m = await leesMeeting(admin, params.id)
    if (!m || !magMeeting(r, m, 'bekijken') || !(await magMeetingZien({ id: user.id, email: r.persoon?.email }, m))) return NextResponse.json({ error: 'Meeting niet gevonden' }, { status: 404 })
    const lijst = await herinneringen(admin, m.id)
    const laatste = lijst[lijst.length - 1] ?? null
    await laadMerkGegevens() // contactadres, website en voettekst uit Instellingen → Bedrijven
    const mail = bouwHerinnering(m, laatste?.ontvangers?.length ? laatste.ontvangers : m.klant_ontvangers)

    // Wie heeft de uitnodiging al beantwoord? Best-effort: Google mag traag zijn.
    let antwoorden: { email: string; antwoord: string }[] | null = null
    let antwoordenFout: string | null = null
    // Gsm-melding zoals Google ze nu echt op het event heeft (minuten vooraf).
    let gsmLive: number | null | undefined
    if (m.status === 'ingepland' && m.agenda_id && m.google_event_id && m.google_calendar_id) {
      try {
        const ev = await haalMeetingEvent(m.agenda_id, m.google_calendar_id, m.google_event_id)
        antwoorden = ev?.genodigden ?? null
        gsmLive = ev ? ev.gsmMelding : undefined
      } catch (e) { antwoordenFout = veiligeFout(e) }
    }
    // De lead uit de bellijst (enkel voor wie de bellijsten mag zien; wie vastzit: enkel zijn bedrijf).
    const leadVanBellijst = async () => {
      if (!(await magIk('sales', 'bekijken'))) return null
      return leadVoorMeeting(admin, m.id, await vastVoor(user.id))
    }
    const [{ data: klant, error: klantFout }, { data: project, error: projectFout }, { data: mails, error: mailsFout }, agLijst, kaart, belLead] = await Promise.all([
      m.client_id ? admin.from('clients').select('id, company_name').eq('id', m.client_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
      m.project_id ? admin.from('opdrachten').select('id, titel').eq('id', m.project_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
      // Mails aan de deelnemers (vanuit info@), zoals ze in het E-mail Center staan.
      admin.from('email_messages').select('id, created_at, to_email, subject, status, error, from_email, sent_by_email')
        .eq('related_id', m.id).eq('kind', 'meeting_mail').order('created_at', { ascending: false }).limit(20),
      // De lijst in de agenda als pad ("Metaalwerken Bartels › Taken"), voor in het detail. Niet te lezen: gewoon "Lijst".
      lijstPad(admin, m.ag_lijst_id ?? null).catch(() => ({ id: String(m.ag_lijst_id), pad: [] })),
      // De kaart in de Pipeline (naam en fase), als de meeting eraan hangt. Niet gelezen = het veld blijft weg:
      // anders biedt het venster een nieuwe kaart aan voor een meeting die er al een heeft.
      kaartVanId(admin, m.project_id ?? null).catch(() => undefined),
      leadVanBellijst().catch(() => null),
    ]) as [Antw<{ id: string; company_name: string | null }>, Antw<{ id: string; titel: string }>, Antw<unknown[]>, { id: string; pad: string[] } | null, PipelineKaart | null | undefined, MeetingLead | null]
    // Niet te lezen is nooit "Geen klant" of "Nog geen mail": anders krijgt de klant er misschien nog een.
    stopBijLeesfout({ error: klantFout }, { error: projectFout }, { error: mailsFout })

    return NextResponse.json({
      meeting: { ...m, herinnering: laatste }, herinneringen: lijst, mail: { onderwerp: mail.onderwerp, tekst: mail.tekst },
      antwoorden, antwoordenFout, klant, project, kaart, belLead, agLijst, mails: mails ?? [], ...(gsmLive !== undefined ? { gsmLive } : {}),
    })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err, 'meetings.id.GET') }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireStaff()
    if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const rechten = await plannerRechten()
    const persoon = rechten.persoon
    if (!UUID.test(params.id)) return NextResponse.json({ error: 'Meeting niet gevonden' }, { status: 404 })
    const admin = createAdminSupabaseClient()
    let m = await leesMeeting(admin, params.id)
    if (!m || !persoon || !(await magMeetingZien({ id: user.id, email: persoon.email }, m))) return NextResponse.json({ error: 'Meeting niet gevonden' }, { status: 404 })
    if (!magMeeting(rechten, m, 'aanpassen')) return NextResponse.json({ error: 'Je mag deze meeting niet aanpassen' }, { status: 403 })
    const b = await req.json().catch(() => ({})) as Record<string, unknown>
    const actie = String(b.actie ?? '')
    const { ip, userAgent } = requestMeta(req)
    const audit = (action: string, metadata: Record<string, unknown> = {}) => logAudit({
      action, entityType: 'klant_meeting', entityId: m!.id, actorUserId: user.id, actorEmail: persoon.email,
      summary: `${m!.klant_naam}: ${m!.titel}`, ip, userAgent, metadata,
    })
    const antwoord = async (extra: Record<string, unknown> = {}) => {
      // De actie is dan al gebeurd: hier geen fout meer, het venster leest de meeting toch opnieuw.
      const lijst = await herinneringen(admin, m!.id).catch((): HerinneringRij[] => [])
      return NextResponse.json({ meeting: { ...m, herinnering: lijst[lijst.length - 1] ?? null }, herinneringen: lijst, ...extra })
    }
    /** Na een gelukte agenda-stap: wat toen bleef wachten (ClickUp, herinnering) alsnog doen. */
    const vervolg = async (x: MeetingRij): Promise<MeetingRij> => {
      if (x.google_status !== 'ok') return x
      if (x.clickup_status === 'wacht') x = await stapClickup(admin, x)
      if (x.herinnering_aan && !(await laatsteHerinnering(admin, x.id))) await planHerinnering(admin, x)
      return x
    }

    // Enkel de lijst in de agenda (6 dec 2026): voor de kleur en de klant in de agenda. Kan ook bij een
    // voorbije meeting; Google, de genodigden en de herinnering veranderen er niet van.
    if (actie === 'lijst') {
      const l = await agLijstUit(admin, b.ag_lijst_id)
      if (!l.ok) return NextResponse.json({ error: l.fout }, { status: 400 })
      if (l.id === (m.ag_lijst_id ?? null)) return antwoord({ ongewijzigd: true })
      m = await bewaarMeeting(admin, m.id, { ag_lijst_id: l.id })
      await audit('meeting.lijst', { lijst: l.id })
      return antwoord()
    }

    // In de Pipeline (16 dec 2026): de meeting aan een kaart hangen (nieuw of bestaand), vanuit de agenda.
    // Enkel project_id; Google, de genodigden, de klant en de herinnering veranderen er niet van.
    if (actie === 'pipeline') {
      const [nieuw, mag] = await Promise.all([magIk('opdrachten', 'toevoegen'), magIk('opdrachten', 'aanpassen')])
      if (!nieuw && !mag) return NextResponse.json({ error: 'Je hebt geen toegang tot de Pipeline.' }, { status: 403 })
      const opdrachtId = typeof b.opdracht_id === 'string' && UUID.test(b.opdracht_id) ? b.opdracht_id : null
      if (!opdrachtId) return NextResponse.json({ error: 'Kies een kaart in de Pipeline.' }, { status: 400 })
      if (!(await magKaartZien(user.id, opdrachtId))) return NextResponse.json({ error: 'Die kaart bestaat niet (meer) in de Pipeline.' }, { status: 404 })
      const vorige = m.project_id ?? null
      if (vorige !== opdrachtId) {
        m = await bewaarMeeting(admin, m.id, { project_id: opdrachtId })
        try {
          await meldMeetingOpKaart(admin, { kaartId: opdrachtId, vorige, titel: m.titel, startsAt: m.starts_at, door: { id: user.id, email: persoon.email ?? null, naam: persoon.naam ?? null } })
        } catch { /* de meeting hangt eraan; de regel op de kaart is bijzaak */ }
        await audit('meeting.pipeline', { opdracht_id: opdrachtId, vorige })
      }
      return antwoord({ kaart: await kaartVanId(admin, opdrachtId).catch(() => null) })
    }

    if (actie === 'wijzig') {
      if (m.status !== 'ingepland') return NextResponse.json({ error: 'Een geannuleerde meeting kan je niet meer aanpassen.' }, { status: 400 })
      if (new Date(m.starts_at).getTime() <= Date.now()) return NextResponse.json({ error: 'Deze meeting is al begonnen of voorbij.' }, { status: 400 })
      const tz = String(b.tijdzone ?? m.tijdzone ?? 'Europe/Brussels')
      // `gezien` = de mensen die het venster toonde: wie een collega intussen toevoegde of weghaalde, blijft zo.
      const gezien = (b.gezien && typeof b.gezien === 'object' ? b.gezien : {}) as Record<string, unknown>
      const personen = (veld: 'klant_ontvangers' | 'deelnemers') => {
        const nu = m![veld] ?? [], nieuw = b[veld], toonde = gezien[veld]
        return Array.isArray(nieuw) && Array.isArray(toonde) ? samenLijst(nu, toonde as typeof nu, nieuw as typeof nu, (p) => String(p?.email ?? '').trim().toLowerCase()) : nieuw ?? nu
      }
      const invoer = {
        titel: b.titel ?? m.titel, beschrijving: b.beschrijving !== undefined ? b.beschrijving : m.beschrijving, tijdzone: tz,
        dag: b.dag ?? dag(m.starts_at, m.tijdzone), uur: b.uur ?? uur(m.starts_at, m.tijdzone),
        duur_minuten: b.duur_minuten ?? duurMinuten(m.starts_at, m.ends_at), eind_uur: b.eind_uur,
        klant_ontvangers: personen('klant_ontvangers'), deelnemers: personen('deelnemers'),
        herinnering_aan: b.herinnering_aan !== undefined ? b.herinnering_aan : m.herinnering_aan,
        vorm: b.vorm !== undefined ? b.vorm : m.vorm ?? 'online',
        locatie: b.locatie !== undefined ? b.locatie : m.locatie,
        met_meet: b.met_meet !== undefined ? b.met_meet : m.met_meet,
      }
      const v = valideerMeeting(invoer)
      if (!v.ok) return NextResponse.json({ error: v.fout }, { status: 400 })

      // Koppelingen (klant, project, ClickUp-item) zijn optioneel en aanpasbaar.
      let clientId = m.client_id ?? null
      let klantNaam: string | null = null
      if (b.client_id !== undefined) {
        clientId = b.client_id ? String(b.client_id) : null
        if (clientId && !UUID.test(clientId)) return NextResponse.json({ error: 'Ongeldige klant.' }, { status: 400 })
        // Enkel bij een andere klant: de huidige mag altijd meekomen.
        if (clientId && clientId !== (m.client_id ?? null) && !(await magKlantKoppelen(user.id, clientId))) return NextResponse.json({ error: 'Klant niet gevonden.' }, { status: 404 })
      }
      if (clientId) {
        const { data: klant, error: klantFout } = await admin.from('clients').select('company_name, contact_name').eq('id', clientId).maybeSingle()
        nietTeLezen(klantFout)
        if (!klant) return NextResponse.json({ error: 'Klant niet gevonden.' }, { status: 404 })
        klantNaam = klant.company_name || klant.contact_name || null
      }
      klantNaam = klantNaam ?? naamZonderKlant(v.waarde.klant_ontvangers)
      let projectId = m.project_id ?? null
      if (b.project_id !== undefined) {
        projectId = b.project_id ? String(b.project_id) : null
        if (projectId && !UUID.test(projectId)) return NextResponse.json({ error: 'Ongeldig project.' }, { status: 400 })
        if (projectId && projectId !== (m.project_id ?? null) && !(await magKaartZien(user.id, projectId))) return NextResponse.json({ error: 'Project niet gevonden.' }, { status: 404 })
      }
      let clickupItemId = m.clickup_item_id ?? null
      if (b.clickup_item !== undefined) {
        clickupItemId = String(b.clickup_item ?? '').trim() ? clickupTaakIdUit(b.clickup_item) : null
        if (String(b.clickup_item ?? '').trim() && !clickupItemId) return NextResponse.json({ error: 'Geen geldig ClickUp-item. Plak de link of het taak-ID.' }, { status: 400 })
      }
      // Soort (werking versie 3, fase 6b): Maandelijks sparren enkel met een klant.
      const soort = clientId ? (b.meeting_soort !== undefined ? leesMeetingSoort(b.meeting_soort) : (m.meeting_soort ?? null)) : null
      const koppeling = clientId !== (m.client_id ?? null) || projectId !== (m.project_id ?? null) || clickupItemId !== (m.clickup_item_id ?? null) || klantNaam !== m.klant_naam || soort !== (m.meeting_soort ?? null)

      // Lijst in de agenda (3 dec 2026): enkel voor de kleur in de agenda; Google verandert er niet van.
      let agLijst = m.ag_lijst_id ?? null
      if (b.ag_lijst_id !== undefined) {
        const l = await agLijstUit(admin, b.ag_lijst_id)
        if (!l.ok) return NextResponse.json({ error: l.fout }, { status: 400 })
        agLijst = l.id
      }
      const lijstAnders = agLijst !== (m.ag_lijst_id ?? null)

      const w = wijzigingen(m, v.waarde)
      if (!w.iets && !koppeling && !lijstAnders) return antwoord({ ongewijzigd: true })
      // Verplaatst vanuit Calendar: overlapt het nieuwe moment met iets anders
      // (de meeting zelf telt niet)? Intern mag elk tijdstip: een waarschuwing,
      // die je bewust kan negeren met toch_conflict.
      if (w.tijd && b.controleer_vrij === true && b.toch_conflict !== true && m.agenda_id) {
        const c = await controleerConflicten(admin, { agendaId: m.agenda_id, start: Date.parse(v.waarde.startsAt), eind: Date.parse(v.waarde.endsAt), negeer: { meetingId: m.id }, kijker: persoon })
        if (c.lijst.length || !c.betrouwbaar) {
          return NextResponse.json({
            error: c.lijst.length ? 'Er staat al iets in de agenda op dit moment.' : `Conflicten konden niet gecontroleerd worden: ${c.fout}`,
            conflict: true, conflicten: c.lijst, betrouwbaar: c.betrouwbaar,
          }, { status: 409 })
        }
      }
      // Het moment van vóór de wijziging: de mail aan de genodigden zegt dan "Verplaatst" met het oude moment erbij.
      const vorigMoment = { starts_at: m.starts_at, ends_at: m.ends_at }
      m = await bewaarMeeting(admin, m.id, {
        titel: v.waarde.titel, beschrijving: v.waarde.beschrijving, starts_at: v.waarde.startsAt, ends_at: v.waarde.endsAt, tijdzone: v.waarde.tijdzone,
        klant_ontvangers: v.waarde.klant_ontvangers, deelnemers: v.waarde.deelnemers, herinnering_aan: v.waarde.herinnering_aan,
        client_id: clientId, klant_naam: klantNaam, project_id: projectId, clickup_item_id: clickupItemId,
        vorm: v.waarde.vorm, locatie: v.waarde.locatie, met_meet: v.waarde.metMeet,
        ...(soort !== (m.meeting_soort ?? null) ? { meeting_soort: soort } : {}),
        ...(lijstAnders ? { ag_lijst_id: agLijst } : {}),
      })
      // Zelfde Google-afspraak bijwerken (Meet-link blijft, tenzij de meeting op
      // locatie zonder link wordt; genodigden krijgen de update); ClickUp volgt.
      const naarGoogle = w.tijd || w.inhoud || w.genodigden || w.plaats
      if (naarGoogle) {
        m = await stapGoogle(admin, m, { bijwerken: true, verplaatstVan: w.tijd ? vorigMoment : null })
        m = await meldWijzigingKlantboeking(admin, m, w.tijd ? vorigMoment : null)
      }
      if (naarGoogle || koppeling) m = m.google_status === 'ok' ? await stapClickup(admin, m) : m
      let herinneringFout: string | null = null
      try {
        // Al verstuurd en enkel ontvangers gewijzigd of terug aangezet: geen tweede herinnering.
        const opnieuw = w.tijd || ((w.ontvangers || w.herinnering) && (!m.herinnering_aan || !['verzonden', 'bezig'].includes((await laatsteHerinnering(admin, m.id))?.status ?? '')))
        if (opnieuw) await planHerinnering(admin, m)
      } catch (e) { herinneringFout = safeMessage(e, 'meetings.herinnering') }
      await audit('meeting.gewijzigd', { tijd: w.tijd, inhoud: w.inhoud, genodigden: w.genodigden, herinnering: w.herinnering, plaats: w.plaats, koppeling, google: m.google_status, clickup: m.clickup_status })
      const googleFout = naarGoogle && m.google_status !== 'ok'
        ? `Bewaard in de app, maar Google Agenda is NIET bijgewerkt: ${m.google_fout ?? 'onbekende fout'}. Probeer de agenda-stap opnieuw.` : null
      return antwoord({ herinneringFout, googleFout })
    }

    if (actie === 'annuleer') {
      const verwittigen = b.genodigden_verwittigen !== false
      m = await annuleer(admin, m, persoon.email, verwittigen)
      await audit('meeting.geannuleerd', { google: m.google_status, clickup: m.clickup_status, genodigden_verwittigd: verwittigen })
      return antwoord()
    }

    if (actie === 'opnieuw') {
      const stap = String(b.stap ?? '')
      if (m.status === 'geannuleerd') {
        if (stap === 'google') m = await annuleerGoogle(admin, m, b.genodigden_verwittigen !== false)
        else if (stap === 'clickup') m = await annuleerClickup(admin, m)
        else return NextResponse.json({ error: 'Onbekende stap' }, { status: 400 })
      } else if (stap === 'google') {
        const hadLink = !!m.meet_url
        // Een wijziging die eerder bleef hangen (in Google of in de mail): de klant weet ze nog niet.
        const nogTeMelden = m.google_status === 'fout' || !!m.uitnodiging_fout
        m = await stapGoogle(admin, m)
        if (nogTeMelden) m = await meldWijzigingKlantboeking(admin, m)
        // Nieuwe Meet-link: ook in de ClickUp-taak zetten.
        if (!hadLink && m.meet_url && m.clickup_task_id) m = await stapClickup(admin, m)
        m = await vervolg(m)
      } else if (stap === 'clickup') {
        if (m.google_status !== 'ok') return NextResponse.json({ error: 'Eerst moet de afspraak in Google Agenda staan.' }, { status: 400 })
        m = await stapClickup(admin, m)
      } else if (stap === 'herinnering') {
        // Enkel als er nog geen loopt of vertrok (bv. na een mislukte planning); nooit met terugwerkende kracht.
        const vorige = await laatsteHerinnering(admin, m.id)
        if (vorige && vorige.status !== 'geannuleerd') return NextResponse.json({ error: 'Er is al een herinnering gepland of verstuurd voor deze meeting.' }, { status: 400 })
        await planHerinnering(admin, m)
      } else return NextResponse.json({ error: 'Onbekende stap' }, { status: 400 })
      await audit('meeting.stap_opnieuw', { stap, google: m.google_status, clickup: m.clickup_status })
      return antwoord()
    }

    if (actie === 'bevestiging_opnieuw') {
      if (m.bron !== 'klantboeking' || m.status !== 'ingepland') return NextResponse.json({ error: 'Enkel voor geplande klantboekingen.' }, { status: 400 })
      m = await bevestigingOpnieuw(admin, m)
      await audit('klantboeking.bevestiging_opnieuw', { status: m.bevestiging_status })
      if (m.bevestiging_status !== 'verzonden') return NextResponse.json({ error: `Versturen mislukt: ${m.bevestiging_fout ?? 'onbekende fout'}` }, { status: 400 })
      return antwoord()
    }

    if (actie === 'gsm_opnieuw') {
      if (m.status !== 'ingepland' || !m.agenda_id || !m.google_event_id) return NextResponse.json({ error: 'Deze meeting staat (nog) niet in Google Agenda.' }, { status: 400 })
      try {
        const min = await zetGsmMelding(m.agenda_id, m.google_calendar_id, m.google_event_id)
        const ok = min === GSM_MELDING_MIN
        m = await bewaarMeeting(admin, m.id, { gsm_melding_status: ok ? 'ingesteld' : 'mislukt', gsm_melding_fout: ok ? null : 'Google bewaarde de melding niet' })
      } catch (e) {
        m = await bewaarMeeting(admin, m.id, { gsm_melding_status: 'mislukt', gsm_melding_fout: veiligeFout(e) })
      }
      await audit('meeting.gsm_melding', { status: m.gsm_melding_status ?? null })
      if (m.gsm_melding_status !== 'ingesteld') return NextResponse.json({ error: m.gsm_melding_fout ?? 'Melding niet ingesteld' }, { status: 502 })
      return antwoord()
    }

    if (actie === 'herinnering_opnieuw') {
      if (m.status !== 'ingepland') return NextResponse.json({ error: 'De meeting is geannuleerd.' }, { status: 400 })
      const r = await herinneringOpnieuw(admin, m)
      await audit('meeting.herinnering_opnieuw', { uitkomst: r.uitkomst ?? null, fout: r.fout ?? null })
      if (!r.ok && r.fout) return NextResponse.json({ error: r.fout }, { status: 400 })
      return antwoord({ uitkomst: r.uitkomst })
    }

    return NextResponse.json({ error: 'Onbekende actie' }, { status: 400 })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err, 'meetings.id.PATCH') }, { status: 500 })
  }
}
