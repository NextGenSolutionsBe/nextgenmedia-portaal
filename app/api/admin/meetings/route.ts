import { NextRequest, NextResponse } from 'next/server'
import { wieBenIk, naAfspraak } from '@/lib/bellijsten/server'
import { controleerConflicten } from '@/lib/meetings/kalender-server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { plannerRechten } from '@/lib/meetings/rechten'
import { leesBedrijfFilter } from '@/lib/bedrijven/weergave'
import { pastBijFilter } from '@/lib/bedrijven/model'
import { vastVoor, klantenVoor, magKlantKoppelen, magKaartZien } from '@/lib/bedrijven/afscherming-server'
import { meetingVanVast } from '@/lib/bedrijven/afscherming'
import { bedrijfVanKaart } from '@/lib/opdrachten-kanban'
import { rijenBijIds } from '@/lib/alle-rijen'
import { safeMessage } from '@/lib/api-error'
import { logAudit, requestMeta } from '@/lib/audit'
import { clickupTaakIdUit } from '@/lib/clickup'
import { controleerAgenda } from '@/lib/sales/google-calendar'
import { valideerMeeting, naamZonderKlant, lijktOp, klantAdres, eigenAgenda } from '@/lib/meetings/model'
import { leesMeetingSoort } from '@/lib/sparrapport/model'
import { EIGEN_UITNODIGING } from '@/lib/meetings/uitnodiging'
import { organisatorVan } from '@/lib/meetings/uitnodiging-server'
import { agLijstUit } from '@/lib/agenda/lijst-koppeling'
import { magAfspraak, vasteVerkoop } from '@/lib/sales/afscherming-server'
import { voegNotitieToe } from '@/lib/opdrachten-notities'
import {
  stapGoogle, stapClickup, planHerinnering, bestaatGoogleAfspraak, controleerKoppelingen, type MeetingRij, type HerinneringRij,
} from '@/lib/meetings/server'
import { lijstOfFout, nietTeLezen, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Meetingplanner.
 *  GET                       → meetings met hun laatste herinnering
 *  GET ?opties=1             → klanten, contactpersonen, projecten en agenda's voor het planscherm
 *  GET ?koppelingen=<agenda> → werken Google, ClickUp en Resend? (leest enkel)
 *  GET ?organisator=<agenda> → welke agenda en welk Google-account genodigden als organisator zien
 *  POST                      → meeting inplannen (Google + Meet + uitnodiging, ClickUp, herinnering)
 * Toegang: module 'meetings' (middleware per HTTP-methode én hier nog eens).
 * Tokens en sleutels verlaten de server nooit.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(req: NextRequest) {
  try {
    const user = await requireStaff()
    if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const r = await plannerRechten()
    const persoon = r.persoon
    if (!persoon || !(r.meetings.bekijken || r.verkoop.bekijken)) return NextResponse.json({ error: 'Geen toegang tot de Meeting Inplanner' }, { status: 403 })
    const admin = createAdminSupabaseClient()

    const koppelAgenda = req.nextUrl.searchParams.get('koppelingen')
    if (koppelAgenda !== null) {
      return NextResponse.json({ checks: await controleerKoppelingen(admin, UUID.test(koppelAgenda) ? koppelAgenda : null) })
    }

    const orgAgenda = req.nextUrl.searchParams.get('organisator')
    if (orgAgenda !== null) {
      if (!UUID.test(orgAgenda)) return NextResponse.json({ error: 'Ongeldige agenda' }, { status: 400 })
      const { data: k, error: kFout } = await admin.from('sales_calendar_connections').select('name, account_email, calendar_id, signature_email').eq('id', orgAgenda).maybeSingle()
      nietTeLezen(kFout)
      if (!k) return NextResponse.json({ error: 'Agenda niet gevonden' }, { status: 404 })
      const [g, van] = await Promise.all([
        controleerAgenda(orgAgenda),
        // Sinds 1 dec 2026 stuurt de app de uitnodiging, in naam van wie bij deze agenda hoort.
        organisatorVan(admin, { organisator_naam: String(k.name ?? '').split(/\s+[—-]\s+/)[0] || null, organisator_email: (k.signature_email as string | null) ?? null }),
      ])
      const account = (k.account_email as string | null) ?? null
      return NextResponse.json({
        agenda: g.ok ? g.naam : (k.name as string),
        account,
        van: EIGEN_UITNODIGING ? van : null,
        // Organisator is het Google-account van info@ zelf, of diens agenda.
        viaInfo: [account, k.calendar_id].some((x) => String(x ?? '').toLowerCase() === 'info@nextgenmedia.be'),
      })
    }

    if (req.nextUrl.searchParams.get('opties')) {
      // Vast aan één bedrijf: enkel de klanten en kaarten van dat bedrijf.
      const vast = await vastVoor(user.id)
      const mijnKlanten = vast ? await klantenVoor(user.id, vast) : null
      const antwoorden = await Promise.all([
        admin.from('clients').select('id, company_name, contact_name, email, adres_straat, adres_postcode, adres_gemeente, adres_land').is('archived_at', null).order('company_name').limit(2000),
        admin.from('client_users').select('client_id, name, email').eq('active', true).limit(5000),
        admin.from('opdrachten').select('id, titel, client_id, klant_vrij, status, merk, bedrijf, diensten').order('created_at', { ascending: false }).limit(500),
        admin.from('sales_calendar_connections').select('id, name, status, active, provider, signature_email').eq('active', true).order('name'),
        admin.from('sales_pipelines').select('key, default_calendar_id'),
      ])
      // Niet te lezen: het planvenster gaat dan niet open. Anders ontbreken klanten of komt de meeting in een andere agenda.
      stopBijLeesfout(...antwoorden)
      const [{ data: alleKlanten }, { data: alleContacten }, { data: alleProjecten }, { data: agendas }, { data: pipes }] = antwoorden
      const klanten = mijnKlanten ? (alleKlanten ?? []).filter((k) => mijnKlanten.has((k as { id: string }).id)) : alleKlanten
      const contacten = mijnKlanten ? (alleContacten ?? []).filter((k) => mijnKlanten.has((k as { client_id: string }).client_id)) : alleContacten
      const projecten = vast ? (alleProjecten ?? []).filter((p) => bedrijfVanKaart(p as Parameters<typeof bedrijfVanKaart>[0]) === vast) : alleProjecten
      const ngm = ((pipes ?? []) as { key: string; default_calendar_id: string | null }[]).find((p) => p.key === 'nextgenmedia')
      return NextResponse.json({
        // Adres uit het dossier, om een meeting op locatie snel in te vullen.
        klanten: ((klanten ?? []) as ({ id: string; company_name: string | null; contact_name: string | null; email: string | null } & NonNullable<Parameters<typeof klantAdres>[0]>)[])
          .map((k) => ({ id: k.id, company_name: k.company_name, contact_name: k.contact_name, email: k.email, adres: klantAdres(k) })),
        contacten: contacten ?? [],
        projecten: ((projecten ?? []) as { id: string; titel: string; client_id: string | null; klant_vrij: string | null; status: string | null }[])
          .filter((p) => p.status !== 'geannuleerd'),
        agendas: ((agendas ?? []) as { id: string; name: string; status: string; provider: string }[])
          .filter((a) => a.provider === 'google')
          .map((a) => ({ id: a.id, naam: a.name, gekoppeld: a.status === 'connected' })),
        standaardAgenda: ngm?.default_calendar_id ?? null,
        // Eigen agenda van wie plant (handtekening = eigen adres) gaat voor: de meeting komt in de eigen agenda.
        mijnAgenda: eigenAgenda((agendas ?? []) as { id: string; status: string; provider: string; signature_email: string | null }[], persoon.email),
        ik: { naam: persoon.naam, email: persoon.email },
        rechten: {
          toevoegen: r.meetings.toevoegen,
          aanpassen: r.meetings.aanpassen || r.verkoop.aanpassen,
          meetings: r.meetings.bekijken,
          verkoop: r.verkoop.bekijken,
        },
      })
    }

    // Wie enkel Verkoop heeft, ziet de klantboekingen en de verkoopafspraken.
    // De databank geeft er hoogstens 1000: dan de nieuwste (wat nog komt), en daarna terug op volgorde.
    let q = admin.from('klant_meetings').select('*').order('starts_at', { ascending: false }).limit(1000)
    if (!r.meetings.bekijken) q = q.eq('bron', 'klantboeking')
    const { data, error } = await q
    if (error) throw new Error(error.message)
    // De weergave Alles / Media / Solutions (versie 3): enkel meetings van het gekozen bedrijf (Algemeen en zonder bedrijf: overal).
    const [weergave, vast] = await Promise.all([leesBedrijfFilter(user.id).catch(() => 'alles' as const), vastVoor(user.id)])
    // Vast aan één bedrijf (2 dec 2026): enkel meetings van dat bedrijf, of die hij plande of waar hij zelf bij is.
    const meetings = ((data ?? []) as (MeetingRij & { bedrijf?: string | null; organisator_email?: string | null })[]).reverse()
      .filter((m) => vast ? meetingVanVast(vast, { id: user.id, email: persoon.email }, m) : pastBijFilter(weergave, m.bedrijf ?? null))
    const herinneringen: Record<string, HerinneringRij> = {}
    if (meetings.length) {
      const h = await rijenBijIds<HerinneringRij>(meetings.map((m) => m.id), (blok, a, z) => admin.from('klant_meeting_herinneringen').select('*')
        .in('meeting_id', blok).order('created_at', { ascending: true }).order('id').range(a, z))
      for (const x of h) if (x.meeting_id) herinneringen[x.meeting_id] = x // laatste wint
    }
    const [v, alleAfspraken] = r.verkoop.bekijken ? await Promise.all([vasteVerkoop(user.id), verkoopAfspraken(admin)]) : [null, []]
    const afspraken = v ? alleAfspraken.filter((a) => magAfspraak(v, a.pipeline_id)) : []
    return NextResponse.json({ meetings: meetings.map((m) => ({ ...m, herinnering: herinneringen[m.id] ?? null })), afspraken })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err, 'meetings.GET') }, { status: 500 })
  }
}

/** Een nazorgcall vanuit Levering: de klant van dat Solutions-project mag altijd, ook als hij verder enkel bij Media staat. */
async function klantVanWorkflow(admin: ReturnType<typeof createAdminSupabaseClient>, workflowId: unknown, clientId: string): Promise<boolean> {
  if (!UUID.test(String(workflowId ?? ''))) return false
  const wf = rijOfFout(await admin.from('ngs_workflows').select('project_id').eq('id', String(workflowId)).maybeSingle())
  if (!wf?.project_id) return false
  const p = rijOfFout(await admin.from('ngs_projecten').select('client_id').eq('id', wf.project_id).maybeSingle())
  return p?.client_id === clientId
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireStaff()
    if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const rechten = await plannerRechten()
    const persoon = rechten.persoon
    const b = await req.json().catch(() => ({})) as Record<string, unknown>
    // Een afspraak vanuit een bellijst (Verkoop, 15 dec 2026): wie mag bellen, mag die afspraak ook inplannen.
    const belLeadId = UUID.test(String(b.bel_lead_id ?? '')) ? String(b.bel_lead_id) : null
    if (!persoon || !(rechten.meetings.toevoegen || (belLeadId && rechten.verkoop.toevoegen))) return NextResponse.json({ error: 'Je mag geen meetings inplannen.' }, { status: 403 })
    const admin = createAdminSupabaseClient()

    const sleutel = String(b.aanvraag_sleutel ?? '')
    if (!UUID.test(sleutel)) return NextResponse.json({ error: 'Ongeldige aanvraag. Ververs het scherm en probeer opnieuw.' }, { status: 400 })

    // Zelfde aanvraag opnieuw (dubbele klik, time-out): de bestaande meeting teruggeven.
    const bestaand = rijOfFout(await admin.from('klant_meetings').select('*').eq('aanvraag_sleutel', sleutel).maybeSingle())
    if (bestaand) return NextResponse.json({ meeting: bestaand, herhaald: true })

    const v = valideerMeeting(b)
    if (!v.ok) return NextResponse.json({ error: v.fout }, { status: 400 })
    const w = v.waarde

    // Klant is optioneel; een los e-mailadres volstaat.
    let klantNaam = naamZonderKlant(w.klant_ontvangers)
    let clientId: string | null = null
    if (b.client_id) {
      if (!UUID.test(String(b.client_id))) return NextResponse.json({ error: 'Ongeldige klant.' }, { status: 400 })
      const { data: klant, error: klantFout } = await admin.from('clients').select('id, company_name, contact_name').eq('id', String(b.client_id)).maybeSingle()
      nietTeLezen(klantFout)
      if (!klant || !(await magKlantKoppelen(user.id, klant.id) || await klantVanWorkflow(admin, b.ngs_workflow_id, klant.id))) return NextResponse.json({ error: 'Klant niet gevonden.' }, { status: 404 })
      clientId = klant.id
      klantNaam = klant.company_name || klant.contact_name || klantNaam
    }
    let projectId: string | null = null
    if (b.project_id) {
      if (!UUID.test(String(b.project_id))) return NextResponse.json({ error: 'Ongeldig project.' }, { status: 400 })
      const { data: project, error: projectFout } = await admin.from('opdrachten').select('id').eq('id', String(b.project_id)).maybeSingle()
      nietTeLezen(projectFout)
      if (!project || !(await magKaartZien(user.id, project.id))) return NextResponse.json({ error: 'Project niet gevonden.' }, { status: 404 })
      projectId = project.id
    }
    // Vervolgafspraak van een deal van NextGenSolutions (nieuwe werking, 28 nov 2026).
    let ngsDealId: string | null = null
    if (b.ngs_deal_id) {
      if (!UUID.test(String(b.ngs_deal_id))) return NextResponse.json({ error: 'Ongeldige deal.' }, { status: 400 })
      const { data: deal, error: dealFout } = await admin.from('ngs_deals').select('id').eq('id', String(b.ngs_deal_id)).is('verwijderd_op', null).maybeSingle()
      nietTeLezen(dealFout)
      if (!deal || (await vastVoor(user.id)) === 'nextgenmedia') return NextResponse.json({ error: 'Deal niet gevonden.' }, { status: 404 })
      ngsDealId = deal.id
    }
    // Nazorgcall van een workflow van NextGenSolutions (nieuwe werking fase 4).
    let ngsWorkflowId: string | null = null
    if (b.ngs_workflow_id) {
      if (!UUID.test(String(b.ngs_workflow_id))) return NextResponse.json({ error: 'Ongeldige workflow.' }, { status: 400 })
      const { data: wf, error: wfFout } = await admin.from('ngs_workflows').select('id').eq('id', String(b.ngs_workflow_id)).is('verwijderd_op', null).maybeSingle()
      nietTeLezen(wfFout)
      if (!wf || (await vastVoor(user.id)) === 'nextgenmedia') return NextResponse.json({ error: 'Workflow niet gevonden.' }, { status: 404 })
      ngsWorkflowId = wf.id
    }
    let clickupItemId: string | null = null
    if (String(b.clickup_item ?? '').trim()) {
      clickupItemId = clickupTaakIdUit(b.clickup_item)
      if (!clickupItemId) return NextResponse.json({ error: 'Geen geldig ClickUp-item. Plak de link of het taak-ID.' }, { status: 400 })
    }
    // Lijst in de agenda (3 dec 2026): de afspraak krijgt de kleur van die lijst.
    const lijst = await agLijstUit(admin, b.ag_lijst_id)
    if (!lijst.ok) return NextResponse.json({ error: lijst.fout }, { status: 400 })

    const agendaId = String(b.agenda_id ?? '')
    if (!UUID.test(agendaId)) return NextResponse.json({ error: 'Kies de Google-agenda waarin de meeting komt.' }, { status: 400 })
    const { data: agenda, error: agendaFout } = await admin.from('sales_calendar_connections').select('id, name, status, active, signature_email').eq('id', agendaId).maybeSingle()
    nietTeLezen(agendaFout)
    if (!agenda || agenda.active === false) return NextResponse.json({ error: 'Deze agenda bestaat niet (meer).' }, { status: 400 })
    if (agenda.status !== 'connected') return NextResponse.json({ error: `De Google-koppeling van "${agenda.name}" is verlopen. Koppel ze opnieuw via Verkoop → Agenda. Er is niets ingepland.` }, { status: 400 })

    // Herhaalde aanvraag na herladen (nieuwe sleutel)? Eerst kijken of ze al bestaat.
    if (b.toch_inplannen !== true) {
      const { data: zelfdeStart, error: leesFout } = await admin.from('klant_meetings').select('*').eq('status', 'ingepland').eq('starts_at', w.startsAt)
      // Niet gelezen of ze er al staat: nog niets inplannen, anders krijgen de genodigden misschien een tweede uitnodiging.
      if (leesFout) throw new Error(leesFout.message)
      const dubbel = ((zelfdeStart ?? []) as MeetingRij[]).find((m) => lijktOp(m, w))
      if (dubbel) return NextResponse.json({ error: 'Deze meeting staat al ingepland (zelfde titel, tijd en genodigde).', bestaand: dubbel }, { status: 409 })
    }

    // Gepland vanuit Calendar: vlak vóór het opslaan nagaan of er intussen iets
    // overlapt. Intern mag elk tijdstip, dus dit is een waarschuwing: wie ze
    // gezien heeft, bevestigt met toch_conflict.
    if (b.controleer_vrij === true && b.toch_conflict !== true) {
      const c = await controleerConflicten(admin, { agendaId: agenda.id, start: Date.parse(w.startsAt), eind: Date.parse(w.endsAt), kijker: persoon })
      if (c.lijst.length || !c.betrouwbaar) {
        return NextResponse.json({
          error: c.lijst.length ? 'Er staat al iets in de agenda op dit moment.' : `Conflicten konden niet gecontroleerd worden: ${c.fout}`,
          conflict: true, conflicten: c.lijst, betrouwbaar: c.betrouwbaar,
        }, { status: 409 })
      }
    }

    const organisator = String(b.organisator_naam ?? '').trim().slice(0, 120) || String(agenda.name ?? '').split(/\s+[—-]\s+/)[0] || null
    // Vanuit een bellijst: de lead moet bestaan en er is altijd gekozen voor NextGenMedia of NextGenSolutions
    // (huisstijl van de uitnodiging en de Pipeline waar de kaart komt).
    let belBedrijf: 'nextgenmedia' | 'nextgensolutions' | null = null
    if (belLeadId) {
      belBedrijf = b.bel_bedrijf === 'nextgenmedia' || b.bel_bedrijf === 'nextgensolutions' ? b.bel_bedrijf : null
      if (!belBedrijf) return NextResponse.json({ error: 'Kies of de afspraak voor NextGenMedia of NextGenSolutions is.' }, { status: 400 })
      const { data: lead, error: leadFout } = await admin.from('abm_bedrijven').select('id, lijst_id').eq('id', belLeadId).is('verwijderd_op', null).maybeSingle()
      nietTeLezen(leadFout)
      if (!lead) return NextResponse.json({ error: 'Deze lead bestaat niet (meer).' }, { status: 404 })
      // Wie aan één bedrijf vastzit, plant enkel afspraken voor dat bedrijf, met leads uit zijn lijsten.
      const vastBel = await vastVoor(user.id)
      if (vastBel) {
        const lijstId = (lead as { lijst_id: string | null }).lijst_id
        const lijstBedrijf = lijstId ? (rijOfFout(await admin.from('abm_lijsten').select('bedrijf').eq('id', lijstId).maybeSingle()) as { bedrijf: string | null } | null)?.bedrijf ?? null : null
        if (belBedrijf !== vastBel || lijstBedrijf !== vastBel) return NextResponse.json({ error: 'Deze lead hoort niet bij jouw bedrijf.' }, { status: 403 })
      }
    }
    const rij: Record<string, unknown> = {
      aanvraag_sleutel: sleutel, client_id: clientId, klant_naam: klantNaam, project_id: projectId, clickup_item_id: clickupItemId,
      titel: w.titel, beschrijving: w.beschrijving, starts_at: w.startsAt, ends_at: w.endsAt, tijdzone: w.tijdzone,
      agenda_id: agenda.id, organisator_naam: organisator, organisator_email: agenda.signature_email || null,
      klant_ontvangers: w.klant_ontvangers, deelnemers: w.deelnemers, herinnering_aan: w.herinnering_aan,
      vorm: w.vorm, locatie: w.locatie, met_meet: w.metMeet,
      created_by: user.id, created_by_email: persoon.email,
      ...(ngsDealId ? { ngs_deal_id: ngsDealId } : {}),
      ...(ngsWorkflowId ? { ngs_workflow_id: ngsWorkflowId } : {}),
      ...(lijst.id ? { ag_lijst_id: lijst.id } : {}),
      ...(belBedrijf ? { bedrijf: belBedrijf } : {}),
      // Maandelijks sparren hoort bij een klant (werking versie 3, fase 6b).
      ...(clientId && leesMeetingSoort(b.meeting_soort) ? { meeting_soort: leesMeetingSoort(b.meeting_soort) } : {}),
    }
    let ins: { data: unknown; error: { message: string } | null } = { data: null, error: null }
    for (let i = 0; i < 6; i++) {
      ins = await admin.from('klant_meetings').insert(rij).select('*').single()
      const kol = ins.error?.message.match(/Could not find the '([^']+)' column/)?.[1]
      if (kol && kol in rij) { delete rij[kol]; continue }
      break
    }
    if (ins.error) {
      if (/duplicate|unique|23505/i.test(ins.error.message)) {
        const { data: dubbel } = await admin.from('klant_meetings').select('*').eq('aanvraag_sleutel', sleutel).maybeSingle()
        if (dubbel) return NextResponse.json({ meeting: dubbel, herhaald: true })
      }
      throw new Error(ins.error.message)
    }

    let m = ins.data as MeetingRij
    m = await stapGoogle(admin, m)
    if (m.google_status !== 'ok') {
      // Zoals de afsprakentool: zonder Google-afspraak is de meeting niet ingepland.
      const staat = await bestaatGoogleAfspraak(admin, m)
      if (staat === 'ja') m = await stapGoogle(admin, m)
      if (m.google_status !== 'ok') {
        const reden = m.google_fout ?? 'onbekende fout'
        if (staat === 'nee') {
          const { error: blijft } = await admin.from('klant_meetings').delete().eq('id', m.id)
          // Kon de rij niet weg, dan staat ze nog bij Komend: dan geldt de melding hieronder.
          if (!blijft) return NextResponse.json({ error: `De meeting is niet ingepland: ${reden} Er is geen uitnodiging verstuurd.` }, { status: 502 })
        }
        return NextResponse.json({
          error: `Onduidelijk of Google de afspraak aanmaakte (${reden}). De meeting staat bij Komend met "Agenda mislukt"; probeer daar opnieuw. Er komt nooit een tweede afspraak.`,
          meeting: m,
        }, { status: 502 })
      }
    }
    m = await stapClickup(admin, m)
    if (ngsDealId) {
      // De deal toont de vervolgafspraak; een regel in de tijdlijn.
      try {
        await admin.from('ngs_deals').update({ vervolg_op: m.starts_at, vervolg_meeting_id: m.id, updated_at: new Date().toISOString() }).eq('id', ngsDealId)
        const wanneer = new Date(m.starts_at).toLocaleString('nl-BE', { timeZone: 'Europe/Brussels', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
        await admin.from('ngs_deal_notities').insert({ deal_id: ngsDealId, tekst: `Vervolgafspraak ingepland: ${wanneer}`, soort: 'systeem', door: persoon.naam ?? persoon.email })
      } catch { /* de meeting staat er; de deal toont ze ook via de koppeling */ }
    }
    if (belLeadId && !projectId) {
      // Bellijst → Pipeline (15 dec 2026): de lead staat op Afspraak en de meeting hangt aan een kaart in de Pipeline.
      // Lukt het niet, dan probeert het scherm het meteen opnieuw (twee keer = één keer).
      try {
        const ik = await wieBenIk(admin, { userId: user.id, email: persoon.email, naam: persoon.naam })
        await naAfspraak(admin, belLeadId, m.id, ik, null, belBedrijf, b.bel_kaart !== false)
      } catch (e) { console.warn('[meetings] bellijst koppelen mislukt:', e instanceof Error ? e.message : e) }
    }
    if (projectId) {
      // Agenda → Pipeline (4 dec 2026): de kaart toont dat er een meeting ingepland staat.
      try {
        const wanneer = new Date(m.starts_at).toLocaleString('nl-BE', { timeZone: 'Europe/Brussels', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
        await voegNotitieToe(admin, projectId, `Meeting ingepland: ${m.titel}, ${wanneer}`, 'systeem', { id: user.id, email: persoon.email ?? null, naam: persoon.naam ?? null })
      } catch { /* de meeting staat er; de kaart kent ze via project_id */ }
    }
    let herinnering: HerinneringRij | null = null
    let herinneringFout: string | null = null
    try { herinnering = await planHerinnering(admin, m) } catch (e) { herinneringFout = safeMessage(e, 'meetings.herinnering') }

    const { ip, userAgent } = requestMeta(req)
    await logAudit({
      action: 'meeting.ingepland', entityType: 'klant_meeting', entityId: m.id, actorUserId: user.id, actorEmail: persoon.email,
      summary: `${m.klant_naam}: ${m.titel}`, ip, userAgent,
      metadata: { starts_at: m.starts_at, tijdzone: m.tijdzone, klant: !!clientId, google: m.google_status, clickup: m.clickup_status, herinnering: herinnering?.gepland_voor ?? null },
    })
    return NextResponse.json({ meeting: { ...m, herinnering }, herinneringFout })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err, 'meetings.POST') }, { status: 500 })
  }
}

/**
 * De verkoopafspraken (Appointment setting) voor het overzicht: alles wat nog
 * komt en de laatste 60 dagen. Enkel lezen; bewerken gebeurt in de
 * Calendar met de bestaande regels. Ook hun herinnering staat erbij.
 */
async function verkoopAfspraken(admin: ReturnType<typeof createAdminSupabaseClient>) {
  const sinds = new Date(Date.now() - 60 * 86400000).toISOString()
  const data = await lijstOfFout(admin.from('sales_appointments')
    .select('id, starts_at, ends_at, status, titel, attendee_email, meet_url, external_event_id, clickup_task_id, calendar_id, pipeline_id, lead_id, outcome, adres, sales_leads ( sales_companies ( name ), sales_contacts ( name ) )')
    .gte('ends_at', sinds).order('starts_at', { ascending: true }).limit(500))
  const rijen = data as unknown as {
    id: string; starts_at: string; ends_at: string; status: string; titel: string | null; attendee_email: string | null; meet_url: string | null
    external_event_id: string | null; clickup_task_id: string | null; calendar_id: string | null; pipeline_id: string | null; lead_id: string | null
    outcome: string | null; adres: string | null
    sales_leads?: { sales_companies?: { name?: string } | null; sales_contacts?: { name?: string } | null } | null
  }[]
  const herinneringen: Record<string, HerinneringRij> = {}
  if (rijen.length) {
    const h = await rijenBijIds<HerinneringRij & { afspraak_id: string }>(rijen.map((r) => r.id), (blok, a, z) => admin.from('klant_meeting_herinneringen').select('*')
      .in('afspraak_id', blok).order('created_at', { ascending: true }).order('id').range(a, z))
    for (const x of h) herinneringen[x.afspraak_id] = x
  }
  return rijen.map((a) => ({
    id: a.id, starts_at: a.starts_at, ends_at: a.ends_at, status: a.status, titel: a.titel, attendee_email: a.attendee_email,
    meet_url: a.meet_url, in_google: !!a.external_event_id, clickup_task_id: a.clickup_task_id, calendar_id: a.calendar_id,
    pipeline_id: a.pipeline_id, lead_id: a.lead_id, outcome: a.outcome, adres: a.adres,
    bedrijf: a.sales_leads?.sales_companies?.name ?? null, contact: a.sales_leads?.sales_contacts?.name ?? null,
    herinnering: herinneringen[a.id] ?? null,
  }))
}
