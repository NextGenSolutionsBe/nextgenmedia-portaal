import 'server-only'
import { revalidatePath } from 'next/cache'
import { betaaltermijnVan } from '@/lib/bedrijven/betaaltermijn-server'
import { rijenBijIds } from '@/lib/alle-rijen'
import { logAudit } from '@/lib/audit'
import { logContractEvent } from '@/lib/contract-audit'
import { leesFacturatieplan } from '@/lib/contracten/facturatieplan-ai'
import { contractPdf } from '@/lib/contracten/pdf-herstel'
import { klantBtwVerlegd } from '@/lib/facturen/btw-klant-server'
import { alVertrokken, reeksMaandVertrokken } from '@/lib/facturen/nummer-vertrokken'
import { VerwijderFout } from '@/lib/facturen/verwijder'
import { lijstOfFout, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { DEFAULT_VAT, billingDateFor, factuurBestaat, inclFromExcl, normalizeInvoiceStatus, shiftYM, termijnOfStandaard } from '@/lib/invoices'
import { formatEuro } from '@/lib/utils'
import { maakPlan, periodeNaam } from './contract-plan'
import { bewaarFacturen } from './contract-plan-server'
import { legMaandenVast } from './maand-vastleggen'
import { heeftMaand, maandenTussen } from './maanden'
import { plusDagen } from './planner-model'
import {
  FREQ_LABEL, FREQ_MAANDEN, eersteOpen, isMaand, isOnderhoudPost, isOnderhoudReeks, isOnderhoudTekst, komendeDatums, naarOnderhoudPost,
  overlapt, zelfdeOnderhoud, schuifLos, schuifPlan, schuifTekst, type OnderhoudMaand, type OnderhoudPost, type SchuifPlan,
} from './onderhoud'

/**
 * Onderhoud en hosting bij een contract: lezen wat er staat, instellen, en de start verschuiven. Verschuiven gaat in één
 * databankfunctie (`onderhoud_schuif`), alles of niets. Er wordt nooit een factuur weggehaald of verstuurd.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any; rpc: (f: string, a: Record<string, unknown>) => any; storage: any }
type Wie = { userId: string | null; email: string | null }
type Reeks = { id: string; contract_id: string | null; client_id: string | null; description: string | null; soort?: string | null; amount_excl: number | string | null; start_month: string; end_month: string | null; invoice_day: string | null; active: boolean | null; deleted_at: string | null }
type MaandRij = { id: string; recurring_id: string; month: string; status: string | null; billing_date: string | null; invoice_id: string | null; verwijderd_op: string | null; cancelled_at: string | null }
type Factuur = { id: string; contract_id: string | null; status: string | null; gebundeld_in: string | null; cancelled_at?: string | null; invoice_date: string; description: string | null; payment_term_days: number | null; prestatie_van: string | null; prestatie_tot: string | null; factuur_type: string | null; voorstel_sleutel: string | null; amount_excl: number | string | null; credit_van?: string | null }

/** Een uitleg voor het scherm: er is niets veranderd. */
export class OnderhoudFout extends VerwijderFout {}
const INTUSSEN = 'Dit onderhoud werd intussen aangepast. Herlaad de pagina.'
const ym = (v: string | null | undefined) => (v ? String(v).slice(0, 7) : null)
const dag = (v: string | null | undefined) => (v ? String(v).slice(0, 10) : null)

type Stand = { reeks: Reeks; rijen: MaandRij[]; facturen: Map<string, Factuur>; maanden: OnderhoudMaand[] }

/** De reeks met per maand of ze nog open staat. Wat de klant al kreeg of wat in een andere factuur zit, ligt vast. */
async function standVan(admin: Admin, reeksen: Reeks[]): Promise<Stand[]> {
  const rijen = await rijenBijIds<MaandRij>(reeksen.map((r) => r.id), (ids, a, b) => admin.from('recurring_invoice_months').select('*').in('recurring_id', ids).order('id').range(a, b))
  const ids = rijen.map((m) => m.invoice_id).filter((x): x is string => !!x)
  const [facturen, weg] = await Promise.all([
    rijenBijIds<Factuur>(ids, (blok, a, b) => admin.from('invoices').select('*').in('id', blok).order('id').range(a, b)),
    ids.length ? alVertrokken(admin, ids) : new Map<string, string>(),
  ])
  const per = new Map(facturen.map((f) => [f.id, f]))
  return reeksen.map((reeks) => {
    const eigen = rijen.filter((m) => m.recurring_id === reeks.id)
    return {
      reeks, rijen: eigen, facturen: per,
      maanden: eigen.map((m) => {
        const f = m.invoice_id ? per.get(m.invoice_id) : undefined
        const stand = f
          ? f.gebundeld_in || weg.has(f.id) || normalizeInvoiceStatus(f.status) === 'verstuurd' ? 'vast' as const : factuurBestaat(f) ? 'open' as const : 'weg' as const
          : m.verwijderd_op || m.cancelled_at || ['geannuleerd', 'gecrediteerd'].includes(normalizeInvoiceStatus(m.status)) ? 'weg' as const
          : normalizeInvoiceStatus(m.status) === 'verstuurd' ? 'vast' as const : 'open' as const
        return { id: m.id, maand: ym(m.month)!, stand, datum: dag(f?.invoice_date ?? m.billing_date), factuur: f?.id ?? null }
      }),
    }
  })
}

const vorm = (s: Stand) => ({ start: ym(s.reeks.start_month)!, eind: ym(s.reeks.end_month), maanden: s.maanden })

/** Onderhoud dat als losse facturen op het contract staat (per kwartaal of per jaar), enkel wat nog te factureren is. */
async function losVan(admin: Admin, contractId: string, inReeks: Set<string>): Promise<Factuur[]> {
  const alle = (await lijstOfFout<Factuur>(admin.from('invoices').select('*').eq('contract_id', contractId))).filter((f) => !inReeks.has(f.id) && !f.credit_van && normalizeInvoiceStatus(f.status) === 'te_versturen' && !f.gebundeld_in && !f.cancelled_at)
  const los = alle.filter((f) => isOnderhoudTekst(f.description) && (f.factuur_type === 'terugkerend' || /termijn \d+\/\d+/i.test(f.description ?? '')))
  const weg = los.length ? await alVertrokken(admin, los.map((f) => f.id)) : new Map<string, string>()
  return los.filter((f) => !weg.has(f.id)).sort((a, b) => a.invoice_date.localeCompare(b.invoice_date))
}

export type OnderhoudReeks = { id: string; naam: string; bedrag: number; start: string; eind: string | null; eerste: string | null; gefactureerd: number; komende: { maand: string; datum: string }[]; dubbel: boolean }
export type OnderhoudOverzicht = { reeksen: OnderhoudReeks[]; los: { aantal: number; eerste: string; laatste: string; titel: string; datums: string[] } | null; uitContract: OnderhoudPost[] | null }

const reeksenVan = async (admin: Admin, contractId: string) =>
  (await lijstOfFout<Reeks>(admin.from('recurring_invoices').select('*').eq('contract_id', contractId).is('deleted_at', null).order('start_month'))).filter((r) => r.active !== false && isOnderhoudReeks(r))

/** Alles over onderhoud op dit contract, voor het blok op de contractpagina. */
export async function onderhoudVanContract(admin: Admin, contractId: string): Promise<OnderhoudOverzicht> {
  const [reeksen, logs] = await Promise.all([
    reeksenVan(admin, contractId),
    lijstOfFout<{ details: { onderhoud?: OnderhoudPost[] } | null }>(admin.from('contract_facturatie_log').select('details, created_at').eq('contract_id', contractId).in('gebeurtenis', ['facturen_plannen', 'onderhoud_gelezen']).order('created_at', { ascending: false }).limit(10)),
  ])
  const standen = await standVan(admin, reeksen)
  const los = await losVan(admin, contractId, new Set(standen.flatMap((s) => s.maanden.map((m) => m.factuur)).filter((x): x is string => !!x)))
  return {
    reeksen: standen.map((s) => {
      const v = vorm(s), komende = komendeDatums(v, 6, (m) => billingDateFor(m, s.reeks.invoice_day))
      return {
        id: s.reeks.id, naam: s.reeks.description ?? 'Onderhoud', bedrag: Number(s.reeks.amount_excl) || 0, start: v.start, eind: v.eind, eerste: eersteOpen(v),
        gefactureerd: s.maanden.filter((m) => m.stand === 'vast').length, komende,
        dubbel: new Set(komende.map((k) => k.datum.slice(0, 7))).size < komende.length,
      }
    }),
    los: los.length ? { aantal: los.length, eerste: los[0].invoice_date.slice(0, 7), laatste: los[los.length - 1].invoice_date.slice(0, 7), titel: los[0].description ?? 'Onderhoud', datums: los.slice(0, 6).map((f) => f.invoice_date.slice(0, 10)) } : null,
    uitContract: logs.map((l) => l.details?.onderhoud).find((o) => Array.isArray(o)) ?? null,
  }
}

/** Het contract lezen: staat er onderhoud of hosting in, en voor hoeveel? Enkel een voorstel voor het venster. */
export async function leesOnderhoud(admin: Admin, contractId: string): Promise<{ posten: OnderhoudPost[]; analyse: string | null }> {
  const c = rijOfFout<{ signed_pdf_path: string | null; klant_getekend_pdf_path?: string | null; pdf_path: string | null } | null>(await admin.from('contracts').select('*').eq('id', contractId).maybeSingle())
  if (!c) throw new OnderhoudFout('Contract niet gevonden')
  const pdf = await contractPdf(admin, contractId, c.signed_pdf_path || c.klant_getekend_pdf_path || c.pdf_path)
  if (!pdf) throw new OnderhoudFout('Geen contract-pdf gevonden om te lezen.')
  const plan = await leesFacturatieplan(Buffer.from(await pdf.arrayBuffer()).toString('base64'))
  const posten = plan.posten.filter(isOnderhoudPost).map(naarOnderhoudPost)
  await admin.from('contract_facturatie_log').insert({ contract_id: contractId, gebeurtenis: 'onderhoud_gelezen', sync_status: 'ok', details: { onderhoud: posten } })
  return { posten, analyse: plan.analyse }
}

const ververs = (contractId: string | null) => { try { if (contractId) revalidatePath(`/admin/contracts/${contractId}`); revalidatePath('/admin/invoices') } catch { /* buiten een request */ } }
const vanTot = (start: string, eind: string | null) => `vanaf ${periodeNaam(start, 1)}${eind ? ` tot en met ${periodeNaam(eind, 1)}` : ', onbepaalde duur'}`

export type NieuwOnderhoud = { naam?: unknown; bedrag?: unknown; frequentie?: unknown; start?: unknown; eind?: unknown; omschrijving?: unknown; sleutel?: unknown }

/**
 * Onderhoud instellen. Elke maand = een maandreeks, ook zonder einde. Per kwartaal of per jaar = een rij facturen tot het
 * einde. De factuur staat altijd op de laatste dag van de maand waarin haar periode start.
 */
export async function maakOnderhoud(admin: Admin, contractId: string, b: NieuwOnderhoud, wie: Wie): Promise<{ melding: string }> {
  const c = rijOfFout<(Record<string, unknown> & { client_id: string | null; title: string | null }) | null>(await admin.from('contracts').select('*').eq('id', contractId).maybeSingle())
  if (!c) throw new OnderhoudFout('Contract niet gevonden')
  if (!c.client_id) throw new OnderhoudFout('Koppel eerst een klant aan het contract.')
  const naam = String(b.naam ?? '').replace(/\s+/g, ' ').trim().slice(0, 200), bedrag = Math.round(Number(b.bedrag) * 100) / 100
  const freq = String(b.frequentie ?? 'maandelijks'), stap = FREQ_MAANDEN[freq], start = b.start, eind = b.eind ? String(b.eind) : null
  if (!naam) throw new OnderhoudFout('Geef het onderhoud een naam.')
  if (!Number.isFinite(bedrag) || bedrag <= 0 || bedrag > 1_000_000) throw new OnderhoudFout('Vul het bedrag per factuur in, excl. btw.')
  if (!stap) throw new OnderhoudFout('Kies hoe vaak je factureert.')
  if (!isMaand(start)) throw new OnderhoudFout('Kies de maand waarin het onderhoud start.')
  if (eind && (!isMaand(eind) || eind < start)) throw new OnderhoudFout('Het einde ligt vóór de start.')
  if (stap > 1 && !eind) throw new OnderhoudFout('Kies hoe lang het onderhoud loopt. Zonder einde kan enkel per maand.')
  if (eind && maandenTussen(start, eind) > 240) throw new OnderhoudFout('Kies een looptijd van hoogstens twintig jaar.')
  const sleutel = typeof b.sleutel === 'string' && /^[0-9a-f-]{36}$/i.test(b.sleutel) ? b.sleutel : null

  const bestaand = await reeksenVan(admin, contractId)
  const mijn = sleutel ? rijOfFout<{ id: string } | null>(await admin.from('recurring_invoices').select('id').eq('aanmaak_sleutel', `onderhoud:${sleutel}`).maybeSingle()) : null
  if (mijn) return { melding: 'Dit onderhoud staat er al.' }
  const gelijk = (r: Pick<Reeks, 'description' | 'amount_excl'>) => zelfdeOnderhoud({ naam: r.description, bedrag: r.amount_excl }, { naam, bedrag })
  const botst = bestaand.find((r) => gelijk(r) && overlapt({ start: ym(r.start_month)!, eind: ym(r.end_month) }, { start, eind }))
  if (botst) throw new OnderhoudFout(`“${botst.description ?? 'Onderhoud'}” loopt al op dit contract (${formatEuro(Number(botst.amount_excl) || 0)}, ${vanTot(ym(botst.start_month)!, ym(botst.end_month))}). Pas daar de start of het einde aan, dan komt er niets dubbel.`)
  const los = (await losVan(admin, contractId, new Set())).filter((f) => f.invoice_date.slice(0, 7) >= start && (!eind || f.invoice_date.slice(0, 7) <= eind) && gelijk(f))
  const eigenReeks = new Set((await standVan(admin, bestaand)).flatMap((s) => s.maanden.map((m) => m.factuur)))
  const naast = los.filter((f) => !eigenReeks.has(f.id) && !(sleutel && f.voorstel_sleutel?.includes(`:ond:${sleutel.slice(0, 8)}:`)))
  if (naast.length) throw new OnderhoudFout(`Er ${naast.length === 1 ? 'staat al 1 onderhoudsfactuur' : `staan al ${naast.length} onderhoudsfacturen`} klaar in die periode (“${naast[0].description}”). Verschuif die, dan komt er niets dubbel.`)

  const btw = await klantBtwVerlegd(admin as never, c.client_id) ? 0 : DEFAULT_VAT
  const tekst = String(b.omschrijving ?? '').trim().slice(0, 2000)
  let melding: string
  if (stap === 1) {
    const termijn = await betaaltermijnVan(admin as never, typeof c.bedrijf === 'string' ? c.bedrijf : null)
    const periode = periodeNaam(start, 1)
    // De maand in de omschrijving schuift op elke factuur mee (lib/facturatie/maanden.ts).
    const omschrijving = tekst ? tekst.replace(/\[periode\]/gi, periode) : `${naam} voor de periode ${periode}.`
    const { data, error } = await admin.from('recurring_invoices').insert({
      client_id: c.client_id, contract_id: contractId, service_slug: c.service_slug ?? null, start_month: start, end_month: eind, description: naam, soort: 'onderhoud',
      amount_excl: bedrag, vat_pct: btw, amount_incl: inclFromExcl(bedrag, btw), active: true, invoice_day: 'last', created_by: wie.userId, payment_term_days: termijn,
      klant_referentie: (c.bestelbon_nummer as string | null) || null, aanmaak_sleutel: sleutel ? `onderhoud:${sleutel}` : null,
    }).select('id').single()
    if (error?.code === '23505') return { melding: 'Dit onderhoud staat er al.' }
    if (error) throw new Error(error.message)
    const { error: le } = await admin.from('invoice_lines').insert({ recurring_id: data.id, invoice_id: null, volgnr: 1, artikel: naam, omschrijving, aantal: 1, eenheid: 'maand', prijs_excl: bedrag, btw_pct: btw, korting_pct: 0, is_extra: false, classificatie: 'dienst' })
    if (le) { await admin.from('recurring_invoices').delete().eq('id', data.id); throw new OnderhoudFout('De omschrijving kon niet bewaard worden. Er is niets opgeslagen, probeer het opnieuw.') }
    melding = `Onderhoud ingesteld: ${formatEuro(bedrag)} per maand ${vanTot(start, eind)}.`
  } else {
    const perioden = Math.ceil((maandenTussen(start, eind!) + 1) / stap)
    const plan = maakPlan({ contractTitel: c.title ?? '', getekendOp: null, btwPct: btw, moment: 'eerste', posten: [{ naam, soort: 'terugkerend', frequentie: freq as 'kwartaal', bedrag, perioden, start: `${start}-01`, inbegrepen: [], omschrijving: tekst || null }] })
    const facturen = plan.facturen.map((f) => ({ ...f, sleutel: `ond:${(sleutel ?? crypto.randomUUID()).slice(0, 8)}:${f.periode}`, datum: billingDateFor(f.periode, 'last') }))
    const { ids, nietGelukt } = await bewaarFacturen(admin, c, c.client_id, facturen, { door: wie.email, userId: wie.userId, note: 'Onderhoud, ingesteld op het contract.', bron: 'Onderhoud op contract' })
    if (nietGelukt.length) throw new OnderhoudFout(ids.length ? `${ids.length} van de ${facturen.length} facturen staan klaar. Klik nog eens op bewaren, wat er al staat komt niet dubbel.` : 'Bewaren lukte niet, probeer het opnieuw.')
    melding = `Onderhoud ingesteld: ${facturen.length} ${facturen.length === 1 ? 'factuur' : 'facturen'} van ${formatEuro(bedrag)} ${FREQ_LABEL[freq]}, ${vanTot(start, eind)}.`
  }
  await logContractEvent(admin as never, contractId, 'onderhoud_ingesteld', { actor: wie.email ?? 'systeem', meta: { naam, bedrag, frequentie: freq, start, eind } })
  await logAudit({ action: 'contract.onderhoud_ingesteld', entityType: 'contract', entityId: contractId, summary: melding, actorUserId: wie.userId, actorEmail: wie.email, actorRole: 'staff', metadata: { naam, bedrag, frequentie: freq, start, eind } }).catch(() => {})
  ververs(contractId)
  return { melding }
}

const factuurWijziging = (f: Factuur, datum: string, delta: number) => {
  const periode = { van: dag(f.prestatie_van), tot: dag(f.prestatie_tot) }
  return {
    id: f.id, oud: dag(f.invoice_date), datum, vervalt: plusDagen(datum, termijnOfStandaard(f.payment_term_days)), titel: schuifTekst(f.description, delta, periode),
    van: periode.van && delta ? `${shiftYM(periode.van.slice(0, 7), delta)}-01` : null,
    tot: periode.tot && delta ? billingDateFor(shiftYM(periode.tot.slice(0, 7), delta), 'last') : null,
  }
}

/** De maandnamen in de artikelen van deze facturen en van de reeks zelf mee verzetten. */
async function regelsMee(admin: Admin, facturen: { id: string; delta: number; f: Factuur }[], reeks?: { id: string; delta: number }): Promise<{ id: string; artikel: string | null; omschrijving: string | null }[]> {
  const ids = facturen.filter((x) => x.delta).map((x) => x.id)
  type Regel = { id: string; invoice_id: string | null; artikel: string | null; omschrijving: string | null }
  const [van, eigen] = await Promise.all([
    rijenBijIds<Regel>(ids, (blok, a, b) => admin.from('invoice_lines').select('id, invoice_id, artikel, omschrijving').in('invoice_id', blok).order('id').range(a, b)),
    reeks?.delta ? lijstOfFout<Regel>(admin.from('invoice_lines').select('id, invoice_id, artikel, omschrijving').eq('recurring_id', reeks.id).is('invoice_id', null)) : [],
  ])
  const uit = [
    ...van.map((l) => { const x = facturen.find((y) => y.id === l.invoice_id)!, p = { van: dag(x.f.prestatie_van), tot: dag(x.f.prestatie_tot) }; return { l, artikel: schuifTekst(l.artikel, x.delta, p), omschrijving: schuifTekst(l.omschrijving, x.delta, p) } }),
    ...eigen.map((l) => ({ l, artikel: schuifTekst(l.artikel, reeks!.delta), omschrijving: schuifTekst(l.omschrijving, reeks!.delta) })),
  ]
  return uit.filter((x) => x.artikel !== x.l.artikel || x.omschrijving !== x.l.omschrijving).map((x) => ({ id: x.l.id, artikel: x.artikel, omschrijving: x.omschrijving }))
}

/**
 * Een reeks onderhoud verschuiven: vanaf de eerste open maand (de start), of vanaf één maand (een factuur die iemand in
 * Facturen naar een andere maand zet). Alles wat erna komt, schuift evenveel mee.
 */
export async function schuifOnderhoud(admin: Admin, reeksId: string, o: { naar: string; vanaf?: string; datum?: string; eind?: string | null }, wie: Wie): Promise<{ plan: SchuifPlan; melding: string }> {
  const reeks = rijOfFout<Reeks | null>(await admin.from('recurring_invoices').select('*').eq('id', reeksId).maybeSingle())
  if (!reeks || reeks.deleted_at) throw new OnderhoudFout('Dit onderhoud bestaat niet meer. Herlaad de pagina.')
  const [s] = await standVan(admin, [reeks])
  const v = vorm(s)
  const r = schuifPlan({ ...v, maanden: s.maanden, vanaf: o.vanaf, naar: o.naar, datum: o.datum, ...(o.eind !== undefined ? { nieuwEind: o.eind } : {}) })
  if ('fout' in r) throw new OnderhoudFout(r.fout)
  const { plan } = r
  const bron = o.vanaf ?? eersteOpen(v) ?? v.start
  // Een maand die de klant al per mail of via Peppol kreeg maar die niemand markeerde, verandert niet meer van datum.
  const vertrokken = await reeksMaandVertrokken(admin, reeksId, (m) => m >= bron || (!!plan.eind && m > plan.eind))
  if (vertrokken) throw new OnderhoudFout(vertrokken)
  const startMee = maandenTussen(v.start, plan.start)
  const regelsReeks = await regelsMee(admin, [], { id: reeksId, delta: startMee })
  // Maandnamen in de titel of de artikelen tellen vanaf de start: wat al gefactureerd is, houdt zijn eigen tekst.
  if (startMee && (regelsReeks.length || heeftMaand(reeks.description))) await legMaandenVast(admin as never, reeksId)
  const facturen = plan.rijen.flatMap((x) => { const f = x.factuur ? s.facturen.get(x.factuur) : undefined; return f ? [{ id: f.id, f, delta: maandenTussen(x.van, x.maand), datum: x.datum, maand: x.maand }] : [] })
  const regels = [...regelsReeks, ...await regelsMee(admin, facturen)]
  const { error } = await admin.rpc('onderhoud_schuif', {
    p_reeks: reeksId,
    p_gezien: { start: v.start, eind: v.eind, maanden: Object.fromEntries(s.rijen.map((m) => [m.id, `${m.month}|${m.status ?? ''}|${m.invoice_id ?? ''}`])) },
    p_patch: { start: plan.start, eind: plan.eind, dag: 'last', titel: schuifTekst(reeks.description, startMee) },
    p_rijen: plan.rijen.map(({ id, maand, datum }) => ({ id, maand, datum })), p_overslaan: plan.overslaan, p_weg: plan.wegMarkering,
    p_facturen: facturen.map((x) => ({ ...factuurWijziging(x.f, x.datum, x.delta), periode: x.maand })), p_regels: regels,
    p_kosten_vanaf: bron, p_delta: plan.delta, p_door: wie.email,
  })
  if (error) throw /intussen_gewijzigd|duplicate key/.test(error.message) ? new OnderhoudFout(INTUSSEN) : new Error(error.message)
  const melding = `${reeks.description ?? 'Onderhoud'}: ${o.vanaf && plan.start === v.start ? `de factuur van ${periodeNaam(o.vanaf, 1)} staat in ${periodeNaam(o.naar, 1)} en de volgende schuiven mee` : `eerste factuur in ${periodeNaam(o.naar, 1)}, daarna elke maand één${plan.eind ? ` tot en met ${periodeNaam(plan.eind, 1)}` : ''}`}.`
  if (reeks.contract_id) await logContractEvent(admin as never, reeks.contract_id, 'onderhoud_verschoven', { actor: wie.email ?? 'systeem', meta: { van: v.start, naar: o.naar, eind: plan.eind, maanden: plan.delta } })
  await logAudit({ action: 'contract.onderhoud_verschoven', entityType: 'recurring_invoice', entityId: reeksId, summary: melding, actorUserId: wie.userId, actorEmail: wie.email, actorRole: 'staff', metadata: { oud: { start: v.start, eind: v.eind, invoice_day: reeks.invoice_day }, plan } }).catch(() => {})
  ververs(reeks.contract_id)
  return { plan, melding }
}

/** Onderhoud dat als losse facturen klaarstaat: de eerste naar een andere maand, de rest evenveel mee. */
export async function schuifLosOnderhoud(admin: Admin, contractId: string, naar: string, wie: Wie): Promise<{ melding: string }> {
  if (!isMaand(naar)) throw new OnderhoudFout('Kies een geldige startmaand.')
  const standen = await standVan(admin, await reeksenVan(admin, contractId))
  const los = await losVan(admin, contractId, new Set(standen.flatMap((s) => s.maanden.map((m) => m.factuur)).filter((x): x is string => !!x)))
  if (!los.length) throw new OnderhoudFout('Er staan geen onderhoudsfacturen meer open. Herlaad de pagina.')
  const plan = schuifLos(los.map((f) => ({ id: f.id, datum: dag(f.invoice_date)!, van: dag(f.prestatie_van), tot: dag(f.prestatie_tot) })), naar)
  if (!plan.delta) return { melding: 'De eerste factuur staat al in die maand.' }
  const per = new Map(los.map((f) => [f.id, f]))
  const facturen = plan.rijen.map((x) => ({ id: x.id, f: per.get(x.id)!, delta: plan.delta, datum: x.datum }))
  const { error } = await admin.rpc('onderhoud_schuif', {
    p_reeks: null, p_gezien: {}, p_patch: {}, p_rijen: [], p_overslaan: [], p_weg: [], p_facturen: facturen.map((x) => ({ ...factuurWijziging(x.f, x.datum, x.delta), periode: x.f.prestatie_van ? shiftYM(x.f.prestatie_van.slice(0, 7), x.delta) : x.datum.slice(0, 7) })),
    p_regels: await regelsMee(admin, facturen), p_kosten_vanaf: null, p_delta: 0, p_door: wie.email,
  })
  if (error) throw /intussen_gewijzigd/.test(error.message) ? new OnderhoudFout(INTUSSEN) : new Error(error.message)
  const melding = `${los.length} ${los.length === 1 ? 'onderhoudsfactuur staat' : 'onderhoudsfacturen staan'} nu vanaf ${periodeNaam(naar, 1)}.`
  await logContractEvent(admin as never, contractId, 'onderhoud_verschoven', { actor: wie.email ?? 'systeem', meta: { naar, facturen: plan.rijen } })
  await logAudit({ action: 'contract.onderhoud_verschoven', entityType: 'contract', entityId: contractId, summary: melding, actorUserId: wie.userId, actorEmail: wie.email, actorRole: 'staff', metadata: { facturen: plan.rijen } }).catch(() => {})
  ververs(contractId)
  return { melding }
}

/** Zit deze factuur of maand in een reeks onderhoud? Dan schuift een andere maand kiezen de volgende mee. null = nee. */
export async function onderhoudVanItem(admin: Admin, item: { invoice_id?: string; recurring_id?: string; maand?: string }): Promise<{ reeksId: string; maand: string } | null> {
  const link = item.recurring_id ? { recurring_id: item.recurring_id, month: item.maand! } : rijOfFout<{ recurring_id: string; month: string } | null>(await admin.from('recurring_invoice_months').select('recurring_id, month').eq('invoice_id', item.invoice_id).maybeSingle())
  if (!link) return null
  const res = await admin.from('recurring_invoices').select('*').eq('id', link.recurring_id).maybeSingle()
  stopBijLeesfout(res)
  const r = res.data as Reeks | null
  return r && !r.deleted_at && isOnderhoudReeks(r) ? { reeksId: r.id, maand: ym(link.month)! } : null
}
