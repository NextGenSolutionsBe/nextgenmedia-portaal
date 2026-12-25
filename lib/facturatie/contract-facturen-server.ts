import 'server-only'
import { factuurBestaat } from '@/lib/invoices'
import { rijenBijIds } from '@/lib/alle-rijen'
import { contractStaatVoor, type ContractBijDeal } from '@/lib/ngs/facturatie'
import type { BrandingBijContract, BrandingRij } from '@/lib/branding/server'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

export type ContractFactuur = { id: string; contract_id: string; amount_excl: number | string | null; status: string; gebundeld_in: string | null; voorstel_sleutel: string | null }

/** Zette de app een factuur klaar uit een brandingofferte of een deal, dan komt ze niet uit het contract, ook niet als het team ze eraan hing. */
export const uitContract = (f: ContractFactuur) => !/^(branding|ngs-audit|ngs-workflow):/.test(f.voorstel_sleutel ?? '')

/**
 * De facturen (geannuleerde tellen niet, samengevoegde wel) en maandreeksen die aan deze contracten zelf hangen. Zet de app
 * facturen klaar voor werk dat al in een contract kan zitten, dan vraagt ze het eerst hier. Lukt het lezen niet, dan is dat
 * een fout: nooit iets klaarzetten alsof er nog niets staat.
 */
export async function eigenFacturatie(admin: Admin, contractIds: string[]): Promise<{ facturen: ContractFactuur[]; reeksen: { contract_id: string }[] }> {
  if (!contractIds.length) return { facturen: [], reeksen: [] }
  const [f, r] = await Promise.all([
    admin.from('invoices').select('id, contract_id, amount_excl, status, gebundeld_in, voorstel_sleutel').in('contract_id', contractIds),
    admin.from('recurring_invoices').select('contract_id, deleted_at').in('contract_id', contractIds),
  ])
  if (f.error || r.error) throw new Error((f.error ?? r.error).message)
  return {
    facturen: ((f.data ?? []) as ContractFactuur[]).filter(factuurBestaat),
    reeksen: ((r.data ?? []) as { contract_id: string; deleted_at: string | null }[]).filter((x) => !x.deleted_at),
  }
}

/**
 * Per contract de facturen die de audit en de workflows van zijn deal al klaarzetten (geannuleerde tellen niet, samengevoegde
 * wel). Ze hangen niet aan het contract zelf: wie telt wat er al staat, vraagt ze hier bij, zoals bij een brandingofferte.
 * De deal staat op het contract, op de kaart in de Pipeline, of koos het contract als getekend voorstel.
 */
export async function dealFacturenVan(admin: Admin, contractIds: string[]): Promise<Map<string, BrandingBijContract>> {
  const [contracten, kaarten, gekozen] = await Promise.all([
    rijenBijIds<ContractBijDeal & { id: string }>(contractIds, (blok, van, tot) => admin.from('contracts').select('id, ngs_deal_id, ngs_soort, bedrijf').in('id', blok).order('id').range(van, tot)),
    rijenBijIds<{ contract_id: string; ngs_deal_id: string | null }>(contractIds, (blok, van, tot) => admin.from('opdrachten').select('contract_id, ngs_deal_id').in('contract_id', blok).order('id').range(van, tot)),
    rijenBijIds<{ id: string; audit_contract_id: string }>(contractIds, (blok, van, tot) => admin.from('ngs_deals').select('id, audit_contract_id').in('audit_contract_id', blok).order('id').range(van, tot)),
  ])
  const dealsVan = (c: { id: string; ngs_deal_id: string | null }) => [c.ngs_deal_id, ...kaarten.filter((k) => k.contract_id === c.id).map((k) => k.ngs_deal_id), ...gekozen.filter((d) => d.audit_contract_id === c.id).map((d) => d.id)]
  const deals = [...new Set(contracten.flatMap(dealsVan))].filter((x): x is string => !!x)
  const workflows = await rijenBijIds<{ id: string; deal_id: string; verrekend_bedrag: number | string | null }>(deals, (blok, van, tot) => admin.from('ngs_workflows').select('id, deal_id, verrekend_bedrag').in('deal_id', blok).order('volgorde').order('id').range(van, tot))
  const werk = [
    ...deals.map((id) => ({ deal: id, soort: 'audit' as const, sleutel: `ngs-audit:${id}`, verrekend: 0 })),
    ...workflows.map((w) => ({ deal: w.deal_id, soort: 'implementatie' as const, sleutel: `ngs-workflow:${w.id}`, verrekend: Number(w.verrekend_bedrag ?? 0) })),
  ]
  const facturen = (await rijenBijIds<BrandingRij & { contract_bedrag_excl: number | string | null; voorstel_sleutel: string }>(werk.map((w) => w.sleutel), (blok, van, tot) => admin.from('invoices').select('id, description, amount_excl, contract_bedrag_excl, status, gebundeld_in, voorstel_sleutel').in('voorstel_sleutel', blok).order('id').range(van, tot), 100)).filter(factuurBestaat)
    // Kilometers en andere extra kosten horen niet bij de waarde van een contract.
    .map((f) => ({ ...f, amount_excl: f.contract_bedrag_excl ?? f.amount_excl }))
  return new Map(contracten.map((c) => {
    const klaar = werk.filter((w) => dealsVan(c).includes(w.deal) && contractStaatVoor(c, w.soort)).flatMap((w) => facturen.filter((f) => f.voorstel_sleutel === w.sleutel).map((f) => ({ f, verrekend: w.verrekend })))
    // Zonder contractwaarde weten we enkel van een contract voor de audit dat de auditfactuur volstaat.
    return [c.id, { facturen: klaar.map((x) => x.f), verrekend: klaar.reduce((n, x) => n + x.verrekend, 0), aanvaard: c.ngs_soort === 'audit' ? 0 : null }]
  }))
}
