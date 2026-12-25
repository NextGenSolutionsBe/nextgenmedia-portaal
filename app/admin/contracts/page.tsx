export const dynamic = 'force-dynamic'

import { leesPersoon } from '@/lib/instellingen/laden'
import { lijstWeergave } from '@/lib/bedrijven/weergave'
import { BedrijfFilterChip } from '@/components/admin/bedrijf-filter-chip'
import { pastBijFilter } from '@/lib/bedrijven/model'
import { rijVanVast } from '@/lib/bedrijven/afscherming'
import { klantenVoor, vastVoor } from '@/lib/bedrijven/afscherming-server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { ContractsClient, type Contract } from './contracts-client'
import { typeNamen } from '@/lib/contracten/db'
import { leesActorNamen } from '@/lib/actor-namen'
import { laadAflettering } from '@/lib/contracten/aflettering-server'
import { mailStatusVan } from '@/lib/contracten/mailstatus'
import { contractVerantwoordelijke } from '@/lib/contracten/verantwoordelijke'
import { stopBijLeesfout } from '@/lib/leesfout'

async function getContracts() {
  const admin = createAdminSupabaseClient()

  // Alles wat niet van elkaar afhangt tegelijk; daarna enkel nog wat de lijst van
  // contracten nodig heeft (aflettering en namen). Vroeger waren dat negen rondes na elkaar.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const veilig = async <T,>(vraag: () => PromiseLike<{ data: any }>): Promise<T[]> => { try { return ((await vraag()).data ?? []) as T[] } catch { return [] } }
  const [gelezen, { data: clients }, { data: templates }, invoiceRows, mails, kaarten, sigs, contracttypes] = await Promise.all([
    // select('*') zodat ontbrekende kolommen (template_id vóór migratie) nooit breken.
    admin.from('contracts').select('*').order('created_at', { ascending: false }).limit(1000),
    admin.from('clients').select('id, company_name').order('company_name'),
    admin.from('contract_templates').select('id, name').order('name'),
    // Facturen apart ophalen (resilient: contract_id kan ontbreken vóór migratie).
    veilig<{ contract_id: string | null; status: string }>(() => admin.from('invoices').select('contract_id, status').not('contract_id', 'is', null).limit(5000)),
    veilig<{ contract_id: string; status: string | null; created_at: string; provider_status: string | null }>(() => admin.from('email_messages').select('contract_id, status, created_at, provider_status').not('contract_id', 'is', null).order('created_at', { ascending: false }).limit(5000)),
    // Verantwoordelijke per contract = die van zijn projectkaart.
    veilig<{ contract_id: string; verantwoordelijke: string | null }>(() => admin.from('opdrachten').select('contract_id, verantwoordelijke').not('contract_id', 'is', null).limit(5000)),
    // Welke contracten tekende de klant zelf in de app? Enkel die wachten op onze handtekening.
    veilig<{ contract_id: string | null }>(() => admin.from('contract_signatures').select('contract_id').limit(5000)),
    // Keuzelijst voor het contracttype-filter (valt vóór de migratie terug op de startlijst).
    typeNamen(admin),
  ])
  stopBijLeesfout(gelezen)
  const contracts = gelezen.data

  // Aflettering (contractwaarde ↔ facturen) en mailstatus: berekend uit de actuele gegevens, nooit opgeslagen.
  const echte = (contracts ?? []).filter((c) => c.status !== 'template').map((c) => c.id as string)
  const [afl, namen] = await Promise.all([
    laadAflettering(admin, echte).catch(() => new Map() as Awaited<ReturnType<typeof laadAflettering>>), // lijst blijft werken zonder aflettering
    leesActorNamen(admin, (contracts ?? []).map((c) => c.created_by as string | null)),
  ])
  const mailsPer = new Map<string, { status: string | null; created_at: string; provider_status: string | null }[]>()
  for (const m of mails) {
    const l = mailsPer.get(m.contract_id) ?? []; l.push(m); mailsPer.set(m.contract_id, l)
  }

  const clientMap = new Map((clients ?? []).map((c) => [c.id, c]))
  const verantw = new Map<string, string | null>()
  for (const k of kaarten) verantw.set(k.contract_id, contractVerantwoordelijke(k.verantwoordelijke))
  const klantTekendeInApp = new Set<string>()
  for (const sg of sigs) if (sg.contract_id) klantTekendeInApp.add(sg.contract_id)
  // Per contract: aantal gekoppelde + verstuurde facturen.
  const invByContract = new Map<string, { count: number; sent: number }>()
  for (const r of invoiceRows) {
    if (!r.contract_id) continue
    const cur = invByContract.get(r.contract_id) ?? { count: 0, sent: 0 }
    cur.count++
    if (['verstuurd', 'gefactureerd', 'betaald'].includes(r.status)) cur.sent++
    invByContract.set(r.contract_id, cur)
  }

  const enriched: Contract[] = (contracts ?? []).map((c) => {
    const inv = invByContract.get(c.id) ?? { count: 0, sent: 0 }
    const expected = c.expected_invoice_count ?? null
    const invoiceState = inv.count === 0 ? 'none'
      : (expected && inv.sent >= expected) || (!expected && inv.sent >= inv.count && inv.count > 0) ? 'full'
      : 'partial'
    return {
      id: c.id,
      title: c.title,
      status: c.status,
      service_slug: c.service_slug ?? null,
      signed_at: c.signed_at ?? null,
      sent_at: c.sent_at ?? null,
      klant_geopend_op: c.klant_geopend_op ?? null,
      tegengetekend_op: c.tegengetekend_op ?? null,
      klant_tekende_in_app: klantTekendeInApp.has(c.id),
      created_at: c.created_at,
      expires_at: c.expires_at ?? null,
      // start/end bestaan mogelijk niet op een oudere tabel → altijd null-safe.
      start_date: c.start_date ?? null,
      end_date: c.end_date ?? null,
      access_token: c.access_token,
      client_id: c.client_id ?? null,
      template_id: c.template_id ?? null,
      contract_type: c.contract_type ?? null,
      duration_type: c.duration_type ?? null,
      signer_name: c.signer_name ?? null,
      signer_email: c.signer_email ?? null,
      // Looptijdstatus staat los van de ondertekening; vóór de migratie = 'lopend'.
      looptijd_status: c.looptijd_status ?? 'lopend',
      stop_datum: c.stop_datum ?? null,
      stop_reden: c.stop_reden ?? null,
      heeftPdf: !!(c.pdf_path || c.signed_pdf_path),
      invoice_count: inv.count,
      invoice_sent: inv.sent,
      expected_invoice_count: expected,
      invoice_state: invoiceState as 'none' | 'partial' | 'full',
      afl: afl.get(c.id) ? {
        hoofd: afl.get(c.id)!.aflettering.hoofd, afwijking: afl.get(c.id)!.aflettering.afwijking, waarde: afl.get(c.id)!.waarde,
        gefactureerd: afl.get(c.id)!.aflettering.gefactureerdCent / 100, ingepland: afl.get(c.id)!.aflettering.ingeplandCent / 100,
        effectief: afl.get(c.id)!.aflettering.effectiefCent === null ? null : afl.get(c.id)!.aflettering.effectiefCent! / 100,
      } : null,
      mail_status: mailStatusVan(mailsPer.get(c.id) ?? [], c.sent_at ?? null),
      client: clientMap.get(c.client_id) ?? null,
      door: c.created_by ? namen[c.created_by]?.kort ?? null : null,
      verantwoordelijke: verantw.get(c.id) ?? null,
      bedrijf: (c.bedrijf as string | null | undefined) ?? null,
    }
  })

  const makers = new Map((contracts ?? []).map((c) => [c.id as string, (c.created_by as string | null) ?? null]))
  return { makers, contracts: enriched, clients: clients ?? [], templates: templates ?? [], contracttypes }
}

export default async function ContractsPage({ searchParams }: { searchParams: Promise<{ status?: string; tegentekenen?: string; bedrijf?: string }> }) {
  const [{ contracts: alle, makers, clients: alleKlanten, templates, contracttypes }, persoon, sp] = await Promise.all([getContracts(), leesPersoon(), searchParams])
  // Eigen weergave Agency / Media / Solutions (zijbalk), af te zetten met ?bedrijf=alle.
  // Algemeen en nog niet geclassificeerd blijven altijd zichtbaar.
  const w = await lijstWeergave(persoon?.userId, sp?.bedrijf)
  // Wie aan één bedrijf vastzit, ziet enkel wat zeker van dat bedrijf is (en wat hij zelf maakte).
  const vast = await vastVoor(persoon?.userId)
  const mijnKlanten = vast && persoon ? await klantenVoor(persoon.userId, vast) : null
  const contracts = alle.filter((c) => (vast ? rijVanVast(vast, persoon?.userId, { bedrijf: c.bedrijf, created_by: makers.get(c.id) }) : pastBijFilter(w.filter, c.bedrijf)))
  const clients = mijnKlanten ? alleKlanten.filter((k) => mijnKlanten.has(k.id)) : alleKlanten
  const initialStatus = typeof sp?.status === 'string' ? sp.status : 'all'

  return (
    <ContractsClient
      initialStatus={initialStatus}
      initialTegentekenen={sp?.tegentekenen === '1'}
      initialContracts={contracts}
      clients={clients as Array<{ id: string; company_name: string }>}
      templates={templates as Array<{ id: string; name: string }>}
      contracttypes={contracttypes}
      bedrijfChip={<BedrijfFilterChip weergave={w.weergave} alle={w.alle} vast={w.vast} />}
    />
  )
}
