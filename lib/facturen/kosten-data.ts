import 'server-only'
import { alleRijen, rijenBijIds } from '@/lib/alle-rijen'
import { lijstOfFout } from '@/lib/leesfout'
import { maandIsGefactureerd, normalizeInvoiceStatus, recurringActiveInMonth, reeksMaandenVanJaar, type RecurringInvoice } from '@/lib/invoices'
import { maandInhoud } from '@/lib/facturatie/reeks'
import { isActiefItem, itemsUitReeks, type RuweMaand, type RuweReeks } from '@/lib/contracten/aflettering'
import { laatsteMaand } from '@/lib/contracten/looptijd'
import { dagBrussel } from '@/lib/personeel/tijd'
import { isAfgesloten, normaliseerVerzendstatus } from './status'
import {
  berekenKostenWinst, rond2, telSamen, vermoedelijkeKostenlijn,
  type Lijn, type Kost, type FactuurKostenWinst, type KostenStatus, type Classificatie,
} from './kosten-winst'

/**
 * Databanklaag voor kosten en winst per factuur. Leest lijnen en kosten in
 * bulk en laat de pure kern (kosten-winst.ts) rekenen — dezelfde functie die
 * het scherm gebruikt, dus dezelfde cijfers in Facturen, Vesting, Financiën
 * en de Excel-export.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

export type FactuurRef = { invoice_id: string; recurring_id?: undefined; maand?: undefined } | { recurring_id: string; maand: string; invoice_id?: undefined }
export const rijSleutel = (ref: FactuurRef) => (ref.invoice_id ? `one:${ref.invoice_id}` : `rec:${ref.recurring_id}:${ref.maand}`)

const n = (v: unknown): number => { const x = Number(v); return Number.isFinite(x) ? x : 0 }
const nn = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : (Number.isFinite(Number(v)) ? Number(v) : null))

export function naarLijn(r: Record<string, unknown>): Lijn {
  return {
    id: String(r.id), volgnr: n(r.volgnr), omschrijving: String(r.omschrijving ?? ''), aantal: n(r.aantal) || 1, prijs_excl: n(r.prijs_excl), btw_pct: n(r.btw_pct),
    korting_pct: n(r.korting_pct), korting_eur: n(r.korting_eur),
    classificatie: (['dienst', 'doorgerekende_kost', 'gemengd'].includes(String(r.classificatie)) ? r.classificatie : 'dienst') as Classificatie, opmerking: (r.opmerking as string | null) ?? null,
  }
}
export function naarKost(r: Record<string, unknown>): Kost {
  return {
    id: String(r.id), line_id: (r.line_id as string | null) ?? null, omschrijving: String(r.omschrijving ?? ''), categorie: (r.categorie as string | null) ?? null,
    leverancier: (r.leverancier as string | null) ?? null, kostprijs_excl: nn(r.kostprijs_excl), datum: r.datum ? String(r.datum).slice(0, 10) : null,
    bewijs_url: (r.bewijs_url as string | null) ?? null, opmerking: (r.opmerking as string | null) ?? null, status: r.status === 'geannuleerd' ? 'geannuleerd' : 'actief',
  }
}

export type FactuurKop = {
  ref: FactuurRef; omzet_excl: number; btw_pct: number; omzet_incl: number | null; omschrijving: string | null
  factuurstatus: string; client_id: string | null; contract_id: string | null; kind: string; bevestigd: boolean; invoice_month: string | null
}

export type FactuurMetKosten = { kop: FactuurKop; lijnen: Lijn[]; kosten: Kost[]; berekend: FactuurKostenWinst }

type Rij = Record<string, unknown>
type MaandRij = { recurring_id: string; month: string; status: string | null; amount_excl?: unknown; vat_pct?: unknown; amount_incl?: unknown; factuur_inhoud?: unknown }
type Samengevoegd = { id: string; contract_id: string | null; gebundeld_in: string }

/** De facturen die in deze facturen samengevoegd zijn. Zonder de kolom (vóór de migratie): geen. */
const samengevoegdIn = (admin: Admin, ids: string[]): Promise<Samengevoegd[]> =>
  rijenBijIds<Samengevoegd>(ids, (blok, a, b) => admin.from('invoices').select('id, contract_id, gebundeld_in').in('gebundeld_in', blok).order('id').range(a, b))
    .catch((e: Error) => { if (/gebundeld_in/i.test(e.message)) return []; throw e })
const kostenVan = (admin: Admin, kolom: 'invoice_id' | 'recurring_id', ids: string[]): Promise<Rij[]> =>
  rijenBijIds<Rij>(ids, (blok, a, b) => admin.from('invoice_costs').select('*').in(kolom, blok).order('id').range(a, b))

/**
 * De lijn van een samengevoegde factuur → haar kopie op de factuur waar ze in zit. Zelfde
 * omschrijving, aantal en prijs; is de kopie intussen aangepast, dan de omschrijving of anders
 * aantal en prijs. Elke kopie één keer, in de volgorde van de factuur.
 */
function koppelKopieen(lijnen: Lijn[], kopieen: Lijn[]): Map<string, string> {
  const uit = new Map<string, string>()
  const over = new Set(kopieen)
  const prijs = (l: Lijn) => `${l.aantal}|${l.prijs_excl}`
  for (const sleutel of [(l: Lijn) => `${l.omschrijving}|${prijs(l)}`, (l: Lijn) => l.omschrijving, prijs]) {
    for (const l of lijnen) {
      if (uit.has(l.id)) continue
      const k = [...over].find((x) => sleutel(x) === sleutel(l))
      if (k) { uit.set(l.id, k.id); over.delete(k) }
    }
  }
  return uit
}

/**
 * Lijnen, kosten en berekening voor een reeks facturen (eenmalig) en/of
 * recurring maanden. Elke lijst ids gaat in blokken (een te lange URL weigert de
 * databank) en een mislukte lezing gooit een fout: € 0 kosten is een fout cijfer.
 *
 * Zitten er andere facturen in een factuur samengevoegd, dan staan hun regels hier
 * en hangen hun kosten nog aan die geannuleerde facturen: die tellen hier mee, aan
 * de kopie van hun lijn (`van_factuur` zegt van welke factuur ze komen).
 */
export async function kostenPerFactuur(admin: Admin, invoiceIds: string[], recurringRefs: { recurring_id: string; maand: string }[]): Promise<Map<string, FactuurMetKosten>> {
  const uit = new Map<string, FactuurMetKosten>()
  const recIds = Array.from(new Set(recurringRefs.map((r) => r.recurring_id)))
  const maanden = Array.from(new Set(recurringRefs.map((r) => r.maand)))
  const lijnenVan = (kolom: 'invoice_id' | 'recurring_id', ids: string[]) =>
    rijenBijIds<Rij>(ids, (blok, a, b) => admin.from('invoice_lines').select('*').in(kolom, blok).order('id').range(a, b))
  const [inv, rec, lijnenInv, lijnenRec, kostenInv, kostenRec, maandRijen, samengevoegd] = await Promise.all([
    rijenBijIds<Rij>(invoiceIds, (blok, a, b) => admin.from('invoices').select('id, amount_excl, vat_pct, amount_incl, description, status, client_id, contract_id, kind, invoice_month, geen_directe_kosten_bevestigd_op').in('id', blok).order('id').range(a, b)),
    rijenBijIds<Rij>(recIds, (blok, a, b) => admin.from('recurring_invoices').select('id, amount_excl, vat_pct, amount_incl, description, client_id, geen_directe_kosten_bevestigd_op').in('id', blok).order('id').range(a, b)),
    lijnenVan('invoice_id', invoiceIds),
    lijnenVan('recurring_id', recIds),
    kostenVan(admin, 'invoice_id', invoiceIds),
    kostenVan(admin, 'recurring_id', recIds),
    // Van de maand zelf: de status (geannuleerd?) en haar eigen bedrag. Een gefactureerde maand houdt haar bedrag als de reeks daarna een andere prijs krijgt.
    rijenBijIds<MaandRij>(recIds, (blok, a, b) => admin.from('recurring_invoice_months').select('*').in('recurring_id', blok).in('month', maanden).order('id').range(a, b)),
    samengevoegdIn(admin, invoiceIds),
  ])
  const opAangemaakt = (x: Rij, y: Rij) => String(x.created_at ?? '').localeCompare(String(y.created_at ?? ''))
  const lijnenPerInv = new Map<string, Lijn[]>(); const lijnenPerRec = new Map<string, Lijn[]>()
  // Een lijn hoort bij de factuur, en enkel zonder factuur bij de reeks.
  for (const r of lijnenInv) lijnenPerInv.set(String(r.invoice_id), [...(lijnenPerInv.get(String(r.invoice_id)) ?? []), naarLijn(r)])
  for (const r of lijnenRec) if (!r.invoice_id) lijnenPerRec.set(String(r.recurring_id), [...(lijnenPerRec.get(String(r.recurring_id)) ?? []), naarLijn(r)])
  for (const m of [lijnenPerInv, lijnenPerRec]) for (const l of m.values()) l.sort((x, y) => x.volgnr - y.volgnr)
  const kostenPerInv = new Map<string, Kost[]>()
  for (const r of kostenInv.sort(opAangemaakt)) kostenPerInv.set(String(r.invoice_id), [...(kostenPerInv.get(String(r.invoice_id)) ?? []), naarKost(r)])
  // "Geen interne kost" op de factuur zelf zegt niets over de kosten die met een andere factuur meekwamen.
  const metKostVanAndere = new Set<string>()
  if (samengevoegd.length) {
    const hoofdVan = new Map(samengevoegd.map((x) => [x.id, x.gebundeld_in]))
    const mee = (await kostenVan(admin, 'invoice_id', [...hoofdVan.keys()])).sort(opAangemaakt)
    // Hangt een kost aan een lijn van haar eigen factuur, dan hangt ze hier aan de kopie van die lijn.
    const factuurVan = new Map(lijnenInv.map((l) => [String(l.id), String(l.invoice_id)]))
    const opHoofd = (r: Rij) => factuurVan.get(String(r.line_id)) === hoofdVan.get(String(r.invoice_id))
    const teKoppelen = mee.filter((r) => r.line_id && !opHoofd(r)).map((r) => String(r.invoice_id))
    const opVolgorde = (rijen: Rij[]) => rijen.map(naarLijn).sort((x, y) => x.volgnr - y.volgnr)
    const kopieVan = new Map<string, string>()
    const bronLijnen = await lijnenVan('invoice_id', teKoppelen)
    for (const id of new Set(teKoppelen)) {
      const kopieen = lijnenInv.filter((l) => String(l.invoice_id) === hoofdVan.get(id) && l.gebundeld_uit === id)
      for (const [van, naar] of koppelKopieen(opVolgorde(bronLijnen.filter((l) => String(l.invoice_id) === id)), opVolgorde(kopieen))) kopieVan.set(van, naar)
    }
    for (const r of mee) {
      const hoofd = hoofdVan.get(String(r.invoice_id))!
      const k = naarKost(r)
      const line_id = k.line_id && (opHoofd(r) ? k.line_id : kopieVan.get(k.line_id) ?? null)
      kostenPerInv.set(hoofd, [...(kostenPerInv.get(hoofd) ?? []), { ...k, line_id, van_factuur: String(r.invoice_id) }])
      if (r.status !== 'geannuleerd') metKostVanAndere.add(hoofd)
    }
  }
  const kostenPerRecMaand = new Map<string, Kost[]>()
  for (const r of kostenRec.sort(opAangemaakt)) { const s = `${r.recurring_id}:${r.maand}`; kostenPerRecMaand.set(s, [...(kostenPerRecMaand.get(s) ?? []), naarKost(r)]) }
  const maandRij = new Map(maandRijen.map((m) => [`${m.recurring_id}:${m.month}`, m]))

  for (const i of inv) {
    const kop: FactuurKop = {
      ref: { invoice_id: String(i.id) }, omzet_excl: n(i.amount_excl), btw_pct: n(i.vat_pct), omzet_incl: nn(i.amount_incl), omschrijving: (i.description as string | null) ?? null,
      factuurstatus: normalizeInvoiceStatus(i.status as string), client_id: (i.client_id as string | null) ?? null, contract_id: (i.contract_id as string | null) ?? null,
      kind: (i.kind as string | null) ?? 'client', bevestigd: !!i.geen_directe_kosten_bevestigd_op && !metKostVanAndere.has(String(i.id)), invoice_month: (i.invoice_month as string | null) ?? null,
    }
    const l = lijnenPerInv.get(kop.ref.invoice_id!) ?? []; const k = kostenPerInv.get(kop.ref.invoice_id!) ?? []
    uit.set(rijSleutel(kop.ref), { kop, lijnen: l, kosten: k, berekend: berekenKostenWinst({ omzet_excl: kop.omzet_excl, btw_pct: kop.btw_pct, omzet_incl: kop.omzet_incl, omschrijving: kop.omschrijving, factuurstatus: kop.factuurstatus, lijnen: l, kosten: k, geenDirecteKostenBevestigd: kop.bevestigd }) })
  }
  const recMap = new Map(rec.map((r) => [String(r.id), r]))
  for (const ref of recurringRefs) {
    const r = recMap.get(ref.recurring_id); if (!r) continue
    const m = maandRij.get(`${ref.recurring_id}:${ref.maand}`)
    const eigen = m && nn(m.amount_excl) !== null ? m : null
    const kop: FactuurKop = {
      ref: { recurring_id: ref.recurring_id, maand: ref.maand }, omzet_excl: n((eigen ?? r).amount_excl), btw_pct: n(eigen?.vat_pct ?? r.vat_pct), omzet_incl: nn((eigen ?? r).amount_incl), omschrijving: (r.description as string | null) ?? null,
      factuurstatus: normalizeInvoiceStatus(m?.status ?? 'te_versturen'), client_id: (r.client_id as string | null) ?? null, contract_id: null,
      kind: 'client', bevestigd: !!r.geen_directe_kosten_bevestigd_op, invoice_month: ref.maand,
    }
    // Veranderde de reeks na het factureren, dan heeft de maand haar eigen lijnen.
    const vast = maandInhoud(m)
    const l = vast ? vast.regels.map((x) => naarLijn({ ...x })) : lijnenPerRec.get(ref.recurring_id) ?? []; const k = kostenPerRecMaand.get(`${ref.recurring_id}:${ref.maand}`) ?? []
    uit.set(rijSleutel(kop.ref), { kop, lijnen: l, kosten: k, berekend: berekenKostenWinst({ omzet_excl: kop.omzet_excl, btw_pct: kop.btw_pct, omzet_incl: kop.omzet_incl, omschrijving: kop.omschrijving, factuurstatus: kop.factuurstatus, lijnen: l, kosten: k, geenDirecteKostenBevestigd: kop.bevestigd, lijnen_bedrag: vast ? kop.omzet_excl : n(r.amount_excl) }) })
  }
  return uit
}

/** Eén factuur (of recurring maand), voor het detailscherm. */
export async function laadFactuurMetKosten(admin: Admin, ref: FactuurRef): Promise<FactuurMetKosten | null> {
  const m = ref.invoice_id ? await kostenPerFactuur(admin, [ref.invoice_id], []) : await kostenPerFactuur(admin, [], [{ recurring_id: ref.recurring_id!, maand: ref.maand! }])
  return m.get(rijSleutel(ref)) ?? null
}

type ContractFactuur = { id: string; contract_id: string | null; status: string | null; gebundeld_in?: string | null }

/**
 * De maandreeksen van deze contracten: de kosten bij hun maanden, en de maanden die intussen een eigen factuur hebben
 * (die factuur hoort bij het contract van de reeks, ook als ze er zelf geen heeft). Een maand telt zoals in het
 * Financieel overzicht (itemsUitReeks): binnen de looptijd, niet weggehaald en niet geannuleerd.
 */
async function reeksenVanContracten(admin: Admin, contractIds: string[]): Promise<{ kosten: { contract_id: string; kost: Kost }[]; factuurContract: Map<string, string> }> {
  const reeksen = await rijenBijIds<RuweReeks>(contractIds, (blok, a, b) => admin.from('recurring_invoices').select('*').in('contract_id', blok).order('id').range(a, b))
  if (!reeksen.length) return { kosten: [], factuurContract: new Map() }
  const ids = reeksen.map((r) => r.id)
  const [maanden, kosten, contracten] = await Promise.all([
    rijenBijIds<RuweMaand>(ids, (blok, a, b) => admin.from('recurring_invoice_months').select('*').in('recurring_id', blok).order('id').range(a, b)),
    kostenVan(admin, 'recurring_id', ids),
    rijenBijIds<{ id: string; start_date: string | null; end_date: string | null }>(contractIds, (blok, a, b) => admin.from('contracts').select('id, start_date, end_date').in('id', blok).order('id').range(a, b)),
  ])
  const facturen = await rijenBijIds<{ id: string }>(maanden.map((m) => m.invoice_id), (blok, a, b) => admin.from('invoices').select('id').in('id', blok).order('id').range(a, b))
  const bestaat = new Set(facturen.map((f) => f.id))
  const eind = new Map(contracten.map((c) => [c.id, laatsteMaand(c)]))
  const nuMaand = dagBrussel(new Date()).slice(0, 7)
  const reeksContract = new Map(reeksen.map((r) => [r.id, r.contract_id!]))
  return {
    factuurContract: new Map(maanden.filter((m) => m.invoice_id && bestaat.has(m.invoice_id)).map((m) => [m.invoice_id!, reeksContract.get(m.recurring_id)!])),
    kosten: reeksen.flatMap((r) => {
      const eigen = kosten.filter((k) => k.recurring_id === r.id && !k.invoice_id && k.maand && k.status !== 'geannuleerd')
      if (!eigen.length) return []
      const telt = new Set(itemsUitReeks(r, maanden, [], eind.get(r.contract_id!) ?? null, nuMaand, bestaat).items.filter((i) => isActiefItem(i.status)).map((i) => i.maand))
      return eigen.filter((k) => telt.has(String(k.maand).slice(0, 7))).map((k) => ({ contract_id: r.contract_id!, kost: naarKost(k) }))
    }),
  }
}

export type ContractKosten = { directeKosten: number; kostenOnbekend: number; status: KostenStatus; aantalFacturen: number; omzetExcl: number }

/**
 * Directe kosten van alle klantfacturen die aan een contract hangen — de brug
 * naar het vestingcontract. Enkel `kind = 'client'` en niet-geannuleerde
 * facturen; WAM-termijnfacturen hebben hun eigen kostenmechanisme.
 * Een factuur die in een andere samengevoegd is, staat op geannuleerd, maar haar
 * kosten blijven van haar eigen contract (zolang de factuur waar ze in zit loopt).
 * Hangt een kost aan een regel van een ander contract, dan telt ze daar, en horen
 * alle regels bij één ander contract, dan ook de kost van de hele factuur. Kosten bij
 * een maand van een reeks tellen bij het contract van die reeks. Allemaal zoals in het
 * Financieel overzicht (berekenContractWinst).
 */
export async function directeKostenVoorContracten(admin: Admin, contractIds: string[]): Promise<Map<string, ContractKosten>> {
  const uit = new Map<string, ContractKosten>()
  if (!contractIds.length) return uit
  type R = ContractFactuur
  // Vóór de migratie bestaat gebundeld_in nog niet: dan is er ook niets samengevoegd.
  const lees = async (bron: (velden: string) => Promise<R[]>) => bron('id, contract_id, status, gebundeld_in').catch((e: Error) => { if (/gebundeld_in/i.test(e.message)) return bron('id, contract_id, status'); throw e })
  const [opContract, regelsHier, reeks] = await Promise.all([
    lees((velden) => rijenBijIds<R>(contractIds, (blok, a, b) => admin.from('invoices').select(velden).in('contract_id', blok).or('kind.is.null,kind.eq.client').order('id').range(a, b))),
    rijenBijIds<{ invoice_id: string | null }>(contractIds, (blok, a, b) => admin.from('invoice_lines').select('id, invoice_id').in('contract_id', blok).order('id').range(a, b)),
    reeksenVanContracten(admin, contractIds),
  ])
  const opId = new Set(opContract.map((r) => r.id))
  const maandFacturen = await lees((velden) => rijenBijIds<R>([...reeks.factuurContract.keys()].filter((id) => !opId.has(id)), (blok, a, b) => admin.from('invoices').select(velden).in('id', blok).or('kind.is.null,kind.eq.client').order('id').range(a, b)))
  const rijen = [...opContract, ...maandFacturen.filter((r) => !r.contract_id).map((r) => ({ ...r, contract_id: reeks.factuurContract.get(r.id)! }))]
  const eigen = new Set(rijen.map((r) => r.id))
  // Facturen van een ander contract met een regel van een van deze contracten.
  const andere = [...new Set(regelsHier.map((x) => x.invoice_id).filter((x): x is string => !!x && !eigen.has(x)))]
  const [per, elders] = await Promise.all([
    kostenPerFactuur(admin, [...eigen, ...andere], []),
    lees((velden) => rijenBijIds<R>(andere, (blok, a, b) => admin.from('invoices').select(velden).in('id', blok).order('id').range(a, b))),
  ])
  const facturen = [...rijen, ...elders]
  const hoofden = await rijenBijIds<{ id: string; status: string | null }>(facturen.map((r) => r.gebundeld_in), (blok, a, b) => admin.from('invoices').select('id, status').in('id', blok).order('id').range(a, b))
  const lopend = new Set(hoofden.filter((h) => !isAfgesloten(normaliseerVerzendstatus(h.status))).map((h) => h.id))
  const gesloten = (r: R) => isAfgesloten(normaliseerVerzendstatus(r.status)) // geannuleerd of gecrediteerd
  const perContract = new Map<string, FactuurKostenWinst[]>()
  for (const r of rijen) { const f = per.get(`one:${r.id}`); if (f) perContract.set(r.contract_id!, [...(perContract.get(r.contract_id!) ?? []), ...(gesloten(r) ? [] : [f.berekend])]) }
  const metKost = [...per.values()].filter((f) => f.kosten.some((k) => k.status === 'actief' && !k.van_factuur)).flatMap((f) => f.lijnen.map((l) => l.id))
  const contractVan = new Map((await rijenBijIds<{ id: string; contract_id: string | null }>(metKost, (blok, a, b) => admin.from('invoice_lines').select('id, contract_id').in('id', blok).order('id').range(a, b))).map((l) => [l.id, l.contract_id]))
  // Elke kost telt één keer: bij het contract van de regel van haar eigen factuur waar ze aan hangt, anders bij dat van die
  // factuur. Ook als die factuur in een andere samengevoegd is (dan staat ze op geannuleerd en telt ze zolang die andere loopt).
  const mee = new Map<string, { bedrag: number; onbekend: number }>()
  const tel = (cid: string | null, k: Kost, teken: 1 | -1) => {
    if (!cid) return
    const m = mee.get(cid) ?? { bedrag: 0, onbekend: 0 }
    if (k.kostprijs_excl === null) m.onbekend += teken; else m.bedrag += teken * k.kostprijs_excl
    mee.set(cid, m)
    if (teken > 0 && contractIds.includes(cid) && !perContract.has(cid)) perContract.set(cid, [])
  }
  // Contracten met een doorgerekende lijn waar nog geen kost aan hangt.
  const lijnZonderKost = new Set<string | null>()
  for (const r of facturen) {
    const f = per.get(`one:${r.id}`)
    if (!f || f.kop.kind !== 'client') continue
    const teltZelf = !gesloten(r)
    const regels = new Set(f.lijnen.map((l) => l.id))
    const contracten = [...new Set(f.lijnen.map((l) => contractVan.get(l.id) ?? r.contract_id))]
    const vanFactuur = contracten.length === 1 ? contracten[0] : r.contract_id
    if (teltZelf && f.lijnen.some((l) => l.classificatie !== 'dienst' && !f.kosten.some((k) => k.status === 'actief' && k.line_id === l.id))) lijnZonderKost.add(r.contract_id)
    for (const k of f.kosten) {
      if (k.status !== 'actief') continue
      // Meegekomen met een andere factuur: die telt ze zelf.
      if (k.van_factuur) { if (teltZelf) tel(r.contract_id, k, -1); continue }
      const naar = k.line_id && regels.has(k.line_id) ? contractVan.get(k.line_id) ?? r.contract_id : vanFactuur
      if (teltZelf) { if (naar !== r.contract_id) { tel(r.contract_id, k, -1); tel(naar, k, 1) } }
      else if (r.gebundeld_in && lopend.has(r.gebundeld_in)) tel(naar, k, 1)
    }
  }
  for (const x of reeks.kosten) tel(x.contract_id, x.kost, 1)
  for (const [cid, items] of perContract) {
    const t = telSamen(items)
    const extra = mee.get(cid)
    if (extra) { t.directeKosten = rond2(t.directeKosten + extra.bedrag); t.kostenOnbekend += extra.onbekend }
    // De status volgt de kosten die hier tellen: een kost zonder prijs maakt het contract voorlopig waar ze telt.
    if (t.status !== 'controle_vereist') {
      if (t.kostenOnbekend > 0) t.status = 'voorlopig'
      else if (t.status === 'voorlopig' && !lijnZonderKost.has(cid)) t.status = 'volledig'
      else if (t.status === 'geen_directe_kosten' && t.directeKosten > 0) t.status = 'volledig'
    }
    uit.set(cid, { directeKosten: t.directeKosten, kostenOnbekend: t.kostenOnbekend, status: t.status, aantalFacturen: items.filter((i) => !i.geannuleerd).length, omzetExcl: t.omzetExcl })
  }
  return uit
}

export type DirecteKostenJaar = {
  /** Directe kosten per maand (index 0 = januari), excl. btw, enkel klantfacturen. */
  perMaand: number[]
  omzetPerMaand: number[]
  totaal: number
  statusTelling: Record<KostenStatus, number>
  aantalFacturen: number
  /** Per factuur, voor de export. */
  facturen: FactuurMetKosten[]
}

/** Financiën: doorgerekende kosten per maand van een boekjaar, uit de facturen. */
export async function directeKostenPerJaar(admin: Admin, year: number): Promise<DirecteKostenJaar> {
  const [inv, rec, maanden] = await Promise.all([
    alleRijen<{ id: string; kind: string | null }>((a, b) => admin.from('invoices').select('id, invoice_month, kind, status').like('invoice_month', `${year}-%`).order('id').range(a, b)),
    alleRijen<RecurringInvoice>((a, b) => admin.from('recurring_invoices').select('*').order('id').range(a, b)),
    // Elk jaar: een maand telt in de maand van haar factuurdatum, en die kan in een ander jaar liggen.
    alleRijen<{ recurring_id: string; month: string; billing_date: string | null; status: string | null; invoice_id: string | null; verwijderd_op: string | null }>((a, b) => admin.from('recurring_invoice_months').select('id, recurring_id, month, billing_date, status, invoice_id, verwijderd_op').order('id').range(a, b)),
  ])
  // Wat al gefactureerd is, telt ook als de reeks later korter werd.
  const gefactureerd = new Set(maanden.filter(maandIsGefactureerd).map((m) => `${m.recurring_id}:${m.month}`))
  // Een maand met een eigen factuur telt via die factuur, een weggehaalde maand niet (zoals loadCore in lib/finance-data.ts).
  const nietViaReeks = new Set(maanden.filter((m) => m.invoice_id || m.verwijderd_op).map((m) => `${m.recurring_id}:${m.month}`))
  const invoiceIds = inv.filter((i) => (i.kind ?? 'client') === 'client').map((i) => i.id)
  const refs = reeksMaandenVanJaar(rec, maanden, year)
    .filter(({ r, maand }) => !nietViaReeks.has(`${r.id}:${maand}`) && (recurringActiveInMonth(r, maand) || gefactureerd.has(`${r.id}:${maand}`)))
    .map(({ r, maand, telt }) => ({ recurring_id: r.id, maand, telt }))
  const teltIn = new Map(refs.map((x) => [`${x.recurring_id}:${x.maand}`, x.telt]))
  const per = await kostenPerFactuur(admin, invoiceIds, refs)
  const perMaand = Array(12).fill(0) as number[]; const omzetPerMaand = Array(12).fill(0) as number[]
  const statusTelling: Record<KostenStatus, number> = { volledig: 0, voorlopig: 0, controle_vereist: 0, geen_directe_kosten: 0, ongecontroleerd: 0 }
  const facturen: FactuurMetKosten[] = []
  for (const f of per.values()) {
    f.kop.invoice_month = teltIn.get(`${f.kop.ref.recurring_id}:${f.kop.ref.maand}`) ?? f.kop.invoice_month
    facturen.push(f)
    if (f.berekend.geannuleerd) continue
    const mi = Number((f.kop.invoice_month ?? '').slice(5, 7)) - 1
    if (mi >= 0 && mi < 12) { perMaand[mi] += f.berekend.directeKosten; omzetPerMaand[mi] += f.berekend.omzetExcl }
    statusTelling[f.berekend.status]++
  }
  return { perMaand, omzetPerMaand, totaal: perMaand.reduce((s, v) => s + v, 0), statusTelling, aantalFacturen: facturen.filter((f) => !f.berekend.geannuleerd).length, facturen }
}

export type KostprijsSuggestie = { kostprijs_maand: number | null; kostprijs_jaar: number | null; bron: string | null; categorie: string | null }

/**
 * Kostprijs voorstellen uit wat de app al weet. Vandaag: hosting uit de
 * Framer-sites van de klant (wat wij aan Framer betalen). Andere bronnen
 * bestaan niet in het datamodel; dan blijft de kostprijs leeg.
 */
export async function kostprijsSuggestie(admin: Admin, clientId: string | null, omschrijving: string): Promise<KostprijsSuggestie> {
  const categorie = vermoedelijkeKostenlijn(omschrijving)
  const leeg: KostprijsSuggestie = { kostprijs_maand: null, kostprijs_jaar: null, bron: null, categorie }
  if (!clientId || categorie !== 'Hosting') return leeg
  try {
    const { data } = await admin.from('framer_sites').select('naam, bedrag_excl, facturatie, opgezegd_op').eq('client_id', clientId).is('opgezegd_op', null).limit(1)
    const s = ((data ?? []) as { naam: string; bedrag_excl: number; facturatie: string }[])[0]
    if (!s) return leeg
    const bedrag = n(s.bedrag_excl)
    const perMaand = s.facturatie === 'annual' ? bedrag / 12 : bedrag
    return { kostprijs_maand: Math.round(perMaand * 100) / 100, kostprijs_jaar: Math.round(perMaand * 12 * 100) / 100, bron: `Framer-site "${s.naam}" (${s.facturatie === 'annual' ? 'jaarlijks' : 'maandelijks'} ${bedrag} excl. btw)`, categorie }
  } catch { return leeg }
}

/** Auditregel; mag nooit breken. */
export async function logKost(admin: Admin, r: {
  ref: FactuurRef; line_id?: string | null; cost_id?: string | null; actie: string; oud?: unknown; nieuw?: unknown
  effect_winst?: number | null; effect_vesting?: number | null; reden?: string | null; actor_user_id?: string | null; actor_email?: string | null
}): Promise<void> {
  try {
    await admin.from('invoice_cost_log').insert({
      invoice_id: r.ref.invoice_id ?? null, recurring_id: r.ref.recurring_id ?? null, maand: r.ref.maand ?? null,
      line_id: r.line_id ?? null, cost_id: r.cost_id ?? null, actie: r.actie, oud: r.oud ?? null, nieuw: r.nieuw ?? null,
      effect_winst: r.effect_winst ?? null, effect_vesting: r.effect_vesting ?? null, reden: r.reden ?? null,
      actor_user_id: r.actor_user_id ?? null, actor_email: r.actor_email ?? null,
    })
  } catch { /* audit mag nooit de hoofdflow breken */ }
}

/** Hangt deze factuur (via haar contract) aan een vestingcontract? Dan raakt een kost de vesting. */
export async function raaktVesting(admin: Admin, contractId: string | null): Promise<boolean> {
  if (!contractId) return false
  return (await lijstOfFout(admin.from('vesting_contracten').select('id').eq('contract_id', contractId).limit(1))).length > 0
}
