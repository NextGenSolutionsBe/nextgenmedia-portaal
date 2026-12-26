import 'server-only'
import { mailMerkVan } from '@/lib/merk-mail'
import { GSM_MELDING_MIN } from '@/lib/meetings/kalender'
import { randomUUID } from 'crypto'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { lijstOfFout, nietTeLezen, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { sendEmail, sendEmailMetAfzenderTerugval, baseUrl, EMAIL_FROM, resendKeyFor } from '@/lib/email'
import { defaultFromFor } from '@/lib/sales/pipelines'
import { buildEmailHtml } from '@/lib/email-html'
import { handtekeningVoor } from '@/lib/mail-handtekening'
import {
  maakMeetingEvent, haalMeetingEvent, werkMeetingEventBij, annuleerMeetingEvent, controleerAgenda, AgendaNietGekoppeld, type MeetingEvent,
} from '@/lib/sales/google-calendar'
import {
  googleEventId, googleOmschrijving, genodigden, contactRegel,
  kiesHerinnering, magNogVersturen, herinneringsMail, STANDAARD_TIJDZONE, type Persoon, type Koppelingen,
} from '@/lib/meetings/model'
import { laadMerkGegevens } from '@/lib/merk-mail-server'
import { viaApp } from '@/lib/meetings/uitnodiging'
import { voorGenodigde } from '@/lib/meetings/klantboeking'
import { stuurUitnodiging } from '@/lib/meetings/uitnodiging-server'

/**
 * Meetingplanner — de stappen naast de databank. Hergebruikt de Google-koppeling
 * (sales_calendar_connections).
 *
 *  1. Google Calendar: afspraak met Meet-link, vaste event-id (geen dubbels).
 *     Google verstuurt zelf de uitnodiging naar de genodigden.
 *  2. Agenda: de meeting staat rechtstreeks in de Agenda van de app (sinds
 *     versie 3 geen ClickUp-taak meer).
 *  3. Herinnering: één geplande mail per meeting; de scheduler (pg_cron →
 *     /api/cron/klantmeetings) verstuurt hem op het juiste moment.
 *
 * Elke stap heeft een eigen status op de meeting. Een fout in één stap laat de
 * andere ongemoeid en kan los opnieuw geprobeerd worden.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

export type MeetingRij = {
  id: string; aanvraag_sleutel: string | null; client_id: string | null; klant_naam: string; titel: string; beschrijving: string | null
  starts_at: string; ends_at: string; tijdzone: string; status: 'ingepland' | 'geannuleerd'
  agenda_id: string | null; organisator_naam: string | null; organisator_email: string | null
  klant_ontvangers: Persoon[]; deelnemers: Persoon[]; herinnering_aan: boolean
  google_event_id: string | null; google_calendar_id: string | null; meet_url: string | null; google_status: string; google_fout: string | null
  clickup_task_id: string | null; clickup_list_id: string | null; clickup_status: string; clickup_fout: string | null; clickup_gestart_op: string | null
  created_by: string | null; created_by_email: string | null; created_at: string; updated_at: string
  geannuleerd_op: string | null; geannuleerd_door: string | null
  bron?: 'intern' | 'klantboeking'; lead_id?: string | null; boeker_bedrijf?: string | null; boeker_reden?: string | null
  beheer_token_hash?: string | null; bevestiging_status?: string | null; bevestiging_op?: string | null; bevestiging_fout?: string | null
  project_id?: string | null; clickup_item_id?: string | null
  uitnodiging_status?: string | null; uitnodiging_op?: string | null; uitnodiging_naar?: string[] | null
  gsm_melding_status?: string | null; gsm_melding_fout?: string | null
  vorm?: 'online' | 'locatie' | null; locatie?: string | null; met_meet?: boolean | null
  /** Klantboeking met een gekozen teamlid: die ClickUp-gebruiker krijgt de taak. */
  teamlid_id?: string | null; clickup_toegewezen?: number | null
  /** Werking versie 3, fase 6b: 'sparren' = Maandelijks sparren (daarna een sparrapport). */
  meeting_soort?: string | null
  /** 1 dec 2026: 'app' = de app stuurt de uitnodiging (vanaf het adres van de organisator), 'google' = Google (meetings van vroeger). */
  uitnodiging_via?: string | null; uitnodiging_fout?: string | null
  bedrijf?: string | null
  /** De lijst in de agenda (3 dec 2026): de afspraak krijgt de kleur van die lijst. */
  ag_lijst_id?: string | null
}

export type HerinneringRij = {
  id: string; meeting_id: string | null; afspraak_id?: string | null; voor_start?: string | null; moment: string; gepland_voor: string; ontvangers: Persoon[]; status: string
  verzend_sleutel: string; provider_id: string | null; email_message_id: string | null; fout: string | null; pogingen: number
  bezig_sinds: string | null; verzonden_op: string | null; geannuleerd_op: string | null; created_at: string; updated_at: string
}

/** Foutmelding om te bewaren en te tonen: kort, en zonder iets dat op een sleutel lijkt. */
export function veiligeFout(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e ?? 'Onbekende fout')
  return raw
    .replace(/Bearer\s+[\w.\-~+/=]+/gi, 'Bearer ***')
    .replace(/\b(pk|sk|re)_[\w-]{8,}/g, '***')
    .replace(/([?&](key|token|access_token|secret)=)[^&\s]+/gi, '$1***')
    .slice(0, 300)
}

const nu = () => new Date().toISOString()

/** Veerkrachtig: een kolom die (nog) niet gemigreerd is, valt weg en we proberen opnieuw. */
async function bewaar(admin: Admin, id: string, velden: Partial<MeetingRij>): Promise<MeetingRij> {
  const rij: Record<string, unknown> = { ...velden, updated_at: nu() }
  for (let i = 0; i < 6; i++) {
    const { data, error } = await admin.from('klant_meetings').update(rij).eq('id', id).select('*').single()
    if (!error) return data as MeetingRij
    const kol = String(error.message || '').match(/Could not find the '([^']+)' column/)?.[1]
    if (kol && kol in rij) { delete rij[kol]; continue }
    throw new Error(error.message)
  }
  throw new Error('Meeting niet bewaard')
}

/** Null = bestaat niet. Lukt het lezen niet, dan een fout: anders lijkt een meeting die gewoon doorgaat verdwenen. */
export async function leesMeeting(admin: Admin, id: string): Promise<MeetingRij | null> {
  return rijOfFout<MeetingRij | null>(await admin.from('klant_meetings').select('*').eq('id', id).maybeSingle())
}

// ── 1. Google Calendar + Meet ────────────────────────────────────────────────

/** Meeting op locatie: adres in het locatieveld van Google. Leeg wist een vroeger adres. */
const locatieVan = (m: MeetingRij): string => (m.vorm === 'locatie' ? m.locatie ?? '' : '')
/** Online altijd met Meet; op locatie enkel als die er bewust bij gevraagd is. */
export const wilMeet = (m: Pick<MeetingRij, 'vorm' | 'met_meet'>): boolean => m.vorm !== 'locatie' || m.met_meet === true

/** De genodigden zien deze afspraak in hun eigen agenda: titel, omschrijving en namen dus zoals in de mail. */
const eventVelden = (m: MeetingRij) => {
  const g = voorGenodigde(m)
  return {
    summary: g.titel,
    description: googleOmschrijving(g),
    startsAt: new Date(m.starts_at).toISOString(),
    endsAt: new Date(m.ends_at).toISOString(),
    timezone: m.tijdzone || STANDAARD_TIJDZONE,
    attendees: genodigden(g),
    location: locatieVan(m),
  }
}

/**
 * Ontbreekt de Meet-link nog, dan eerst even wachten. Een net aangemaakte
 * aanvraag die nog loopt laten we lopen; bij een herhaling (de afspraak
 * bestond al) of een mislukte aanvraag vragen we een nieuwe link aan.
 */
async function zorgVoorMeet(agendaId: string, ev: MeetingEvent, meetingId: string, herhaling: boolean, verwittigen = true): Promise<MeetingEvent> {
  if (ev.meetUrl) return ev
  if (ev.meetStatus === 'bezig') {
    await new Promise((r) => setTimeout(r, 1500))
    const opnieuw = await haalMeetingEvent(agendaId, ev.calendarId, ev.eventId)
    if (opnieuw?.meetUrl) return opnieuw
    if (opnieuw?.meetStatus === 'bezig' && !herhaling) return opnieuw
  }
  return werkMeetingEventBij(agendaId, ev.calendarId, ev.eventId, { nieuweMeetRequestId: `${meetingId}-${Date.now()}`, verwittigen })
}

/**
 * Eenmalig (4 dec 2026): op komende meetings de omschrijving in Google bijwerken,
 * zodat ook wie al uitgenodigd was ziet naar welk eigen adres hij mailt
 * (contactRegel). Enkel de omschrijving en stil (sendUpdates=none): Google mailt
 * niemand, de app ook niet, tijd, gasten en Meet-link blijven. Zonder toepassen = proef.
 */
export async function contactregelOpKomendeMeetings(admin: Admin, opts: { toepassen: boolean }): Promise<{ bekeken: number; bijgewerkt: number; overgeslagen: number; fouten: string[] }> {
  const rijen = await lijstOfFout<MeetingRij>(admin.from('klant_meetings').select('*')
    .eq('status', 'ingepland').gt('starts_at', nu()).not('google_event_id', 'is', null).limit(200))
  let bijgewerkt = 0
  let overgeslagen = 0
  const fouten: string[] = []
  for (const m of rijen) {
    const nieuw = googleOmschrijving(voorGenodigde(m))
    const heeftGasten = genodigden(m).length > 0
    if (!m.agenda_id || !m.google_calendar_id || !m.google_event_id || !heeftGasten || !contactRegel(m)) { overgeslagen++; continue }
    if (!opts.toepassen) { bijgewerkt++; continue }
    try {
      await werkMeetingEventBij(m.agenda_id, m.google_calendar_id, m.google_event_id, { description: nieuw, verwittigen: false })
      bijgewerkt++
    } catch (e) {
      fouten.push(`${m.id}: ${veiligeFout(e)}`)
    }
  }
  return { bekeken: rijen.length, bijgewerkt, overgeslagen, fouten }
}

/**
 * Afspraak aanmaken of bijwerken in Google. Werpt nooit: de uitkomst staat op
 * de meeting. Bijwerken (met een agenda-update naar de genodigden) enkel na
 * een wijziging, of als de vorige poging daartoe mislukte.
 */
export async function stapGoogle(admin: Admin, m: MeetingRij, opts: { bijwerken?: boolean; verplaatstVan?: { starts_at: string; ends_at: string } | null } = {}): Promise<MeetingRij> {
  if (m.status === 'geannuleerd') return m
  if (!m.agenda_id) return bewaar(admin, m.id, { google_status: 'fout', google_fout: 'Er is geen agenda gekozen voor deze meeting.' })
  const bijwerken = opts.bijwerken ?? m.google_status === 'fout'
  // Uitnodiging van de app zelf (vanaf het adres van de organisator) of, voor meetings van vroeger, van Google.
  const eigen = viaApp(m)
  const verwittigen = !eigen
  try {
    let ev: MeetingEvent | null = null
    let herhaling = false
    if (m.google_event_id && m.google_calendar_id) {
      herhaling = true
      ev = bijwerken
        ? await werkMeetingEventBij(m.agenda_id, m.google_calendar_id, m.google_event_id, { ...eventVelden(m), verwittigen })
        : await haalMeetingEvent(m.agenda_id, m.google_calendar_id, m.google_event_id)
      if (ev?.geannuleerd) ev = null
    }
    if (!ev) {
      ev = await maakMeetingEvent(m.agenda_id, {
        ...eventVelden(m), eventId: googleEventId(m.id), meetRequestId: m.id, calendarId: m.google_calendar_id, metMeet: wilMeet(m), verwittigen,
      })
    }
    if (wilMeet(m)) ev = await zorgVoorMeet(m.agenda_id, ev, m.id, herhaling, verwittigen)
    // Werd een online meeting een meeting op locatie zonder link: de Meet-link eraf.
    else if (ev.meetUrl) ev = await werkMeetingEventBij(m.agenda_id, ev.calendarId, ev.eventId, { geenMeet: true, verwittigen })
    // Een nieuwe uitnodiging bij het aanmaken; na een wijziging een update. Ook als Google of de mail
    // bij die wijziging mislukte en we het nu opnieuw proberen: de genodigden weten het dan nog niet.
    const nieuweUitnodiging = m.uitnodiging_status !== 'verzonden' || bijwerken || !!m.uitnodiging_fout
    const basis: Partial<MeetingRij> = {
      google_event_id: ev.eventId, google_calendar_id: ev.calendarId, meet_url: wilMeet(m) ? ev.meetUrl ?? m.meet_url : null,
      google_status: 'ok', google_fout: null,
      // Gsm-melding: wat Google echt bewaart. Ontbreekt ze (ouder event), dan zet de scheduler ze.
      gsm_melding_status: ev.gsmMelding === GSM_MELDING_MIN ? 'ingesteld' : null,
    }
    if (!eigen) {
      // Google stuurde de uitnodiging (of de update) zelf.
      return bewaar(admin, m.id, {
        ...basis, uitnodiging_status: 'verzonden',
        ...(nieuweUitnodiging ? { uitnodiging_op: nu(), uitnodiging_naar: genodigden(m).map((g) => g.email) } : {}),
      })
    }
    // Klantboeking: de bevestiging is de uitnodiging (met het agendabestand), geen tweede mail.
    if (m.bron === 'klantboeking' || !nieuweUitnodiging) {
      return bewaar(admin, m.id, { ...basis, uitnodiging_via: 'app', ...(m.bron === 'klantboeking' ? { uitnodiging_status: 'in_bevestiging' } : {}) })
    }
    const mee = { ...m, ...basis } as MeetingRij
    const r = await stuurUitnodiging(admin, mee, m.uitnodiging_status === 'verzonden' ? 'update' : 'nieuw', { verplaatstVan: opts.verplaatstVan ?? null })
    return bewaar(admin, m.id, {
      ...basis, uitnodiging_via: 'app',
      ...(r.ok
        ? { uitnodiging_status: 'verzonden', uitnodiging_fout: null, uitnodiging_op: nu(), uitnodiging_naar: r.naar }
        : { uitnodiging_status: m.uitnodiging_status === 'verzonden' ? 'verzonden' : 'mislukt', uitnodiging_fout: r.fout }),
    })
  } catch (e) {
    return bewaar(admin, m.id, {
      google_status: 'fout', google_fout: veiligeFout(e),
      ...(eigen ? { uitnodiging_via: 'app' } : {}),
      ...(m.uitnodiging_status === 'verzonden' ? {} : { uitnodiging_status: 'mislukt' }),
    })
  }
}

/**
 * Het team paste een klantboeking aan. Verplaatst de klant ze zelf, dan stuurt die weg een nieuwe
 * bevestiging; hier krijgt hij de wijziging zoals elke genodigde. Zijn beheerlink blijft werken.
 * Enkel als de klant ooit een bevestiging kreeg (ook als een latere mislukte) en de afspraak in Google staat. Een fout komt op de meeting.
 */
export async function meldWijzigingKlantboeking(admin: Admin, m: MeetingRij, verplaatstVan: { starts_at: string; ends_at: string } | null = null): Promise<MeetingRij> {
  if (m.bron !== 'klantboeking' || m.status !== 'ingepland' || m.uitnodiging_via !== 'app' || m.google_status !== 'ok' || !m.bevestiging_op) return m
  const r = await stuurUitnodiging(admin, m, 'update', { verplaatstVan })
  return bewaar(admin, m.id, r.ok ? { uitnodiging_fout: null, uitnodiging_op: nu(), uitnodiging_naar: r.naar } : { uitnodiging_fout: r.fout })
}

/**
 * Na een mislukte eerste poging: staat de afspraak er toch (onduidelijke
 * afloop)? 'ja' = alsnog gelukt, 'nee' = zeker niet aangemaakt, 'onbekend' =
 * Google niet te bereiken. Zelfde vaste event-id, dus nooit een tweede afspraak.
 */
export async function bestaatGoogleAfspraak(admin: Admin, m: MeetingRij): Promise<'ja' | 'nee' | 'onbekend'> {
  if (!m.agenda_id) return 'nee'
  try {
    const { data, error } = await admin.from('sales_calendar_connections').select('calendar_id').eq('id', m.agenda_id).maybeSingle()
    // Niet gelezen in welke agenda ze staat: 'onbekend', want in een andere kijken gaf 'nee' en dan gaat de meeting weg.
    if (!m.google_calendar_id) stopBijLeesfout({ error })
    const ev = await haalMeetingEvent(m.agenda_id, m.google_calendar_id || (data?.calendar_id as string | null) || 'primary', googleEventId(m.id))
    return ev && !ev.geannuleerd ? 'ja' : 'nee'
  } catch (e) {
    // Zonder geldige koppeling kan er ook niets aangemaakt zijn.
    return e instanceof AgendaNietGekoppeld ? 'nee' : 'onbekend'
  }
}

// ── 2. Agenda (vroeger ClickUp) ──────────────────────────────────────────────

/**
 * Sinds versie 3 (28 nov 2026) maakt een meeting geen ClickUp-taak meer: ze
 * staat rechtstreeks in de Agenda van de app (uit klant_meetings) en blokkeert
 * daar tijd. De stap bestaat nog zodat elke flow dezelfde blijft; ze doet niets
 * buiten de app.
 */
export async function stapClickup(admin: Admin, m: MeetingRij): Promise<MeetingRij> {
  if (m.status === 'geannuleerd' || m.clickup_status === 'overgeslagen') return m
  if (m.clickup_task_id) {
    // Een meeting van vóór de overstap heeft nog een kopie uit ClickUp in de agenda. Die volgt
    // het moment van de meeting, anders blijft ze het oude uur bezet houden (Calendar, klantboeking).
    await admin.from('ag_items').update({ start_op: m.starts_at, eind_op: m.ends_at, in_app_gewijzigd_op: nu(), updated_at: nu() })
      .eq('clickup_id', m.clickup_task_id).is('verwijderd_op', null)
    return m.clickup_status === 'ok' ? m : bewaar(admin, m.id, { clickup_status: 'ok', clickup_fout: null })
  }
  return bewaar(admin, m.id, { clickup_status: 'overgeslagen', clickup_fout: null })
}

// ── 3. Herinnering ───────────────────────────────────────────────────────────

/** Herinnering invoegen; zonder de kolom voor_start (nog niet gemigreerd) opnieuw zonder. */
async function voegHerinneringToe(admin: Admin, rij: Record<string, unknown>): Promise<{ data: unknown; error: { message: string } | null }> {
  let r = await admin.from('klant_meeting_herinneringen').insert(rij).select('*').single()
  if (r.error && /Could not find the 'voor_start' column/.test(r.error.message)) {
    const { voor_start: _v, ...rest } = rij
    void _v
    r = await admin.from('klant_meeting_herinneringen').insert(rest).select('*').single()
  }
  return r
}

/**
 * Lopende herinnering(en) intrekken: gepland of mislukt. Een verzending die net bezig is, laten we afwerken.
 * Weigert de databank, dan een fout: de oude (met de vorige ontvangers) staat dan nog gepland.
 */
export async function trekHerinneringIn(admin: Admin, meetingId: string): Promise<void> {
  const { error } = await admin.from('klant_meeting_herinneringen')
    .update({ status: 'geannuleerd', geannuleerd_op: nu(), updated_at: nu() })
    .eq('meeting_id', meetingId).in('status', ['gepland', 'mislukt'])
  if (error) throw new Error(error.message)
}

/**
 * Herinnering (opnieuw) plannen voor de huidige tijd en ontvangers. Nooit met
 * terugwerkende kracht: kan het niet meer, dan staat er geen.
 */
export async function planHerinnering(admin: Admin, m: MeetingRij): Promise<HerinneringRij | null> {
  await trekHerinneringIn(admin, m.id)
  if (m.status !== 'ingepland' || !m.herinnering_aan) return null
  const keuze = kiesHerinnering(m.starts_at)
  if (!keuze) return null
  const { data, error } = await voegHerinneringToe(admin, {
    meeting_id: m.id, moment: keuze.moment, gepland_voor: keuze.geplandVoor, voor_start: new Date(m.starts_at).toISOString(),
    ontvangers: m.klant_ontvangers, status: 'gepland', verzend_sleutel: `km-${randomUUID()}`,
  })
  if (error) {
    // Een gelijktijdige aanvraag plande er al één (unieke index): die geldt.
    if (/duplicate|unique|23505/i.test(error.message)) return laatsteHerinnering(admin, m.id)
    throw new Error(error.message)
  }
  return data as HerinneringRij
}

export async function laatsteHerinnering(admin: Admin, meetingId: string): Promise<HerinneringRij | null> {
  return rijOfFout<HerinneringRij | null>(await admin.from('klant_meeting_herinneringen').select('*').eq('meeting_id', meetingId)
    .order('created_at', { ascending: false }).limit(1).maybeSingle())
}

/** Mail opbouwen uit de meeting zoals ze NU is: een gewijzigde titel of agenda gaat mee. */
export function bouwHerinnering(m: MeetingRij, ontvangers: Persoon[]) {
  m = voorGenodigde({ ...m, klant_ontvangers: ontvangers })
  const mail = herinneringsMail({
    klant_naam: m.klant_naam, titel: m.titel, starts_at: m.starts_at, meet_url: wilMeet(m) ? m.meet_url : null,
    beschrijving: m.beschrijving, organisator_naam: m.organisator_naam, organisator_email: m.organisator_email, ontvangers: m.klant_ontvangers, tijdzone: m.tijdzone,
    locatie: m.vorm === 'locatie' ? m.locatie ?? null : null, afzender: m.bedrijf === 'nextgensolutions' ? 'NextGenSolutions' : 'NextGenMedia',
  })
  // Huisstijl van het bedrijf van de meeting, zoals de uitnodiging (9 dec 2026), met de handtekening van de organisator.
  const merk = m.bedrijf === 'nextgensolutions' ? 'nextgensolutions' : 'nextgenmedia'
  return { ...mail, html: buildEmailHtml({ bodyText: mail.tekst, ctaText: mail.ctaTekst, ctaLink: mail.ctaLink, merk, handtekening: handtekeningVoor(m.organisator_email, merk) }) }
}

/** Een 'bezig' die langer duurt, is een verzending die halverwege stopte. */
const BEZIG_VERLOPEN_MS = 10 * 60_000

export type VerzendUitkomst = 'verzonden' | 'mislukt' | 'overgeslagen' | 'niet_geclaimd' | 'onzeker'

/** De meeting was even niet te lezen en er is nog niets vertrokken: terug klaarzetten voor de volgende ronde, nooit intrekken. */
async function nietGelezen(zet: (v: Record<string, unknown>) => unknown, e: unknown): Promise<VerzendUitkomst> {
  console.error('[meetings:herinnering] niet gelezen', veiligeFout(e))
  await zet({ status: 'gepland', bezig_sinds: null })
  return 'onzeker'
}

/**
 * De meeting is verplaatst terwijl deze herinnering nog bezig was (een nieuwe plannen kon toen niet): dezelfde rij
 * opnieuw klaarzetten voor het nieuwe moment, niet nu al versturen.
 */
async function naarNieuwMoment(r: HerinneringRij, startsAt: string, zet: (v: Record<string, unknown>) => unknown): Promise<VerzendUitkomst> {
  const keuze = kiesHerinnering(startsAt)
  await zet(keuze
    ? { status: 'gepland', moment: keuze.moment, gepland_voor: keuze.geplandVoor, voor_start: new Date(startsAt).toISOString(), verzend_sleutel: `${r.verzend_sleutel.slice(0, 3)}${randomUUID()}`, fout: null, bezig_sinds: null }
    : { status: 'geannuleerd', geannuleerd_op: nu(), bezig_sinds: null })
  return 'overgeslagen'
}
const anderMoment = (r: HerinneringRij, startsAt: string) => !!r.voor_start && Date.parse(r.voor_start) !== Date.parse(startsAt)

/**
 * Eén herinnering versturen. Eerst atomair claimen (gepland → bezig), zodat
 * twee schedulers of een scheduler en een klik nooit allebei versturen. De
 * verzendsleutel gaat mee als idempotentiesleutel naar Resend: een herhaling
 * na een onduidelijke afloop verstuurt geen tweede mail.
 */
export async function verstuurHerinnering(admin: Admin, h: HerinneringRij): Promise<VerzendUitkomst> {
  const grens = new Date(Date.now() - BEZIG_VERLOPEN_MS).toISOString()
  const { data: claim } = await admin.from('klant_meeting_herinneringen')
    .update({ status: 'bezig', bezig_sinds: nu(), pogingen: (h.pogingen ?? 0) + 1, updated_at: nu() })
    .eq('id', h.id)
    .or(`status.eq.gepland,and(status.eq.bezig,bezig_sinds.lt."${grens}")`)
    .select('*').maybeSingle()
  if (!claim) return 'niet_geclaimd'
  const r = claim as HerinneringRij

  const zet = (velden: Record<string, unknown>) =>
    admin.from('klant_meeting_herinneringen').update({ ...velden, updated_at: nu() }).eq('id', r.id)

  if (r.afspraak_id) return verstuurAfspraakHerinnering(admin, r, zet)
  let m: MeetingRij | null = null
  try { if (r.meeting_id) m = await leesMeeting(admin, r.meeting_id) } catch (e) { return nietGelezen(zet, e) }
  // Geannuleerd, of de herinnering intussen uitgezet (intrekken kan toen mislukt zijn): niets versturen.
  if (!m || m.status !== 'ingepland' || m.herinnering_aan === false) {
    await zet({ status: 'geannuleerd', geannuleerd_op: nu(), bezig_sinds: null })
    return 'overgeslagen'
  }
  if (!magNogVersturen(m.starts_at)) {
    await zet({ status: 'overgeslagen', fout: 'Te kort voor de start van de meeting; niet meer verstuurd.', bezig_sinds: null })
    return 'overgeslagen'
  }
  if (anderMoment(r, m.starts_at)) return naarNieuwMoment(r, m.starts_at, zet)
  // Op locatie zonder Meet hoort er geen link te zijn: dan staat het adres in de mail.
  if (wilMeet(m) && !m.meet_url) {
    await zet({ status: 'mislukt', fout: 'Er is nog geen Google Meet-link. Los eerst de agenda-stap op en verstuur dan opnieuw.', bezig_sinds: null })
    return 'mislukt'
  }
  const ontvangers = (Array.isArray(r.ontvangers) && r.ontvangers.length ? r.ontvangers : m.klant_ontvangers).map((p) => p.email)
  if (!ontvangers.length) {
    await zet({ status: 'mislukt', fout: 'Geen klantontvanger met een e-mailadres.', bezig_sinds: null })
    return 'mislukt'
  }

  await laadMerkGegevens() // contactadres, website en voettekst uit Instellingen → Bedrijven
  const mail = bouwHerinnering(m, Array.isArray(r.ontvangers) && r.ontvangers.length ? r.ontvangers : m.klant_ontvangers)
  const res = await sendEmail({
    to: ontvangers, subject: mail.onderwerp, text: mail.tekst, html: mail.html,
    replyTo: m.organisator_email || null, idempotencyKey: r.verzend_sleutel,
  })

  if (res.ok) {
    let logId: string | null = null
    try {
      const { data: log } = await admin.from('email_messages').insert({
        to_email: ontvangers.join(', '), to_client_id: m.client_id, subject: mail.onderwerp, body: mail.tekst, html: mail.html,
        from_email: EMAIL_FROM, kind: 'klantmeeting_herinnering', audience: 'client', trigger_type: 'auto', status: 'sent',
        provider_id: res.id ?? null, related_id: m.id, verzend_sleutel: r.verzend_sleutel, sent_by_email: m.created_by_email,
      }).select('id').single()
      logId = (log as { id: string } | null)?.id ?? null
    } catch { /* logboek E-mailcenter is een extra; de verzending zelf is gelukt */ }
    await zet({ status: 'verzonden', verzonden_op: nu(), provider_id: res.id ?? null, email_message_id: logId, fout: null, bezig_sinds: null })
    return 'verzonden'
  }
  if (res.onzeker) {
    // Misschien toch vertrokken: blijft 'bezig' en wordt na tien minuten met dezelfde sleutel opnieuw geprobeerd.
    await zet({ fout: `Onduidelijke afloop, wordt opnieuw geprobeerd: ${veiligeFout(res.error)}` })
    return 'onzeker'
  }
  await zet({ status: 'mislukt', fout: veiligeFout(res.error), bezig_sinds: null })
  return 'mislukt'
}

// ── Herinnering voor verkoopafspraken (Calendar) ───────────────────────
//
// Afspraken die via Calendar geboekt worden (pipeline, Focusmode) staan
// in sales_appointments. Ze krijgen dezelfde herinnering als elke meeting, via
// dezelfde scheduler en tabel (kolom afspraak_id), met de afzender van het merk.

type AfspraakRij = {
  id: string; starts_at: string; status: string; titel: string | null; attendee_email: string | null; meet_url: string | null
  adres: string | null; pipeline_id: string | null; calendar_id: string | null
  sales_leads?: { sales_companies?: { name?: string } | null; sales_contacts?: { name?: string } | null } | null
}

async function leesAfspraak(admin: Admin, id: string): Promise<AfspraakRij | null> {
  return rijOfFout(await admin.from('sales_appointments')
    .select('id, starts_at, status, titel, attendee_email, meet_url, adres, pipeline_id, calendar_id, sales_leads ( sales_companies ( name ), sales_contacts ( name ) )')
    .eq('id', id).maybeSingle()) as unknown as AfspraakRij | null
}

const MOMENT_MIN: Record<string, number> = { '24u': 24 * 60, '2u': 2 * 60 }

/**
 * Herinnering van een verkoopafspraak (opnieuw) plannen na boeken, verplaatsen
 * of annuleren. Best-effort: werpt nooit, zodat een boeking hier nooit op
 * stukloopt. Al verstuurd voor dit startuur → niets opnieuw. False = het lukte niet.
 */
export async function afspraakHerinneringBijwerken(admin: Admin, afspraakId: string): Promise<boolean> {
  try {
    const a = await leesAfspraak(admin, afspraakId)
    const { data: lijst, error: lijstFout } = await admin.from('klant_meeting_herinneringen').select('*').eq('afspraak_id', afspraakId).order('created_at', { ascending: true })
    stopBijLeesfout({ error: lijstFout })
    const rijen = (lijst ?? []) as HerinneringRij[]
    const actief = rijen.filter((x) => ['gepland', 'mislukt'].includes(x.status))
    const intrekken = async () => {
      if (!actief.length) return
      const { error } = await admin.from('klant_meeting_herinneringen').update({ status: 'geannuleerd', geannuleerd_op: nu(), updated_at: nu() })
        .eq('afspraak_id', afspraakId).in('status', ['gepland', 'mislukt'])
      if (error) throw new Error(error.message)
    }
    if (!a || a.status === 'cancelled' || !a.attendee_email) { await intrekken(); return true }
    const start = new Date(a.starts_at).getTime()
    const voorDitUur = (x: HerinneringRij) => x.voor_start
      ? new Date(x.voor_start).getTime() === start
      : new Date(x.gepland_voor).getTime() + (MOMENT_MIN[x.moment] ?? 0) * 60000 === start
    if (rijen.some((x) => (x.status === 'verzonden' || x.status === 'bezig') && voorDitUur(x))) { await intrekken(); return true }
    const ontvanger: Persoon = { naam: a.sales_leads?.sales_contacts?.name ?? null, email: a.attendee_email.toLowerCase() }
    const keuze = kiesHerinnering(a.starts_at)
    // Staat er al precies deze herinnering? Dan laten we ze ongemoeid.
    if (keuze && actief.length === 1 && actief[0].status === 'gepland' && new Date(actief[0].gepland_voor).getTime() === new Date(keuze.geplandVoor).getTime()
      && actief[0].ontvangers?.[0]?.email === ontvanger.email) return true
    await intrekken()
    if (!keuze) return true
    const { error } = await voegHerinneringToe(admin, {
      afspraak_id: afspraakId, moment: keuze.moment, gepland_voor: keuze.geplandVoor, voor_start: new Date(a.starts_at).toISOString(),
      ontvangers: [ontvanger], status: 'gepland', verzend_sleutel: `ka-${randomUUID()}`,
    })
    if (error && !/duplicate|unique|23505/i.test(error.message)) throw new Error(error.message)
    return true
  } catch (e) {
    console.error('[meetings:afspraak-herinnering]', e)
    return false
  }
}

async function verstuurAfspraakHerinnering(admin: Admin, r: HerinneringRij, zet: (v: Record<string, unknown>) => unknown): Promise<VerzendUitkomst> {
  let a: AfspraakRij | null
  try { a = await leesAfspraak(admin, r.afspraak_id as string) } catch (e) { return nietGelezen(zet, e) }
  if (!a || a.status === 'cancelled') {
    await zet({ status: 'geannuleerd', geannuleerd_op: nu(), bezig_sinds: null })
    return 'overgeslagen'
  }
  if (!magNogVersturen(a.starts_at)) {
    await zet({ status: 'overgeslagen', fout: 'Te kort voor de start van de afspraak; niet meer verstuurd.', bezig_sinds: null })
    return 'overgeslagen'
  }
  if (anderMoment(r, a.starts_at)) return naarNieuwMoment(r, a.starts_at, zet)
  if (!a.meet_url && !a.adres) {
    await zet({ status: 'mislukt', fout: 'De afspraak heeft geen Meet-link en geen adres; de herinnering zou nergens naar verwijzen.', bezig_sinds: null })
    return 'mislukt'
  }
  // Naar wie nu op de afspraak staat: lukte het bijwerken na een andere genodigde niet, dan staat op de herinnering nog de vorige.
  const adres = a.attendee_email?.toLowerCase()
  if (!adres) {
    await zet({ status: 'geannuleerd', geannuleerd_op: nu(), bezig_sinds: null })
    return 'overgeslagen'
  }
  const gepland = (Array.isArray(r.ontvangers) ? r.ontvangers : []).filter((p) => p.email?.toLowerCase() === adres)
  const ontvangers: Persoon[] = gepland.length ? gepland : [{ naam: a.sales_leads?.sales_contacts?.name ?? null, email: adres }]
  const { data: pipe, error: pipeFout } = a.pipeline_id
    ? await admin.from('sales_pipelines').select('key, name, reminder_from, reminder_reply_to').eq('id', a.pipeline_id).maybeSingle()
    : { data: null, error: null }
  if (pipeFout) return nietGelezen(zet, pipeFout.message) // anders vertrekt ze in naam van het verkeerde bedrijf
  const merk = pipe as { key?: string; name?: string; reminder_from?: string | null; reminder_reply_to?: string | null } | null
  const { data: agenda, error: agendaFout } = a.calendar_id ? await admin.from('sales_calendar_connections').select('name, signature_email').eq('id', a.calendar_id).maybeSingle() : { data: null, error: null }
  if (agendaFout) return nietGelezen(zet, agendaFout.message) // anders vertrekt ze zonder naam, adres en handtekening
  const merkNaam = merk?.name ?? 'NextGenMedia'
  const mail = herinneringsMail({
    klant_naam: a.sales_leads?.sales_contacts?.name || a.sales_leads?.sales_companies?.name || 'klant',
    titel: a.titel || `Afspraak met ${merkNaam}`, starts_at: a.starts_at, meet_url: a.meet_url, beschrijving: null,
    organisator_naam: (agenda as { name?: string } | null)?.name?.split(/\s+[—-]\s+/)[0] ?? null,
    organisator_email: (agenda as { signature_email?: string | null } | null)?.signature_email ?? null,
    ontvangers, afzender: merkNaam, locatie: a.meet_url ? null : a.adres,
  })
  await laadMerkGegevens() // contactadres, website en voettekst uit Instellingen → Bedrijven
  // Met de handtekening van wie de afspraak heeft (de handtekening van de agenda).
  const html = buildEmailHtml({ bodyText: mail.tekst, ctaText: mail.ctaTekst, ctaLink: mail.ctaLink, merk: mailMerkVan(merk?.key), handtekening: handtekeningVoor((agenda as { signature_email?: string | null } | null)?.signature_email, mailMerkVan(merk?.key)) })
  const from = merk?.reminder_from || defaultFromFor(merk?.key) || EMAIL_FROM
  // NextGenSolutions: zolang dat domein niet geverifieerd is bij Resend, vertrekt
  // de mail van het hoofdadres met de merknaam en het merkadres als antwoordadres.
  const res = await sendEmailMetAfzenderTerugval({
    to: ontvangers.map((p) => p.email), subject: mail.onderwerp, text: mail.tekst, html,
    from, replyTo: merk?.reminder_reply_to || null, apiKey: resendKeyFor(merk?.key), idempotencyKey: r.verzend_sleutel,
  })
  if (res.ok) {
    let logId: string | null = null
    try {
      const { data: log } = await admin.from('email_messages').insert({
        to_email: ontvangers.map((p) => p.email).join(', '), subject: mail.onderwerp, body: mail.tekst, html,
        from_email: from, kind: 'afspraak_herinnering', audience: 'client', trigger_type: 'auto', status: 'sent',
        provider_id: res.id ?? null, related_id: a.id, verzend_sleutel: r.verzend_sleutel,
      }).select('id').single()
      logId = (log as { id: string } | null)?.id ?? null
    } catch { /* logboek is een extra */ }
    await zet({ status: 'verzonden', ontvangers, verzonden_op: nu(), provider_id: res.id ?? null, email_message_id: logId, fout: null, bezig_sinds: null })
    return 'verzonden'
  }
  if (res.onzeker) { await zet({ fout: `Onduidelijke afloop, wordt opnieuw geprobeerd: ${veiligeFout(res.error)}` }); return 'onzeker' }
  await zet({ status: 'mislukt', fout: veiligeFout(res.error), bezig_sinds: null })
  return 'mislukt'
}

/** Mislukte herinnering van een verkoopafspraak opnieuw versturen (nieuwe sleutel: de vorige vertrok zeker niet). */
export async function afspraakHerinneringOpnieuw(admin: Admin, afspraakId: string): Promise<{ ok: boolean; fout?: string; uitkomst?: VerzendUitkomst }> {
  const { data: h, error: leesFout } = await admin.from('klant_meeting_herinneringen').select('*').eq('afspraak_id', afspraakId).eq('status', 'mislukt').maybeSingle()
  nietTeLezen(leesFout)
  if (!h) return { ok: false, fout: 'Er is geen mislukte herinnering om opnieuw te versturen.' }
  const a = await leesAfspraak(admin, afspraakId)
  if (!a || !magNogVersturen(a.starts_at)) return { ok: false, fout: 'De afspraak begint te snel; een herinnering heeft geen zin meer.' }
  const { data } = await admin.from('klant_meeting_herinneringen')
    .update({ status: 'gepland', gepland_voor: nu(), verzend_sleutel: `ka-${randomUUID()}`, fout: null, updated_at: nu() })
    .eq('id', (h as HerinneringRij).id).eq('status', 'mislukt').select('*').maybeSingle()
  if (!data) return { ok: false, fout: 'De herinnering werd intussen al aangepast. Ververs het scherm.' }
  const uitkomst = await verstuurHerinnering(admin, data as HerinneringRij)
  return { ok: uitkomst === 'verzonden', uitkomst }
}

/** Handmatig opnieuw: enkel een mislukte herinnering, met een nieuwe sleutel (de vorige vertrok zeker niet). */
export async function herinneringOpnieuw(admin: Admin, m: MeetingRij): Promise<{ ok: boolean; fout?: string; uitkomst?: VerzendUitkomst }> {
  const h = await laatsteHerinnering(admin, m.id)
  if (!h || h.status !== 'mislukt') return { ok: false, fout: 'Er is geen mislukte herinnering om opnieuw te versturen.' }
  if (!magNogVersturen(m.starts_at)) return { ok: false, fout: 'De meeting begint te snel; een herinnering heeft geen zin meer.' }
  const { data } = await admin.from('klant_meeting_herinneringen')
    .update({ status: 'gepland', gepland_voor: nu(), verzend_sleutel: `km-${randomUUID()}`, ontvangers: m.klant_ontvangers, fout: null, updated_at: nu() })
    .eq('id', h.id).eq('status', 'mislukt').select('*').maybeSingle()
  if (!data) return { ok: false, fout: 'De herinnering werd intussen al aangepast. Ververs het scherm.' }
  const uitkomst = await verstuurHerinnering(admin, data as HerinneringRij)
  return { ok: uitkomst === 'verzonden', uitkomst }
}

/** Scheduler: alles wat aan de beurt is (en vastgelopen verzendingen) afwerken. */
export async function verwerkHerinneringen(admin: Admin, limiet = 25): Promise<Record<VerzendUitkomst, number>> {
  const telling: Record<VerzendUitkomst, number> = { verzonden: 0, mislukt: 0, overgeslagen: 0, niet_geclaimd: 0, onzeker: 0 }
  const grens = new Date(Date.now() - BEZIG_VERLOPEN_MS).toISOString()
  const { data, error } = await admin.from('klant_meeting_herinneringen').select('*')
    .or(`and(status.eq.gepland,gepland_voor.lte."${nu()}"),and(status.eq.bezig,bezig_sinds.lt."${grens}")`)
    .order('gepland_voor').limit(limiet)
  if (error) throw new Error(error.message)
  for (const h of (data ?? []) as HerinneringRij[]) {
    // Loopt er één mis, dan gaan de andere gewoon door; staat ze dan nog op 'bezig', dan komt ze na tien minuten terug.
    telling[await verstuurHerinnering(admin, h).catch((e): VerzendUitkomst => { console.error('[meetings:herinnering]', e); return 'onzeker' })]++
  }
  return telling
}

// ── Annuleren ────────────────────────────────────────────────────────────────

/**
 * Meeting annuleren: herinnering intrekken, Google-afspraak annuleren en de
 * oude kopie in de agenda opruimen (zie annuleerClickup).
 * De app stuurt zelf geen annuleringsmail.
 */
export async function annuleer(admin: Admin, m: MeetingRij, door: string, genodigdenVerwittigen: boolean): Promise<MeetingRij> {
  if (m.status !== 'geannuleerd') {
    m = await bewaar(admin, m.id, { status: 'geannuleerd', geannuleerd_op: nu(), geannuleerd_door: door })
  }
  // Lukt dit niet, dan gaat het annuleren gewoon door: een geannuleerde meeting krijgt bij het versturen geen herinnering meer.
  await trekHerinneringIn(admin, m.id).catch((e) => console.error('[meetings:herinnering intrekken]', veiligeFout(e)))
  m = await annuleerGoogle(admin, m, genodigdenVerwittigen)
  return annuleerClickup(admin, m)
}

export async function annuleerGoogle(admin: Admin, m: MeetingRij, genodigdenVerwittigen: boolean): Promise<MeetingRij> {
  if (m.google_status === 'geannuleerd') return m
  const eventId = m.google_event_id ?? googleEventId(m.id)
  if (!m.agenda_id) return bewaar(admin, m.id, { google_status: m.google_event_id ? 'fout' : 'geannuleerd', google_fout: m.google_event_id ? 'Geen agenda meer gekoppeld om de afspraak te annuleren.' : null })
  try {
    // Ook zonder bewaarde agenda-id proberen: een onduidelijk afgelopen aanmaak kan er toch staan.
    let calendarId = m.google_calendar_id
    if (!calendarId) {
      const { data, error } = await admin.from('sales_calendar_connections').select('calendar_id').eq('id', m.agenda_id).maybeSingle()
      // Niet gelezen in welke agenda ze staat: niet in een andere zoeken en dan "geannuleerd" zeggen. Opnieuw proberen kan.
      if (error) return bewaar(admin, m.id, { google_status: 'fout', google_fout: veiligeFout(error.message) })
      calendarId = (data?.calendar_id as string | null) || 'primary'
    }
    const eigen = viaApp(m)
    await annuleerMeetingEvent(m.agenda_id, calendarId, eventId, eigen ? false : genodigdenVerwittigen)
    // Via de app uitgenodigd: de annulering komt ook van de app, vanaf hetzelfde adres.
    if (eigen && genodigdenVerwittigen && (m.uitnodiging_status === 'verzonden' || m.uitnodiging_status === 'in_bevestiging')) {
      const r = await stuurUitnodiging(admin, m, 'annulering')
      return bewaar(admin, m.id, { google_status: 'geannuleerd', google_fout: null, ...(r.ok ? {} : { uitnodiging_fout: `Annulering niet verstuurd: ${r.fout}` }) })
    }
    return bewaar(admin, m.id, { google_status: 'geannuleerd', google_fout: null })
  } catch (e) {
    // Nooit een afspraak aangemaakt (geen event-id bewaard): niets om te annuleren.
    if (!m.google_event_id) return bewaar(admin, m.id, { google_status: 'geannuleerd', google_fout: null })
    return bewaar(admin, m.id, { google_status: 'fout', google_fout: veiligeFout(e) })
  }
}

/**
 * Een meeting van vóór versie 3 had een kopie uit ClickUp in de agenda. Bij
 * annuleren gaat die kopie naar de prullenbak van de agenda (terug te zetten),
 * zodat ze niet als losse afspraak blijft staan. Er gaat niets naar ClickUp.
 */
export async function annuleerClickup(admin: Admin, m: MeetingRij): Promise<MeetingRij> {
  if (m.clickup_task_id) {
    await admin.from('ag_items').update({ verwijderd_op: nu(), verwijderd_door: 'De app (meeting geannuleerd)', in_app_gewijzigd_op: nu() }).eq('clickup_id', m.clickup_task_id).is('verwijderd_op', null)
  }
  return m.clickup_status === 'ok' || m.clickup_status === 'overgeslagen' ? m : bewaar(admin, m.id, { clickup_status: 'overgeslagen', clickup_fout: null })
}

export { bewaar as bewaarMeeting }

// ── Koppelingen controleren (zonder iets te versturen) ───────────────────────

export type KoppelingCheck = { onderdeel: string; ok: boolean; melding: string }

/**
 * Werken de bestaande koppelingen echt? Google: token vernieuwen en de agenda
 * lezen. Resend: sleutel aanwezig en
 * aanvaard. Er wordt niets aangemaakt of verstuurd, en er komt nooit een
 * sleutel of token in de uitkomst.
 */
export async function controleerKoppelingen(admin: Admin, agendaId: string | null): Promise<KoppelingCheck[]> {
  const uit: KoppelingCheck[] = []
  if (agendaId) {
    const r = await controleerAgenda(agendaId).catch((e) => ({ ok: false as const, fout: veiligeFout(e) }))
    uit.push(r.ok ? { onderdeel: 'Google Agenda', ok: true, melding: `Bereikbaar: ${r.naam}${r.schrijven ? '' : ' (geen schrijfrechten!)'}` } : { onderdeel: 'Google Agenda', ok: false, melding: r.fout })
    if (r.ok && !r.schrijven) uit[uit.length - 1].ok = false
  } else uit.push({ onderdeel: 'Google Agenda', ok: false, melding: 'Geen agenda gekozen.' })


  const sleutel = process.env.RESEND_API_KEY
  if (!sleutel) uit.push({ onderdeel: 'Herinneringsmail (Resend)', ok: false, melding: 'RESEND_API_KEY ontbreekt.' })
  else {
    try {
      const res = await fetch('https://api.resend.com/domains', { headers: { Authorization: `Bearer ${sleutel}` } })
      const j = await res.json().catch(() => ({})) as { data?: { name: string; status: string }[]; name?: string; message?: string }
      if (res.ok) {
        const domeinen = (j.data ?? []).map((d) => `${d.name} (${d.status})`).join(', ')
        const geverifieerd = (j.data ?? []).some((d) => d.status === 'verified')
        uit.push({ onderdeel: 'Herinneringsmail (Resend)', ok: geverifieerd, melding: domeinen ? `Domeinen: ${domeinen}` : 'Geen domeinen gevonden.' })
      } else if (res.status === 401 && /restricted/i.test(`${j.name ?? ''} ${j.message ?? ''}`)) {
        uit.push({ onderdeel: 'Herinneringsmail (Resend)', ok: true, melding: 'Sleutel aanvaard (mag enkel versturen; domeinen niet op te vragen).' })
      } else {
        uit.push({ onderdeel: 'Herinneringsmail (Resend)', ok: false, melding: veiligeFout(j.message ?? `Resend antwoordde ${res.status}`) })
      }
    } catch (e) {
      uit.push({ onderdeel: 'Herinneringsmail (Resend)', ok: false, melding: veiligeFout(e) })
    }
  }
  return uit
}

/**
 * Echte schrijftest op de agenda: een afspraak zonder genodigden mét Meet-link
 * aanmaken en meteen stil weer verwijderen. Niemand krijgt een uitnodiging.
 * Enkel voor de beveiligde diagnose (scheduler-geheim).
 */
export async function testAfspraak(agendaId: string): Promise<{ ok: boolean; meet: boolean; melding: string }> {
  const id = `ngmtest${randomUUID().replace(/-/g, '')}`
  const start = new Date(Date.now() + 30 * 86400000)
  try {
    const ev = await maakMeetingEvent(agendaId, {
      eventId: id, meetRequestId: id, summary: 'Test NextGen Agency-app (wordt meteen verwijderd)', description: 'Automatische controle van de koppeling.',
      startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 15 * 60000).toISOString(), timezone: STANDAARD_TIJDZONE, attendees: [],
    })
    let meet = ev
    if (!meet.meetUrl) { await new Promise((r) => setTimeout(r, 2000)); meet = (await haalMeetingEvent(agendaId, ev.calendarId, ev.eventId)) ?? ev }
    await annuleerMeetingEvent(agendaId, ev.calendarId, ev.eventId, false)
    return { ok: true, meet: !!meet.meetUrl && /^https:\/\/meet\.google\.com\//.test(meet.meetUrl), melding: meet.meetUrl ? 'Afspraak met Meet-link aangemaakt en weer verwijderd.' : 'Afspraak aangemaakt en verwijderd, maar Google gaf geen Meet-link.' }
  } catch (e) {
    return { ok: false, meet: false, melding: veiligeFout(e) }
  }
}
