import 'server-only'
import type { createAdminSupabaseClient } from '@/lib/supabase/server'
import { controleerReeks } from '@/lib/agenda/reeksen'
import { alleRijen } from '@/lib/alle-rijen'
import { metReeksContract, zonderWachtend } from '@/lib/facturen/wacht-op-contract'
import { normalizeInvoiceStatus } from '@/lib/invoices'
import { gefactureerdeMaanden, laadMaandreeksen } from '@/lib/ritme/maandreeksen'
import { opNieuwste } from '@/lib/op-nieuwste'
import { lijstOfFout, nietTeLezen, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import {
  netteBriefing, briefingOntbreekt, controleerStory, nieuweDod, netteDod, waaromNietKlaar, briefingUitRapport, vulLegeBriefing,
  waaromNietNaar, isProjectFase, leesProjectFase, isStoryStatus, projectFaseLabel, storyStatusLabel, actiepuntenUit,
  controleerCare, volgendeControle, klantZietStories, magKlantGoedkeuren, KLANT_STORIES_AAN,
  type Briefing, type ProjectFase, type UserStory, type CareItem, type Actiepunt, type StoryInvoer,
} from './levering'

/**
 * Levering van NextGenSolutions op de server (verbeterplan fase 5). De pipeline
 * (lib/ngs/server.ts) blijft zoals ze was; hier komt wat na Closed Won gebeurt.
 * Werking versie 3: de briefing komt uit het auditrapport, de prijs per workflow
 * uit het getekende rapport; er is geen plan met uren meer.
 * Nooit iets verwijderen: stories en care gaan naar een archief, projecten ook.
 * Elke stap komt als regel in de tijdlijn van de deal (ngs_deal_notities).
 */
type Admin = ReturnType<typeof createAdminSupabaseClient>

export class LeveringFout extends Error {
  constructor(message: string, public status = 400) { super(message) }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const vandaag = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Brussels', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const nu = () => new Date().toISOString()
const eur = (n: number) => n.toLocaleString('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
const moetId = (id: unknown, wat = 'Project'): string => { if (typeof id !== 'string' || !UUID.test(id)) throw new LeveringFout(`${wat} niet gevonden.`, 404); return id }

export type Project = {
  id: string; deal_id: string | null; client_id: string | null; titel: string; fase: ProjectFase; fase_sinds: string
  verantwoordelijke: string | null; briefing: Briefing; briefing_bevestigd_op: string | null; briefing_bevestigd_door: string | null
  /** Enkel nog voor de klantapp achter KLANT_STORIES_AAN (uit): de vaste prijs van een oud plan. */
  plan_prijs: number | null; plan_goedgekeurd_op: string | null; review_dag: number | null; review_uur: string | null
  review_reeks_id: string | null; acties: Actiepunt[]; created_at: string
}

const getal = (v: unknown) => (v === null || v === undefined ? null : Number(v))
function naarProject(r: Record<string, unknown>): Project {
  return {
    id: String(r.id), deal_id: (r.deal_id as string | null) ?? null, client_id: (r.client_id as string | null) ?? null, titel: String(r.titel ?? ''),
    fase: leesProjectFase(r.fase), fase_sinds: String(r.fase_sinds ?? r.created_at), verantwoordelijke: (r.verantwoordelijke as string | null) ?? null,
    briefing: netteBriefing(r.briefing), briefing_bevestigd_op: (r.briefing_bevestigd_op as string | null) ?? null, briefing_bevestigd_door: (r.briefing_bevestigd_door as string | null) ?? null,
    plan_prijs: getal(r.plan_prijs), plan_goedgekeurd_op: (r.plan_goedgekeurd_op as string | null) ?? null, review_dag: getal(r.review_dag), review_uur: (r.review_uur as string | null) ?? null,
    review_reeks_id: (r.review_reeks_id as string | null) ?? null, acties: Array.isArray(r.acties) ? (r.acties as Actiepunt[]) : [], created_at: String(r.created_at),
  }
}
function naarStory(r: Record<string, unknown>): UserStory {
  return {
    id: String(r.id), project_id: String(r.project_id), nummer: Number(r.nummer), titel: String(r.titel ?? ''), als: String(r.als ?? ''), wil: String(r.wil ?? ''), zodat: String(r.zodat ?? ''),
    acceptatiecriteria: Array.isArray(r.acceptatiecriteria) ? (r.acceptatiecriteria as string[]) : [], schatting_uren: getal(r.schatting_uren), bestede_uren: Number(r.bestede_uren ?? 0),
    status: isStoryStatus(r.status) ? r.status : 'voorstel', dod: netteDod(r.dod), klant_akkoord_op: (r.klant_akkoord_op as string | null) ?? null,
    klant_akkoord_door: (r.klant_akkoord_door as string | null) ?? null, volgorde: Number(r.volgorde ?? 0),
    workflow_id: (r.workflow_id as string | null) ?? null,
  }
}
function naarCare(r: Record<string, unknown>): CareItem {
  return {
    id: String(r.id), client_id: (r.client_id as string | null) ?? null, project_id: (r.project_id as string | null) ?? null, naam: String(r.naam ?? ''),
    omschrijving: (r.omschrijving as string | null) ?? null, systemen: Array.isArray(r.systemen) ? (r.systemen as string[]) : [], status: (['actief', 'gepauzeerd', 'gestopt'].includes(String(r.status)) ? r.status : 'actief') as CareItem['status'],
    care_contract: r.care_contract === true, maandbedrag: getal(r.maandbedrag), controle_elke_dagen: getal(r.controle_elke_dagen),
    laatste_controle: r.laatste_controle ? String(r.laatste_controle).slice(0, 10) : null, notitie: (r.notitie as string | null) ?? null,
    pakket: (r.pakket as string | null) ?? null,
  }
}

async function tijdlijn(admin: Admin, dealId: string | null, tekst: string, door: string | null) {
  if (!dealId) return
  await admin.from('ngs_deal_notities').insert({ deal_id: dealId, tekst, soort: 'systeem', door })
}

async function klantNamen(admin: Admin, ids: (string | null)[]): Promise<Record<string, string>> {
  const uniek = [...new Set(ids.filter((x): x is string => !!x))]
  if (!uniek.length) return {}
  const data = await lijstOfFout(admin.from('clients').select('id, company_name').in('id', uniek))
  return Object.fromEntries((data as { id: string; company_name: string }[]).map((c) => [c.id, c.company_name]))
}

// ── Overzicht ────────────────────────────────────────────────────────────────

export type ProjectKort = Project & { stories: { totaal: number; klaar: number; voorstel: number; geschat: number; besteed: number }; klant: string | null }
export type LeveringData = { projecten: ProjectKort[]; care: (CareItem & { klant: string | null; volgende: string | null; teLaat: number | null })[]; klaar: boolean }

export async function laadLevering(admin: Admin, opties: { klant?: string } = {}): Promise<LeveringData> {
  let pq = admin.from('ngs_projecten').select('*').is('gearchiveerd_op', null).order('created_at', { ascending: false }).limit(500)
  let cq = admin.from('ngs_care').select('*').is('gearchiveerd_op', null).order('naam', { ascending: true }).limit(1000)
  if (opties.klant) { pq = pq.eq('client_id', opties.klant); cq = cq.eq('client_id', opties.klant) }
  const [pR, cR] = await Promise.all([pq, cq])
  stopBijLeesfout(pR, cR)
  if (pR.error) return { projecten: [], care: [], klaar: false } // vóór de migratie
  const projecten = ((pR.data ?? []) as Record<string, unknown>[]).map(naarProject)
  const s = projecten.length ? await lijstOfFout(admin.from('ngs_user_stories').select('project_id, status, schatting_uren, bestede_uren').in('project_id', projecten.map((x) => x.id)).is('verwijderd_op', null)) : []
  const per = new Map<string, ProjectKort['stories']>()
  for (const r of s as { project_id: string; status: string; schatting_uren: number | null; bestede_uren: number | null }[]) {
    const v = per.get(r.project_id) ?? { totaal: 0, klaar: 0, voorstel: 0, geschat: 0, besteed: 0 }
    v.totaal++; if (r.status === 'klaar') v.klaar++; if (r.status === 'voorstel') v.voorstel++
    if (r.status !== 'voorstel') { v.geschat += Number(r.schatting_uren ?? 0); v.besteed += Number(r.bestede_uren ?? 0) }
    per.set(r.project_id, v)
  }
  const care = ((cR.data ?? []) as Record<string, unknown>[]).map(naarCare)
  const namen = await klantNamen(admin, [...projecten.map((x) => x.client_id), ...care.map((x) => x.client_id)])
  const d = vandaag()
  return {
    klaar: true,
    projecten: projecten.map((x) => ({ ...x, stories: per.get(x.id) ?? { totaal: 0, klaar: 0, voorstel: 0, geschat: 0, besteed: 0 }, klant: x.client_id ? namen[x.client_id] ?? null : null })),
    care: care.map((x) => { const v = volgendeControle(x, d); return { ...x, klant: x.client_id ? namen[x.client_id] ?? null : null, volgende: v.op, teLaat: v.teLaat } }),
  }
}

/** Het auditrapport van de deal, voor de briefing van de bouw (werking versie 3). */
export type ProjectRapport = { afgerond_op: string | null; getekend_op: string | null; briefing_notities: string | null }
/** `koppelbaar` = een contract van dit project mag aan de deal hangen: ze bestaat nog en is van dezelfde klant (of van nog geen). */
export type ProjectDetail = { project: Project; stories: UserStory[]; klant: string | null; deal: { id: string; bedrijf: string; fase: string; koppelbaar: boolean } | null; care: CareItem[]; rapport: ProjectRapport | null }

export async function projectDetail(admin: Admin, idIn: unknown): Promise<ProjectDetail> {
  const id = moetId(idIn)
  const { data, error: leesFout } = await admin.from('ngs_projecten').select('*').eq('id', id).is('gearchiveerd_op', null).maybeSingle()
  nietTeLezen(leesFout)
  if (!data) throw new LeveringFout('Project niet gevonden.', 404)
  const project = naarProject(data as Record<string, unknown>)
  const [s, d, c, namen] = await Promise.all([
    admin.from('ngs_user_stories').select('*').eq('project_id', id).is('verwijderd_op', null).order('volgorde', { ascending: true }).order('nummer', { ascending: true }),
    project.deal_id ? admin.from('ngs_deals').select('*').eq('id', project.deal_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    admin.from('ngs_care').select('*').eq('project_id', id).is('gearchiveerd_op', null),
    klantNamen(admin, [project.client_id]),
  ])
  stopBijLeesfout(s, d, c)
  const dr = d.data as { id: string; bedrijf: string; fase: string; client_id?: string | null; verwijderd_op?: string | null; rapport_afgerond_op?: string | null; rapport_getekend_op?: string | null; briefing_notities?: string | null } | null
  return {
    project, stories: ((s.data ?? []) as Record<string, unknown>[]).map(naarStory), klant: project.client_id ? namen[project.client_id] ?? null : null,
    deal: dr ? { id: dr.id, bedrijf: dr.bedrijf, fase: dr.fase, koppelbaar: !dr.verwijderd_op && (!dr.client_id || dr.client_id === project.client_id) } : null, care: ((c.data ?? []) as Record<string, unknown>[]).map(naarCare),
    rapport: dr ? { afgerond_op: dr.rapport_afgerond_op ?? null, getekend_op: dr.rapport_getekend_op ?? null, briefing_notities: dr.briefing_notities ?? null } : null,
  }
}

async function leesProject(admin: Admin, id: unknown): Promise<Project> {
  const { data, error: leesFout } = await admin.from('ngs_projecten').select('*').eq('id', moetId(id)).is('gearchiveerd_op', null).maybeSingle()
  nietTeLezen(leesFout)
  if (!data) throw new LeveringFout('Project niet gevonden.', 404)
  return naarProject(data as Record<string, unknown>)
}
async function zetProject(admin: Admin, id: string, patch: Record<string, unknown>) {
  const { error } = await admin.from('ngs_projecten').update({ ...patch, updated_at: nu() }).eq('id', id)
  if (error) throw new Error(error.message)
}

// ── Deal: klant koppelen en project starten ─────────────────────────────────

/** Een deal aan een klant koppelen (of loskoppelen). Het project van die deal volgt als het nog geen klant had. */
export async function dealKlant(admin: Admin, dealIdIn: unknown, clientIdIn: unknown, door: string | null): Promise<void> {
  const dealId = moetId(dealIdIn, 'Deal')
  const clientId = clientIdIn === null ? null : moetId(clientIdIn, 'Klant')
  const { data: deal, error: dealFout } = await admin.from('ngs_deals').select('id, client_id').eq('id', dealId).is('verwijderd_op', null).maybeSingle()
  nietTeLezen(dealFout)
  if (!deal) throw new LeveringFout('Deal niet gevonden.', 404)
  let naam: string | null = null
  if (clientId) {
    const { data: k, error: kFout } = await admin.from('clients').select('company_name').eq('id', clientId).maybeSingle()
    nietTeLezen(kFout)
    if (!k) throw new LeveringFout('Klant niet gevonden.', 404)
    naam = (k as { company_name: string }).company_name
  }
  // Eerst het project, dan de deal: lukt er iets niet, dan staat de klant nog niet op de deal en kies je hem gewoon opnieuw.
  if (clientId) {
    const { error } = await admin.from('ngs_projecten').update({ client_id: clientId, updated_at: nu() }).eq('deal_id', dealId).is('client_id', null)
    if (error) throw new Error(error.message)
  }
  const { error } = await admin.from('ngs_deals').update({ client_id: clientId, updated_at: nu() }).eq('id', dealId)
  if (error) throw new Error(/client_id/.test(error.message) ? 'De koppeling met klanten is er pas na de update van de databank.' : error.message)
  await tijdlijn(admin, dealId, clientId ? `Gekoppeld aan klant ${naam}` : 'Losgekoppeld van de klant', door)
}

/** Na Closed Won: het leveringsproject starten (bestaat het al, dan dat). */
export async function projectStarten(admin: Admin, dealIdIn: unknown, door: string | null): Promise<string> {
  const dealId = moetId(dealIdIn, 'Deal')
  const { data: al } = await admin.from('ngs_projecten').select('id').eq('deal_id', dealId).is('gearchiveerd_op', null).maybeSingle()
  if (al) return (al as { id: string }).id
  const { data: deal, error: dealFout } = await admin.from('ngs_deals').select('id, bedrijf, fase, client_id, verantwoordelijke').eq('id', dealId).is('verwijderd_op', null).maybeSingle()
  nietTeLezen(dealFout)
  if (!deal) throw new LeveringFout('Deal niet gevonden.', 404)
  const d = deal as { id: string; bedrijf: string; fase: string; client_id: string | null; verantwoordelijke: string | null }
  if (d.fase !== 'won') throw new LeveringFout('Een leveringsproject start pas na Closed Won.')
  // De briefing komt uit het auditrapport (een voorstel: nog te bevestigen).
  const briefing = await briefingVanDeal(admin, d.id)
  const { data, error } = await admin.from('ngs_projecten').insert({
    deal_id: d.id, client_id: d.client_id, titel: d.bedrijf, verantwoordelijke: d.verantwoordelijke, created_by: door, ...(briefing ? { briefing } : {}),
  }).select('id').single()
  if (error || !data) {
    // Twee klikken tegelijk: de unieke index laat er één door.
    const { data: nog } = await admin.from('ngs_projecten').select('id').eq('deal_id', dealId).is('gearchiveerd_op', null).maybeSingle()
    if (nog) return (nog as { id: string }).id
    throw new Error(error?.message ?? 'Project starten mislukt')
  }
  await tijdlijn(admin, d.id, 'Leveringsproject gestart (Briefing)', door)
  return (data as { id: string }).id
}

/** De briefing uit het auditrapport van een deal: processen, de gekozen workflows en wie betrokken is. */
export async function briefingVanDeal(admin: Admin, dealId: string): Promise<Briefing | null> {
  const [p, w] = await Promise.all([
    lijstOfFout(admin.from('ngs_audit_processen').select('naam, betrokkenen, uren_per_week').eq('deal_id', dealId).is('verwijderd_op', null).order('volgorde')),
    lijstOfFout(admin.from('ngs_workflows').select('*').eq('deal_id', dealId).is('verwijderd_op', null).order('volgorde')),
  ])
  const processen = p as { naam: string; betrokkenen: { naam: string; uren: number }[] | null; uren_per_week: number | null }[]
  const workflows = (w as { naam: string; oplossing: string | null; klant_gekozen?: boolean | null }[]).filter((x) => x.klant_gekozen !== false)
  if (!processen.length && !workflows.length) return null
  return briefingUitRapport(processen, workflows)
}

/** Het auditrapport als tekst voor het AI-voorstel (briefing en stories): notities, processen en de gekozen workflows. Nooit prijzen. */
export async function rapportTekstVoorAi(admin: Admin, dealId: string | null): Promise<string> {
  if (!dealId) return ''
  const [d, p, w] = await Promise.all([
    admin.from('ngs_deals').select('audit_notities, briefing_notities').eq('id', dealId).maybeSingle(),
    admin.from('ngs_audit_processen').select('naam, betrokkenen, uren_per_week').eq('deal_id', dealId).is('verwijderd_op', null).order('volgorde'),
    admin.from('ngs_workflows').select('*').eq('deal_id', dealId).is('verwijderd_op', null).order('volgorde'),
  ])
  stopBijLeesfout(d, p, w)
  const deal = (d.data ?? {}) as { audit_notities?: string | null; briefing_notities?: string | null }
  const processen = (p.data ?? []) as { naam: string; betrokkenen: { naam: string; uren: number }[] | null; uren_per_week: number | null }[]
  const workflows = ((w.data ?? []) as { naam: string; oplossing: string | null; klant_gekozen?: boolean | null }[]).filter((x) => x.klant_gekozen !== false)
  return [
    deal.audit_notities ? `Notities van de auditdag:\n${deal.audit_notities}` : '',
    deal.briefing_notities ? `Briefing aan de bouwer:\n${deal.briefing_notities}` : '',
    processen.length ? `Processen:\n${processen.map((x) => `- ${x.naam} (${x.uren_per_week ?? 0} uur per week)${(x.betrokkenen ?? []).length ? `: ${(x.betrokkenen ?? []).map((b) => `${b.naam} ${b.uren} u`).join(', ')}` : ''}`).join('\n')}` : '',
    workflows.length ? `Workflows die de klant koos:\n${workflows.map((x) => `- ${x.naam}${x.oplossing ? `: ${x.oplossing}` : ''}`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n')
}

/** Lege briefingvelden aanvullen uit het auditrapport (een bevestigde briefing moet daarna opnieuw bevestigd worden). */
export async function briefingUitRapportOvernemen(admin: Admin, idIn: unknown, door: string | null): Promise<number> {
  const p = await leesProject(admin, idIn)
  if (!p.deal_id) throw new LeveringFout('Dit project hangt aan geen deal met een auditrapport.')
  const uit = await briefingVanDeal(admin, p.deal_id)
  if (!uit) throw new LeveringFout('Het auditrapport heeft nog geen processen of workflows.')
  const r = vulLegeBriefing(p.briefing, uit)
  if (!r.aantal) return 0
  await zetProject(admin, p.id, { briefing: r.briefing, ...(p.briefing_bevestigd_op ? { briefing_bevestigd_op: null, briefing_bevestigd_door: null } : {}) })
  await tijdlijn(admin, p.deal_id, `Levering: briefing aangevuld uit het auditrapport (${r.aantal} ${r.aantal === 1 ? 'veld' : 'velden'})`, door)
  return r.aantal
}

/** Het project van een deal (of null), voor het dealvenster. */
export async function projectVanDeal(admin: Admin, dealId: string): Promise<{ id: string; fase: ProjectFase } | null> {
  if (!UUID.test(dealId)) return null
  const data = rijOfFout(await admin.from('ngs_projecten').select('id, fase').eq('deal_id', dealId).is('gearchiveerd_op', null).maybeSingle())
  return (data as { id: string; fase: ProjectFase } | null) ?? null
}

// ── Project ──────────────────────────────────────────────────────────────────

export async function wijzigProject(admin: Admin, idIn: unknown, b: Record<string, unknown>, door: string | null): Promise<void> {
  const p = await leesProject(admin, idIn)
  const patch: Record<string, unknown> = {}
  if (typeof b.titel === 'string' && b.titel.trim()) patch.titel = b.titel.trim().slice(0, 160)
  if (typeof b.verantwoordelijke === 'string') patch.verantwoordelijke = b.verantwoordelijke.trim().slice(0, 80) || null
  if ('briefing' in b) {
    // Enkel de velden die meekomen: wat een collega intussen in een ander veld schreef, blijft staan.
    const nieuw = netteBriefing({ ...p.briefing, ...(b.briefing && typeof b.briefing === 'object' ? b.briefing : {}) })
    patch.briefing = nieuw
    // Een bevestigde briefing die inhoudelijk verandert, moet opnieuw bevestigd worden.
    if (p.briefing_bevestigd_op && JSON.stringify(nieuw) !== JSON.stringify(p.briefing)) { patch.briefing_bevestigd_op = null; patch.briefing_bevestigd_door = null }
  }
  if ('client_id' in b) patch.client_id = b.client_id === null ? null : moetId(b.client_id, 'Klant')
  if (!Object.keys(patch).length) return
  await zetProject(admin, p.id, patch)
  void door
}

export async function bevestigBriefing(admin: Admin, idIn: unknown, door: string | null): Promise<void> {
  const p = await leesProject(admin, idIn)
  const mist = briefingOntbreekt(p.briefing)
  if (mist.length) throw new LeveringFout(`Vul eerst in: ${mist.join(', ').toLowerCase()}.`)
  await zetProject(admin, p.id, { briefing_bevestigd_op: nu(), briefing_bevestigd_door: door, ...(p.fase === 'briefing' ? { fase: 'user_stories', fase_sinds: nu() } : {}) })
  await tijdlijn(admin, p.deal_id, 'Briefing bevestigd', door)
}

export async function naarFase(admin: Admin, idIn: unknown, naarIn: unknown, door: string | null): Promise<void> {
  const p = await leesProject(admin, idIn)
  if (!isProjectFase(naarIn)) throw new LeveringFout('Onbekende fase.')
  if (naarIn === p.fase) return
  const { stories } = await projectDetail(admin, p.id)
  const fout = waaromNietNaar(p, naarIn, stories)
  if (fout) throw new LeveringFout(fout)
  await zetProject(admin, p.id, { fase: naarIn, fase_sinds: nu() })
  await tijdlijn(admin, p.deal_id, `Levering: ${projectFaseLabel(p.fase)} → ${projectFaseLabel(naarIn)}`, door)
}

export async function archiveerProject(admin: Admin, idIn: unknown, door: string | null): Promise<void> {
  const p = await leesProject(admin, idIn)
  await zetProject(admin, p.id, { gearchiveerd_op: nu() })
  await tijdlijn(admin, p.deal_id, 'Leveringsproject gearchiveerd', door)
}

// ── User stories ─────────────────────────────────────────────────────────────

async function leesStory(admin: Admin, projectId: string, idIn: unknown): Promise<UserStory> {
  const { data, error: leesFout } = await admin.from('ngs_user_stories').select('*').eq('id', moetId(idIn, 'User story')).eq('project_id', projectId).is('verwijderd_op', null).maybeSingle()
  nietTeLezen(leesFout)
  if (!data) throw new LeveringFout('User story niet gevonden.', 404)
  return naarStory(data as Record<string, unknown>)
}

/** Nieuwe stories (één of een hele lijst uit het AI-voorstel). Ze starten als voorstel; nummers lopen door. */
export async function voegStoriesToe(admin: Admin, projectIdIn: unknown, lijst: StoryInvoer[], status: 'voorstel' | 'goedgekeurd' = 'voorstel'): Promise<number> {
  const p = await leesProject(admin, projectIdIn)
  if (!p.briefing_bevestigd_op) throw new LeveringFout('Bevestig eerst de briefing: zonder briefing geen user stories.')
  if (!lijst.length) return 0
  const max = await lijstOfFout(admin.from('ngs_user_stories').select('nummer').eq('project_id', p.id).order('nummer', { ascending: false }).limit(1))
  let nr = (max[0] as { nummer: number } | undefined)?.nummer ?? 0
  const rijen = lijst.map((s) => { nr++; return { project_id: p.id, nummer: nr, volgorde: nr, ...s, status, dod: nieuweDod() } })
  const { error } = await admin.from('ngs_user_stories').insert(rijen)
  if (error) throw new Error(error.message)
  return rijen.length
}

export async function wijzigStory(admin: Admin, projectIdIn: unknown, idIn: unknown, b: Record<string, unknown>, door: string | null): Promise<void> {
  const p = await leesProject(admin, projectIdIn)
  const s = await leesStory(admin, p.id, idIn)
  const patch: Record<string, unknown> = { updated_at: nu() }
  if (b.velden && typeof b.velden === 'object') {
    // Enkel wat je aanpaste komt mee; de rest blijft zoals de story nu bewaard staat.
    const c = controleerStory({ ...s, ...b.velden })
    if (!c.ok) throw new LeveringFout(c.fout)
    Object.assign(patch, c.story)
  }
  if ('status' in b) {
    if (!isStoryStatus(b.status)) throw new LeveringFout('Onbekende status.')
    if (b.status === 'klaar') { const f = waaromNietKlaar({ dod: s.dod, acceptatiecriteria: (patch.acceptatiecriteria as string[] | undefined) ?? s.acceptatiecriteria }); if (f) throw new LeveringFout(f) }
    patch.status = b.status
  }
  if (Array.isArray(b.dod)) patch.dod = netteDod(opNieuwste(b.dod, b.dod_gezien, s.dod))
  if ('bestede_uren' in b || 'uren_erbij' in b) {
    // Bijtellen gebeurt bij wat er nu staat: een collega telde intussen misschien ook uren bij.
    const u = 'uren_erbij' in b ? Math.max(0, s.bestede_uren + Number(b.uren_erbij)) : Number(String(b.bestede_uren).replace(',', '.'))
    if (!Number.isFinite(u) || u < 0 || u > 5000) throw new LeveringFout('Bestede uren: een getal.')
    patch.bestede_uren = Math.round(u * 4) / 4
  }
  if ('workflow_id' in b) {
    if (b.workflow_id === null || b.workflow_id === '') patch.workflow_id = null
    else {
      const { data: w, error: wFout } = await admin.from('ngs_workflows').select('id').eq('id', moetId(b.workflow_id, 'Workflow')).eq('project_id', p.id).is('verwijderd_op', null).maybeSingle()
      nietTeLezen(wFout)
      if (!w) throw new LeveringFout('Die workflow hoort niet bij dit project.')
      patch.workflow_id = (w as { id: string }).id
    }
  }
  if ('klant_akkoord' in b) { patch.klant_akkoord_op = b.klant_akkoord === true ? nu() : null; patch.klant_akkoord_door = b.klant_akkoord === true ? door : null }
  const { error } = await admin.from('ngs_user_stories').update(patch).eq('id', s.id)
  if (error) throw new Error(error.message)
  if ('status' in patch && patch.status !== s.status) await tijdlijn(admin, p.deal_id, `User story ${s.nummer} (${s.titel}): ${storyStatusLabel(s.status)} → ${storyStatusLabel(String(patch.status))}`, door)
  if (b.klant_akkoord === true && !s.klant_akkoord_op) await tijdlijn(admin, p.deal_id, `Klant keurde user story ${s.nummer} goed (${s.titel})`, door)
}

/** Een story weghalen = archiveren (de rij blijft). */
export async function archiveerStory(admin: Admin, projectIdIn: unknown, idIn: unknown): Promise<void> {
  const p = await leesProject(admin, projectIdIn)
  const s = await leesStory(admin, p.id, idIn)
  const { error } = await admin.from('ngs_user_stories').update({ verwijderd_op: nu() }).eq('id', s.id)
  if (error) throw new Error(error.message)
}

// ── Wekelijkse review ────────────────────────────────────────────────────────

/**
 * De wekelijkse review (30 min) als herhalende afspraak in de agenda van wie
 * klikt. Enkel op die klik: de app plant zelf niets in.
 */
export async function planReview(admin: Admin, idIn: unknown, b: Record<string, unknown>, userId: string): Promise<void> {
  const p = await leesProject(admin, idIn)
  if (p.review_reeks_id) throw new LeveringFout('De wekelijkse review staat al in de agenda.')
  const { data: persoon, error: pFout } = await admin.from('ag_personen').select('id').eq('user_id', userId).maybeSingle()
  nietTeLezen(pFout)
  if (!persoon) throw new LeveringFout('Je hebt nog geen plaats in de agenda (open de agenda één keer).')
  const dag = Number(b.dag), uur = String(b.uur ?? '')
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(uur)) throw new LeveringFout('Kies een uur als 10:00.')
  const [h, m] = uur.split(':').map(Number)
  const tot = `${String(Math.floor((h * 60 + m + 30) / 60) % 24).padStart(2, '0')}:${String((m + 30) % 60).padStart(2, '0')}`
  const c = controleerReeks({ soort: 'afspraak', titel: `Weekreview – ${p.titel}`, dagen: [dag], interval_weken: 1, van: uur, tot, start_datum: vandaag(), personen: [(persoon as { id: string }).id] })
  if (!c.ok) throw new LeveringFout(c.fout)
  // De reeks krijgt het id van het project: lukt de volgende stap niet, dan maakt opnieuw klikken geen tweede.
  const { error } = await admin.from('ag_reeksen').upsert({ id: p.id, ...c.reeks, uitzonderingen: [], eigenaar_id: (persoon as { id: string }).id, verwijderd_op: null }, { onConflict: 'id' })
  if (error) throw new Error(error.message)
  await zetProject(admin, p.id, { review_dag: dag, review_uur: uur, review_reeks_id: p.id })
  await tijdlijn(admin, p.deal_id, `Wekelijkse review ingepland (${['ma', 'di', 'wo', 'do', 'vr', 'za', 'zo'][dag - 1] ?? ''} ${uur})`, null)
}

/** Reviewnotities worden actiepunten op het project. */
export async function actiesUitReview(admin: Admin, idIn: unknown, notities: unknown, door: string | null): Promise<number> {
  const p = await leesProject(admin, idIn)
  const punten = actiepuntenUit(String(notities ?? ''))
  if (!punten.length) throw new LeveringFout('Geen actiepunten gevonden. Zet elk actiepunt op een eigen regel.')
  const datum = vandaag()
  const nieuw: Actiepunt[] = punten.map((tekst) => ({ id: crypto.randomUUID(), tekst, wie: door, tegen: null, gedaan_op: null, uit_review: datum }))
  await zetProject(admin, p.id, { acties: [...p.acties, ...nieuw] })
  await tijdlijn(admin, p.deal_id, `Review ${datum}: ${nieuw.length} actiepunt${nieuw.length === 1 ? '' : 'en'}`, door)
  return nieuw.length
}

export async function zetActie(admin: Admin, idIn: unknown, actieId: unknown, b: Record<string, unknown>): Promise<void> {
  const p = await leesProject(admin, idIn)
  const acties = p.acties.map((a) => {
    if (a.id !== actieId) return a
    const x = { ...a }
    if ('gedaan' in b) x.gedaan_op = b.gedaan === true ? nu() : null
    if (typeof b.wie === 'string') x.wie = b.wie.trim().slice(0, 80) || null
    if ('tegen' in b) x.tegen = typeof b.tegen === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.tegen) ? b.tegen : null
    return x
  })
  await zetProject(admin, p.id, { acties })
}

// ── Care ─────────────────────────────────────────────────────────────────────

export async function bewaarCare(admin: Admin, b: Record<string, unknown>, door: string | null): Promise<string> {
  const bestaand = typeof b.id === 'string' && UUID.test(b.id)
  // Van iets dat er al is komt enkel mee wat je aanpaste; de rest blijft zoals het nu bewaard staat.
  const oud = bestaand ? rijOfFout(await admin.from('ngs_care').select('*').eq('id', b.id).is('gearchiveerd_op', null).maybeSingle()) : null
  if (bestaand && !oud) throw new LeveringFout('Care niet gevonden.', 404)
  const c = controleerCare({ ...oud, ...b })
  if (!c.ok) throw new LeveringFout(c.fout)
  if (typeof b.id === 'string' && bestaand) {
    const { error } = await admin.from('ngs_care').update({ ...c.care, updated_at: nu() }).eq('id', b.id).is('gearchiveerd_op', null)
    if (error) throw new Error(error.message)
    return b.id
  }
  const { data, error } = await admin.from('ngs_care').insert({ ...c.care, created_by: door }).select('id').single()
  if (error || !data) throw new Error(error?.message ?? 'Bewaren mislukt')
  return (data as { id: string }).id
}

export async function careGecontroleerd(admin: Admin, idIn: unknown): Promise<void> {
  const { error } = await admin.from('ngs_care').update({ laatste_controle: vandaag(), updated_at: nu() }).eq('id', moetId(idIn, 'Care')).is('gearchiveerd_op', null)
  if (error) throw new Error(error.message)
}

export async function archiveerCare(admin: Admin, idIn: unknown): Promise<void> {
  const { error } = await admin.from('ngs_care').update({ gearchiveerd_op: nu() }).eq('id', moetId(idIn, 'Care'))
  if (error) throw new Error(error.message)
}

// ── Klantfiche en meldingen ─────────────────────────────────────────────────

export type KlantSolutions = { deals: { id: string; bedrijf: string; fase: string; gewonnen_op: string | null }[]; projecten: ProjectKort[]; care: LeveringData['care'] }

/** Alles van NextGenSolutions bij één klant (voor de klantfiche). Leeg = niets tonen. */
export async function klantSolutions(admin: Admin, clientIdIn: unknown): Promise<KlantSolutions> {
  const clientId = moetId(clientIdIn, 'Klant')
  const [deals, levering] = await Promise.all([
    lijstOfFout(admin.from('ngs_deals').select('id, bedrijf, fase, gewonnen_op').eq('client_id', clientId).is('verwijderd_op', null).order('created_at', { ascending: false })),
    laadLevering(admin, { klant: clientId }),
  ])
  return { deals: deals as KlantSolutions['deals'], projecten: levering.projecten, care: levering.care }
}

/** Voor het belletje: Care-controles die te laat zijn (en de meldingen van Care). */
export async function leveringMeldingen(admin: Admin): Promise<{ id: string; titel: string; href: string; hoog: boolean; datum: string }[]> {
  const l = await laadLevering(admin)
  const d = vandaag()
  const uit: { id: string; titel: string; href: string; hoog: boolean; datum: string }[] = []
  for (const c of l.care) if (c.teLaat !== null && c.teLaat > 0) uit.push({ id: `ngs-care:${c.id}:${c.volgende}`, titel: `Care-controle ${c.teLaat} dag${c.teLaat === 1 ? '' : 'en'} te laat: ${c.naam}${c.klant ? ` (${c.klant})` : ''}`, href: '/admin/nextgensolutions/levering?tab=care', hoog: c.teLaat > 14, datum: d })
  // Care (nieuwe werking fase 6): opslag vanaf 80%, supportvragen in gevaar, monitoring-alarm.
  try { const { careMeldingen } = await import('./care-server'); uit.push(...await careMeldingen(admin)) } catch { /* de rest van de meldingen blijft */ }
  return uit
}

/**
 * Wat er voor NextGenSolutions gefactureerd is: maand + bedrag excl. btw. De facturen met bedrijf Solutions
 * (niet geannuleerd) en de vertrokken maanden van een maandreeks zonder eigen factuur (bv. Care).
 */
export async function gefactureerdSolutions(admin: Admin): Promise<{ maand: string; bedrag: number; verstuurd: boolean }[]> {
  type F = { id: string; invoice_date: string | null; invoice_month: string | null; amount_excl: number | null; status: string; contract_id: string | null; voorstel_sleutel: string | null }
  const [facturen, { reeksen, maanden }] = await Promise.all([
    alleRijen<F>((a, b) => admin.from('invoices').select('id, invoice_date, invoice_month, amount_excl, status, contract_id, voorstel_sleutel').eq('bedrijf', 'nextgensolutions').order('id').range(a, b)),
    laadMaandreeksen(admin),
  ])
  const is = (r: F, s: string) => normalizeInvoiceStatus(r.status) === s
  // Klaar om te versturen: niet wat nog op een handtekening wacht, zoals in Facturen.
  const open = await zonderWachtend(admin, metReeksContract(facturen.filter((r) => is(r, 'te_versturen')), reeksen, maanden))
  return [
    ...[...facturen.filter((r) => is(r, 'verstuurd')), ...open]
      .map((r) => ({ maand: String(r.invoice_date ?? r.invoice_month ?? '').slice(0, 7), bedrag: Number(r.amount_excl ?? 0), verstuurd: is(r, 'verstuurd') })),
    ...gefactureerdeMaanden(reeksen, maanden).filter((m) => m.bedrijf === 'nextgensolutions').map((m) => ({ maand: m.invoice_date.slice(0, 7), bedrag: m.amount_excl, verstuurd: true })),
  ].filter((r) => /^\d{4}-\d{2}$/.test(r.maand))
}


// ── Klantapp (verbeterplan K88) ──────────────────────────────────────────────
//
// Enkel voor de geresolveerde klant (lib/portal-auth.ts): de pagina en de route geven
// session.clientId mee. De klant ziet nooit interne uren, notities of acties. Werking versie 3:
// user stories en de vaste prijs van een plan staan achter KLANT_STORIES_AAN (uit); per
// workflow de fase, de uitleg en de video.

export type KlantStory = Pick<UserStory, 'id' | 'nummer' | 'titel' | 'als' | 'wil' | 'zodat' | 'acceptatiecriteria' | 'status' | 'klant_akkoord_op' | 'klant_akkoord_door'> & { magGoedkeuren: boolean }
export type KlantProject = {
  id: string; titel: string; fase: ProjectFase; fase_sinds: string
  doel: string | null; prijs: number | null; plan_goedgekeurd_op: string | null
  stories: KlantStory[] | null
  /** Per workflow de fase met een korte uitleg (nieuwe werking fase 4). Nooit prijs, uren of wie bouwt. */
  workflows: import('./workflow-levering').KlantWfLevering[]
}
export type KlantCare = Pick<CareItem, 'id' | 'naam' | 'omschrijving' | 'systemen' | 'status' | 'care_contract' | 'laatste_controle'> & {
  volgende: string | null
  /** Het pakket met limieten, gebruik en de resterende uren van deze maand (nieuwe werking fase 6). */
  stand: Awaited<ReturnType<typeof import('./care-server').klantCareStand>>[string] | null
}

export async function portaalSolutions(admin: Admin, clientIdIn: unknown): Promise<{ projecten: KlantProject[]; care: KlantCare[] }> {
  const clientId = moetId(clientIdIn, 'Klant')
  const [pr, cr] = await Promise.all([
    lijstOfFout(admin.from('ngs_projecten').select('*').eq('client_id', clientId).is('gearchiveerd_op', null).order('created_at', { ascending: false }).limit(20)),
    lijstOfFout(admin.from('ngs_care').select('*').eq('client_id', clientId).is('gearchiveerd_op', null).order('created_at').limit(50)),
  ])
  const projecten = (pr as Record<string, unknown>[]).map(naarProject)
  const ids = projecten.filter((p) => klantZietStories(p.fase)).map((p) => p.id)
  const st = ids.length
    ? await lijstOfFout(admin.from('ngs_user_stories').select('*').in('project_id', ids).is('verwijderd_op', null).order('volgorde').order('nummer'))
    : []
  const stories = (st as Record<string, unknown>[]).map(naarStory)
  const { klantWorkflows } = await import('./workflow-levering-server')
  // Niet te lezen: een fout, anders leest de klant dat de bouw nog moet starten.
  const wf = await klantWorkflows(admin, projecten.map((p) => p.id))
  const { klantCareStand } = await import('./care-server')
  const careStand = await klantCareStand(admin, ((cr ?? []) as { id: string }[]).map((c) => c.id))
  const dag = vandaag()
  return {
    projecten: projecten.map((p) => ({
      id: p.id, titel: p.titel, fase: p.fase, fase_sinds: p.fase_sinds,
      doel: p.briefing_bevestigd_op ? (p.briefing.doel || null) : null,
      prijs: KLANT_STORIES_AAN && p.plan_goedgekeurd_op ? p.plan_prijs : null, plan_goedgekeurd_op: KLANT_STORIES_AAN ? p.plan_goedgekeurd_op : null,
      stories: klantZietStories(p.fase)
        ? stories.filter((s) => s.project_id === p.id).map((s) => ({
          id: s.id, nummer: s.nummer, titel: s.titel, als: s.als, wil: s.wil, zodat: s.zodat, acceptatiecriteria: s.acceptatiecriteria,
          status: s.status, klant_akkoord_op: s.klant_akkoord_op, klant_akkoord_door: s.klant_akkoord_door, magGoedkeuren: magKlantGoedkeuren(p.fase, s),
        }))
        : null,
      workflows: wf[p.id] ?? [],
    })),
    care: (cr as Record<string, unknown>[]).map(naarCare).filter((c) => c.status !== 'gestopt').map((c) => ({
      id: c.id, naam: c.naam, omschrijving: c.omschrijving, systemen: c.systemen, status: c.status, care_contract: c.care_contract,
      laatste_controle: c.laatste_controle, volgende: volgendeControle(c, dag).op, stand: careStand[c.id] ?? null,
    })),
  }
}

/** De klant keurt een user story goed in de klantapp. Enkel een story van een eigen, lopend project; twee keer = één akkoord. */
export async function klantKeurtStoryGoed(admin: Admin, clientIdIn: unknown, storyIdIn: unknown, door: string): Promise<{ nummer: number; titel: string; projectId: string }> {
  if (!KLANT_STORIES_AAN) throw new LeveringFout('User stories keur je niet meer goed in de klantapp.', 409)
  const clientId = moetId(clientIdIn, 'Klant')
  const storyId = moetId(storyIdIn, 'User story')
  const { data: sr, error: srFout } = await admin.from('ngs_user_stories').select('*').eq('id', storyId).is('verwijderd_op', null).maybeSingle()
  nietTeLezen(srFout)
  if (!sr) throw new LeveringFout('User story niet gevonden.', 404)
  const s = naarStory(sr as Record<string, unknown>)
  const { data: pr, error: prFout } = await admin.from('ngs_projecten').select('*').eq('id', s.project_id).eq('client_id', clientId).is('gearchiveerd_op', null).maybeSingle()
  nietTeLezen(prFout)
  if (!pr) throw new LeveringFout('User story niet gevonden.', 404)
  const p = naarProject(pr as Record<string, unknown>)
  if (s.klant_akkoord_op) return { nummer: s.nummer, titel: s.titel, projectId: p.id }
  if (!magKlantGoedkeuren(p.fase, s)) throw new LeveringFout('Deze user story kan je nu niet goedkeuren.', 409)
  const { error } = await admin.from('ngs_user_stories').update({ klant_akkoord_op: nu(), klant_akkoord_door: door.slice(0, 200), updated_at: nu() }).eq('id', s.id).is('klant_akkoord_op', null)
  if (error) throw new Error(error.message)
  await tijdlijn(admin, p.deal_id, `Klant keurde user story ${s.nummer} goed in de klantapp (${s.titel})`, door)
  return { nummer: s.nummer, titel: s.titel, projectId: p.id }
}
