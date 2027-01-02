// Bundelen (server-only): welke facturen er bij kunnen, samen op één factuur
// zetten en terug apart. Het werk zelf doet de databank in één transactie
// (factuur_bundel, factuur_ontbundel). Er wordt nooit een factuur verwijderd:
// de andere facturen gaan op geannuleerd met een verwijzing naar de hoofdfactuur.

import { createHash } from 'node:crypto'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { rijenBijIds } from '@/lib/alle-rijen'
import { lijstOfFout, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { btwOfStandaard } from '@/lib/invoices'
import { regelUitBedrag } from '@/lib/facturen/regels'
import { laadFactuurItem } from '@/lib/facturatie/item-server'
import { alVertrokken } from '@/lib/facturen/nummer-vertrokken'
import { metReeksContract, zonderWachtend } from '@/lib/facturen/wacht-op-contract'
import { tabVan, type PlannerStatus } from '@/lib/facturatie/planner-model'
import { bundelFout, bundelTitel, bundelTotalen, isOpen, kiesHoofd, regelsUitRijen, samenvoegTitel, standaardMee, waaromNietBundelen, waaromNietSamen, type BundelFactuur } from '@/lib/facturen/bundel'

type Admin = ReturnType<typeof createAdminSupabaseClient>
const KOL = 'id, client_id, contract_id, bedrijf, status, gebundeld_in, wacht_op, invoice_date, description, amount_excl, vat_pct, voorstel_sleutel, credit_van'
type Rij = BundelFactuur & { vat_pct: number | string | null; voorstel_sleutel?: string | null }

export class BundelFout extends Error {
  constructor(bericht: string, public status = 409) { super(bericht) }
}

export type BundelKandidaat = { id: string; titel: string; datum: string; bedrag_excl: number; mee: boolean; /** Titel van het contract als het een ander contract is dan dat van deze factuur. */ contract: string | null }
export type BundelStand = {
  /** Kan er iets bij (de factuur staat bij Te factureren en is zelf niet gebundeld)? */
  kan: boolean
  titel: string
  kandidaten: BundelKandidaat[]
  /** Open facturen van dezelfde klant die er niet bij kunnen (ander bedrijf, of zonder contract). */
  anders: number
  /** Facturen die al in deze factuur zitten. */
  gebundeld: { id: string; titel: string; datum: string; bedrag_excl: number }[]
  /** Deze factuur zit zelf in een andere factuur. */
  in: { id: string; titel: string; datum: string } | null
}

const titelVan = (r: Pick<Rij, 'description'>) => (r.description ?? '').trim() || 'Factuur'
const datumVan = (r: Pick<Rij, 'invoice_date'>) => String(r.invoice_date ?? '').slice(0, 10)

/** Heeft de klant een van deze facturen al (gemaild of via Peppol, nog niet gemarkeerd), dan verandert er niets meer aan. */
async function eisNietVertrokken(admin: Admin, rijen: Rij[]) {
  const nummers = await alVertrokken(admin, rijen.map((r) => r.id))
  for (const r of rijen) if (nummers.has(r.id)) throw new BundelFout(`${titelVan(r)} vertrok al als ${nummers.get(r.id)} en kan niet meer samengevoegd of apart gezet worden.`)
}

/** Van deze facturen: die van een contract dat niet getekend is. Ze staan niet bij Te factureren en komen dus ook niet op een andere factuur. */
async function wachtOpHandtekening(admin: Admin, rijen: Rij[]): Promise<Set<string>> {
  const maanden = await rijenBijIds<{ recurring_id: string; invoice_id: string | null }>(rijen.filter((r) => !r.contract_id).map((r) => r.id), (ids, a, b) => admin.from('recurring_invoice_months').select('id, recurring_id, invoice_id').in('invoice_id', ids).order('id').range(a, b))
  const reeksen = await rijenBijIds<{ id: string; contract_id: string | null }>(maanden.map((m) => m.recurring_id), (ids, a, b) => admin.from('recurring_invoices').select('id, contract_id').in('id', ids).order('id').range(a, b))
  const vrij = new Set((await zonderWachtend(admin, metReeksContract(rijen, reeksen, maanden))).map((r) => r.id))
  return new Set(rijen.filter((r) => !vrij.has(r.id)).map((r) => r.id))
}

async function teFactureren(admin: Admin, id: string): Promise<boolean> {
  const r = await laadFactuurItem(admin, `inv:${id}`)
  if (r.status !== 200) return false
  return tabVan({ status: (r.body as { status: PlannerStatus }).status }) === 'te_factureren'
}

export async function bundelStand(admin: Admin, invoiceId: string): Promise<BundelStand | null> {
  const h = rijOfFout(await admin.from('invoices').select(KOL).eq('id', invoiceId).maybeSingle())
  if (!h) return null
  const hoofd = h as Rij
  const [kinderenVan, ouderVan] = await Promise.all([
    admin.from('invoices').select(KOL).eq('gebundeld_in', invoiceId).order('invoice_date'),
    hoofd.gebundeld_in ? admin.from('invoices').select(KOL).eq('id', hoofd.gebundeld_in).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ])
  stopBijLeesfout(kinderenVan, ouderVan)
  const ouder = ouderVan.data
  const gebundeld = ((kinderenVan.data ?? []) as Rij[]).map((r) => ({ id: r.id, titel: titelVan(r), datum: datumVan(r), bedrag_excl: Number(r.amount_excl) || 0 }))
  const leeg: BundelStand = { kan: false, titel: titelVan(hoofd), kandidaten: [], anders: 0, gebundeld, in: ouder ? { id: (ouder as Rij).id, titel: titelVan(ouder as Rij), datum: datumVan(ouder as Rij) } : null }
  if (!hoofd.client_id || hoofd.credit_van || !isOpen(hoofd) || !(await teFactureren(admin, invoiceId))) return leeg

  const rijen = await lijstOfFout(admin.from('invoices').select(KOL)
    .eq('client_id', hoofd.client_id).neq('id', invoiceId).is('gebundeld_in', null)
    .not('status', 'in', '("verstuurd","gefactureerd","betaald","geannuleerd","gecrediteerd")')
    .order('invoice_date').limit(60)) as Rij[]
  const ids = rijen.map((r) => r.id)
  const nummers = await alVertrokken(admin, [invoiceId, ...ids])
  if (nummers.has(invoiceId)) return leeg
  const met = ids.length ? await lijstOfFout(admin.from('invoices').select('gebundeld_in').in('gebundeld_in', ids)) : []
  const metBundel = new Set((met as { gebundeld_in: string }[]).map((r) => r.gebundeld_in))
  const nietGetekend = await wachtOpHandtekening(admin, rijen)
  const mogelijk: Rij[] = []
  let anders = 0
  for (const r of rijen) {
    if (nummers.has(r.id) || nietGetekend.has(r.id)) continue
    const reden = waaromNietBundelen(hoofd, { ...r, heeft_bundel: metBundel.has(r.id) })
    if (reden) { if (!r.wacht_op) anders++; continue }
    mogelijk.push(r)
  }
  const titels = await contractTitels(admin, [hoofd.contract_id, ...mogelijk.map((r) => r.contract_id)])
  const kandidaten: BundelKandidaat[] = mogelijk.map((r) => ({
    id: r.id, titel: titelVan(r), datum: datumVan(r), bedrag_excl: Number(r.amount_excl) || 0, mee: standaardMee(hoofd, r),
    contract: r.contract_id && r.contract_id !== hoofd.contract_id ? titels.get(r.contract_id) ?? 'Ander contract' : null,
  }))
  const contractTitel = hoofd.contract_id ? titels.get(hoofd.contract_id) ?? null : null
  return { ...leeg, kan: true, kandidaten, anders, titel: gebundeld.length ? titelVan(hoofd) : bundelTitel(contractTitel, hoofd.description) }
}

async function contractTitels(admin: Admin, ids: (string | null)[]): Promise<Map<string, string>> {
  const uniek = [...new Set(ids.filter((x): x is string => !!x))]
  if (!uniek.length) return new Map()
  const { data, error } = await admin.from('contracts').select('id, title').in('id', uniek)
  stopBijLeesfout({ error }) // de titel van het contract wordt de titel van de factuur
  return new Map(((data ?? []) as { id: string; title: string | null }[]).map((c) => [c.id, (c.title ?? '').trim() || 'Contract']))
}

/** Die regel heeft een vaste id: voegen twee mensen op hetzelfde moment samen, dan staat ze er toch maar één keer op. */
const vasteRegelId = (invoiceId: string) => {
  const h = createHash('sha256').update(`regel:${invoiceId}`).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
}

/** Een factuur van vóór de regels krijgt één regel met haar bedrag (verandert niets aan het bedrag). */
async function zorgVoorRegel(admin: Admin, f: Rij) {
  const bedrag = Number(f.amount_excl) || 0
  if (!(bedrag > 0)) return
  const { count, error: telFout } = await admin.from('invoice_lines').select('id', { count: 'exact', head: true }).eq('invoice_id', f.id)
  stopBijLeesfout({ error: telFout }) // een telling die mislukt is geen nul: dan kwam het bedrag er een tweede keer bij
  if ((count ?? 0) > 0) return
  const r = regelUitBedrag(titelVan(f), bedrag, btwOfStandaard(f.vat_pct))
  const { error } = await admin.from('invoice_lines').insert({
    id: vasteRegelId(f.id), invoice_id: f.id, volgnr: 1, omschrijving: r.omschrijving, artikel: r.artikel, aantal: r.aantal, eenheid: r.eenheid, prijs_excl: r.prijs_excl,
    btw_pct: r.btw_pct, korting_pct: 0, korting_eur: 0, is_extra: false, classificatie: 'dienst',
  })
  if (error && error.code !== '23505') throw new Error(error.message)
}

/**
 * Na het samenvoegen of terug apart zetten: klopt het bedrag van de factuur nog met
 * haar regels? Paste iemand net een regel aan, dan was het totaal op de oude regel gerekend.
 */
async function bedragVolgtRegels(admin: Admin, id: string, vatPct: Rij['vat_pct'], gerekend: ReturnType<typeof bundelTotalen>): Promise<ReturnType<typeof bundelTotalen>> {
  const { data, error } = await admin.from('invoice_lines').select('*').eq('invoice_id', id).order('volgnr')
  if (error || !data?.length) return gerekend
  const nu = bundelTotalen(regelsUitRijen(data as Record<string, unknown>[], btwOfStandaard(vatPct)))
  if (nu.excl === gerekend.excl && nu.incl === gerekend.incl) return gerekend
  const { error: fout } = await admin.from('invoices')
    .update({ amount_excl: nu.excl, amount_incl: nu.incl, contract_bedrag_excl: nu.contract, ...(nu.vat !== null ? { vat_pct: nu.vat } : {}), updated_at: new Date().toISOString() })
    .eq('id', id).not('status', 'in', '("verstuurd","gefactureerd","betaald")')
  if (fout) { console.error('[bundel] bedrag bijwerken', id, fout.message); return gerekend }
  return nu
}

export async function bundel(admin: Admin, o: { hoofd: string; andere: string[]; titel: string | null; door: string | null }): Promise<{ regels: number; totaal: number }> {
  const andere = [...new Set(o.andere)].filter((x) => x !== o.hoofd)
  if (!andere.length) throw new BundelFout('Kies minstens één andere factuur.', 400)
  if (andere.length > 40) throw new BundelFout('Hoogstens 40 facturen tegelijk.', 400)
  const gelezen = await Promise.all([
    admin.from('invoices').select(KOL).eq('id', o.hoofd).maybeSingle(),
    admin.from('invoices').select(KOL).in('id', andere),
    admin.from('invoices').select('gebundeld_in').in('gebundeld_in', andere),
  ])
  stopBijLeesfout(...gelezen)
  const [{ data: h }, { data: rest }, { data: kinderVan }] = gelezen
  if (!h) throw new BundelFout('Factuur niet gevonden.', 404)
  const hoofd = h as Rij
  if (!isOpen(hoofd) || !(await teFactureren(admin, hoofd.id))) throw new BundelFout('Deze factuur staat niet bij Te factureren.')
  const rijen = (rest ?? []) as Rij[]
  if (rijen.length !== andere.length) throw new BundelFout('Een van de facturen bestaat niet meer.', 404)
  const metBundel = new Set(((kinderVan ?? []) as { gebundeld_in: string }[]).map((r) => r.gebundeld_in))
  for (const r of rijen) {
    const reden = waaromNietBundelen(hoofd, { ...r, heeft_bundel: metBundel.has(r.id) })
    if (reden) throw new BundelFout(`${titelVan(r)}: ${reden}`)
  }
  await eisNietVertrokken(admin, [hoofd, ...rijen])
  const wacht = await wachtOpHandtekening(admin, rijen)
  for (const r of rijen) if (wacht.has(r.id)) throw new BundelFout(`${titelVan(r)}: het contract is niet getekend.`)
  const volgorde = andere.map((id) => rijen.find((r) => r.id === id)!)
  for (const f of [hoofd, ...volgorde]) await zorgVoorRegel(admin, f)

  const { data: lijnen, error: le } = await admin.from('invoice_lines').select('*').in('invoice_id', [hoofd.id, ...andere]).order('volgnr')
  if (le) throw new Error(le.message)
  const alle = (lijnen ?? []) as Record<string, unknown>[]
  const vanHoofd = alle.filter((l) => l.invoice_id === hoofd.id)
  const vanAndere = volgorde.flatMap((f) => alle.filter((l) => l.invoice_id === f.id))
  const totalen = bundelTotalen(regelsUitRijen([...vanHoofd, ...vanAndere], btwOfStandaard(hoofd.vat_pct)))
  const { data, error } = await admin.rpc('factuur_bundel', {
    p_hoofd: hoofd.id, p_andere: andere, p_hoofd_lijnen: vanHoofd.map((l) => l.id), p_andere_lijnen: vanAndere.map((l) => l.id),
    p_excl: totalen.excl, p_incl: totalen.incl, p_contract: totalen.contract, p_vat: totalen.vat, p_titel: (o.titel ?? '').trim().slice(0, 300) || null, p_door: o.door,
  })
  if (error) throw new BundelFout(bundelFout(error.message))
  return { regels: Number(data) || 0, totaal: (await bedragVolgtRegels(admin, hoofd.id, hoofd.vat_pct, totalen)).excl }
}

export async function ontbundel(admin: Admin, o: { hoofd: string; door: string | null }): Promise<{ facturen: number }> {
  const gelezen = await Promise.all([
    admin.from('invoices').select(KOL).eq('id', o.hoofd).maybeSingle(),
    admin.from('invoices').select('id', { count: 'exact', head: true }).eq('gebundeld_in', o.hoofd),
  ])
  stopBijLeesfout(...gelezen)
  const [{ data: h }, { count }] = gelezen
  if (!h) throw new BundelFout('Factuur niet gevonden.', 404)
  if (!count) throw new BundelFout('Er zitten geen andere facturen in deze factuur.')
  if (!isOpen(h as Rij)) throw new BundelFout('Deze factuur is al gefactureerd. Terug apart kan dan niet meer.')
  await eisNietVertrokken(admin, [h as Rij])
  const { data: lijnen, error: le } = await admin.from('invoice_lines').select('*').eq('invoice_id', o.hoofd).is('gebundeld_uit', null).order('volgnr')
  if (le) throw new Error(le.message)
  const blijven = (lijnen ?? []) as Record<string, unknown>[]
  const totalen = bundelTotalen(regelsUitRijen(blijven, btwOfStandaard((h as Rij).vat_pct)))
  const { data, error } = await admin.rpc('factuur_ontbundel', {
    p_hoofd: o.hoofd, p_blijven: blijven.map((l) => l.id), p_excl: totalen.excl, p_incl: totalen.incl, p_contract: totalen.contract, p_vat: totalen.vat, p_door: o.door,
  })
  if (error) throw new BundelFout(bundelFout(error.message))
  await bedragVolgtRegels(admin, o.hoofd, (h as Rij).vat_pct, totalen)
  return { facturen: Number(data) || 0 }
}

/**
 * Samenvoegen vanuit de lijst Te factureren: de gekozen facturen van één klant en
 * één bedrijf komen op één factuur (de vroegste, een factuur zonder contract eerst).
 * Zelfde werk als bundelen: regels gekopieerd met hun eigen contract, de andere
 * facturen op geannuleerd met een verwijzing, terug apart kan.
 */
export async function samenvoegen(admin: Admin, o: { ids: string[]; titel: string | null; door: string | null }): Promise<{ hoofd: string; regels: number; totaal: number; facturen: number }> {
  const ids = [...new Set(o.ids)]
  if (ids.length < 2) throw new BundelFout('Duid minstens twee facturen aan.', 400)
  if (ids.length > 40) throw new BundelFout('Hoogstens 40 facturen tegelijk.', 400)
  const { data, error } = await admin.from('invoices').select(KOL).in('id', ids)
  stopBijLeesfout({ error })
  const rijen = (data ?? []) as Rij[]
  if (rijen.length !== ids.length) throw new BundelFout('Een van de facturen bestaat niet meer.', 404)
  const reden = waaromNietSamen(rijen)
  if (reden) throw new BundelFout(reden, 400)
  const volgorde = ids.map((id) => rijen.find((r) => r.id === id)!)
  const hoofd = kiesHoofd(volgorde)!
  const andere = volgorde.filter((r) => r.id !== hoofd.id).map((r) => r.id)
  let titel = (o.titel ?? '').trim()
  if (!titel) {
    const titels = await contractTitels(admin, volgorde.map((r) => r.contract_id))
    titel = samenvoegTitel(volgorde.map((r) => (r.contract_id ? titels.get(r.contract_id) ?? r.contract_id : null)), hoofd)
  }
  const u = await bundel(admin, { hoofd: hoofd.id, andere, titel, door: o.door })
  return { hoofd: hoofd.id, ...u, facturen: ids.length }
}
