import { waitUntil } from '@vercel/functions'
import { safeMessage } from '@/lib/api-error'
import { leesGetal } from '@/lib/getal'
import { klantOntbreekt } from '@/lib/opdrachten-keuze'
import { NextRequest, NextResponse } from 'next/server'
import { vastBedrijf } from '@/lib/team/rollen'
import { pipelineZonderBedragen as zonderBedragen } from '@/lib/werking/medewerkers'
import { klantenVoor, magKaartZien, magKlantKoppelen, vastVoor } from '@/lib/bedrijven/afscherming-server'
import { contractVanVast, factuurVanVast, keuzesVoorVast } from '@/lib/opdrachten-koppelen'
import { createAdminSupabaseClient, getStaffRow, getUserRole, requireStaff } from '@/lib/supabase/server'
import {
  isStatus, statusInfo, magAutomatischNaar, vandaagISO, waardeVan,
  type OpdrachtStatus, type Koppelingen, type ContractKoppeling, type FactuurKoppeling,
} from '@/lib/opdrachten'
import { canonicalStatus, statusInfo as contractStatusInfo } from '@/lib/contract-status'
import { logAudit, requestMeta } from '@/lib/audit'
import { zorgVoorContractKaarten } from '@/lib/opdrachten-contracten'
import { zorgVoorOfferteKaarten } from '@/lib/opdrachten-offertes'
import { zorgVoorDealKaarten, dealNaVerloren, notitieNaarDeal } from '@/lib/sales/deal-kaarten-server'
import {
  automatischeStatus, facturatieVan, kolomVan, verplaatsTekst, normaliseerDiensten, normaliseerVia, isBron, bronUitLead, PROJECT_VERANTWOORDELIJKEN, projectVerantwoordelijke,
  isBedrijf, bedrijfVan, bedrijfVanKaart, normaliseerBtw, ontbreektVoorFase,
  type Facturatie,
} from '@/lib/opdrachten-kanban'
import { laadAflettering } from '@/lib/contracten/aflettering-server'
import { voegNotitieToe, notitieSamenvatting, type Auteur } from '@/lib/opdrachten-notities'
import { verwijderKaart } from '@/lib/opdrachten-verwijderen-server'
import { zoekDubbelVoorNieuw } from '@/lib/opdrachten-dubbel-server'
import { dubbelMelding, dubbelePerKaart } from '@/lib/opdrachten-dubbel'
import { leesAdminIdentiteit } from '@/lib/admin-identiteit'
import type { OfferteOpKaart } from '@/lib/offertes'
import { dealLabel } from '@/lib/sales/deal-kaarten'
import { eersteOpenTaak, type OpvolgTaak, type TaakVoorKaart } from '@/lib/opdrachten-opvolgtaak'
import { appTaakStanden } from '@/lib/agenda/app-taken-server'
import { taakIsAf } from '@/lib/sales/lead-taken'
import { gaatInUitvoering } from '@/lib/uitvoering/model'
import { maakUitvoeringKaarten } from '@/lib/uitvoering/server'
import { lijstOfFout, nietTeLezen, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { opNieuwste } from '@/lib/op-nieuwste'
import { rijenBijIds } from '@/lib/alle-rijen'

export const dynamic = 'force-dynamic'

const MIST = /relation .*opdrachten|does not exist|could not find/i
const HINT = 'De tabel voor opdrachten bestaat nog niet. Draai supabase/migrations/99999999_SYNC_ALL.sql.'

const KOLOMMEN_BASIS = 'id, client_id, klant_vrij, titel, omschrijving, status, afgerond_op, created_at'
const KOLOMMEN_FLOW = `${KOLOMMEN_BASIS}, contract_id, invoice_id, lead_id, status_bron, auto_status, status_gewijzigd_op, bedrag_excl, verantwoordelijke`
const KOLOMMEN = `${KOLOMMEN_FLOW}, bron, diensten, offerte_via, offerte_op, stop_reden, btw_nummer, merk, datum, bedrijf, ngs_deal_id`
/** Kolommen die pas na latere migraties bestaan. */
const NIEUWE_KOLOMMEN = /contract_id|invoice_id|lead_id|status_bron|auto_status|status_gewijzigd_op|bedrag_excl|verantwoordelijke|bron|diensten|offerte_via|offerte_op|stop_reden|btw_nummer|merk|datum|bedrijf|ngs_deal_id/i
const KANBAN_VELDEN = ['bron', 'diensten', 'offerte_via', 'offerte_op', 'stop_reden', 'btw_nummer', 'merk', 'datum']
const FLOW_VELDEN = ['contract_id', 'invoice_id', 'lead_id', 'status_bron', 'auto_status', 'status_gewijzigd_op', 'bedrag_excl', 'verantwoordelijke']

/** YYYY-MM-DD of null; onzin = undefined. */
const datum = (v: unknown): string | null | undefined => {
  const s = String(v ?? '').trim()
  if (!s) return null
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : undefined
}

/** Wie schrijft: naam (voornaam) en e-mail van de ingelogde medewerker. */
async function auteurVan(actor: { id: string; email?: string | null }): Promise<Auteur> {
  const ident = await leesAdminIdentiteit().catch(() => null)
  return { id: actor.id, email: actor.email ?? null, naam: ident?.naam || null }
}

/**
 * Hoeveel er al gefactureerd is per opdracht: met contract via de aflettering
 * van dat contract (alle facturen en maandfacturen), anders via de gekoppelde
 * facturen tegenover het bedrag van de opdracht. Is de aflettering niet te lezen, dan staat de kaart er niet bij.
 */
async function laadFacturatie(admin: Admin, rijen: Rij[], koppelingen: Map<string, Koppelingen>): Promise<Map<string, Facturatie>> {
  const contractIds = [...new Set(rijen.map((r) => r.contract_id).filter(Boolean))] as string[]
  let afl = new Map<string, { effectiefCent: number | null; gefactureerdCent: number }>()
  if (contractIds.length) {
    try {
      const m = await laadAflettering(admin, contractIds)
      afl = new Map([...m.entries()].map(([id, a]) => [id, { effectiefCent: a.aflettering.effectiefCent, gefactureerdCent: a.aflettering.gefactureerdCent }]))
    } catch (e) { console.warn('[opdrachten] aflettering laden mislukt:', e instanceof Error ? e.message : e) }
  }
  const uit = new Map<string, Facturatie>()
  for (const r of rijen) {
    if (r.contract_id && !afl.has(r.contract_id)) continue
    const bedragExcl = r.bedrag_excl === null || r.bedrag_excl === undefined ? null : Number(r.bedrag_excl)
    uit.set(r.id, facturatieVan({
      contractId: r.contract_id ?? null,
      aflettering: r.contract_id ? afl.get(r.contract_id) ?? null : null,
      facturen: koppelingen.get(r.id)?.facturen ?? [],
      bedragExcl,
    }))
  }
  return uit
}

/**
 * Per uur (9 dec 2026): een kaart zonder eigen contract waarvan het project op Projecten wel
 * een contract heeft (bv. een onderaanneming), toont het balkje van dat contract. Enkel om te
 * tonen: de status van de kaart volgt dit niet, dus de werking van de Pipeline blijft dezelfde.
 * Niet te lezen = null: dan toont zo'n kaart geen balkje, nooit "Gefactureerd € 0".
 */
async function facturatieViaProject(admin: Admin, rijen: Rij[]): Promise<Map<string, Facturatie> | null> {
  const uit = new Map<string, Facturatie>()
  const zonder = new Set(rijen.filter((r) => !r.contract_id).map((r) => r.id))
  if (!zonder.size) return uit
  try {
    const { data, error } = await admin.from('uitvoering_kaarten').select('opdracht_id, contract_id').not('contract_id', 'is', null).not('opdracht_id', 'is', null).limit(2000)
    if (error) throw new Error(error.message)
    const paren = ((data ?? []) as { opdracht_id: string; contract_id: string }[]).filter((p) => zonder.has(p.opdracht_id))
    if (!paren.length) return uit
    const m = await laadAflettering(admin, [...new Set(paren.map((p) => p.contract_id))])
    for (const p of paren) {
      const a = m.get(p.contract_id)
      if (a && !uit.has(p.opdracht_id)) uit.set(p.opdracht_id, facturatieVan({ contractId: p.contract_id, aflettering: { effectiefCent: a.aflettering.effectiefCent, gefactureerdCent: a.aflettering.gefactureerdCent } }))
    }
  } catch (e) { console.warn('[opdrachten] balkje via project:', e instanceof Error ? e.message : e); return null }
  return uit
}

/** Waarom schoof de kaart vanzelf? Voor de systeemnotitie. */
const AUTO_REDEN: Record<string, string> = {
  interesse: 'offerte bevestigd door de klant', contract_verstuurd: 'contract verstuurd', getekend: 'contract ondertekend', afgerond: 'volledige waarde gefactureerd',
}

const geldigeStatus = (v: unknown): OpdrachtStatus | null => (isStatus(v) ? v : null)

const tekst = (v: unknown, max: number): string | null => {
  const s = String(v ?? '').trim()
  return s ? s.slice(0, max) : null
}

/** Bedrag in euro zoals mensen het typen ("4.950" = 4950), >= 0. Leeg = null; onzin = undefined (weigeren). */
const bedrag = (v: unknown): number | null | undefined => {
  if (!String(v ?? '').replace(/[\s€]/g, '')) return null
  const n = leesGetal(v)
  return n !== null && n >= 0 && n < 1e9 ? Math.round(n * 100) / 100 : undefined
}

const uuid = (v: unknown): string | null => {
  const s = String(v ?? '').trim()
  return /^[0-9a-f-]{36}$/i.test(s) ? s : null
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }
type Rij = Record<string, unknown> & { id: string; status: OpdrachtStatus; contract_id?: string | null; invoice_id?: string | null; auto_status?: string | null; bedrag_excl?: unknown; lead_id?: string | null }

/**
 * Wat contract en facturen over de opdrachten zeggen — in drie queries voor
 * de hele lijst, niet één per rij.
 *
 * Facturen tellen mee via het gekoppelde contract (alle facturen van dat
 * contract) én via een rechtstreeks gekoppelde factuur (voor werk zonder
 * contract). Een open facturatieopdracht van het contract waarvan de datum
 * bereikt is, betekent "te factureren".
 *
 * Niet te lezen is een fout: anders staat er "nog geen contract gekoppeld" of dat er niets gefactureerd is.
 */
async function laadKoppelingen(admin: Admin, rijen: Rij[]): Promise<Map<string, Koppelingen>> {
  const contractIds = [...new Set(rijen.map((r) => r.contract_id).filter(Boolean))] as string[]
  const invoiceIds = [...new Set(rijen.map((r) => r.invoice_id).filter(Boolean))] as string[]
  const uit = new Map<string, Koppelingen>()
  if (contractIds.length === 0 && invoiceIds.length === 0) return uit

  const [contractenR, perContractR, losR, openR] = await Promise.all([
    contractIds.length ? leesContracten(admin, contractIds) : { data: [], error: null },
    // Per 1000 en in blokken: anders bleef de factuurstand van een kaart stil onvolledig.
    rijenBijIds(contractIds, (blok, a, b) => admin.from('invoices').select('id, status, invoice_date, amount_incl, amount_excl, description, contract_id').in('contract_id', blok).order('id').range(a, b)).then((data) => ({ data })),
    rijenBijIds(invoiceIds, (blok, a, b) => admin.from('invoices').select('id, status, invoice_date, amount_incl, amount_excl, description, contract_id').in('id', blok).order('id').range(a, b)).then((data) => ({ data })),
    contractIds.length ? admin.from('contract_facturatie_opdrachten').select('contract_id, status, factuurdatum').in('contract_id', contractIds).in('status', ['open', 'controle_vereist']) : { data: [], error: null },
  ])
  stopBijLeesfout(contractenR, openR)
  const contractVan = new Map<string, ContractKoppeling>()
  for (const c of (contractenR.data ?? []) as { id: string; title: string | null; status: string | null; klant_geopend_op?: string | null }[]) {
    const key = canonicalStatus(c.status)
    contractVan.set(c.id, { id: c.id, title: c.title, status: key, label: contractStatusInfo(c.status).label, klant_geopend_op: c.klant_geopend_op ?? null })
  }
  type F = FactuurKoppeling & { contract_id: string | null }
  const facturenPerContract = new Map<string, F[]>()
  for (const f of (perContractR.data ?? []) as F[]) {
    if (!f.contract_id) continue
    facturenPerContract.set(f.contract_id, [...(facturenPerContract.get(f.contract_id) ?? []), f])
  }
  const losVan = new Map(((losR.data ?? []) as F[]).map((f) => [f.id, f]))
  const vandaag = vandaagISO()
  const facturatieOpen = new Set<string>()
  for (const o of (openR.data ?? []) as { contract_id: string; factuurdatum: string | null }[]) {
    if (o.factuurdatum && String(o.factuurdatum).slice(0, 10) <= vandaag) facturatieOpen.add(o.contract_id)
  }

  const kaal = (f: F): FactuurKoppeling => ({ id: f.id, status: f.status, invoice_date: f.invoice_date, amount_incl: f.amount_incl, amount_excl: f.amount_excl ?? null, description: f.description })
  for (const r of rijen) {
    if (!r.contract_id && !r.invoice_id) continue
    const contract = r.contract_id ? contractVan.get(r.contract_id) ?? null : null
    const facturen = new Map<string, FactuurKoppeling>()
    for (const f of r.contract_id ? facturenPerContract.get(r.contract_id) ?? [] : []) facturen.set(f.id, kaal(f))
    const l = r.invoice_id ? losVan.get(r.invoice_id) : null
    if (l) facturen.set(l.id, kaal(l))
    uit.set(r.id, {
      contract,
      facturen: [...facturen.values()].sort((a, b) => (b.invoice_date ?? '').localeCompare(a.invoice_date ?? '')),
      facturatieOpen: !!r.contract_id && facturatieOpen.has(r.contract_id),
    })
  }
  return uit
}

/** Is alles gelezen waar de status van een kaart uit volgt: het contract met zijn aflettering, of zonder contract de gekoppelde factuur? */
const isGelezen = (r: Rij, k: Koppelingen | null | undefined, f: Facturatie | null | undefined): boolean =>
  r.contract_id ? !!k?.contract && !!f : !r.invoice_id || !!k?.facturen.some((x) => x.id === r.invoice_id)

// GET — alle opdrachten met klantnaam, koppelingen en (automatisch bijgewerkte) status.
/** Contracten voor de kaarten, met de datum waarop de klant opende (vóór de migratie zonder). */
/** De laatste verstuurde of geaccepteerde offerte per project (voor de kaart). Zonder tabel: niets; niet te lezen: een fout. */
async function laatsteOffertes(admin: Admin): Promise<Map<string, OfferteOpKaart>> {
  const uit = new Map<string, OfferteOpKaart>()
  const { data, error } = await admin.from('offertes')
    .select('id, opdracht_id, titel, status, bedrag_excl, verstuurd_op, klant_geopend_op, geaccepteerd_op, geldig_tot')
    .not('opdracht_id', 'is', null).in('status', ['verstuurd', 'geaccepteerd'])
    .order('created_at', { ascending: false }).limit(1000)
  stopBijLeesfout({ error })
  // Een bevestigde offerte gaat voor (groene label op de kaart), daarna de recentste.
  const rijen = ((data ?? []) as (OfferteOpKaart & { opdracht_id: string })[]).sort((a, b) => Number(b.status === 'geaccepteerd') - Number(a.status === 'geaccepteerd'))
  for (const r of rijen) {
    if (!uit.has(r.opdracht_id)) uit.set(r.opdracht_id, { id: r.id, titel: r.titel, status: r.status, bedrag_excl: r.bedrag_excl === null ? null : Number(r.bedrag_excl), verstuurd_op: r.verstuurd_op, klant_geopend_op: r.klant_geopend_op, geaccepteerd_op: r.geaccepteerd_op, geldig_tot: r.geldig_tot })
  }
  return uit
}

type TaakRijKort = { omschrijving: string | null; deadline: string | null; afgerond_op: string | null; clickup_status_type: string | null; clickup_assignee_naam: string | null; ag_item_id?: string | null }

/**
 * Per kaart de deal van NextGenSolutions (fase) en de eerstvolgende open
 * opvolgtaak: die van de kaart zelf en die van de deal. De stand komt uit de
 * agenda (afgevinkt of weg = niet meer open). Mislukt iets, dan gewoon niets.
 */
async function solutionsEnTaken(admin: Admin): Promise<{ fase: Map<string, string>; taak: Map<string, OpvolgTaak> }> {
  const fase = new Map<string, string>()
  const taak = new Map<string, OpvolgTaak>()
  try {
    const [{ data: gekoppeld }, { data: kaartTaken }, { data: dealTaken }] = await Promise.all([
      admin.from('opdrachten').select('id, ngs_deal_id, ngs_fase').not('ngs_deal_id', 'is', null).limit(2000),
      admin.from('opdracht_taken').select('opdracht_id, omschrijving, deadline, afgerond_op, clickup_status_type, clickup_assignee_naam, ag_item_id').is('afgerond_op', null).limit(2000),
      admin.from('ngs_deal_taken').select('deal_id, omschrijving, deadline, afgerond_op, clickup_status_type, clickup_assignee_naam, ag_item_id').is('afgerond_op', null).limit(2000),
    ])
    const kaartVanDeal = new Map<string, string>()
    for (const r of (gekoppeld ?? []) as { id: string; ngs_deal_id: string; ngs_fase: string | null }[]) {
      kaartVanDeal.set(r.ngs_deal_id, r.id)
      if (r.ngs_fase) fase.set(r.id, r.ngs_fase)
    }
    const per = new Map<string, (TaakRijKort & { kaart: string })[]>()
    for (const t of (kaartTaken ?? []) as (TaakRijKort & { opdracht_id: string })[]) per.set(t.opdracht_id, [...(per.get(t.opdracht_id) ?? []), { ...t, kaart: t.opdracht_id }])
    for (const t of (dealTaken ?? []) as (TaakRijKort & { deal_id: string })[]) {
      const k = kaartVanDeal.get(t.deal_id)
      if (k) per.set(k, [...(per.get(k) ?? []), { ...t, kaart: k }])
    }
    const alle = [...per.values()].flat()
    const standen = await appTaakStanden(admin as unknown as Parameters<typeof appTaakStanden>[0], alle.map((t) => t.ag_item_id ?? '').filter(Boolean))
    for (const [kaart, lijst] of per) {
      const t = eersteOpenTaak(lijst.map((r): TaakVoorKaart => {
        const s = r.ag_item_id ? standen.get(r.ag_item_id) : null
        return {
          omschrijving: r.omschrijving, deadline: s?.deadline ?? r.deadline, af: taakIsAf(r) || !!s?.klaar || !!s?.weg,
          wie: s?.wie?.length ? s.wie.map((w: { naam: string }) => w.naam.split(' ')[0]).join(', ') : r.clickup_assignee_naam, url: s?.url ?? null,
        }
      }))
      if (t) taak.set(kaart, t)
    }
  } catch (e) { console.warn('[opdrachten] taken en Solutions:', e instanceof Error ? e.message : e) }
  return { fase, taak }
}

/** Laatste keer dat het vangnet liep in deze serverinstantie. */
let vangnetOp = 0
function vangnet(admin: Admin): void {
  if (Date.now() - vangnetOp < 2 * 60_000) return
  vangnetOp = Date.now()
  waitUntil((async () => {
    // Elk contract heeft een kaart: wat er sinds de vorige keer bijkwam, krijgt er nu een.
    await zorgVoorContractKaarten(admin).catch((e) => console.warn('[opdrachten] contractkaarten:', e instanceof Error ? e.message : e))
    // Elke offerte heeft een kaart in Offerte gestuurd.
    await zorgVoorOfferteKaarten(admin).catch((e) => console.warn('[opdrachten] offertekaarten:', e instanceof Error ? e.message : e))
    // Elke deal van NextGenSolutions heeft een kaart die de fase van de Pipeline volgt.
    await zorgVoorDealKaarten(admin).catch((e) => console.warn('[opdrachten] dealkaarten:', e instanceof Error ? e.message : e))
  })())
}

async function leesContracten(admin: Admin, ids: string[]): Promise<{ data: unknown[] | null; error?: { message: string } | null }> {
  const met = await admin.from('contracts').select('id, title, status, klant_geopend_op').in('id', ids)
  if (!met.error) return met
  return admin.from('contracts').select('id, title, status').in('id', ids)
}

export async function GET() {
  try {
    const ik = await requireStaff()
    if (!ik) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const admin = createAdminSupabaseClient()
    // Vangnet: elk contract en elke offerte heeft een kaart. Dat gebeurt al bij het
    // aanmaken; dit vult enkel aan wat er toch tussendoor glipte. Het bord wacht
    // er niet meer op (dat kostte per contract en offerte een paar rondes na
    // elkaar): het loopt na het antwoord, hoogstens om de twee minuten.
    vangnet(admin)

    // Vóór de statusflow-migratie bestaan de koppelkolommen niet: dan valt de
    // selectie terug op de basiskolommen, zodat het scherm blijft werken.
    // Medewerker die aan één bedrijf vastzit: dat weten we meteen (tegelijk met de kaarten), zodat
    // de server enkel die kaarten verder verwerkt (2 dec 2026, sneller voor hem, en niets van het andere bedrijf).
    const identPromise = leesAdminIdentiteit().catch(() => null)
    const beperkingPromise = identPromise.then((i) => (i?.role === 'admin' ? null : pipelineBeperking(admin, ik.id))).catch(() => 'fout' as const)
    let nieuweKolommen = true
    let data: unknown = null
    let error: { message: string } | null = null
    for (const [i, kolommen] of [KOLOMMEN, KOLOMMEN_FLOW, KOLOMMEN_BASIS].entries()) {
      const r = await admin.from('opdrachten').select(kolommen).limit(1000)
      data = r.data; error = r.error
      nieuweKolommen = i < 2
      if (!error || !NIEUWE_KOLOMMEN.test(error.message)) break
    }
    if (error) {
      if (MIST.test(error.message)) return NextResponse.json({ opdrachten: [], klanten: [], contracten: [], facturen: [], hint: HINT })
      throw new Error(error.message)
    }
    // Sinds 29 nov 2026 staat elke kaart op het bord, ook een vroeger naar de Pipeline verhuisde Solutions-kaart (die hangt aan haar deal).
    const beperking = await beperkingPromise
    // Niet te lezen of iemand aan één bedrijf vastzit: dan niets tonen, anders kreeg hij even alles van het andere bedrijf.
    if (beperking === 'fout') return NextResponse.json({ error: 'De databank reageert even niet. Probeer het zo meteen opnieuw.' }, { status: 503 })
    const rijen = ((data ?? []) as Rij[]).filter((o) => !beperking?.vast || bedrijfVanKaart({ merk: o.merk as string | null | undefined, bedrijf: (o as { bedrijf?: string | null }).bedrijf, diensten: Array.isArray(o.diensten) ? o.diensten as string[] : [] }) === beperking.vast)

    const leadIds = [...new Set(rijen.map((r) => r.lead_id).filter(Boolean))] as string[]
    const [klantR, contractR, factuurR, koppelingen, notities, { data: leadRijen }, offerteVan, extra, ident, voorstelR, mijnKlanten] = await Promise.all([
      admin.from('clients').select('id, company_name, contact_name, email, sales_verantwoordelijke, btw_nummer, adres_straat, adres_postcode, adres_gemeente, adres_land').is('archived_at', null).order('company_name'),
      // Keuzelijsten voor het koppelen: recente contracten en facturen.
      admin.from('contracts').select('id, title, status, client_id, created_at, created_by, bedrijf, ngs_deal_id').neq('status', 'template').order('created_at', { ascending: false }).limit(400),
      admin.from('invoices').select('id, description, status, invoice_date, client_id, contract_id, amount_incl, bedrijf, created_by').order('invoice_date', { ascending: false }).limit(400),
      nieuweKolommen ? laadKoppelingen(admin, rijen) : Promise.resolve(new Map<string, Koppelingen>()),
      notitieSamenvatting(admin, rijen.map((r) => r.id)).catch(() => new Map()),
      leadIds.length ? admin.from('sales_leads').select('id, leadbron').in('id', leadIds) : Promise.resolve({ data: [] }),
      laatsteOffertes(admin),
      solutionsEnTaken(admin),
      identPromise,
      // Voorstel voorbereiden (2 dec 2026): wie het maakt staat op de kaart. Vóór de migratie: niets.
      admin.from('opdrachten').select('id, voorstel_door, voorstel_deadline, voorstel_klaar_op').not('voorstel_door', 'is', null).limit(1000),
      beperking?.vast ? klantenVoor(ik.id, beperking.vast as 'nextgensolutions') : Promise.resolve(null),
    ])
    // Zonder de klanten, contracten of facturen zou er "nog geen klant gekoppeld" staan op kaarten die er wel een hebben.
    stopBijLeesfout(klantR, contractR, factuurR, voorstelR)
    const klantRijen = klantR.data, contractRijen = contractR.data, factuurRijen = factuurR.data
    const facturatie = nieuweKolommen ? await laadFacturatie(admin, rijen, koppelingen) : new Map<string, Facturatie>()
    const viaProject = nieuweKolommen ? await facturatieViaProject(admin, rijen) : new Map<string, Facturatie>()
    const voorstelVan = new Map(((voorstelR.data ?? []) as { id: string; voorstel_door: string; voorstel_deadline: string | null; voorstel_klaar_op: string | null }[])
      .map((v) => [v.id, { door: v.voorstel_door, deadline: v.voorstel_deadline, klaar_op: v.voorstel_klaar_op }]))
    const leadbronVan = new Map(((leadRijen ?? []) as { id: string; leadbron: string | null }[]).map((l) => [l.id, l.leadbron]))

    const klanten = ((klantRijen ?? []) as { id: string; company_name: string | null; contact_name?: string | null; email?: string | null; sales_verantwoordelijke?: string | null; btw_nummer?: string | null }[])
      .map((c) => ({ id: c.id, naam: c.company_name ?? '(zonder naam)', contact_name: c.contact_name ?? null, email: c.email ?? null, verantwoordelijke: c.sales_verantwoordelijke ?? null, btw: c.btw_nummer ?? null }))
    const naamVan = new Map(klanten.map((c) => [c.id, c.naam]))
    const btwVan = new Map(klanten.map((c) => [c.id, c.btw]))
    // Kaart = bedrijfsnaam met de klant eronder (21 dec 2026); en wat er bij de klant nog ontbreekt (btw-nummer, adres).
    type KlantAdres = { id: string; contact_name?: string | null; company_name: string | null; btw_nummer?: string | null; adres_straat?: string | null; adres_postcode?: string | null; adres_gemeente?: string | null; adres_land?: string | null }
    const klantRij = new Map(((klantRijen ?? []) as KlantAdres[]).map((c) => [c.id, c]))
    const klantBijKaart = (clientId: string | null | undefined): { contact: string | null; ontbreekt: string[] } => {
      const c = clientId ? klantRij.get(String(clientId)) : null
      if (!c) return { contact: null, ontbreekt: ['klant'] }
      return { contact: c.contact_name ?? null, ontbreekt: klantOntbreekt({ naam: c.company_name, btw: c.btw_nummer ?? null, straat: c.adres_straat ?? null, postcode: c.adres_postcode ?? null, gemeente: c.adres_gemeente ?? null, land: c.adres_land ?? null }) }
    }

    // Kaart automatisch vooruit zetten: offerte bevestigd → Offerte geaccepteerd, contract verstuurd → Contract,
    // ondertekend → Getekend contract, volledige waarde gefactureerd →
    // Afgerond. Enkel vooruit, nooit weg van een eindpunt, en een al
    // doorgevoerde (of bewust overschreven) stap niet nog eens.
    const nu = new Date().toISOString()
    const opdrachten = await Promise.all(rijen.map(async (o) => {
      const k = koppelingen.get(o.id) ?? null
      const f = facturatie.get(o.id) ?? null
      const afgeleid = automatischeStatus(k, f, offerteVan.get(o.id)?.status)
      let status = o.status
      // Niet te lezen is niet "geen contract" of "nog niet gefactureerd": dan schuift de kaart niet.
      if (nieuweKolommen && isGelezen(o, k, f) && magAutomatischNaar(o.status, afgeleid, o.auto_status)) {
        const patch: Record<string, unknown> = { status: afgeleid, status_bron: 'automatisch', auto_status: afgeleid, status_gewijzigd_op: nu, updated_at: nu }
        if (afgeleid === 'afgerond') patch.afgerond_op = nu
        // Voorwaardelijk op de status die we lazen: twee schermen tegelijk
        // open zetten zo geen dubbele systeemnotitie.
        const { data: gelukt, error: e } = await admin.from('opdrachten').update(patch).eq('id', o.id).eq('status', o.status).select('id')
        if (!e && (gelukt ?? []).length) {
          const tekstNotitie = verplaatsTekst(o.status, afgeleid as OpdrachtStatus, { automatisch: AUTO_REDEN[afgeleid as string] ?? 'gekoppelde gegevens' })
          if (tekstNotitie) await voegNotitieToe(admin, o.id, tekstNotitie, 'systeem', null)
          status = afgeleid as OpdrachtStatus; o.status_bron = 'automatisch'; o.status_gewijzigd_op = nu
        }
      }
      const bedragExcl = o.bedrag_excl === null || o.bedrag_excl === undefined ? null : Number(o.bedrag_excl)
      const w = waardeVan({ bedrag_excl: bedragExcl, facturen: k?.facturen ?? [] })
      return {
        ...o,
        status,
        bedrag_excl: bedragExcl,
        klant_naam: o.client_id ? naamVan.get(String(o.client_id)) ?? null : (o.klant_vrij ?? null),
        klant_contact: klantBijKaart(o.client_id as string | null).contact,
        klant_ontbreekt: klantBijKaart(o.client_id as string | null).ontbreekt,
        contract: k?.contract ?? null,
        facturen: k?.facturen ?? [],
        afgeleid,
        waarde: w.waarde,
        waarde_bron: w.bron,
        kolom: kolomVan(status),
        // Samengevoegde diensten: oude sleutels (branding, meta_ads, google_ads) tonen als de nieuwe.
        diensten: normaliseerDiensten(Array.isArray(o.diensten) ? o.diensten : []),
        // Btw: van de klant als die gekoppeld is, anders wat op de kaart staat (prospect).
        btw: (o.client_id ? btwVan.get(String(o.client_id)) : null) || (o.btw_nummer as string | null | undefined) || null,
        // Eén regel voor het bedrijf (2 dec 2026): gekozen merk, dan het bedrijfsveld, dan de diensten.
        merk: bedrijfVanKaart({ merk: o.merk as string | null | undefined, bedrijf: (o as { bedrijf?: string | null }).bedrijf, diensten: Array.isArray(o.diensten) ? o.diensten as string[] : [] }),
        datum: (o.datum as string | null | undefined) || String(o.created_at ?? '').slice(0, 10),
        // Zonder eigen contract of facturen: het balkje van het contract van het project (enkel tonen).
        facturatie: f?.bron ? f : viaProject ? viaProject.get(o.id) ?? f : null,
        notities_aantal: notities.get(o.id)?.aantal ?? 0,
        laatste_notitie: notities.get(o.id)?.laatste ?? null,
        offerte: offerteVan.get(o.id) ?? null,
        bron_voorstel: o.lead_id ? bronUitLead(leadbronVan.get(String(o.lead_id)) ?? null) : null,
        // Projecten = één overzicht: de fase van de deal in de Pipeline van NextGenSolutions, en de eerstvolgende opvolgtaak.
        ngs: dealLabel(extra.fase.get(o.id) ?? null),
        opvolgtaak: extra.taak.get(o.id) ?? null,
        voorstel: voorstelVan.get(o.id) ?? null,
      }
    }))

    // Dubbele kaarten (23 dec 2026): per kaart met welke andere kaart ze dubbel lijkt (zelfde klant, bedrijf en dienst).
    const contractBedrijf = new Map(((contractRijen ?? []) as { id: string; bedrijf?: string | null; ngs_deal_id?: string | null }[])
      .map((c) => [c.id, c.ngs_deal_id ? 'nextgensolutions' : c.bedrijf ?? null]))
    const tekstOf = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
    const dubbelVan = dubbelePerKaart(opdrachten.map((o) => {
      const r = o as unknown as Record<string, unknown>
      const contractId = tekstOf(r.contract_id)
      return {
        id: o.id, client_id: tekstOf(r.client_id), klant_naam: tekstOf(r.klant_naam), klant_vrij: tekstOf(r.klant_vrij),
        titel: tekstOf(r.titel), status: String(o.status), merk: o.merk, diensten: o.diensten,
        contract_id: contractId, contract_bedrijf: contractId ? contractBedrijf.get(contractId) ?? null : null,
        ngs_deal_id: tekstOf(r.ngs_deal_id), created_at: String(r.created_at ?? ''),
      }
    }))
    const titelVanKaart = new Map(opdrachten.map((o) => [o.id, String((o as unknown as Record<string, unknown>).titel ?? '')]))
    for (const o of opdrachten) {
      const ids = dubbelVan.get(o.id)
      if (ids?.length) (o as { dubbel?: { id: string; titel: string }[] }).dubbel = ids.map((id) => ({ id, titel: titelVanKaart.get(id) ?? '' }))
    }

    const contracten = ((contractRijen ?? []) as { id: string; title: string | null; status: string | null; client_id: string | null }[])
      .map((c) => ({ id: c.id, titel: c.title ?? '(zonder titel)', status: canonicalStatus(c.status), label: contractStatusInfo(c.status).label, client_id: c.client_id }))
    const facturen = ((factuurRijen ?? []) as { id: string; description: string | null; status: string; invoice_date: string | null; client_id: string | null; contract_id: string | null; amount_incl: number | null }[])
      .map((f) => ({ id: f.id, description: f.description, status: f.status, invoice_date: f.invoice_date, client_id: f.client_id, contract_id: f.contract_id, amount_incl: f.amount_incl, klant_naam: f.client_id ? naamVan.get(f.client_id) ?? null : null }))

    // Medewerkers (2 dec 2026): wie aan één bedrijf vastzit, ziet enkel de kaarten van dat bedrijf;
    // een Uitvoerder Solutions ziet de Pipeline zonder bedragen (nooit dealwaarden, versie 3).
    if (beperking) {
      const zicht = opdrachten
        .filter((o) => !beperking.vast || o.merk === beperking.vast)
        .map((o) => (beperking.zonderBedragen ? zonderBedragen(o) : o))
      // Keuzelijsten (klant, contract, factuur koppelen): enkel wat van zijn bedrijf is.
      const kaartKlanten = new Set(rijen.map((o) => o.client_id ? String(o.client_id) : '').filter(Boolean))
      const eigenKlant = (id: string | null | undefined) => !mijnKlanten || (!!id && (mijnKlanten.has(id) || kaartKlanten.has(id)))
      const mag = keuzesVoorVast({
        vast: beperking.vast, userId: ik.id, kaarten: rijen, eigenKlant,
        contracten: (contractRijen ?? []) as Parameters<typeof keuzesVoorVast>[0]['contracten'],
        facturen: (factuurRijen ?? []) as Parameters<typeof keuzesVoorVast>[0]['facturen'],
      })
      return NextResponse.json({
        opdrachten: zicht,
        klanten: klanten.filter((c) => eigenKlant(c.id)),
        contracten: contracten.filter((c) => mag.contracten.has(c.id)),
        facturen: beperking.zonderBedragen ? [] : facturen.filter((f) => mag.facturen.has(f.id)),
        verantwoordelijken: [...PROJECT_VERANTWOORDELIJKEN], ik: ik.id, ikNaam: projectVerantwoordelijke(ident?.naam ?? null), ikVolledig: ident?.naam ?? null, zonderBedragen: beperking.zonderBedragen,
      })
    }
    // Wie kijkt (Marco, Bram, Chiara): het bord toont standaard enkel die kaarten.
    return NextResponse.json({ opdrachten, klanten, contracten, facturen, verantwoordelijken: [...PROJECT_VERANTWOORDELIJKEN], ik: ik.id, ikNaam: projectVerantwoordelijke(ident?.naam ?? null), ikVolledig: ident?.naam ?? null })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

const ANDER_BEDRIJF = 'Deze klant hoort bij het andere bedrijf. Vraag het aan een zaakvoerder.'

/** Wie koppelt, zijn vaste bedrijf (of null) en wat er nu al aan de kaart hangt. */
type Koppelaar = { userId: string; vast: string | null; nu?: { contract_id?: string | null; invoice_id?: string | null } | null }

/**
 * Koppelingen uit het verzoek lezen en controleren dat ze bestaan. Wie aan één bedrijf vastzit,
 * koppelt enkel van dat bedrijf: via zijn kaart zag hij anders het contract of de bedragen van het andere.
 */
async function leesKoppelingen(admin: Admin, b: Record<string, unknown>, patch: Record<string, unknown>, wie: Koppelaar, eigenId?: string): Promise<string | null> {
  if ('contract_id' in b) {
    const id = uuid(b.contract_id)
    if (b.contract_id && !id) return 'Dat contract begrijpen we niet.'
    if (id) {
      const { data, error: leesFout } = await admin.from('contracts').select('id, bedrijf, ngs_deal_id, created_by').eq('id', id).maybeSingle()
      nietTeLezen(leesFout)
      if (!data || (id !== wie.nu?.contract_id && !contractVanVast(wie.vast, wie.userId, data))) return 'Dat contract bestaat niet.'
      // Eén contract hoort bij één kaart: zeg bij welke, in plaats van een vage fout van de databank.
      const al = await lijstOfFout<{ id: string; titel: string | null; verantwoordelijke: string | null }>(admin.from('opdrachten').select('id, titel, verantwoordelijke').eq('contract_id', id).limit(1))
      const andere = al.find((o) => o.id !== eigenId)
      if (andere && !(await magKaartZien(wie.userId, andere.id))) return 'Dit contract hangt al aan een andere kaart.'
      if (andere) return `Dit contract hangt al aan de kaart "${andere.titel ?? 'zonder titel'}"${andere.verantwoordelijke ? ` (${andere.verantwoordelijke})` : ''}. Zet Iedereen aan in de Pipeline om ze te zien.`
    }
    patch.contract_id = id
  }
  if ('invoice_id' in b) {
    const id = uuid(b.invoice_id)
    if (b.invoice_id && !id) return 'Die factuur begrijpen we niet.'
    if (id) {
      const { data, error: leesFout } = await admin.from('invoices').select('id, bedrijf, created_by').eq('id', id).maybeSingle()
      nietTeLezen(leesFout)
      if (!data || (id !== wie.nu?.invoice_id && !factuurVanVast(wie.vast, wie.userId, data))) return 'Die factuur bestaat niet.'
    }
    patch.invoice_id = id
  }
  if ('lead_id' in b) {
    const id = uuid(b.lead_id)
    if (b.lead_id && !id) return 'Die lead begrijpen we niet.'
    patch.lead_id = id
  }
  return null
}

/** Velden van het bord: bron, diensten, offertekanaal en -datum, reden van stoppen. */
function leesKanban(b: Record<string, unknown>, patch: Record<string, unknown>): string | null {
  if ('bron' in b) {
    if (b.bron && !isBron(b.bron)) return 'Kies een bron uit de lijst.'
    patch.bron = b.bron || null
  }
  if ('diensten' in b) patch.diensten = normaliseerDiensten(b.diensten)
  if ('offerte_via' in b) patch.offerte_via = normaliseerVia(b.offerte_via)
  if ('offerte_op' in b) {
    const d = datum(b.offerte_op)
    if (d === undefined) return 'Die datum begrijpen we niet.'
    patch.offerte_op = d
  }
  if ('stop_reden' in b) patch.stop_reden = tekst(b.stop_reden, 500)
  if ('btw_nummer' in b) {
    if (b.btw_nummer && !normaliseerBtw(b.btw_nummer)) return 'Dat btw-nummer klopt niet (bv. BE0123456789).'
    patch.btw_nummer = normaliseerBtw(b.btw_nummer)
  }
  if ('merk' in b) {
    if (b.merk && !isBedrijf(b.merk)) return 'Kies NextGenMedia, NextGenSolutions of Founders of Flanders.'
    patch.merk = b.merk || null
  }
  if ('datum' in b) {
    const d = datum(b.datum)
    if (d === undefined) return 'Die datum begrijpen we niet.'
    patch.datum = d
  }
  return null
}

/**
 * Sinds 30 nov 2026 niet meer verplicht (naam, btw-nummer en dienst). Het
 * btw-nummer hoort bij de klant: is er een klantdossier zonder btw, dan komt
 * het daar (nooit op twee plaatsen); voor een prospect op de kaart.
 */
async function controleerVerplicht(admin: Admin, status: OpdrachtStatus, k: { client_id: string | null; klant_vrij: string | null; diensten: string[]; btw_nummer: string | null }): Promise<string | null> {
  let naam = k.klant_vrij
  let btw = k.btw_nummer
  if (k.client_id) {
    const r = await admin.from('clients').select('company_name, btw_nummer').eq('id', k.client_id).maybeSingle()
    // Met een btw-nummer op de kaart moeten we zeker weten of de klant er al een heeft: dat overschrijven we nooit.
    if (normaliseerBtw(k.btw_nummer)) stopBijLeesfout(r)
    const klant = r.data as { company_name?: string | null; btw_nummer?: string | null } | null
    naam = klant?.company_name ?? null
    if (normaliseerBtw(klant?.btw_nummer)) btw = klant?.btw_nummer ?? null
    else if (normaliseerBtw(k.btw_nummer)) {
      const { error } = await admin.from('clients').update({ btw_nummer: normaliseerBtw(k.btw_nummer) }).eq('id', k.client_id)
      if (error) throw new Error(error.message)
      btw = k.btw_nummer
    }
  }
  // Sinds 30 nov 2026 niet meer verplicht (op vraag): verplaatsen lukt altijd. Wat ontbreekt, zegt het scherm (Aanvullen).
  void ontbreektVoorFase(kolomVan(status), { naam, btw, diensten: k.diensten })
  return null
}

/** Schrijven met terugval: zonder de nieuwe kolommen (migratie nog niet gedraaid) gaat de rest gewoon door. */
async function schrijf(doe: (patch: Record<string, unknown>) => PromiseLike<{ data?: unknown; error: { message: string } | null }>, patch: Record<string, unknown>) {
  let r = await doe(patch)
  if (r.error && NIEUWE_KOLOMMEN.test(r.error.message)) {
    const zonderKanban = { ...patch }
    for (const k of KANBAN_VELDEN) delete zonderKanban[k]
    r = await doe(zonderKanban)
    if (r.error && NIEUWE_KOLOMMEN.test(r.error.message)) {
      for (const k of FLOW_VELDEN) delete zonderKanban[k]
      r = await doe(zonderKanban)
    }
  }
  return r
}

// POST — nieuwe opdracht.
export async function POST(req: NextRequest) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const b = await req.json().catch(() => ({}))

    const titel = tekst(b.titel, 200)
    if (!titel) return NextResponse.json({ error: 'Geef de opdracht een titel.' }, { status: 400 })

    // Klant: ofwel een bestaand dossier, ofwel een vrije naam. Een client_id
    // van buiten controleren we — anders hangt de opdracht aan niets.
    const admin = createAdminSupabaseClient()
    const vastBij = await vastVoor(actor.id)
    let clientId: string | null = null
    if (b.client_id) {
      const { data: k, error: kFout } = await admin.from('clients').select('id').eq('id', String(b.client_id)).maybeSingle()
      nietTeLezen(kFout)
      if (!k) return NextResponse.json({ error: 'Die klant bestaat niet.' }, { status: 400 })
      // Verder met het id zoals de databank het kent: die aanvaardt ook hoofdletters, de controle op bedrijf niet.
      const gekend = (k as { id: string }).id
      if (vastBij && !(await magKlantKoppelen(actor.id, gekend))) return NextResponse.json({ error: ANDER_BEDRIJF }, { status: 403 })
      clientId = gekend
    }

    const status = geldigeStatus(b.status) ?? 'open'
    const bedragExcl = bedrag(b.bedrag_excl)
    if (bedragExcl === undefined) return NextResponse.json({ error: 'Dat bedrag begrijpen we niet.' }, { status: 400 })
    const rij: Record<string, unknown> = {
      bedrag_excl: bedragExcl,
      client_id: clientId,
      klant_vrij: clientId ? null : tekst(b.klant_vrij, 120),
      titel,
      omschrijving: tekst(b.omschrijving, 4000),
      status,
      verantwoordelijke: projectVerantwoordelijke(b.verantwoordelijke),
      aangemaakt_door_email: actor.email ?? null,
      status_bron: 'handmatig',
      status_gewijzigd_op: new Date().toISOString(),
    }
    const fout = (await leesKoppelingen(admin, b, rij, { userId: actor.id, vast: vastBij })) ?? leesKanban(b, rij)
    if (fout) return NextResponse.json({ error: fout }, { status: 400 })
    if (rij.offerte_via && !rij.offerte_op && kolomVan(status) === 'offerte') rij.offerte_op = vandaagISO()
    if (!rij.datum) rij.datum = vandaagISO()
    if (!rij.merk) rij.merk = bedrijfVan(null, (rij.diensten as string[] | undefined) ?? [])
    // Wie aan één bedrijf vastzit (bv. Jonathan bij Solutions) maakt altijd een kaart van dat bedrijf (3 dec 2026);
    // anders werd ze Media volgens de diensten en verdween ze meteen van zijn bord.
    if (vastBij) rij.merk = vastBij
    const verplicht = await controleerVerplicht(admin, status, {
      client_id: clientId, klant_vrij: (rij.klant_vrij as string | null) ?? null,
      diensten: (rij.diensten as string[] | undefined) ?? [], btw_nummer: (rij.btw_nummer as string | null | undefined) ?? null,
    })
    if (verplicht) return NextResponse.json({ error: verplicht, verplicht: true }, { status: 400 })
    if (clientId) rij.btw_nummer = null
    // Verplicht: Marco, Bram, Chiara of een gezamenlijke lead.
    if (!rij.verantwoordelijke) return NextResponse.json({ error: 'Kies een verantwoordelijke: Marco, Bram, Chiara of gezamenlijke lead.', verplicht: true }, { status: 400 })
    // Geen dubbele kaart (23 dec 2026): per klant en bedrijf één lopende kaart per dienst. Lukt nakijken niet, dan een fout.
    if (kolomVan(status) !== 'afgerond' && kolomVan(status) !== 'stopgezet') {
      const kl = clientId ? rijOfFout(await admin.from('clients').select('company_name').eq('id', clientId).maybeSingle()) : null
      const nieuw = {
        client_id: clientId, klant_naam: (kl as { company_name?: string | null } | null)?.company_name ?? null, klant_vrij: (rij.klant_vrij as string | null) ?? null,
        titel, merk: (rij.merk as string | null) ?? null, diensten: (rij.diensten as string[] | undefined) ?? [],
      }
      const dubbel = await zoekDubbelVoorNieuw(admin, nieuw)
      if (dubbel.length) {
        const d = dubbel[0]
        return NextResponse.json({ error: dubbelMelding(nieuw, d), dubbel: { id: d.id, titel: d.titel ?? '', kolom: kolomVan(d.status) } }, { status: 409 })
      }
    }

    const { data, error } = await schrijf((p) => admin.from('opdrachten').insert(p).select('id').single(), rij)
    if (error) {
      if (MIST.test(error.message)) return NextResponse.json({ error: HINT }, { status: 503 })
      throw new Error(error.message)
    }

    const auteur = await auteurVan(actor)
    const eerste = tekst(b.notitie, 4000)
    if (eerste && !(await voegNotitieToe(admin, String((data as { id: string }).id), eerste, 'notitie', auteur))) {
      // Wat iemand typte mag niet stil verdwijnen: de verse kaart gaat weer weg, dan staat na opnieuw bewaren alles er één keer.
      const { error: blijft } = await admin.from('opdrachten').delete().eq('id', (data as { id: string }).id)
      return NextResponse.json({ error: blijft
        ? 'De kaart staat op het bord, maar je notitie kon niet bewaard worden. Open de kaart en zet ze daar opnieuw.'
        : 'Je notitie kon niet bewaard worden, dus de kaart is niet gemaakt. Probeer het opnieuw.' }, { status: 503 })
    }
    // Meteen in In uitvoering gezet: ook een kaart op Projecten (na het antwoord, de Pipeline wacht er niet op).
    if (gaatInUitvoering(null, status)) waitUntil(maakUitvoeringKaarten(admin, String((data as { id: string }).id), auteur.naam ?? auteur.email ?? null).then(() => null, (e) => console.warn('[projecten] kaart maken:', e instanceof Error ? e.message : e)))
    const meta = requestMeta(req)
    await logAudit({
      action: 'opdracht.create', entityType: 'opdracht', entityId: String((data as { id: string }).id),
      summary: `Opdracht toegevoegd: ${titel} (${statusInfo(status).label})`,
      actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'admin',
      ip: meta.ip, userAgent: meta.userAgent,
    })
    return NextResponse.json({ ok: true, id: (data as { id: string }).id })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// PATCH — bijwerken. Enkel de meegestuurde velden veranderen.
export async function PATCH(req: NextRequest) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const b = await req.json().catch(() => ({}))
    const id = String(b.id ?? '')
    if (!id) return NextResponse.json({ error: 'id ontbreekt' }, { status: 400 })
    // Wie aan één bedrijf vastzit, past enkel kaarten van dat bedrijf aan en zet ze niet naar het andere.
    if (!(await magKaartZien(actor.id, id))) return NextResponse.json({ error: 'Kaart niet gevonden.' }, { status: 404 })
    const vastBij = await vastVoor(actor.id)
    if (vastBij && b.merk && b.merk !== vastBij) return NextResponse.json({ error: 'Je kan deze kaart niet naar een ander bedrijf zetten.' }, { status: 400 })

    const admin = createAdminSupabaseClient()
    const voor = rijOfFout(await admin.from('opdrachten').select('client_id, klant_vrij, contract_id, invoice_id, diensten').eq('id', id).maybeSingle())
    const oudeKaart = (voor as { client_id?: string | null; klant_vrij?: string | null; contract_id?: string | null; invoice_id?: string | null; diensten?: string[] | null } | null) ?? null
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }

    if ('titel' in b) {
      const t = tekst(b.titel, 200)
      if (!t) return NextResponse.json({ error: 'De titel mag niet leeg zijn.' }, { status: 400 })
      patch.titel = t
    }
    if ('omschrijving' in b) patch.omschrijving = tekst(b.omschrijving, 4000)
    if ('verantwoordelijke' in b) {
      const v = projectVerantwoordelijke(b.verantwoordelijke)
      if (!v) return NextResponse.json({ error: 'Kies een verantwoordelijke: Marco, Bram, Chiara of gezamenlijke lead.' }, { status: 400 })
      patch.verantwoordelijke = v
    }
    if ('client_id' in b) {
      if (b.client_id) {
        const { data: k, error: kFout } = await admin.from('clients').select('id').eq('id', String(b.client_id)).maybeSingle()
        nietTeLezen(kFout)
        if (!k) return NextResponse.json({ error: 'Die klant bestaat niet.' }, { status: 400 })
        const gekend = (k as { id: string }).id
        if (vastBij && gekend !== oudeKaart?.client_id && !(await magKlantKoppelen(actor.id, gekend))) return NextResponse.json({ error: ANDER_BEDRIJF }, { status: 403 })
        patch.client_id = gekend
        patch.klant_vrij = null
      } else {
        patch.client_id = null
      }
    }
    if ('klant_vrij' in b && !patch.client_id) patch.klant_vrij = tekst(b.klant_vrij, 120)
    if ('bedrag_excl' in b) {
      const w = bedrag(b.bedrag_excl)
      if (w === undefined) return NextResponse.json({ error: 'Dat bedrag begrijpen we niet.' }, { status: 400 })
      patch.bedrag_excl = w
    }

    const fout = (await leesKoppelingen(admin, b, patch, { userId: actor.id, vast: vastBij, nu: oudeKaart }, id)) ?? leesKanban(b, patch)
    if (fout) return NextResponse.json({ error: fout }, { status: 400 })
    // Enkel wat je aan- of uitzette tegenover wat je zag (`diensten_gezien`): wat een collega intussen koos, blijft.
    if ('diensten' in patch) patch.diensten = normaliseerDiensten(opNieuwste(patch.diensten, b.diensten_gezien, normaliseerDiensten(oudeKaart?.diensten)))
    // Ook leegmaken mag niet: het bedrijf zou dan uit de diensten volgen.
    if (vastBij && 'merk' in patch) patch.merk = vastBij

    let oud: { status?: string; titel?: string } | null = null
    if ('status' in b) {
      const s = geldigeStatus(b.status)
      if (!s) return NextResponse.json({ error: 'Onbekende status.' }, { status: 400 })
      // Zonder de vorige status zou de kaart wel verschuiven, maar zonder kaart op Projecten, deal of regel in de tijdlijn.
      const data = rijOfFout(await admin.from('opdrachten').select('status, titel').eq('id', id).maybeSingle())
      oud = (data as { status?: string; titel?: string } | null) ?? null
      patch.status = s
      patch.status_bron = 'handmatig'
      patch.status_gewijzigd_op = new Date().toISOString()
      // Afrondmoment automatisch zetten en weer wissen: zo klopt "wanneer was
      // dit klaar" altijd, ook als iemand een opdracht heropent.
      patch.afgerond_op = statusInfo(s).eind && s !== 'geannuleerd' && s !== 'geen_interesse' ? new Date().toISOString() : null
      // Naar Offerte gestuurd met een kanaal maar zonder datum: vandaag.
      if (kolomVan(s) === 'offerte' && patch.offerte_via && !('offerte_op' in b)) patch.offerte_op = vandaagISO()
    }

    // Handmatig naar Offerte gestuurd of verder: niets verplicht (controleerVerplicht zet enkel een btw-nummer bij de klant).
    if ('status' in b && oud && kolomVan(String(patch.status)) !== kolomVan(String(oud.status))) {
      const huidig = rijOfFout(await admin.from('opdrachten').select('client_id, klant_vrij, diensten, btw_nummer').eq('id', id).maybeSingle())
      const h = (huidig ?? {}) as { client_id?: string | null; klant_vrij?: string | null; diensten?: string[] | null; btw_nummer?: string | null }
      const verplicht = await controleerVerplicht(admin, patch.status as OpdrachtStatus, {
        client_id: 'client_id' in patch ? (patch.client_id as string | null) : (h.client_id ?? null),
        klant_vrij: 'klant_vrij' in patch ? (patch.klant_vrij as string | null) : (h.klant_vrij ?? null),
        diensten: 'diensten' in patch ? (patch.diensten as string[]) : (h.diensten ?? []),
        btw_nummer: 'btw_nummer' in patch ? (patch.btw_nummer as string | null) : (h.btw_nummer ?? null),
      })
      if (verplicht) return NextResponse.json({ error: verplicht, verplicht: true }, { status: 400 })
    }
    // Btw van een klant met dossier hoort bij de klant (controleerVerplicht zette het daar), niet op de kaart.
    if ('btw_nummer' in patch) {
      const klantId = 'client_id' in patch ? patch.client_id : oudeKaart?.client_id
      if (klantId && patch.btw_nummer) {
        const c = rijOfFout(await admin.from('clients').select('btw_nummer').eq('id', String(klantId)).maybeSingle())
        if (!normaliseerBtw((c as { btw_nummer?: string | null } | null)?.btw_nummer)) {
          const { error: e } = await admin.from('clients').update({ btw_nummer: patch.btw_nummer }).eq('id', String(klantId))
          if (e) throw new Error(e.message)
        }
        patch.btw_nummer = null
      }
    }

    const { error } = await schrijf((p) => admin.from('opdrachten').update(p).eq('id', id), patch)
    if (error) {
      if (MIST.test(error.message)) return NextResponse.json({ error: HINT }, { status: 503 })
      throw new Error(error.message)
    }

    // Na een handmatige statuskeuze de huidige afleiding als "al toegepast"
    // vastleggen: anders zet de volgende lijstlading de correctie meteen weer
    // terug naar wat contract of factuur zeggen. Is iets niet te lezen, dan blijft
    // staan wat al vastlag: met een halve afleiding schoof de kaart straks alsnog weg.
    if ('status' in b) {
      try {
        const { data: rij } = await admin.from('opdrachten').select(KOLOMMEN_FLOW).eq('id', id).maybeSingle()
        if (rij) {
          const k = await laadKoppelingen(admin, [rij as Rij])
          const f = await laadFacturatie(admin, [rij as Rij], k)
          if (!isGelezen(rij as Rij, k.get(id), f.get(id))) throw new Error('contract of factuur niet te lezen')
          const akkoord = await admin.from('offertes').select('id').eq('opdracht_id', id).eq('status', 'geaccepteerd').limit(1)
          stopBijLeesfout(akkoord)
          const afgeleid = automatischeStatus(k.get(id) ?? null, f.get(id) ?? null, (akkoord.data ?? []).length ? 'geaccepteerd' : null)
          await admin.from('opdrachten').update({ auto_status: afgeleid }).eq('id', id)
        }
      } catch (e) { console.warn('[opdrachten] afleiding vastleggen:', e instanceof Error ? e.message : e) }
      if (oud && oud.status !== patch.status) {
        // Tijdlijn van de kaart: waar ging ze heen, en eventueel hoe/waarom.
        const regel = verplaatsTekst(oud.status as OpdrachtStatus, patch.status as OpdrachtStatus, {
          via: (patch.offerte_via as string | null | undefined) ?? null, reden: (patch.stop_reden as string | null | undefined) ?? null,
        })
        if (regel) await voegNotitieToe(admin, id, regel, 'systeem', await auteurVan(actor))
        // Naar In uitvoering: de kaart(en) op Projecten van dat bedrijf, in de eerste fase (30 nov 2026).
        // Na het antwoord en stil bij een fout: de Pipeline zelf is al juist.
        if (gaatInUitvoering(oud.status, String(patch.status))) {
          const door = (await auteurVan(actor)).naam ?? actor.email ?? null
          waitUntil(maakUitvoeringKaarten(admin, id, door).then(() => null, (e) => console.warn('[projecten] kaart maken:', e instanceof Error ? e.message : e)))
        }
        // Een kaart met een deal van NextGenSolutions op Verloren = de deal op Closed Lost (best effort).
        if (patch.status === 'geen_interesse' || patch.status === 'geannuleerd') {
          await dealNaVerloren(admin, id, (patch.stop_reden as string | null | undefined) ?? null, (await auteurVan(actor)).naam ?? actor.email ?? null)
            .catch((e) => console.warn('[opdrachten] deal op verloren:', e instanceof Error ? e.message : e))
        }
        const meta = requestMeta(req)
        await logAudit({
          action: 'opdracht.status', entityType: 'opdracht', entityId: id,
          summary: `Opdracht "${oud.titel ?? ''}": ${statusInfo(oud.status).label} → ${statusInfo(String(patch.status)).label}`,
          actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'admin',
          ip: meta.ip, userAgent: meta.userAgent,
        })
      }
    }
    const extra = tekst(b.notitie, 4000)
    if (extra) {
      const auteur = await auteurVan(actor)
      const n = await voegNotitieToe(admin, id, extra, 'notitie', auteur)
      if (!n) return NextResponse.json({ error: 'De kaart is bijgewerkt, maar je notitie kon niet bewaard worden. Probeer het opnieuw.', bijgewerkt: true }, { status: 503 })
      // Hangt er een deal aan, dan staat de notitie ook bij de deal in de Pipeline.
      await notitieNaarDeal(admin, id, n.id, extra, auteur.naam ?? auteur.email ?? null).catch(() => null)
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// DELETE ?id= — echt weg. Afgehandelde opdrachten hoor je af te ronden, niet
// te verwijderen; dit is voor wat er per ongeluk bij kwam.
export async function DELETE(req: NextRequest) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const id = req.nextUrl.searchParams.get('id') ?? ''
    if (!id) return NextResponse.json({ error: 'id ontbreekt' }, { status: 400 })
    if (!(await magKaartZien(actor.id, id))) return NextResponse.json({ error: 'Kaart niet gevonden.' }, { status: 404 })

    const admin = createAdminSupabaseClient()
    // Wat aan de kaart hangt verhuist of wordt losgekoppeld (anders weigert de databank).
    const uit = await verwijderKaart(admin, id, await auteurVan(actor))
    if (!uit.ok) return NextResponse.json({ error: uit.reden }, { status: uit.status })

    const meta = requestMeta(req)
    await logAudit({
      action: 'opdracht.delete', entityType: 'opdracht', entityId: id,
      summary: uit.naar ? `Opdracht verwijderd; contract of offerte naar "${uit.naar.titel}"` : 'Opdracht verwijderd',
      actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'admin',
      ip: meta.ip, userAgent: meta.userAgent,
    })
    // De titel van een kaart die hij niet mag zien, geven we niet mee.
    const naar = uit.naar && (await magKaartZien(actor.id, uit.naar.id)) ? uit.naar : null
    return NextResponse.json({ ok: true, naar })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}


/**
 * Beperking op de Pipeline voor een medewerker (2 dec 2026): vast aan één bedrijf
 * (`staff_members.bedrijven`). Bedragen zijn sinds 2 dec 2026 ook voor de
 * Uitvoerder Solutions zichtbaar (op vraag); `zonderBedragen` blijft bestaan
 * voor sjablonen die het ooit wel nodig hebben (`SJABLONEN_ZONDER_BEDRAGEN`, nu leeg).
 * Null = geen beperking. Lukt het lezen niet, dan een fout.
 */
const SJABLONEN_ZONDER_BEDRAGEN: string[] = []
async function pipelineBeperking(admin: ReturnType<typeof createAdminSupabaseClient>, userId: string): Promise<{ vast: string | null; zonderBedragen: boolean } | null> {
  if ((await getUserRole(userId)) === 'admin') return null
  // requireStaff liet hem net door, dus geen rij = een leesfout: nog één keer proberen, dan een fout (nooit "geen beperking").
  const r = (await getStaffRow(userId)) ?? (await getStaffRow(userId))
  if (!r) throw new Error('staff_members niet te lezen')
  const vast = vastBedrijf(r.bedrijven ?? null)
  let zonder = false
  if (SJABLONEN_ZONDER_BEDRAGEN.length) {
    const { data, error } = await admin.from('staff_members').select('rol_sjabloon').eq('auth_user_id', userId).maybeSingle()
    if (error) throw new Error(error.message)
    zonder = SJABLONEN_ZONDER_BEDRAGEN.includes((data as { rol_sjabloon: string | null } | null)?.rol_sjabloon ?? '')
  }
  return vast || zonder ? { vast: vast ?? null, zonderBedragen: zonder } : null
}
