import 'server-only'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { leesInstellingen } from '@/lib/instellingen/laden'
import { logAudit } from '@/lib/audit'
import { nietTeLezen, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { zoneNaarIso } from '@/lib/meetings/model'
import { maakAppTaak } from '@/lib/agenda/app-taken-server'
import { agendaPersoonVan } from '@/lib/agenda/personeel-koppeling'
import { controleerReeks } from '@/lib/agenda/reeksen'
import { minutenVanUur } from '@/lib/personeel/tijd'
import { eindUur, type WerkingInstellingen } from '@/lib/werking/instellingen'
import { brusselDag, plusDagen, plusWerkdagen, teDoen, info, type OpvolgLabel } from '@/lib/opvolging-label'
import {
  NAKIJK_SOORTEN, STAP_TEKST, STAP2_VENNOOT, AFWEZIG_STATUS, goedkeurderVan, isGroeifase, isNakijkSoort, moetNagekeken, nakijkDomein,
  nakijkSoort, nakijkTekst, teller, verlofFout, dagenInPeriode, eenOpEenTeLaat, eenOpEenVennoot, controleerVerschuiving,
  controleerRegistratie, telGebroken, volgendeStap, gemisteDeadlines, gebrokenRef, magBeoordelen, magVerlofBeslissen, type NakijkSoort, type MedewerkerInstellingen, type Stap, type DeadlineItem,
} from '@/lib/werking/medewerkers'

/**
 * Medewerkers op de server (werking versie 3, fase 4): 1-op-1's, verlof en
 * ziekte, de eerste keren nakijken, groeifase en gebroken afspraken.
 *
 * - Zaakvoerders = wie de rol admin heeft. Hun naam komt uit de agenda
 *   (ag_personen), nooit uit de code.
 * - De app plant niets in en registreert niets zonder klik: een vast gesprek,
 *   een gebroken afspraak en de volgende stap gebeuren enkel op een knop.
 * - Gebroken afspraken zien enkel de zaakvoerders en de persoon zelf.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any; auth?: any }

export class MedewerkerFout extends Error {
  constructor(m: string, public status = 400) { super(m) }
}

const nu = () => new Date().toISOString()
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATUM = /^\d{4}-\d{2}-\d{2}$/
const vandaag = () => brusselDag(new Date())
const dagNl = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('nl-BE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
const voornaam = (n: string | null | undefined) => (n ?? '').trim().split(/\s+/)[0] || ''

async function veilig<T>(p: PromiseLike<{ data: unknown; error: { message?: string } | null }>): Promise<T[]> {
  try { const r = await p; return r.error ? [] : ((r.data ?? []) as T[]) } catch { return [] }
}

/** Voor wie op de lijst beslist of iets schrijft: niet te lezen is een fout, geen lege lijst. */
async function gelezen<T>(p: PromiseLike<{ data: unknown; error: { message?: string } | null }>): Promise<T[]> {
  const { data, error } = await p
  stopBijLeesfout({ error: error ? { message: error.message ?? 'Lezen mislukt' } : null })
  return (data ?? []) as T[]
}

/**
 * Een beslissing paste niets aan. Staat de gewenste stand er al, dan was het dezelfde klik
 * (twee klikken = één beslissing); anders was iemand voor en zeggen we dat.
 */
async function alBeslist(admin: Admin, tabel: 'nakijk_aanvragen' | 'personeel_afwezigheid', id: string, gewenst: string): Promise<string> {
  const { data } = await admin.from(tabel).select('status').eq('id', id).maybeSingle()
  return zelfdeBeslissing((data as { status?: string } | null)?.status, gewenst)
}

function zelfdeBeslissing(status: string | null | undefined, gewenst: string): string {
  if (status === gewenst) return gewenst
  throw new MedewerkerFout('Deze aanvraag is intussen gewijzigd.', 409)
}

// ── Wie is wie ──────────────────────────────────────────────────────────────

export type Vennoot = { user_id: string; persoon_id: string; naam: string; email: string | null }

/** De zaakvoerders (rol admin), met hun naam en persoon uit de agenda. `streng`: wie beslist of toewijst, wil een fout in plaats van "niemand". */
export async function laadVennoten(admin: Admin, streng = false): Promise<Vennoot[]> {
  const lees = streng ? gelezen : veilig
  const [rollen, personen] = await Promise.all([
    lees<{ user_id: string }>(admin.from('user_roles').select('user_id').eq('role', 'admin')),
    lees<{ id: string; user_id: string | null; naam: string; email: string | null; actief: boolean }>(admin.from('ag_personen').select('id, user_id, naam, email, actief').not('user_id', 'is', null)),
  ])
  const admins = new Set(rollen.map((r) => r.user_id))
  return personen.filter((p) => p.user_id && admins.has(p.user_id) && p.actief !== false)
    .map((p) => ({ user_id: p.user_id!, persoon_id: p.id, naam: p.naam, email: p.email?.toLowerCase() ?? null }))
    .sort((a, b) => a.naam.localeCompare(b.naam, 'nl'))
}

export type Ik = { userId: string; isAdmin: boolean; naam: string; email: string | null }

/** De ingelogde persoon met zijn naam uit de agenda (een admin heeft geen naam in staff_members). */
export async function wieBenIk(admin: Admin, p: { userId: string; isAdmin: boolean; naam: string | null; email: string | null }): Promise<Ik> {
  const { data } = await admin.from('ag_personen').select('naam').eq('user_id', p.userId).maybeSingle()
  return { userId: p.userId, isAdmin: p.isAdmin, naam: (data as { naam?: string } | null)?.naam || p.naam || p.email || 'Iemand', email: p.email }
}

type PersoneelRij = {
  id: string; voornaam: string; achternaam: string | null; auth_user_id: string | null; actief: boolean | null; startdatum: string | null; created_at: string
  een_op_een_door: string | null; een_op_een_reeks_id: string | null; verlof_goedkeurder: string | null; groeifase: string | null; groeifase_op: string | null; groeifase_door: string | null
}
const P_KOL = 'id, voornaam, achternaam, auth_user_id, actief, startdatum, created_at, een_op_een_door, een_op_een_reeks_id, verlof_goedkeurder, groeifase, groeifase_op, groeifase_door'
const P_BASIS = 'id, voornaam, achternaam, auth_user_id, actief, startdatum, created_at'

/**
 * Personeel lezen; vóór de migratie zonder de nieuwe kolommen (die zijn dan leeg). Een andere fout is een fout:
 * met een leeg vast gesprek of een lege goedkeurder zou de app verkeerd beslissen.
 */
async function leesPersoneel(admin: Admin, filter: (q: { eq: (k: string, v: string) => unknown }) => unknown): Promise<PersoneelRij[]> {
  const leeg = { een_op_een_door: null, een_op_een_reeks_id: null, verlof_goedkeurder: null, groeifase: null, groeifase_op: null, groeifase_door: null }
  type Antwoord = { data: Partial<PersoneelRij>[] | null; error: { message: string; code?: string } | null }
  let r = await (filter(admin.from('personeel').select(P_KOL)) as PromiseLike<Antwoord>)
  if (r.error && /does not exist|could not find/i.test(r.error.message)) r = await (filter(admin.from('personeel').select(P_BASIS)) as PromiseLike<Antwoord>)
  return (rijOfFout(r) ?? []).map((x) => ({ ...leeg, ...x }) as PersoneelRij)
}
const dossierVan = async (admin: Admin, id: string) => (await leesPersoneel(admin, (q) => q.eq('id', id)))[0] ?? null
const dossierVanUser = async (admin: Admin, userId: string) => (await leesPersoneel(admin, (q) => q.eq('auth_user_id', userId)))[0] ?? null

async function instellingen(): Promise<{ m: MedewerkerInstellingen; w: WerkingInstellingen }> {
  const w = (await leesInstellingen()).werking
  return { m: w.medewerkers, w }
}

// ── De eerste keren nakijken ────────────────────────────────────────────────

type AanvraagRij = { id: string; soort: string; ref: string; titel: string; href: string | null; aanvrager_user_id: string; aanvrager_naam: string | null; status: string; beoordeeld_door: string | null; beoordeeld_op: string | null; opmerking: string | null; created_at: string }

/** De teller per soort voor één persoon (goedkeuringen sinds de laatste keer terugzetten). */
export async function tellers(admin: Admin, userId: string, streng = false): Promise<Record<NakijkSoort, number>> {
  const lees = streng ? gelezen : veilig
  const [a, t] = await Promise.all([
    lees<AanvraagRij>(admin.from('nakijk_aanvragen').select('soort, aanvrager_user_id, status, beoordeeld_op, created_at').eq('aanvrager_user_id', userId).eq('status', 'goedgekeurd')),
    lees<{ auth_user_id: string; soort: string; created_at: string }>(admin.from('nakijk_terugzettingen').select('auth_user_id, soort, created_at').eq('auth_user_id', userId)),
  ])
  return Object.fromEntries(NAKIJK_SOORTEN.map((s) => [s.key, teller(a, t, userId, s.key)])) as Record<NakijkSoort, number>
}

/** Wie keurt deze soort goed: de voornaam van de verantwoordelijke uit Werking. */
export const beoordelaarVoor = (w: WerkingInstellingen, soort: NakijkSoort) => w.domeinen[nakijkDomein(soort)]


export type Controle = { soort: NakijkSoort; ref: string; titel: string; href: string | null }
export type ControleAntwoord = { status: 409; body: { error: string; controle?: Controle; wacht?: boolean } }

/**
 * Moet dit eerst ter controle? Null = de medewerker mag het zelf. Anders het
 * antwoord voor de route (409): ofwel "zet het ter controle" (met wat de knop
 * nodig heeft), ofwel "staat al ter controle". Een goedgekeurde controle voor
 * precies dit werk (soort + ref) laat het door. Lukt het lezen niet, dan ook
 * 409: even opnieuw proberen, er vertrekt nooit iets ongezien. Enkel vóór de
 * migratie (geen tabel) geldt de oude werking.
 */
export async function controleVoor(userId: string, c: Controle): Promise<ControleAntwoord | null> {
  try {
    const admin = createAdminSupabaseClient() as unknown as Admin
    const [rol, dossier, { m, w }] = await Promise.all([
      admin.from('user_roles').select('role').eq('user_id', userId).eq('role', 'admin').maybeSingle(),
      dossierVanUser(admin, userId),
      instellingen(),
    ])
    if (rijOfFout(rol)) return null
    const t = (await tellers(admin, userId, true))[c.soort]
    if (!moetNagekeken({ isZaakvoerder: false, groeifase: dossier?.groeifase }, t, m.nakijken.drempel)) return null
    const { data: al, error } = await admin.from('nakijk_aanvragen').select('id, status, created_at').eq('soort', c.soort).eq('ref', c.ref).in('status', ['wacht', 'goedgekeurd']).order('created_at', { ascending: false }).limit(5)
    stopBijLeesfout({ error })
    if (error) return null
    const rijen = (al ?? []) as { status: string; created_at: string }[]
    if (rijen.some((r) => r.status === 'goedgekeurd')) return null
    const wacht = rijen.find((r) => r.status === 'wacht')
    if (wacht) return { status: 409, body: { error: `Dit staat ter controle sinds ${dagNl(brusselDag(wacht.created_at))}. ${voornaam(beoordelaarVoor(w, c.soort)) || 'De verantwoordelijke'} keurt het goed, daarna verstuur je het zelf.`, wacht: true } }
    return { status: 409, body: { error: nakijkTekst(c.soort, t, m.nakijken.drempel), controle: c } }
  } catch { return { status: 409, body: { error: 'Nakijken of dit eerst ter controle moet, lukte even niet. Probeer het opnieuw.' } } }
}

/**
 * Een medewerker zet iets ter controle. Twee klikken = één aanvraag. Het werk komt van
 * controleUitRef (lib/team/nakijken-server.ts), nooit rechtstreeks uit de browser.
 */
export async function vraagControle(admin: Admin, ik: Ik, b: Controle | null): Promise<{ id: string }> {
  if (!b) throw new MedewerkerFout('Wat moet nagekeken worden?')
  const { ref, href } = b
  const titel = b.titel.replace(/\s+/g, ' ').trim().slice(0, 200)
  const { data: al } = await admin.from('nakijk_aanvragen').select('id').eq('soort', b.soort).eq('ref', ref).eq('status', 'wacht').maybeSingle()
  if (al) return { id: (al as { id: string }).id }
  const { data, error } = await admin.from('nakijk_aanvragen').insert({ soort: b.soort, ref, titel, href, aanvrager_user_id: ik.userId, aanvrager_naam: ik.naam }).select('id').single()
  if (error) {
    const { data: nog } = await admin.from('nakijk_aanvragen').select('id').eq('soort', b.soort).eq('ref', ref).eq('status', 'wacht').maybeSingle()
    if (nog) return { id: (nog as { id: string }).id }
    throw new Error(error.message)
  }
  await logAudit({ action: 'nakijken.aangevraagd', entityType: 'nakijk_aanvraag', entityId: (data as { id: string }).id, summary: `${nakijkSoort(b.soort).label} ter controle: ${titel}`, actorUserId: ik.userId, actorEmail: ik.email })
  return { id: (data as { id: string }).id }
}

/** Zelf terugtrekken zolang niemand besliste. */
export async function trekControleIn(admin: Admin, ik: Ik, id: unknown): Promise<void> {
  if (typeof id !== 'string' || !UUID.test(id)) throw new MedewerkerFout('Onbekende aanvraag.')
  const { data: bij, error } = await admin.from('nakijk_aanvragen').update({ status: 'ingetrokken', updated_at: nu() }).eq('id', id).eq('aanvrager_user_id', ik.userId).eq('status', 'wacht').select('id')
  if (error) throw new Error(error.message)
  if (!bij?.length) await alBeslist(admin, 'nakijk_aanvragen', id, 'ingetrokken')
}

/** De verantwoordelijke keurt goed of stuurt terug (met een opmerking). Voorwaardelijk op "wacht": twee klikken = één beslissing. */
export async function beoordeel(admin: Admin, ik: Ik, b: Record<string, unknown>): Promise<{ status: string }> {
  if (typeof b.id !== 'string' || !UUID.test(b.id)) throw new MedewerkerFout('Onbekende aanvraag.')
  const { data: rij, error: rijFout } = await admin.from('nakijk_aanvragen').select('*').eq('id', b.id).maybeSingle()
  nietTeLezen(rijFout)
  if (!rij) throw new MedewerkerFout('Deze aanvraag bestaat niet (meer).', 404)
  const a = rij as AanvraagRij
  const goed = b.goedkeuren === true
  const status = goed ? 'goedgekeurd' : 'teruggestuurd'
  if (a.status !== 'wacht') return { status: zelfdeBeslissing(a.status, status) }
  const [{ w }, vennoten] = await Promise.all([instellingen(), laadVennoten(admin, true)])
  const soort = a.soort as NakijkSoort
  if (!magBeoordelen(ik, beoordelaarVoor(w, soort), vennoten)) throw new MedewerkerFout(`${voornaam(beoordelaarVoor(w, soort)) || 'De verantwoordelijke'} keurt dit goed.`, 403)
  const opmerking = String(b.opmerking ?? '').trim().slice(0, 1000) || null
  if (!goed && !opmerking) throw new MedewerkerFout('Zeg wat er nog moet gebeuren.')
  const { data: bij, error } = await admin.from('nakijk_aanvragen').update({ status, beoordeeld_door: ik.naam, beoordeeld_door_user_id: ik.userId, beoordeeld_op: nu(), opmerking, updated_at: nu() }).eq('id', a.id).eq('status', 'wacht').select('id')
  if (error) throw new Error(error.message)
  if (!bij?.length) return { status: await alBeslist(admin, 'nakijk_aanvragen', a.id, status) }
  await logAudit({ action: `nakijken.${status}`, entityType: 'nakijk_aanvraag', entityId: a.id, summary: `${nakijkSoort(soort).label} van ${a.aanvrager_naam ?? 'een medewerker'} ${goed ? 'goedgekeurd' : 'teruggestuurd'}: ${a.titel}`, actorUserId: ik.userId, actorEmail: ik.email })
  return { status }
}

/** Een zaakvoerder zet de teller van een persoon voor een soort terug op nul (het nakijken begint opnieuw). */
export async function zetTellerTerug(admin: Admin, ik: Ik, userId: unknown, soort: unknown): Promise<void> {
  if (!ik.isAdmin) throw new MedewerkerFout('Enkel een zaakvoerder zet de teller terug.', 403)
  if (typeof userId !== 'string' || !UUID.test(userId) || !isNakijkSoort(soort)) throw new MedewerkerFout('Onbekende teller.')
  const { error } = await admin.from('nakijk_terugzettingen').insert({ auth_user_id: userId, soort, door: ik.naam, door_user_id: ik.userId })
  if (error) throw new Error(error.message)
  await logAudit({ action: 'nakijken.teller_terug', entityType: 'auth_user', entityId: userId, summary: `Teller nakijken teruggezet: ${nakijkSoort(soort).label}`, actorUserId: ik.userId, actorEmail: ik.email })
}

// ── Verlof en ziekte ────────────────────────────────────────────────────────

type AfwezigRij = { id: string; personeel_id: string; soort: 'verlof' | 'ziekte'; van: string; tot: string; notitie: string | null; status: string; goedkeurder_user_id: string | null; aangevraagd_door: string | null; beslist_door: string | null; beslist_op: string | null; opmerking: string | null; created_at: string }

/** Verlof aanvragen (de medewerker zelf, in Mijn werk). De termijnen komen uit Werking. */
export async function vraagVerlof(admin: Admin, lid: { id: string; voornaam: string; auth_user_id: string }, b: Record<string, unknown>): Promise<{ id: string }> {
  const van = String(b.van ?? ''), tot = String(b.tot ?? b.van ?? '')
  const { m } = await instellingen()
  const f = verlofFout(van, tot, vandaag(), m)
  if (f) throw new MedewerkerFout(f)
  const dossier = await dossierVan(admin, lid.id)
  const goedkeurder = dossier ? goedkeurderVan(dossier) : null
  // Overlapt het met een lopende aanvraag of goedgekeurd verlof? Dan niet dubbel.
  const overlap = await gelezen<{ id: string }>(admin.from('personeel_afwezigheid').select('id').eq('personeel_id', lid.id).eq('soort', 'verlof').in('status', ['aangevraagd', 'goedgekeurd']).lte('van', tot).gte('tot', van).limit(1))
  if (overlap.length) throw new MedewerkerFout('Voor die dagen loopt er al een aanvraag of staat er al verlof.')
  const { data, error } = await admin.from('personeel_afwezigheid').insert({
    personeel_id: lid.id, soort: 'verlof', van, tot, notitie: String(b.notitie ?? '').trim().slice(0, 1000) || null,
    status: 'aangevraagd', goedkeurder_user_id: goedkeurder, aangevraagd_door: lid.voornaam, aangevraagd_door_user_id: lid.auth_user_id,
  }).select('id').single()
  if (error) throw new Error(error.message)
  await logAudit({ action: 'verlof.aangevraagd', entityType: 'personeel', entityId: lid.id, summary: `Verlof aangevraagd: ${van === tot ? dagNl(van) : `${dagNl(van)} tot ${dagNl(tot)}`}`, actorUserId: lid.auth_user_id })
  return { id: (data as { id: string }).id }
}

/** Mijn verlof (Mijn werk): de eigen aanvragen en wie goedkeurt. */
export async function mijnVerlof(admin: Admin, lid: { id: string }): Promise<{ lijst: AfwezigRij[]; goedkeurder: string | null; regels: MedewerkerInstellingen['verlof']; vandaag: string }> {
  const [lijst, dossier, { m }, vennoten] = await Promise.all([
    gelezen<AfwezigRij>(admin.from('personeel_afwezigheid').select('*').eq('personeel_id', lid.id).order('van', { ascending: false }).limit(60)),
    dossierVan(admin, lid.id), instellingen(), laadVennoten(admin, true),
  ])
  const g = dossier ? goedkeurderVan(dossier) : null
  return { lijst, goedkeurder: vennoten.find((v) => v.user_id === g)?.naam ?? null, regels: m.verlof, vandaag: vandaag() }
}

/** Zelf intrekken: een aanvraag die nog wacht, of goedgekeurd verlof dat nog niet begon. */
export async function trekVerlofIn(admin: Admin, lid: { id: string }, id: unknown): Promise<void> {
  if (typeof id !== 'string' || !UUID.test(id)) throw new MedewerkerFout('Onbekende aanvraag.')
  const { data, error: leesFout } = await admin.from('personeel_afwezigheid').select('id, status, van, soort').eq('id', id).eq('personeel_id', lid.id).maybeSingle()
  nietTeLezen(leesFout)
  const r = data as { status: string; van: string; soort: string } | null
  if (!r || r.soort !== 'verlof') throw new MedewerkerFout('Deze aanvraag bestaat niet (meer).', 404)
  if (!(r.status === 'aangevraagd' || (r.status === 'goedgekeurd' && r.van > vandaag()))) throw new MedewerkerFout('Dit verlof is al begonnen of beslist.')
  // Enkel als er intussen niets beslist is.
  const { data: bij, error } = await admin.from('personeel_afwezigheid').update({ status: 'ingetrokken', updated_at: nu() }).eq('id', id).eq('status', r.status).select('id')
  if (error) throw new Error(error.message)
  if (!bij?.length) await alBeslist(admin, 'personeel_afwezigheid', id, 'ingetrokken')
}


export async function beslisVerlof(admin: Admin, ik: Ik, b: Record<string, unknown>): Promise<{ status: string }> {
  if (typeof b.id !== 'string' || !UUID.test(b.id)) throw new MedewerkerFout('Onbekende aanvraag.')
  const { data, error: leesFout } = await admin.from('personeel_afwezigheid').select('*').eq('id', b.id).maybeSingle()
  nietTeLezen(leesFout)
  const r = data as AfwezigRij | null
  if (!r || r.soort !== 'verlof') throw new MedewerkerFout('Deze aanvraag bestaat niet (meer).', 404)
  const goed = b.goedkeuren === true
  const status = goed ? 'goedgekeurd' : 'afgekeurd'
  if (r.status !== 'aangevraagd') return { status: zelfdeBeslissing(r.status, status) }
  // De goedkeurder van nu (kan intussen veranderd zijn in het dossier).
  const dossier = await dossierVan(admin, r.personeel_id)
  const goedkeurder = (dossier ? goedkeurderVan(dossier) : null) ?? r.goedkeurder_user_id
  if (!magVerlofBeslissen(ik, goedkeurder)) throw new MedewerkerFout('Een andere vennoot keurt dit verlof goed.', 403)
  const opmerking = String(b.opmerking ?? '').trim().slice(0, 1000) || null
  const { data: bij, error } = await admin.from('personeel_afwezigheid').update({ status, beslist_door: ik.naam, beslist_door_user_id: ik.userId, beslist_op: nu(), opmerking, updated_at: nu() }).eq('id', r.id).eq('status', 'aangevraagd').select('id')
  if (error) throw new Error(error.message)
  if (!bij?.length) return { status: await alBeslist(admin, 'personeel_afwezigheid', r.id, status) }
  const wanneer = r.van === r.tot ? dagNl(r.van) : `${dagNl(r.van)} tot ${dagNl(r.tot)}`
  // Een melding in Mijn werk (in de app, geen klantmail).
  try {
    await admin.from('personeel_meldingen').insert({ personeel_id: r.personeel_id, event: 'planning_goedgekeurd', titel: goed ? `Verlof goedgekeurd: ${wanneer}` : `Verlof niet goedgekeurd: ${wanneer}`, tekst: opmerking, link: '/team/verlof', sleutel: `verlof:${r.id}:${status}` })
  } catch { /* melding is een extra */ }
  await logAudit({ action: `verlof.${status}`, entityType: 'personeel', entityId: r.personeel_id, summary: `Verlof ${goed ? 'goedgekeurd' : 'niet goedgekeurd'}: ${wanneer}`, actorUserId: ik.userId, actorEmail: ik.email })
  return { status }
}

/** Ziekte: de vennoot zet ze in het dossier (van, tot). Meteen geldig, staat als afwezig in de teamagenda. */
export async function zetZiekte(admin: Admin, ik: Ik, b: Record<string, unknown>): Promise<{ id: string }> {
  if (!ik.isAdmin) throw new MedewerkerFout('Enkel een zaakvoerder zet een ziekte.', 403)
  const pid = String(b.personeel ?? '')
  const van = String(b.van ?? ''), tot = String(b.tot ?? b.van ?? '')
  if (!UUID.test(pid)) throw new MedewerkerFout('Onbekende medewerker.')
  if (!DATUM.test(van) || !DATUM.test(tot) || tot < van) throw new MedewerkerFout('Kies van wanneer tot wanneer.')
  const { data, error } = await admin.from('personeel_afwezigheid').insert({
    personeel_id: pid, soort: 'ziekte', van, tot, notitie: String(b.notitie ?? '').trim().slice(0, 1000) || null,
    status: 'goedgekeurd', aangevraagd_door: ik.naam, aangevraagd_door_user_id: ik.userId, beslist_door: ik.naam, beslist_door_user_id: ik.userId, beslist_op: nu(),
  }).select('id').single()
  if (error) throw new Error(error.message)
  await logAudit({ action: 'ziekte.gezet', entityType: 'personeel', entityId: pid, summary: `Ziek: ${van === tot ? dagNl(van) : `${dagNl(van)} tot ${dagNl(tot)}`}`, actorUserId: ik.userId, actorEmail: ik.email })
  return { id: (data as { id: string }).id }
}

/** Een ziekte aanpassen (tot wanneer) of weghalen (een vergissing). Verlof beslis je met beslisVerlof. */
export async function wijzigZiekte(admin: Admin, ik: Ik, b: Record<string, unknown>): Promise<void> {
  if (!ik.isAdmin) throw new MedewerkerFout('Enkel een zaakvoerder past een ziekte aan.', 403)
  if (typeof b.id !== 'string' || !UUID.test(b.id)) throw new MedewerkerFout('Onbekende ziekte.')
  const { data, error: leesFout } = await admin.from('personeel_afwezigheid').select('id, van, soort').eq('id', b.id).maybeSingle()
  nietTeLezen(leesFout)
  const r = data as { van: string; soort: string } | null
  if (!r || r.soort !== 'ziekte') throw new MedewerkerFout('Deze ziekte bestaat niet (meer).', 404)
  const tot = String(b.tot ?? '')
  if (b.weg !== true && (!DATUM.test(tot) || tot < r.van)) throw new MedewerkerFout('Tot wanneer?')
  const { error } = await admin.from('personeel_afwezigheid').update({ ...(b.weg === true ? { status: 'ingetrokken' } : { tot }), updated_at: nu() }).eq('id', b.id)
  if (error) throw new Error(error.message)
}

export type AfwezigBezet = { start_op: string; eind_op: string; personen: string[]; label: 'Bezet' | 'Afwezig' }

/**
 * Teamagenda: goedgekeurd verlof als Bezet, ziekte als Afwezig, op de dagen dat
 * iemand werkt (zijn beschikbaarheid, anders maandag tot vrijdag) en op zijn uren
 * (anders de werkuren uit Werking). Nooit wat het is of waarom.
 */
export async function afwezigheidInBereik(admin: Admin, vanIso: string, totIso: string, opties: { streng?: boolean } = {}): Promise<AfwezigBezet[]> {
  /** Wie er vrije momenten uit afleidt, wil een fout in plaats van "niemand afwezig". */
  const lees = <T,>(p: Parameters<typeof veilig>[0]) => (opties.streng ? Promise.resolve(p).then((r) => { stopBijLeesfout({ error: r.error?.message ? { message: r.error.message } : null }); return (r.data ?? []) as T[] }) : veilig<T>(p))
  const vanDag = brusselDag(vanIso), totDag = brusselDag(new Date(Date.parse(totIso) - 1))
  const rijen = await lees<{ personeel_id: string; soort: string; van: string; tot: string }>(admin.from('personeel_afwezigheid').select('personeel_id, soort, van, tot').eq('status', 'goedgekeurd').lte('van', totDag).gte('tot', vanDag).limit(300))
  if (!rijen.length) return []
  const pids = [...new Set(rijen.map((r) => r.personeel_id))]
  const [pers, ag, { w }] = await Promise.all([
    lees<{ id: string; auth_user_id: string | null; clickup_user_id: number | null }>(admin.from('personeel').select('id, auth_user_id, clickup_user_id').in('id', pids)),
    lees<{ id: string; user_id: string | null; clickup_id: number | null }>(admin.from('ag_personen').select('id, user_id, clickup_id').limit(1000)),
    instellingen(),
  ])
  const agVan = new Map(pers.map((p) => [p.id, agendaPersoonVan(p, ag)?.id ?? null]))
  const agIds = [...new Set([...agVan.values()].filter((x): x is string => !!x))]
  const besch = agIds.length ? await lees<{ persoon_id: string; weekdag: number; van: string; tot: string }>(admin.from('ag_beschikbaarheid').select('persoon_id, weekdag, van, tot').in('persoon_id', agIds)) : []
  const uit: AfwezigBezet[] = []
  for (const r of rijen) {
    const persoon = agVan.get(r.personeel_id)
    if (!persoon) continue
    const eigen = besch.filter((b) => b.persoon_id === persoon)
    const werkdagen = eigen.length ? eigen.map((b) => Number(b.weekdag)) : [1, 2, 3, 4, 5]
    for (const d of dagenInPeriode(r.van, r.tot, vanDag, totDag, werkdagen)) {
      const wd = ((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7) + 1
      const b = eigen.find((x) => Number(x.weekdag) === wd)
      uit.push({ start_op: zoneNaarIso(d, b?.van ?? w.care.werkdag_van), eind_op: zoneNaarIso(d, b?.tot === '24:00' ? '23:59' : b?.tot ?? w.care.werkdag_tot), personen: [persoon], label: r.soort === 'ziekte' ? 'Afwezig' : 'Bezet' })
    }
  }
  return uit
}

// ── 1-op-1's ────────────────────────────────────────────────────────────────

/** "Vast gesprek instellen": een herhalend blok in de agenda van beide, pas na de klik. Opnieuw = hetzelfde blok aangepast. */
export async function zetVastGesprek(admin: Admin, ik: Ik, b: Record<string, unknown>): Promise<{ reeks_id: string; nieuw: boolean }> {
  if (!ik.isAdmin) throw new MedewerkerFout('Enkel een zaakvoerder zet het vaste gesprek.', 403)
  const pid = String(b.personeel ?? '')
  const d = UUID.test(pid) ? await dossierVan(admin, pid) : null
  if (!d) throw new MedewerkerFout('Onbekende medewerker.')
  if (!d.auth_user_id) throw new MedewerkerFout('Deze medewerker heeft nog geen login: het blok kan niet in zijn agenda.')
  const { m } = await instellingen()
  const vennoot = typeof b.met === 'string' && UUID.test(b.met) ? b.met : d.een_op_een_door || ik.userId
  const { data: pers } = await admin.from('ag_personen').select('id, user_id').in('user_id', [d.auth_user_id, vennoot])
  const lijst = (pers ?? []) as { id: string; user_id: string }[]
  const medewerker = lijst.find((p) => p.user_id === d.auth_user_id)?.id, met = lijst.find((p) => p.user_id === vennoot)?.id
  if (!medewerker || !met) throw new MedewerkerFout('Een van beiden staat nog niet in de agenda. Open de agenda één keer en probeer opnieuw.', 409)
  // Wat niet meekomt, blijft zoals het in het lopende blok staat.
  const bestaand = d.een_op_een_reeks_id ? rijOfFout(await admin.from('ag_reeksen').select('id, dagen, van, tot, interval_weken, start_datum').eq('id', d.een_op_een_reeks_id).is('verwijderd_op', null).maybeSingle()) as { id: string; dagen?: number[]; van?: string; tot?: string; start_datum?: string; interval_weken?: number } | null : null
  const dag = Math.round(Number(b.dag ?? bestaand?.dagen?.[0]))
  const van = typeof b.van === 'string' ? b.van : bestaand?.van ?? ''
  const duur = Math.round(Number(b.duur_min) || (bestaand?.van && bestaand.tot ? minutenVanUur(bestaand.tot) - minutenVanUur(bestaand.van) : m.een_op_een.duur_min))
  const interval = Math.round(Number(b.interval_weken) || bestaand?.interval_weken || m.een_op_een.interval_weken)
  // Een lopend blok houdt zijn start: anders verdwijnen de vorige gesprekken uit de agenda en verspringt "om de 2 weken".
  const start = typeof b.start_datum === 'string' && DATUM.test(b.start_datum) ? b.start_datum : bestaand?.start_datum ?? vandaag()
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(van)) throw new MedewerkerFout('Kies het uur, bv. 10:00.')
  if (duur < 10 || duur > 180) throw new MedewerkerFout('Een gesprek duurt tussen 10 en 180 minuten.')
  const c = controleerReeks({ soort: 'afspraak', titel: `1-op-1 ${voornaam(d.voornaam)}`, personen: [medewerker, met], dagen: [dag], interval_weken: interval, van, tot: eindUur(van, duur), start_datum: start, prive: true })
  if (!c.ok) throw new MedewerkerFout(c.fout)
  let id: string | null = null
  if (bestaand) {
    const { soort: _s, ...wijzig } = c.reeks
    void _s
    const { error } = await admin.from('ag_reeksen').update({ ...wijzig, updated_at: nu() }).eq('id', bestaand.id)
    if (error) throw new Error(error.message)
    id = bestaand.id
  }
  const nieuw = !id
  if (!id) {
    const { data, error } = await admin.from('ag_reeksen').insert({ ...c.reeks, eigenaar_id: met, gemaakt_door: ik.naam }).select('id').single()
    if (error) throw new Error(error.message)
    id = (data as { id: string }).id
  }
  const { error: dossierFout } = await admin.from('personeel').update({ een_op_een_reeks_id: id, een_op_een_door: vennoot, updated_at: nu() }).eq('id', d.id)
  if (dossierFout) {
    // Een nieuw blok dat niet aan het dossier hangt, gaat naar de prullenbak: anders zet de volgende klik er een tweede naast.
    if (nieuw) await admin.from('ag_reeksen').update({ verwijderd_op: nu() }).eq('id', id)
    throw new Error(dossierFout.message)
  }
  await logAudit({ action: 'een_op_een.vast', entityType: 'personeel', entityId: d.id, summary: `Vast gesprek: om de ${interval} weken op ${['ma', 'di', 'wo', 'do', 'vr', 'za', 'zo'][dag - 1]} ${van}–${eindUur(van, duur)}`, actorUserId: ik.userId, actorEmail: ik.email })
  return { reeks_id: id, nieuw }
}

/** Het vaste gesprek stoppen (vanaf vandaag; wat voorbij is blijft staan). */
export async function stopVastGesprek(admin: Admin, ik: Ik, pid: unknown): Promise<void> {
  if (!ik.isAdmin) throw new MedewerkerFout('Enkel een zaakvoerder.', 403)
  const d = typeof pid === 'string' && UUID.test(pid) ? await dossierVan(admin, pid) : null
  if (!d?.een_op_een_reeks_id) return
  const { error } = await admin.from('ag_reeksen').update({ eind_datum: plusDagen(vandaag(), -1), updated_at: nu() }).eq('id', d.een_op_een_reeks_id)
  if (error) throw new Error(error.message)
  const { error: dossierFout } = await admin.from('personeel').update({ een_op_een_reeks_id: null, updated_at: nu() }).eq('id', d.id)
  if (dossierFout) throw new Error(dossierFout.message)
}

// ── Dossier: groeifase, wie de 1-op-1's doet, wie het verlof goedkeurt ──────

export async function zetDossier(admin: Admin, ik: Ik, b: Record<string, unknown>): Promise<void> {
  if (!ik.isAdmin) throw new MedewerkerFout('Enkel een zaakvoerder past dit aan.', 403)
  const d = typeof b.personeel === 'string' && UUID.test(b.personeel) ? await dossierVan(admin, b.personeel) : null
  if (!d) throw new MedewerkerFout('Onbekende medewerker.')
  const vennoten = await laadVennoten(admin, true)
  const isVennoot = (v: unknown) => v === null || v === '' || (typeof v === 'string' && vennoten.some((x) => x.user_id === v))
  const patch: Record<string, unknown> = { updated_at: nu() }
  const wat: string[] = []
  if ('een_op_een_door' in b) { if (!isVennoot(b.een_op_een_door)) throw new MedewerkerFout('Kies een vennoot.'); patch.een_op_een_door = b.een_op_een_door || null; wat.push('1-op-1') }
  if ('verlof_goedkeurder' in b) { if (!isVennoot(b.verlof_goedkeurder)) throw new MedewerkerFout('Kies een vennoot.'); patch.verlof_goedkeurder = b.verlof_goedkeurder || null; wat.push('verlof') }
  if ('groeifase' in b) {
    if (b.groeifase !== null && !isGroeifase(b.groeifase)) throw new MedewerkerFout('Kies Nu, Daarna of Op termijn.')
    patch.groeifase = b.groeifase; patch.groeifase_op = nu(); patch.groeifase_door = ik.naam; wat.push(`groeifase → ${b.groeifase ?? 'leeg'}`)
  }
  const { error } = await admin.from('personeel').update(patch).eq('id', d.id)
  if (error) throw new MedewerkerFout(/column/.test(error.message) ? 'De databank wordt nog bijgewerkt. Probeer zo dadelijk opnieuw.' : error.message)
  try { await admin.from('personeel_audit').insert({ personeel_id: d.id, entiteit: 'werking', actie: 'bijgewerkt', oud: { een_op_een_door: d.een_op_een_door, verlof_goedkeurder: d.verlof_goedkeurder, groeifase: d.groeifase }, nieuw: patch, actor_email: ik.email, actor_id: ik.userId }) } catch { /* logboek is een extra */ }
  await logAudit({ action: 'personeel.werking', entityType: 'personeel', entityId: d.id, summary: `Dossier ${d.voornaam}: ${wat.join(', ')}`, actorUserId: ik.userId, actorEmail: ik.email })
}

/** Alles voor de tab "Groei en afspraken" in het dossier (enkel zaakvoerders). */
export async function dossierWerking(admin: Admin, ik: Ik, pid: string) {
  const d = await dossierVan(admin, pid)
  if (!d) throw new MedewerkerFout('Onbekende medewerker.', 404)
  const [vennoten, { m, w }, afwezig, laatste, punten, sjabloon] = await Promise.all([
    laadVennoten(admin, true), instellingen(),
    gelezen<AfwezigRij>(admin.from('personeel_afwezigheid').select('*').eq('personeel_id', pid).neq('status', 'ingetrokken').order('van', { ascending: false }).limit(40)),
    gelezen<{ datum: string; met_user_id: string | null }>(admin.from('een_op_een').select('datum, met_user_id').eq('personeel_id', pid).is('verwijderd_op', null).order('datum', { ascending: false }).limit(1)),
    gelezen<{ id: string; tekst: string; created_at: string }>(admin.from('een_op_een_punten').select('id, tekst, created_at').eq('personeel_id', pid).is('besproken_op', null).order('created_at')),
    d.auth_user_id ? gelezen<{ rol_sjabloon: string | null }>(admin.from('staff_members').select('rol_sjabloon').eq('auth_user_id', d.auth_user_id)) : Promise.resolve([]),
  ])
  const t = d.auth_user_id ? await tellers(admin, d.auth_user_id, true) : null
  const gebroken = d.auth_user_id ? await gebrokenVan(admin, [d.auth_user_id], m.afspraken.telperiode_dagen, true) : []
  const reeks = d.een_op_een_reeks_id ? (await gelezen<{ id: string; dagen: number[]; van: string; tot: string; interval_weken: number; eind_datum: string | null }>(admin.from('ag_reeksen').select('id, dagen, van, tot, interval_weken, eind_datum').eq('id', d.een_op_een_reeks_id).is('verwijderd_op', null)))[0] ?? null : null
  const vennoot = eenOpEenVennoot(d, laatste[0]?.met_user_id)
  return {
    personeel: { id: d.id, voornaam: d.voornaam, auth_user_id: d.auth_user_id, groeifase: d.groeifase, groeifase_op: d.groeifase_op, groeifase_door: d.groeifase_door, een_op_een_door: d.een_op_een_door, verlof_goedkeurder: d.verlof_goedkeurder, sjabloon: sjabloon[0]?.rol_sjabloon ?? null },
    vennoten: vennoten.map((v) => ({ user_id: v.user_id, naam: v.naam })),
    eenOpEen: { vennoot, laatste: laatste[0]?.datum ?? null, teLaat: eenOpEenTeLaat(laatste[0]?.datum ?? null, d.startdatum ?? d.created_at, vandaag(), m.een_op_een.max_dagen_zonder), reeks, punten },
    goedkeurder: goedkeurderVan(d),
    afwezig, tellers: t, drempel: m.nakijken.drempel, gebroken, telperiode: m.afspraken.telperiode_dagen,
    instellingen: m, beoordelaars: { media: w.domeinen.marketing, solutions: w.domeinen.solutions },
    ik: ik.userId,
  }
}

// ── Gebroken afspraken ──────────────────────────────────────────────────────

type GebrokenRij = { id: string; ref: string; bron: string; item_id: string | null; persoon_user_id: string; persoon_naam: string | null; titel: string; deadline: string; status: string; nieuwe_afspraak: string | null; beslist_door: string | null; beslist_op: string; stap: number | null; stap_gedaan_op: string | null; stap_gedaan_door: string | null; stap_gedaan_door_user_id?: string | null }

/** Geregistreerde gebroken afspraken van deze personen in de telperiode. */
export async function gebrokenVan(admin: Admin, userIds: string[] | null, dagen: number, streng = false): Promise<GebrokenRij[]> {
  const sinds = new Date(Date.now() - dagen * 86_400_000).toISOString()
  let q = admin.from('gebroken_afspraken').select('*').eq('status', 'geregistreerd').gte('deadline', sinds).order('deadline', { ascending: false }).limit(300)
  if (userIds) q = q.in('persoon_user_id', userIds)
  return streng ? gelezen<GebrokenRij>(q) : veilig<GebrokenRij>(q)
}

export type Voorstel = { ref: string; bron: 'agenda' | 'overleg'; item_id: string | null; userId: string; naam: string; titel: string; deadline: string; laatAf: boolean; vennoot: boolean; aantal: number }

/** Begin van de dag in Brussel als tijdstip. */
const dagBegin = (d: string) => new Date(zoneNaarIso(d, '00:00'))

/**
 * De voorstellen "Gebroken afspraak registreren?": deadlines in de telperiode
 * (vanaf de startdag uit Werking) die voorbij gingen zonder dat de taak af was
 * of verschoven werd, en beloftes uit het weekoverleg die te laat zijn. Wat al
 * beslist is, komt niet terug. Enkel personen met een account. `streng` (op het
 * scherm en bij het beslissen): niet te lezen is een fout, geen half lijstje.
 */
export async function gebrokenVoorstellen(admin: Admin, streng = false): Promise<Voorstel[]> {
  const lees = streng ? gelezen : veilig
  const { m } = await instellingen()
  const nuD = new Date()
  const vanaf = new Date(Math.max(dagBegin(m.afspraken.vanaf).getTime(), nuD.getTime() - m.afspraken.telperiode_dagen * 86_400_000))
  const V = vanaf.toISOString(), N = nuD.toISOString()
  type Rij = { id: string; titel: string; deadline_op: string; status: string; afgerond_op: string | null; eigenaar_id: string | null; soort: string; verwijderd_op?: string | null }
  const kol = 'id, titel, deadline_op, status, afgerond_op, eigenaar_id, soort'
  const [open, klaar, gemist, beslist, vennoten, personen, overleg, taakRefs] = await Promise.all([
    lees<Rij>(admin.from('ag_items').select(kol).is('verwijderd_op', null).neq('soort', 'meeting').neq('status', 'klaar').gte('deadline_op', V).lt('deadline_op', N).limit(500)),
    lees<Rij>(admin.from('ag_items').select(kol).is('verwijderd_op', null).neq('soort', 'meeting').eq('status', 'klaar').not('afgerond_op', 'is', null).gte('deadline_op', V).lt('deadline_op', N).limit(500)),
    lees<{ item_id: string; deadline_op: string; titel: string | null }>(admin.from('ag_gemiste_deadlines').select('item_id, deadline_op, titel').gte('deadline_op', V).lt('deadline_op', N).limit(500)),
    lees<{ ref: string }>(admin.from('gebroken_afspraken').select('ref').gte('deadline', V)),
    laadVennoten(admin, streng),
    lees<{ id: string; user_id: string | null; naam: string }>(admin.from('ag_personen').select('id, user_id, naam').not('user_id', 'is', null)),
    lees<{ week: string; acties: unknown }>(admin.from('ritme_weekoverleg').select('week, acties').gte('week', plusDagen(brusselDag(vanaf), -14))),
    lees<{ opvolg_ref: string | null }>(admin.from('team_taken').select('opvolg_ref').like('opvolg_ref', 'overleg:%')),
  ])
  const ids = [...new Set([...open, ...klaar].map((r) => r.id).concat(gemist.map((g) => g.item_id)))]
  const gemisteItems = gemist.length ? await lees<Rij>(admin.from('ag_items').select(`${kol}, verwijderd_op`).in('id', [...new Set(gemist.map((g) => g.item_id))])) : []
  const toeg = ids.length ? await lees<{ item_id: string; persoon_id: string }>(admin.from('ag_toegewezen').select('item_id, persoon_id').in('item_id', ids)) : []
  const userVan = new Map(personen.map((p) => [p.id, p.user_id!]))
  const naamVan = new Map(personen.map((p) => [p.user_id!, p.naam]))
  const wie = (id: string, eigenaar: string | null) => {
    const l = toeg.filter((t) => t.item_id === id).map((t) => userVan.get(t.persoon_id)).filter((x): x is string => !!x)
    return l.length ? l : eigenaar && userVan.get(eigenaar) ? [userVan.get(eigenaar)!] : []
  }
  const items: DeadlineItem[] = [...open, ...klaar].map((r) => ({ id: r.id, titel: r.titel, deadline_op: r.deadline_op, status: r.status, afgerond_op: r.afgerond_op, personen: wie(r.id, r.eigenaar_id) }))
  for (const g of gemist) {
    const it = gemisteItems.find((x) => x.id === g.item_id)
    if (!it || it.verwijderd_op || it.soort === 'meeting') continue
    items.push({ id: it.id, titel: it.titel || g.titel || 'Taak', deadline_op: g.deadline_op, status: 'open', afgerond_op: null, personen: wie(it.id, it.eigenaar_id) })
  }
  const gezien = new Set(beslist.map((b) => b.ref))
  const isVennoot = (u: string) => vennoten.some((v) => v.user_id === u)
  const geregistreerd = await gebrokenVan(admin, null, m.afspraken.telperiode_dagen, streng)
  const tel = (u: string) => telGebroken(geregistreerd, u, nuD, m.afspraken.telperiode_dagen)
  const uit: Voorstel[] = gemisteDeadlines(items, vanaf, nuD, gezien).map((x) => ({
    ref: x.ref, bron: 'agenda' as const, item_id: x.item.id, userId: x.userId, naam: naamVan.get(x.userId) ?? 'Iemand', titel: x.item.titel, deadline: x.item.deadline_op, laatAf: x.laatAf, vennoot: isVennoot(x.userId), aantal: tel(x.userId),
  }))
  // Beloftes uit het weekoverleg zonder taak: "tegen" = einde van die dag.
  const uitTaak = new Set(taakRefs.map((t) => t.opvolg_ref))
  for (const o of overleg) {
    for (const a of (Array.isArray(o.acties) ? o.acties : []) as { id?: string; tekst?: string; wie?: string; tegen?: string | null; klaar?: boolean }[]) {
      if (!a?.id || !a.tegen || a.klaar || uitTaak.has(`overleg:${a.id}`)) continue
      const deadline = zoneNaarIso(a.tegen, '23:59')
      if (Date.parse(deadline) < vanaf.getTime() || Date.parse(deadline) >= nuD.getTime()) continue
      const kand = personen.filter((p) => voornaam(p.naam).toLowerCase() === voornaam(a.wie).toLowerCase())
      if (kand.length !== 1) continue
      const u = kand[0].user_id!
      const ref = gebrokenRef('ov', a.id, deadline, u)
      if (gezien.has(ref)) continue
      uit.push({ ref, bron: 'overleg', item_id: null, userId: u, naam: kand[0].naam, titel: String(a.tekst ?? 'Belofte'), deadline, laatAf: false, vennoot: isVennoot(u), aantal: tel(u) })
    }
  }
  return uit.sort((a, b) => b.deadline.localeCompare(a.deadline))
}

/**
 * Een vennoot beslist over een voorstel: registreren (met de nieuwe afspraak,
 * het enige verplichte veld) of "geen gebroken afspraak". Het voorstel wordt op
 * de server opnieuw opgezocht: nooit iets registreren wat niet echt voorbij is.
 */
export async function beslisGebroken(admin: Admin, ik: Ik, b: Record<string, unknown>): Promise<{ id: string; aantal: number; stap: Stap | null }> {
  if (!ik.isAdmin) throw new MedewerkerFout('Enkel een zaakvoerder registreert een gebroken afspraak.', 403)
  const v = (await gebrokenVoorstellen(admin, true)).find((x) => x.ref === b.ref)
  if (!v) throw new MedewerkerFout('Dit voorstel bestaat niet (meer).', 404)
  const registreer = b.registreren === true
  let nieuwe: string | null = null
  if (registreer) { const c = controleerRegistratie(b); if (!c.ok) throw new MedewerkerFout(c.fout); nieuwe = c.nieuwe_afspraak }
  const { m } = await instellingen()
  const aantal = registreer ? v.aantal + 1 : v.aantal
  const stap = registreer ? volgendeStap(aantal) : null
  const { data, error } = await admin.from('gebroken_afspraken').insert({
    ref: v.ref, bron: v.bron, item_id: v.item_id, persoon_user_id: v.userId, persoon_naam: v.naam, titel: v.titel.slice(0, 300), deadline: v.deadline,
    status: registreer ? 'geregistreerd' : 'geen', nieuwe_afspraak: nieuwe, beslist_door: ik.naam, beslist_door_user_id: ik.userId, stap,
  }).select('id').single()
  if (error) {
    if (/duplicate|unique|23505/i.test(error.message ?? '')) throw new MedewerkerFout('Een andere vennoot besliste dit net.', 409)
    throw new Error(error.message)
  }
  if (registreer) await logAudit({ action: 'afspraak.gebroken', entityType: 'auth_user', entityId: v.userId, summary: `Gebroken afspraak van ${v.naam}: ${v.titel} (${aantal}e keer in ${m.afspraken.telperiode_dagen} dagen)`, actorUserId: ik.userId, actorEmail: ik.email })
  return { id: (data as { id: string }).id, aantal, stap }
}

/** Een registratie ongedaan maken (een vergissing): het voorstel komt terug. Enkel zolang de stap niet gezet is. */
export async function maakGebrokenOngedaan(admin: Admin, ik: Ik, id: unknown): Promise<void> {
  if (!ik.isAdmin) throw new MedewerkerFout('Enkel een zaakvoerder.', 403)
  if (typeof id !== 'string' || !UUID.test(id)) throw new MedewerkerFout('Onbekende registratie.')
  const data = rijOfFout(await admin.from('gebroken_afspraken').select('id, stap_gedaan_op').eq('id', id).maybeSingle())
  if (!data) return
  if ((data as { stap_gedaan_op: string | null }).stap_gedaan_op) throw new MedewerkerFout('De volgende stap is al gezet. Dit blijft bewaard.')
  const { error } = await admin.from('gebroken_afspraken').delete().eq('id', id)
  if (error) throw new Error(error.message)
}

/**
 * De volgende stap zetten (op een klik):
 *  1. een taak "Gesprek van 5 minuten, vandaag" voor de vennoot;
 *  2. een punt op de agenda van de volgende 1-op-1 (voor een vennoot: het weekoverleg, waar het al bovenaan staat);
 *  3. een taak "Gesprek met twee vennoten" en een melding aan de andere vennoten.
 */
export async function zetStap(admin: Admin, ik: Ik, id: unknown): Promise<{ tekst: string; taak?: string | null }> {
  if (!ik.isAdmin) throw new MedewerkerFout('Enkel een zaakvoerder.', 403)
  if (typeof id !== 'string' || !UUID.test(id)) throw new MedewerkerFout('Onbekende registratie.')
  const { data, error: leesFout } = await admin.from('gebroken_afspraken').select('*').eq('id', id).maybeSingle()
  nietTeLezen(leesFout)
  const g = data as GebrokenRij | null
  if (!g || g.status !== 'geregistreerd' || !g.stap) throw new MedewerkerFout('Hier hoort geen stap bij.', 404)
  if (g.stap_gedaan_op) return { tekst: 'Al gedaan.' }
  const stap = g.stap as Stap
  // Wie het gesprek doet, moet zeker zijn: anders staat de taak bij niemand of bij de verkeerde.
  const vennoten = await laadVennoten(admin, true)
  const isVennoot = vennoten.some((v) => v.user_id === g.persoon_user_id)
  const dossier = isVennoot ? null : await dossierVanUser(admin, g.persoon_user_id)
  const laatsteMet = dossier ? (await gelezen<{ met_user_id: string | null }>(admin.from('een_op_een').select('met_user_id').eq('personeel_id', dossier.id).is('verwijderd_op', null).order('datum', { ascending: false }).limit(1)))[0]?.met_user_id : null
  const zijnVennoot = dossier ? eenOpEenVennoot(dossier, laatsteMet) : null
  // Wie het gesprek doet: de vennoot van de 1-op-1, anders wie de stap zet; nooit de persoon zelf.
  const kandidaten = [zijnVennoot, ik.userId, ...vennoten.map((v) => v.user_id)].filter((u): u is string => !!u && u !== g.persoon_user_id)
  const eerste = kandidaten[0] ?? null
  const persoon = (u: string | null) => vennoten.find((v) => v.user_id === u)?.persoon_id ?? null
  const wat = `Afspraak: ${g.titel} (deadline ${dagNl(brusselDag(g.deadline))}). Nieuwe afspraak: ${g.nieuwe_afspraak ?? ''}`
  const naam = voornaam(g.persoon_naam) || 'de medewerker'
  let taak: string | null = null
  let tekst = ''
  if (stap === 1) {
    taak = await maakAppTaak(admin, { bron_ref: `gebroken:${g.id}:1`, titel: `${STAP_TEKST[1].titel}: ${naam}`, beschrijving: `${STAP_TEKST[1].uitleg}\n\n${wat}`, deadline: vandaag(), lijst: 'algemeen', toegewezen: [persoon(eerste)].filter((x): x is string => !!x), gemaakt_door: ik.naam })
    tekst = 'De taak staat in de agenda.'
  } else if (stap === 2) {
    if (isVennoot) tekst = 'Staat bovenaan het volgende weekoverleg.'
    else if (dossier) {
      // Mislukte vorige keer enkel het afvinken van de stap, dan staat het punt er al: geen tweede keer.
      const al = await gelezen<{ id: string }>(admin.from('een_op_een_punten').select('id').eq('bron', 'gebroken_afspraak').eq('bron_id', g.id).limit(1))
      if (!al.length) {
        const { error } = await admin.from('een_op_een_punten').insert({ personeel_id: dossier.id, tekst: `Gebroken afspraak, de tweede keer: ${wat}`, bron: 'gebroken_afspraak', bron_id: g.id, door: ik.naam })
        if (error) throw new Error(error.message)
      }
      tekst = 'Staat op de agenda van de volgende 1-op-1.'
    } else {
      taak = await maakAppTaak(admin, { bron_ref: `gebroken:${g.id}:2`, titel: `Bespreken in de volgende 1-op-1: ${naam}`, beschrijving: wat, lijst: 'algemeen', toegewezen: [persoon(eerste)].filter((x): x is string => !!x), gemaakt_door: ik.naam })
      tekst = 'Geen dossier in Personeel: er staat een taak in de agenda.'
    }
  } else {
    const twee = [...new Set(kandidaten)].slice(0, 2)
    taak = await maakAppTaak(admin, { bron_ref: `gebroken:${g.id}:3`, titel: `${STAP_TEKST[3].titel}: ${naam}`, beschrijving: `${STAP_TEKST[3].uitleg}\n\n${wat}`, lijst: 'algemeen', toegewezen: twee.map(persoon).filter((x): x is string => !!x), gemaakt_door: ik.naam })
    tekst = 'De taak staat in de agenda en de andere vennoten krijgen een melding.'
  }
  const patch = { stap_gedaan_op: nu(), stap_gedaan_door: ik.naam, stap_gedaan_door_user_id: ik.userId, stap_ref: taak }
  let { error } = await admin.from('gebroken_afspraken').update(patch).eq('id', g.id).is('stap_gedaan_op', null)
  if (error && /stap_gedaan_door_user_id/.test(error.message ?? '')) ({ error } = await admin.from('gebroken_afspraken').update({ stap_gedaan_op: patch.stap_gedaan_op, stap_gedaan_door: patch.stap_gedaan_door, stap_ref: taak }).eq('id', g.id).is('stap_gedaan_op', null))
  if (error) throw new Error(error.message)
  await logAudit({ action: `afspraak.stap${stap}`, entityType: 'auth_user', entityId: g.persoon_user_id, summary: `Volgende stap na een gebroken afspraak van ${g.persoon_naam ?? 'iemand'}: ${stap === 2 && isVennoot ? STAP2_VENNOOT.titel : STAP_TEKST[stap].titel}`, actorUserId: ik.userId, actorEmail: ik.email })
  return { tekst, taak }
}

/**
 * Deadline verschuiven vóór de deadline (reden, nieuwe deadline en oplossing
 * verplicht). Kan op een taak in de agenda, een teamtaak met een belofte, of een
 * belofte uit het weekoverleg. Wie mag: wie op de taak staat of ze maakte, en de zaakvoerders.
 */
export async function verschuifDeadline(admin: Admin, ik: Ik, b: Record<string, unknown>): Promise<{ deadline: string }> {
  const nuD = new Date()
  const bewaar = async (rij: Record<string, unknown>) => { const { error } = await admin.from('deadline_verschuivingen').insert(rij); if (error) throw new Error(error.message) }
  if (b.soort === 'overleg') {
    if (!ik.isAdmin) throw new MedewerkerFout('Beloftes uit het weekoverleg verschuift een vennoot.', 403)
    const week = String(b.week ?? ''), actieId = String(b.id ?? '')
    if (!DATUM.test(week) || !actieId) throw new MedewerkerFout('Onbekende belofte.')
    // De actiepunten staan samen in één kolom: enkel schrijven als niemand er tussen kwam, anders opnieuw lezen (zoals in lib/ritme/server.ts).
    for (let poging = 0; poging < 5; poging++) {
      const { data } = await admin.from('ritme_weekoverleg').select('id, acties, updated_at').eq('week', week).maybeSingle()
      const o = data as { id: string; acties: { id: string; tekst?: string; tegen?: string | null }[]; updated_at: string } | null
      const a = o?.acties?.find((x) => x.id === actieId)
      if (!o || !a?.tegen) throw new MedewerkerFout('Deze belofte heeft geen deadline.')
      const oud = zoneNaarIso(a.tegen, '23:59')
      const c = controleerVerschuiving(b, oud, nuD)
      if (!c.ok) throw new MedewerkerFout(c.fout)
      const nieuweDag = brusselDag(c.nieuwe)
      const { data: gezet, error } = await admin.from('ritme_weekoverleg').update({ acties: o.acties.map((x) => (x.id === actieId ? { ...x, tegen: nieuweDag } : x)), updated_at: nu() }).eq('id', o.id).eq('updated_at', o.updated_at).select('id')
      if (error) throw new Error(error.message)
      if (!gezet?.length) continue
      await bewaar({ overleg_week: week, actie_id: actieId, titel: a.tekst ?? null, oude_deadline: oud, nieuwe_deadline: zoneNaarIso(nieuweDag, '23:59'), reden: c.reden, oplossing: c.oplossing, door: ik.naam, door_user_id: ik.userId })
      return { deadline: nieuweDag }
    }
    throw new MedewerkerFout('Iemand anders bewaarde net ook iets. Probeer opnieuw.', 409)
  }
  // Een teamtaak (belofte) wijst naar haar taak in de agenda.
  let itemId = typeof b.id === 'string' && UUID.test(b.id) ? b.id : null
  let teamTaak: string | null = null
  if (b.soort === 'team_taak' && itemId) {
    const { data } = await admin.from('team_taken').select('id, ag_item_id').eq('id', itemId).maybeSingle()
    teamTaak = (data as { id: string } | null)?.id ?? null
    itemId = (data as { ag_item_id: string | null } | null)?.ag_item_id ?? null
    if (!itemId) throw new MedewerkerFout('Deze taak staat (nog) niet in de agenda.')
  }
  if (!itemId) throw new MedewerkerFout('Onbekende taak.')
  const { data: item, error: itemFout } = await admin.from('ag_items').select('id, titel, deadline_op, eind_op, start_op, status, eigenaar_id, verwijderd_op').eq('id', itemId).maybeSingle()
  nietTeLezen(itemFout)
  const it = item as { id: string; titel: string; deadline_op: string | null; eind_op: string | null; start_op: string | null; status: string; eigenaar_id: string | null; verwijderd_op: string | null } | null
  if (!it || it.verwijderd_op) throw new MedewerkerFout('Deze taak bestaat niet meer.', 404)
  if (it.status === 'klaar') throw new MedewerkerFout('Deze taak is al af.')
  if (!ik.isAdmin && !(await opTaak(admin, ik.userId, it.id, it.eigenaar_id))) throw new MedewerkerFout('Enkel wie op de taak staat, verschuift de deadline.', 403)
  const c = controleerVerschuiving(b, it.deadline_op, nuD)
  if (!c.ok) throw new MedewerkerFout(c.fout)
  // Een taak met enkel een deadline (geen ander moment) schuift met haar einde mee, zoals in het taakvenster.
  const gekoppeld = !it.start_op && !!it.eind_op && Date.parse(it.eind_op) === Date.parse(it.deadline_op!)
  const { error } = await admin.from('ag_items').update({ deadline_op: c.nieuwe, ...(gekoppeld ? { eind_op: c.nieuwe } : {}), in_app_gewijzigd_op: nu(), updated_at: nu() }).eq('id', it.id)
  if (error) throw new Error(error.message)
  if (teamTaak) await admin.from('team_taken').update({ deadline: brusselDag(c.nieuwe), updated_at: nu() }).eq('id', teamTaak)
  await bewaar({ item_id: it.id, team_taak_id: teamTaak, titel: it.titel, oude_deadline: it.deadline_op, nieuwe_deadline: c.nieuwe, reden: c.reden, oplossing: c.oplossing, door: ik.naam, door_user_id: ik.userId })
  return { deadline: c.nieuwe }
}

/** Staat deze persoon op de taak (of maakte hij ze)? */
async function opTaak(admin: Admin, userId: string, itemId: string, eigenaar: string | null): Promise<boolean> {
  const { data: p } = await admin.from('ag_personen').select('id').eq('user_id', userId).maybeSingle()
  const mijn = (p as { id: string } | null)?.id
  if (!mijn) return false
  if (eigenaar === mijn) return true
  const { data: tw } = await admin.from('ag_toegewezen').select('persoon_id').eq('item_id', itemId)
  return ((tw ?? []) as { persoon_id: string }[]).some((x) => x.persoon_id === mijn)
}

/** De verschuivingen van één taak (het taakvenster toont ze): voor wie op de taak staat en de zaakvoerders. */
export async function verschuivingenVan(admin: Admin, ik: Ik, itemId: string) {
  if (!ik.isAdmin) {
    const { data } = await admin.from('ag_items').select('eigenaar_id').eq('id', itemId).maybeSingle()
    if (!data || !(await opTaak(admin, ik.userId, itemId, (data as { eigenaar_id: string | null }).eigenaar_id))) return []
  }
  return gelezen<{ oude_deadline: string; nieuwe_deadline: string; reden: string; oplossing: string; door: string | null; created_at: string }>(
    admin.from('deadline_verschuivingen').select('oude_deadline, nieuwe_deadline, reden, oplossing, door, created_at').eq('item_id', itemId).order('created_at', { ascending: false }).limit(20))
}

// ── Te beslissen (Personeel) en Mijn account ────────────────────────────────

/** Wat op een zaakvoerder wacht: verlof, controles, gebroken afspraken en open stappen. */
export async function teBeslissen(admin: Admin, ik: Ik) {
  if (!ik.isAdmin) throw new MedewerkerFout('Enkel voor de zaakvoerders.', 403)
  const [{ m, w }, vennoten, verlof, controles, voorstellen] = await Promise.all([
    instellingen(), laadVennoten(admin, true),
    gelezen<AfwezigRij>(admin.from('personeel_afwezigheid').select('*').eq('soort', 'verlof').eq('status', 'aangevraagd').order('van').limit(100)),
    gelezen<AanvraagRij>(admin.from('nakijk_aanvragen').select('*').eq('status', 'wacht').order('created_at').limit(100)),
    gebrokenVoorstellen(admin, true),
  ])
  const geregistreerd = await gebrokenVan(admin, null, m.afspraken.telperiode_dagen, true)
  const pids = [...new Set(verlof.map((v) => v.personeel_id))]
  const pers = pids.length ? await leesPersoneel(admin, (q) => (q as unknown as { in: (k: string, v: string[]) => unknown }).in('id', pids)) : []
  const tels = new Map<string, Record<NakijkSoort, number>>()
  for (const u of [...new Set(controles.map((c) => c.aanvrager_user_id))]) tels.set(u, await tellers(admin, u, true))
  return {
    verlof: verlof.map((v) => {
      const p = pers.find((x) => x.id === v.personeel_id)
      const g = (p ? goedkeurderVan(p) : null) ?? v.goedkeurder_user_id
      return { ...v, naam: p ? [p.voornaam, p.achternaam].filter(Boolean).join(' ') : 'Medewerker', goedkeurder: vennoten.find((x) => x.user_id === g)?.naam ?? null, mag: magVerlofBeslissen(ik, g) }
    }),
    controles: controles.map((c) => {
      const s = c.soort as NakijkSoort
      return { ...c, label: nakijkSoort(s).label, beoordelaar: beoordelaarVoor(w, s), mag: magBeoordelen(ik, beoordelaarVoor(w, s), vennoten), teller: tels.get(c.aanvrager_user_id)?.[s] ?? 0 }
    }),
    voorstellen,
    stappen: geregistreerd.filter((g) => g.stap && !g.stap_gedaan_op).map((g) => ({ ...g, vennoot: vennoten.some((v) => v.user_id === g.persoon_user_id) })),
    drempel: m.nakijken.drempel, telperiode: m.afspraken.telperiode_dagen,
  }
}

/** Mijn account: mijn tellers, wat ik ter controle zette, mijn gebroken afspraken (telperiode) en mijn verlof. */
export async function mijnWerking(admin: Admin, ik: Ik) {
  const [{ m, w }, aanvragen, gebroken, dossier] = await Promise.all([
    instellingen(),
    gelezen<AanvraagRij>(admin.from('nakijk_aanvragen').select('*').eq('aanvrager_user_id', ik.userId).order('created_at', { ascending: false }).limit(30)),
    gebrokenVan(admin, [ik.userId], STANDAARD_TELPERIODE_MAX, true),
    dossierVanUser(admin, ik.userId),
  ])
  const binnen = gebroken.filter((g) => Date.parse(g.deadline) >= Date.now() - m.afspraken.telperiode_dagen * 86_400_000)
  const nakijken = !ik.isAdmin && !(dossier && (dossier.groeifase === 'daarna' || dossier.groeifase === 'op_termijn'))
  return {
    nakijken, drempel: m.nakijken.drempel, tellers: nakijken ? await tellers(admin, ik.userId, true) : null,
    beoordelaars: { media: w.domeinen.marketing, solutions: w.domeinen.solutions },
    aanvragen: aanvragen.map((a) => ({ id: a.id, soort: a.soort, label: nakijkSoort(a.soort as NakijkSoort).label, titel: a.titel, href: a.href, status: a.status, opmerking: a.opmerking, beoordeeld_door: a.beoordeeld_door, created_at: a.created_at })),
    gebroken: binnen.map((g) => ({ id: g.id, titel: g.titel, deadline: g.deadline, nieuwe_afspraak: g.nieuwe_afspraak })),
    telperiode: m.afspraken.telperiode_dagen,
    groeifase: dossier?.groeifase ?? null,
  }
}
const STANDAARD_TELPERIODE_MAX = 120

/** Weekoverleg: de gebroken afspraken van de vennoten in de telperiode, bovenaan. */
export async function gebrokenVennoten(admin: Admin) {
  const [{ m }, vennoten] = await Promise.all([instellingen(), laadVennoten(admin, true)])
  const lijst = await gebrokenVan(admin, vennoten.map((v) => v.user_id), m.afspraken.telperiode_dagen, true)
  return { lijst: lijst.map((g) => ({ id: g.id, naam: g.persoon_naam, titel: g.titel, deadline: g.deadline, nieuwe_afspraak: g.nieuwe_afspraak })), telperiode: m.afspraken.telperiode_dagen }
}

// ── Op te volgen en het belletje ────────────────────────────────────────────

export type MwItem = { id: string; titel: string; sub: string | null; href: string; dringend?: boolean; label?: OpvolgLabel | null }

/** Op te volgen (Command Center) voor een zaakvoerder: 1-op-1's, verlof, controles en gebroken afspraken. */
export async function opvolgMedewerkers(userId: string | null): Promise<MwItem[] | null> {
  if (!userId) return null
  try {
    const admin = createAdminSupabaseClient() as unknown as Admin
    const { data: rol } = await admin.from('user_roles').select('role').eq('user_id', userId).eq('role', 'admin').maybeSingle()
    if (!rol) return null
    const ik = await wieBenIk(admin, { userId, isAdmin: true, naam: null, email: null })
    const [t, { m }, pers, gesprekken] = await Promise.all([
      teBeslissen(admin, ik), instellingen(),
      leesPersoneel(admin, (q) => q.eq('actief', true as unknown as string)),
      gelezen<{ personeel_id: string; datum: string; met_user_id: string | null }>(admin.from('een_op_een').select('personeel_id, datum, met_user_id').is('verwijderd_op', null).order('datum', { ascending: false }).limit(1000)),
    ])
    const vennoten = new Set((await laadVennoten(admin, true)).map((v) => v.user_id))
    const v = vandaag()
    const uit: MwItem[] = []
    // 1-op-1's: te laat bij de vennoot die het gesprek doet (niemand ingesteld = bij elke zaakvoerder).
    for (const p of pers) {
      if (p.auth_user_id && vennoten.has(p.auth_user_id)) continue
      if (!p.auth_user_id && !p.een_op_een_door) continue
      const laatste = gesprekken.find((g) => g.personeel_id === p.id)
      const wie = eenOpEenVennoot(p, laatste?.met_user_id)
      if (wie && wie !== userId) continue
      const moest = eenOpEenTeLaat(laatste?.datum ?? null, p.startdatum ?? p.created_at, v, m.een_op_een.max_dagen_zonder)
      if (!moest) continue
      uit.push({ id: `een_op_een:${p.id}`, titel: `1-op-1 met ${p.voornaam}`, sub: laatste ? `Laatste gesprek ${dagNl(laatste.datum)}` : 'Nog geen gesprek', href: `/admin/personeel/${p.id}?tab=een_op_een`, label: teDoen(moest, v), dringend: true })
    }
    for (const a of t.verlof.filter((x) => x.mag)) uit.push({ id: `verlof:${a.id}`, titel: `Verlof ${a.naam}`, sub: a.van === a.tot ? dagNl(a.van) : `${dagNl(a.van)} tot ${dagNl(a.tot)}`, href: '/admin/personeel?tab=beslissen', label: teDoen(plusWerkdagen(brusselDag(a.created_at), 1), v) })
    for (const c of t.controles.filter((x) => x.mag)) uit.push({ id: `controle:${c.id}`, titel: `Ter controle: ${c.titel}`, sub: `${c.label} · ${c.aanvrager_naam ?? 'medewerker'}`, href: '/admin/personeel?tab=beslissen', label: teDoen(plusWerkdagen(brusselDag(c.created_at), 1), v) })
    for (const g of t.voorstellen) uit.push({ id: `gebroken:${g.ref}`, titel: `Gebroken afspraak registreren? ${voornaam(g.naam)}`, sub: `${g.titel} · deadline ${dagNl(brusselDag(g.deadline))}`, href: '/admin/personeel?tab=beslissen', label: info('Beslis jij', 'binnenkort') })
    for (const s of t.stappen) uit.push({ id: `stap:${s.id}`, titel: `Volgende stap: ${s.stap === 2 && s.vennoot ? STAP2_VENNOOT.titel : STAP_TEKST[s.stap as Stap].titel}`, sub: `${voornaam(s.persoon_naam)} · ${s.titel}`, href: '/admin/personeel?tab=beslissen', label: s.stap === 1 ? teDoen(brusselDag(s.beslist_op), v) : info('Nog te zetten', 'binnenkort'), dringend: s.stap === 1 })
    return uit
  } catch { return null }
}

export type MwNotif = { id: string; kind: string; priority: 'high' | 'med' | 'low'; title: string; date: string | null; href: string }

/** Het belletje: voor zaakvoerders wat op hen wacht (en de melding van een derde gebroken afspraak), voor medewerkers wat over hun werk beslist werd. */
export async function medewerkersMeldingenVoor(admin: Admin, userId: string, isAdmin: boolean): Promise<MwNotif[]> {
  const uit: MwNotif[] = []
  const week = new Date(Date.now() - 7 * 86_400_000).toISOString()
  if (isAdmin) {
    const ik = await wieBenIk(admin, { userId, isAdmin: true, naam: null, email: null })
    const t = await teBeslissen(admin, ik)
    const verlof = t.verlof.filter((x) => x.mag)
    if (verlof.length) uit.push({ id: `verlof:${verlof.map((x) => x.id).sort().join(',').slice(0, 120)}`, kind: 'team', priority: 'med', title: verlof.length === 1 ? `Verlof van ${verlof[0].naam} wacht op jou` : `${verlof.length} verlofaanvragen wachten op jou`, date: verlof[0].created_at.slice(0, 10), href: '/admin/personeel?tab=beslissen' })
    const controles = t.controles.filter((x) => x.mag)
    if (controles.length) uit.push({ id: `controle:${controles.map((x) => x.id).sort().join(',').slice(0, 120)}`, kind: 'team', priority: 'med', title: controles.length === 1 ? `Ter controle: ${controles[0].titel}` : `${controles.length} keer werk ter controle`, date: controles[0].created_at.slice(0, 10), href: '/admin/personeel?tab=beslissen' })
    if (t.voorstellen.length) uit.push({ id: `gebroken:${t.voorstellen.map((x) => x.ref).sort().join(',').slice(0, 160)}`, kind: 'team', priority: 'low', title: t.voorstellen.length === 1 ? `Gebroken afspraak registreren? ${voornaam(t.voorstellen[0].naam)}` : `${t.voorstellen.length} gemiste deadlines om te bekijken`, date: brusselDag(t.voorstellen[0].deadline), href: '/admin/personeel?tab=beslissen' })
    // De derde keer: een melding aan de andere vennoten (niet aan wie de stap zette, niet aan de persoon zelf).
    const derde = await veilig<GebrokenRij>(admin.from('gebroken_afspraken').select('*').eq('stap', 3).gte('stap_gedaan_op', new Date(Date.now() - 14 * 86_400_000).toISOString()))
    for (const g of derde) {
      if (g.persoon_user_id === userId || g.stap_gedaan_door_user_id === userId) continue
      uit.push({ id: `gebroken3:${g.id}`, kind: 'team', priority: 'high', title: `Derde gebroken afspraak van ${voornaam(g.persoon_naam)} in korte tijd: gesprek met twee vennoten`, date: g.stap_gedaan_op?.slice(0, 10) ?? null, href: '/admin/personeel?tab=beslissen' })
    }
    return uit
  }
  const [aanvragen, dossier] = await Promise.all([
    veilig<AanvraagRij>(admin.from('nakijk_aanvragen').select('*').eq('aanvrager_user_id', userId).in('status', ['goedgekeurd', 'teruggestuurd']).gte('beoordeeld_op', week)),
    dossierVanUser(admin, userId).catch(() => null),
  ])
  for (const a of aanvragen) uit.push({ id: `controle:${a.id}:${a.status}`, kind: 'team', priority: a.status === 'teruggestuurd' ? 'high' : 'med', title: a.status === 'goedgekeurd' ? `Goedgekeurd: ${a.titel}. Je kan het nu versturen.` : `Terug van controle: ${a.titel}`, date: a.beoordeeld_op?.slice(0, 10) ?? null, href: a.href ?? '/admin/account' })
  if (dossier) {
    const verlof = await veilig<AfwezigRij>(admin.from('personeel_afwezigheid').select('*').eq('personeel_id', dossier.id).eq('soort', 'verlof').in('status', ['goedgekeurd', 'afgekeurd']).gte('beslist_op', week))
    for (const r of verlof) uit.push({ id: `verlof:${r.id}:${r.status}`, kind: 'team', priority: 'med', title: `${AFWEZIG_STATUS[r.status]}: verlof ${r.van === r.tot ? dagNl(r.van) : `${dagNl(r.van)} tot ${dagNl(r.tot)}`}`, date: r.beslist_op?.slice(0, 10) ?? null, href: '/team/verlof' })
  }
  return uit
}
