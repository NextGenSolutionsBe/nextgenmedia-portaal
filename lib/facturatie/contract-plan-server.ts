import 'server-only'
import { revalidatePath } from 'next/cache'
import { billingDateFor, factuurBestaat, inclFromExcl, recurringActiveInMonth, type RecurringInvoice } from '@/lib/invoices'
import { dagBrussel } from './planner-model'
import { betaaltermijnVan } from '@/lib/bedrijven/betaaltermijn-server'
import { brandingFacturenVan } from '@/lib/branding/server'
import { brandingDekt, brandingSom } from '@/lib/branding/model'
import { nietTeLezen, rijOfFout } from '@/lib/leesfout'
import { dealFacturenVan, eigenFacturatie } from './contract-facturen-server'
import { bewaarMetRegels } from './factuur-bewaren'
import { FREQUENTIES } from './factuurvoorstellen'
import { formatEuro } from '@/lib/utils'
import { logAudit } from '@/lib/audit'
import { logContractEvent } from '@/lib/contract-audit'
import { canonicalStatus } from '@/lib/contract-status'
import { contractPdf } from '@/lib/contracten/pdf-herstel'
import { leesFacturatieplan } from '@/lib/contracten/facturatieplan-ai'
import { laatOnderhoudWachten, naarOnderhoudPost } from './onderhoud'
import { ONBEPAALD_MAANDEN, maakPlan, planSamenvatting, postenVoorContract, type AiPosten, type Plan, type PlanFactuur } from './contract-plan'

/**
 * Facturen automatisch plannen zodra een contract getekend is (tekenlink,
 * opgeladen getekende pdf of handmatig op getekend). Zo vergeet niemand een
 * factuur: elke factuur van het contract staat meteen bij "Te factureren".
 *
 *  1. Enkel een getekend contract, nooit voor de testklant.
 *  2. Heeft het contract al facturen of een maandreeks, dan plande het team al
 *     zelf: niets toevoegen (geen dubbels). Zette de brandingofferte van dit
 *     project haar facturen al klaar (versie 3, fase 6a), of de deal van
 *     NextGenSolutions die van de audit of een workflow: ook niet.
 *  3. Posten uit de pdf (AI) + wat het team in de app invulde (gaat voor).
 *  4. Elke factuur = een factuuritem "Te factureren" met titel, omschrijving
 *     (wat inbegrepen is), bedrag, btw en het bestelbonnummer als dat er is.
 *     `voorstel_sleutel` is uniek: twee keer plannen maakt nooit dubbels.
 *  5. Contractwaarde, frequentie en aantal invullen als ze nog leeg zijn.
 *  6. Lukt het niet volledig, dan zegt de tijdlijn wat ontbreekt en staat het
 *     contract in het Command Center (blok "Facturen plannen").
 * Verstuurd wordt er niets: elke factuur blijft een handmatige stap.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any; storage: any }

export type PlanResultaat =
  /** `nietGelukt` = titels van facturen die nog niet bewaard raakten: de planner probeert die vanzelf opnieuw. */
  | { status: 'gepland'; aantal: number; totaal: number; samenvatting: string; opmerkingen: string[]; nietGelukt: string[] }
  | { status: 'al_gepland'; aantal: number }
  | { status: 'onvolledig'; ontbreekt: string[]; opmerkingen: string[] }
  | { status: 'overgeslagen'; reden: string }

const TESTKLANT = /^test$/i

/**
 * Facturen en maandreeksen die al aan het contract hangen (geannuleerde tellen niet, samengevoegde wel). Hangt er niets
 * aan, dan tellen de facturen die de aanvaarde brandingofferte van dit project, of de audit en de workflows van de deal,
 * al klaarzetten. Met `heelContract` enkel als die heel de contractwaarde dekken (nog niet ingevuld: wat de klant
 * aanvaardde): zit er meer in, dan moet de rest nog gepland worden. Lukt het lezen niet, dan is dat een fout: nooit
 * plannen alsof er nog niets staat.
 */
export async function bestaandeFacturatie(admin: Admin, id: string, opties: { heelContract?: boolean } = {}): Promise<number> {
  const { facturen, reeksen } = await eigenFacturatie(admin, [id])
  if (facturen.length + reeksen.length > 0) return facturen.length + reeksen.length
  const elders = (await Promise.all([brandingFacturenVan(admin, [id]), dealFacturenVan(admin, [id])])).map((m) => m.get(id))
  const aantal = elders.reduce((n, e) => n + (e?.facturen.length ?? 0), 0)
  if (!aantal || !opties.heelContract) return aantal
  const c = rijOfFout(await admin.from('contracts').select('contract_waarde_excl').eq('id', id).maybeSingle()) as { contract_waarde_excl: number | string | null } | null
  return elders.some((e) => brandingDekt(e, c?.contract_waarde_excl)) ? aantal : 0
}

async function invoegen(admin: Admin, rij: Record<string, unknown>): Promise<string> {
  const p = { ...rij }
  for (let i = 0; i < 10; i++) {
    const { data, error } = await admin.from('invoices').insert(p).select('id').single()
    if (!error) return String(data.id)
    if (error.code === '23505' || /duplicate key/i.test(error.message)) return 'dubbel'
    const col = String(error.message || '').match(/Could not find the '([^']+)' column/)?.[1]
    if (col && col in p) { delete p[col]; continue }
    throw new Error(error.message)
  }
  throw new Error('Opslaan mislukt')
}

async function log(admin: Admin, id: string, status: string | null, sync: 'ok' | 'onvolledig' | 'fout', details: Record<string, unknown>, fout?: string | null) {
  // Zonder deze regel weet het vangnet niet wat er nog ontbreekt: lukt ze niet, dan meteen nog één keer.
  const bewaar = () => admin.from('contract_facturatie_log').insert({ contract_id: id, gebeurtenis: 'facturen_plannen', contractstatus: status, verwerking_sleutel: `plan:${id}`, sync_status: sync, fout: fout ?? null, details })
  const { error } = (await bewaar()).error ? await bewaar() : { error: null }
  if (error) console.error('[facturen plannen] stand niet bewaard:', id, error.message)
}

/** Het plan berekenen zonder iets te bewaren (voor het scherm en de diagnose). */
export async function berekenPlan(admin: Admin, contractId: string, opties: { metAi?: boolean; terugvalVandaag?: boolean } = {}): Promise<{ plan: Plan; aiFout: string | null; contract: Record<string, unknown>; klant: { company_name?: string; btw_nummer?: string | null } | null }> {
  const { data: c, error: ce } = await admin.from('contracts').select('*').eq('id', contractId).maybeSingle()
  if (ce) throw new Error(ce.message)
  if (!c) throw new Error('Contract niet gevonden')
  const { data: klant, error: ke } = c.client_id ? await admin.from('clients').select('company_name, btw_nummer, adres_land').eq('id', c.client_id).maybeSingle() : { data: null, error: null }
  if (ke) throw new Error(ke.message) // zonder het btw-nummer kreeg een klant buiten België overal 21%
  let ai: AiPosten | null = null, aiFout: string | null = null
  if (opties.metAi !== false && process.env.ANTHROPIC_API_KEY) {
    try {
      const pdf = await contractPdf(admin, contractId, c.signed_pdf_path || c.klant_getekend_pdf_path || c.pdf_path)
      if (pdf) ai = await leesFacturatieplan(Buffer.from(await pdf.arrayBuffer()).toString('base64'))
      else aiFout = 'Geen contract-pdf gevonden om te lezen.'
    } catch (e) { aiFout = e instanceof Error ? e.message : String(e) }
  }
  const { posten, btwPct, moment, opmerkingen } = postenVoorContract(c, ai, klant?.btw_nummer ?? null, klant?.adres_land ?? null)
  // Nog niet getekend (Slim invullen vóór ondertekening): wat geen datum heeft, plannen we vanaf vandaag.
  const vandaag = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Brussels', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const getekendOp = c.signed_at ? dagBrussel(c.signed_at) : opties.terugvalVandaag ? vandaag : null
  const plan = maakPlan({ contractTitel: c.title ?? 'contract', getekendOp, posten: laatOnderhoudWachten(posten), btwPct, moment, ...(!c.signed_at && opties.terugvalVandaag ? { terugvalLabel: 'vandaag' } : {}) })
  plan.opmerkingen.unshift(...opmerkingen)
  if (aiFout) plan.opmerkingen.push(`Het contract kon niet gelezen worden (${aiFout}); gepland uit de gegevens in de app.`)
  return { plan, aiFout, contract: c, klant }
}

export async function planFacturenUitContract(admin: Admin, contractId: string, opties: { door?: string | null; userId?: string | null } = {}): Promise<PlanResultaat> {
  const { data: c, error: ce } = await admin.from('contracts').select('id, title, status, client_id').eq('id', contractId).maybeSingle()
  if (ce) throw new Error(ce.message)
  if (!c) return { status: 'overgeslagen', reden: 'Contract niet gevonden' }
  if (canonicalStatus(c.status) !== 'getekend') return { status: 'overgeslagen', reden: 'Het contract is nog niet getekend.' }
  if (!c.client_id) return { status: 'overgeslagen', reden: 'Er hangt geen klant aan het contract.' }
  const k = rijOfFout(await admin.from('clients').select('company_name').eq('id', c.client_id).maybeSingle()) as { company_name?: string | null } | null
  if (TESTKLANT.test(String(k?.company_name ?? '').trim())) return { status: 'overgeslagen', reden: 'Testklant' }
  const al = await bestaandeFacturatie(admin, contractId)
  if (al > 0) return { status: 'al_gepland', aantal: al }

  const { plan, contract } = await berekenPlan(admin, contractId)
  const status = String(contract.status ?? '')
  if (plan.ontbreekt.length || !plan.facturen.length) {
    await log(admin, contractId, status, 'onvolledig', { ontbreekt: plan.ontbreekt, opmerkingen: plan.opmerkingen })
    await logContractEvent(admin, contractId, 'facturen_plannen_onvolledig', { actor: opties.door ?? 'systeem', meta: { ontbreekt: plan.ontbreekt, opmerkingen: plan.opmerkingen } })
    return { status: 'onvolledig', ontbreekt: plan.ontbreekt, opmerkingen: plan.opmerkingen }
  }

  // Het lezen van de pdf duurt een tijd: voegde iemand intussen zelf facturen toe, dan niet nog eens.
  const intussen = await bestaandeFacturatie(admin, contractId)
  if (intussen > 0) return { status: 'al_gepland', aantal: intussen }
  // Eerst opschrijven wat er moet komen: valt de databank onderweg weg, dan weet de planner nog wat ontbreekt.
  const samenvatting = planSamenvatting(plan), opmerkingen = plan.opmerkingen
  // Onderhoud naast een website wacht op een startmaand: het contract onthoudt wat erover in de pdf staat.
  const onderhoud = plan.onderhoud ? { onderhoud: plan.onderhoud.map(naarOnderhoudPost) } : {}
  const { data: begin } = await admin.from('contract_facturatie_log')
    .insert({ contract_id: contractId, gebeurtenis: 'facturen_plannen', contractstatus: status, verwerking_sleutel: `plan:${contractId}`, sync_status: 'bezig', details: { samenvatting, opmerkingen, ...onderhoud, niet_gelukt: plan.facturen } }).select('id').single()
  const { ids, nietGelukt, fout } = await bewaarFacturen(admin, contract, c.client_id, plan.facturen, { ...opties, ...AUTOMATISCH })
  if (nietGelukt.length && !ids.length && !(await bestaandeFacturatie(admin, contractId))) {
    // Er staat niets: dan blijft het contract gewoon om facturen vragen. Ook een vorige poging die bleef steken, telt dan niet meer.
    await admin.from('contract_facturatie_log').delete().eq('contract_id', contractId).eq('gebeurtenis', 'facturen_plannen').eq('sync_status', 'bezig')
    throw new Error(fout)
  }

  // Contractwaarde en facturatieafspraken invullen waar ze nog leeg zijn.
  const hoofd = plan.facturen.filter((f) => f.post === 0)
  const patch: Record<string, unknown> = {}
  if (contract.contract_waarde_excl === null || contract.contract_waarde_excl === undefined) {
    // Het onderhoud hoort bij de waarde, ook al staat de start nog niet vast.
    const wachtend = (plan.onderhoud ?? []).reduce((t, p) => t + (p.bedrag ?? 0) * (p.perioden ?? Math.ceil(ONBEPAALD_MAANDEN / (FREQUENTIES.find((f) => f.key === p.frequentie)?.maanden || ONBEPAALD_MAANDEN))), 0)
    patch.contract_waarde_excl = Math.round((plan.totaal + wachtend) * 100) / 100; patch.contract_waarde_gewijzigd_op = new Date().toISOString(); patch.contract_waarde_gewijzigd_door = 'automatisch uit het contract'
  }
  if (!contract.expected_invoice_count && hoofd.length) patch.expected_invoice_count = hoofd.length
  if ((contract.expected_invoice_amount_excl === null || contract.expected_invoice_amount_excl === undefined) && hoofd.length) patch.expected_invoice_amount_excl = hoofd[0].bedrag
  for (let i = 0; i < 6 && Object.keys(patch).length; i++) {
    const { error } = await admin.from('contracts').update(patch).eq('id', contractId)
    if (!error) break
    const col = String(error.message || '').match(/Could not find the '([^']+)' column/)?.[1]
    if (col && col in patch) { delete patch[col]; continue }
    break
  }

  const uitkomst = { sync_status: nietGelukt.length ? 'fout' as const : 'ok' as const, fout: nietGelukt.length ? fout : null, details: { invoice_ids: ids, samenvatting, opmerkingen, ...onderhoud, ...(nietGelukt.length ? { niet_gelukt: nietGelukt } : {}) } }
  if (begin) {
    // Zonder deze stand denkt de planner dat er nog facturen ontbreken: lukt ze niet, dan meteen nog één keer.
    const bewaar = () => admin.from('contract_facturatie_log').update(uitkomst).eq('id', begin.id)
    const { error } = (await bewaar()).error ? await bewaar() : { error: null }
    if (error) console.error('[facturen plannen] stand niet bewaard:', contractId, error.message)
  } else await log(admin, contractId, status, uitkomst.sync_status, uitkomst.details, uitkomst.fout)
  await logContractEvent(admin, contractId, 'facturen_gepland', { actor: opties.door ?? 'systeem', meta: { aantal: ids.length, totaal: plan.totaal, samenvatting, opmerkingen: plan.opmerkingen } })
  await logAudit({
    action: 'contract.facturen_gepland', entityType: 'contract', entityId: contractId,
    summary: `Facturen gepland uit "${contract.title ?? contractId}": ${samenvatting}`,
    actorUserId: opties.userId ?? null, actorEmail: opties.door ?? null, actorRole: 'system',
    metadata: { invoice_ids: ids, opmerkingen: plan.opmerkingen },
  }).catch(() => {})
  try { revalidatePath(`/admin/contracts/${contractId}`); revalidatePath('/admin/invoices'); revalidatePath('/admin') } catch { /* buiten een request */ }
  return { status: 'gepland', aantal: ids.length, totaal: plan.totaal, samenvatting, opmerkingen: plan.opmerkingen, nietGelukt: nietGelukt.map((f) => f.titel) }
}

/** De ene regel van een factuur uit het contract. */
const regelVan = (f: PlanFactuur) => ({ volgnr: 1, artikel: f.titel, omschrijving: f.omschrijving, aantal: 1, eenheid: f.eenheid, prijs_excl: f.bedrag, btw_pct: f.btw, korting_pct: 0, is_extra: false, classificatie: 'dienst' })

/**
 * De facturen als items "Te factureren" bewaren (gedeeld door automatisch
 * plannen en Slim invullen). `voorstel_sleutel` = `<contract>:<periode>`: nooit
 * dubbel. Het bestelbonnummer van het contract komt op elke factuur, ook als het
 * pas tijdens het plannen uit de bestelbon gelezen werd. Lukt er één niet, dan gaat
 * de rest door: wat niet gelukt is, komt terug in `nietGelukt`.
 */
export async function bewaarFacturen(admin: Admin, contract: Record<string, unknown>, clientId: string, facturen: PlanFactuur[], opties: { door?: string | null; userId?: string | null; note: string; bron: string }): Promise<{ ids: string[]; nietGelukt: PlanFactuur[]; fout: string }> {
  const contractId = String(contract.id)
  // Betaaltermijn van het bedrijf van het contract, anders de algemene (nieuwe werking fase 5).
  const termijn = await betaaltermijnVan(admin, typeof contract.bedrijf === 'string' ? contract.bedrijf : null)
  const bestelbon = typeof contract.bestelbon_nummer === 'string' && contract.bestelbon_nummer.trim() ? contract.bestelbon_nummer.trim() : null
  const ids: string[] = [], nietGelukt: PlanFactuur[] = []
  let fout = ''
  for (const f of facturen) {
    const verval = new Date(`${f.datum}T12:00:00Z`); verval.setUTCDate(verval.getUTCDate() + termijn)
    const rij = {
      client_id: clientId, contract_id: contractId, service_slug: contract.service_slug ?? null,
      invoice_date: f.datum, invoice_month: f.datum.slice(0, 7), periode: f.periode, prestatie_van: f.van, prestatie_tot: f.tot,
      description: f.titel, amount_excl: f.bedrag, vat_pct: f.btw, amount_incl: inclFromExcl(f.bedrag, f.btw), contract_bedrag_excl: f.bedrag,
      status: 'te_versturen', source: 'contract', kind: 'client', factuur_type: f.sleutel.includes('eenmalig') ? 'eenmalig' : 'terugkerend', currency: 'EUR',
      payment_term_days: termijn, due_date: verval.toISOString().slice(0, 10), betaalstatus: 'niet_betaald', betaald_bedrag: 0,
      klant_referentie: bestelbon, note: opties.note,
      voorstel_sleutel: `${contractId}:${f.sleutel}`, created_by: opties.userId ?? null,
    }
    let id: string
    try {
      id = await bewaarMetRegels(admin, rij, [regelVan(f)], invoegen)
    } catch (e) {
      fout = e instanceof Error ? e.message : String(e)
      console.error('[facturen plannen]', contractId, f.sleutel, fout)
      nietGelukt.push(f)
      continue
    }
    if (id === 'dubbel') continue
    ids.push(id)
    try { await admin.from('invoice_wijzigingen').insert({ invoice_id: id, actie: 'aangemaakt', veld: 'contract', oud: null, nieuw: `${opties.bron} ${contract.title ?? contractId} (${f.periode})`, actor_email: opties.door ?? null }) } catch { /* */ }
  }
  // Intussen een bestelbonnummer gelezen (bv. uit de bijgevoegde bestelbon)? Dan ook op deze facturen.
  if (ids.length && !bestelbon) {
    const { data: nu } = await admin.from('contracts').select('bestelbon_nummer').eq('id', contractId).maybeSingle()
    const nr = (nu as { bestelbon_nummer?: string | null } | null)?.bestelbon_nummer
    if (nr) await admin.from('invoices').update({ klant_referentie: nr }).in('id', ids).is('klant_referentie', null)
  }
  return { ids, nietGelukt, fout }
}

/** Zo lang kan het plannen zelf nog bezig zijn: tot dan blijft het vangnet eraf. */
const NOG_BEZIG_MS = 10 * 60_000

/**
 * Vangnet in de planner: raakte bij het tekenen een deel van de facturen niet bewaard (ook als de databank midden in het
 * plannen wegviel), dan komen precies die er alsnog bij, en een factuur die haar regel nog mist krijgt die eerst. Enkel het
 * laatste plan van een contract telt: wat ervoor kwam, werd opnieuw gepland. Hoogstens twee dagen lang; daarna is het aan de mens.
 */
export async function planNietGelukteFacturen(admin: Admin): Promise<number> {
  const sinds = new Date(Date.now() - 2 * 86_400_000).toISOString()
  const logs = (rijOfFout(await admin.from('contract_facturatie_log').select('id, contract_id, sync_status, details, created_at').eq('gebeurtenis', 'facturen_plannen').gte('created_at', sinds).order('created_at', { ascending: false })) ?? []) as { id: string; contract_id: string; sync_status: string; created_at: string; details: { niet_gelukt?: unknown; invoice_ids?: string[] } | null }[]
  const gezien = new Set<string>()
  let n = 0
  for (const l of logs) {
    // Een poging die strandde voor er een plan was, vervangt het vorige plan niet.
    if (gezien.has(l.contract_id) || (l.sync_status === 'fout' && !l.details?.niet_gelukt)) continue
    gezien.add(l.contract_id)
    if (l.sync_status !== 'fout' && !(l.sync_status === 'bezig' && Date.parse(l.created_at) < Date.now() - NOG_BEZIG_MS)) continue
    const { facturen } = leesGekozenFacturen(l.details?.niet_gelukt, Infinity)
    if (!facturen.length) continue
    const contract = rijOfFout(await admin.from('contracts').select('*').eq('id', l.contract_id).maybeSingle()) as Record<string, unknown> | null
    if (!contract?.client_id || canonicalStatus(String(contract.status ?? '')) !== 'getekend') continue
    const aangevuld = await vulPlanAan(admin, contract, facturen, new Set(l.details?.invoice_ids ?? []), l.created_at)
    const { ids, nietGelukt } = aangevuld ?? { ids: [], nietGelukt: [] }
    n += ids.length
    const details = { ...l.details, invoice_ids: [...(l.details?.invoice_ids ?? []), ...ids], niet_gelukt: nietGelukt }
    // Regelde het team het zelf, dan plande de app niets: de poging blijft mislukt, en er valt niets meer aan te vullen.
    const { error } = await admin.from('contract_facturatie_log').update({ details, ...(aangevuld && !nietGelukt.length ? { sync_status: 'ok', fout: null } : { sync_status: 'fout' }) }).eq('id', l.id)
    if (error) console.error('[facturen plannen] stand niet bewaard:', l.contract_id, error.message)
  }
  if (n) { try { revalidatePath('/admin/invoices'); revalidatePath('/admin') } catch { /* buiten een request */ } }
  return n
}

/**
 * Wat van dit plan nog ontbreekt alsnog bewaren. Staat er al iets van dit plan, dan komt precies de rest erbij. Staat er niets
 * (meer) van, dan enkel zolang niemand iets weghaalde en er nog helemaal geen facturen of maandreeks zijn, ook niet uit de
 * brandingofferte of de deal: anders is het al geregeld (null). Wat iemand annuleerde of crediteerde, komt nooit terug.
 * `eerder` = wat het plannen zelf al bewaarde, `sinds` = wanneer het plan opgeschreven werd.
 */
async function vulPlanAan(admin: Admin, contract: Record<string, unknown>, facturen: PlanFactuur[], eerder: Set<string>, sinds: string): Promise<{ ids: string[]; nietGelukt: PlanFactuur[] } | null> {
  const id = String(contract.id)
  type Rij = BestaandeRij & { id: string; note?: string | null; created_at?: string | null }
  const rijen = (rijOfFout(await admin.from('invoices').select('id, voorstel_sleutel, invoice_month, invoice_date, amount_excl, status, gebundeld_in, note, created_at').eq('contract_id', id)) ?? []) as Rij[]
  // Een vroeger plan dat het team annuleerde, gebruikte dezelfde sleutels: enkel wat er sinds dit plan bij kwam, telt.
  const sindsdien = (r: Rij) => eerder.has(r.id) || !(Date.parse(r.created_at ?? '') < Date.parse(sinds))
  const er = rijen.filter(factuurBestaat), vanDitPlan = (r: Rij) => eerder.has(r.id) || (r.note === AUTOMATISCH.note && sindsdien(r))
  if (!er.some(vanDitPlan) && (eerder.size || rijen.some(vanDitPlan) || await bestaandeFacturatie(admin, id))) return null
  const weggehaald = new Set(rijen.filter((r) => !factuurBestaat(r) && sindsdien(r)).map((r) => r.voorstel_sleutel))
  // Wat het plannen al bewaarde hoort bij een andere factuur van dit plan, ook met hetzelfde bedrag in dezelfde maand.
  const staatEr = wieStaatEr(er.filter((r) => !eerder.has(r.id)), id, facturen)
  const reeksen = (rijOfFout(await admin.from('recurring_invoices').select('*').eq('contract_id', id).is('deleted_at', null)) ?? []) as RecurringInvoice[]
  const inReeks = maandenVanReeksen(reeksen, await maandenVan(admin, reeksen), facturen.map((f) => f.datum.slice(0, 7)))
  const { ids, nietGelukt } = await bewaarFacturen(admin, contract, String(contract.client_id), facturen.filter((f) => !weggehaald.has(`${id}:${f.sleutel}`) && !staatEr.has(f) && !inReeks.has(maandMetBedrag(f.datum, f.bedrag))), AUTOMATISCH)

  // Viel de databank weg tussen een factuur en haar regel, dan staat ze er zonder omschrijving.
  const half = facturen.flatMap((f) => { const r = er.find((x) => x.voorstel_sleutel === `${id}:${f.sleutel}` && x.status === 'te_versturen' && vanDitPlan(x)); return r ? [{ f, id: r.id }] : [] })
  const metRegel = new Set(((half.length ? rijOfFout(await admin.from('invoice_lines').select('invoice_id').in('invoice_id', half.map((h) => h.id))) : []) as { invoice_id: string }[] | null ?? []).map((r) => r.invoice_id))
  for (const h of half.filter((x) => !metRegel.has(x.id))) {
    const { error } = await admin.from('invoice_lines').insert({ invoice_id: h.id, ...regelVan(h.f) })
    if (error) nietGelukt.push(h.f)
    else ids.push(h.id)
  }
  return { ids, nietGelukt }
}

const AUTOMATISCH = { note: 'Automatisch gepland uit het getekende contract. Kijk titel, omschrijving en bedrag na voor je factureert.', bron: 'Automatisch gepland uit het getekende contract' }

type BestaandeRij = { voorstel_sleutel: string | null; invoice_month: string | null; invoice_date: string | null; amount_excl: number | null; status: string; gebundeld_in: string | null }
const maandMetBedrag = (dag: string, bedrag: number | string | null | undefined) => `${dag.slice(0, 7)}|${Math.round(Number(bedrag ?? 0) * 100)}`

/**
 * Welke van deze facturen staan er al? Eerst op sleutel, dan op dezelfde maand met hetzelfde bedrag. Elke bestaande factuur
 * telt voor één: van voorschot en saldo met hetzelfde bedrag in dezelfde maand blijft de tweede dus ontbreken.
 */
function wieStaatEr(bestaand: BestaandeRij[], contractId: string, facturen: PlanFactuur[]): Set<PlanFactuur> {
  const over = bestaand.filter(factuurBestaat), er = new Set<PlanFactuur>()
  const zoek = (past: (r: BestaandeRij, f: PlanFactuur) => boolean) => {
    for (const f of facturen) {
      const i = er.has(f) ? -1 : over.findIndex((r) => past(r, f))
      if (i >= 0) { over.splice(i, 1); er.add(f) }
    }
  }
  zoek((r, f) => r.voorstel_sleutel === `${contractId}:${f.sleutel}`)
  zoek((r, f) => maandMetBedrag(r.invoice_month ?? String(r.invoice_date ?? ''), r.amount_excl) === maandMetBedrag(f.datum, f.bedrag))
  return er
}

const maandenVan = async (admin: Admin, reeksen: RecurringInvoice[]): Promise<ReeksMaandRij[]> =>
  reeksen.length ? (rijOfFout(await admin.from('recurring_invoice_months').select('*').in('recurring_id', reeksen.map((r) => r.id))) ?? []) as ReeksMaandRij[] : []

type ReeksMaandRij = { recurring_id: string; month: string; amount_excl?: number | string | null; billing_date?: string | null; invoice_id?: string | null; verwijderd_op?: string | null; cancelled_at?: string | null; status?: string | null }

/** Wat een maandreeks van het contract in deze factuurmaanden al klaarzet, als `JJJJ-MM|centen`. Weggehaalde maanden tellen niet. */
export function maandenVanReeksen(reeksen: RecurringInvoice[], rijen: ReeksMaandRij[], factuurmaanden: string[]): Set<string> {
  const uit = new Set<string>()
  for (const r of reeksen) for (const fm of new Set(factuurmaanden)) {
    // De maand van januari kan op 31 december gefactureerd worden: ook de maand erna nakijken.
    const [j, m] = fm.split('-').map(Number)
    for (const maand of [fm, new Date(Date.UTC(j, m, 1)).toISOString().slice(0, 7)]) {
      const rij = rijen.find((x) => x.recurring_id === r.id && String(x.month).slice(0, 7) === maand)
      if (!recurringActiveInMonth(r, maand) || rij?.invoice_id || rij?.verwijderd_op || rij?.cancelled_at || rij?.status === 'geannuleerd') continue
      if (String(rij?.billing_date ?? billingDateFor(maand, r.invoice_day)).slice(0, 7) !== fm) continue
      uit.add(`${fm}|${Math.round(Number(rij?.amount_excl ?? r.amount_excl ?? 0) * 100)}`)
    }
  }
  return uit
}

export type VoorstelFactuur = PlanFactuur & { bestaat: boolean }
export type FactuurVoorstel = {
  facturen: VoorstelFactuur[]; totaal: number; ontbreekt: string[]; opmerkingen: string[]
  getekend: boolean; bestelbon: string | null; klantId: string | null; gelezen: boolean
}

/**
 * Slim invullen: het contract lezen (ook als het nog niet getekend is of al
 * facturen heeft) en de facturen voorstellen. Wat er al staat (zelfde sleutel, of dezelfde maand
 * met hetzelfde bedrag, ook uit een maandreeks) is aangeduid, zodat je het niet dubbel toevoegt.
 * Zette de brandingofferte van dit project of de deal al facturen klaar, dan staat niets vanzelf aangevinkt: de app weet niet
 * welk deel van het contract daar al in zit.
 */
export async function voorstelFacturen(admin: Admin, contractId: string): Promise<FactuurVoorstel> {
  const { plan, aiFout, contract } = await berekenPlan(admin, contractId, { terugvalVandaag: true })
  const [{ data: bestaand, error: fe }, { data: reeksen, error: re }, perContract, perDeal] = await Promise.all([
    admin.from('invoices').select('voorstel_sleutel, invoice_month, invoice_date, amount_excl, status, gebundeld_in').eq('contract_id', contractId),
    admin.from('recurring_invoices').select('*').eq('contract_id', contractId).is('deleted_at', null),
    brandingFacturenVan(admin, [contractId]), dealFacturenVan(admin, [contractId]),
  ])
  if (fe || re) throw new Error((fe ?? re).message)
  const branding = perContract.get(contractId)?.facturen ?? [], deal = perDeal.get(contractId)?.facturen ?? []
  const er = wieStaatEr((bestaand ?? []) as BestaandeRij[], contractId, plan.facturen)
  const inReeks = maandenVanReeksen((reeksen ?? []) as RecurringInvoice[], await maandenVan(admin, (reeksen ?? []) as RecurringInvoice[]), plan.facturen.map((f) => f.datum.slice(0, 7)))
  const facturen = plan.facturen.map((f) => ({ ...f, bestaat: branding.length + deal.length > 0 || er.has(f) || inReeks.has(maandMetBedrag(f.datum, f.bedrag)) }))
  if (branding.length) plan.opmerkingen.unshift(`De aanvaarde brandingofferte van dit project zette al ${branding.length === 1 ? '1 factuur' : `${branding.length} facturen`} klaar (samen ${formatEuro(brandingSom(branding))} excl. btw). Daarom staat hier niets aangevinkt: kies enkel wat daar nog niet in zit.`)
  if (deal.length) plan.opmerkingen.unshift(`De app zette voor deze deal al ${deal.length === 1 ? '1 factuur' : `${deal.length} facturen`} klaar (${deal.map((f) => f.description).join(', ')}). Daarom staat hier niets aangevinkt: kies enkel wat daar nog niet in zit.`)
  return {
    facturen, totaal: plan.totaal, ontbreekt: plan.ontbreekt, opmerkingen: plan.opmerkingen,
    getekend: canonicalStatus(String(contract.status ?? '')) === 'getekend',
    bestelbon: typeof contract.bestelbon_nummer === 'string' && contract.bestelbon_nummer.trim() ? contract.bestelbon_nummer.trim() : null,
    klantId: (contract.client_id as string | null) ?? null, gelezen: !aiFout,
  }
}

const ISO = /^\d{4}-\d{2}-\d{2}$/

/** Wat het team in het voorstel koos en eventueel aanpaste, nagekeken: hoogstens 60 per keer. Een opgeschreven plan lezen we altijd helemaal. */
export function leesGekozenFacturen(invoer: unknown, hoogstens = 60): { facturen: PlanFactuur[]; fout: string | null } {
  const lijst = Array.isArray(invoer) ? invoer : []
  if (!lijst.length) return { facturen: [], fout: 'Kies minstens één factuur.' }
  if (lijst.length > hoogstens) return { facturen: [], fout: `Kies hoogstens ${hoogstens} facturen per keer.` }
  const uit: PlanFactuur[] = []
  for (const r of lijst as Record<string, unknown>[]) {
    const titel = String(r.titel ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)
    const datum = String(r.datum ?? '')
    const bedrag = Math.round(Number(r.bedrag) * 100) / 100
    const btw = Number(r.btw)
    const sleutel = String(r.sleutel ?? '')
    if (!titel) return { facturen: [], fout: 'Elke factuur heeft een titel nodig.' }
    if (!ISO.test(datum)) return { facturen: [], fout: `Kijk de datum na bij "${titel}".` }
    if (!Number.isFinite(bedrag) || bedrag <= 0 || bedrag > 10_000_000) return { facturen: [], fout: `Kijk het bedrag na bij "${titel}".` }
    if (!Number.isFinite(btw) || btw < 0 || btw > 100) return { facturen: [], fout: `Kijk de btw na bij "${titel}".` }
    if (!/^[\w:.-]{1,60}$/.test(sleutel)) return { facturen: [], fout: 'Onbekende factuur.' }
    const van = ISO.test(String(r.van ?? '')) ? String(r.van) : datum
    const tot = ISO.test(String(r.tot ?? '')) ? String(r.tot) : datum
    uit.push({
      sleutel, titel, datum, bedrag, btw, van, tot,
      periode: String(r.periode ?? datum.slice(0, 7)).slice(0, 40) || datum.slice(0, 7),
      omschrijving: String(r.omschrijving ?? '').trim().slice(0, 4000),
      eenheid: r.eenheid === 'maand' ? 'maand' : 'forfait', post: Number.isInteger(r.post) ? Number(r.post) : 0,
    })
  }
  return { facturen: uit, fout: null }
}

/** De gekozen facturen toevoegen als "Te factureren". Wat er al staat, wordt overgeslagen. */
export async function voegFacturenToe(admin: Admin, contractId: string, invoer: unknown, opties: { door?: string | null; userId?: string | null } = {}): Promise<{ toegevoegd: number; overgeslagen: number }> {
  const { data: contract, error: contractFout } = await admin.from('contracts').select('*').eq('id', contractId).maybeSingle()
  nietTeLezen(contractFout)
  if (!contract) throw new Error('Contract niet gevonden')
  if (!contract.client_id) throw new Error('Koppel eerst een klant aan het contract: een factuur hoort altijd bij een klant.')
  const { facturen, fout } = leesGekozenFacturen(invoer)
  if (fout) throw new Error(fout)
  const { ids, nietGelukt, fout: bewaarFout } = await bewaarFacturen(admin, contract, String(contract.client_id), facturen, {
    ...opties, note: 'Toegevoegd uit het contract (slim invullen). Kijk titel, omschrijving en bedrag na voor je factureert.', bron: 'Slim ingevuld uit het contract',
  })
  if (ids.length) {
    await logContractEvent(admin, contractId, 'facturen_gepland', { actor: opties.door ?? 'systeem', meta: { aantal: ids.length, bron: 'slim invullen' } })
    await logAudit({
      action: 'contract.facturen_toegevoegd', entityType: 'contract', entityId: contractId,
      summary: `${ids.length} ${ids.length === 1 ? 'factuur' : 'facturen'} toegevoegd uit "${contract.title ?? contractId}" (slim invullen)`,
      actorUserId: opties.userId ?? null, actorEmail: opties.door ?? null, metadata: { invoice_ids: ids },
    }).catch(() => {})
    try { revalidatePath(`/admin/contracts/${contractId}`); revalidatePath('/admin/invoices') } catch { /* buiten een request */ }
  }
  if (nietGelukt.length) {
    if (!ids.length) throw new Error(bewaarFout)
    // Opnieuw toevoegen kan veilig: wat er al staat, komt niet dubbel. Kort houden: een lange melding toont safeMessage niet.
    const welke = nietGelukt.length === 1 ? `Niet gelukt: ${nietGelukt[0].titel.slice(0, 60)}` : `${nietGelukt.length} zijn niet gelukt`
    throw new Error(`${ids.length} van de ${facturen.length} facturen staan bij Te factureren. ${welke}. Klik nog eens op toevoegen, wat er al staat komt niet dubbel.`)
  }
  return { toegevoegd: ids.length, overgeslagen: facturen.length - ids.length }
}

/** Voor waitUntil: nooit gooien, enkel loggen. */
export function planNaOndertekening(admin: Admin, contractId: string, door?: string | null): Promise<void> {
  // Werking versie 3, fase 5: bracht iemand deze klant aan (bron Doorverwezen), dan een cadeautaak in de Agenda.
  const cadeau = import('@/lib/sales/doorverwijzing-server').then((m) => m.cadeauNaTekenen(admin as never, { contractId })).catch((e) => { console.warn('[doorverwijzing]', e instanceof Error ? e.message : e); return 0 })
  const plan = planFacturenUitContract(admin, contractId, { door }).then((r) => {
    if (r.status === 'onvolledig') console.warn('[facturen plannen] onvolledig:', contractId, r.ontbreekt.join(', '))
  }).catch(async (e) => {
    const fout = e instanceof Error ? e.message : String(e)
    console.error('[facturen plannen]', contractId, fout)
    await log(admin, contractId, null, 'fout', {}, fout)
  })
  return Promise.all([plan, cadeau]).then(() => undefined)
}
