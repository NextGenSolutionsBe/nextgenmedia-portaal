import 'server-only'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { loadCore, type FactuurKostRegel, type FinanceCore } from '@/lib/finance-data'
import type { CostEntry } from '@/lib/finance'
import { leesFiscaal, bewaarInstellingen } from '@/lib/fiscaal/server'
import { boekjaren, aanslagjaarVan, vennootschapsbijdrageDag, vennootschapsbijdrageVrijAangevraagd, BV_OPRICHTING, type Boekjaar, type Instellingen } from '@/lib/fiscaal/model'
import { leesActorNamen } from '@/lib/actor-namen'
import { lijstOfFout, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { alleRijen, rijenBijIds } from '@/lib/alle-rijen'
import { leesOmTeWijzigen } from '@/lib/app-instelling'
import { opBewaard } from '@/lib/op-bewaard'
import { normalizeInvoiceStatus, shiftYM } from '@/lib/invoices'
import { plusDagen, zoneNaarIso } from '@/lib/meetings/model'
import { gefactureerdeMaanden, openMaanden, type Reeks } from '@/lib/ritme/maandreeksen'
import type { RuweMaand } from '@/lib/omzet/analyse'
import { paramsVoor } from './belgie'
import { leesPlan, bewaarbaar, type MaandBasis, type PlanInstellingen, type Vbijdrage } from './model'
import { laadVennotenData } from '@/lib/vennoot-uitgaven-server'
import { budgetVan } from '@/lib/vennoot-uitgaven'
import { vennootBudgetKosten, uitgavenInKosten, type VennootBudgetMaand } from './vennoten'
import { kostenVanMaand, teltVoorBv, handNaarFactuur, leesHandFactuur, sorteerFacturen, isPotentieel, nogTeVersturen, type PlanFactuur, type HandFactuurRij, type PotentieelContract } from './detail'
import { maakPlan, postenVoorContract, type ContractVelden } from '@/lib/facturatie/contract-plan'
import { contractStand } from '@/lib/facturen/contract-stand'
import { factuurDag } from '@/lib/facturen/export'
import { metReeksContract } from '@/lib/facturen/wacht-op-contract'

/**
 * Databanklaag van de financiële planning. Alles komt uit wat er al is: de
 * facturen en Kosten via loadCore (zelfde cijfers als Financiën), het boekjaar
 * van de BV uit Boekhouding & Fiscaal (één plek), en de planning zelf (lonen,
 * doel) in app_settings.financiele_planning.
 *
 * Een boekjaar loopt over twee kalenderjaren (1 okt 2026 tot 30 sep 2027 =
 * boekjaar 2027): we laden die jaren tegelijk en nemen de maanden die erin vallen.
 */

const SLEUTEL = 'financiele_planning'

export type BoekjaarKort = { nr: number; label: number; start: string; einde: string }

export type PlanBasis = {
  /** Het boekjaar, genoemd naar het jaar waarin het afsluit. */
  jaar: number
  boekjaar: Boekjaar
  boekjaren: BoekjaarKort[]
  aanslagjaar: number
  basis: MaandBasis[]
  instellingen: PlanInstellingen
  /** Welk boekjaar van de BV dit is (1 = het eerste). */
  boekjaarNr: number
  /** Aantal boekjaren tussen dat van de inbreng (het eerste) en dit. */
  vvprNaInbreng: number
  costs: CostEntry[]
  door: Record<string, string>
  vandaag: string
  /**
   * De omzet van de BV factuur per factuur: wat vanaf de eerste factuur via
   * Peppol uit de app vertrok, wat nog te factureren is en wat zelf ingevoerd
   * werd. Telt op tot de omzet van elke maand (zonder het Kantoor).
   */
  facturen: PlanFactuur[]
  /** Moment van de eerste factuur via Peppol (ISO), of null. */
  peppolStart: string | null
  /** Gefactureerd vóór die eerste Peppol-factuur: telt niet vanzelf. */
  uitgesloten: { aantal: number; bedrag: number }
  /** Facturen van vóór dit boekjaar die erin vertrokken: enkel hun btw telt hier. */
  btwVanVroeger: PlanFactuur[]
  /** Verstuurde contracten die nog niet getekend zijn, met de facturen als ze getekend worden. Telt niet mee in de winst. */
  potentieel: PotentieelContract[]
  /** Budget van de vennoten per maand en per vennoot (telt als kost). */
  vennootBudget: VennootBudgetMaand[]
  vennootNamen: Record<string, string>
  factuurKosten: FactuurKostRegel[]
  kantoorOmzet: Record<string, number>
  kantoorKost: Record<string, number>
  setters: Record<string, number>
  klanten: Record<string, string>
  vbijdragen: Vbijdrage[]
}

const vandaagBrussel = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })

/** De boekjaren die de planning toont: vanaf het eerste tot drie jaar vooruit (minstens vier). */
export function planningBoekjaren(inst: Instellingen, vandaag: string): Boekjaar[] {
  const ditJaar = Number(vandaag.slice(0, 4))
  const alle = boekjaren(inst, ditJaar + 5)
  const tot = alle.filter((b) => b.label <= ditJaar + 3)
  return tot.length >= 4 ? tot : alle.slice(0, Math.max(4, tot.length))
}

export async function laadPlanning(gevraagd: number | null): Promise<PlanBasis> {
  const admin = createAdminSupabaseClient()
  const vandaag = vandaagBrussel()
  const [{ data: rij, error }, fiscaal, wachtend] = await Promise.all([
    admin.from('app_settings').select('value').eq('key', SLEUTEL).maybeSingle(),
    leesFiscaal(admin), // niet te lezen = een fout: met de beginwaarden klopt het boekjaar niet
    admin.from('invoices').select('invoice_month').not('wacht_op', 'is', null).eq('status', 'te_versturen').lt('invoice_month', vandaag.slice(0, 7)).limit(1000),
  ])
  stopBijLeesfout(wachtend)
  // Nooit de beginwaarden tonen bij een leesfout: wie dan bewaart, zou de eigen doelen en lonen overschrijven.
  if (error) throw new Error(error.message)
  const lijst = planningBoekjaren(fiscaal, vandaag)
  const boekjaar = lijst.find((b) => b.label === gevraagd)
    ?? lijst.find((b) => b.start <= vandaag && vandaag <= b.einde)
    ?? lijst.find((b) => b.start > vandaag)
    ?? lijst[0]
  // Ook de maand ervoor: een factuur van toen die in dit boekjaar vertrok, telt hier met haar btw.
  // En het jaar van een factuur die nog op een oplevering wacht: die schuift door naar deze maand.
  const schuiftDoor = boekjaar.maanden.includes(vandaag.slice(0, 7)) ? ((wachtend.data ?? []) as { invoice_month: string }[]).map((x) => x.invoice_month) : []
  const jaren = Array.from(new Set([shiftYM(boekjaar.maanden[0], -1), ...boekjaar.maanden, ...schuiftDoor].map((m) => Number(m.slice(0, 4))))).sort()
  const [cores, bv, potentieel, vennoten] = await Promise.all([
    Promise.all(jaren.map((j) => loadCore(j))),
    laadBvBronnen(boekjaar),
    laadPotentieel(vandaag),
    laadVennotenData(admin, null, { streng: true }), // zonder hun budget lijkt de winst te hoog
  ])
  const coreVan = (maand: string): FinanceCore => cores[jaren.indexOf(Number(maand.slice(0, 4)))]

  const instellingen = leesPlan(rij?.value)
  const costs = cores[0].costs
  const inMaanden = (m: string) => boekjaar.maanden.includes(m)

  // Elke regel uit Facturen, met waar ze vandaan kwam. Gefactureerd vóór de
  // eerste factuur via Peppol telt niet: dat voeren de zaakvoerders zelf in.
  const uitgesloten = { aantal: 0, bedrag: 0 }
  const uitApp: PlanFactuur[] = []
  /** Van vóór dit boekjaar, vertrokken in dit boekjaar: enkel de btw telt hier. */
  const btwVanVroeger: PlanFactuur[] = []
  const lopend = vandaag.slice(0, 7)
  for (const r of cores.flatMap((c) => c.omzetRegels)) {
    const sleutel = r.bron === 'invoice' ? r.id : `${r.id}|${r.reeksMaand ?? r.maand}`
    // Een factuur die op een goedkeuring in Opleveringen wacht (branding) komt er ten vroegste deze maand: op de dag van het
    // akkoord viel ze na die maand uit de raming tot de klant goedkeurt.
    const wacht = r.bron === 'invoice' && !r.gefactureerd && bv.wachtOpOplevering.has(r.id)
    const maand = wacht && r.maand < lopend ? lopend : r.maand
    const extra = r.bron === 'invoice' ? bv.facturen.get(r.id) : bv.maanden.get(sleutel)
    const peppol = r.bron === 'invoice' ? bv.peppolFactuur.has(r.id) : bv.peppolMaand.has(sleutel)
    // De datum op de factuur zelf: de dag waarop ze vertrok. In die maand hoort ook haar btw.
    const datum = r.gefactureerd && extra?.datum ? factuurDag(extra.sent_at, extra.datum) : extra?.datum ?? null
    const btwMaand = r.gefactureerd && datum ? datum.slice(0, 7) : maand
    const binnen = inMaanden(maand)
    if (!binnen && !inMaanden(btwMaand)) continue
    // Zoals in Facturen: van een contract dat nog niet getekend is (of niet doorging), is er nog niets te factureren. Wat
    // verstuurd is, staat al bij Potentiële opdrachten.
    if (!r.gefactureerd && bv.wachtOpContract.has(r.id)) continue
    if (!teltVoorBv({ gefactureerd: r.gefactureerd, peppol, verstuurd_op: extra?.sent_at ?? null }, bv.start)) {
      if (binnen) { uitgesloten.aantal += 1; uitgesloten.bedrag += r.bedrag }
      continue
    }
    ;(binnen ? uitApp : btwVanVroeger).push({
      bron: r.bron, via: !r.gefactureerd ? 'open' : peppol ? 'peppol' : 'app', id: r.id, maand, reeksMaand: r.reeksMaand,
      datum, btwMaand, client_id: r.client_id, klant: null, contract: bv.contractVan.get(r.id) ?? null, omschrijving: r.omschrijving,
      nummer: r.nummer ?? extra?.nummer ?? null, bedrag: r.bedrag, btw: r.btw, gefactureerd: r.gefactureerd, ...(wacht ? { wacht } : {}),
    })
  }
  const zelf = bv.hand.map(handNaarFactuur).filter((f) => inMaanden(f.maand))
  const facturen = sorteerFacturen([...uitApp, ...zelf])

  // Kosten = enkel wat in Kosten staat (de kosten uit het grootboek, 24 dec 2026)
  // en het budget van de vennoten. Kosten bij facturen, Kantoor, setters en de
  // automatische vennootschapsbijdrage tellen hier niet (op vraag): ze zitten
  // in het grootboek zodra ze geboekt zijn. Financiën rekent zoals vroeger.
  const vennootBudget = vennootBudgetKosten({
    maanden: boekjaar.maanden, lopend,
    budget: budgetVan(vennoten.regels, vennoten.uitgaven, lopend),
    uitgaven: vennoten.uitgaven, terugkerend: vennoten.terugkerend, extras: vennoten.extras, extraAkkoorden: vennoten.extraAkkoorden,
    inKosten: uitgavenInKosten(vennoten.uitgaven.filter((u) => !u.gearchiveerd_op), costs.filter((x) => x.type === 'one_time').map((x) => ({ datum: (x as { cost_date?: string | null }).cost_date ?? null, bedrag: Number(x.amount_excl) }))),
  })

  const kantoorOmzet: Record<string, number> = {}, kantoorKost: Record<string, number> = {}, setters: Record<string, number> = {}
  const basis: MaandBasis[] = boekjaar.maanden.map((maand) => {
    const core = coreVan(maand)
    const mi = Number(maand.slice(5, 7)) - 1
    const k = kostenVanMaand(costs, maand)
    kantoorOmzet[maand] = core.kantoorOmzetPerMonth[mi] ?? 0
    kantoorKost[maand] = core.kantoorKostPerMonth[mi] ?? 0
    setters[maand] = core.setterPerMonth[mi] ?? 0
    const vanMaand = facturen.filter((f) => f.maand === maand)
    const gef = vanMaand.filter((f) => f.gefactureerd), open = vanMaand.filter((f) => !f.gefactureerd)
    const som = (xs: PlanFactuur[], v: (f: PlanFactuur) => number) => xs.reduce((t, f) => t + v(f), 0)
    return {
      maand,
      omzetGefactureerd: som(gef, (f) => f.bedrag) + kantoorOmzet[maand], omzetTeFactureren: som(open, (f) => f.bedrag),
      btwGefactureerd: som([...facturen, ...btwVanVroeger].filter((f) => f.gefactureerd && (f.btwMaand ?? f.maand) === maand), (f) => f.btw), btwTeFactureren: som(open, (f) => f.btw),
      interneKosten: 0,
      vasteKosten: k.vast, eenmaligeKosten: k.eenmalig,
      andereKosten: 0,
      budgetVennoten: Math.round(vennootBudget.filter((x) => x.maand === maand).reduce((t, x) => t + x.kost, 0) * 100) / 100,
      btwAftrekbaar: k.btw,
    }
  })

  const factuurKosten: FactuurKostRegel[] = []
  const klanten: Record<string, string> = {}
  for (const r of [...facturen, ...btwVanVroeger, ...factuurKosten, ...potentieel]) {
    if (r.client_id && !klanten[r.client_id]) klanten[r.client_id] = cores[0].clientMap.get(r.client_id) ?? ''
  }

  // Vennootschapsbijdrage: elk bijdragejaar waarvan de vervaldag in het boekjaar valt.
  const oprJaar = Number(BV_OPRICHTING.slice(0, 4))
  const vbijdragen: Vbijdrage[] = []
  for (let j = oprJaar; j <= Number(boekjaar.einde.slice(0, 4)); j++) {
    const dag = vennootschapsbijdrageDag(j)
    if (dag >= boekjaar.start && dag <= boekjaar.einde) vbijdragen.push({ jaar: j, dag, bedrag: paramsVoor(j).vennootschapsbijdrage, vrijAangevraagd: vennootschapsbijdrageVrijAangevraagd(j) })
  }

  const makers = costs.map((x) => ({ id: x.id, u: (x as { created_by?: string | null }).created_by ?? null }))
  const namen = await leesActorNamen(admin, makers.map((m) => m.u)).catch(() => ({} as Record<string, { kort: string }>))
  const door = Object.fromEntries(makers.filter((m) => m.u && namen[m.u!]).map((m) => [m.id, namen[m.u!].kort]))

  return {
    jaar: boekjaar.label, boekjaar,
    boekjaren: lijst.map((b) => ({ nr: b.nr, label: b.label, start: b.start, einde: b.einde })),
    aanslagjaar: aanslagjaarVan(boekjaar.einde),
    basis, instellingen, boekjaarNr: boekjaar.nr, vvprNaInbreng: Math.max(0, boekjaar.nr - 1),
    costs, door, vandaag,
    facturen, btwVanVroeger, potentieel: potentieel.map((x) => ({ ...x, klant: x.klant || (x.client_id ? cores[0].clientMap.get(x.client_id) ?? '' : '') })), peppolStart: bv.start, uitgesloten: { aantal: uitgesloten.aantal, bedrag: Math.round(uitgesloten.bedrag * 100) / 100 },
    factuurKosten, kantoorOmzet, kantoorKost: {}, setters: {}, klanten, vbijdragen,
    vennootBudget, vennootNamen: vennoten.namen,
  }
}

type BvBronnen = {
  start: string | null
  peppolFactuur: Set<string>
  peppolMaand: Set<string>
  facturen: Map<string, { sent_at: string | null; datum: string | null; nummer: string | null }>
  maanden: Map<string, { sent_at: string | null; datum: string | null; nummer: string | null }>
  hand: HandFactuurRij[]
  /** Titel van het contract per factuur-id of reeks-id. */
  contractVan: Map<string, string>
  /** Facturen en reeksen van een contract dat nog niet getekend is of niet doorging: nog niet te factureren. */
  wachtOpContract: Set<string>
  /** Facturen die op een goedkeuring in Opleveringen wachten (branding). */
  wachtOpOplevering: Set<string>
}

/**
 * Wat de planning naast loadCore nodig heeft: wanneer de eerste factuur via
 * Peppol vertrok, welke facturen en maanden via Peppol gingen, wanneer elk item
 * gefactureerd werd en de zelf ingevoerde facturen. Enkel lezen.
 */
async function laadBvBronnen(boekjaar: Boekjaar): Promise<BvBronnen> {
  const admin = createAdminSupabaseClient()
  type Verstuurd = { sent_at: string | null; extern_factuurnummer: string | null }
  const vertrokken = `sent_at.gte.${zoneNaarIso(boekjaar.start, '00:00')},sent_at.lt.${zoneNaarIso(plusDagen(boekjaar.einde, 1), '00:00')}`
  // Zonder deze lezingen staan er verkeerde cijfers: dan liever "Deze pagina kon niet laden".
  const [pRijen, inv, rec, reeksen, contracten, hand] = await Promise.all([
    alleRijen<{ invoice_id: string | null; recurring_id: string | null; maand: string | null; verstuurd_op: string | null }>((a, b) => admin.from('factuur_peppol')
      .select('id, invoice_id, recurring_id, maand, verstuurd_op').eq('status', 'verstuurd').order('id').range(a, b)),
    // Ook wat van een andere maand is maar in dit boekjaar vertrok (30 september, verstuurd in oktober), en wat nog op een goedkeuring wacht.
    alleRijen<Verstuurd & { id: string; invoice_date: string | null; contract_id: string | null; voorstel_sleutel: string | null; wacht_op: string | null }>((a, b) => admin.from('invoices')
      .select('id, sent_at, invoice_date, extern_factuurnummer, contract_id, voorstel_sleutel, wacht_op').or(`invoice_month.in.(${boekjaar.maanden.join(',')}),and(${vertrokken}),wacht_op.not.is.null`).order('id').range(a, b)),
    // En wat uit een andere maand komt maar in dit boekjaar gefactureerd wordt (de maand van oktober op 30 september).
    alleRijen<Verstuurd & { recurring_id: string; month: string; billing_date: string | null; invoice_id: string | null }>((a, b) => admin.from('recurring_invoice_months').select('id, recurring_id, month, sent_at, billing_date, extern_factuurnummer, invoice_id')
      .or(`and(month.gte.${boekjaar.maanden[0]},month.lte.${shiftYM(boekjaar.maanden[boekjaar.maanden.length - 1], 1)}),and(billing_date.gte.${boekjaar.start},billing_date.lte.${boekjaar.einde}),and(${vertrokken})`).order('id').range(a, b)),
    alleRijen<{ id: string; contract_id: string }>((a, b) => admin.from('recurring_invoices').select('id, contract_id').not('contract_id', 'is', null).order('id').range(a, b)),
    alleRijen<{ id: string; title: string | null; status: string | null }>((a, b) => admin.from('contracts').select('id, title, status').order('id').range(a, b)),
    admin.from('financiele_planning_facturen').select('id, factuurnummer, factuurdatum, klant, omschrijving, bedrag_excl, btw_pct')
      .is('verwijderd_op', null).gte('factuurdatum', boekjaar.start).lte('factuurdatum', boekjaar.einde),
  ])
  // Hieruit volgt welke facturen meetellen: niet te lezen mag geen andere omzet geven.
  stopBijLeesfout(hand)
  // Bij welk contract hoort elke factuur en reeks: de titel om te tonen, en of er al te factureren valt.
  const contract = new Map(contracten.map((c) => [c.id, c]))
  const contractVan = new Map<string, string>()
  const wachtOpContract = new Set<string>()
  for (const r of [...metReeksContract(inv, reeksen, rec), ...reeksen.map((x) => ({ ...x, voorstel_sleutel: null }))]) {
    const c = r.contract_id ? contract.get(r.contract_id) : undefined
    if (!c) continue
    if (c.title) contractVan.set(r.id, c.title)
    // Gewerkte uren zijn werk dat al gedaan is: die tellen ook als het contract nog niet getekend is.
    if (contractStand(c.status) !== 'vrij' && !r.voorstel_sleutel?.startsWith('uren:')) wachtOpContract.add(r.id)
  }

  const momenten = pRijen.map((r) => r.verstuurd_op).filter((v): v is string => !!v).sort((a, b) => Date.parse(a) - Date.parse(b))
  return {
    start: momenten[0] ?? null,
    peppolFactuur: new Set(pRijen.filter((r) => r.invoice_id).map((r) => r.invoice_id!)),
    peppolMaand: new Set(pRijen.filter((r) => r.recurring_id && r.maand).map((r) => `${r.recurring_id}|${r.maand}`)),
    facturen: new Map(inv.map((r) => [r.id, { sent_at: r.sent_at, datum: r.invoice_date, nummer: r.extern_factuurnummer }])),
    maanden: new Map(rec.map((r) => [`${r.recurring_id}|${r.month}`, { sent_at: r.sent_at, datum: r.billing_date, nummer: r.extern_factuurnummer }])),
    // Bestaat de tabel nog niet (vóór de migratie), dan gewoon geen zelf ingevoerde facturen.
    hand: hand.error ? [] : ((hand.data ?? []) as HandFactuurRij[]).map((h) => ({ ...h, bedrag_excl: Number(h.bedrag_excl), btw_pct: Number(h.btw_pct) })),
    contractVan, wachtOpContract,
    wachtOpOplevering: new Set(inv.filter((r) => r.wacht_op).map((r) => r.id)),
  }
}

/**
 * Potentiële opdrachten: contracten die verstuurd zijn maar nog niet getekend,
 * met de facturen die er al klaarstaan. Staan er geen, dan zoals ze uit de
 * contractgegevens zouden volgen als de klant vandaag tekent (zelfde regels als
 * na ondertekening, zonder de pdf te lezen). Een contract dat nog niet verstuurd is, staat erbij als er al facturen klaarstaan.
 * Enkel lezen; telt nergens mee in de winst.
 */
async function laadPotentieel(vandaag: string): Promise<PotentieelContract[]> {
  const admin = createAdminSupabaseClient()
  type Rij = ContractVelden & { id: string; title: string | null; client_id: string | null; status: string | null; sent_at: string | null; created_at: string | null; expires_at: string | null; enkel_ons: boolean | null; klant_geopend_op: string | null; contract_waarde_voorstel: unknown }
  const rijen = await alleRijen<Rij>((a, b) => admin.from('contracts')
    .select('id, title, client_id, status, sent_at, created_at, expires_at, enkel_ons, klant_geopend_op, contract_waarde_excl, contract_waarde_voorstel, start_date, end_date, duration_type, invoice_frequency, expected_invoice_count, expected_invoice_amount_excl, service_slug, contract_type')
    .in('status', ['sent', 'viewed', 'verstuurd', 'bekeken', 'draft', 'klaar_voor_verzenden']).order('id').range(a, b))
  const getal = (v: unknown) => { const n = Number(v); return v !== null && v !== undefined && v !== '' && Number.isFinite(n) ? n : null }
  const contracten = rijen.filter((c) => isPotentieel(c, vandaag) || nogTeVersturen(c))
  const klaar = await klaargezet(admin, contracten.map((c) => c.id), vandaag)
  return contracten
    .map((c) => {
      const { open, gefactureerd } = klaar(c.id), nietVerstuurd = nogTeVersturen(c)
      const eigen = getal(c.contract_waarde_excl)
      const voorstel = getal(c.contract_waarde_voorstel)
      const waarde = eigen ?? voorstel
      const rest = waarde === null ? null : Math.max(0, waarde - gefactureerd)
      const { posten, btwPct, moment } = postenVoorContract({ ...c, contract_waarde_excl: waarde }, null)
      const plan = maakPlan({ contractTitel: c.title ?? '', getekendOp: vandaag, terugvalLabel: 'vandaag', posten, btwPct, moment })
      return {
        id: c.id, titel: c.title ?? 'Contract', client_id: c.client_id, klant: '',
        verstuurd: nietVerstuurd ? null : (c.sent_at ?? c.created_at ?? '').slice(0, 10) || null,
        geopend: c.klant_geopend_op ? String(c.klant_geopend_op).slice(0, 10) : null,
        waarde: rest, waardeIsVoorstel: eigen === null && voorstel !== null,
        // Is er al een deel gefactureerd, dan klopt het berekende plan niet meer: dan enkel wat er nog rest.
        facturen: open.length || gefactureerd > 0 || nietVerstuurd ? open : plan.facturen.map((f) => ({ datum: f.datum, titel: f.titel, bedrag: f.bedrag })),
        deelGefactureerd: gefactureerd > 0, ...(nietVerstuurd ? { nietVerstuurd } : {}),
      }
    })
    // Nog niet verstuurd: enkel als er al facturen klaarstaan, want die tellen nog nergens anders.
    .filter((c) => !c.nietVerstuurd || c.facturen.length > 0)
    .sort((a, b) => (b.verstuurd ?? '').localeCompare(a.verstuurd ?? ''))
}

/** Wat er van deze contracten al klaarstaat (facturen en maanden van een reeks) en wat al gefactureerd is. Gewerkte uren tellen al bij Nog te factureren. */
async function klaargezet(admin: ReturnType<typeof createAdminSupabaseClient>, contracten: string[], vandaag: string) {
  type Factuur = { id: string; contract_id: string | null; invoice_date: string | null; amount_excl: number | null; status: string | null; description: string | null; voorstel_sleutel: string | null }
  const velden = 'id, contract_id, invoice_date, amount_excl, status, description, voorstel_sleutel'
  const [eigen, reeksen] = await Promise.all([
    rijenBijIds<Factuur>(contracten, (ids, a, b) => admin.from('invoices').select(velden).in('contract_id', ids).order('id').range(a, b)),
    rijenBijIds<Reeks>(contracten, (ids, a, b) => admin.from('recurring_invoices').select('id, client_id, contract_id, description, service_slug, amount_excl, start_month, end_month, invoice_day, active, deleted_at').in('contract_id', ids).order('id').range(a, b)),
  ])
  const maanden = await rijenBijIds<RuweMaand>(reeksen.map((r) => r.id), (ids, a, b) => admin.from('recurring_invoice_months').select('id, recurring_id, month, status, amount_excl, billing_date, invoice_id, verwijderd_op').in('recurring_id', ids).order('id').range(a, b))
  const vanMaand = await rijenBijIds<Factuur>(maanden.map((m) => m.invoice_id), (ids, a, b) => admin.from('invoices').select(velden).in('id', ids).is('contract_id', null).order('id').range(a, b))
  const facturen = metReeksContract([...eigen, ...vanMaand], reeksen, maanden).filter((f) => !f.voorstel_sleutel?.startsWith('uren:'))
  const som = (xs: { amount_excl: number | null }[]) => xs.reduce((t, x) => t + (Number(x.amount_excl) || 0), 0)
  return (contract: string) => {
    const zijn = facturen.filter((f) => f.contract_id === contract), reeks = reeksen.filter((r) => r.contract_id === contract)
    const heeft = (status: string) => zijn.filter((f) => normalizeInvoiceStatus(f.status) === status)
    return {
      open: [
        ...heeft('te_versturen').map((f) => ({ datum: f.invoice_date?.slice(0, 10) ?? vandaag, titel: f.description ?? 'Factuur', bedrag: Number(f.amount_excl) || 0 })),
        ...reeks.flatMap((r) => openMaanden([r], maanden, vandaag.slice(0, 7)).map((m) => ({ datum: m.invoice_date, titel: r.description ?? 'Maandfactuur', bedrag: m.amount_excl }))),
      ].sort((a, b) => a.datum.localeCompare(b.datum)),
      gefactureerd: som(heeft('verstuurd')) + som(gefactureerdeMaanden(reeks, maanden.filter((m) => reeks.some((r) => r.id === m.recurring_id)))),
    }
  }
}

/**
 * Een factuur van vóór de app zelf invoeren of aanpassen. Weigert een nummer
 * dat al in de lijst staat of dat al via de app meetelt (nooit dubbel).
 */
export async function bewaarHandFactuur(id: string | null, ruw: unknown, door: { id: string; email: string | null }): Promise<HandFactuurRij> {
  const admin = createAdminSupabaseClient()
  // Bij aanpassen komt enkel mee wat in het venster veranderde; de rest blijft zoals het bewaard staat.
  const bestaand = id ? rijOfFout(await admin.from('financiele_planning_facturen').select('factuurnummer, factuurdatum, klant, omschrijving, bedrag_excl, btw_pct').eq('id', id).is('verwijderd_op', null).maybeSingle()) : null
  if (id && !bestaand) throw new Error('Deze factuur staat niet meer in de lijst. Herlaad de pagina.')
  const r = leesHandFactuur(bestaand ? { ...bestaand, bedrag_excl: Number(bestaand.bedrag_excl), ...(ruw && typeof ruw === 'object' ? ruw : {}) } : ruw)
  if (!r.ok) throw new Error(r.fout)
  const nr = r.waarde.factuurnummer
  // ilike zonder jokers: exact hetzelfde nummer, hoofdletters maken niet uit.
  const exact = nr.replace(/[\\%_]/g, (t) => `\\${t}`)
  const gelezen = await Promise.all([
    admin.from('factuur_peppol').select('invoice_id, recurring_id, maand, verstuurd_op').eq('status', 'verstuurd'),
    admin.from('invoices').select('id, sent_at, status').ilike('extern_factuurnummer', exact),
    admin.from('recurring_invoice_months').select('recurring_id, month, sent_at, status').ilike('extern_factuurnummer', exact).is('verwijderd_op', null),
    admin.from('financiele_planning_facturen').select('id').ilike('factuurnummer', exact).is('verwijderd_op', null),
  ])
  // Niet kunnen nakijken is niet "nog niet in de app": dan zou de factuur twee keer meetellen.
  stopBijLeesfout(...gelezen)
  const [{ data: peppol }, { data: inv }, { data: maand }, { data: zelf }] = gelezen
  if ((zelf ?? []).some((z) => z.id !== id)) throw new Error(`${nr} staat al in de lijst.`)
  const pRijen = (peppol ?? []) as { invoice_id: string | null; recurring_id: string | null; maand: string | null; verstuurd_op: string | null }[]
  const start = pRijen.map((x) => x.verstuurd_op).filter((v): v is string => !!v).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null
  const gef = (s: string | null) => s === 'verstuurd' || s === 'gefactureerd' || s === 'betaald'
  const telt = [
    ...((inv ?? []) as { id: string; sent_at: string | null; status: string | null }[])
      .map((x) => gef(x.status) && teltVoorBv({ gefactureerd: true, peppol: pRijen.some((p) => p.invoice_id === x.id), verstuurd_op: x.sent_at }, start)),
    ...((maand ?? []) as { recurring_id: string; month: string; sent_at: string | null; status: string | null }[])
      .map((x) => gef(x.status) && teltVoorBv({ gefactureerd: true, peppol: pRijen.some((p) => p.recurring_id === x.recurring_id && p.maand === x.month), verstuurd_op: x.sent_at }, start)),
  ].some(Boolean)
  if (telt) throw new Error(`${nr} vertrok al uit de app en telt vanzelf mee.`)

  const rij = { ...r.waarde, updated_at: new Date().toISOString() }
  const q = id
    ? admin.from('financiele_planning_facturen').update(rij).eq('id', id).is('verwijderd_op', null)
    : admin.from('financiele_planning_facturen').insert({ ...rij, created_by: door.id, created_by_email: door.email })
  const { data, error } = await q.select('id, factuurnummer, factuurdatum, klant, omschrijving, bedrag_excl, btw_pct').single()
  if (error) throw new Error(error.code === '23505' ? `${nr} staat al in de lijst.` : error.message)
  return { ...(data as HandFactuurRij), bedrag_excl: Number(data.bedrag_excl), btw_pct: Number(data.btw_pct) }
}

/** Weghalen (of terugzetten) van een zelf ingevoerde factuur. De rij blijft bewaard. */
export async function zetHandFactuurWeg(id: string, weg: boolean, door: string | null): Promise<void> {
  const admin = createAdminSupabaseClient()
  if (!weg) {
    const rij = rijOfFout(await admin.from('financiele_planning_facturen').select('factuurnummer').eq('id', id).maybeSingle())
    if (rij) {
      const bezet = await lijstOfFout(admin.from('financiele_planning_facturen').select('id').ilike('factuurnummer', rij.factuurnummer.replace(/[\\%_]/g, (t: string) => `\\${t}`)).is('verwijderd_op', null).neq('id', id))
      if (bezet.length) throw new Error(`${rij.factuurnummer} staat intussen opnieuw in de lijst.`)
    }
  }
  const { error } = await admin.from('financiele_planning_facturen')
    .update(weg ? { verwijderd_op: new Date().toISOString(), verwijderd_door: door } : { verwijderd_op: null, verwijderd_door: null })
    .eq('id', id)
  if (error) throw new Error(error.message)
}

/** `gezien` = wat het scherm toonde: enkel wat daar zelf veranderde komt erbij, een doel of loon dat een vennoot intussen aanpaste blijft. */
export async function bewaarPlanning(ruw: unknown, gezien?: unknown): Promise<PlanInstellingen> {
  const admin = createAdminSupabaseClient()
  const nu = leesPlan(ruw)
  const waarde = bewaarbaar(gezien ? opBewaard(leesPlan(await leesOmTeWijzigen(admin, SLEUTEL)), leesPlan(gezien), nu) : nu)
  const { error } = await admin.from('app_settings').upsert({ key: SLEUTEL, value: waarde, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) throw new Error(error.message)
  return waarde
}

/**
 * Het boekjaar aanpassen vanuit de planning: het staat in Boekhouding & Fiscaal
 * (één plek), dus ook de fiscale taken volgen.
 */
export async function bewaarBoekjaar(b: { eerste_start: unknown; eerste_einde: unknown; einde: unknown; gezien?: { eerste_start?: unknown; eerste_einde?: unknown } | null }): Promise<Instellingen> {
  const admin = createAdminSupabaseClient()
  const huidig = await leesFiscaal(admin)
  const dag = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null)
  const md = (v: unknown) => (typeof v === 'string' && /^\d{2}-\d{2}$/.test(v) ? v : null)
  // Een datum die je zelf niet veranderde, blijft zoals ze nu bewaard staat.
  const blijft = (nieuw: unknown, gezien: unknown, bewaard: string | null) => !!bewaard && dag(nieuw) === dag(gezien)
  const eindeBlijft = blijft(b.eerste_einde, b.gezien?.eerste_einde, huidig.bv.eerste_boekjaar_einde)
  const start = blijft(b.eerste_start, b.gezien?.eerste_start, huidig.bv.eerste_boekjaar_start) ? huidig.bv.eerste_boekjaar_start : dag(b.eerste_start)
  const einde = eindeBlijft ? huidig.bv.eerste_boekjaar_einde : dag(b.eerste_einde)
  if (start && einde && start >= einde) throw new Error('Het eerste boekjaar moet beginnen vóór het afsluit.')
  return bewaarInstellingen(admin, {
    ...huidig,
    bv: { ...huidig.bv, eerste_boekjaar_start: start, eerste_boekjaar_einde: einde, boekjaar_einde: (eindeBlijft ? null : md(b.einde)) ?? huidig.bv.boekjaar_einde },
  })
}
