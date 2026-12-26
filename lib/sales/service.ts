import 'server-only'
import { createAdminSupabaseClient, insertResilient } from '@/lib/supabase/server'
import { lijstOfFout, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { STAGES, type StageKey } from '@/lib/sales/stages'
import { isInboundBron, leadbronLabel, normaliseerLeadbron, type Leadbron } from '@/lib/sales/leadbron'
import { companyDedupeKey, normalizePhone, isBekendeKlant, type KlantIndex } from '@/lib/sales/dedupe'
import { werkklasseNaarAantal } from '@/lib/sales/lead-schoon'

import {
  bookableSegments, type Interval, type WorkRule, type WorkException,
} from '@/lib/sales/availability'
import { fetchBusy, haalBezetStrikt } from '@/lib/sales/google-calendar'
import { zelfdePersoon } from '@/lib/meetings/kalender'

export type SalesClient = {
  id: string; name: string; timezone: string; status: string
  buffer_before_min: number; buffer_after_min: number
  min_notice_min: number; max_horizon_days: number; max_per_day: number
  slot_interval_min: number; default_duration_min: number
}

export async function getSalesClient(id: string): Promise<SalesClient | null> {
  const admin = createAdminSupabaseClient()
  const data = rijOfFout(await admin.from('sales_clients').select('*').eq('id', id).maybeSingle())
  return (data as SalesClient) ?? null
}

/**
 * ONZE organisatie — de rij waar de gedeelde zaken aan hangen: de agenda's van
 * Bram en Marco, de werkuren en de boekingsregels. Die zijn gedeeld over beide
 * merken, want Bram is maar één keer beschikbaar.
 *
 * De MERKEN (NextGenMedia, NextGenSolutions) zitten in sales_pipelines, zie
 * lib/sales/pipelines.ts. De onderliggende tabel heet nog `sales_clients` uit
 * de eerste opzet; in de app bestaat er geen klantbegrip meer en wordt dit
 * nergens getoond of gekozen.
 *
 * Bestond er al een rij, dan gebruiken we die verder — zo blijft bestaande data
 * zichtbaar. Bij meerdere rijen kiezen we die met een gekoppelde agenda, anders
 * de oudste. Er wordt nooit iets verwijderd.
 */
export async function getOrCreateSalesOrg(): Promise<SalesClient> {
  const admin = createAdminSupabaseClient()

  // Lukt het lezen niet, dan stoppen we: anders kwam er een tweede organisatie bij, zonder agenda's of werkuren.
  const gelezen = await admin
    .from('sales_clients').select('*').neq('status', 'archived')
    .order('created_at', { ascending: true })
  stopBijLeesfout(gelezen)
  const list = (gelezen.data ?? []) as SalesClient[]

  if (list.length === 1) return list[0]
  if (list.length > 1) {
    const conns = await lijstOfFout(admin
      .from('sales_calendar_connections').select('sales_client_id'))
    const withCal = new Set(conns.map((c) => (c as { sales_client_id: string }).sales_client_id))
    return list.find((c) => withCal.has(c.id)) ?? list[0]
  }

  const { error } = await admin.from('sales_clients')
    .insert({ name: 'NextGenMedia', timezone: 'Europe/Brussels' })
  if (error) throw new Error(error.message)

  // Bewust opnieuw de oudste ophalen in plaats van de zojuist ingevoegde rij:
  // botsen twee gelijktijdige eerste verzoeken, dan komen ze zo allebei op
  // dezelfde pipeline uit in plaats van elk op hun eigen rij.
  const { data: after } = await admin
    .from('sales_clients').select('*').neq('status', 'archived')
    .order('created_at', { ascending: true }).limit(1).maybeSingle()
  if (!after) throw new Error('Pipeline aanmaken mislukt')

  await ensureStages(after.id as string)
  await seedDefaultAvailability(after.id as string)
  return after as SalesClient
}

/** Elke klant krijgt dezelfde vaste fase-set (§3). Idempotent. */
export async function ensureStages(salesClientId: string): Promise<void> {
  const admin = createAdminSupabaseClient()
  const rows = STAGES.map((s) => ({
    sales_client_id: salesClientId,
    key: s.key, label: s.label, position: s.position,
    is_won: 'isWon' in s ? !!s.isWon : false,
    is_lost: 'isLost' in s ? !!s.isLost : false,
  }))
  await admin.from('sales_stages').upsert(rows, { onConflict: 'sales_client_id,key' })
}

/** Standaard werkuren voor een nieuwe klant: ma–vr 09:00–17:00. */
export async function seedDefaultAvailability(salesClientId: string): Promise<void> {
  const admin = createAdminSupabaseClient()
  const { count } = await admin.from('sales_availability_rules')
    .select('id', { count: 'exact', head: true }).eq('sales_client_id', salesClientId)
  if ((count ?? 0) > 0) return
  await admin.from('sales_availability_rules').insert(
    [0, 1, 2, 3, 4].map((weekday) => ({ sales_client_id: salesClientId, weekday, start_time: '09:00', end_time: '17:00' })),
  )
}

export type NewLeadInput = {
  salesClientId: string
  /** Voor welk merk bellen we deze lead: NextGenMedia of NextGenSolutions. */
  pipelineId: string
  company: {
    name: string; website?: string; sector?: string; employees?: number
    city?: string; region?: string; country?: string; phone?: string; linkedin?: string
    email?: string; werkklasse?: string; activiteit?: string
    ondernemingsnummer?: string; prioriteit?: string
  }
  contact: { name?: string; role?: string; email?: string; phone?: string; mobile?: string; linkedin?: string }
  labels?: string[]
  /** Bestaande klanten, één keer opgehaald met laadKlantIndex(). Meegeven bij
   *  een import: dan belandt een klant nooit in de belijst. */
  klantIndex?: KlantIndex
  /** Hoe de lead binnenkwam (lib/sales/leadbron.ts). Standaard 'outbound'. */
  leadbron?: Leadbron
  /** Startkolom op het bord. Standaard 'outbound'. */
  stage?: StageKey
  /** Dienst waar interesse in is. */
  dienst?: string | null
  /** Verantwoordelijke medewerker (auth user id). */
  assignedTo?: string | null
  /** Volgende opvolgdatum, JJJJ-MM-DD. */
  opvolgdatum?: string | null
  /** Ruwe websiteaanvraag (formulier + UTM), enkel bij leadbron 'website'. */
  websiteAanvraag?: Record<string, unknown> | null
  /** Wie de lead aanmaakte; komt op de tijdlijnregel "Lead aangemaakt". */
  actor?: { id: string | null; email: string | null }
}

export type NewLeadResult =
  | { ok: true; leadId: string }
  | { ok: false; error: string; existingLeadId?: string; alKlant?: boolean }

/**
 * Lead aanmaken met ontdubbeling op bedrijf (§11): bestaat er al een ACTIEVE
 * lead voor dit bedrijf bij deze klant, dan maken we er geen tweede maar
 * verwijzen we naar de bestaande.
 *
 * ÉÉN LEAD PER BEDRIJF, punt. Dat was ooit één per bedrijf PER LIJST, zodat
 * dezelfde firma bij NextGenMedia én bij NextGenSolutions kon staan. Nu het
 * merk pas bij de afspraak vastligt, leverde dat alleen nog dubbel bellen op:
 * twee kaarten, twee geschiedenissen, dezelfde zaakvoerder twee keer aan de
 * lijn. De labels van de tweede lijst komen bij de bestaande lead terecht.
 */
export async function createLead(input: NewLeadInput): Promise<NewLeadResult> {
  const admin = createAdminSupabaseClient()
  const name = input.company.name.trim()
  if (!name) return { ok: false, error: 'Bedrijfsnaam is verplicht' }

  // AL KLANT? Dan hoort dit bedrijf niet in de belijst. Een dubbele lead is
  // rommelig; een bestaande klant koud opbellen met een verkooppraatje is
  // gênant — en dat gebeurt met gekochte lijsten vanzelf. De index wordt één
  // keer per import opgehaald, dus dit kost hier niets.
  if (input.klantIndex && isBekendeKlant(input.klantIndex, name, input.company.website)) {
    return { ok: false, error: `${name} is al klant.`, alKlant: true }
  }

  const dedupe = companyDedupeKey(name, input.company.website)

  // Het bedrijfsdossier is gedeeld over beide pipelines: dezelfde firma hoeft
  // maar één keer te bestaan.
  const existingCompany = rijOfFout(await admin
    .from('sales_companies').select('id')
    .eq('sales_client_id', input.salesClientId).eq('dedupe_key', dedupe).maybeSingle())

  let companyId = existingCompany?.id as string | undefined

  if (companyId) {
    const openLead = rijOfFout(await admin
      .from('sales_leads').select('id, labels')
      .eq('sales_client_id', input.salesClientId).eq('company_id', companyId)
      .is('archived_at', null).maybeSingle())
    if (openLead) {
      /**
       * Wél de labels overnemen.
       *
       * Zonder dit zou een tweede lijst zijn label stil verliezen: importeer je
       * een boekhouderslijst en staat de helft er al in, dan draagt die helft
       * geen "Boekhouding" en kun je er nooit meer op filteren. De lead komt er
       * niet dubbel bij, maar waar hij vandaan komt blijft wel bewaard.
       */
      const nieuwe = (input.labels ?? [])
        .map((l) => l.trim()).filter(Boolean)
        .filter((l) => !((openLead.labels ?? []) as string[]).includes(l))
      if (nieuwe.length > 0) {
        await admin.from('sales_leads')
          .update({ labels: [...((openLead.labels ?? []) as string[]), ...nieuwe] })
          .eq('id', openLead.id as string)
      }
      return { ok: false, error: `${name} staat al in de pipeline.`, existingLeadId: openLead.id as string }
    }
  } else {
    // Aantal werknemers: het ruwe lijstlabel ("10–19") is leidend; de
    // numerieke kolom krijgt de ondergrens zodat er ook op te sorteren valt.
    const uitWerkklasse = input.company.werkklasse
      ? werkklasseNaarAantal(input.company.werkklasse) : null

    // insertResilient: de nieuwe kolommen (email, werkklasse, activiteit,
    // ondernemingsnummer, prioriteit) mogen vóór de migratie nog ontbreken —
    // dan valt die kolom weg en werkt de import gewoon.
    const { data: created, error } = await insertResilient(admin, 'sales_companies', {
      sales_client_id: input.salesClientId,
      name,
      website: input.company.website || null,
      dedupe_key: dedupe,
      sector: input.company.sector || null,
      employees: input.company.employees ?? uitWerkklasse,
      city: input.company.city || null,
      region: input.company.region || null,
      country: input.company.country || null,
      phone: input.company.phone || null,
      linkedin: input.company.linkedin || null,
      email: input.company.email || null,
      werkklasse: input.company.werkklasse || null,
      activiteit: input.company.activiteit || null,
      ondernemingsnummer: input.company.ondernemingsnummer || null,
      prioriteit: input.company.prioriteit || null,
    }, { required: ['sales_client_id', 'name', 'dedupe_key'] })
    if (error || !created) return { ok: false, error: error?.message ?? 'Bedrijf aanmaken mislukt' }
    companyId = created.id as string
  }

  const phone = input.contact.phone || input.contact.mobile || input.company.phone || null
  const { data: contact } = await admin.from('sales_contacts').insert({
    company_id: companyId,
    name: input.contact.name || null,
    role: input.contact.role || null,
    email: input.contact.email || null,
    phone: input.contact.phone || null,
    mobile: input.contact.mobile || null,
    linkedin: input.contact.linkedin || null,
    phone_digits: normalizePhone(phone),
  }).select('id').single()

  const leadbron = normaliseerLeadbron(input.leadbron)
  const stage = input.stage ?? (isInboundBron(leadbron) ? 'inbound' : 'outbound')
  // insertResilient: de kanban-kolommen (leadbron, positie, dienst, opvolgdatum,
  // website_aanvraag) mogen vóór de migratie nog ontbreken — dan valt die kolom
  // weg en komt de lead er gewoon in.
  const { data: lead, error: leadErr } = await insertResilient(admin, 'sales_leads', {
    sales_client_id: input.salesClientId,
    pipeline_id: input.pipelineId,
    company_id: companyId,
    contact_id: contact?.id ?? null,
    stage_key: stage,
    labels: input.labels ?? [],
    assigned_to: input.assignedTo || null,
    leadbron,
    dienst: input.dienst?.trim() || null,
    opvolgdatum: input.opvolgdatum || null,
    website_aanvraag: input.websiteAanvraag ?? null,
  }, { required: ['sales_client_id', 'company_id', 'stage_key'] })
  if (leadErr || !lead) return { ok: false, error: leadErr?.message ?? 'Lead aanmaken mislukt' }
  const leadId = lead.id as string

  // De eerste regel op de tijdlijn: waar de lead vandaan komt.
  await logLeadEvent(leadId, {
    kind: 'system',
    body: `Lead aangemaakt · ${leadbronLabel(leadbron)}`,
    actorId: input.actor?.id ?? null,
    actorEmail: input.actor?.email ?? null,
  })

  return { ok: true, leadId }
}

/** Gebeurtenis op de tijdlijn van een lead (belpoging, notitie, fasewissel). */
export async function logLeadEvent(leadId: string, e: {
  kind: 'call' | 'note' | 'stage' | 'system'
  body?: string | null
  fromStage?: string | null
  toStage?: string | null
  actorId?: string | null
  actorEmail?: string | null
  /**
   * Wat er als "laatste notitie" op de kaart komt. Standaard de body van een
   * notitie of gesprek; een eigen tekst (bv. enkel de notitie zonder de
   * gesprekskop) mag ook, en `false` laat de kaart ongemoeid.
   */
  laatsteNotitie?: string | false
}): Promise<void> {
  const admin = createAdminSupabaseClient()
  await admin.from('sales_lead_events').insert({
    lead_id: leadId, kind: e.kind, body: e.body ?? null,
    from_stage: e.fromStage ?? null, to_stage: e.toStage ?? null,
    actor_id: e.actorId ?? null, actor_email: e.actorEmail ?? null,
  })
  if (e.laatsteNotitie === false) return

  /**
   * Dezelfde tekst ook op de lead zelf zetten.
   *
   * De tijdlijn blijft de bron, maar die zie je pas als je een lead opent. In
   * een lijst van honderden leads vind je zo nooit terug waar je gisteren iets
   * over noteerde. Deze kopie komt gewoon mee met de lijst — geen extra query
   * per rij, en dus geen trage pipeline.
   *
   * Enkel wat een MENS noteerde: fasewissels en systeemregels horen hier niet,
   * die zouden de laatste echte notitie wegduwen.
   */
  const tekst = (typeof e.laatsteNotitie === 'string' ? e.laatsteNotitie : (e.body ?? '')).trim()
  if ((typeof e.laatsteNotitie === 'string' || e.kind === 'note' || e.kind === 'call') && tekst) {
    const { error } = await admin.from('sales_leads')
      .update({ laatste_notitie: tekst.slice(0, 300), laatste_notitie_op: new Date().toISOString() })
      .eq('id', leadId)
    // Vóór de migratie bestaan deze kolommen nog niet. De notitie zelf staat
    // dan al veilig in de tijdlijn, dus dit mag stil mislukken.
    if (error && !/laatste_notitie/i.test(error.message)) {
      console.error('[sales] laatste notitie bijwerken mislukt:', error.message)
    }
  }
}

export type CalendarOwner = {
  id: string; name: string; account_email: string | null; status: string; active: boolean
  signature_image_url?: string | null
  /** Merk van deze agenda (sales_pipelines.id). NULL = beschikbaar voor beide. */
  pipeline_id?: string | null
  /** ClickUp-lid dat op afspraaktaken van deze agenda toegewezen wordt. */
  clickup_assignee_id?: number | null
}

export type CalendarData = {
  client: SalesClient
  owners: CalendarOwner[]              // de agenda's (personen) van deze klant
  ownerId: string | null               // welke agenda is getoond
  segments: Interval[]                 // WIT = boekbaar
  appointments: {
    id: string; starts_at: string; ends_at: string; status: string
    lead_id: string | null; company: string | null; contact: string | null
    calendar_id: string | null; pipeline_id: string | null
    outcome: string | null; deal_value_cents: number | null; commission_pct: number | null
    aanwezigheid?: string | null; verantwoordelijke_id?: string | null
    /** Briefing van de setter en afspraak met de prospect, voor het detail. */
    notes: string | null; client_note: string | null
    /** Koppelingen: zo verschijnt dezelfde afspraak in Calendar maar één keer. */
    clickup_task_id?: string | null; external_event_id?: string | null
    gsm_melding_status?: string | null
  }[]
  connected: boolean
  /**
   * Enkel bij `strikt`: waarom de vrije momenten niet betrouwbaar berekend
   * konden worden. Dan zijn er ook geen witte segmenten.
   */
  beschikbaarheidFout?: string | null
}

export type CalendarOpties = {
  /**
   * Google vrij/bezet MOET lukken. Lukt het niet, dan geen witte segmenten
   * maar een `beschikbaarheidFout` — liever niets aanbieden dan raden.
   */
  strikt?: boolean
  /** Extra bezette blokken: ClickUp-meetings en meetings uit de app. */
  extraBezet?: Interval[]
  /** Bij verplaatsen: het eigen Google-blok telt niet als bezet. */
  negeerBlok?: Interval | null
}

/** Alle gekoppelde agenda's (personen) van een klant. */
export async function listOwners(salesClientId: string): Promise<CalendarOwner[]> {
  const admin = createAdminSupabaseClient()
  // Bewust '*': de handtekening- en merkkolommen bestaan pas na de migratie,
  // en een vaste kolomlijst zou de hele query dan laten falen.
  const { data, error } = await admin
    .from('sales_calendar_connections')
    .select('*')
    .eq('sales_client_id', salesClientId)
    .order('name')
  // Een mislukte lezing is niet "geen agenda's": wie een afspraak plant of verzet, keek dan niets meer na.
  stopBijLeesfout({ error })
  return ((data ?? []) as (CalendarOwner & Record<string, unknown>)[])
    .filter((o) => o.active !== false)
    // Deze lijst reist integraal naar de browser (agendakiezer). De Google-
    // tokens zijn versleuteld, maar horen daar hoe dan ook niet: strippen.
    .map(({ access_token: _a, refresh_token: _b, ...rest }) => {
      void _a; void _b
      return rest as CalendarOwner
    })
}

/**
 * Alles wat de kalender nodig heeft voor één venster. De witte segmenten worden
 * hier op de SERVER berekend en zo doorgegeven aan de UI, zodat tekenen en
 * hervalideren gegarandeerd dezelfde bron gebruiken.
 */
export async function loadCalendar(
  salesClientId: string, from: number, to: number, ownerId?: string | null, opties: CalendarOpties = {},
): Promise<CalendarData | null> {
  const admin = createAdminSupabaseClient()
  const client = await getSalesClient(salesClientId)
  if (!client) return null

  const owners = await listOwners(salesClientId)
  // Geen agenda gekozen → de eerste. Zo werkt het scherm meteen bij één agenda.
  const active = owners.find((o) => o.id === ownerId) ?? owners[0] ?? null

  const [{ data: rules, error: urenFout }, { data: exceptions, error: dagenFout }, { data: appts, error: afspraakFout }] = await Promise.all([
    admin.from('sales_availability_rules').select('weekday, start_time, end_time, calendar_id').eq('sales_client_id', salesClientId),
    admin.from('sales_availability_exceptions').select('date, closed, start_time, end_time, calendar_id').eq('sales_client_id', salesClientId),
    admin.from('sales_appointments')
      .select('*')
      .eq('sales_client_id', salesClientId).neq('status', 'cancelled')
      // Ruime marge: een afspraak die vóór het venster start kan erin doorlopen.
      .gte('starts_at', new Date(from - 86400000).toISOString())
      .lte('starts_at', new Date(to + 86400000).toISOString()),
  ])
  // Zonder de werkuren, sluitingsdagen of afspraken lijkt een bezet moment vrij. Strikt = geen vrije momenten, met de reden.
  let beschikbaarheidFout: string | null = null
  try { stopBijLeesfout({ error: urenFout }, { error: dagenFout }, { error: afspraakFout }) } catch (e) {
    if (!opties.strikt) throw e
    beschikbaarheidFout = 'De werkuren en afspraken konden niet gelezen worden.'
  }

  type Row = { calendar_id?: string | null }
  /**
   * Regels voor déze agenda. Heeft de persoon eigen werkuren, dan gelden die;
   * anders vallen we terug op de regels van de klant (calendar_id NULL). Zo
   * hoef je niet voor elke persoon alles opnieuw in te vullen.
   */
  const forOwner = <T extends Row>(list: T[] | null): T[] => {
    const all = list ?? []
    const own = active ? all.filter((r) => r.calendar_id === active.id) : []
    return own.length > 0 ? own : all.filter((r) => !r.calendar_id)
  }

  const allAppts = (appts ?? []) as {
    id: string; starts_at: string; ends_at: string; status: string
    lead_id: string | null; contact_id: string | null; calendar_id: string | null
    pipeline_id: string | null
    outcome?: string | null; deal_value_cents?: number | null; commission_pct?: number | null
    notes?: string | null; client_note?: string | null
    titel?: string | null; adres?: string | null; meet_url?: string | null; attendee_email?: string | null
    aanwezigheid?: string | null; verantwoordelijke_id?: string | null
    clickup_task_id?: string | null; external_event_id?: string | null
  }[]
  /**
   * Welke afspraken blokkeren déze agenda? Die van de persoon zelf — en dat is
   * sinds de merksplitsing meer dan één rij: "Marco × NextGenMedia" en
   * "Marco × NextGenSolutions" zijn twee koppelingen op hetzelfde Google-
   * account. Een afspraak op de ene moet de andere blokkeren, anders staat
   * Marco om 10 uur bij twee prospects tegelijk. Daarom tellen alle agenda's
   * met hetzelfde account-e-mailadres mee ("siblings"). Een afspraak van Bram
   * blijft Marco uiteraard niet in de weg zitten.
   */
  // Sinds Bram en Marco hetzelfde Google-account delen, telt naast het account
  // ook de persoon (ClickUp-lid of voornaam) — zie zelfdePersoon().
  const siblingIds = new Set(active ? owners.filter((o) => zelfdePersoon(active, o)).map((o) => o.id) : [])
  const appointments = active
    ? allAppts.filter((a) => a.calendar_id === null || siblingIds.has(a.calendar_id))
    : allAppts

  let busy: Interval[] = []
  if (active && opties.strikt) {
    try {
      busy = await haalBezetStrikt(active.id, from, to)
    } catch (e) {
      beschikbaarheidFout = `Google Agenda kon niet gelezen worden (${e instanceof Error ? e.message.slice(0, 120) : 'onbekende fout'}).`
    }
  } else if (active) {
    busy = await fetchBusy(active.id, from, to)
  }
  if (opties.strikt && !active) beschikbaarheidFout = 'Er is geen agenda gekozen.'
  // Het eigen event van een te verplaatsen afspraak blokkeert zichzelf niet.
  const negeer = opties.negeerBlok
  if (negeer) busy = busy.filter((b) => !(b.start === negeer.start && b.end === negeer.end))

  const segments = beschikbaarheidFout ? [] : bookableSegments({
    from, to, tz: client.timezone,
    rules: forOwner(rules as (WorkRule & Row)[] | null) as WorkRule[],
    exceptions: forOwner(exceptions as (WorkException & Row)[] | null) as WorkException[],
    busy: [...busy, ...(opties.extraBezet ?? [])],
    appointments: appointments.map((a) => ({ start: new Date(a.starts_at).getTime(), end: new Date(a.ends_at).getTime() })),
    booking: {
      bufferBeforeMin: client.buffer_before_min,
      bufferAfterMin: client.buffer_after_min,
      minNoticeMin: client.min_notice_min,
      maxHorizonDays: client.max_horizon_days,
      slotIntervalMin: client.slot_interval_min,
    },
  })

  // Namen erbij voor de blokjes in de kalender.
  const leadIds = appointments.map((a) => a.lead_id).filter(Boolean) as string[]
  const nameByLead = new Map<string, { company: string | null; contact: string | null }>()
  if (leadIds.length) {
    const { data: leads } = await admin
      .from('sales_leads')
      .select('id, sales_companies(name), sales_contacts(name)')
      .in('id', leadIds)
    for (const l of (leads ?? []) as { id: string; sales_companies?: { name?: string } | null; sales_contacts?: { name?: string } | null }[]) {
      nameByLead.set(l.id, { company: l.sales_companies?.name ?? null, contact: l.sales_contacts?.name ?? null })
    }
  }

  return {
    client,
    owners,
    ownerId: active?.id ?? null,
    segments,
    connected: active?.status === 'connected',
    beschikbaarheidFout,
    appointments: appointments.map((a) => ({
      id: a.id, starts_at: a.starts_at, ends_at: a.ends_at, status: a.status, lead_id: a.lead_id,
      calendar_id: a.calendar_id, pipeline_id: a.pipeline_id,
      outcome: a.outcome ?? null,
      deal_value_cents: a.deal_value_cents ?? null,
      commission_pct: a.commission_pct ?? null,
      notes: a.notes ?? null, client_note: a.client_note ?? null,
      titel: a.titel ?? null, adres: a.adres ?? null, meet_url: a.meet_url ?? null,
      attendee_email: a.attendee_email ?? null,
      aanwezigheid: a.aanwezigheid ?? null,
      verantwoordelijke_id: a.verantwoordelijke_id ?? null,
      clickup_task_id: a.clickup_task_id ?? null,
      external_event_id: a.external_event_id ?? null,
      gsm_melding_status: (a as { gsm_melding_status?: string | null }).gsm_melding_status ?? null,
      company: a.lead_id ? nameByLead.get(a.lead_id)?.company ?? null : null,
      contact: a.lead_id ? nameByLead.get(a.lead_id)?.contact ?? null : null,
    })),
  }
}

/**
 * Het merk van een lead zetten. Gebeurt bij het boeken van een afspraak: dan
 * pas ligt vast of het NextGenMedia of NextGenSolutions wordt, en daar hangen
 * de brochure, de afzender en de agenda aan vast.
 *
 * Er kan hier niets meer botsen: sinds er nog maar één actieve lead per bedrijf
 * bestaat, is er geen tweede kaart om tegenaan te lopen. De controle op een
 * dubbele sleutel blijft staan als vangnet, niet als verwacht pad.
 */
export async function moveLeadToPipeline(
  leadId: string, pipelineId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const admin = createAdminSupabaseClient()

  const { error } = await admin.from('sales_leads').update({ pipeline_id: pipelineId }).eq('id', leadId)
  if (error) {
    const dup = /duplicate key|unique/i.test(error.message)
    return { ok: false, error: dup ? 'Dit bedrijf staat al in de pipeline.' : 'Merk zetten mislukt' }
  }
  return { ok: true }
}
