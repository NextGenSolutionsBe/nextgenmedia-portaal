import 'server-only'
import { verschuifMaanden, maandenTussen as maandAfstand } from './maanden'
import { maandInhoud } from './reeks'
import { vervaldagOpFactuur } from '@/lib/facturen/export'
import { isUrenItem } from '@/lib/facturen/contract-stand'
import { recurringActiveInMonth, billingDateFor, btwOfStandaard, inclFromExcl, maandIsGefactureerd, normalizeInvoiceStatus, shiftYM, termijnOfStandaard, type RecurringInvoice } from '@/lib/invoices'
import { alleRijen, rijenBijIds } from '@/lib/alle-rijen'
import { SERVICE_LABELS } from '@/lib/utils'
import { leesInstellingen } from '@/lib/instellingen/laden'
import { samenvoegen } from '@/lib/instellingen/model'
import { leesOmTeWijzigen } from '@/lib/app-instelling'
import { WACHT_LABEL, type WachtOp } from '@/lib/branding/model'
import { bepaalStatus, dagBrussel, ymVan, momentSleutel, magVerplaatsen, verwachtOp, urenMaandVan, OPEN_STATUSSEN, type Moment, type Herkomst } from './planner-model'

/**
 * De ENIGE plek die facturatiemomenten samenstelt. Kalender, lijst en de
 * dashboardkaarten lezen allemaal deze lijst, dus tellen ze altijd gelijk.
 *
 * Bronnen:
 *  - invoices (eenmalige facturen, ook die uit een contract of WAM ontstaan)
 *  - recurring_invoices × maanden (met momentopname per maand als die bestaat)
 *  - (facturen uit een contract zijn gewone invoices met contract_id; de app
 *    leidt niets meer automatisch uit een contract af)
 *  - (WAM-termijnen niet meer: die staan enkel in Vesting)
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

type Klant = { id: string; company_name: string | null; btw_nummer: string | null; email: string | null }

const svc = (s: string | null) => (s ? (SERVICE_LABELS[s] ?? s) : null)
/** De Belgische dag: wat om 00.30 u. vertrok, is van die dag en niet van de dag ervoor. */
const dagVan = dagBrussel

function maandenTussen(van: string, tot: string): string[] {
  const uit: string[] = []
  let m = ymVan(van)
  // Eén maand verder: een reeks op "laatste dag van de maand ervoor" factureert de maand
  // januari op 31 december, die maand moet in een venster tot eind december dus mee.
  const eind = shiftYM(ymVan(tot), 1)
  for (let i = 0; i < 40 && m <= eind; i++) { uit.push(m); m = shiftYM(m, 1) }
  return uit
}

/**
 * `makers`: wie de factuur of reeks aanmaakte (op bronId), enkel voor de server.
 * Lukt een lezing niet, dan een fout: met een halve lijst zouden facturen stil verdwijnen
 * (en de agenda zou hun taken afvinken), en zonder de contracten lijkt een factuur van een niet getekend
 * contract te factureren. Met `streng` (de agenda) is ook wie de facturen verstuurt (Instellingen) nodig:
 * anders verhuizen de taken naar de standaardpersoon.
 */
export async function laadMomenten(admin: Admin, van: string, tot: string, vandaag: string, opties: { streng?: boolean } = {}): Promise<{ momenten: Moment[]; klanten: { id: string; company_name: string }[]; verantwoordelijke: string; makers: Map<string, string | null> }> {
  const maanden = maandenTussen(van, tot)
  type Rij = Record<string, unknown>
  const [inst, klantRijen, facturen, recurring, inVenster, verzet, { data: termijnen }] = await Promise.all([
    opties.streng ? leesOmTeWijzigen(admin, 'facturatie').then((facturatie) => samenvoegen({ facturatie })) : leesInstellingen(),
    alleRijen<Klant>((a, b) => admin.from('clients').select('id, company_name, btw_nummer, email').order('company_name').order('id').range(a, b)),
    alleRijen<Rij>((a, b) => admin.from('invoices').select('*').gte('invoice_date', van).lte('invoice_date', tot).order('invoice_date').order('id').range(a, b)),
    alleRijen<Rij>((a, b) => admin.from('recurring_invoices').select('*').order('id').range(a, b)),
    alleRijen<Rij>((a, b) => admin.from('recurring_invoice_months').select('*').in('month', maanden).order('id').range(a, b)),
    // Een maand die in Facturen naar deze periode verzet werd, ook als het de maand van lang ervoor of erna is.
    alleRijen<Rij>((a, b) => admin.from('recurring_invoice_months').select('*').gte('billing_date', van).lte('billing_date', tot).order('id').range(a, b)),
    // WAM-termijnen staan sinds 4 nov 2026 niet meer in de planner: Marco's WAM-contracten
    // tellen enkel nog in Vesting (23 nov 2026 teruggezet als kaarten), ze worden hier niet gefactureerd.
    Promise.resolve({ data: [] as { id: string; wam_id: string; volgnr: number; periode: string; factuurdatum: string; bedrag_excl: number; btw_pct: number; status: string; betaald_op: string | null; invoice_id: string | null; notitie: string | null }[] }),
  ])
  const maandRijen = [...inVenster, ...verzet.filter((r) => !maanden.includes(String(r.month)))]
  const verantwoordelijke = inst.facturatie.verantwoordelijke_naam || inst.facturatie.clickup_assignee_naam || 'Bram Reinquin'
  const klanten = new Map<string, Klant>(klantRijen.map((k) => [k.id, k]))
  const naam = (id: string | null) => (id ? (klanten.get(id)?.company_name ?? 'Onbekende klant') : 'Geen klant')

  // Contracttitels en -statussen en WAM-namen voor de gekoppelde rijen.
  // De status bepaalt of een contractfactuur al te factureren is (pas na ondertekening).
  const contractIds = new Set<string>()
  for (const i of facturen as { contract_id?: string | null }[]) if (i.contract_id) contractIds.add(i.contract_id)
  for (const r of recurring as { contract_id?: string | null }[]) if (r.contract_id) contractIds.add(r.contract_id)
  const contractTitel = new Map<string, string>()
  const contractStatus = new Map<string, string | null>()
  const wamIds = [...new Set(((termijnen ?? []) as { wam_id: string }[]).map((t) => t.wam_id))]
  const wamInfo = new Map<string, { nr: string; klant: string }>()
  // Een maand met een eigen factuur hoort bij die factuur, ook als die buiten deze periode valt.
  const geladen = new Set(facturen.map((f) => String(f.id)))
  const bestaat = new Set(geladen)
  // Contracten, WAM-info en die facturen tegelijk (ze hangen niet van elkaar af).
  const credits = new Map<string, number>()
  await Promise.all([
    (async () => {
      for (const c of await alleRijen<{ credit_van: string; amount_excl: number | null }>((a, b) => admin.from('invoices').select('id, credit_van, amount_excl').not('credit_van', 'is', null).not('status', 'in', '(geannuleerd,gecrediteerd)').order('id').range(a, b))) credits.set(c.credit_van, (credits.get(c.credit_van) ?? 0) - (Number(c.amount_excl) || 0))
    })(),
    (async () => {
      const elders = (maandRijen as { invoice_id?: string | null }[]).map((m) => m.invoice_id).filter((id): id is string => !!id && !geladen.has(id))
      for (const f of await rijenBijIds<{ id: string }>(elders, (ids, a, b) => admin.from('invoices').select('id').in('id', ids).order('id').range(a, b))) bestaat.add(f.id)
    })(),
    (async () => {
      if (!contractIds.size) return
      for (const c of await rijenBijIds<{ id: string; title: string | null; status: string | null }>([...contractIds], (ids, a, b) => admin.from('contracts').select('id, title, status').in('id', ids).order('id').range(a, b))) { contractTitel.set(c.id, c.title ?? ''); contractStatus.set(c.id, c.status ?? null) }
    })(),
    (async () => {
      if (!wamIds.length) return
      try {
        const { data } = await admin.from('vesting_wam').select('id, nr, klant').in('id', wamIds)
        for (const w of (data ?? []) as { id: string; nr: string; klant: string }[]) wamInfo.set(w.id, { nr: w.nr, klant: w.klant })
      } catch { /* geen WAM-info */ }
    })(),
  ])
  /** Status van het contract; onbekend (verwijderd contract) = geen beperking. */
  const statusVan = (id: string | null | undefined) => (id ? contractStatus.get(id) ?? null : null)

  const uit: Moment[] = []
  const makers = new Map<string, string | null>([...facturen, ...recurring].map((r) => [String(r.id), (r.created_by as string | null) ?? null]))

  // Terugkerende maanden met een eigen item (eigen artikelen/status): de maand
  // wordt dan door dát item voorgesteld — nooit twee keer in de lijst.
  type MaandLink = { recurring_id: string; month: string; invoice_id: string | null }
  const itemVanMaand = new Map<string, MaandLink>()
  for (const r of maandRijen as MaandLink[]) if (r.invoice_id) itemVanMaand.set(r.invoice_id, r)
  const recPerId = new Map((recurring as unknown as (RecurringInvoice & { deleted_at?: string | null })[]).map((r) => [r.id, r]))
  const TYPE_LABEL: Record<string, string> = { eenmalig: 'Eenmalig', voorschot: 'Voorschot', saldo: 'Saldo', terugkerend: 'Terugkerend' }

  // ── Eenmalige facturen ──
  for (const i of facturen) {
    const kind = (i.kind as string | null) ?? 'client'
    if (kind.startsWith('setter')) continue   // afrekeningen die WIJ ontvangen horen niet in onze planner
    const datum = String(i.invoice_date).slice(0, 10)
    const bedrag = Number(i.amount_excl) || 0
    const ontbrekend: string[] = []
    if (!i.client_id) ontbrekend.push('klant ontbreekt')
    const creditVan = i.credit_van ? String((i as { credit_van_nummer?: string | null }).credit_van_nummer ?? '') : null
    if (creditVan === null ? bedrag <= 0 : bedrag >= 0) ontbrekend.push('bedrag ontbreekt')
    let ruwe: string = normalizeInvoiceStatus(i.status as string)
    // Volledig betaald? Dan toont de planner dat ook (groen, "Verstuurd · betaald").
    const betaaldBedrag = Number(i.betaald_bedrag) || 0
    const inclTotaal = Number(i.amount_incl) || 0
    if (ruwe === 'verstuurd' && (i.betaalstatus === 'betaald' || (inclTotaal > 0 && betaaldBedrag >= inclTotaal - 0.005))) ruwe = 'betaald'
    const maandLink = itemVanMaand.get(String(i.id))
    const reeks = maandLink ? recPerId.get(maandLink.recurring_id) : undefined
    // Een maand van een contractreeks met eigen artikelen volgt het contract van die reeks. Gewerkte uren volgen geen contract.
    const cStatus = isUrenItem(i.voorstel_sleutel) ? null : statusVan((i.contract_id as string | null) ?? (reeks as { contract_id?: string | null } | undefined)?.contract_id)
    const status = bepaalStatus({ ruweStatus: ruwe, datum, ontbrekend, vandaag, contractStatus: cStatus, wachtOp: (i.wacht_op as string | null | undefined) ?? null })
    const herkomst: Herkomst = i.contract_id ? 'contract' : kind === 'wam' ? 'wam' : maandLink ? 'recurring' : 'eenmalig'
    const actief = OPEN_STATUSSEN.includes(status)
    const maand = ymVan(datum)
    // Uren van een project per uur: de gewerkte maand (factureren op de laatste dag van die maand).
    const uren = urenMaandVan((i.voorstel_sleutel as string | null) ?? null, vandaag)
    uit.push({
      id: momentSleutel('invoice', String(i.id)), bron: 'invoice', bronId: String(i.id), maand, datum, uren, bedrijf: (i.bedrijf as string | null) ?? null,
      client_id: (i.client_id as string | null) ?? null, klant: naam((i.client_id as string | null) ?? null),
      project: i.contract_id ? (contractTitel.get(String(i.contract_id)) || null) : svc((i.service_slug as string | null) ?? null),
      omschrijving: (i.description as string | null) ?? null,
      ...(creditVan === null ? {} : { creditVan }), ...(credits.has(`inv:${i.id}`) ? { gecrediteerd: credits.get(`inv:${i.id}`) } : {}),
      type: creditVan !== null ? 'Creditnota' : kind === 'wam' ? 'WAM-factuur' : maandLink ? 'Maandfactuur' : uren ? 'Uren per maand' : (TYPE_LABEL[String(i.factuur_type ?? '')] ?? 'Eenmalig'),
      bedrag_excl: bedrag, btw_pct: Number(i.vat_pct) || 0, bedrag_incl: Number(i.amount_incl) || inclFromExcl(bedrag, Number(i.vat_pct) || 0),
      status, ruweStatus: ruwe, herkomst, terugkerend: !!maandLink, verantwoordelijke: (i.verantwoordelijke as string | null) || verantwoordelijke,
      volledig: ontbrekend.length === 0, ontbrekend,
      contract_id: (i.contract_id as string | null) ?? null, contract_titel: i.contract_id ? (contractTitel.get(String(i.contract_id)) ?? null) : null,
      contract_status: cStatus,
      recurring_id: maandLink?.recurring_id ?? null, reeksMaand: maandLink?.month.slice(0, 7) ?? null, invoice_id: String(i.id), wam_id: (i.wam_id as string | null) ?? null,
      schema: maandLink ? `Maand ${maandLink.month} van een terugkerende facturatie${reeks?.deleted_at ? ' · reeks stopgezet' : ''} · eigen artikelen` : null,
      opmerking: (i.wacht_op ? `${WACHT_LABEL[i.wacht_op as WachtOp] ?? 'Wacht'}. ` : '') + ((i.note as string | null) ?? '') || null,
      extern_nr: (i.extern_factuurnummer as string | null) ?? null, klant_referentie: (i.klant_referentie as string | null) ?? null,
      heeft_mededeling: !!(i.mededeling as string | null),
      // Terugkerende omzet: uitdrukkelijke keuze gaat voor; anders enkel als het item
      // echt uit een reeks komt of als type "terugkerend" aangemaakt is. Nooit geraden.
      recurring_omzet: kind === 'wam' ? false : typeof i.terugkerende_omzet === 'boolean' ? (i.terugkerende_omzet as boolean) : (!!maandLink || i.factuur_type === 'terugkerend'),
      dienst: svc((i.service_slug as string | null) ?? null), betaaltermijn: termijnOfStandaard(i.payment_term_days), verzonden_op: dagVan(i.sent_at), verzonden_door: (i.sent_by_email as string | null) ?? null,
      betaald_op: ruwe === 'betaald' ? (dagVan(i.betaald_op) ?? null) : null,
      verwacht_op: vervaldagOpFactuur(ruwe === 'te_versturen' ? null : i.sent_at as string | null, datum, termijnOfStandaard(i.payment_term_days), dagVan(i.due_date)),
      acties: {
        bekijkenUrl: `/admin/invoices?maand=${maand}`, aanpassenUrl: `/admin/invoices?maand=${maand}`, voorbereidenUrl: null,
        kanVerstuurd: actief, kanVerplaatsen: magVerplaatsen(status), kanAnnuleren: actief, 
      },
    })
  }

  // ── Terugkerende facturaties × maanden ──
  type MaandRij = { recurring_id: string; month: string; status: string | null; billing_date: string | null; amount_excl: number | null; vat_pct: number | null; amount_incl: number | null; invoice_id: string | null; note: string | null; sent_at?: string | null; sent_by_email?: string | null; betaald_op?: string | null; factuur_inhoud?: unknown }
  const perMaand = new Map<string, MaandRij>((maandRijen as MaandRij[]).map((r) => [`${r.recurring_id}:${r.month}`, r]))
  const vanElders = new Map<string, string[]>()
  for (const r of maandRijen as MaandRij[]) if (!maanden.includes(r.month)) vanElders.set(r.recurring_id, [...(vanElders.get(r.recurring_id) ?? []), r.month])
  for (const r of recurring as unknown as (RecurringInvoice & { bedrijf?: string | null; deleted_at?: string | null; contract_id?: string | null; verantwoordelijke?: string | null; payment_term_days?: number | null })[]) {
    for (const m of [...maanden, ...(vanElders.get(r.id) ?? [])]) {
      const rij = perMaand.get(`${r.id}:${m}`)
      // Een maand die al gefactureerd is blijft staan, ook als de reeks intussen korter is.
      if (!recurringActiveInMonth(r, m) && !maandIsGefactureerd(rij)) continue
      // Bewust verwijderde maand: komt niet terug.
      if ((rij as { verwijderd_op?: string | null } | undefined)?.verwijderd_op) continue
      // Deze maand heeft een eigen item → dat item staat op zijn eigen datum in de lijst.
      if (rij?.invoice_id && bestaat.has(rij.invoice_id)) continue
      const datum = (rij?.billing_date ?? billingDateFor(m, r.invoice_day)).slice(0, 10)
      if (datum < van || datum > tot) continue
      const excl = rij?.amount_excl != null ? Number(rij.amount_excl) : Number(r.amount_excl) || 0
      const btw = rij?.vat_pct != null ? Number(rij.vat_pct) : Number(r.vat_pct) || 0
      const incl = rij?.amount_incl != null ? Number(rij.amount_incl) : inclFromExcl(excl, btw)
      // Veranderde de reeks na het factureren, dan toont deze maand nog wat de klant kreeg.
      const vast = maandInhoud(rij), termijn = vast?.betaaltermijn ?? termijnOfStandaard(r.payment_term_days)
      const ontbrekend: string[] = []
      if (!r.client_id) ontbrekend.push('klant ontbreekt')
      if (excl <= 0) ontbrekend.push('bedrag ontbreekt')
      let ruwe: string = rij?.status ? normalizeInvoiceStatus(rij.status) : 'te_versturen'
      // Betaald: verstuurd + betaaldatum (of een oude rij met status 'betaald').
      if (ruwe === 'verstuurd' && (rij?.betaald_op || rij?.status === 'betaald')) ruwe = 'betaald'
      const status = bepaalStatus({ ruweStatus: ruwe, datum, ontbrekend, vandaag, contractStatus: statusVan(r.contract_id) })
      const actief = OPEN_STATUSSEN.includes(status)
      const start = (r.start_month ?? '').slice(0, 7), eind = r.end_month ? r.end_month.slice(0, 7) : null
      const dagLabel = r.invoice_day === 'first' ? 'dag 1' : r.invoice_day === 'mid' ? 'dag 15' : r.invoice_day === 'prev_last' ? 'laatste dag van de maand ervoor' : 'laatste dag'
      uit.push({
        id: momentSleutel('recurring', r.id, m), bron: 'recurring', ...(credits.has(`rec:${r.id}:${m}`) ? { gecrediteerd: credits.get(`rec:${r.id}:${m}`) } : {}), bronId: r.id, maand: m, datum, bedrijf: r.bedrijf ?? null,
        client_id: r.client_id, klant: naam(r.client_id), project: r.contract_id ? (contractTitel.get(r.contract_id) || svc(r.service_slug)) : svc(r.service_slug), omschrijving: vast ? vast.titel : r.description ? verschuifMaanden(r.description, maandAfstand((r.start_month ?? m).slice(0, 7), m)) : r.description,
        type: 'Maandfactuur', bedrag_excl: excl, btw_pct: btw, bedrag_incl: incl,
        status, ruweStatus: ruwe, herkomst: r.contract_id ? 'contract' : 'recurring', terugkerend: true, verantwoordelijke: r.verantwoordelijke || verantwoordelijke,
        volledig: ontbrekend.length === 0, ontbrekend,
        contract_id: r.contract_id ?? null, contract_titel: r.contract_id ? (contractTitel.get(r.contract_id) ?? null) : null, contract_status: statusVan(r.contract_id), recurring_id: r.id, invoice_id: rij?.invoice_id ?? null, wam_id: null,
        schema: `Maandelijks (${dagLabel}) · ${start} → ${eind ?? 'doorlopend'}${r.deleted_at ? ' · stopgezet' : ''}`,
        opmerking: rij?.note ?? null,
        dienst: svc(r.service_slug), betaaltermijn: termijn, verzonden_op: dagVan(rij?.sent_at), verzonden_door: rij?.sent_by_email ?? null,
        betaald_op: ruwe === 'betaald' ? dagVan(rij?.betaald_op) : null,
        verwacht_op: verwachtOp(dagVan(rij?.sent_at), datum, termijn),
        extern_nr: (rij as { extern_factuurnummer?: string | null } | undefined)?.extern_factuurnummer ?? null,
        recurring_omzet: true,
        acties: {
          bekijkenUrl: `/admin/invoices?maand=${m}`, aanpassenUrl: `/admin/invoices?maand=${m}`, voorbereidenUrl: null,
          kanVerstuurd: actief, kanVerplaatsen: magVerplaatsen(status), kanAnnuleren: actief, 
        },
      })
    }
  }


  // ── WAM-termijnen (Vesting), nog zonder factuur ──
  type Termijn = { id: string; wam_id: string; volgnr: number; periode: string; factuurdatum: string; bedrag_excl: number; btw_pct: number; status: string; betaald_op: string | null; notitie: string | null }
  for (const t of (termijnen ?? []) as Termijn[]) {
    const datum = String(t.factuurdatum).slice(0, 10)
    const excl = Number(t.bedrag_excl) || 0, btw = btwOfStandaard(t.btw_pct)
    const info = wamInfo.get(t.wam_id)
    const status = bepaalStatus({ ruweStatus: t.status, datum, ontbrekend: [], vandaag })
    uit.push({
      id: momentSleutel('wam', t.id), bron: 'wam', bronId: t.id, maand: ymVan(datum), datum,
      client_id: null, klant: info?.klant ?? 'WAM-klant', project: info ? `${info.nr} · ${t.periode}` : t.periode, omschrijving: null,
      type: `WAM-termijn ${t.volgnr}`, bedrag_excl: excl, btw_pct: btw, bedrag_incl: inclFromExcl(excl, btw),
      status, ruweStatus: t.status, herkomst: 'wam', terugkerend: true, verantwoordelijke,
      volledig: true, ontbrekend: [],
      contract_id: null, contract_titel: null, recurring_id: null, invoice_id: null, wam_id: t.wam_id,
      schema: 'WAM-schema (Vesting)', opmerking: t.notitie,
      dienst: 'WAM', betaaltermijn: 30, verzonden_op: null, verzonden_door: null, betaald_op: dagVan(t.betaald_op), verwacht_op: verwachtOp(null, datum, 30),
      acties: { bekijkenUrl: '/admin/vesting', aanpassenUrl: '/admin/vesting', voorbereidenUrl: '/admin/vesting', kanVerstuurd: false, kanVerplaatsen: false, kanAnnuleren: false },
    })
  }

  uit.sort((a, b) => a.datum.localeCompare(b.datum) || a.klant.localeCompare(b.klant, 'nl'))
  return {
    momenten: uit,
    klanten: [...klanten.values()].map((k) => ({ id: k.id, company_name: k.company_name ?? 'Onbekende klant' })),
    verantwoordelijke, makers,
  }
}
