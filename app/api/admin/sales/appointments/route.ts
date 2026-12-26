import { gebruikerVoorAgenda } from '@/lib/sales/verantwoordelijke'
import { safeMessage } from '@/lib/api-error'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireAdmin, requireStaff } from '@/lib/supabase/server'
import { nietTeLezen, rijOfFout } from '@/lib/leesfout'
import { getOrCreateSetter } from '@/lib/sales/setters'
import { loadCalendar, logLeadEvent, getOrCreateSalesOrg, moveLeadToPipeline, listOwners, type CalendarOwner } from '@/lib/sales/service'
import { isBookable } from '@/lib/sales/availability'
import { APPOINTMENT_STAGE, normaliseerStage } from '@/lib/sales/stages'
import { registreerActiviteit } from '@/lib/sales/activiteiten'
import { createEvent, moveEvent, deleteEvent, werkEventBij } from '@/lib/sales/google-calendar'
import { normalizePhone } from '@/lib/sales/dedupe'
import { bouwAgendaOmschrijving, bouwAgendaTitel, bouwKlantOmschrijving, afspraakMoment, afspraakNotitie } from '@/lib/sales/briefing'
import { listPipelines, defaultPipelineId } from '@/lib/sales/pipelines'
import { magAfspraak, magLeadRij, vasteVerkoop } from '@/lib/sales/afscherming-server'
import { googleKleurId } from '@/lib/sales/merk'
import {
  maakClickupTaak, werkClickupTaakBij, sluitClickupTaak, stuurInterneMelding,
  type AfspraakGegevens,
} from '@/lib/sales/afspraak-sync'
import { logAudit, requestMeta } from '@/lib/audit'
import { leesAdminIdentiteit } from '@/lib/admin-identiteit'
import { afspraakHerinneringBijwerken } from '@/lib/meetings/server'
import { controleerVrij } from '@/lib/meetings/kalender-server'
import { TijdslimietFout } from '@/lib/fetch-met-limiet'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** De uitnodiging is al vertrokken, dus terugdraaien kan niet meer. Zonder de koppeling volgt Google later niet mee. */
const KOPPELING_KWIJT = 'De afspraak staat in Google Agenda, maar de app kon de koppeling niet bewaren. Verzet of annuleer je ze later, doe dat dan ook in Google Agenda zelf.'

/** Hervalidatie: valt dit tijdvak écht binnen een boekbaar (wit) segment? */
async function assertBookable(
  salesClientId: string, start: number, end: number, ownerId: string | null, ignoreApptId?: string,
): Promise<void> {
  const pad = 86400000
  const data = await loadCalendar(salesClientId, start - pad, end + pad, ownerId)
  if (!data) throw new Error('Pipeline niet gevonden')

  // Bij verplaatsen telt de afspraak zelf niet als blokkade: die gaat immers weg
  // van zijn oude plek. We voegen zijn eigen tijd daarom terug toe aan het wit.
  let segments = data.segments
  if (ignoreApptId) {
    const self = data.appointments.find((a) => a.id === ignoreApptId)
    if (self) {
      const s = new Date(self.starts_at).getTime(), e = new Date(self.ends_at).getTime()
      segments = [...segments, { start: s, end: e }]
        .sort((a, b) => a.start - b.start)
        .reduce<{ start: number; end: number }[]>((acc, cur) => {
          const last = acc[acc.length - 1]
          if (last && cur.start <= last.end) last.end = Math.max(last.end, cur.end)
          else acc.push({ ...cur })
          return acc
        }, [])
    }
  }

  if (!isBookable(segments, start, end)) {
    throw new Error('Dit moment is niet (meer) vrij. Ververs de agenda en kies een wit vak.')
  }

  // Dezelfde strikte controle als Calendar: ook ClickUp-meetings en meetings uit
  // de app tellen, en lukt Google of ClickUp niet, dan wordt er niet geboekt.
  if (data.ownerId) {
    const v = await controleerVrij(createAdminSupabaseClient(), { agendaId: data.ownerId, start, eind: end, negeer: { afspraakId: ignoreApptId ?? null } })
    if (!v.vrij) throw new Error(v.reden)
  }

  // Max. aantal afspraken per dag (§8).
  const client = data.client
  if (client.max_per_day > 0) {
    const dayStart = new Date(start); dayStart.setUTCHours(0, 0, 0, 0)
    const sameDay = data.appointments.filter((a) => {
      if (a.id === ignoreApptId) return false
      const t = new Date(a.starts_at).getTime()
      return t >= dayStart.getTime() && t < dayStart.getTime() + 86400000
    })
    if (sameDay.length >= client.max_per_day) {
      throw new Error(`Er staan maximaal ${client.max_per_day} afspraken per dag ingesteld.`)
    }
  }
}

/**
 * Het setterprofiel van wie boekt, of null.
 *
 * Bestaat er al een profiel, dan gebruiken we dat. Bestaat het niet, dan maken
 * we er enkel één aan voor een niet-admin — zie de toelichting bij de aanroep.
 * Faalt dit om welke reden ook, dan geven we null terug: een boeking mag hier
 * nooit op stuklopen, en setter_id blijft altijd als terugval staan.
 */
async function bepaalSetterProfiel(
  admin: ReturnType<typeof createAdminSupabaseClient>,
  actor: { id: string; email?: string | null },
): Promise<string | null> {
  try {
    const data = rijOfFout(await admin.from('sales_setters')
      .select('id').eq('auth_user_id', actor.id).maybeSingle())
    const bestaand = (data as { id: string } | null)?.id
    if (bestaand) return bestaand

    if (await requireAdmin()) return null

    const naam = actor.email?.split('@')[0] ?? 'Appointment setter'
    const nieuw = await getOrCreateSetter(actor.id, naam, actor.email ?? null)
    return nieuw?.id ?? null
  } catch {
    return null
  }
}

// POST — boeken (§5). Transactioneel van opzet: mislukt Google, dan rollen we
// de afspraak terug zodat er nooit een afspraak zonder agenda-item bestaat.
export async function POST(req: NextRequest) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const b = await req.json()

    const start = Number(b.startsAt), end = Number(b.endsAt)
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      return NextResponse.json({ error: 'Ongeldig tijdvak' }, { status: 400 })
    }
    // Wie aan één bedrijf vastzit, boekt enkel voor dat bedrijf.
    const v = await vasteVerkoop(actor.id)
    if (v.vast && (!v.pipelineId || (b.pipelineId && String(b.pipelineId) !== v.pipelineId))) {
      return NextResponse.json({ error: 'Je boekt enkel afspraken voor je eigen bedrijf.' }, { status: 403 })
    }

    // Eén pipeline: het id komt van de server, nooit uit het verzoek.
    const client = await getOrCreateSalesOrg()
    const salesClientId = client.id

    // Welke agenda (persoon)? Zonder keuze pakt loadCalendar de eerste.
    const requestedOwner = b.ownerId ? String(b.ownerId) : null
    const cal = await loadCalendar(salesClientId, start - 864e5, end + 864e5, requestedOwner)
    const ownerId = cal?.ownerId ?? null
    if (!ownerId) return NextResponse.json({ error: 'Koppel eerst een agenda via Appointment setting.' }, { status: 400 })

    // 1) Hervalideren tegen dezelfde berekening als de kalender tekent.
    await assertBookable(salesClientId, start, end, ownerId)

    const admin = createAdminSupabaseClient()
    const leadId = b.leadId ? String(b.leadId) : null

    // Aan wie hangt deze afspraak?
    //
    // We zetten het setterprofiel HIER al, niet pas bij het registreren van de
    // afloop. Deed je dat later, dan heeft elke nog openstaande afspraak geen
    // profiel — precies degene die opgevolgd moeten worden vallen dan uit alle
    // cijfers per setter. Dat was de situatie: álle bestaande afspraken hadden
    // wel setter_id en geen setter_profile_id.
    //
    // Een profiel AANMAKEN doen we enkel voor wie geen admin is, net als in
    // /api/admin/sales/stats. Anders krijgt elke admin die eens voor iemand
    // inboekt een setterprofiel met uurtarief en commissie, en duikt hij op in
    // de setterlijsten.
    const setterProfileId = await bepaalSetterProfiel(admin, actor)

    // Contact + e-mail bepalen. Een handmatig ingevuld adres overschrijft het
    // adres van de lead in de CRM (§5).
    let contactId: string | null = null
    let attendee: string | null = String(b.attendeeEmail ?? '').trim() || null
    let leadStage: string | null = null
    // Voor welk merk is deze afspraak? Standaard het merk van de lead, maar de
    // setter mag dat overrulen: aan de telefoon blijkt soms dat een prospect uit
    // de ene pipeline beter bij het andere merk past. De keuze wordt hieronder
    // wel gecontroleerd tegen onze eigen pipelines.
    let pipelineId: string | null = null
    let leadPipelineId: string | null = null
    if (leadId) {
      const lead = rijOfFout(await admin
        .from('sales_leads')
        .select('id, contact_id, stage_key, pipeline_id, merken, sales_contacts ( id, email )')
        .eq('id', leadId).eq('sales_client_id', salesClientId).maybeSingle())
      if (!lead || !(await magLeadRij(actor.id, lead))) return NextResponse.json({ error: 'Deze lead staat niet in de pipeline' }, { status: 400 })
      contactId = (lead as { contact_id: string | null }).contact_id
      leadStage = (lead as { stage_key: string }).stage_key
      leadPipelineId = (lead as { pipeline_id: string | null }).pipeline_id
      pipelineId = leadPipelineId
      const leadEmail = (lead as { sales_contacts?: { email?: string | null } | null }).sales_contacts?.email ?? null
      if (!attendee) attendee = leadEmail
      else if (contactId && attendee !== leadEmail) {
        await admin.from('sales_contacts').update({ email: attendee }).eq('id', contactId)
      }
    }

    const pipelines = await listPipelines()
    const chosen = pipelines.find((p) => p.id === String(b.pipelineId ?? ''))?.id
    // Een geldige keuze wint van het merk van de lead; anders de lead, anders
    // de standaard. Een onbekend id wordt genegeerd, niet overgenomen.
    pipelineId = v.pipelineId ?? chosen ?? pipelineId ?? await defaultPipelineId()

    // Hoort de gekozen agenda wel bij dit merk? Elke agenda-koppeling kan aan
    // één merk hangen (Marco×NextGenMedia is een andere agenda dan
    // Marco×NextGenSolutions). Een merkloze agenda mag voor beide boeken.
    const agenda = cal?.owners.find((o) => o.id === ownerId) ?? null
    if (agenda?.pipeline_id && agenda.pipeline_id !== pipelineId) {
      const agendaMerk = pipelines.find((p) => p.id === agenda.pipeline_id)?.name ?? 'een ander merk'
      return NextResponse.json({
        error: `De agenda van ${agenda.name ?? 'deze persoon'} hoort bij ${agendaMerk}. Kies de agenda van het juiste merk, of wissel het merk van de afspraak.`,
      }, { status: 400 })
    }

    // 2) Afspraak vastleggen. De exclusion-constraint in de database is de
    //    laatste rem tegen dubbel boeken bij gelijktijdige verzoeken.
    // Wie is verantwoordelijk voor deze afspraak (de closer)? De eigenaar van de
    // agenda — los van wie boekte (setter_id). Nodig voor de closing rate.
    const verantwoordelijkeId = await gebruikerVoorAgenda(admin, ownerId)
    const { data: appt, error: apptErr } = await admin.from('sales_appointments').insert({
      sales_client_id: salesClientId,
      verantwoordelijke_id: verantwoordelijkeId,
      pipeline_id: pipelineId,
      lead_id: leadId,
      contact_id: contactId,
      setter_id: actor.id,
      setter_profile_id: setterProfileId,
      calendar_id: ownerId,
      starts_at: new Date(start).toISOString(),
      ends_at: new Date(end).toISOString(),
      status: 'scheduled',
      notes: String(b.notes ?? '') || null,
      client_note: String(b.clientNote ?? '') || null,
      adres: String(b.adres ?? '').trim() || null,
      attendee_email: attendee,
    }).select('id').single()
    if (apptErr || !appt) {
      const dup = /exclusion|overlap|sales_appt_no_overlap/i.test(apptErr?.message ?? '')
      return NextResponse.json({ error: dup ? 'Er staat al een afspraak op dit moment.' : 'Afspraak opslaan mislukt' }, { status: 409 })
    }
    // Gaat het boeken toch niet door, dan gaat de afspraak weer weg. Lukt ook dat niet, dan zeggen we dat ze er nog staat.
    const haalWeg = async (): Promise<string> => {
      const { error } = await admin.from('sales_appointments').delete().eq('id', appt.id)
      return error ? ' De nieuwe afspraak staat wel nog in Calendar: annuleer ze daar.' : ''
    }
    // Werking versie 3: wie de afspraak zette (scorecard). Standaard wie boekt; vóór de migratie zonder.
    {
      const gekozen = String(b.gezetDoor ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)
      const gezetDoor = gekozen || (await leesAdminIdentiteit().catch(() => null))?.naam || actor.email || null
      if (gezetDoor) await admin.from('sales_appointments').update({ gezet_door: gezetDoor }).eq('id', appt.id).then(() => null, () => null)
    }

    // 2b) Nacontrole over de ZUSTER-agenda's. De exclusion-constraint werkt per
    //     agenda-koppeling, maar "Marco × NextGenMedia" en "Marco ×
    //     NextGenSolutions" zijn twee koppelingen op hetzelfde Google-account:
    //     boeken twee setters exact tegelijk hetzelfde slot op die twee, dan
    //     ziet de constraint geen botsing en staat Marco twee keer geboekt.
    //     Daarom kijken we ná onze insert nog één keer of er een overlappende
    //     afspraak op een zuster-agenda staat; zo ja, trekken we de onze terug.
    //     (Kruisen twee verzoeken elkaar exact, dan zien beide de ander en
    //     trekken beide terug — een niet-boeking is altijd veiliger dan een
    //     dubbele boeking.)
    const zusterIds = (cal?.owners ?? [])
      .filter((o) => o.id !== ownerId && !!agenda?.account_email && o.account_email === agenda.account_email)
      .map((o) => o.id)
    if (zusterIds.length > 0) {
      const { data: botsing, error: botsFout } = await admin.from('sales_appointments')
        .select('id')
        .in('calendar_id', zusterIds)
        .neq('status', 'cancelled')
        .lt('starts_at', new Date(end).toISOString())
        .gt('ends_at', new Date(start).toISOString())
        .limit(1)
      // Niet kunnen nakijken = niet boeken: er is nog geen uitnodiging vertrokken.
      if (botsFout) {
        return NextResponse.json({ error: `De andere agenda kon niet nagekeken worden, dus de afspraak is niet geboekt. Probeer het opnieuw.${await haalWeg()}` }, { status: 503 })
      }
      if ((botsing ?? []).length > 0) {
        return NextResponse.json({
          error: `${agenda?.name ?? 'Deze persoon'} heeft op dit moment al een afspraak in zijn andere agenda.${await haalWeg()}`,
        }, { status: 409 })
      }
    }

    // 3) Google-event aanmaken. Mislukt dit → afspraak terugdraaien.
    let meetUrl: string | null = null
    // Buiten de try: de ClickUp-taak en de interne melding (stap 3b) hebben
    // dezelfde gegevens nodig, en die stappen mogen de afspraak nooit
    // terugrollen — dus die staan bewust ná het try/catch-blok.
    let gegevens: AfspraakGegevens | null = null
    const waarschuwingen: string[] = []
    try {
      // Alles wat de closer nodig heeft komt in het agenda-item zelf: hij
      // opent 's ochtends zijn agenda en mag daarvoor de app niet in hoeven.
      const { data: infoRow, error: infoFout } = leadId
        ? await admin.from('sales_leads')
          .select('sales_companies ( name ), sales_contacts ( name, phone, mobile, email )')
          .eq('id', leadId).maybeSingle()
        : { data: null, error: null }
      // Zonder die gegevens zou de uitnodiging op naam van "Prospect" vertrekken: dan liever niet boeken.
      if (infoFout) throw new Error('de gegevens van de lead konden niet gelezen worden. Probeer het opnieuw.')
      const info = infoRow as {
        sales_companies?: { name?: string } | null
        sales_contacts?: { name?: string; phone?: string; mobile?: string; email?: string } | null
      } | null
      const company = info?.sales_companies?.name ?? 'Prospect'
      const c = info?.sales_contacts ?? null
      const merk = pipelines.find((p) => p.id === pipelineId)?.name ?? null

      const briefing = {
        bedrijf: company,
        contact: c?.name ?? null,
        telefoon: c?.mobile || c?.phone || null,
        email: c?.email || attendee || null,
        adres: String(b.adres ?? '').trim() || null,
        merk,
        setter: actor.email ?? null,
        briefing: String(b.notes ?? '').trim() || null,
        klantNotitie: String(b.clientNote ?? '').trim() || null,
        // Zo mailt de prospect naar bram@ (en niet naar het Gmail-account van de agenda).
        closerNaam: agenda?.name?.split(/\s+[—-]\s+/)[0] ?? null,
        closerEmail: (agenda as { signature_email?: string | null } | null)?.signature_email ?? null,
      }

      // Titel: wat de setter intikte, anders "Bedrijf — Merk". De prospect
      // ziet deze titel in zijn uitnodiging, dus hij is instelbaar. Het merk
      // hoort er ALTIJD in — beide merken boeken in dezelfde agenda per
      // persoon, dus zonder merk in de titel weet je in Google niet meer
      // voor welk bedrijf de afspraak is.
      const eigenTitel = String(b.titel ?? '').trim().slice(0, 120)
      let titel = eigenTitel || bouwAgendaTitel(briefing)
      if (merk && !titel.toLowerCase().includes(merk.toLowerCase())) {
        titel = `${titel} — ${merk}`
      }

      /**
       * Omschrijving hangt af van wie meekijkt. MET genodigde leest de
       * prospect de tekst mee in zijn uitnodiging → de nette klantversie
       * (adres, merk, afspraken, Meet); de interne briefing gaat dan enkel
       * naar ClickUp en de interne melding. ZONDER genodigde is het event
       * puur intern en blijft de volledige briefing gewoon staan.
       */
      const ev = await createEvent(ownerId, {
        summary: titel,
        description: attendee ? bouwKlantOmschrijving(briefing) : bouwAgendaOmschrijving(briefing),
        location: briefing.adres,
        startsAt: start, endsAt: end, timezone: client.timezone,
        attendeeEmail: attendee, withMeet: b.withMeet !== false,
        // Geel blok = NextGenMedia, blauw blok = NextGenSolutions — dezelfde
        // kleuren als de mappen in ClickUp.
        colorId: googleKleurId(pipelines.find((p) => p.id === pipelineId)?.key),
      })
      meetUrl = ev.meetUrl
      const { error: koppelFout } = await admin.from('sales_appointments')
        .update({ external_event_id: ev.eventId, meet_url: ev.meetUrl }).eq('id', appt.id)
      if (koppelFout) waarschuwingen.push(KOPPELING_KWIJT)
      // Titel apart en best-effort: de kolom bestaat pas na de migratie, en
      // een boeking mag daar nooit op stuklopen. Bestaat ze en is een eigen titel niet bewaard, dan zeggen we het:
      // een latere aanpassing zou anders de standaardtitel in Google Agenda zetten.
      const { error: titelFout } = await admin.from('sales_appointments').update({ titel }).eq('id', appt.id)
      if (eigenTitel && titelFout && !/could not find|does not exist/i.test(titelFout.message)) waarschuwingen.push('De titel kon niet bewaard worden in de app. Open de afspraak, vul de titel opnieuw in en bewaar.')

      gegevens = {
        apptId: appt.id as string,
        startMs: start, endMs: end,
        bedrijf: company,
        contact: briefing.contact,
        telefoon: briefing.telefoon,
        email: briefing.email,
        adres: briefing.adres,
        meetUrl: ev.meetUrl,
        notities: briefing.briefing,
        agendaNaam: agenda?.name ?? null,
        setterEmail: actor.email ?? null,
      }
    } catch (e) {
      const nog = await haalWeg()
      return NextResponse.json({ error: `De afspraak is niet geboekt: ${e instanceof Error ? e.message : 'agenda-fout'}${nog}` }, { status: 502 })
    }

    // 3b) De afspraak in de agenda van de app (lijst van het merk) + interne melding naar
    //     het merk-adres. Best-effort en parallel: de afspraak staat al vast in
    //     de database én in Google — wat hier misgaat wordt een waarschuwing op
    //     het scherm, nooit een mislukte boeking.
    if (gegevens) {
      const pipeline = pipelines.find((p) => p.id === pipelineId) ?? null
      const [taakW, mailW] = await Promise.all([
        maakClickupTaak(pipeline, agenda?.clickup_assignee_id ?? null, gegevens),
        stuurInterneMelding(pipeline, gegevens),
      ])
      for (const w of [taakW, mailW]) if (w) waarschuwingen.push(w)
    }

    // 4) DE KOPPELING (§6): een geslaagde boeking — en alleen dat — zet de lead
    //    op "Afspraak ingepland".
    if (leadId) {
      await admin.from('sales_leads').update({ stage_key: APPOINTMENT_STAGE }).eq('id', leadId)
      // Vanaf "Afspraak gepland" hoort er een verantwoordelijke bij: nog niemand
      // gekoppeld → de eigenaar van de agenda (de closer).
      try {
        const l = rijOfFout(await admin.from('sales_leads').select('assigned_to').eq('id', leadId).maybeSingle())
        if (!(l as { assigned_to?: string | null } | null)?.assigned_to) {
          const closer = await gebruikerVoorAgenda(admin, ownerId)
          if (closer) await admin.from('sales_leads').update({ assigned_to: closer }).eq('id', leadId)
        }
      } catch { /* toewijzen is extra — de boeking staat vast */ }
      // Eén activiteit "afspraak gepland" mét afspraak-id (verplaatsen maakt
      // er nooit een tweede), plus de fasewissel als aparte regel.
      await registreerActiviteit(admin, {
        leadId, medewerkerId: actor.id, medewerkerEmail: actor.email ?? null,
        type: 'afspraak_gepland', afspraakId: appt.id as string,
        extra: `${afspraakMoment(start, client.timezone)}${agenda?.name ? ` (agenda ${agenda.name})` : ''}`,
      })
      if (normaliseerStage(leadStage) !== APPOINTMENT_STAGE) {
        await registreerActiviteit(admin, {
          leadId, medewerkerId: actor.id, medewerkerEmail: actor.email ?? null,
          type: 'fase_gewijzigd', vanFase: normaliseerStage(leadStage), naarFase: APPOINTMENT_STAGE,
        })
      }
      // De briefing hoort óók op de tijdlijn van de lead (en dus in "laatste
      // notitie"). Tot nu stond ze enkel op de afspraak en in Google/ClickUp/
      // mail, waardoor de app "niets genoteerd" toonde.
      const notitie = afspraakNotitie({ startMs: start, briefing: String(b.notes ?? ''), klantNotitie: String(b.clientNote ?? ''), timeZone: client.timezone })
      if (notitie) await logLeadEvent(leadId, { kind: 'note', body: notitie, actorId: actor.id, actorEmail: actor.email ?? null })
    }

    // 4b) Boek je een lead voor het ándere merk, dan hoort die lead daar
    //     voortaan ook thuis: blijkt aan de telefoon dat iemand uit de ene
    //     pipeline beter bij het andere past, dan verhuist hij mee.
    if (leadId && pipelineId && leadPipelineId && pipelineId !== leadPipelineId) {
      const moved = await moveLeadToPipeline(leadId, pipelineId)
      if (moved.ok) {
        await logLeadEvent(leadId, {
          kind: 'system', body: 'Verhuisd naar het merk van de geboekte afspraak',
          actorId: actor.id, actorEmail: actor.email ?? null,
        })
      } else {
        waarschuwingen.push(`De afspraak staat geboekt, maar de lead kon niet mee verhuizen: ${moved.error}`)
      }
    }

    const meta = requestMeta(req)
    await logAudit({
      action: 'sales.appointment.book', entityType: 'sales_appointment', entityId: appt.id as string,
      summary: `Verkoop: afspraak geboekt voor ${client.name}`,
      actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'admin',
      ip: meta.ip, userAgent: meta.userAgent,
    })

    // Herinneringsmail 24 uur vooraf (Meeting Inplanner). Best-effort: werpt nooit.
    if (!(await afspraakHerinneringBijwerken(admin, appt.id as string))) waarschuwingen.push('De herinneringsmail kon niet gepland worden. Plan ze in de Meeting Inplanner.')

    return NextResponse.json({
      ok: true, id: appt.id, meetUrl,
      waarschuwing: waarschuwingen.length ? waarschuwingen.join('\n') : null,
    })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// PATCH — een afspraak bewerken (§5): tijd, lead, merk, agenda (persoon),
// titel, briefing, klantnotitie, adres, Meet-link en genodigde.
//
// Enkel wat meegestuurd wordt verandert. Het tijdvak wordt enkel opnieuw
// gecontroleerd als het uur of de agenda wijzigt — een typfout in de briefing
// rechtzetten mag niet mislukken omdat de werkuren sindsdien veranderden.
export async function PATCH(req: NextRequest) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const b = await req.json()
    const id = String(b.id ?? '')
    const metTijd = b.startsAt !== undefined || b.endsAt !== undefined
    let start = Number(b.startsAt), end = Number(b.endsAt)
    if (!id || (metTijd && (!Number.isFinite(start) || !Number.isFinite(end) || end <= start))) {
      return NextResponse.json({ error: 'Ongeldig tijdvak' }, { status: 400 })
    }

    const admin = createAdminSupabaseClient()
    // '*': clickup_task_id en titel bestaan pas na de migratie; een vaste
    // kolomlijst zou dan de hele query breken.
    const { data: appt, error: apptFout } = await admin.from('sales_appointments')
      .select('*')
      .eq('id', id).maybeSingle() as { error: { message: string; code?: string } | null; data: {
        id: string; sales_client_id: string; external_event_id: string | null
        status: string; calendar_id: string | null; lead_id: string | null
        starts_at: string; ends_at: string; pipeline_id: string | null
        clickup_task_id?: string | null; attendee_email: string | null
        adres: string | null; notes: string | null; meet_url: string | null
        client_note?: string | null; titel?: string | null; setter_id?: string | null; bevestigd_op?: string | null
      } | null }
    nietTeLezen(apptFout)
    const v = await vasteVerkoop(actor.id)
    if (!appt || !magAfspraak(v, appt.pipeline_id)) return NextResponse.json({ error: 'Afspraak niet gevonden' }, { status: 404 })
    if (v.vast && b.pipelineId && String(b.pipelineId) !== v.pipelineId) {
      return NextResponse.json({ error: 'Je werkt enkel met afspraken van je eigen bedrijf.' }, { status: 403 })
    }
    if (appt.status === 'cancelled') return NextResponse.json({ error: 'Deze afspraak is geannuleerd' }, { status: 400 })

    const org = await getOrCreateSalesOrg()
    // Zonder uur in de vraag blijft de afspraak staan waar ze nu staat, ook als een collega ze intussen verzette.
    if (!metTijd) { start = new Date(appt.starts_at).getTime(); end = new Date(appt.ends_at).getTime() }
    const tijdGewijzigd = start !== new Date(appt.starts_at).getTime() || end !== new Date(appt.ends_at).getTime()

    // ── Agenda (persoon) wisselen ───────────────────────────────────────────
    const owners = await listOwners(appt.sales_client_id)
    let nieuweAgenda: CalendarOwner | null = null
    if (b.ownerId && String(b.ownerId) !== (appt.calendar_id ?? '')) {
      nieuweAgenda = owners.find((o) => o.id === String(b.ownerId)) ?? null
      if (!nieuweAgenda) return NextResponse.json({ error: 'Deze agenda bestaat niet (meer).' }, { status: 400 })
      if (nieuweAgenda.status !== 'connected') {
        return NextResponse.json({ error: `De agenda van ${nieuweAgenda.name} is niet (meer) verbonden met Google. Koppel ze eerst opnieuw.` }, { status: 400 })
      }
    }
    const doelAgendaId = nieuweAgenda?.id ?? appt.calendar_id
    if (tijdGewijzigd || nieuweAgenda) {
      await assertBookable(appt.sales_client_id, start, end, doelAgendaId, id)
    }

    const tekst = (v: unknown, max: number): string | null => String(v ?? '').trim().slice(0, max) || null
    const patch: Record<string, unknown> = {
      starts_at: new Date(start).toISOString(),
      ends_at: new Date(end).toISOString(),
    }
    if (nieuweAgenda) {
      patch.calendar_id = nieuweAgenda.id
      // Andere agenda = andere closer (tenzij die al bevestigd/gecorrigeerd werd).
      const nieuweVerantwoordelijke = await gebruikerVoorAgenda(admin, nieuweAgenda.id)
      if (nieuweVerantwoordelijke && !(appt as { aanwezigheid?: string | null }).aanwezigheid) patch.verantwoordelijke_id = nieuweVerantwoordelijke
    }
    if (b.notes !== undefined) patch.notes = tekst(b.notes, 4000)
    if (b.clientNote !== undefined) patch.client_note = tekst(b.clientNote, 2000)
    if (b.adres !== undefined) patch.adres = tekst(b.adres, 300)
    if (b.meetUrl !== undefined) {
      const url = tekst(b.meetUrl, 500)
      if (url && !/^https?:\/\/\S+$/i.test(url)) {
        return NextResponse.json({ error: 'De online link moet met https:// beginnen.' }, { status: 400 })
      }
      patch.meet_url = url
    }
    const nieuweTitel: string | null | undefined = b.titel !== undefined ? tekst(b.titel, 120) : undefined

    // Merk mag ook bij het bewerken nog wisselen.
    const allPipelines = await listPipelines()
    const wantedPipeline = allPipelines.find((p) => p.id === String(b.pipelineId ?? ''))?.id

    // Lead wisselen mag mee in dezelfde bewerking. De afspraak erft dan ook het
    // merk van die lead — anders zou de verkeerde brochure meegaan.
    if ('leadId' in b) {
      const newLeadId: string | null = b.leadId ? String(b.leadId) : null
      if (newLeadId) {
        const lead = rijOfFout(await admin.from('sales_leads')
          .select('id, contact_id, pipeline_id, merken, sales_contacts ( email )')
          .eq('id', newLeadId).eq('sales_client_id', appt.sales_client_id as string).maybeSingle())
        if (!lead) return NextResponse.json({ error: 'Deze lead staat niet in de pipeline' }, { status: 400 })
        if (newLeadId !== appt.lead_id) {
          if (!(await magLeadRij(actor.id, lead))) return NextResponse.json({ error: 'Deze lead staat niet in de pipeline' }, { status: 400 })
          patch.lead_id = newLeadId
          patch.contact_id = (lead as { contact_id: string | null }).contact_id
          patch.pipeline_id = (lead as { pipeline_id: string | null }).pipeline_id
          const leadEmail = (lead as { sales_contacts?: { email?: string | null } | null }).sales_contacts?.email ?? null
          if (leadEmail) patch.attendee_email = leadEmail
        }
      } else if (appt.lead_id) {
        patch.lead_id = null
      }
    }
    if (typeof b.attendeeEmail === 'string') {
      const mail = b.attendeeEmail.trim() || null
      if (mail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) {
        return NextResponse.json({ error: 'Het e-mailadres van de genodigde klopt niet.' }, { status: 400 })
      }
      patch.attendee_email = mail
    }
    // Een uitdrukkelijke merkkeuze wint van wat de lead zegt.
    if (wantedPipeline) patch.pipeline_id = wantedPipeline
    // Een lead van beide bedrijven neemt de afspraak niet mee naar het andere.
    else if (v.pipelineId && 'pipeline_id' in patch) patch.pipeline_id = v.pipelineId

    // Zelfde regel als bij het boeken: hoort de agenda bij één merk, dan kan de
    // afspraak niet naar het ándere merk — anders staat een NextGenSolutions-
    // afspraak in de NextGenMedia-agenda.
    const huidigeAgenda = owners.find((o) => o.id === appt.calendar_id) ?? null
    const agendaRij = nieuweAgenda ?? huidigeAgenda
    const doelPipelineId = (patch.pipeline_id as string | null | undefined) ?? appt.pipeline_id
    if (agendaRij?.pipeline_id && doelPipelineId && agendaRij.pipeline_id !== doelPipelineId) {
      const agendaMerk = allPipelines.find((p) => p.id === agendaRij.pipeline_id)?.name ?? 'een ander merk'
      return NextResponse.json({
        error: nieuweAgenda
          ? `De agenda van ${agendaRij.name} hoort bij ${agendaMerk}. Kies een agenda van het juiste merk, of wissel ook het merk.`
          : `De agenda van ${agendaRij.name ?? 'deze persoon'} hoort bij ${agendaMerk}. Kies een agenda van het juiste merk (veld Agenda), of boek de afspraak opnieuw.`,
      }, { status: 400 })
    }

    // Wat verandert er inhoudelijk (voor Google, ClickUp en de tijdlijn)?
    const vorig = appt as unknown as Record<string, unknown>
    const LABELS: Record<string, string> = {
      notes: 'briefing', client_note: 'afspraken met de prospect', adres: 'adres', meet_url: 'online link',
      attendee_email: 'genodigde', lead_id: 'lead', pipeline_id: 'merk',
    }
    const gewijzigd = Object.keys(LABELS).filter((k) => k in patch && (patch[k] ?? null) !== (vorig[k] ?? null))
    const titelGewijzigd = nieuweTitel !== undefined && nieuweTitel !== (appt.titel ?? null)
    const detailsGewijzigd = gewijzigd.length > 0 || titelGewijzigd

    // Effectieve waarden na deze bewerking.
    const eff = {
      leadId: ('lead_id' in patch ? patch.lead_id : appt.lead_id) as string | null,
      pipelineId: doelPipelineId ?? null,
      notes: ('notes' in patch ? patch.notes : appt.notes) as string | null,
      clientNote: ('client_note' in patch ? patch.client_note : appt.client_note ?? null) as string | null,
      adres: ('adres' in patch ? patch.adres : appt.adres) as string | null,
      meetUrl: ('meet_url' in patch ? patch.meet_url : appt.meet_url) as string | null,
      attendee: ('attendee_email' in patch ? patch.attendee_email : appt.attendee_email) as string | null,
      titel: (nieuweTitel !== undefined ? nieuweTitel : appt.titel ?? null) as string | null,
    }
    const nieuwePipeline = allPipelines.find((p) => p.id === eff.pipelineId) ?? null

    // Lead-, setter- en merkgegevens voor het agenda-item en de ClickUp-taak. Lezen vóór het bewaren: lukt dat
    // niet, dan verandert er niets (anders kwam de afspraak bij de prospect op naam van "Prospect" te staan).
    const infoRow = eff.leadId
      ? rijOfFout(await admin.from('sales_leads')
        .select('sales_companies ( name ), sales_contacts ( name, phone, mobile, email )')
        .eq('id', eff.leadId).maybeSingle())
      : null
    const info = infoRow as {
      sales_companies?: { name?: string } | null
      sales_contacts?: { name?: string; phone?: string; mobile?: string; email?: string } | null
    } | null

    const { error } = await admin.from('sales_appointments').update(patch).eq('id', id)
    if (error) {
      const dup = /exclusion|overlap/i.test(error.message)
      return NextResponse.json({ error: dup ? 'Er staat al een afspraak op dit moment in die agenda.' : 'Opslaan mislukt' }, { status: 409 })
    }

    let setterEmail: string | null = null
    if (appt.setter_id && (detailsGewijzigd || nieuweAgenda)) {
      try {
        const { data: u } = await admin.auth.admin.getUserById(appt.setter_id)
        setterEmail = u?.user?.email ?? null
      } catch { /* enkel voor "Ingeboekt door" */ }
    }
    const bouwEvent = (meetInTekst: string | null) => {
      const briefing = {
        bedrijf: info?.sales_companies?.name ?? 'Prospect',
        contact: info?.sales_contacts?.name ?? null,
        telefoon: info?.sales_contacts?.mobile || info?.sales_contacts?.phone || null,
        email: info?.sales_contacts?.email || eff.attendee || null,
        adres: eff.adres, merk: nieuwePipeline?.name ?? null, setter: setterEmail,
        briefing: eff.notes, klantNotitie: eff.clientNote, meetUrl: meetInTekst,
        closerNaam: agendaRij?.name?.split(/\s+[—-]\s+/)[0] ?? null,
        closerEmail: (agendaRij as { signature_email?: string | null } | null)?.signature_email ?? null,
      }
      let titel = eff.titel || bouwAgendaTitel(briefing)
      if (briefing.merk && !titel.toLowerCase().includes(briefing.merk.toLowerCase())) titel = `${titel} — ${briefing.merk}`
      return {
        summary: titel,
        description: eff.attendee ? bouwKlantOmschrijving(briefing) : bouwAgendaOmschrijving(briefing),
      }
    }

    const waarschuwingen: string[] = []
    /** Weigert Google een nieuw uur of een andere agenda, dan gaat de afspraak in de app terug zoals ze was: app en agenda zeggen altijd hetzelfde. */
    const terugZoalsZeWas = async (e: unknown, wie = 'de agenda') => {
      const reden = `${wie} gaf een fout (${e instanceof Error ? e.message : 'onbekend'}).`
      const terug: Record<string, unknown> = {}
      for (const k of Object.keys(patch)) terug[k] = vorig[k] ?? null
      const { error: terugFout } = await admin.from('sales_appointments').update(terug).eq('id', id)
      // Kwam er geen antwoord, dan weten we niet of Google ze toch verzette.
      if (e instanceof TijdslimietFout && !terugFout) return NextResponse.json({ error: 'Google antwoordde niet op tijd. In de app staat de afspraak nog zoals ze was. Kijk in Google Agenda of ze daar ook nog juist staat.' }, { status: 502 })
      return NextResponse.json({
        error: terugFout
          ? `In Google Agenda is niets gewijzigd: ${reden} In de app staat de wijziging wel al en terugzetten lukte niet. Open de afspraak en kijk dag, uur en agenda na.`
          : `Niets gewijzigd: ${reden}`,
      }, { status: 502 })
    }
    if (nieuweAgenda) {
      /**
       * Andere persoon = ander Google-agenda. Eerst het nieuwe event maken; pas
       * als dat lukt het oude weghalen. Mislukt Google, dan zetten we de
       * afspraak in de app terug zoals ze was — nooit een afspraak die in de
       * app bij Marco staat en in Google nog bij Bram.
       */
      const eigenMeet = 'meet_url' in patch && (patch.meet_url ?? null) !== (appt.meet_url ?? null)
      const googleMeet = !!appt.meet_url && /meet\.google\.com/i.test(appt.meet_url) && !eigenMeet
      try {
        const ev = await createEvent(nieuweAgenda.id, {
          ...bouwEvent(googleMeet ? null : eff.meetUrl),
          location: eff.adres, startsAt: start, endsAt: end, timezone: org.timezone,
          attendeeEmail: eff.attendee, withMeet: googleMeet,
          colorId: googleKleurId(nieuwePipeline?.key),
        })
        const bij: Record<string, unknown> = { external_event_id: ev.eventId }
        if (googleMeet && ev.meetUrl) { bij.meet_url = ev.meetUrl; eff.meetUrl = ev.meetUrl }
        const { error: koppelFout } = await admin.from('sales_appointments').update(bij).eq('id', id)
        if (koppelFout) waarschuwingen.push(KOPPELING_KWIJT)
      } catch (e) {
        return terugZoalsZeWas(e, `de agenda van ${nieuweAgenda.name}`)
      }
      if (appt.external_event_id && appt.calendar_id) {
        const reden = await deleteEvent(appt.calendar_id, appt.external_event_id)
        if (reden) waarschuwingen.push(`De afspraak staat in de nieuwe agenda, maar het oude item kon niet weg uit Google Agenda (${reden}). Verwijder het daar zelf.`)
      }
    } else if (appt.external_event_id && appt.calendar_id) {
      if (tijdGewijzigd && !detailsGewijzigd) {
        try {
          await moveEvent(appt.calendar_id, appt.external_event_id, start, end, org.timezone, !!appt.attendee_email)
        } catch (e) {
          return terugZoalsZeWas(e)
        }
      }
      if (detailsGewijzigd) {
        try {
          await werkEventBij(appt.calendar_id, appt.external_event_id, {
            ...bouwEvent(eff.meetUrl),
            location: eff.adres,
            attendeeEmail: gewijzigd.includes('attendee_email') ? eff.attendee : undefined,
            metGenodigde: !!eff.attendee,
            // Uur en details samen: de genodigde hoort het nieuwe uur altijd, en maar één keer.
            tijd: tijdGewijzigd ? { start, eind: end, zone: org.timezone } : null,
          })
        } catch (e) {
          if (tijdGewijzigd) return terugZoalsZeWas(e)
          waarschuwingen.push(`Bijgewerkt in de app, maar het agenda-item niet: ${e instanceof Error ? e.message : 'onbekende fout'}`)
        }
      }
    }

    // Titel apart en best-effort: de kolom bestaat pas na de migratie. Bestaat ze, dan zeggen we het als ze niet bewaard is.
    if (titelGewijzigd) {
      const { error: titelFout } = await admin.from('sales_appointments').update({ titel: nieuweTitel }).eq('id', id)
      if (titelFout && !/could not find|does not exist/i.test(titelFout.message)) waarschuwingen.push('De titel kon niet bewaard worden in de app. Vul ze opnieuw in en bewaar nog eens.')
    }

    // Verzet betekent: opnieuw bevestigen. Een afspraak die je vorige week
    // telefonisch bevestigd hebt staat nu op een ander uur (of bij een andere
    // persoon), dus die hoort weer op de bellijst.
    let reminderNote: string | null = null
    if (tijdGewijzigd || nieuweAgenda) {
      if (appt.bevestigd_op) {
        await admin.from('sales_appointments')
          .update({ bevestigd_op: null, bevestigd_door: null }).eq('id', id)
        reminderNote = 'Deze afspraak was al telefonisch bevestigd. Omdat het uur of de agenda wijzigt staat hij weer op de bellijst.'
      }
    }

    // De ClickUp-taak laten meebewegen. Bij een merk- of agendawissel hoort
    // er een nieuwe taak (andere lijst of andere toegewezene): EERST de nieuwe
    // maken, en pas als dat gelukt is de oude dichtzetten. Andersom zou een
    // ClickUp-storing de taak van een gewoon doorgaande afspraak op
    // [GEANNULEERD] zetten zonder dat er ooit een nieuwe komt.
    if (tijdGewijzigd || detailsGewijzigd || nieuweAgenda) {
      const gegevens: AfspraakGegevens = {
        apptId: id, startMs: start, endMs: end,
        bedrijf: info?.sales_companies?.name ?? 'Prospect',
        contact: info?.sales_contacts?.name ?? null,
        telefoon: info?.sales_contacts?.mobile || info?.sales_contacts?.phone || null,
        email: eff.attendee,
        adres: eff.adres,
        meetUrl: eff.meetUrl,
        notities: eff.notes,
        agendaNaam: agendaRij?.name ?? null,
        setterEmail: actor.email ?? null,
      }

      // De afspraak in de agenda beweegt mee; bij een andere agenda gaat ze naar die closer.
      const merkGewisseld = !!eff.pipelineId && !!appt.pipeline_id && eff.pipelineId !== appt.pipeline_id
      const w = await werkClickupTaakBij(appt.clickup_task_id ?? null, nieuwePipeline, gegevens, merkGewisseld || nieuweAgenda ? (agendaRij?.clickup_assignee_id ?? null) : undefined)
      if (w) waarschuwingen.push(w)
    }

    // Op de tijdlijn van de lead: wat er aan de afspraak veranderde.
    if (eff.leadId && (tijdGewijzigd || detailsGewijzigd || nieuweAgenda)) {
      const delen = [
        tijdGewijzigd ? `verzet naar ${afspraakMoment(start, org.timezone)}` : null,
        nieuweAgenda ? `agenda → ${nieuweAgenda.name}` : null,
        titelGewijzigd ? 'titel' : null,
        ...gewijzigd.filter((k) => k !== 'lead_id').map((k) => LABELS[k]),
      ].filter(Boolean)
      if (delen.length) {
        await logLeadEvent(eff.leadId, { kind: 'system', body: `Afspraak aangepast: ${delen.join(', ')}`, actorId: actor.id, actorEmail: actor.email ?? null })
      }
    }

    const meta2 = requestMeta(req)
    await logAudit({
      action: tijdGewijzigd || nieuweAgenda ? 'sales.appointment.move' : 'sales.appointment.edit',
      entityType: 'sales_appointment', entityId: id,
      summary: tijdGewijzigd || nieuweAgenda
        ? `Verkoop: afspraak verzet naar ${new Date(start).toISOString()}${nieuweAgenda ? ` (agenda ${nieuweAgenda.name})` : ''}`
        : `Verkoop: afspraak bewerkt (${[titelGewijzigd ? 'titel' : null, ...gewijzigd.map((k) => LABELS[k])].filter(Boolean).join(', ') || 'geen wijziging'})`,
      actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'admin',
      ip: meta2.ip, userAgent: meta2.userAgent,
    })

    // Verplaatst of andere genodigde: de herinnering volgt (best-effort).
    if (!(await afspraakHerinneringBijwerken(admin, id))) waarschuwingen.push('De herinneringsmail kon niet bijgewerkt worden. Kijk ze na in de Meeting Inplanner.')

    return NextResponse.json({
      ok: true, reminderNote,
      waarschuwing: waarschuwingen.length ? waarschuwingen.join('\n') : null,
    })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// DELETE ?id= — annuleren. Verwijdert het agenda-item en haalt de afspraak uit
// alle tellingen (§5: geannuleerde afspraken tellen NERGENS mee).
export async function DELETE(req: NextRequest) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const id = req.nextUrl.searchParams.get('id') ?? ''
    if (!id) return NextResponse.json({ error: 'id vereist' }, { status: 400 })

    const admin = createAdminSupabaseClient()
    // '*': zie PATCH — clickup_task_id kan op een oudere installatie ontbreken.
    const { data: appt, error: apptFout } = await admin.from('sales_appointments')
      .select('*').eq('id', id).maybeSingle() as { error: { message: string; code?: string } | null; data: {
        id: string; external_event_id: string | null; calendar_id: string | null
        pipeline_id: string | null; clickup_task_id?: string | null
      } | null }
    nietTeLezen(apptFout)
    if (!appt || !magAfspraak(await vasteVerkoop(actor.id), appt.pipeline_id)) return NextResponse.json({ error: 'Afspraak niet gevonden' }, { status: 404 })

    // Eerst onze eigen stand: lukt die niet, dan blijft ook Google ongemoeid.
    const { error } = await admin.from('sales_appointments').update({ status: 'cancelled' }).eq('id', id)
    if (error) return NextResponse.json({ error: 'Annuleren mislukt. Probeer het opnieuw.' }, { status: 500 })
    const waarschuwingen: string[] = []
    if (appt.external_event_id) {
      const reden = appt.calendar_id ? await deleteEvent(appt.calendar_id, appt.external_event_id) : 'de agenda is niet (meer) gekoppeld'
      if (reden) waarschuwingen.push(`Geannuleerd in de app, maar niet in Google Agenda (${reden}). Verwijder de afspraak daar zelf en verwittig de prospect.`)
    }
    // De afspraak uit de agenda (prullenbak) — best-effort.
    const taakW = await sluitClickupTaak(id, (appt.clickup_task_id as string | null) ?? null)
    if (taakW) waarschuwingen.push(taakW)
    // Nog niet verstuurde herinnering intrekken (best-effort).
    await afspraakHerinneringBijwerken(admin, id)
    return NextResponse.json({ ok: true, waarschuwing: waarschuwingen.length ? waarschuwingen.join('\n') : null })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
