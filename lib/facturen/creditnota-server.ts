import 'server-only'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { laadFactuurItem } from '@/lib/facturatie/item-server'
import { bewaarMetRegels } from '@/lib/facturatie/factuur-bewaren'
import { tabVan, vandaagBrussel } from '@/lib/facturatie/planner-model'
import { lijstOfFout, rijOfFout } from '@/lib/leesfout'
import { rijenBijIds } from '@/lib/alle-rijen'
import { creditRegels, somCent, teCrediteren, waaromGeenCredit } from './creditnota'
import { factuurDag } from './export'
import type { FactuurItem } from './factuur-server'
import { berekenRegel, berekenTotalen, normaliseerRegels, type FactuurRegel } from './regels'

// Creditnota's bij een verstuurde factuur (regels: lib/facturen/creditnota.ts). Maken zet een
// nieuwe rij bij Te factureren; versturen (pdf, mail, Peppol, markeren) loopt via Factuur maken,
// net als bij elke factuur. De factuur zelf wordt nooit aangeraakt.

type Admin = ReturnType<typeof createAdminSupabaseClient>

export type Creditnota = { id: string; invoice_id: string; nummer: string | null; datum: string; bedrag_excl: number; bedrag_incl: number; verstuurd: boolean; reden: string | null }
type Rij = { id: string; extern_factuurnummer: string | null; invoice_date: string | null; sent_at: string | null; amount_excl: number | null; amount_incl: number | null; status: string; credit_reden: string | null }

/** De creditnota's op deze factuur (ook een die nog niet vertrok), zonder wat geannuleerd is. */
async function rijenVan(admin: Admin, itemIds: string[]): Promise<Rij[]> {
  const ids = [...new Set(itemIds.filter(Boolean))]
  if (!ids.length) return []
  return lijstOfFout<Rij>(admin.from('invoices').select('id, extern_factuurnummer, invoice_date, sent_at, amount_excl, amount_incl, status, credit_reden')
    .in('credit_van', ids).not('status', 'in', '(geannuleerd,gecrediteerd)').order('created_at').limit(200))
}
const naarCredit = (r: Rij): Creditnota => ({
  id: `inv:${r.id}`, invoice_id: r.id, nummer: r.extern_factuurnummer, datum: factuurDag(r.sent_at, String(r.invoice_date).slice(0, 10)),
  bedrag_excl: -(Number(r.amount_excl) || 0), bedrag_incl: -(Number(r.amount_incl) || 0), verstuurd: ['verstuurd', 'gefactureerd', 'betaald'].includes(r.status), reden: r.credit_reden,
})

/** Een maand van een reeks kan later een eigen factuur geworden zijn: dan telt ook wat op de maand gecrediteerd is. */
const sleutelsVan = (i: FactuurItem) => [i.id, ...(i.recurring_id && i.maand ? [`rec:${i.recurring_id}:${i.maand}`] : [])]

export type CreditStand = {
  /** Waarom het niet kan (null = het kan). */
  reden: string | null
  nummer: string | null; datum: string
  regels: { naam: string; uitleg: string | null; excl: number; btw_pct: number }[]
  /** Nog te crediteren excl. btw. */
  rest_excl: number
  eerder: Creditnota[]
}

async function laad(admin: Admin, id: string) {
  const r = await laadFactuurItem(admin, id)
  if (r.status !== 200 || r.body.doorverwijzen) return null
  const item = r.body as unknown as FactuurItem, d = item.detail
  const rijen = await rijenVan(admin, sleutelsVan(item))
  const lijnen = await rijenBijIds<Record<string, unknown> & { invoice_id: string }>(rijen.map((x) => x.id), (ids, a, b) => admin.from('invoice_lines').select('*').in('invoice_id', ids).order('volgnr').order('id').range(a, b))
  const eerder = rijen.map((x) => normaliseerRegels(lijnen.filter((l) => l.invoice_id === x.id)))
  const rest = teCrediteren(d.regels, eerder)
  const datum = factuurDag(item.verzonden_op, d.datum)
  const reden = waaromGeenCredit({ gefactureerd: tabVan({ status: item.status }) === 'gefactureerd', nummer: d.extern_factuurnummer, datum, isCredit: !!d.credit, restCent: somCent(rest) })
  return { item, d, rijen, eerder, rest, datum, reden }
}

export async function creditStand(admin: Admin, id: string): Promise<CreditStand | null> {
  const l = await laad(admin, id)
  if (!l) return null
  return {
    reden: l.reden, nummer: l.d.extern_factuurnummer, datum: l.datum, rest_excl: somCent(l.rest) / 100, eerder: l.rijen.map(naarCredit),
    regels: l.d.regels.map((r) => ({ naam: r.artikel || r.omschrijving, uitleg: r.omschrijving !== r.artikel ? r.omschrijving : null, excl: berekenRegel(r).excl, btw_pct: r.btw_pct })),
  }
}

export type MaakUitkomst = { ok: true; id: string; invoice_id: string; nummer: string; bedrag_excl: number } | { ok: false; status: number; fout: string }

/** Maakt de creditnota en zet ze bij Te factureren. Er vertrekt niets en de factuur blijft zoals ze is. */
export async function maakCreditnota(admin: Admin, o: { id: string; bedragen: (number | null)[]; reden: string; door: { id: string; email: string | null } }): Promise<MaakUitkomst> {
  const reden = o.reden.trim().slice(0, 300)
  if (reden.length < 3) return { ok: false, status: 400, fout: 'Vul in waarom je crediteert. Dat staat ook op de creditnota.' }
  const l = await laad(admin, o.id)
  if (!l) return { ok: false, status: 404, fout: 'Factuur niet gevonden' }
  if (l.reden) return { ok: false, status: 409, fout: l.reden }
  const { item, d } = l
  if (o.bedragen.length !== d.regels.length) return { ok: false, status: 409, fout: 'De factuur ziet er intussen anders uit. Open ze opnieuw.' }
  const { regels, fout } = creditRegels(d.regels, o.bedragen, l.eerder)
  if (fout) return { ok: false, status: 400, fout }
  const t = berekenTotalen(regels), nummer = d.extern_factuurnummer!.trim(), vandaag = vandaagBrussel()

  // Wat niet op het document staat maar wel telt: contract, dienst, bedrijf en verantwoordelijke van de factuur en haar regels.
  const bron = item.invoice_id
    ? rijOfFout(await admin.from('invoices').select('service_slug, dienst, verantwoordelijke, terugkerende_omzet, vat_pct').eq('id', item.invoice_id).maybeSingle())
    : rijOfFout(await admin.from('recurring_invoices').select('service_slug, dienst, verantwoordelijke, vat_pct').eq('id', item.recurring_id!).maybeSingle())
  const b = (bron ?? {}) as Record<string, unknown>
  const lijnIds = d.regels.map((r) => r.id).filter((x): x is string => !!x)
  const lijnen = new Map((await rijenBijIds<{ id: string; contract_id: string | null; service_slug: string | null; dienst: string | null; bedrijf: string | null }>(lijnIds, (ids, x, y) => admin.from('invoice_lines').select('id, contract_id, service_slug, dienst, bedrijf').in('id', ids).order('id').range(x, y))).map((r) => [r.id, r]))
  const contractId = (item as unknown as { contract_id: string | null }).contract_id ?? null

  const rij: Record<string, unknown> = {
    client_id: d.klant?.id ?? null, contract_id: contractId, kind: 'client', source: 'manual', status: 'te_versturen',
    invoice_date: vandaag, invoice_month: vandaag.slice(0, 7), due_date: vandaag, payment_term_days: 0,
    description: `Creditnota op factuur ${nummer}`, amount_excl: t.excl, amount_incl: t.incl, contract_bedrag_excl: t.contractueel.excl,
    vat_pct: t.perBtw.length === 1 ? t.perBtw[0].pct : b.vat_pct ?? 21,
    klant_referentie: d.klant_referentie, periode: d.periode, prestatie_van: d.prestatie_van, prestatie_tot: d.prestatie_tot,
    bedrijf: item.bedrijf, service_slug: b.service_slug ?? null, dienst: b.dienst ?? null, verantwoordelijke: b.verantwoordelijke ?? null,
    terugkerende_omzet: item.invoice_id ? b.terugkerende_omzet ?? null : true,
    geen_directe_kosten_bevestigd_op: new Date().toISOString(), created_by: o.door.id,
    credit_van: item.id, credit_van_nummer: nummer, credit_van_datum: l.datum, credit_reden: reden,
  }
  const naarLijn = (r: FactuurRegel) => {
    const v = r.id ? lijnen.get(r.id) : undefined
    return {
      volgnr: r.volgnr, artikel: r.artikel, omschrijving: r.omschrijving, aantal: r.aantal, eenheid: r.eenheid, prijs_excl: r.prijs_excl, btw_pct: r.btw_pct,
      korting_pct: r.korting_pct, korting_eur: r.korting_eur ?? 0, is_extra: r.is_extra, classificatie: r.classificatie,
      contract_id: v?.contract_id ?? null, service_slug: v?.service_slug ?? null, dienst: v?.dienst ?? null, bedrijf: v?.bedrijf ?? null,
    }
  }
  const OPEN = 'Er staat al een creditnota voor deze factuur klaar bij Te factureren. Verstuur of verwijder die eerst.'
  // Eén open creditnota per factuur (unieke index): zo kunnen twee mensen samen nooit te veel crediteren.
  const nieuw = await bewaarMetRegels(admin, rij, regels.map(naarLijn), async (a, r) => {
    const { data, error } = await a.from('invoices').insert(r).select('id').single()
    if (error?.code === '23505') return 'dubbel'
    if (error) throw new Error(error.message)
    return String(data!.id)
  })
  if (nieuw === 'dubbel') return { ok: false, status: 409, fout: OPEN }
  // Vertrok er tussen het lezen en het bewaren net een andere creditnota, dan is deze te veel.
  const na = await laad(admin, o.id)
  if (!na || [...na.rest.values()].some((n) => n < 0)) {
    await admin.from('invoices').delete().eq('id', nieuw).eq('status', 'te_versturen')
    return { ok: false, status: 409, fout: 'Er kwam net een andere creditnota bij deze factuur. Kijk opnieuw.' }
  }
  return { ok: true, id: `inv:${nieuw}`, invoice_id: nieuw, nummer, bedrag_excl: -t.excl }
}
