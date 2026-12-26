import 'server-only'
import { baseUrl } from '@/lib/email'
import { appPersonen, kiesPersoon, lijstVoor, maakAppTaak, appTaakStanden, zetAppToegewezen, sluitAppTaak, appTaakUrl, type AppTaakStand } from '@/lib/agenda/app-taken-server'
import { REF as OPVOLG_REF } from '@/lib/opvolging-label'
import { veiligeFout } from '@/lib/meetings/server'
import {
  valideerLeadTaak, leadLink, leadTaakMarker, leadTaakNaam, leadTaakOmschrijving, deadlineMs, merkNaam, type LeadTaakInvoer,
  opdrachtLink, opdrachtTaakMarker, opdrachtTaakOmschrijving, teamTaakMarker, teamTaakOmschrijving, taakIsAf,
  ngsLink, ngsTaakMarker, ngsTaakOmschrijving,
} from '@/lib/sales/lead-taken'
import { lijstOfFout, nietTeLezen, rijOfFout } from '@/lib/leesfout'

/**
 * Taken bij een lead, een project (opdracht), een deal van NextGenSolutions en
 * teamtaken (Command Center). Eén rij per taak (sales_lead_taken,
 * opdracht_taken, ngs_deal_taken, team_taken), met de taak in de Agenda van de
 * app ernaast (`ag_item_id`, sinds versie 3: ClickUp is weg). Aanmaken is veilig
 * te herhalen: dezelfde aanvraag_sleutel geeft dezelfde taak terug, en de
 * agendataak heeft een vaste terugverwijzing (`bron_ref`).
 *
 * Status, wie en deadline komen uit de Agenda: wie daar iemand anders op de
 * taak zet of ze afvinkt, ziet dat bij het volgende openen ook hier.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

export type TaakRij = {
  id: string; lead_id?: string; opdracht_id?: string; aanvraag_sleutel: string | null; omschrijving: string; notitie: string | null; deadline: string | null; merk: string
  clickup_list_id: string | null; clickup_assignee_id: number | null; clickup_assignee_naam: string | null
  clickup_task_id: string | null; clickup_url: string | null; clickup_status: string | null; clickup_status_kleur: string | null; clickup_status_type: string | null
  status_gelezen_op: string | null; sync_status: 'wacht' | 'ok' | 'fout'; sync_fout: string | null
  created_by: string | null; created_by_email: string | null; created_at: string; updated_at: string
  afgerond_op?: string | null; client_id?: string | null; klant_naam?: string | null
  /** De taak in de Agenda (versie 3). */
  ag_item_id?: string | null
  /** Wie de taak doet (ag_personen.id). */
  persoon_id?: string | null
}
export type LeadTaakRij = TaakRij & { lead_id: string }
export type OpdrachtTaakRij = TaakRij & { opdracht_id: string }
export type NgsTaakRij = TaakRij & { deal_id: string }

/** Waar een taak bij hoort: de tabel, de koppeling en hoe de ClickUp-taak eruitziet. */
type Context = { bedrijf: string | null; contact: string | null; titel: string | null; verantwoordelijke: { email: string | null; naam: string | null } }
type Bron = {
  tabel: 'sales_lead_taken' | 'opdracht_taken' | 'team_taken' | 'ngs_deal_taken'
  kolom: 'lead_id' | 'opdracht_id' | 'bron' | 'deal_id'
  nietGevonden: string
  info: (admin: Admin, id: string) => Promise<Context | null>
  marker: (taakId: string) => string
  naam: (t: TaakRij, c: Context) => string
  omschrijving: (t: TaakRij, c: Context, marker: string) => { tekst: string; markdown: string }
}

export class LeadTaakFout extends Error {
  constructor(public publiek: string, public status = 400) { super(publiek) }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const nu = () => new Date().toISOString()
const vandaagBrussel = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })

async function bewaarIn(admin: Admin, tabel: Bron['tabel'], id: string, velden: Partial<TaakRij>): Promise<TaakRij> {
  const { data, error } = await admin.from(tabel).update({ ...velden, updated_at: nu() }).eq('id', id).select('*').single()
  if (error) throw new Error(error.message)
  return data as TaakRij
}

/** Uitleg als er geen lijst in de agenda gevonden wordt voor dit bedrijf; null = in orde. */
export function lijstProbleem(merk: string, lijstId: string | null): string | null {
  if (lijstId) return null
  return `Er is geen lijst in de Agenda voor ${merkNaam(merk)}. Kies er een bij Projecten → Instellingen.`
}

/**
 * Wie je kan kiezen (de personen van de agenda) en per bedrijf of er een lijst
 * is. `standaard`: de verantwoordelijke van de lead of opdracht (e-mail of
 * naam); lukt dat niet, dan wie het venster open heeft.
 */
export async function leadTaakOpties(admin: Admin, mijnEmail: string | null = null, standaard: { email?: string | null; naam?: string | null } | null = null): Promise<{ ingesteld: boolean; leden: { id: string; naam: string; email: string }[]; lijsten: { merk: string; naam: string; ok: boolean; probleem: string | null }[]; ik: string | null; standaard: string | null }> {
  const [personen, lijsten] = await Promise.all([
    appPersonen(admin),
    Promise.all(['nextgenmedia', 'nextgensolutions'].map(async (k) => {
      const id = await lijstVoor(admin, k as 'nextgenmedia' | 'nextgensolutions').catch(() => undefined)
      const probleem = id === undefined ? 'De lijst in de Agenda kon even niet gelezen worden. Open dit venster opnieuw.' : lijstProbleem(k, id)
      return { merk: k, naam: merkNaam(k), ok: !probleem, probleem }
    })),
  ])
  const leden = personen.map((p) => ({ id: p.id, naam: p.naam, email: p.email ?? '' }))
  const ik = kiesPersoon(personen, { email: mijnEmail })
  return { ingesteld: true, leden, lijsten, ik, standaard: (standaard ? kiesPersoon(personen, standaard) : null) ?? ik }
}

/** Velden op de rij zoals de agenda de taak nu toont. */
function standVelden(s: AppTaakStand): Partial<TaakRij> {
  return {
    clickup_status: s.weg ? 'verwijderd' : s.klaar ? 'klaar' : 'open',
    clickup_status_type: s.weg ? 'weg' : s.klaar ? 'closed' : 'open',
    clickup_status_kleur: null, clickup_url: s.url,
    ...(s.wie.length ? { persoon_id: s.wie[0].id, clickup_assignee_naam: s.wie.map((w) => w.naam).join(', ') } : { persoon_id: null, clickup_assignee_naam: null }),
    ...(s.deadline ? { deadline: s.deadline } : {}),
  }
}

/** De agendastap van één taak. Werpt nooit: de uitkomst staat op de rij. */
async function stapAgenda(admin: Admin, bron: Bron, t: TaakRij, ctx: Context): Promise<TaakRij> {
  const bewaar = (velden: Partial<TaakRij>) => bewaarIn(admin, bron.tabel, t.id, velden)
  try {
    const marker = bron.marker(t.id)
    const tekst = bron.omschrijving(t, ctx, marker).markdown.split('\n').filter((r) => !r.startsWith('Ref: ')).join('\n')
    // Zonder lijst zou de taak voor iedereen zichtbaar zijn: dan liever een duidelijke fout.
    const lijstId = await lijstVoor(admin, t.merk === 'nextgensolutions' ? 'nextgensolutions' : 'nextgenmedia')
    if (!lijstId) throw new Error('Geen lijst in de agenda voor dit bedrijf. Kies er een bij Projecten → Instellingen.')
    const itemId = await maakAppTaak(admin, {
      bron_ref: marker, titel: bron.naam(t, ctx), beschrijving: tekst, deadline: t.deadline,
      lijst: { id: lijstId },
      toegewezen: t.persoon_id ? [t.persoon_id] : [], client_id: t.client_id ?? null, gemaakt_door: t.created_by_email,
    })
    return bewaar({ ag_item_id: itemId, clickup_url: appTaakUrl(itemId), clickup_status: 'open', clickup_status_type: 'open', status_gelezen_op: nu(), sync_status: 'ok', sync_fout: null })
  } catch (e) {
    return bewaar({ sync_status: 'fout', sync_fout: veiligeFout(e) })
  }
}

/** Taken van vóór versie 3 (in ClickUp gemaakt) vinden hun agendataak terug op het ClickUp-id. */
async function koppelOudeTaken(admin: Admin, tabel: Bron['tabel'], rijen: TaakRij[]): Promise<TaakRij[]> {
  const oud = rijen.filter((t) => !t.ag_item_id && t.clickup_task_id)
  if (!oud.length) return rijen
  const data = await lijstOfFout(admin.from('ag_items').select('id, clickup_id').in('clickup_id', oud.map((t) => t.clickup_task_id)))
  const per = new Map((data as { id: string; clickup_id: string }[]).map((r) => [r.clickup_id, r.id]))
  return Promise.all(rijen.map(async (t) => {
    const item = !t.ag_item_id && t.clickup_task_id ? per.get(t.clickup_task_id) : null
    if (!item) return t
    await admin.from(tabel).update({ ag_item_id: item }).eq('id', t.id)
    return { ...t, ag_item_id: item }
  }))
}

/** De rijen met hun stand uit de agenda; wat veranderde, komt ook op de rij. */
async function metStand(admin: Admin, tabel: Bron['tabel'], rijen: TaakRij[]): Promise<TaakRij[]> {
  const gekoppeld = await koppelOudeTaken(admin, tabel, rijen)
  const standen = await appTaakStanden(admin, gekoppeld.map((t) => t.ag_item_id ?? '').filter(Boolean))
  return Promise.all(gekoppeld.map(async (t) => {
    const s = t.ag_item_id ? standen.get(t.ag_item_id) : null
    if (!s) return t
    const v = standVelden(s)
    // Staat ze in de agenda weer open, dan is ze hier ook niet meer af.
    const heropend = !!t.afgerond_op && !s.klaar && !s.weg
    const anders = heropend || (Object.keys(v) as (keyof TaakRij)[]).some((k) => (v[k] ?? null) !== (t[k] ?? null))
    if (!anders) return t
    const extra = heropend ? { afgerond_op: null } : s.klaar && !t.afgerond_op ? { afgerond_op: nu() } : {}
    const { data } = await admin.from(tabel).update({ ...v, ...extra, status_gelezen_op: nu(), updated_at: nu() }).eq('id', t.id).select('*').maybeSingle()
    return (data as TaakRij | null) ?? { ...t, ...v, ...extra }
  }))
}

// ── Bronnen ──────────────────────────────────────────────────────────────────

async function emailVanGebruiker(admin: Admin, userId: string | null | undefined): Promise<string | null> {
  if (!userId) return null
  try {
    const auth = (admin as unknown as { auth?: { admin?: { getUserById: (id: string) => Promise<{ data?: { user?: { email?: string | null } | null } }> } } }).auth
    const r = await auth?.admin?.getUserById(userId)
    return r?.data?.user?.email ?? null
  } catch { return null }
}

const LEAD: Bron = {
  tabel: 'sales_lead_taken', kolom: 'lead_id', nietGevonden: 'Lead niet gevonden.',
  async info(admin, leadId) {
    const data = rijOfFout(await admin.from('sales_leads').select('id, assigned_to, sales_companies ( name ), sales_contacts ( name )').eq('id', leadId).maybeSingle())
    if (!data) return null
    const r = data as { assigned_to?: string | null; sales_companies?: { name?: string | null } | null; sales_contacts?: { name?: string | null } | null }
    return { bedrijf: r.sales_companies?.name ?? null, contact: r.sales_contacts?.name ?? null, titel: null, verantwoordelijke: { email: await emailVanGebruiker(admin, r.assigned_to), naam: null } }
  },
  marker: leadTaakMarker,
  naam: (t, c) => leadTaakNaam(t.omschrijving, c.bedrijf),
  omschrijving: (t, c, marker) => leadTaakOmschrijving({ link: leadLink(baseUrl(), t.lead_id as string), bedrijf: c.bedrijf, contact: c.contact, notitie: t.notitie, door: t.created_by_email, marker }),
}

const OPDRACHT: Bron = {
  tabel: 'opdracht_taken', kolom: 'opdracht_id', nietGevonden: 'Opdracht niet gevonden.',
  async info(admin, opdrachtId) {
    let { data, error } = await admin.from('opdrachten').select('id, titel, client_id, klant_vrij, verantwoordelijke').eq('id', opdrachtId).maybeSingle()
    // Vóór de migratie van de verantwoordelijke: zonder die kolom opnieuw.
    if (error && /verantwoordelijke/i.test(error.message)) ({ data, error } = await admin.from('opdrachten').select('id, titel, client_id, klant_vrij').eq('id', opdrachtId).maybeSingle())
    nietTeLezen(error)
    if (!data) return null
    const o = data as { titel: string | null; client_id: string | null; klant_vrij: string | null; verantwoordelijke?: string | null }
    let bedrijf = o.klant_vrij ?? null
    let contact: string | null = null
    if (o.client_id) {
      const { data: k } = await admin.from('clients').select('company_name, contact_name').eq('id', o.client_id).maybeSingle()
      bedrijf = (k as { company_name?: string | null } | null)?.company_name ?? bedrijf
      contact = (k as { contact_name?: string | null } | null)?.contact_name ?? null
    }
    return { bedrijf, contact, titel: o.titel ?? null, verantwoordelijke: { email: null, naam: o.verantwoordelijke ?? null } }
  },
  marker: opdrachtTaakMarker,
  naam: (t, c) => leadTaakNaam(t.omschrijving, c.bedrijf),
  omschrijving: (t, c, marker) => opdrachtTaakOmschrijving({ link: opdrachtLink(baseUrl(), t.opdracht_id as string), bedrijf: c.bedrijf, titel: c.titel, contact: c.contact, notitie: t.notitie, door: t.created_by_email, marker }),
}

/** Een deal in de eigen pipeline van NextGenSolutions (los van klanten en projecten). */
const NGS: Bron = {
  tabel: 'ngs_deal_taken', kolom: 'deal_id', nietGevonden: 'Deal niet gevonden.',
  async info(admin, dealId) {
    const data = rijOfFout(await admin.from('ngs_deals').select('id, bedrijf, contactpersoon, titel, verantwoordelijke').eq('id', dealId).is('verwijderd_op', null).maybeSingle())
    if (!data) return null
    const d = data as { bedrijf: string; contactpersoon: string | null; titel: string | null; verantwoordelijke: string | null }
    // De info kan lang zijn: in de taaknaam en -tekst enkel de eerste regel, kort.
    const kort = (d.titel ?? '').split('\n')[0].trim().slice(0, 80) || null
    return { bedrijf: d.bedrijf, contact: d.contactpersoon, titel: kort, verantwoordelijke: { email: null, naam: d.verantwoordelijke } }
  },
  marker: ngsTaakMarker,
  naam: (t, c) => leadTaakNaam(t.omschrijving, c.bedrijf),
  omschrijving: (t, c, marker) => ngsTaakOmschrijving({ link: ngsLink(baseUrl(), (t as TaakRij & { deal_id?: string }).deal_id as string), bedrijf: c.bedrijf, titel: c.titel, contact: c.contact, notitie: t.notitie, door: t.created_by_email, marker }),
}

// ── Algemeen: aanmaken, opnieuw, lezen, verantwoordelijke wijzigen ──────────

async function maakTaak(admin: Admin, bron: Bron, bronId: string, b: LeadTaakInvoer & { aanvraag_sleutel?: unknown }, door: { userId: string | null; email: string | null }, extra: Record<string, unknown> = {}): Promise<{ taak: TaakRij; herhaald: boolean }> {
  const sleutel = String(b.aanvraag_sleutel ?? '')
  if (!UUID.test(sleutel)) throw new LeadTaakFout('Ongeldige aanvraag. Open het venster opnieuw.')
  // Zelfde aanvraag = zelfde taak. Raakte ze de vorige keer niet in de agenda, dan nu alsnog (vaste ref, dus nooit dubbel).
  const herhaal = async (r: TaakRij) => ({ taak: r.sync_status === 'ok' ? r : await taakOpnieuw(admin, bron, bronId, r.id), herhaald: true })
  const { data: al } = await admin.from(bron.tabel).select('*').eq('aanvraag_sleutel', sleutel).maybeSingle()
  if (al) return herhaal(al as TaakRij)

  const v = valideerLeadTaak(b, vandaagBrussel())
  if (!v.ok) throw new LeadTaakFout(v.fout)
  const w = v.waarde
  const ctx = await bron.info(admin, bronId)
  if (!ctx) throw new LeadTaakFout(bron.nietGevonden, 404)

  // Wie de taak doet: een persoon uit de agenda.
  const personen = await appPersonen(admin)
  const persoon = personen.find((p) => p.id === w.assigneeId)
  if (!persoon) throw new LeadTaakFout('Deze persoon staat niet (meer) in de agenda. Kies iemand anders.')

  const { data: rij, error } = await admin.from(bron.tabel).insert({
    [bron.kolom]: bronId, aanvraag_sleutel: sleutel, omschrijving: w.omschrijving, notitie: w.notitie, deadline: w.deadline, merk: w.merk,
    clickup_assignee_naam: persoon.naam, persoon_id: persoon.id,
    sync_status: 'wacht', created_by: door.userId, created_by_email: door.email, ...extra,
  }).select('*').single()
  if (error) {
    if (/duplicate|unique|23505/i.test(error.message)) {
      const { data: dubbel } = await admin.from(bron.tabel).select('*').eq('aanvraag_sleutel', sleutel).maybeSingle()
      if (dubbel) return herhaal(dubbel as TaakRij)
    }
    if (/_taken|relation|does not exist|could not find|persoon_id|ag_item_id/i.test(error.message)) {
      throw new LeadTaakFout('Deze taken zijn nog niet klaar in de databank (migratie ontbreekt). Er is niets aangemaakt.', 503)
    }
    throw new Error(error.message)
  }
  const taak = await stapAgenda(admin, bron, rij as TaakRij, ctx)
  return { taak, herhaald: false }
}

async function taakOpnieuw(admin: Admin, bron: Bron, bronId: string, taakId: string): Promise<TaakRij> {
  if (!UUID.test(taakId)) throw new LeadTaakFout('Taak niet gevonden.', 404)
  const { data, error: leesFout } = await admin.from(bron.tabel).select('*').eq('id', taakId).eq(bron.kolom, bronId).maybeSingle()
  nietTeLezen(leesFout)
  if (!data) throw new LeadTaakFout('Taak niet gevonden.', 404)
  const t = data as TaakRij
  if (t.sync_status === 'ok' && (t.ag_item_id || t.clickup_task_id)) return t
  const ctx = await bron.info(admin, bronId)
  return stapAgenda(admin, bron, t, ctx ?? { bedrijf: null, contact: null, titel: null, verantwoordelijke: { email: null, naam: null } })
}

/** De taken van een lead, opdracht of deal, met hun stand zoals de agenda ze nu toont. */
async function takenVan(admin: Admin, bron: Bron, bronId: string): Promise<{ taken: TaakRij[]; statusFout: string | null }> {
  const { data, error } = await admin.from(bron.tabel).select('*').eq(bron.kolom, bronId).order('created_at', { ascending: false }).limit(50)
  if (error) {
    if ((bron.tabel === 'opdracht_taken' || bron.tabel === 'ngs_deal_taken') && /_taken|relation|does not exist|could not find/i.test(error.message)) return { taken: [], statusFout: null }
    throw new Error(error.message)
  }
  try {
    return { taken: await metStand(admin, bron.tabel, (data ?? []) as TaakRij[]), statusFout: null }
  } catch (e) {
    return { taken: (data ?? []) as TaakRij[], statusFout: `De stand uit de agenda kon niet gelezen worden (${veiligeFout(e)}). Je ziet de laatst gekende stand.` }
  }
}

/** Andere verantwoordelijke: in de agenda en bij ons. */
async function wijzigVerantwoordelijke(admin: Admin, bron: Bron, bronId: string, taakId: string, persoonId: unknown): Promise<TaakRij> {
  if (!UUID.test(taakId)) throw new LeadTaakFout('Taak niet gevonden.', 404)
  const { data, error: leesFout } = await admin.from(bron.tabel).select('*').eq('id', taakId).eq(bron.kolom, bronId).maybeSingle()
  nietTeLezen(leesFout)
  if (!data) throw new LeadTaakFout('Taak niet gevonden.', 404)
  const t = data as TaakRij
  const personen = await appPersonen(admin)
  const p = personen.find((x) => x.id === String(persoonId ?? ''))
  if (!p) throw new LeadTaakFout('Kies wie verantwoordelijk is.')
  const [gekoppeld] = await koppelOudeTaken(admin, bron.tabel, [t])
  if (gekoppeld.ag_item_id) await zetAppToegewezen(admin, gekoppeld.ag_item_id, [p.id])
  return bewaarIn(admin, bron.tabel, t.id, { persoon_id: p.id, clickup_assignee_naam: p.naam })
}

/** Standaard-verantwoordelijke voor het venster "Taak toevoegen". */
async function standaardVoor(admin: Admin, bron: Bron, bronId: string): Promise<{ email?: string | null; naam?: string | null } | null> {
  const ctx = await bron.info(admin, bronId).catch(() => null)
  return ctx?.verantwoordelijke ?? null
}

// ── Leads (pipeline) ─────────────────────────────────────────────────────────

/** Nieuwe taak bij een lead: eerst bij ons, dan in de agenda. Zelfde aanvraag = zelfde taak. */
export async function maakLeadTaak(admin: Admin, leadId: string, b: LeadTaakInvoer & { aanvraag_sleutel?: unknown }, door: { userId: string | null; email: string | null }): Promise<{ taak: LeadTaakRij; herhaald: boolean }> {
  return maakTaak(admin, LEAD, leadId, b, door) as Promise<{ taak: LeadTaakRij; herhaald: boolean }>
}
/** Een taak die niet in de agenda raakte opnieuw proberen (zonder dubbel). */
export async function leadTaakOpnieuw(admin: Admin, leadId: string, taakId: string): Promise<LeadTaakRij> {
  return taakOpnieuw(admin, LEAD, leadId, taakId) as Promise<LeadTaakRij>
}
export async function leadTaken(admin: Admin, leadId: string): Promise<{ taken: LeadTaakRij[]; statusFout: string | null }> {
  return takenVan(admin, LEAD, leadId) as Promise<{ taken: LeadTaakRij[]; statusFout: string | null }>
}
export async function leadTaakVerantwoordelijke(admin: Admin, leadId: string, taakId: string, assigneeId: unknown): Promise<LeadTaakRij> {
  return wijzigVerantwoordelijke(admin, LEAD, leadId, taakId, assigneeId) as Promise<LeadTaakRij>
}
export const leadStandaard = (admin: Admin, leadId: string) => standaardVoor(admin, LEAD, leadId)

// ── Opdrachten (opdrachtenbord) ──────────────────────────────────────────────

export async function maakOpdrachtTaak(admin: Admin, opdrachtId: string, b: LeadTaakInvoer & { aanvraag_sleutel?: unknown }, door: { userId: string | null; email: string | null }): Promise<{ taak: OpdrachtTaakRij; herhaald: boolean }> {
  return maakTaak(admin, OPDRACHT, opdrachtId, b, door) as Promise<{ taak: OpdrachtTaakRij; herhaald: boolean }>
}
export async function opdrachtTaakOpnieuw(admin: Admin, opdrachtId: string, taakId: string): Promise<OpdrachtTaakRij> {
  return taakOpnieuw(admin, OPDRACHT, opdrachtId, taakId) as Promise<OpdrachtTaakRij>
}
export async function opdrachtTaken(admin: Admin, opdrachtId: string): Promise<{ taken: OpdrachtTaakRij[]; statusFout: string | null }> {
  return takenVan(admin, OPDRACHT, opdrachtId) as Promise<{ taken: OpdrachtTaakRij[]; statusFout: string | null }>
}
export async function opdrachtTaakVerantwoordelijke(admin: Admin, opdrachtId: string, taakId: string, assigneeId: unknown): Promise<OpdrachtTaakRij> {
  return wijzigVerantwoordelijke(admin, OPDRACHT, opdrachtId, taakId, assigneeId) as Promise<OpdrachtTaakRij>
}
export const opdrachtStandaard = (admin: Admin, opdrachtId: string) => standaardVoor(admin, OPDRACHT, opdrachtId)

// ── NextGenSolutions (eigen pipeline) ────────────────────────────────────────

export async function maakNgsTaak(admin: Admin, dealId: string, b: LeadTaakInvoer & { aanvraag_sleutel?: unknown }, door: { userId: string | null; email: string | null }): Promise<{ taak: NgsTaakRij; herhaald: boolean }> {
  return maakTaak(admin, NGS, dealId, b, door) as Promise<{ taak: NgsTaakRij; herhaald: boolean }>
}
export async function ngsTaakOpnieuw(admin: Admin, dealId: string, taakId: string): Promise<NgsTaakRij> {
  return taakOpnieuw(admin, NGS, dealId, taakId) as Promise<NgsTaakRij>
}
export async function ngsTaken(admin: Admin, dealId: string): Promise<{ taken: NgsTaakRij[]; statusFout: string | null }> {
  return takenVan(admin, NGS, dealId) as Promise<{ taken: NgsTaakRij[]; statusFout: string | null }>
}
export async function ngsTaakVerantwoordelijke(admin: Admin, dealId: string, taakId: string, assigneeId: unknown): Promise<NgsTaakRij> {
  return wijzigVerantwoordelijke(admin, NGS, dealId, taakId, assigneeId) as Promise<NgsTaakRij>
}
export const ngsStandaard = (admin: Admin, dealId: string) => standaardVoor(admin, NGS, dealId)

// ── Teamtaken (Command Center) ───────────────────────────────────────────────
// Taken die we aan elkaar toewijzen, los van een lead of project. Zelfde
// flow (gewone taak in de agenda, deadline, toegewezen), in de lijst van
// NextGenMedia of NextGenSolutions. Alle rijen hangen aan bron 'team'.

const TEAM_ID = 'team'
const TEAM: Bron = {
  tabel: 'team_taken', kolom: 'bron', nietGevonden: 'Taak niet gevonden.',
  async info() { return { bedrijf: null, contact: null, titel: null, verantwoordelijke: { email: null, naam: null } } },
  marker: teamTaakMarker,
  naam: (t) => leadTaakNaam(t.omschrijving, t.klant_naam ?? null),
  omschrijving: (t, _c, marker) => teamTaakOmschrijving({ link: `${baseUrl().replace(/\/$/, '')}/admin`, klant: t.klant_naam ?? null, notitie: t.notitie, door: t.created_by_email, marker }),
}

export async function maakTeamTaak(admin: Admin, b: LeadTaakInvoer & { aanvraag_sleutel?: unknown; client_id?: unknown; opvolg_ref?: unknown; beloofd_aan?: unknown }, door: { userId: string | null; email: string | null }): Promise<{ taak: TaakRij; herhaald: boolean }> {
  const extra: Record<string, unknown> = {}
  if (typeof b.client_id === 'string' && UUID.test(b.client_id)) {
    const { data: k, error: kFout } = await admin.from('clients').select('id, company_name').eq('id', b.client_id).maybeSingle()
    nietTeLezen(kFout)
    if (!k) throw new LeadTaakFout('Die klant bestaat niet.')
    extra.client_id = (k as { id: string }).id
    extra.klant_naam = (k as { company_name: string | null }).company_name ?? null
  }
  // Vanuit een regel in "Op te volgen": de regel vindt haar taak terug.
  if (typeof b.opvolg_ref === 'string' && OPVOLG_REF.test(b.opvolg_ref)) extra.opvolg_ref = b.opvolg_ref
  // Taak als belofte (fase 7): aan wie we het beloofden.
  if (typeof b.beloofd_aan === 'string' && b.beloofd_aan.trim()) extra.beloofd_aan = b.beloofd_aan.trim().slice(0, 80)
  try {
    return await maakTaak(admin, TEAM, TEAM_ID, b, door, extra)
  } catch (e) {
    if (extra.beloofd_aan && e instanceof Error && !(e instanceof LeadTaakFout) && /beloofd_aan/i.test(e.message)) {
      const { beloofd_aan: _b, ...zonder } = extra
      return maakTaak(admin, TEAM, TEAM_ID, b, door, zonder)
    }
    // Vóór de migratie bestaat de kolom nog niet: dan zonder koppeling.
    if (extra.opvolg_ref && e instanceof Error && !(e instanceof LeadTaakFout) && /opvolg_ref/i.test(e.message)) {
      const { opvolg_ref: _weg, ...zonder } = extra
      return maakTaak(admin, TEAM, TEAM_ID, b, door, zonder)
    }
    throw e
  }
}
export const teamTaakOpnieuw = (admin: Admin, taakId: string) => taakOpnieuw(admin, TEAM, TEAM_ID, taakId)
export const teamTaakVerantwoordelijke = (admin: Admin, taakId: string, assigneeId: unknown) => wijzigVerantwoordelijke(admin, TEAM, TEAM_ID, taakId, assigneeId)

/** Een taak afvinken: in de agenda en bij ons. */
export async function taakAfvinken(admin: Admin, soort: 'team' | 'opdracht', taakId: string, door: string | null = null): Promise<TaakRij> {
  if (!UUID.test(taakId)) throw new LeadTaakFout('Taak niet gevonden.', 404)
  const tabel = soort === 'team' ? 'team_taken' : 'opdracht_taken'
  const { data, error: leesFout } = await admin.from(tabel).select('*').eq('id', taakId).maybeSingle()
  nietTeLezen(leesFout)
  if (!data) throw new LeadTaakFout('Taak niet gevonden.', 404)
  const [t] = await koppelOudeTaken(admin, tabel, [data as TaakRij])
  if (t.ag_item_id) await sluitAppTaak(admin, t.ag_item_id, door)
  return bewaarIn(admin, tabel, t.id, { afgerond_op: nu(), clickup_status: 'klaar', clickup_status_type: 'closed', status_gelezen_op: nu() })
}

export type TaakInOverzicht = TaakRij & { soort: 'team' | 'opdracht'; project: { id: string; titel: string; klant: string | null } | null }

/**
 * De open taken voor het Command Center: teamtaken en taken bij projecten, met
 * hun stand uit de agenda (één vraag, geen buitendienst meer). Wat in de agenda
 * afgevinkt werd, valt weg. `live` en `teVerversen` blijven voor het scherm.
 */
export async function takenOverzicht(admin: Admin, _opties: { live?: boolean } = {}): Promise<{ taken: TaakInOverzicht[]; statusFout: string | null; teVerversen: number }> {
  void _opties
  const [team, opdr] = await Promise.all([
    admin.from('team_taken').select('*').is('afgerond_op', null).order('deadline', { ascending: true }).limit(150),
    admin.from('opdracht_taken').select('*').is('afgerond_op', null).order('deadline', { ascending: true }).limit(150),
  ])
  let statusFout: string | null = null
  const lees = async (r: { data: unknown; error: unknown }, tabel: 'team_taken' | 'opdracht_taken') => {
    const rijen = (r.data ?? []) as TaakRij[]
    if (r.error) statusFout = 'Niet alle taken konden gelezen worden. Probeer het zo opnieuw.'
    try { return await metStand(admin, tabel, rijen) } catch (e) { statusFout = `De stand uit de agenda kon niet gelezen worden (${veiligeFout(e)}).`; return rijen }
  }
  const [teamRijen, opdrRijen] = await Promise.all([lees(team, 'team_taken'), lees(opdr, 'opdracht_taken')])
  // Projecten erbij (titel en klant) voor de link.
  const ids = [...new Set(opdrRijen.map((t) => t.opdracht_id).filter(Boolean))] as string[]
  const projecten = new Map<string, { id: string; titel: string; klant: string | null }>()
  if (ids.length) {
    const { data } = await admin.from('opdrachten').select('id, titel, client_id, klant_vrij').in('id', ids)
    const rijen = (data ?? []) as { id: string; titel: string; client_id: string | null; klant_vrij: string | null }[]
    const kIds = [...new Set(rijen.map((r) => r.client_id).filter(Boolean))] as string[]
    const { data: kl } = kIds.length ? await admin.from('clients').select('id, company_name').in('id', kIds) : { data: [] }
    const naam = new Map(((kl ?? []) as { id: string; company_name: string | null }[]).map((k) => [k.id, k.company_name]))
    for (const r of rijen) projecten.set(r.id, { id: r.id, titel: r.titel, klant: (r.client_id ? naam.get(r.client_id) : null) ?? r.klant_vrij ?? null })
  }
  const taken: TaakInOverzicht[] = [
    ...teamRijen.map((t) => ({ t, soort: 'team' as const })),
    ...opdrRijen.map((t) => ({ t, soort: 'opdracht' as const })),
  ]
    .filter(({ t }) => !taakIsAf(t))
    .map(({ t, soort }) => ({ ...t, soort, project: t.opdracht_id ? projecten.get(t.opdracht_id) ?? null : null }))
    .sort((a, b) => String(a.deadline ?? '9999').localeCompare(String(b.deadline ?? '9999')))
  return { taken, statusFout, teVerversen: 0 }
}
