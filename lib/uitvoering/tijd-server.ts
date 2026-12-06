import 'server-only'
import { revalidatePath } from 'next/cache'
import type { createAdminSupabaseClient } from '@/lib/supabase/server'
import { inclFromExcl } from '@/lib/invoices'
import { leesInstellingen } from '@/lib/instellingen/laden'
import { betaaltermijnVan } from '@/lib/bedrijven/betaaltermijn-server'
import { vervaldag } from '@/lib/ngs/facturatie'
import { kostTotaal } from '@/lib/financieel/fase7'
import { normaliseerTarief, uurOpbouw, rond2 } from '@/lib/personeel/kost'
import {
  controleerHandUren, dagInBrussel, minutenBijStoppen, leesBedrag, staatOpProject, isFacturatieSoort, rendabiliteit, projectwaardeVan,
  factuurStand, urenPlan, urenSleutel, urenRegelTekst, factuurDatumVoor, maandNaam, duurTekst, MAX_MINUTEN, kostOp, timerGeld, leesNotitie,
  type Uurkost, type Rendabiliteit, type FacturatieSoort, type UurFactuur, type FactuurStand, type TimerGeld,
} from './tijd'
import { UitvoeringFout } from './server'
import { lopendeMinuten } from './tijd'
import { urenWerkmap, type Periode, type ExportRegel } from './uren-export'
import type { Werkmap } from '@/lib/excel/spec'

/**
 * Tijd en rendabiliteit per project (4 dec 2026), regels in tijd.ts.
 *
 * Wat er nooit gebeurt: een factuur verwijderen, een verstuurde factuur aanpassen
 * of een factuur die iemand met de hand wijzigde overschrijven. De app werkt enkel
 * het maanditem met uren bij dat ze zelf maakte, zolang het bij Te factureren staat
 * en het bedrag nog is wat de app schreef. Uren weghalen zet `verwijderd_op`.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = ReturnType<typeof createAdminSupabaseClient> | { from: (t: string) => any }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const nu = () => new Date().toISOString()
const vandaag = () => dagInBrussel(Date.now())
const eur = (n: number) => n.toLocaleString('nl-BE', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2 })

/** Wie iets doet: het account, met de naam uit de shell en of het een zaakvoerder is. */
export type Ik = { userId: string; email: string | null; naam: string | null; zaakvoerder: boolean }

export type TijdKaart = {
  id: string; titel: string; klant_naam: string | null; bedrijf: string; client_id: string | null; contract_id: string | null; opdracht_id: string | null
  wie: string[] | null; facturatie_soort: FacturatieSoort; uurtarief: number | null; projectwaarde: number | null
}
type UrenDb = {
  id: string; kaart_id: string; user_id: string | null; personeel_id: string | null; wie_naam: string; datum: string; start_op: string | null; eind_op: string | null
  minuten: number | null; notitie: string | null; factureerbaar: boolean; bron: 'timer' | 'hand'; factuur_id: string | null; created_at: string
}
export type UrenRegel = Omit<UrenDb, 'kaart_id' | 'user_id' | 'personeel_id'> & { mijn: boolean; opFactuur: 'open' | 'verstuurd' | null }

const KAART = 'id, titel, klant_naam, bedrijf, client_id, contract_id, opdracht_id, wie, facturatie_soort, uurtarief, projectwaarde'
const UREN = 'id, kaart_id, user_id, personeel_id, wie_naam, datum, start_op, eind_op, minuten, notitie, factureerbaar, bron, factuur_id, created_at'

async function kaartVan(admin: Admin, id: string): Promise<TijdKaart> {
  if (!UUID.test(id)) throw new UitvoeringFout('Onbekend project.', 404)
  const { data, error } = await admin.from('uitvoering_kaarten').select(KAART).eq('id', id).maybeSingle()
  if (error) throw new UitvoeringFout(/facturatie_soort|uurtarief|projectwaarde/.test(error.message) ? 'De databank is nog niet klaar voor de uren.' : error.message, 500)
  if (!data) throw new UitvoeringFout('Dit project bestaat niet (meer).', 404)
  const k = data as TijdKaart
  return { ...k, uurtarief: k.uurtarief === null ? null : Number(k.uurtarief), projectwaarde: k.projectwaarde === null ? null : Number(k.projectwaarde), facturatie_soort: isFacturatieSoort(k.facturatie_soort) ? k.facturatie_soort : 'vast' }
}

/** Mag deze persoon uren schrijven op dit project? Zaakvoerders altijd, anderen als ze erop staan. */
export function magLoggen(k: Pick<TijdKaart, 'wie'>, ik: Ik): boolean {
  return ik.zaakvoerder || staatOpProject(k.wie, ik.naam)
}

/** De persoon in Personeel achter een account: eerst op het account, dan op e-mail, dan op een unieke voornaam. */
export async function personeelVan(admin: Admin, ik: Ik): Promise<{ id: string; naam: string } | null> {
  const { data } = await admin.from('personeel').select('id, voornaam, achternaam, email, auth_user_id, actief').limit(500)
  const rijen = (data ?? []) as { id: string; voornaam: string | null; achternaam: string | null; email: string | null; auth_user_id: string | null; actief: boolean | null }[]
  const naam = (p: (typeof rijen)[number]) => [p.voornaam, p.achternaam].filter(Boolean).join(' ').trim() || 'Iemand'
  const opAccount = rijen.find((p) => p.auth_user_id === ik.userId)
  if (opAccount) return { id: opAccount.id, naam: naam(opAccount) }
  const mail = (ik.email ?? '').trim().toLowerCase()
  const opMail = mail ? rijen.find((p) => (p.email ?? '').trim().toLowerCase() === mail) : null
  if (opMail) return { id: opMail.id, naam: naam(opMail) }
  const voornaam = (ik.naam ?? '').trim().split(/\s+/)[0]?.toLowerCase()
  const opNaam = voornaam ? rijen.filter((p) => p.actief !== false && (p.voornaam ?? '').trim().toLowerCase() === voornaam) : []
  return opNaam.length === 1 ? { id: opNaam[0].id, naam: naam(opNaam[0]) } : null
}

// ── Timer en uren ────────────────────────────────────────────────────────────

/** Mijn lopende timer (op welk project ook), of null. */
export async function mijnTimer(admin: Admin, userId: string): Promise<{ id: string; kaart_id: string; start_op: string; notitie: string | null; titel: string; bedrijf: string } | null> {
  const { data, error } = await admin.from('project_uren').select('id, kaart_id, start_op, notitie').eq('user_id', userId).is('eind_op', null).not('start_op', 'is', null).is('verwijderd_op', null).limit(1)
  if (error) return null
  const r = ((data ?? []) as { id: string; kaart_id: string; start_op: string; notitie: string | null }[])[0]
  if (!r) return null
  const { data: k } = await admin.from('uitvoering_kaarten').select('titel, klant_naam, bedrijf').eq('id', r.kaart_id).maybeSingle()
  const kk = k as { titel: string; klant_naam: string | null; bedrijf: string } | null
  return { ...r, titel: kk ? (kk.klant_naam || kk.titel) : 'Project', bedrijf: kk?.bedrijf ?? 'nextgensolutions' }
}

/**
 * Wat de lopende timer per uur waard is, voor de losse timer (4 dec 2026). Enkel
 * voor zaakvoerders (de route vraagt het niet voor anderen): per uur met een
 * uurtarief = opbrengst, anders de kost van wie werkt uit Personeel.
 */
export async function geldVoorTimer(admin: Admin, timerId: string, kaartId: string): Promise<TimerGeld | null> {
  try {
    const [kaartR, rijR] = await Promise.all([
      admin.from('uitvoering_kaarten').select('facturatie_soort, uurtarief').eq('id', kaartId).maybeSingle(),
      admin.from('project_uren').select('personeel_id').eq('id', timerId).maybeSingle(),
    ])
    const k = kaartR.data as { facturatie_soort: string | null; uurtarief: number | string | null } | null
    if (!k) return null
    const pid = (rijR.data as { personeel_id: string | null } | null)?.personeel_id ?? null
    const kost = pid ? kostOp((await kostenVan(admin, [pid])).get(pid) ?? [], vandaag()) : null
    return timerGeld({ facturatie_soort: isFacturatieSoort(k.facturatie_soort) ? k.facturatie_soort : 'vast', uurtarief: k.uurtarief === null ? null : Number(k.uurtarief) }, kost)
  } catch { return null }
}

async function stopRij(admin: Admin, r: { id: string; kaart_id: string; start_op: string }, minuten?: number, notitie?: string | null): Promise<number> {
  const m = minuten ?? minutenBijStoppen(r.start_op)
  // Een notitie bij het stoppen ("wat heb je gedaan?"); leeg laat wat er al stond staan.
  const { error } = await admin.from('project_uren').update({ eind_op: nu(), minuten: Math.min(MAX_MINUTEN, Math.max(1, m)), ...(notitie ? { notitie } : {}), updated_at: nu() }).eq('id', r.id).is('eind_op', null)
  if (error) throw new Error(error.message)
  return m
}

/**
 * Timer starten op een project. Loopt er al een (op een ander project), dan stopt
 * die eerst: iemand werkt maar aan één ding tegelijk.
 */
export async function startTimer(admin: Admin, kaartId: string, ik: Ik): Promise<{ gestopt: { titel: string; minuten: number } | null }> {
  const k = await kaartVan(admin, kaartId)
  if (!magLoggen(k, ik)) throw new UitvoeringFout('Je staat niet op dit project. Vraag om bij "Wie werkt eraan" gezet te worden.', 403)
  const lopend = await mijnTimer(admin, ik.userId)
  let gestopt: { titel: string; minuten: number } | null = null
  if (lopend) {
    if (lopend.kaart_id === kaartId) return { gestopt: null }
    const m = await stopRij(admin, lopend)
    gestopt = { titel: lopend.titel, minuten: m }
    await naUrenWijziging(admin, lopend.kaart_id, ik.naam)
  }
  const p = await personeelVan(admin, ik)
  const { error } = await admin.from('project_uren').insert({
    kaart_id: kaartId, user_id: ik.userId, personeel_id: p?.id ?? null, wie_naam: p?.naam ?? ik.naam ?? 'Iemand',
    datum: vandaag(), start_op: nu(), bron: 'timer', factureerbaar: true,
  })
  if (error) {
    if (/duplicate|unique/i.test(error.message)) throw new UitvoeringFout('Er loopt al een timer. Herlaad de pagina.', 409)
    throw new Error(error.message)
  }
  return { gestopt }
}

/** Mijn lopende timer stoppen. `minuten` = zelf aangepast (bv. de timer liep de hele nacht). */
export async function stopTimer(admin: Admin, ik: Ik, minuten?: unknown, notitie?: unknown): Promise<{ kaart_id: string; minuten: number } | null> {
  const lopend = await mijnTimer(admin, ik.userId)
  if (!lopend) return null
  let m: number | undefined
  if (minuten !== undefined && minuten !== null && minuten !== '') {
    const n = Math.round(Number(minuten))
    if (!Number.isFinite(n) || n < 1 || n > MAX_MINUTEN) throw new UitvoeringFout('Tussen 1 minuut en 24 uur.')
    m = n
  }
  const uit = await stopRij(admin, lopend, m, leesNotitie(notitie))
  await naUrenWijziging(admin, lopend.kaart_id, ik.naam)
  return { kaart_id: lopend.kaart_id, minuten: uit }
}

/** Uren met de hand (bv. achteraf, of als je de timer vergat). */
export async function handUren(admin: Admin, kaartId: string, b: Record<string, unknown>, ik: Ik): Promise<string> {
  const k = await kaartVan(admin, kaartId)
  if (!magLoggen(k, ik)) throw new UitvoeringFout('Je staat niet op dit project. Vraag om bij "Wie werkt eraan" gezet te worden.', 403)
  const c = controleerHandUren(b, vandaag())
  if (!c.ok) throw new UitvoeringFout(c.fout)
  const p = await personeelVan(admin, ik)
  const { data, error } = await admin.from('project_uren').insert({
    kaart_id: kaartId, user_id: ik.userId, personeel_id: p?.id ?? null, wie_naam: p?.naam ?? ik.naam ?? 'Iemand',
    datum: c.datum, minuten: c.minuten, notitie: c.notitie, factureerbaar: c.factureerbaar, bron: 'hand',
  }).select('id').single()
  if (error) throw new Error(error.message)
  await naUrenWijziging(admin, kaartId, ik.naam)
  return (data as { id: string }).id
}

async function urenRij(admin: Admin, id: string): Promise<UrenDb> {
  if (!UUID.test(id)) throw new UitvoeringFout('Onbekende regel.', 404)
  const { data } = await admin.from('project_uren').select(UREN).eq('id', id).is('verwijderd_op', null).maybeSingle()
  if (!data) throw new UitvoeringFout('Deze uren bestaan niet (meer).', 404)
  return data as UrenDb
}

/** Staan deze uren op een factuur die al verstuurd is? Dan liggen ze vast. */
async function opVerstuurdeFactuur(admin: Admin, factuurId: string | null): Promise<boolean> {
  if (!factuurId) return false
  const { data } = await admin.from('invoices').select('status, cancelled_at').eq('id', factuurId).maybeSingle()
  const f = data as { status: string; cancelled_at: string | null } | null
  return !!f && !f.cancelled_at && factuurStand(f.status) === 'gefactureerd'
}

/** Eigen uren aanpassen (zaakvoerders: alle). Niet als ze op een verstuurde factuur staan. */
export async function wijzigUren(admin: Admin, id: string, b: Record<string, unknown>, ik: Ik): Promise<void> {
  const r = await urenRij(admin, id)
  if (r.user_id !== ik.userId && !ik.zaakvoerder) throw new UitvoeringFout('Je past enkel je eigen uren aan.', 403)
  const patch: Record<string, unknown> = {}
  if ('notitie' in b) patch.notitie = leesNotitie(b.notitie)
  const tijdAnders = 'datum' in b || 'duur' in b || 'factureerbaar' in b
  if (tijdAnders) {
    if (!r.eind_op && r.bron === 'timer' && r.minuten === null) throw new UitvoeringFout('Deze timer loopt nog. Stop hem eerst.', 409)
    if (await opVerstuurdeFactuur(admin, r.factuur_id)) throw new UitvoeringFout('Deze uren staan op een verstuurde factuur en liggen vast.', 409)
    const c = controleerHandUren({ datum: b.datum ?? r.datum, duur: b.duur ?? `${r.minuten ?? 0}min`, factureerbaar: 'factureerbaar' in b ? b.factureerbaar : r.factureerbaar }, vandaag())
    if (!c.ok) throw new UitvoeringFout(c.fout)
    Object.assign(patch, { datum: c.datum, minuten: c.minuten, factureerbaar: c.factureerbaar })
  }
  if (!Object.keys(patch).length) return
  const { error } = await admin.from('project_uren').update({ ...patch, updated_at: nu() }).eq('id', id)
  if (error) throw new Error(error.message)
  if (tijdAnders) await naUrenWijziging(admin, r.kaart_id, ik.naam)
}

/** Uren weghalen (de regel blijft bewaard met `verwijderd_op`). */
export async function haalUrenWeg(admin: Admin, id: string, ik: Ik): Promise<void> {
  const r = await urenRij(admin, id)
  if (r.user_id !== ik.userId && !ik.zaakvoerder) throw new UitvoeringFout('Je haalt enkel je eigen uren weg.', 403)
  if (await opVerstuurdeFactuur(admin, r.factuur_id)) throw new UitvoeringFout('Deze uren staan op een verstuurde factuur en liggen vast.', 409)
  const { error } = await admin.from('project_uren').update({ verwijderd_op: nu(), updated_at: nu() }).eq('id', id)
  if (error) throw new Error(error.message)
  await naUrenWijziging(admin, r.kaart_id, ik.naam)
}

/** Na elke wijziging aan de uren: een uurproject werkt zijn maanditem bij. Stil bij een fout. */
async function naUrenWijziging(admin: Admin, kaartId: string, door: string | null): Promise<void> {
  try {
    const k = await kaartVan(admin, kaartId)
    if (k.facturatie_soort === 'uren') await syncUrenFacturen(admin, kaartId, door)
  } catch (e) { console.warn('[projecten-tijd] maanditem bijwerken:', e instanceof Error ? e.message : e) }
}

// ── Facturatie van het project (enkel zaakvoerders) ──────────────────────────

/** Vaste waarde of per uur, het uurtarief en een eigen projectwaarde. */
export async function zetFacturatie(admin: Admin, kaartId: string, b: Record<string, unknown>, door: string | null): Promise<void> {
  const k = await kaartVan(admin, kaartId)
  const patch: Record<string, unknown> = {}
  const regels: string[] = []
  if ('soort' in b) {
    if (!isFacturatieSoort(b.soort)) throw new UitvoeringFout('Kies vaste projectwaarde of per uur.')
    if (b.soort !== k.facturatie_soort) { patch.facturatie_soort = b.soort; regels.push(b.soort === 'uren' ? 'Gefactureerd per uur' : 'Vaste projectwaarde') }
  }
  if ('uurtarief' in b) {
    const t = leesBedrag(b.uurtarief, 10_000)
    if (t === undefined) throw new UitvoeringFout('Dat uurtarief klopt niet.')
    if (t !== k.uurtarief) { patch.uurtarief = t; regels.push(t ? `Uurtarief ${eur(t)}` : 'Geen uurtarief meer') }
  }
  if ('projectwaarde' in b) {
    const w = leesBedrag(b.projectwaarde)
    if (w === undefined) throw new UitvoeringFout('Die projectwaarde klopt niet.')
    if (w !== k.projectwaarde) { patch.projectwaarde = w; regels.push(w ? `Projectwaarde ${eur(w)}` : 'Projectwaarde uit het contract of de Pipeline') }
  }
  if (!Object.keys(patch).length) return
  const { error } = await admin.from('uitvoering_kaarten').update({ ...patch, updated_at: nu() }).eq('id', kaartId)
  if (error) throw new Error(error.message)
  await admin.from('uitvoering_notities').insert({ kaart_id: kaartId, tekst: regels.join(' · '), soort: 'systeem', auteur_naam: door }).then(() => null, () => null)
  const nieuw = await kaartVan(admin, kaartId)
  if (nieuw.facturatie_soort === 'uren') await syncUrenFacturen(admin, kaartId, door)
}

/**
 * De kost per uur per persoon komt uit het tarief in Personeel (tabblad Tarief):
 * het all-in uurtarief met lasten, per versie vanaf haar geldigheidsdatum. Eén plek,
 * dus geen tweede lijst met kosten hier.
 */
export async function kostenVan(admin: Admin, personeelIds?: string[]): Promise<Map<string, Uurkost[]>> {
  const m = new Map<string, Uurkost[]>()
  if (personeelIds && !personeelIds.length) return m
  let q = admin.from('personeel_tarieven').select('*').limit(5000)
  if (personeelIds) q = q.in('personeel_id', personeelIds)
  const { data, error } = await q
  if (error) return m
  for (const r of (data ?? []) as Record<string, unknown>[]) {
    const t = normaliseerTarief(r)
    const pid = String(r.personeel_id ?? '')
    if (!pid) continue
    m.set(pid, [...(m.get(pid) ?? []), { personeel_id: pid, kost_per_uur: rond2(uurOpbouw(t).totaal), vanaf: t.geldig_vanaf || null, created_at: String(r.created_at ?? '') }])
  }
  return m
}

// ── Facturen bij een project ─────────────────────────────────────────────────

export type ProjectFactuurRij = {
  id: string; titel: string; datum: string | null; bedrag: number; stand: FactuurStand; nummer: string | null
  bron: 'contract' | 'deal' | 'uren' | 'hand'
}
type FactuurDb = { id: string; description: string | null; invoice_date: string | null; amount_excl: number | null; status: string; cancelled_at: string | null; credited_at: string | null; kind: string | null; extern_factuurnummer: string | null; voorstel_sleutel: string | null; client_id: string | null; contract_id: string | null }
const FACTUUR = 'id, description, invoice_date, amount_excl, status, cancelled_at, credited_at, kind, extern_factuurnummer, voorstel_sleutel, client_id, contract_id'
const telt = (f: FactuurDb) => !f.cancelled_at && !f.credited_at && !String(f.kind ?? '').startsWith('setter') && f.kind !== 'wam' && factuurStand(f.status) !== null

type Pipeline = { client_id: string | null; contract_id: string | null; ngs_deal_id: string | null; ngs_waarde: number | null; bedrag_excl: number | null }
async function pipelineVan(admin: Admin, k: TijdKaart): Promise<Pipeline | null> {
  if (!k.opdracht_id) return null
  const { data } = await admin.from('opdrachten').select('client_id, contract_id, ngs_deal_id, ngs_waarde, bedrag_excl').eq('id', k.opdracht_id).maybeSingle()
  return (data as Pipeline | null) ?? null
}

/**
 * Alle facturen van een project: vanzelf via het contract (van de kaart of de
 * Pipeline), via de deal (audit, workflows), de maanditems met uren, plus wat met
 * de hand gekoppeld is; min wat met de hand losgemaakt werd.
 */
export async function facturenVan(admin: Admin, k: TijdKaart, p?: Pipeline | null): Promise<{ facturen: ProjectFactuurRij[]; links: Map<string, { soort: string; maand: string | null; geschreven_bedrag: number | null }> }> {
  const pipe = p === undefined ? await pipelineVan(admin, k) : p
  const contracten = [...new Set([k.contract_id, pipe?.contract_id].filter((x): x is string => !!x))]
  const [linksR, opContract, opSleutel, deal, workflows] = await Promise.all([
    admin.from('project_facturen').select('invoice_id, soort, maand, geschreven_bedrag').eq('kaart_id', k.id),
    contracten.length ? admin.from('invoices').select(FACTUUR).in('contract_id', contracten).limit(500) : Promise.resolve({ data: [] }),
    admin.from('invoices').select(FACTUUR).like('voorstel_sleutel', `uren:${k.id}:%`).limit(200),
    pipe?.ngs_deal_id ? admin.from('ngs_deals').select('audit_factuur_id').eq('id', pipe.ngs_deal_id).maybeSingle() : Promise.resolve({ data: null }),
    pipe?.ngs_deal_id ? admin.from('ngs_workflows').select('factuur_id').eq('deal_id', pipe.ngs_deal_id).not('factuur_id', 'is', null) : Promise.resolve({ data: [] }),
  ])
  const links = new Map(((linksR.error ? [] : linksR.data ?? []) as { invoice_id: string; soort: string; maand: string | null; geschreven_bedrag: number | null }[])
    .map((l) => [l.invoice_id, { soort: l.soort, maand: l.maand, geschreven_bedrag: l.geschreven_bedrag === null ? null : Number(l.geschreven_bedrag) }]))
  const bron = new Map<string, ProjectFactuurRij['bron']>()
  for (const f of (opContract.data ?? []) as FactuurDb[]) bron.set(f.id, 'contract')
  const dealIds = [(deal.data as { audit_factuur_id?: string | null } | null)?.audit_factuur_id, ...((workflows.data ?? []) as { factuur_id: string }[]).map((w) => w.factuur_id)].filter((x): x is string => !!x)
  for (const id of dealIds) if (!bron.has(id)) bron.set(id, 'deal')
  for (const f of (opSleutel.data ?? []) as FactuurDb[]) bron.set(f.id, 'uren')
  for (const [id, l] of links) if (l.soort === 'hand' && !bron.has(id)) bron.set(id, 'hand')
  for (const [id, l] of links) if (l.soort === 'uit' && bron.get(id) !== 'uren') bron.delete(id)
  const nogTeLezen = [...bron.keys()].filter((id) => ![...((opContract.data ?? []) as FactuurDb[]), ...((opSleutel.data ?? []) as FactuurDb[])].some((f) => f.id === id))
  const extra = nogTeLezen.length ? ((await admin.from('invoices').select(FACTUUR).in('id', nogTeLezen)).data ?? []) as FactuurDb[] : []
  const alle = new Map<string, FactuurDb>()
  for (const f of [...((opContract.data ?? []) as FactuurDb[]), ...((opSleutel.data ?? []) as FactuurDb[]), ...extra]) alle.set(f.id, f)
  const facturen: ProjectFactuurRij[] = []
  for (const [id, b] of bron) {
    const f = alle.get(id)
    if (!f || !telt(f)) continue
    facturen.push({ id, titel: f.description || 'Factuur', datum: f.invoice_date, bedrag: Number(f.amount_excl) || 0, stand: factuurStand(f.status)!, nummer: f.extern_factuurnummer, bron: b })
  }
  facturen.sort((a, b) => (a.datum ?? '').localeCompare(b.datum ?? ''))
  return { facturen, links }
}

/** Een factuur van dezelfde klant bij dit project zetten, of er een weghalen (de factuur zelf blijft altijd). */
export async function koppelFactuur(admin: Admin, kaartId: string, invoiceId: unknown, aan: boolean, door: string | null): Promise<void> {
  if (typeof invoiceId !== 'string' || !UUID.test(invoiceId)) throw new UitvoeringFout('Onbekende factuur.', 404)
  const k = await kaartVan(admin, kaartId)
  const { data: f } = await admin.from('invoices').select('id, voorstel_sleutel, description').eq('id', invoiceId).maybeSingle()
  const fr = f as { id: string; voorstel_sleutel: string | null; description: string | null } | null
  if (!fr) throw new UitvoeringFout('Die factuur bestaat niet.', 404)
  if (!aan && fr.voorstel_sleutel?.startsWith(`uren:${k.id}:`)) throw new UitvoeringFout('Dit is het maanditem met de uren van dit project; dat blijft erbij.', 409)
  const { error } = await admin.from('project_facturen').upsert({ kaart_id: k.id, invoice_id: invoiceId, soort: aan ? 'hand' : 'uit', door }, { onConflict: 'kaart_id,invoice_id' })
  if (error) throw new Error(error.message)
  await admin.from('uitvoering_notities').insert({ kaart_id: k.id, tekst: `${aan ? 'Factuur gekoppeld' : 'Factuur losgemaakt'}: ${fr.description ?? 'factuur'}`, soort: 'systeem', auteur_naam: door }).then(() => null, () => null)
}

/** Facturen van de klant die nog niet bij dit project staan (om te koppelen). */
async function kandidaten(admin: Admin, clientId: string | null, al: Set<string>): Promise<ProjectFactuurRij[]> {
  if (!clientId) return []
  const { data } = await admin.from('invoices').select(FACTUUR).eq('client_id', clientId).order('invoice_date', { ascending: false }).limit(100)
  return ((data ?? []) as FactuurDb[]).filter((f) => telt(f) && !al.has(f.id))
    .map((f) => ({ id: f.id, titel: f.description || 'Factuur', datum: f.invoice_date, bedrag: Number(f.amount_excl) || 0, stand: factuurStand(f.status)!, nummer: f.extern_factuurnummer, bron: 'hand' as const }))
}

// ── Maanditems met uren ──────────────────────────────────────────────────────

/**
 * Een uurproject: de factureerbare uren elke maand als item bij Te factureren.
 * Één item per maand (sleutel uren:<kaart>:<maand>), gedateerd op de eerste van
 * de maand erna. Bijwerken enkel zolang het item bij Te factureren staat en het
 * bedrag nog is wat de app schreef; verstuurd of met de hand aangepast = de app
 * blijft eraf en nagekomen uren gaan naar het volgende open item.
 */
export async function syncUrenFacturen(admin: Admin, kaartId: string, door: string | null): Promise<{ ok: boolean; reden?: string; items: number; zonderItem: number }> {
  const k = await kaartVan(admin, kaartId)
  if (k.facturatie_soort !== 'uren') return { ok: false, reden: 'Dit project heeft een vaste projectwaarde.', items: 0, zonderItem: 0 }
  if (!k.uurtarief || k.uurtarief <= 0) return { ok: false, reden: 'Geef eerst een uurtarief.', items: 0, zonderItem: 0 }
  const pipe = await pipelineVan(admin, k)
  const clientId = k.client_id ?? pipe?.client_id ?? null
  if (!clientId) return { ok: false, reden: 'Dit project heeft nog geen klant. Zet de klant op de kaart in de Pipeline.', items: 0, zonderItem: 0 }

  const [urenR, itemsR, linksR] = await Promise.all([
    admin.from('project_uren').select('id, datum, minuten, factuur_id, factureerbaar, eind_op, bron').eq('kaart_id', k.id).is('verwijderd_op', null).limit(5000),
    admin.from('invoices').select('id, voorstel_sleutel, status, cancelled_at, amount_excl').like('voorstel_sleutel', `uren:${k.id}:%`).limit(200),
    admin.from('project_facturen').select('invoice_id, geschreven_bedrag').eq('kaart_id', k.id).eq('soort', 'uren'),
  ])
  const geschreven = new Map(((linksR.data ?? []) as { invoice_id: string; geschreven_bedrag: number | null }[]).map((l) => [l.invoice_id, l.geschreven_bedrag === null ? null : Number(l.geschreven_bedrag)]))
  const bestaand = ((itemsR.data ?? []) as { id: string; voorstel_sleutel: string; status: string; cancelled_at: string | null; amount_excl: number | null }[])
    .filter((f) => !f.cancelled_at && f.status !== 'geannuleerd' && f.status !== 'gecrediteerd')
  const facturen: UurFactuur[] = bestaand.map((f) => {
    const maand = f.voorstel_sleutel.split(':')[2] ?? ''
    const g = geschreven.get(f.id)
    // Enkel open als de app het bedrag zo schreef (anders heeft iemand het met de hand aangepast).
    const open = f.status === 'te_versturen' && g !== undefined && g !== null && Math.abs((Number(f.amount_excl) || 0) - g) < 0.005
    return { id: f.id, maand, open }
  })
  type Rij = { id: string; datum: string; minuten: number | null; factuur_id: string | null; factureerbaar: boolean; eind_op: string | null; bron: string }
  const alle = (urenR.data ?? []) as Rij[]
  const klaar = alle.filter((u) => u.factureerbaar && (u.minuten ?? 0) > 0 && (u.bron === 'hand' || !!u.eind_op))
  const plan = urenPlan({ uren: klaar.map((u) => ({ id: u.id, datum: u.datum, minuten: u.minuten ?? 0, factuur_id: u.factuur_id })), facturen, uurtarief: k.uurtarief, huidigeMaand: vandaag().slice(0, 7) })

  const inst = await leesInstellingen()
  const btw = inst.facturatie.standaard_btw_pct
  const project = k.klant_naam && k.titel && k.klant_naam !== k.titel ? `${k.klant_naam} (${k.titel})` : (k.klant_naam || k.titel)
  const perMaand = new Map(facturen.map((f) => [f.maand, f]))
  const factuurVanUren = new Map<string, string>()
  let nieuw = 0
  for (const it of plan.items) {
    const regels = it.regels.map((r, i) => ({ ...urenRegelTekst(project, it.maand, r.bronMaand), volgnr: i + 1, aantal: r.uren, prijs: k.uurtarief!, bedrag: r.bedrag }))
    const titel = `${project}: uren ${maandNaam(it.maand)}`
    const bestaat = perMaand.get(it.maand)
    let id: string | null = bestaat?.id ?? null
    if (bestaat) {
      if (!bestaat.open) continue
      // Niets veranderd: het item en zijn regels blijven zoals ze zijn.
      if (Math.abs((geschreven.get(bestaat.id) ?? -1) - it.bedrag) < 0.005) { for (const u of it.urenIds) factuurVanUren.set(u, bestaat.id); continue }
      const { error } = await admin.from('invoices').update({
        amount_excl: it.bedrag, amount_incl: inclFromExcl(it.bedrag, btw), contract_bedrag_excl: it.bedrag, description: titel, updated_at: nu(),
      }).eq('id', bestaat.id).eq('status', 'te_versturen')
      if (error) throw new Error(error.message)
      // Enkel de regels van dit eigen item, dat nog niemand aanraakte: opnieuw opgebouwd.
      await admin.from('invoice_lines').delete().eq('invoice_id', bestaat.id)
      await admin.from('invoice_wijzigingen').insert({ invoice_id: bestaat.id, actie: 'gewijzigd', veld: 'amount_excl', oud: String(geschreven.get(bestaat.id) ?? ''), nieuw: String(it.bedrag), actor_email: door }).then(() => null, () => null)
    } else {
      if (it.bedrag <= 0) continue
      const datum = factuurDatumVoor(it.maand)
      const termijn = await betaaltermijnVan(admin, 'nextgensolutions')
      const [j, m] = it.maand.split('-').map(Number)
      const rij: Record<string, unknown> = {
        client_id: clientId, contract_id: k.contract_id ?? pipe?.contract_id ?? null, invoice_date: datum, invoice_month: datum.slice(0, 7), description: titel,
        amount_excl: it.bedrag, vat_pct: btw, amount_incl: inclFromExcl(it.bedrag, btw), contract_bedrag_excl: it.bedrag,
        status: 'te_versturen', source: 'uren', kind: 'client', factuur_type: 'eenmalig', currency: 'EUR',
        payment_term_days: termijn, due_date: vervaldag(datum, termijn), betaalstatus: 'niet_betaald', betaald_bedrag: 0,
        prestatie_van: `${it.maand}-01`, prestatie_tot: new Date(Date.UTC(j, m, 0)).toISOString().slice(0, 10),
        note: `Uren van het project ${project} (${maandNaam(it.maand)}), vanzelf uit de tijdregistratie.`, voorstel_sleutel: urenSleutel(k.id, it.maand), bedrijf: k.bedrijf,
      }
      const ins = await invoeg(admin, rij)
      if (ins === 'dubbel') {
        const { data } = await admin.from('invoices').select('id').eq('voorstel_sleutel', urenSleutel(k.id, it.maand)).not('status', 'in', '(geannuleerd,gecrediteerd)').maybeSingle()
        id = (data as { id: string } | null)?.id ?? null
        if (!id) continue
        // Bestond al (twee keer tegelijk): de volgende ronde neemt het over als het bedrag klopt.
        continue
      }
      id = ins
      nieuw++
      await admin.from('uitvoering_notities').insert({ kaart_id: k.id, tekst: `Uren van ${maandNaam(it.maand)} staan bij Te factureren (${duurTekst(it.minuten)}, ${eur(it.bedrag)}).`, soort: 'systeem', auteur_naam: door }).then(() => null, () => null)
    }
    if (regels.length) {
      await admin.from('invoice_lines').insert(regels.map((r) => ({
        invoice_id: id, volgnr: r.volgnr, artikel: r.artikel, omschrijving: r.omschrijving, aantal: r.aantal, eenheid: 'uur',
        prijs_excl: r.prijs, btw_pct: btw, korting_pct: 0, is_extra: false, classificatie: 'dienst', bedrijf: k.bedrijf,
      }))).then(() => null, () => null)
    }
    await admin.from('project_facturen').upsert({ kaart_id: k.id, invoice_id: id, soort: 'uren', maand: it.maand, geschreven_bedrag: it.bedrag, door }, { onConflict: 'kaart_id,invoice_id' })
    for (const u of it.urenIds) factuurVanUren.set(u, id!)
  }
  // Welke uren op welk item staan. Uren op een verstuurd of aangepast item blijven zoals ze zijn.
  const open = new Set(facturen.filter((f) => f.open).map((f) => f.id))
  for (const u of alle) {
    const doel = factuurVanUren.get(u.id) ?? null
    const vast = u.factuur_id && !open.has(u.factuur_id) && facturen.some((f) => f.id === u.factuur_id)
    if (vast || doel === u.factuur_id) continue
    await admin.from('project_uren').update({ factuur_id: doel }).eq('id', u.id)
  }
  if (nieuw) { try { revalidatePath('/admin/invoices'); revalidatePath('/admin') } catch { /* buiten een request */ } }
  return { ok: true, items: plan.items.length, zonderItem: plan.zonderItem.length }
}

async function invoeg(admin: Admin, rij: Record<string, unknown>): Promise<string | 'dubbel'> {
  const p = { ...rij }
  for (let i = 0; i < 10; i++) {
    const { data, error } = await admin.from('invoices').insert(p).select('id').single()
    if (!error) return String((data as { id: string }).id)
    if (error.code === '23505' || /duplicate key/i.test(error.message)) return 'dubbel'
    const col = String(error.message || '').match(/Could not find the '([^']+)' column/)?.[1]
    if (col && col in p) { delete p[col]; continue }
    throw new Error(error.message)
  }
  throw new Error('Opslaan mislukt')
}

// ── Lezen ────────────────────────────────────────────────────────────────────

export type TijdData = {
  soort: FacturatieSoort
  magLoggen: boolean
  zaakvoerder: boolean
  /** Mijn lopende timer (op welk project ook). */
  lopend: { id: string; kaart_id: string; start_op: string; titel: string; notitie: string | null } | null
  uren: UrenRegel[]
  totaalMinuten: number
  /** Enkel voor zaakvoerders: geld, facturen en rendabiliteit. */
  geld: null | {
    uurtarief: number | null
    projectwaarde: number | null
    waarde: { waarde: number | null; bron: 'kaart' | 'contract' | 'pipeline' | null }
    rendabiliteit: Rendabiliteit
    facturen: ProjectFactuurRij[]
    kandidaten: ProjectFactuurRij[]
    extraKosten: number
    klant: boolean
    /** Mensen met uren op dit project zonder kost per uur (om meteen in te stellen). */
    zonderKost: { personeel_id: string | null; naam: string }[]
  }
}

/** Extra kosten op het project: kosten en goedgekeurde aankopen met de kaart in de Pipeline. */
async function extraKostenVan(admin: Admin, opdrachtId: string | null): Promise<number> {
  if (!opdrachtId) return 0
  const [kos, aank] = await Promise.all([
    admin.from('cost_entries').select('type, amount_excl, cost_date, start_date, end_date, billing_frequency').eq('opdracht_id', opdrachtId).limit(500),
    admin.from('purchases').select('amount_excl, status, cost_entry_id, deleted_at').eq('opdracht_id', opdrachtId).limit(500),
  ])
  let som = 0
  if (!kos.error) for (const c of (kos.data ?? []) as Parameters<typeof kostTotaal>[0][]) som += kostTotaal(c, vandaag())
  if (!aank.error) for (const a of (aank.data ?? []) as { amount_excl: number | null; status: string; cost_entry_id: string | null; deleted_at: string | null }[]) {
    if (!a.deleted_at && !a.cost_entry_id && ['approved', 'approved_under_threshold'].includes(a.status)) som += Number(a.amount_excl) || 0
  }
  return Math.round(som * 100) / 100
}

export async function laadTijd(admin: Admin, kaartId: string, ik: Ik): Promise<TijdData> {
  const k = await kaartVan(admin, kaartId)
  const [urenR, lopend] = await Promise.all([
    admin.from('project_uren').select(UREN).eq('kaart_id', k.id).is('verwijderd_op', null).order('datum', { ascending: false }).order('created_at', { ascending: false }).limit(2000),
    mijnTimer(admin, ik.userId),
  ])
  const rijen = (urenR.error ? [] : urenR.data ?? []) as UrenDb[]
  const factuurIds = [...new Set(rijen.map((r) => r.factuur_id).filter((x): x is string => !!x))]
  const standen = new Map<string, 'open' | 'verstuurd'>()
  if (factuurIds.length) {
    const { data } = await admin.from('invoices').select('id, status, cancelled_at').in('id', factuurIds)
    for (const f of (data ?? []) as { id: string; status: string; cancelled_at: string | null }[]) if (!f.cancelled_at) standen.set(f.id, factuurStand(f.status) === 'gefactureerd' ? 'verstuurd' : 'open')
  }
  const uren: UrenRegel[] = rijen.map((r) => ({
    id: r.id, wie_naam: r.wie_naam, datum: r.datum, start_op: r.start_op, eind_op: r.eind_op, minuten: r.minuten, notitie: r.notitie,
    factureerbaar: r.factureerbaar, bron: r.bron, factuur_id: ik.zaakvoerder ? r.factuur_id : null, created_at: r.created_at,
    mijn: r.user_id === ik.userId, opFactuur: r.factuur_id ? standen.get(r.factuur_id) ?? null : null,
  }))
  const totaalMinuten = rijen.reduce((s, r) => s + (r.minuten ?? 0), 0)
  const basis = { soort: k.facturatie_soort, magLoggen: magLoggen(k, ik), zaakvoerder: ik.zaakvoerder, lopend: lopend ? { id: lopend.id, kaart_id: lopend.kaart_id, start_op: lopend.start_op, titel: lopend.titel, notitie: lopend.notitie } : null, uren, totaalMinuten }
  if (!ik.zaakvoerder) return { ...basis, geld: null }

  const pipe = await pipelineVan(admin, k)
  const contractId = k.contract_id ?? pipe?.contract_id ?? null
  const [{ facturen }, kosten, extraKosten, contractR] = await Promise.all([
    facturenVan(admin, k, pipe),
    kostenVan(admin, [...new Set(rijen.map((r) => r.personeel_id).filter((x): x is string => !!x))]),
    extraKostenVan(admin, k.opdracht_id),
    contractId ? admin.from('contracts').select('contract_waarde_excl').eq('id', contractId).maybeSingle() : Promise.resolve({ data: null }),
  ])
  const waarde = projectwaardeVan(k, (contractR.data as { contract_waarde_excl?: number | null } | null)?.contract_waarde_excl ?? null, pipe?.ngs_waarde ?? pipe?.bedrag_excl ?? null)
  const r = rendabiliteit({
    soort: k.facturatie_soort, projectwaarde: waarde.waarde, uurtarief: k.uurtarief,
    uren: rijen.map((u) => ({ personeel_id: u.personeel_id, wie_naam: u.wie_naam, datum: u.datum, minuten: u.minuten, factureerbaar: u.factureerbaar })),
    kosten, extraKosten, facturen: facturen.map((f) => ({ bedrag: f.bedrag, stand: f.stand })),
  })
  const zonderKost = new Map<string, { personeel_id: string | null; naam: string }>()
  for (const u of rijen) if ((u.minuten ?? 0) > 0 && (!u.personeel_id || !(kosten.get(u.personeel_id) ?? []).length)) zonderKost.set(u.personeel_id ?? u.wie_naam, { personeel_id: u.personeel_id, naam: u.wie_naam })
  return {
    ...basis,
    geld: {
      uurtarief: k.uurtarief, projectwaarde: k.projectwaarde, waarde, rendabiliteit: r, facturen,
      kandidaten: await kandidaten(admin, k.client_id ?? pipe?.client_id ?? null, new Set(facturen.map((f) => f.id))),
      extraKosten, klant: !!(k.client_id ?? pipe?.client_id), zonderKost: [...zonderKost.values()],
    },
  }
}

/** Minuten per projectkaart (voor het bord). */
export async function minutenPerKaart(admin: Admin, ids: string[]): Promise<Map<string, number>> {
  const m = new Map<string, number>()
  if (!ids.length) return m
  const { data, error } = await admin.from('project_uren').select('kaart_id, minuten').in('kaart_id', ids).is('verwijderd_op', null).not('minuten', 'is', null).limit(20000)
  if (error) return m
  for (const r of (data ?? []) as { kaart_id: string; minuten: number }[]) m.set(r.kaart_id, (m.get(r.kaart_id) ?? 0) + (r.minuten ?? 0))
  return m
}

// ── Mijn dag (Dag afsluiten) ─────────────────────────────────────────────────

export type DagRegel = {
  id: string; kaart_id: string; project: string; bedrijf: string; datum: string; start_op: string | null; eind_op: string | null
  minuten: number | null; notitie: string | null; bron: 'timer' | 'hand'; lopend: boolean
}
export type MijnDag = { dag: string; regels: DagRegel[]; eerder: DagRegel[]; projecten: { id: string; naam: string; bedrijf: string }[] }

/** Hoeveel dagen terug Dag afsluiten nog uren toont die niet zeggen wat je deed. */
export const DAGEN_NOG_TE_BESCHRIJVEN = 7

/**
 * Mijn uren van een dag (4 dec 2026, Dag afsluiten): elke regel met het project, en
 * van de voorbije week de regels die nog niet zeggen wat je deed. Daarbij de projecten
 * waarop je uren mag noteren (om iets toe te voegen dat je zonder timer deed).
 * Enkel je eigen uren; `mag` = de borden die je ziet.
 */
export async function mijnDag(admin: Admin, ik: Ik, mag: (bedrijf: string) => boolean, dag: string = vandaag()): Promise<MijnDag> {
  const d = new Date(`${dag}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - DAGEN_NOG_TE_BESCHRIJVEN)
  const vanaf = d.toISOString().slice(0, 10)
  const [urenR, kaartenR] = await Promise.all([
    admin.from('project_uren').select('id, kaart_id, datum, start_op, eind_op, minuten, notitie, bron')
      .eq('user_id', ik.userId).is('verwijderd_op', null).gte('datum', vanaf).lte('datum', dag)
      .order('datum', { ascending: true }).order('start_op', { ascending: true, nullsFirst: false }).order('created_at', { ascending: true }).limit(500),
    admin.from('uitvoering_kaarten').select('id, titel, klant_naam, bedrijf, wie').is('gearchiveerd_op', null).order('updated_at', { ascending: false }).limit(1000),
  ])
  if (urenR.error) throw new Error(urenR.error.message)
  const kaarten = (kaartenR.data ?? []) as { id: string; titel: string; klant_naam: string | null; bedrijf: string; wie: string[] | null }[]
  const naamVan = (k: { titel: string; klant_naam: string | null }) => (k.klant_naam && k.klant_naam !== k.titel ? `${k.klant_naam} · ${k.titel}` : k.titel)
  const opId = new Map(kaarten.map((k) => [k.id, k]))
  const rijen = (urenR.data ?? []) as { id: string; kaart_id: string; datum: string; start_op: string | null; eind_op: string | null; minuten: number | null; notitie: string | null; bron: 'timer' | 'hand' }[]
  // Een project dat intussen gearchiveerd is, staat niet in de lijst: zijn naam apart ophalen.
  const ontbreekt = [...new Set(rijen.map((r) => r.kaart_id).filter((id) => !opId.has(id)))]
  if (ontbreekt.length) {
    const { data } = await admin.from('uitvoering_kaarten').select('id, titel, klant_naam, bedrijf, wie').in('id', ontbreekt)
    for (const k of (data ?? []) as typeof kaarten) opId.set(k.id, k)
  }
  const regels: DagRegel[] = rijen.map((r) => {
    const k = opId.get(r.kaart_id)
    return { ...r, project: k ? naamVan(k) : 'Project', bedrijf: k?.bedrijf ?? 'nextgensolutions', lopend: r.bron === 'timer' && !r.eind_op && r.minuten === null }
  })
  const recent = new Map<string, number>()
  regels.forEach((r, i) => recent.set(r.kaart_id, i))
  const projecten = kaarten
    // Uren schrijf je (voorlopig) enkel op projecten van Solutions, zoals in de projectkaart.
    .filter((k) => k.bedrijf === 'nextgensolutions' && mag(k.bedrijf) && magLoggen(k, ik))
    .map((k) => ({ id: k.id, naam: naamVan(k), bedrijf: k.bedrijf }))
    // Waar je de voorbije week aan werkte eerst, dan de rest op naam.
    .sort((a, b) => (recent.get(b.id) ?? -1) - (recent.get(a.id) ?? -1) || a.naam.localeCompare(b.naam, 'nl'))
  return {
    dag,
    regels: regels.filter((r) => r.datum === dag || r.lopend),
    eerder: regels.filter((r) => r.datum < dag && !r.lopend && !r.notitie?.trim()),
    projecten,
  }
}

/** Rendabiliteit van alle lopende projecten van een bedrijf (zaakvoerders). */
export async function overzicht(admin: Admin, bedrijf: string, ik: Ik): Promise<{ id: string; naam: string; soort: FacturatieSoort; fase: string; r: Rendabiliteit }[]> {
  if (!ik.zaakvoerder) throw new UitvoeringFout('Enkel voor de zaakvoerders.', 403)
  const { data } = await admin.from('uitvoering_kaarten').select('id, titel, klant_naam, fase').eq('bedrijf', bedrijf).is('gearchiveerd_op', null).order('created_at', { ascending: false }).limit(200)
  const kaarten = (data ?? []) as { id: string; titel: string; klant_naam: string | null; fase: string }[]
  const uit: { id: string; naam: string; soort: FacturatieSoort; fase: string; r: Rendabiliteit }[] = []
  // Tien tegelijk: snel genoeg, zonder de databank te overspoelen.
  for (let i = 0; i < kaarten.length; i += 10) {
    const deel = await Promise.all(kaarten.slice(i, i + 10).map(async (k) => {
      const t = await laadTijd(admin, k.id, ik).catch(() => null)
      return t?.geld ? { id: k.id, naam: k.klant_naam || k.titel, soort: t.soort, fase: k.fase, r: t.geld.rendabiliteit } : null
    }))
    for (const d of deel) if (d) uit.push(d)
  }
  return uit
}

// ── Uren als Excel (5 dec 2026) ──────────────────────────────────────────────

/**
 * De uren van een periode als werkmap. Iedereen krijgt zijn eigen uren; een
 * zaakvoerder kan ook die van het hele team vragen (`iedereen`), dan enkel van
 * de borden die hij ziet (`mag`). Niets wordt gewijzigd.
 */
export async function urenExport(admin: Admin, ik: Ik, periode: Periode, iedereen: boolean, mag: (bedrijf: string) => boolean): Promise<Werkmap> {
  const team = iedereen && ik.zaakvoerder
  type Rij = UrenDb
  const rijen: Rij[] = []
  for (let van = 0; van < 20_000; van += 1000) {
    let q = admin.from('project_uren').select(UREN).is('verwijderd_op', null).gte('datum', periode.van).lte('datum', periode.tot)
    if (!team) q = q.eq('user_id', ik.userId)
    const { data, error } = await q.order('datum').order('id').range(van, van + 999)
    if (error) throw new Error(error.message)
    rijen.push(...((data ?? []) as Rij[]))
    if (!data || data.length < 1000) break
  }
  // De projecten erbij, per 150 tegelijk.
  const ids = [...new Set(rijen.map((r) => r.kaart_id))]
  const kaarten = new Map<string, { titel: string; klant_naam: string | null; bedrijf: string }>()
  const stukken: string[][] = []
  for (let i = 0; i < ids.length; i += 150) stukken.push(ids.slice(i, i + 150))
  await Promise.all(stukken.map(async (s) => {
    const { data } = await admin.from('uitvoering_kaarten').select('id, titel, klant_naam, bedrijf').in('id', s)
    for (const k of (data ?? []) as { id: string; titel: string; klant_naam: string | null; bedrijf: string }[]) kaarten.set(k.id, k)
  }))
  const nuMs = Date.now()
  const regels: ExportRegel[] = []
  for (const r of rijen) {
    const k = kaarten.get(r.kaart_id)
    const bedrijf = k?.bedrijf ?? 'nextgensolutions'
    if (team && !mag(bedrijf)) continue
    const lopend = r.bron === 'timer' && !r.eind_op && r.minuten === null && !!r.start_op
    regels.push({
      datum: r.datum, wie: r.wie_naam, klant: k?.klant_naam ?? null, project: k?.titel ?? 'Project', bedrijf,
      start_op: r.start_op, eind_op: r.eind_op, minuten: lopend ? lopendeMinuten(r.start_op!, nuMs) : Number(r.minuten ?? 0),
      notitie: r.notitie, factureerbaar: r.factureerbaar, bron: r.bron, lopend, opFactuur: !!r.factuur_id,
    })
  }
  return urenWerkmap({ periode, regels, iedereen: team, wie: ik.naam || ik.email || 'Mijn uren' })
}
