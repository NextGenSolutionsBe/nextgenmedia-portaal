import 'server-only'
import type { createAdminSupabaseClient } from '@/lib/supabase/server'
import {
  controleerDeal, verplaatsing, faseLabel, dealWaarde, isFase, DIENSTEN, controleerAudit, leesChecklist, isAuditStap, volgendeBelDatum, isOpvolgFase,
  AUDIT_STAPPEN, type Deal, type TaakKort,
} from '@/lib/ngs/model'
import { leesInstellingen } from '@/lib/instellingen/laden'
import { lijstOfFout, nietTeLezen, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { auditPrijs, type WerkingInstellingen } from '@/lib/werking/instellingen'
import { UITKOMSTEN } from '@/lib/abm'
import { controleerBeslisser, waaromNietNaarFase, controleerBuitenApp, viaLabel } from './verkoop-v3'
import { AlViaContract } from './facturatie'
import type { KlantcontactInstellingen } from '@/lib/werking/verkoop-v3'

/**
 * NextGenSolutions — eigen pipeline (regels in lib/ngs/model.ts). Los van de
 * rest van de app; enkel de opvolgtaken gaan naar ClickUp (via
 * lib/sales/lead-taken-server.ts, lijst van NextGenSolutions).
 */

type Admin = ReturnType<typeof createAdminSupabaseClient>

export class NgsFout extends Error {
  constructor(message: string, public status = 400) { super(message) }
}

const MIST = /ngs_|does not exist|could not find/i
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const vandaagBrussel = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Brussels', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const eur = (n: number) => n.toLocaleString('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
const getal = (v: unknown) => (v === null || v === undefined ? null : Number(v))

function naarDeal(r: Record<string, unknown>): Deal {
  return {
    id: String(r.id), bedrijf: String(r.bedrijf ?? ''), contactpersoon: (r.contactpersoon as string | null) ?? null, email: (r.email as string | null) ?? null,
    telefoon: (r.telefoon as string | null) ?? null, titel: (r.titel as string | null) ?? null, diensten: Array.isArray(r.diensten) ? (r.diensten as string[]) : [],
    fase: isFase(r.fase) ? r.fase : 'afspraak', fase_sinds: String(r.fase_sinds ?? r.created_at), afspraak_op: (r.afspraak_op as string | null) ?? null,
    waarde_eenmalig: getal(r.waarde_eenmalig), waarde_maandelijks: getal(r.waarde_maandelijks), looptijd_maanden: getal(r.looptijd_maanden),
    start_datum: r.start_datum ? String(r.start_datum).slice(0, 10) : null, bron: (r.bron as string | null) ?? null, verantwoordelijke: (r.verantwoordelijke as string | null) ?? null,
    gewonnen_op: r.gewonnen_op ? String(r.gewonnen_op).slice(0, 10) : null, verloren_op: r.verloren_op ? String(r.verloren_op).slice(0, 10) : null,
    verloren_reden: (r.verloren_reden as string | null) ?? null, created_at: String(r.created_at), created_by: (r.created_by as string | null) ?? null,
    client_id: (r.client_id as string | null) ?? null,
    vervolg_op: (r.vervolg_op as string | null) ?? null, vervolg_meeting_id: (r.vervolg_meeting_id as string | null) ?? null,
    processen: getal(r.processen), audit_prijs: getal(r.audit_prijs), audit_contract_id: (r.audit_contract_id as string | null) ?? null,
    audit_buiten_app: r.audit_buiten_app === true, audit_buiten_notitie: (r.audit_buiten_notitie as string | null) ?? null,
    auditdag_op: r.auditdag_op ? String(r.auditdag_op).slice(0, 10) : null, presentatie_op: r.presentatie_op ? String(r.presentatie_op).slice(0, 10) : null,
    audit_checklist: leesChecklist(r.audit_checklist),
    beslist_alleen: typeof r.beslist_alleen === 'boolean' ? r.beslist_alleen : null,
    beslisser_naam: (r.beslisser_naam as string | null) ?? null, beslisser_functie: (r.beslisser_functie as string | null) ?? null,
    gezet_door: (r.gezet_door as string | null) ?? null,
    rapport_afgerond_op: (r.rapport_afgerond_op as string | null) ?? null,
    rapport_getekend_op: (r.rapport_getekend_op as string | null) ?? null, rapport_getekend_door: (r.rapport_getekend_door as string | null) ?? null,
    rapport_getekend_via: (r.rapport_getekend_via as string | null) ?? null, rapport_bestelbon: (r.rapport_bestelbon as string | null) ?? null,
    rapport_geopend_op: (r.rapport_geopend_op as string | null) ?? null,
  }
}

export type Notitie = { id: string; tekst: string; soort: 'notitie' | 'systeem'; door: string | null; created_at: string; uitkomst?: string | null }
/** De eerstvolgende meeting per deal (vervolgafspraak uit de Meeting Inplanner). */
export type Vervolg = { id: string; starts_at: string; titel: string | null }
export type NgsData = { deals: Deal[]; taken: TaakKort[]; ik: string | null; klaar: boolean; vervolg: Record<string, Vervolg>; verkoop: WerkingInstellingen['verkoop']; klantcontact?: KlantcontactInstellingen }

/** Alle deals (niet verwijderd) en de opvolgtaken zoals laatst gekend (voor het bord; live status in het dealvenster). */
export async function laadNgs(admin: Admin, ik: string | null): Promise<NgsData> {
  const sinds = new Date(Date.now() - 12 * 3_600_000).toISOString()
  const [{ data, error }, taken, meetings, inst] = await Promise.all([
    admin.from('ngs_deals').select('*').is('verwijderd_op', null).order('created_at', { ascending: false }).limit(5000),
    admin.from('ngs_deal_taken').select('deal_id, deadline, afgerond_op, clickup_status_type, sync_status').limit(20000),
    admin.from('klant_meetings').select('id, ngs_deal_id, starts_at, titel, status').not('ngs_deal_id', 'is', null).neq('status', 'geannuleerd').gte('starts_at', sinds).order('starts_at', { ascending: true }).limit(2000),
    leesInstellingen(),
  ])
  if (error) { if (MIST.test(error.message)) return { deals: [], taken: [], ik, klaar: false, vervolg: {}, verkoop: inst.werking.verkoop, klantcontact: inst.werking.klantcontact }; throw new Error(error.message) }
  stopBijLeesfout(taken, meetings) // anders staat er "Geen opvolgtaak" of geen vervolgafspraak
  const vervolg: Record<string, Vervolg> = {}
  for (const m of (meetings.data ?? []) as { id: string; ngs_deal_id: string; starts_at: string; titel: string | null }[]) if (!vervolg[m.ngs_deal_id]) vervolg[m.ngs_deal_id] = { id: m.id, starts_at: m.starts_at, titel: m.titel }
  return { deals: ((data ?? []) as Record<string, unknown>[]).map(naarDeal), taken: (taken.data ?? []) as TaakKort[], ik, klaar: true, vervolg, verkoop: inst.werking.verkoop, klantcontact: inst.werking.klantcontact }
}

/** Elke verplaatsing in de geschiedenis (trechter en scorecard). Mislukt het, dan geen fout: de deal zelf is al juist. */
async function faseLog(admin: Admin, dealId: string, van: string | null, naar: string, door: string | null) {
  try { await admin.from('ngs_deal_fases').insert({ deal_id: dealId, van, naar, door }) } catch { /* de tijdlijn heeft het ook */ }
}

async function leesDeal(admin: Admin, id: string): Promise<Deal> {
  if (!UUID.test(id)) throw new NgsFout('Deal niet gevonden.', 404)
  const { data, error: leesFout } = await admin.from('ngs_deals').select('*').eq('id', id).is('verwijderd_op', null).maybeSingle()
  nietTeLezen(leesFout)
  if (!data) throw new NgsFout('Deal niet gevonden.', 404)
  return naarDeal(data as Record<string, unknown>)
}

export async function notities(admin: Admin, dealId: string): Promise<Notitie[]> {
  if (!UUID.test(dealId)) return []
  const r = await admin.from('ngs_deal_notities').select('id, tekst, soort, door, created_at, uitkomst').eq('deal_id', dealId).order('created_at', { ascending: false }).limit(200)
  if (!r.error) return (r.data ?? []) as Notitie[]
  return await lijstOfFout(admin.from('ngs_deal_notities').select('id, tekst, soort, door, created_at').eq('deal_id', dealId).order('created_at', { ascending: false }).limit(200)) as Notitie[]
}

async function systeem(admin: Admin, dealId: string, tekst: string, door: string | null) {
  await admin.from('ngs_deal_notities').insert({ deal_id: dealId, tekst, soort: 'systeem', door })
}

export async function voegNotitieToe(admin: Admin, dealId: string, tekstIn: unknown, door: string | null): Promise<void> {
  await leesDeal(admin, dealId)
  const tekst = String(tekstIn ?? '').trim().slice(0, 5000)
  if (!tekst) throw new NgsFout('Schrijf eerst iets.')
  const { error } = await admin.from('ngs_deal_notities').insert({ deal_id: dealId, tekst, soort: 'notitie', door })
  if (error) throw new Error(error.message)
}

/**
 * Nieuwe klant of deal, in elke fase: standaard Afspraak; Closed Won met de
 * datum (bv. een bestaande klant), Closed Lost met de reden. Zelfde regels als verplaatsen.
 */
export async function maakDeal(admin: Admin, b: Record<string, unknown>, door: string | null): Promise<string> {
  const v = controleerDeal(b)
  if (!v.ok) throw new NgsFout(v.fout)
  const fase = isFase(b.fase) ? b.fase : 'afspraak'
  const p = verplaatsing({ start_datum: v.waarde.start_datum }, fase, { datum: b.datum, reden: b.reden }, vandaagBrussel(), new Date().toISOString())
  if (!p.ok) throw new NgsFout(p.fout)
  // Werking versie 3: in Voorstel of verder enkel met het antwoord op "wie beslist";
  // meteen Closed Won (bv. een bestaande klant) enkel met "getekend buiten de app".
  const extra: Record<string, unknown> = {}
  if (fase === 'voorstel' || fase === 'opvolgen') {
    const bs = controleerBeslisser(b)
    if (!bs.ok) throw new NgsFout(bs.fout)
    Object.assign(extra, bs.waarde)
  } else if (b.beslist_alleen === true || b.beslist_alleen === false) {
    const bs = controleerBeslisser(b)
    if (bs.ok) Object.assign(extra, bs.waarde)
  }
  if (fase === 'won') {
    const ba = controleerBuitenApp((b.rapport ?? {}) as Record<string, unknown>, [])
    if (!ba.ok) throw new NgsFout(ba.fout)
    Object.assign(extra, { rapport_getekend_op: new Date().toISOString(), rapport_getekend_via: ba.waarde.via, rapport_bestelbon: ba.waarde.bestelbon, rapport_getekend_notitie: ba.waarde.notitie, rapport_getekend_door: door })
  }
  let { data, error } = await admin.from('ngs_deals').insert({ ...v.waarde, ...p.patch, ...extra, created_by: door }).select('*').single()
  // Vóór de migratie: zonder de nieuwe kolommen (gezet_door, beslisser, rapport).
  if (error && /column|could not find/i.test(error.message) && !Object.keys(extra).length) {
    const { gezet_door: _g, ...zonder } = v.waarde
    void _g
    ;({ data, error } = await admin.from('ngs_deals').insert({ ...zonder, ...p.patch, created_by: door }).select('*').single())
  }
  if (error) throw new Error(error.message)
  const d = naarDeal(data as Record<string, unknown>)
  const uitleg = d.fase === 'won' ? ` (${eur(dealWaarde(d))}, getekend ${viaLabel(d.rapport_getekend_via)?.toLowerCase() ?? 'buiten de app'})` : d.fase === 'lost' ? `: ${d.verloren_reden}` : ''
  await systeem(admin, d.id, `Toegevoegd in ${faseLabel(fase)}${uitleg}`, door)
  await faseLog(admin, d.id, null, d.fase, door)
  return d.id
}

export async function wijzigDeal(admin: Admin, id: string, b: Record<string, unknown>, door: string | null): Promise<void> {
  const oud = await leesDeal(admin, id)
  const v = controleerDeal(b)
  if (!v.ok) throw new NgsFout(v.fout)
  let { error } = await admin.from('ngs_deals').update({ ...v.waarde, updated_at: new Date().toISOString() }).eq('id', id)
  if (error && /gezet_door|could not find/i.test(error.message)) {
    const { gezet_door: _g, ...zonder } = v.waarde
    void _g
    ;({ error } = await admin.from('ngs_deals').update({ ...zonder, updated_at: new Date().toISOString() }).eq('id', id))
  }
  if (error) throw new Error(error.message)
  if ((v.waarde.gezet_door ?? null) !== (oud.gezet_door ?? null)) await systeem(admin, id, v.waarde.gezet_door ? `Afspraak gezet door ${v.waarde.gezet_door}` : 'Afspraak gezet door: leeg', door)
  const nieuweWaarde = dealWaarde(v.waarde), oudeWaarde = dealWaarde(oud)
  if (nieuweWaarde !== oudeWaarde) await systeem(admin, id, `Waarde aangepast: ${eur(oudeWaarde)} → ${eur(nieuweWaarde)}`, door)
  const gewijzigd = DIENSTEN.filter((d) => v.waarde.diensten.includes(d.key) !== oud.diensten.includes(d.key)).length
  if (gewijzigd) await systeem(admin, id, `Diensten: ${v.waarde.diensten.length ? v.waarde.diensten.map((k) => DIENSTEN.find((d) => d.key === k)?.label ?? k).join(', ') : 'geen'}`, door)
}

/**
 * Naar een andere fase (won met datum, lost met reden), met een regel in de tijdlijn.
 * Nieuwe werking: naar Voorstel met de vervolgafspraak (optioneel, anders een gele
 * waarschuwing op de kaart); naar Audit met processen, prijs, getekend voorstel,
 * auditdag en presentatie (verplicht, prijs uit Instellingen → Werking).
 */
export async function verplaatsDeal(admin: Admin, id: string, b: Record<string, unknown>, door: string | null): Promise<{ deal: Deal; waarschuwing: string | null }> {
  const oud = await leesDeal(admin, id)
  const v = verplaatsing(oud, b.naar, { datum: b.datum, reden: b.reden }, vandaagBrussel(), new Date().toISOString())
  if (!v.ok) throw new NgsFout(v.fout)
  if (v.patch.fase === oud.fase && v.patch.fase !== 'won' && v.patch.fase !== 'lost') return { deal: oud, waarschuwing: null }
  // Werking versie 3: niet naar Voorstel zonder "wie beslist", niet naar Closed Won zonder getekend rapport.
  const blok = waaromNietNaarFase(oud, String(b.naar))
  if (blok) throw new NgsFout(blok, 409)
  const patch: Record<string, unknown> = { ...v.patch }
  let waarschuwing: string | null = null
  let extra = ''
  if (v.patch.fase === 'voorstel' && b.vervolg_op) {
    const t = new Date(String(b.vervolg_op))
    if (Number.isNaN(t.getTime())) throw new NgsFout('De datum van de vervolgafspraak klopt niet.')
    patch.vervolg_op = t.toISOString()
  }
  if (v.patch.fase === 'audit') {
    const w = (await leesInstellingen(true)).werking.verkoop
    const a = controleerAudit(b, { max_processen: w.max_processen, presentatie_max_dagen: w.presentatie_max_dagen, prijs: (n) => auditPrijs(n, w) })
    if (!a.ok) throw new NgsFout(a.fout)
    // De klant: van het getekende contract, of zoals gekozen, of wat al op de deal stond.
    let klant = typeof b.client_id === 'string' && UUID.test(b.client_id) ? b.client_id : oud.client_id ?? null
    if (a.audit.audit_contract_id) {
      const c = rijOfFout(await admin.from('contracts').select('id, client_id, signed_at').eq('id', a.audit.audit_contract_id).maybeSingle())
      if (!c) throw new NgsFout('Dat contract bestaat niet.', 404)
      if (!c.signed_at) throw new NgsFout('Dat contract is nog niet getekend.')
      klant = c.client_id ?? klant
      const { error } = await admin.from('contracts').update({ ngs_deal_id: id }).eq('id', c.id).is('ngs_deal_id', null)
      if (error) throw new Error(error.message)
    }
    if (!klant) throw new NgsFout('Aan welke klant hangt de audit? Kies of maak de klant.')
    Object.assign(patch, a.audit, { client_id: klant, audit_checklist: leesChecklist(oud.audit_checklist) })
    waarschuwing = a.waarschuwing
    extra = ` (${a.audit.processen} ${a.audit.processen === 1 ? 'proces' : 'processen'}, ${eur(a.audit.audit_prijs)}, auditdag ${a.audit.auditdag_op}, presentatie ${a.audit.presentatie_op})`
  }
  let r = await admin.from('ngs_deals').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id).select('*').single()
  // Vóór de migratie: zonder de nieuwe kolommen (enkel als er geen audit nodig is).
  if (r.error && /column|could not find/i.test(r.error.message) && v.patch.fase !== 'audit') r = await admin.from('ngs_deals').update({ ...v.patch, updated_at: new Date().toISOString() }).eq('id', id).select('*').single()
  if (r.error) throw new Error(r.error.message)
  const nieuw = naarDeal(r.data as Record<string, unknown>)
  if (nieuw.fase === 'won') extra = ` (${eur(dealWaarde(nieuw))})`
  if (nieuw.fase === 'lost') extra = `: ${nieuw.verloren_reden}`
  if (nieuw.fase === 'voorstel' && patch.vervolg_op) extra = ` · vervolgafspraak ${new Date(String(patch.vervolg_op)).toLocaleString('nl-BE', { timeZone: 'Europe/Brussels', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`
  await systeem(admin, id, `${faseLabel(oud.fase)} → ${faseLabel(nieuw.fase)}${extra}`, door)
  await faseLog(admin, id, oud.fase, nieuw.fase, door)
  if (nieuw.fase === 'audit') {
    // De audit wordt vooraf gefactureerd (fase 5): bij Te factureren, versturen doet een mens.
    try {
      const { maakAuditFactuur } = await import('./facturatie-server')
      // Lukt het niet, dan meteen nog één keer (de sleutel maakt dat er nooit twee komen).
      await maakAuditFactuur(admin, id, door).catch(() => maakAuditFactuur(admin, id, door))
    } catch (e) {
      const al = e instanceof AlViaContract
      if (!al) console.error('[ngs:auditfactuur]', e)
      waarschuwing = [waarschuwing, al ? e.message : `De auditfactuur kon niet klaargezet worden. Zet de deal terug op ${faseLabel('opvolgen')} en dan weer op ${faseLabel('audit')}, dan maakt de app ze.`].filter(Boolean).join(' ')
    }
  }
  return { deal: nieuw, waarschuwing }
}

/** "Beslist deze persoon alleen?" (Afspraak): ja, of nee met naam en functie van de beslisser. */
export async function zetBeslisser(admin: Admin, id: string, b: Record<string, unknown>, door: string | null): Promise<void> {
  const oud = await leesDeal(admin, id)
  const c = controleerBeslisser(b)
  if (!c.ok) throw new NgsFout(c.fout)
  const { error } = await admin.from('ngs_deals').update({ ...c.waarde, updated_at: new Date().toISOString() }).eq('id', id)
  if (error) throw new Error(/beslist|could not find/i.test(error.message) ? 'Wie beslist bewaren kan pas na de update van de databank.' : error.message)
  const nu = c.waarde.beslist_alleen ? 'beslist alleen' : `beslist mee: ${c.waarde.beslisser_naam} (${c.waarde.beslisser_functie})`
  const was = oud.beslist_alleen === null || oud.beslist_alleen === undefined ? null : oud.beslist_alleen ? 'beslist alleen' : `beslist mee: ${oud.beslisser_naam} (${oud.beslisser_functie})`
  if (nu !== was) await systeem(admin, id, `Wie beslist: ${oud.contactpersoon ? `${oud.contactpersoon} ` : ''}${nu}`, door)
}

/** Vervolgafspraak met de hand (bv. al elders vastgelegd); leeg = weghalen. */
export async function zetVervolg(admin: Admin, id: string, waarde: unknown, door: string | null): Promise<void> {
  await leesDeal(admin, id)
  let op: string | null = null
  if (waarde) { const t = new Date(String(waarde)); if (Number.isNaN(t.getTime())) throw new NgsFout('De datum klopt niet.'); op = t.toISOString() }
  const { error } = await admin.from('ngs_deals').update({ vervolg_op: op, updated_at: new Date().toISOString() }).eq('id', id)
  if (error) throw new Error(error.message)
  await systeem(admin, id, op ? `Vervolgafspraak: ${new Date(op).toLocaleString('nl-BE', { timeZone: 'Europe/Brussels', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'Vervolgafspraak weggehaald', door)
}

/**
 * Belpoging gelogd (Opvolgen voorstel of Opvolgen rapport): een notitie met de
 * uitkomst. Geeft het voorstel voor de volgende opvolging terug (standaard 7
 * dagen later, Instellingen → Werking); de taak zelf maakt de mens.
 */
export async function belpoging(admin: Admin, id: string, b: Record<string, unknown>, door: string | null): Promise<{ voorstel: string }> {
  const d = await leesDeal(admin, id)
  const uitkomst = UITKOMSTEN.some((u) => u.key === b.uitkomst) ? String(b.uitkomst) : null
  if (!uitkomst) throw new NgsFout('Hoe ging het gesprek?')
  const tekst = String(b.tekst ?? '').trim().slice(0, 5000)
  const label = UITKOMSTEN.find((u) => u.key === uitkomst)!.label
  let r = await admin.from('ngs_deal_notities').insert({ deal_id: id, tekst: tekst || label, soort: 'notitie', door, uitkomst })
  if (r.error && /uitkomst/.test(r.error.message)) r = await admin.from('ngs_deal_notities').insert({ deal_id: id, tekst: `${label}${tekst ? `: ${tekst}` : ''}`, soort: 'notitie', door })
  if (r.error) throw new Error(r.error.message)
  const w = (await leesInstellingen()).werking.verkoop
  void isOpvolgFase(d.fase)
  return { voorstel: volgendeBelDatum(vandaagBrussel(), w.opvolg_dagen) }
}

/** Een stap van de audit afvinken (of weer open). */
export async function auditStap(admin: Admin, id: string, stap: unknown, aan: unknown, door: string | null): Promise<void> {
  const d = await leesDeal(admin, id)
  if (!isAuditStap(stap)) throw new NgsFout('Onbekende stap.')
  const lijst = { ...leesChecklist(d.audit_checklist), [stap]: aan === true ? new Date().toISOString() : null }
  const { error } = await admin.from('ngs_deals').update({ audit_checklist: lijst, updated_at: new Date().toISOString() }).eq('id', id)
  if (error) throw new Error(error.message)
  const titel = AUDIT_STAPPEN.find((s) => s.key === stap)!.titel
  await systeem(admin, id, `${aan === true ? 'Afgevinkt' : 'Weer open'}: ${titel}`, door)
}

type DealContract = { id: string; title: string | null; signed_at: string | null; bedrijf: string | null; created_by: string | null }

/** De contracten van de klant van de deal, om het getekende voorstel te kiezen. `zichtbaar` = wat deze gebruiker ook mag kiezen. */
export async function contractenVoorDeal(admin: Admin, id: string, zichtbaar: (c: DealContract) => boolean): Promise<{ id: string; titel: string; getekend: string | null; bedrijf: string | null }[]> {
  const d = await leesDeal(admin, id)
  const of = [`ngs_deal_id.eq.${id}`]
  if (d.client_id) of.push(`client_id.eq.${d.client_id}`)
  const { data, error } = await admin.from('contracts').select('id, title, signed_at, bedrijf, created_by, created_at').or(of.join(',')).order('created_at', { ascending: false }).limit(50)
  if (error) throw new Error(error.message)
  return ((data ?? []) as DealContract[]).filter(zichtbaar).map((c) => ({ id: c.id, titel: c.title ?? 'Contract', getekend: c.signed_at, bedrijf: c.bedrijf }))
}

/** Verwijderen = uit de pipeline en de cijfers (de rij blijft bewaard, voor de zekerheid). */
export async function verwijderDeal(admin: Admin, id: string, door: string | null): Promise<void> {
  await leesDeal(admin, id)
  const { error } = await admin.from('ngs_deals').update({ verwijderd_op: new Date().toISOString(), verwijderd_door: door }).eq('id', id)
  if (error) throw new Error(error.message)
}
