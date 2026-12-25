import 'server-only'
import { getOrCreateSalesOrg, listOwners, loadCalendar, type CalendarOwner } from '@/lib/sales/service'
import { lijstAgendaEvents, type AgendaEvent } from '@/lib/sales/google-calendar'
import { persoonVanKoppeling, agendaBezetVoor, type BezetTaak } from '@/lib/agenda/bezet-server'
import type { kijkerVan } from '@/lib/agenda/server'
import { meetingVanVast } from '@/lib/bedrijven/afscherming'
import { isBookable, mergeIntervals, type Interval } from '@/lib/sales/availability'
import { veiligeFout } from '@/lib/meetings/server'
import { rijOfFout } from '@/lib/leesfout'
import { vasteBlokkenVoor, reeksZichtbaar } from '@/lib/agenda/team-server'
import {
  voegSamen, verbergItems, clickupMeetingBezet, zelfdePersoon, clickupPersoon,
  type KalenderItem, type MeetingBron, type AfspraakBron,
} from '@/lib/meetings/kalender'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

/** Wie kijkt (de ingelogde gebruiker): bepaalt welke titels zichtbaar zijn. */
export type KalenderKijker = Parameters<typeof kijkerVan>[1]

/** Een agenda-koppeling zoals listOwners ze geeft: zonder tokens, met naam, merk, ClickUp-persoon en handtekening. */
export type KalenderAgenda = CalendarOwner & { signature_phone?: string | null; signature_email?: string | null }

export type KalenderData = {
  agendas: KalenderAgenda[]
  agendaId: string | null
  items: KalenderItem[]
  /** Vrije (boekbare) stukken. Leeg als de beschikbaarheid niet betrouwbaar is. */
  segmenten: Interval[]
  beschikbaarheid: { ok: boolean; fout: string | null }
  bronnen: { google: { ok: boolean; fout: string | null }; clickup: { ok: boolean; fout: string | null } }
  syncWaarschuwing: string | null
  regels: { slotMin: number; duurMin: number; tijdzone: string }
  /** Vaste blokken en herhalende afspraken uit de teamagenda: niet boekbaar, intern een waarschuwing (`titel` = de tekst daarvan). */
  blokken?: { start: string; eind: string; titel: string }[]
}

export type Negeer = { meetingId?: string | null; afspraakId?: string | null }

/** Welke agenda tonen we zonder keuze? De vaste closer van NextGenMedia, anders de eerste. */
async function standaardAgenda(admin: Admin, owners: CalendarOwner[]): Promise<CalendarOwner | null> {
  // Niet te lezen = een fout: anders toont (en plant) Calendar ongemerkt in de agenda van iemand anders.
  const rij = rijOfFout<{ default_calendar_id?: string | null } | null>(await admin.from('sales_pipelines').select('default_calendar_id').eq('key', 'nextgenmedia').maybeSingle())
  const id = rij?.default_calendar_id
  return owners.find((o) => o.id === id) ?? owners[0] ?? null
}

/**
 * Alles voor Calendar in één venster, voor één persoon:
 *  · items: meetings, verkoopafspraken, ClickUp-meetings en losse Google-
 *    afspraken, samengevoegd zonder dubbels (zie voegSamen)
 *  · segmenten: vrije momenten = werkuren − Google vrij/bezet − ClickUp-
 *    meetings − meetings en verkoopafspraken uit de app. STRIKT: lukt Google
 *    of ClickUp niet, dan geen vrije momenten maar een duidelijke fout.
 *  · met `kijker`: wat hij in de agenda niet mag zien (privé van een collega, of van het andere
 *    bedrijf) staat er als "Bezet". De vrije momenten veranderen daar nooit door.
 */
export async function kalenderData(admin: Admin, opts: {
  agendaId?: string | null; van: number; tot: number; vrij?: boolean
  negeer?: Negeer
  /** Mag de kijker verkoopafspraken in detail zien (Verkoop-recht)? */
  verkoopDetails?: boolean
  kijker?: KalenderKijker | null
}): Promise<KalenderData> {
  const org = await getOrCreateSalesOrg()
  const owners = await listOwners(org.id)
  const agenda = owners.find((o) => o.id === opts.agendaId) ?? await standaardAgenda(admin, owners)
  const regels = { slotMin: org.slot_interval_min || 30, duurMin: org.default_duration_min || 30, tijdzone: org.timezone || 'Europe/Brussels' }
  // listOwners strip de Google-tokens al; de rest (naam, merk, handtekening) heeft agendabeheer nodig.
  const agendas = owners as KalenderAgenda[]
  const leeg: KalenderData = {
    agendas, agendaId: null, items: [], segmenten: [],
    beschikbaarheid: { ok: false, fout: 'Er is nog geen agenda gekoppeld.' },
    bronnen: { google: { ok: false, fout: null }, clickup: { ok: false, fout: null } },
    syncWaarschuwing: null, regels,
  }
  if (!agenda) return leeg

  // Ook inactieve agenda's van dezelfde persoon: wat daar nog in staat (meetings,
  // verkoopafspraken van vóór een overstap) blijft bezet en zichtbaar.
  const { data: alleKoppelingen, error: koppelFout } = await admin.from('sales_calendar_connections').select('id, name, account_email, clickup_assignee_id')
  const persoon = [...new Set([...owners, ...((alleKoppelingen ?? []) as typeof owners)]
    .filter((o) => zelfdePersoon(agenda, o)).map((o) => o.id))]
  const assignee = clickupPersoon(agenda, owners)
  const ruimVan = opts.van - 86400000, ruimTot = opts.tot + 86400000

  // ── Bronnen ophalen, elk met een eigen status ──────────────────────────────
  // Wat in de Agenda van de app tijd inneemt (item met begin- en einduur), voor de persoon van deze agenda.
  const clickupP: Promise<{ taken: BezetTaak[]; fout: string | null }> = (async () => {
    try {
      const p = await persoonVanKoppeling(admin, agenda)
      return { taken: await agendaBezetVoor(admin, p, ruimVan, ruimTot), fout: null }
    } catch (e) {
      return { taken: [], fout: `De agenda van de app kon niet gelezen worden (${veiligeFout(e)}).` }
    }
  })()
  const googleP: Promise<{ events: AgendaEvent[]; fout: string | null }> = lijstAgendaEvents(agenda.id, opts.van, opts.tot)
    .then((events) => ({ events, fout: null }))
    .catch((e) => ({ events: [], fout: `Google Agenda antwoordde niet (${veiligeFout(e)}).` }))
  const meetingsP = admin.from('klant_meetings')
    .select('*')
    .in('agenda_id', persoon).eq('status', 'ingepland')
    .lt('starts_at', new Date(ruimTot).toISOString()).gt('ends_at', new Date(ruimVan).toISOString())
  // De sync van ClickUp naar Google staat uit (versie 3): niets meer na te kijken.
  const syncP: Promise<Set<string> | undefined> = Promise.resolve(undefined)
  // Vaste blokken uit de teamagenda (Sales, Focuswerk …): klantboekingen nooit daarin, intern een waarschuwing.
  let blokkenFout: string | null = null
  const blokkenP = vasteBlokkenVoor(admin, assignee, ruimVan, ruimTot, agenda.name, { streng: true })
    .catch((e) => { blokkenFout = `De vaste blokken konden niet gelezen worden (${veiligeFout(e)}).`; return [] })
  const zichtP = opts.kijker ? kalenderZicht(admin, opts.kijker, clickupP) : Promise.resolve(null)
  const [cu, gg, mtRes, clickupMetMelding, blokken, zicht] = await Promise.all([clickupP, googleP, meetingsP, syncP, blokkenP, zichtP])
  const meetings = ((mtRes as { data: (MeetingBron & { agenda_id: string })[] | null }).data ?? [])
  const meetingsFout = (mtRes as { error?: { message?: string } | null }).error?.message ?? null

  // Extra bezet: items met uur uit de agenda van de app en meetings uit de app (die nog niet in Google staan).
  const negeerMeeting = opts.negeer?.meetingId ? meetings.find((m) => m.id === opts.negeer?.meetingId) : null
  const eigenTaken = new Set([negeerMeeting?.clickup_task_id].filter(Boolean) as string[])
  const extraBezet = mergeIntervals([
    ...clickupMeetingBezet(cu.taken.filter((t) => !eigenTaken.has(t.id))),
    ...meetings.filter((m) => m.id !== negeerMeeting?.id).map((m) => ({ start: Date.parse(m.starts_at), end: Date.parse(m.ends_at) })),
    ...blokken.map((b) => ({ start: b.start, end: b.end })),
  ])
  const negeerBlok = negeerMeeting ? { start: Date.parse(negeerMeeting.starts_at), end: Date.parse(negeerMeeting.ends_at) } : null

  const cal = await loadCalendar(org.id, opts.van, opts.tot, agenda.id, { strikt: true, extraBezet, negeerBlok })
  // Bij het verplaatsen van een verkoopafspraak: haar eigen blok terug vrijgeven.
  let segmenten = cal?.segments ?? []
  const negeerAfspraak = opts.negeer?.afspraakId ? cal?.appointments.find((a) => a.id === opts.negeer?.afspraakId) : null
  if (negeerAfspraak) {
    // Haar eigen blok in de agenda blokkeert ze ook: zonder herberekening
    // geven we enkel haar eigen tijdvak terug vrij, binnen de werkuren.
    segmenten = mergeIntervals([...segmenten, { start: Date.parse(negeerAfspraak.starts_at), end: Date.parse(negeerAfspraak.ends_at) }])
  }

  const fouten = [cal?.beschikbaarheidFout, cu.fout, meetingsFout ? `Meetings niet gelezen (${meetingsFout}).` : null, blokkenFout, koppelFout ? `Agenda's niet gelezen (${koppelFout.message}).` : null].filter(Boolean) as string[]
  const betrouwbaar = fouten.length === 0 && !!cal
  const syncWaarschuwing: string | null = null

  const afspraken: AfspraakBron[] = (cal?.appointments ?? [])
    .filter((a) => !a.calendar_id || persoon.includes(a.calendar_id))
    .map((a) => ({
      id: a.id, starts_at: a.starts_at, ends_at: a.ends_at, status: a.status,
      titel: (a as { titel?: string | null }).titel ?? null, company: a.company, contact: a.contact,
      meet_url: (a as { meet_url?: string | null }).meet_url ?? null,
      clickup_task_id: a.clickup_task_id ?? null, external_event_id: a.external_event_id ?? null,
      gsm_melding_status: (a as { gsm_melding_status?: string | null }).gsm_melding_status ?? null,
      details: opts.verkoopDetails !== false,
    }))
  const alle = voegSamen({
    meetings: meetings.filter((m) => Date.parse(m.ends_at) > opts.van && Date.parse(m.starts_at) < opts.tot),
    afspraken: afspraken.filter((a) => Date.parse(a.ends_at) > opts.van && Date.parse(a.starts_at) < opts.tot),
    clickup: cu.taken.filter((t) => t.dueMs > opts.van && (t.startMs ?? t.dueMs) < opts.tot),
    google: gg.events.map((e) => ({ id: e.id, titel: e.titel, start: e.start, eind: e.eind, meetUrl: e.meetUrl, link: e.link, clickupTaskId: e.clickupTaskId, heleDag: e.heleDag, vrij: e.vrij, geannuleerd: e.geannuleerd })),
    clickupMetMelding: clickupMetMelding ?? undefined,
  })
  const adres = opts.kijker?.email.trim().toLowerCase()
  const eigenAgenda = !!adres && [(agenda as KalenderAgenda).signature_email, agenda.account_email].some((e) => String(e ?? '').trim().toLowerCase() === adres)
  const meetingPer = new Map(meetings.map((m) => [m.id, m]))
  const afspraakPer = new Map((cal?.appointments ?? []).map((a) => [a.id, a]))
  const items = !zicht ? alle : verbergItems(alle, (i) => {
    if (i.bron === 'clickup') return !zicht.taken.has(i.id)
    if (!zicht.beperkt) return false
    if (i.bron === 'google') return !eigenAgenda
    if (i.bron === 'afspraak') {
      // Zonder Verkoop-recht staat er toch al geen naam bij.
      if (eigenAgenda || opts.verkoopDetails === false || i.id === opts.negeer?.afspraakId) return false
      const p = afspraakPer.get(i.id)?.pipeline_id
      return !p || p !== zicht.pipeline
    }
    const m = i.id === opts.negeer?.meetingId ? null : meetingPer.get(i.id)
    return !!m && !zicht.meeting(m)
  })

  return {
    agendas, agendaId: agenda.id, items,
    blokken: blokken.filter((b) => b.end > opts.van && b.start < opts.tot).map((b) => ({ start: new Date(b.start).toISOString(), eind: new Date(b.end).toISOString(), titel: zicht && !zicht.blok(b) ? 'Bezet' : `${b.soort === 'blok' ? 'Vast blok' : 'Herhalende afspraak'}: ${b.titel}` })),
    segmenten: betrouwbaar && opts.vrij !== false ? segmenten : [],
    beschikbaarheid: { ok: betrouwbaar, fout: betrouwbaar ? null : `Vrije momenten kunnen nu niet betrouwbaar berekend worden. ${fouten.join(' ')}`.trim() },
    bronnen: {
      google: { ok: !gg.fout && !cal?.beschikbaarheidFout, fout: gg.fout ?? cal?.beschikbaarheidFout ?? null },
      clickup: { ok: !cu.fout, fout: cu.fout },
    },
    syncWaarschuwing, regels,
  }
}

/**
 * Wat mag deze kijker zien? Zelfde regels als in de agenda zelf (itemZichtbaar), ook voor zaakvoerders:
 * privé blijft privé. Lukt het lezen niet, dan enkel wat zeker van hem is.
 */
async function kalenderZicht(admin: Admin, kijker: KalenderKijker, clickupP: Promise<{ taken: BezetTaak[] }>) {
  try {
    // Pas laden als er iemand kijkt: de planner en de klantboeking hebben dit niet nodig.
    const { kijkerVan, laadZicht, itemZichtbaar, meetingVanKijker, toegewezenVan } = await import('@/lib/agenda/server')
    const k = await kijkerVan(admin as never, kijker)
    if (!k) throw new Error('niet gekend in de agenda')
    const [z, { taken, wie }, pipeline] = await Promise.all([
      laadZicht(admin as never, k),
      // Alle toegewezenen: de bezette taken zelf kennen enkel de persoon van deze agenda.
      clickupP.then(async (cu) => ({ taken: cu.taken, wie: await toegewezenVan(admin as never, cu.taken.map((t) => t.ag.id)) })),
      // Het merk van een verkoopafspraak, enkel nodig voor wie aan één bedrijf vastzit.
      k.vast ? admin.from('sales_pipelines').select('id').eq('key', k.vast).maybeSingle().then((r: { data: { id: string } | null }) => r.data?.id ?? null) as Promise<string | null> : null,
    ])
    return {
      beperkt: !!k.vast, pipeline,
      taken: new Set(taken.filter((t) => itemZichtbaar(t.ag, wie.get(t.ag.id) ?? [], z)).map((t) => t.id)),
      meeting: (m: object) => meetingVanKijker(k, m),
      blok: (b: Parameters<typeof reeksZichtbaar>[0]) => reeksZichtbaar(b, z),
    }
  } catch (e) {
    console.error('[kalender:zicht]', e instanceof Error ? e.message : e)
    return { beperkt: !kijker.isAdmin, pipeline: null, taken: new Set<string>(), meeting: (m: object) => meetingVanVast('onbekend', { id: kijker.userId, email: kijker.email }, m), blok: () => false }
  }
}

/**
 * Is [start, eind) op deze agenda nu (vers berekend) nog vrij? Voor het opslaan
 * vanuit Calendar (slepen) en bij verplaatsen. Strikt: kan het niet gecontroleerd
 * worden, dan is het antwoord nee, met de reden.
 */
export async function controleerVrij(admin: Admin, opts: { agendaId: string; start: number; eind: number; negeer?: Negeer }): Promise<{ vrij: true } | { vrij: false; reden: string; status: number }> {
  const d = await kalenderData(admin, { agendaId: opts.agendaId, van: opts.start - 86400000, tot: opts.eind + 86400000, negeer: opts.negeer })
  if (d.agendaId !== opts.agendaId) return { vrij: false, reden: 'Deze agenda bestaat niet (meer).', status: 400 }
  if (!d.beschikbaarheid.ok) return { vrij: false, reden: d.beschikbaarheid.fout ?? 'Beschikbaarheid niet te controleren.', status: 503 }
  if (!isBookable(d.segmenten, opts.start, opts.eind)) {
    return { vrij: false, reden: 'Dit moment is intussen niet meer vrij. Kies een ander tijdstip.', status: 409 }
  }
  return { vrij: true }
}

export type Conflict = { titel: string; start: string; eind: string; bron: string }

/**
 * Intern plannen mag op ELK tijdstip (ook buiten de werkuren, de klanturen of
 * binnen 72 uur). Wat wél telt: overlapt het met iets anders in de agenda van
 * die persoon? Dat is een waarschuwing, geen verbod. `betrouwbaar: false` als
 * Google of de agenda niet gelezen kon worden — ook dat melden we.
 */
export async function controleerConflicten(admin: Admin, opts: { agendaId: string; start: number; eind: number; negeer?: Negeer; kijker?: KalenderKijker | null }): Promise<{ betrouwbaar: boolean; fout: string | null; lijst: Conflict[] }> {
  const d = await kalenderData(admin, { agendaId: opts.agendaId, van: opts.start - 86400000, tot: opts.eind + 86400000, vrij: false, negeer: opts.negeer, kijker: opts.kijker })
  const lijst = d.items
    .filter((i) => !(opts.negeer?.meetingId && i.id === opts.negeer.meetingId && (i.bron === 'meeting' || i.bron === 'klantboeking')))
    .filter((i) => !(opts.negeer?.afspraakId && i.id === opts.negeer.afspraakId && i.bron === 'afspraak'))
    .filter((i) => Date.parse(i.start) < opts.eind && opts.start < Date.parse(i.eind))
    .map((i) => ({ titel: i.titel, start: i.start, eind: i.eind, bron: i.bron as string }))
  // Een vast blok (Sales, Focuswerk …) of herhalende afspraak is geen verbod intern, wel een waarschuwing met de reden.
  for (const b of d.blokken ?? []) if (Date.parse(b.start) < opts.eind && opts.start < Date.parse(b.eind)) lijst.push({ titel: b.titel, start: b.start, eind: b.eind, bron: 'blok' })
  // Ook een meeting of vast blok dat niet gelezen kon worden: dan weten we niet of er iets overlapt.
  const fout = [d.bronnen.google.fout, d.bronnen.clickup.fout].filter(Boolean).join(' ') || d.beschikbaarheid.fout
  return { betrouwbaar: !fout, fout, lijst }
}
