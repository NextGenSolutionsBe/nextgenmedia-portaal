// Eén facturatie-item laden (server-only): klant met facturatiegegevens,
// artikelen, mededeling, interne notitie, bijlagen en wat er nog ontbreekt.
// Eén bron voor het detailvenster, de facturatieronde en de factuur-pdf.
// Leest enkel, schrijft nooit.

import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { billingDateFor, btwOfStandaard, normalizeInvoiceStatus, termijnOfStandaard } from '@/lib/invoices'
import { SERVICE_LABELS } from '@/lib/utils'
import { berekenTotalen, normaliseerRegels, regelUitBedrag, type FactuurRegel } from '@/lib/facturen/regels'
import { isUrenItem } from '@/lib/facturen/contract-stand'
import { bepaalStatus, dagBrussel as dag, ontleedSleutel, vandaagBrussel } from '@/lib/facturatie/planner-model'
import { aandachtspunten, ontbrekendeGegevens, type ItemDetail, type KlantInfo } from '@/lib/facturatie/item-model'
import { verschuifMaanden, maandenTussen } from '@/lib/facturatie/maanden'
import { heeftEigenBedrag, lijnenDragenBedrag, maandInhoud } from '@/lib/facturatie/reeks'
import { uitgegevenNummer } from '@/lib/facturatie/factuurnummer-server'
import { rijOfFout, stopBijLeesfout } from '@/lib/leesfout'

type Admin = ReturnType<typeof createAdminSupabaseClient>
type Antwoord = { status: number; body: Record<string, unknown> }
const json = (body: Record<string, unknown>, init?: { status?: number }): Antwoord => ({ status: init?.status ?? 200, body })

const KLANT = 'id, company_name, contact_name, email, facturatie_email, telefoon, btw_nummer, adres_straat, adres_postcode, adres_gemeente, adres_land'
type KlantRij = { id: string; company_name: string; contact_name: string | null; email: string | null; facturatie_email: string | null; telefoon: string | null; btw_nummer: string | null; adres_straat: string | null; adres_postcode: string | null; adres_gemeente: string | null; adres_land: string | null }
const naarKlant = (r: KlantRij | null): KlantInfo | null => (r ? {
  id: r.id, naam: r.company_name, contact: r.contact_name, email: r.email, facturatie_email: r.facturatie_email, telefoon: r.telefoon,
  btw: r.btw_nummer, straat: r.adres_straat, postcode: r.adres_postcode, gemeente: r.adres_gemeente, land: r.adres_land,
} : null)
const svc = (s: string | null | undefined) => (s ? (SERVICE_LABELS[s] ?? s) : null)
const lijnNaarRegel = (l: Record<string, unknown>) => ({ ...l, artikel: l.artikel ?? l.omschrijving })
/** Niets te lezen (geen klant of contract op het item). */
const LEEG = Promise.resolve({ data: null, error: null })

/**
 * Het item met sleutel `inv:…` of `rec:…:YYYY-MM`, zoals GET /api/admin/invoices/item het geeft.
 * Lukt een lezing niet, dan een fout: van een half item mag nooit een factuur vertrekken.
 */
export async function laadFactuurItem(admin: Admin, id: string): Promise<Antwoord> {
  const sleutel = ontleedSleutel(id)
  if (!sleutel || (sleutel.bron !== 'invoice' && sleutel.bron !== 'recurring')) return json({ error: 'Onbekend item' }, { status: 400 })
  const vandaag = vandaagBrussel()

  if (sleutel.bron === 'invoice') {
    const [factuur, lijnenVan, bijlagenVan, maandVan] = await Promise.all([
      admin.from('invoices').select('*').eq('id', sleutel.bronId).maybeSingle(),
      admin.from('invoice_lines').select('*').eq('invoice_id', sleutel.bronId).order('volgnr'),
      admin.from('invoice_bijlagen').select('id, naam, grootte, mime, created_by, created_at').eq('invoice_id', sleutel.bronId).order('created_at'),
      admin.from('recurring_invoice_months').select('recurring_id, month').eq('invoice_id', sleutel.bronId).maybeSingle(),
    ])
    const inv = rijOfFout(factuur)
    if (!inv) return json({ error: 'Item niet gevonden' }, { status: 404 })
    stopBijLeesfout(lijnenVan, bijlagenVan, maandVan)
    const lijnen = lijnenVan.data, bijlagen = bijlagenVan.data, maand = maandVan.data
    // Een maand van een contractreeks met eigen artikelen volgt het contract van die reeks.
    const reeksContract = !inv.contract_id && maand?.recurring_id
      ? (rijOfFout(await admin.from('recurring_invoices').select('contract_id').eq('id', maand.recurring_id).maybeSingle()) as { contract_id?: string | null } | null)?.contract_id ?? null
      : null
    const contractId = (inv.contract_id as string | null) ?? reeksContract
    const open = normalizeInvoiceStatus(inv.status) === 'te_versturen'
    const [klantVan, contractVan, vertrokken] = await Promise.all([
      inv.client_id ? admin.from('clients').select(KLANT).eq('id', inv.client_id).maybeSingle() : LEEG,
      contractId ? admin.from('contracts').select('title, status, bedrijf, bestelbon_nummer').eq('id', contractId).maybeSingle() : LEEG,
      open && !inv.extern_factuurnummer ? uitgegevenNummer(admin, [`inv:${inv.id}`, ...(maand ? [`rec:${maand.recurring_id}:${maand.month}`] : [])]) : Promise.resolve(null),
    ])
    stopBijLeesfout(klantVan, contractVan)
    const klant = klantVan.data, contract = contractVan.data
    // Gewerkte uren zijn te factureren, ook als het contract nog niet getekend is.
    const contractStatus = isUrenItem(inv.voorstel_sleutel) ? null : (contract as { status?: string | null } | null)?.status ?? null
    // Samengevoegd over contracten heen: ook de bestelbonnen van de andere contracten op de regels (eigen contract eerst).
    const andereContracten = [...new Set(((lijnen ?? []) as { contract_id?: string | null }[]).map((l) => l.contract_id).filter((x): x is string => !!x && x !== contractId))]
    const bonnen = [(contract as { bestelbon_nummer?: string | null } | null)?.bestelbon_nummer?.trim() || null]
    if (andereContracten.length) {
      const { data: ac, error } = await admin.from('contracts').select('id, bestelbon_nummer').in('id', andereContracten)
      stopBijLeesfout({ error })
      for (const c of (ac ?? []) as { bestelbon_nummer?: string | null }[]) bonnen.push(c.bestelbon_nummer?.trim() || null)
    }
    const bestelbon = [...new Set(bonnen.filter((x): x is string => !!x))].join(', ') || null
    const btw = btwOfStandaard(inv.vat_pct)
    let regels: FactuurRegel[] = normaliseerRegels((lijnen ?? []).map(lijnNaarRegel), btw)
    if (regels.length === 0 && Number(inv.amount_excl) > 0) regels = [regelUitBedrag(String(inv.description ?? 'Factuur'), Number(inv.amount_excl) || 0, btw)]
    const detail: ItemDetail = {
      klant: naarKlant(klant as KlantRij | null),
      project: (inv.contract_id ? (contract as { title?: string } | null)?.title : null) ?? svc(inv.service_slug),
      titel: inv.description ?? null, type: inv.factuur_type ?? null, datum: String(inv.invoice_date).slice(0, 10),
      prestatie_van: dag(inv.prestatie_van), prestatie_tot: dag(inv.prestatie_tot), periode: inv.periode ?? null,
      betaaltermijn: termijnOfStandaard(inv.payment_term_days),
      klant_referentie: inv.klant_referentie ?? null, bestelbon,
      regels, mededeling: inv.mededeling ?? null, notitie: inv.note ?? null,
      extern_factuurnummer: inv.extern_factuurnummer ?? vertrokken,
      ...(inv.credit_van ? { credit: { nummer: String(inv.credit_van_nummer ?? ''), datum: String(inv.credit_van_datum ?? '').slice(0, 10), reden: (inv.credit_reden as string | null) ?? null } } : {}),
    }
    let ruwe: string = normalizeInvoiceStatus(inv.status)
    const incl = Number(inv.amount_incl) || 0
    const betaald = ruwe === 'verstuurd' && (inv.betaalstatus === 'betaald' || (incl > 0 && (Number(inv.betaald_bedrag) || 0) >= incl - 0.005))
    if (betaald) ruwe = 'betaald'
    const ontbrekend = ontbrekendeGegevens(detail)
    return json({
      id: `inv:${inv.id}`, bron: 'invoice', invoice_id: inv.id, recurring_id: maand?.recurring_id ?? null, maand: maand?.month ?? null,
      status: bepaalStatus({ ruweStatus: ruwe, datum: detail.datum, ontbrekend: inv.client_id ? [] : ['klant'], vandaag, contractStatus, wachtOp: inv.wacht_op ?? null }),
      wacht_op: inv.wacht_op ?? null, gebundeld_in: inv.gebundeld_in ?? null,
      detail, ontbrekend, aandacht: aandachtspunten(detail), bijlagen: bijlagen ?? [],
      contract_id: contractId, contract_status: contractStatus, client_id: inv.client_id ?? null,
      verzonden_op: dag(inv.sent_at), verzonden_door: inv.sent_by_email ?? null, betaald_op: betaald ? dag(inv.betaald_op) : null,
      betaald_bedrag: Number(inv.betaald_bedrag) || 0, bedrag_incl: incl,
      bedrag_excl: inv.amount_excl === null || inv.amount_excl === undefined ? null : Number(inv.amount_excl) || 0,
      km_ritten: (inv as { km_ritten?: unknown }).km_ritten ?? null,
      bedrijf: (inv.bedrijf as string | null) ?? (contract as { bedrijf?: string | null } | null)?.bedrijf ?? null,
    })
  }

  // Een maand van een terugkerende facturatie (zonder eigen item).
  const maand = sleutel.maand!
  const [reeks, rijVan, lijnenVan] = await Promise.all([
    admin.from('recurring_invoices').select('*').eq('id', sleutel.bronId).maybeSingle(),
    admin.from('recurring_invoice_months').select('*').eq('recurring_id', sleutel.bronId).eq('month', maand).maybeSingle(),
    admin.from('invoice_lines').select('*').eq('recurring_id', sleutel.bronId).is('invoice_id', null).order('volgnr'),
  ])
  const rec = rijOfFout(reeks)
  if (!rec) return json({ error: 'Terugkerende facturatie niet gevonden' }, { status: 404 })
  stopBijLeesfout(rijVan, lijnenVan)
  const rij = rijVan.data, lijnen = lijnenVan.data
  if (rij?.invoice_id) return json({ doorverwijzen: `inv:${rij.invoice_id}` })
  const [klantVan, contractVan, vertrokken] = await Promise.all([
    rec.client_id ? admin.from('clients').select(KLANT).eq('id', rec.client_id).maybeSingle() : LEEG,
    rec.contract_id ? admin.from('contracts').select('title, status, bedrijf, bestelbon_nummer').eq('id', rec.contract_id).maybeSingle() : LEEG,
    !rij?.extern_factuurnummer && normalizeInvoiceStatus(rij?.status) === 'te_versturen' ? uitgegevenNummer(admin, [`rec:${rec.id}:${maand}`]) : Promise.resolve(null),
  ])
  stopBijLeesfout(klantVan, contractVan)
  const klant = klantVan.data, contract = contractVan.data
  const contractStatus = (contract as { status?: string | null } | null)?.status ?? null
  const btw = btwOfStandaard(rij?.vat_pct ?? rec.vat_pct)
  // Een eigen bedrag voor deze maand gaat voor de reeksregels. Een gefactureerde maand bewaart ook
  // het gewone reeksbedrag: dat is geen eigen bedrag, dus dan blijven de artikelen staan zolang ze
  // samen dat bedrag geven (na een andere prijs of een interne lijn bij de reeks niet meer).
  const maandBedrag = Number(rij?.amount_excl ?? rec.amount_excl) || 0
  const artikelen = normaliseerRegels((lijnen ?? []).map(lijnNaarRegel), btw)
  let regels: FactuurRegel[] = heeftEigenBedrag(rij, rec) || (artikelen.length > 0 && !lijnenDragenBedrag(berekenTotalen(artikelen).excl, maandBedrag))
    ? [regelUitBedrag(String(rec.description ?? 'Maandfactuur'), maandBedrag, btw)]
    : artikelen
  if (regels.length === 0 && maandBedrag > 0) regels = [regelUitBedrag(String(rec.description ?? 'Maandfactuur'), maandBedrag, btw)]
  // Maandnamen in titel, regels en mededeling schuiven mee met de maand ("… oktober" → "… november").
  const stap = maandenTussen(String(rec.start_month ?? maand).slice(0, 7), maand)
  const schuif = (t: string | null | undefined) => (t ? verschuifMaanden(t, stap) : t ?? null)
  regels = regels.map((r) => ({ ...r, artikel: schuif(r.artikel) ?? r.artikel, omschrijving: schuif(r.omschrijving) ?? r.omschrijving }))
  // Veranderde de reeks na het factureren, dan toont deze maand nog altijd wat de klant kreeg.
  const vast = maandInhoud(rij)
  if (vast) regels = normaliseerRegels(vast.regels, btw)
  const datum = String(rij?.billing_date ?? billingDateFor(maand, rec.invoice_day)).slice(0, 10)
  const detail: ItemDetail = {
    klant: naarKlant(klant as KlantRij | null),
    project: (contract as { title?: string } | null)?.title ?? svc(rec.service_slug), titel: vast ? vast.titel : schuif(rec.description), type: 'terugkerend', datum,
    prestatie_van: null, prestatie_tot: null, periode: maand,
    betaaltermijn: vast?.betaaltermijn ?? termijnOfStandaard(rec.payment_term_days),
    klant_referentie: (vast ? vast.klant_referentie : rec.klant_referentie) ?? null, bestelbon: (contract as { bestelbon_nummer?: string | null } | null)?.bestelbon_nummer?.trim() || null, regels, mededeling: vast ? vast.mededeling : schuif(rec.mededeling), notitie: rij?.note ?? null, extern_factuurnummer: rij?.extern_factuurnummer ?? vertrokken,
  }
  let ruwe: string = rij?.status ? normalizeInvoiceStatus(rij.status) : 'te_versturen'
  if (ruwe === 'verstuurd' && (rij?.betaald_op || rij?.status === 'betaald')) ruwe = 'betaald'
  return json({
    id: `rec:${rec.id}:${maand}`, bron: 'recurring', invoice_id: null, recurring_id: rec.id, maand,
    status: bepaalStatus({ ruweStatus: ruwe, datum, ontbrekend: rec.client_id ? [] : ['klant'], vandaag, contractStatus }),
    detail, ontbrekend: ontbrekendeGegevens(detail), aandacht: aandachtspunten(detail), bijlagen: [],
    contract_id: rec.contract_id ?? null, contract_status: contractStatus, client_id: rec.client_id ?? null,
    verzonden_op: dag(rij?.sent_at), verzonden_door: rij?.sent_by_email ?? null, betaald_op: ruwe === 'betaald' ? dag(rij?.betaald_op) : null,
    betaald_bedrag: 0, bedrag_incl: 0, bedrag_excl: maandBedrag,
    bedrijf: (rec.bedrijf as string | null) ?? (contract as { bedrijf?: string | null } | null)?.bedrijf ?? null,
  })
}
