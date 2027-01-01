import 'server-only'
import { revalidatePath } from 'next/cache'
import type { createAdminSupabaseClient } from '@/lib/supabase/server'
import { factuurBestaat, inclFromExcl } from '@/lib/invoices'
import { leesInstellingen } from '@/lib/instellingen/laden'
import { betaaltermijnVan } from '@/lib/bedrijven/betaaltermijn-server'
import { berekenRegel } from '@/lib/facturen/regels'
import { bewaarMetRegels } from '@/lib/facturatie/factuur-bewaren'
import { eigenFacturatie, uitContract, type ContractFactuur } from '@/lib/facturatie/contract-facturen-server'
import { brandingSom } from '@/lib/branding/model'
import { AlViaContract, contractStaatVoor, verrekening, vervaldag, auditOpFactuur, auditRegels, workflowRegels, opFactuur, totaalVan, type ContractBijDeal, type FactuurRegel } from './facturatie'
import { klantBtwVerlegd } from '@/lib/facturen/btw-klant-server'

/**
 * Facturen van NextGenSolutions (nieuwe werking fase 5). Ze komen bij Te
 * factureren, zoals de facturen uit een contract; versturen blijft altijd een
 * mens. De sleutel (`ngs-audit:<deal>`, `ngs-workflow:<id>`) maakt dat er nooit
 * twee komen, ook niet bij twee klikken tegelijk.
 */
type Admin = ReturnType<typeof createAdminSupabaseClient>
const SOLUTIONS = 'nextgensolutions'
const vandaag = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Brussels', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const eur = (n: number) => n.toLocaleString('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })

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

/** Eén factuur bij Te factureren met haar regels. Bestaat de sleutel al, dan die factuur. */
async function zetFactuur(admin: Admin, o: { clientId: string; sleutel: string; titel: string; regels: FactuurRegel[]; note: string; door: string | null }): Promise<string> {
  const inst = await leesInstellingen(true)
  const btw = await klantBtwVerlegd(admin, o.clientId) ? 0 : inst.facturatie.standaard_btw_pct
  const termijn = await betaaltermijnVan(admin, SOLUTIONS)
  const dag = vandaag()
  const bedrag = totaalVan(o.regels)
  const id = await bewaarMetRegels(admin, {
    client_id: o.clientId, invoice_date: dag, invoice_month: dag.slice(0, 7), description: o.titel,
    amount_excl: bedrag, vat_pct: btw, amount_incl: inclFromExcl(bedrag, btw), contract_bedrag_excl: bedrag,
    status: 'te_versturen', source: 'ngs', kind: 'client', factuur_type: 'eenmalig', currency: 'EUR',
    payment_term_days: termijn, due_date: vervaldag(dag, termijn), betaalstatus: 'niet_betaald', betaald_bedrag: 0,
    note: o.note, voorstel_sleutel: o.sleutel, bedrijf: SOLUTIONS,
  }, opFactuur(o.regels).map((r, i) => ({
    volgnr: i + 1, artikel: r.artikel, omschrijving: r.omschrijving, aantal: 1, eenheid: 'forfait',
    prijs_excl: r.prijs, btw_pct: btw, korting_pct: 0, korting_eur: r.korting, is_extra: false, classificatie: 'dienst', bedrijf: SOLUTIONS,
  })), invoeg)
  if (id === 'dubbel') {
    const { data, error } = await admin.from('invoices').select('id').eq('voorstel_sleutel', o.sleutel).not('status', 'in', '(geannuleerd,gecrediteerd)').maybeSingle()
    if (error) throw new Error(error.message)
    return String((data as { id: string } | null)?.id ?? '')
  }
  try { await admin.from('invoice_wijzigingen').insert({ invoice_id: id, actie: 'aangemaakt', veld: 'bron', oud: null, nieuw: o.note, actor_email: o.door }) } catch { /* */ }
  try { revalidatePath('/admin/invoices'); revalidatePath('/admin') } catch { /* buiten een request */ }
  return id
}

async function tijdlijn(admin: Admin, dealId: string | null, tekst: string, door: string | null) {
  if (dealId) await admin.from('ngs_deal_notities').insert({ deal_id: dealId, tekst, soort: 'systeem', door })
}

/**
 * De contracten van een deal die zelf al facturen of een maandreeks hebben (die van de audit of een workflow tellen niet, ook
 * niet als het team ze aan het contract hing). Een contract hoort bij de deal op het contract zelf, als gekozen getekend
 * voorstel, of via de kaart van de deal in de Pipeline.
 */
async function contractenMetFacturen(admin: Admin, deal: { id: string; audit_contract_id: string | null }): Promise<(ContractBijDeal & { facturen: ContractFactuur[] })[]> {
  const [c, k] = await Promise.all([
    admin.from('contracts').select('id').eq('ngs_deal_id', deal.id),
    admin.from('opdrachten').select('contract_id').eq('ngs_deal_id', deal.id),
  ])
  if (c.error || k.error) throw new Error((c.error ?? k.error)!.message)
  const ids = [...new Set([deal.audit_contract_id, ...((c.data ?? []) as { id: string }[]).map((x) => x.id), ...((k.data ?? []) as { contract_id: string | null }[]).map((x) => x.contract_id)])].filter((x): x is string => !!x)
  if (!ids.length) return []
  const [{ data, error }, { facturen, reeksen }] = await Promise.all([admin.from('contracts').select('id, ngs_deal_id, ngs_soort, bedrijf').in('id', ids), eigenFacturatie(admin, ids)])
  if (error) throw new Error(error.message)
  const eigen = facturen.filter(uitContract)
  return ((data ?? []) as (ContractBijDeal & { id: string })[])
    .filter((x) => [...eigen, ...reeksen].some((f) => f.contract_id === x.id))
    .map((x) => ({ ...x, facturen: eigen.filter((f) => f.contract_id === x.id) }))
}

/**
 * De auditfactuur, vooraf: zodra de deal naar Audit gaat. Enkel met een klant en
 * een prijs; een tweede keer (terug en weer naar Audit) maakt geen tweede factuur.
 * Lukt een stap niet, dan een fout: opnieuw proberen maakt af wat ontbreekt.
 */
export async function maakAuditFactuur(admin: Admin, dealId: string, door: string | null): Promise<{ id: string; bedrag: number } | null> {
  const { data, error } = await admin.from('ngs_deals').select('id, bedrijf, client_id, processen, audit_prijs, audit_factuur_id, audit_contract_id').eq('id', dealId).maybeSingle()
  if (error) throw new Error(error.message)
  const d = data as { id: string; bedrijf: string; client_id: string | null; processen: number | null; audit_prijs: number | null; audit_factuur_id: string | null; audit_contract_id: string | null } | null
  if (!d || d.audit_factuur_id || !d.client_id || !(Number(d.audit_prijs) > 0)) return null
  if ((await contractenMetFacturen(admin, d)).some((c) => contractStaatVoor(c, 'audit'))) throw new AlViaContract('auditfactuur')
  const regels = auditRegels(d.processen, Number(d.audit_prijs))
  const id = await zetFactuur(admin, { clientId: d.client_id, sleutel: `ngs-audit:${d.id}`, titel: `Audit ${d.bedrijf}`, regels, note: `Audit van NextGenSolutions (${d.bedrijf})`, door })
  if (!id) return null
  // Zonder de factuur op de deal verrekent de eerste workflow de audit niet.
  const { error: kf } = await admin.from('ngs_deals').update({ audit_factuur_id: id, updated_at: new Date().toISOString() }).eq('id', d.id)
  if (kf) throw new Error(kf.message)
  await tijdlijn(admin, d.id, `Auditfactuur bij Te factureren (${eur(totaalVan(regels))})`, door)
  return { id, bedrag: totaalVan(regels) }
}

type Factuur = { amount_excl: number | null; status: string; cancelled_at: string | null; gebundeld_in: string | null }
async function leesFactuur(admin: Admin, id: string): Promise<Factuur | null> {
  const { data, error } = await admin.from('invoices').select('amount_excl, status, cancelled_at, gebundeld_in').eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  return data as Factuur | null
}
/** Bestaat ze nog? Samengevoegd met een andere factuur: dan telt of die nog bestaat. */
async function telt(admin: Admin, f: Factuur | null): Promise<boolean> {
  const h = f?.gebundeld_in ? await leesFactuur(admin, f.gebundeld_in) : f
  return !!h && factuurBestaat(h)
}
/** Welke andere workflow van deze deal verrekende de audit? Enkel zolang haar factuur er nog is: geannuleerd of weg = de klant kreeg niets terug. */
async function verrekendDoor(admin: Admin, dealId: string, workflowId: string): Promise<{ naam: string } | null> {
  const { data, error } = await admin.from('ngs_workflows').select('id, naam, factuur_id').eq('deal_id', dealId).gt('verrekend_bedrag', 0).neq('id', workflowId)
  if (error) throw new Error(error.message)
  const anderen = ((data ?? []) as { naam: string; factuur_id: string | null }[]).filter((w) => w.factuur_id)
  const tellen = await Promise.all(anderen.map(async (w) => telt(admin, await leesFactuur(admin, w.factuur_id!))))
  return anderen.find((_, i) => tellen[i]) ?? null
}

/**
 * Een geannuleerde factuur van een workflow terugzetten: verrekende een andere workflow de audit intussen, dan zou de klant
 * ze twee keer terugkrijgen. Geeft de uitleg terug, of null.
 */
export async function auditElders(admin: Admin, invoiceId: string): Promise<string | null> {
  const { data, error } = await admin.from('ngs_workflows').select('id, deal_id').eq('factuur_id', invoiceId).gt('verrekend_bedrag', 0).limit(1)
  if (error) throw new Error(error.message)
  const w = (data as { id: string; deal_id: string | null }[] | null)?.[0]
  const ander = w?.deal_id ? await verrekendDoor(admin, w.deal_id, w.id) : null
  return ander ? `De audit is intussen verrekend op de factuur van ${ander.naam}.` : null
}

/** Een workflow met een prijs, maar zonder klant op het project of de deal: zonder klant is er geen factuur. */
export class GeenKlant extends Error {}

/**
 * De factuur van een workflow, zodra ze naar Oplevering gaat. De eerste workflow
 * van de deal met een factuur verrekent de audit (hoogstens haar eigen bedrag).
 * Lukt een stap niet, dan een fout: opnieuw proberen maakt af wat ontbreekt.
 */
export async function maakWorkflowFactuur(admin: Admin, workflowId: string, door: string | null): Promise<{ id: string; bedrag: number; verrekend: number } | null> {
  const { data, error } = await admin.from('ngs_workflows').select('id, deal_id, project_id, naam, oplossing, prijs, factuur_id').eq('id', workflowId).maybeSingle()
  if (error) throw new Error(error.message)
  const w = data as { id: string; deal_id: string | null; project_id: string | null; naam: string; oplossing: string | null; prijs: number | null; factuur_id: string | null } | null
  if (!w || w.factuur_id || !(Number(w.prijs) > 0)) return null
  const [{ data: p, error: pf }, { data: dl, error: df }] = await Promise.all([
    w.project_id ? admin.from('ngs_projecten').select('client_id').eq('id', w.project_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    w.deal_id ? admin.from('ngs_deals').select('id, client_id, audit_factuur_id, audit_prijs, audit_contract_id').eq('id', w.deal_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ])
  // Zonder deze gegevens zou de audit niet verrekend worden: dan liever nog geen factuur.
  if (pf || df) throw new Error((pf ?? df)!.message)
  const deal = dl as { id: string; client_id: string | null; audit_factuur_id: string | null; audit_prijs: number | null; audit_contract_id: string | null } | null
  const clientId = (p as { client_id: string | null } | null)?.client_id ?? deal?.client_id ?? null
  if (!clientId) throw new GeenKlant('Deze workflow hangt aan geen klant.')
  const contracten = deal ? await contractenMetFacturen(admin, deal) : []
  if (contracten.some((c) => contractStaatVoor(c, 'implementatie'))) throw new AlViaContract('factuur voor deze workflow')

  // Verrekening: enkel als de audit gefactureerd is (niet geannuleerd) en nog geen andere workflow ze verrekende.
  let auditBedrag = 0
  if (deal?.audit_factuur_id) {
    const [a, verrekend, lijnen] = await Promise.all([
      leesFactuur(admin, deal.audit_factuur_id),
      verrekendDoor(admin, deal.id, w.id),
      // Enkel haar eigen regels: een andere audit kan erin samengevoegd zijn.
      admin.from('invoice_lines').select('artikel, aantal, prijs_excl, korting_pct, korting_eur').eq('invoice_id', deal.audit_factuur_id).is('gebundeld_uit', null),
    ])
    if (lijnen.error) throw new Error(lijnen.error.message)
    if (a && !verrekend && await telt(admin, a)) {
      const regels = ((lijnen.data ?? []) as Record<string, unknown>[]).map((r) => ({ artikel: r.artikel as string | null, excl: berekenRegel({ aantal: Number(r.aantal ?? 1), prijs_excl: Number(r.prijs_excl ?? 0), btw_pct: 0, korting_pct: Number(r.korting_pct ?? 0), korting_eur: Number(r.korting_eur ?? 0) }).excl }))
      auditBedrag = auditOpFactuur(Number(a.amount_excl ?? 0), regels, deal.audit_prijs)
    }
  }
  // Stond de audit op haar eigen contract, dan verrekent de eerste workflow die: hoogstens de prijs van de audit.
  const viaContract = contracten.filter((c) => contractStaatVoor(c, 'audit')).flatMap((c) => c.facturen)
  if (deal && !auditBedrag && viaContract.length && Number(deal.audit_prijs) > 0 && !(await verrekendDoor(admin, deal.id, w.id))) auditBedrag = Math.min(brandingSom(viaContract), Number(deal.audit_prijs))
  const v = verrekening(auditBedrag, Number(w.prijs))
  const regels = workflowRegels(w.naam, w.oplossing, Number(w.prijs), v.verrekend)
  const id = await zetFactuur(admin, { clientId, sleutel: `ngs-workflow:${w.id}`, titel: w.naam, regels, note: `Workflow van NextGenSolutions: ${w.naam}`, door })
  if (!id) return null
  const { error: kf } = await admin.from('ngs_workflows').update({ factuur_id: id, verrekend_bedrag: v.verrekend || null, updated_at: new Date().toISOString() }).eq('id', w.id)
  if (kf) throw new Error(kf.message)
  await tijdlijn(admin, w.deal_id, `${w.naam}: factuur bij Te factureren (${eur(v.teFactureren)}${v.verrekend ? `, audit verrekend: ${eur(v.verrekend)}` : ''})`, door)
  return { id, bedrag: v.teFactureren, verrekend: v.verrekend }
}
