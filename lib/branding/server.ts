import 'server-only'
import { revalidatePath } from 'next/cache'
import { factuurBestaat, inclFromExcl } from '@/lib/invoices'
import { betaaltermijnVan } from '@/lib/bedrijven/betaaltermijn-server'
import { STANDAARD_FACTURATIE } from '@/lib/instellingen/model'
import { leesInhoud } from '@/lib/offerte-fiche'
import { brandingUitInhoud, type VorigeBranding } from '@/lib/offerte-presets'
import { leesWerking, STANDAARD_WERKING } from '@/lib/werking/instellingen'
import { doorlooptijdTekst, schemaTekst, type BrandingInstellingen, type BrandingKey, type BrandingMoment, type SchemaStap } from '@/lib/werking/presets'
import { opleveringStatus, type Versie } from '@/lib/opleveringen'
import { SJABLONEN } from '@/lib/formulieren/model'
import { rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { rijenBijIds } from '@/lib/alle-rijen'
import { bewaarMetRegels } from '@/lib/facturatie/factuur-bewaren'
import { eigenFacturatie, uitContract } from '@/lib/facturatie/contract-facturen-server'
import { klantBtwVerlegd } from '@/lib/facturen/btw-klant-server'
import {
  brandingFacturen, brandingSleutel, feedbackVertraging, isIntakeHuisstijl, momentVanSleutel, opleveringKlaar, starttoestand, verwachteOplevering, wachtOpVan,
  type StartStap, type Vertraging, type WachtOp,
} from './model'

/**
 * Branding als traject (werking versie 3, fase 6a), serverkant.
 *  - Na het akkoord op een offerte met een brandingpakket: de facturen van het
 *    betaalschema bij Te factureren. Zelfde werkwijze als de facturen uit een
 *    contract: `voorstel_sleutel` is uniek, dus twee keer = nooit dubbel.
 *  - Een factuur die wacht (na het concept, bij oplevering) komt vrij zodra de
 *    gekoppelde oplevering goedgekeurd is, of als iemand ze zelf vrijgeeft.
 * Er vertrekt nooit een mail; versturen blijft een mens.
 * Lukt een lezing niet, dan is dat een fout en geen "er is niets": de oproeper zegt of schrijft het op.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

const vandaag = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Brussels', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const plusDagen = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
const UUID = /^[0-9a-f-]{36}$/i

export async function leesBranding(admin: Admin): Promise<BrandingInstellingen> {
  return leesWerking(rijOfFout<{ value: unknown }>(await admin.from('app_settings').select('value').eq('key', 'werking').maybeSingle())?.value).presets.branding
}

type OfferteRij = { id: string; client_id: string | null; opdracht_id: string | null; merk: string; status: string; inhoud: unknown; bron: string | null; offertenummer: string | null; titel: string; geaccepteerd_op: string | null; klant_naam: string | null }
const OFFERTE_VELDEN = 'id, client_id, opdracht_id, merk, status, inhoud, bron, offertenummer, titel, geaccepteerd_op, klant_naam'

/** Het brandingpakket van een offerte (pakket uit de instellingen, schema van de offerte zelf). */
function pakketVan(o: OfferteRij, b: BrandingInstellingen): { key: BrandingKey; naam: string; bedrag: number; schema: SchemaStap[]; upgradeVan: string | null } | null {
  if (o.bron !== 'opgemaakt' || o.merk === 'nextgensolutions') return null
  const br = brandingUitInhoud(leesInhoud(o.inhoud))
  if (!br) return null
  const p = b.pakketten.find((x) => x.key === br.key)
  // Het schema dat op de offerte stond, gaat voor: dat aanvaardde de klant.
  const schema = br.schema ?? p?.schema ?? null
  if (!schema || !(br.bedrag > 0)) return null
  return { key: br.key, naam: p?.naam ?? br.key, bedrag: br.bedrag, schema, upgradeVan: br.upgradeVan }
}

async function invoeg(admin: Admin, rij: Record<string, unknown>): Promise<string | 'dubbel'> {
  const p = { ...rij }
  for (let i = 0; i < 10; i++) {
    const { data, error } = await admin.from('invoices').insert(p).select('id').single()
    if (!error) return String((data as { id: string }).id)
    if (error.code === '23505' || /duplicate key/i.test(error.message)) return 'dubbel'
    const col = String(error.message || '').match(/Could not find the '([^']+)' column/)?.[1]
    // Zonder de kolom wacht_op (vóór de migratie) kan een factuur niet wachten: dan niet bewaren.
    if (col === 'wacht_op') throw new Error('De kolom invoices.wacht_op ontbreekt: draai de migratie van fase 6a.')
    if (col && col in p) { delete p[col]; continue }
    throw new Error(error.message)
  }
  throw new Error('Opslaan mislukt')
}

const leesKaart = (admin: Admin, o: OfferteRij) => (o.opdracht_id ? admin.from('opdrachten').select('contract_id').eq('id', o.opdracht_id).maybeSingle() : { data: null })
/** Plande het contract op deze kaart zijn facturen al? Enkel wat uit het contract zelf komt telt: een half klaargezet betaalschema wordt nog aangevuld. */
async function contractPlandeAl(admin: Admin, kaart: { data: unknown; error?: { message: string } | null }): Promise<boolean> {
  const contractId = (rijOfFout(kaart) as { contract_id: string | null } | null)?.contract_id
  if (!contractId) return false
  const { facturen, reeksen } = await eigenFacturatie(admin, [contractId])
  return facturen.some(uitContract) || reeksen.length > 0
}

/**
 * Na het akkoord op een offerte van NextGenMedia met een brandingpakket: de
 * facturen van het betaalschema bij Te factureren. De eerste (bij de start)
 * staat meteen klaar, de rest wacht op Opleveringen. Plande het contract van
 * dit project zijn facturen al, dan komt er niets naast (`contractHeeftAl`).
 */
export async function brandingNaAkkoord(admin: Admin, offerteId: string, door: string | null = null): Promise<{ aantal: number; contractHeeftAl?: boolean }> {
  const [offerte, b] = await Promise.all([admin.from('offertes').select(OFFERTE_VELDEN).eq('id', offerteId).maybeSingle(), leesBranding(admin).catch((e: Error) => e)])
  const o = rijOfFout(offerte) as OfferteRij | null
  if (!o || o.status !== 'geaccepteerd' || !o.client_id) return { aantal: 0 }
  const p = pakketVan(o, b instanceof Error ? STANDAARD_WERKING.presets.branding : b)
  if (!p) return { aantal: 0 }
  const inhoud = leesInhoud(o.inhoud)
  // De instellingen even niet te lezen: staat het schema op de offerte zelf (dat aanvaardde de klant), dan komen de facturen er gewoon.
  if (b instanceof Error && !brandingUitInhoud(inhoud)?.schema) throw b
  const btwRuw = Number(String(inhoud.prijs.btw ?? '21').replace(',', '.'))
  const btw = await klantBtwVerlegd(admin, o.client_id) ? 0 : Number.isFinite(btwRuw) && btwRuw >= 0 && btwRuw <= 100 ? btwRuw : 21
  // Eén keer per offerte: een factuur die het team intussen annuleerde of samenvoegde, komt niet opnieuw bij Te factureren.
  const [termijn, { data: al, error: alFout }, { data: bestaand, error: bestaandFout }, kaart] = await Promise.all([
    // Even niet te lezen: dan de gewone 30 dagen. Dat deze facturen er niet staan, zou niemand merken.
    betaaltermijnVan(admin, 'nextgenmedia').catch(() => STANDAARD_FACTURATIE.betalingstermijn_dagen),
    admin.from('offerte_events').select('id').eq('offerte_id', o.id).eq('soort', 'branding_facturen').limit(1),
    admin.from('invoices').select('voorstel_sleutel').like('voorstel_sleutel', `branding:${o.id}:%`),
    leesKaart(admin, o),
  ])
  if (alFout || bestaandFout) throw new Error((alFout ?? bestaandFout).message)
  if (al?.length) return { aantal: 0 }
  if (await contractPlandeAl(admin, kaart)) return { aantal: 0, contractHeeftAl: true }
  // Brak een eerste keer halverwege af, dan maken we enkel wat nog ontbreekt.
  const gehad = new Set(((bestaand ?? []) as { voorstel_sleutel: string }[]).map((x) => x.voorstel_sleutel))
  const dag = vandaag()
  const ids: string[] = []
  let mislukt: unknown = null
  for (const f of brandingFacturen({ naam: p.naam, bedrag: p.bedrag, schema: p.schema })) {
    if (gehad.has(brandingSleutel(o.id, f.sleutel))) continue
    // Lukt er één niet, dan komen de andere er wel; de fout volgt op het einde.
    const id = await bewaarMetRegels(admin, {
      client_id: o.client_id, invoice_date: dag, invoice_month: dag.slice(0, 7), description: f.titel,
      amount_excl: f.bedrag, vat_pct: btw, amount_incl: inclFromExcl(f.bedrag, btw), contract_bedrag_excl: f.bedrag,
      status: 'te_versturen', source: 'offerte', kind: 'client', factuur_type: f.type, currency: 'EUR',
      payment_term_days: termijn, due_date: plusDagen(dag, termijn), betaalstatus: 'niet_betaald', betaald_bedrag: 0,
      service_slug: 'grafisch-ontwerp', bedrijf: 'nextgenmedia', dienst: 'branding', wacht_op: f.wacht,
      note: `Uit de aanvaarde offerte ${o.offertenummer ?? ''} (branding ${p.naam}). Kijk titel en bedrag na voor je factureert.`.replace('  ', ' '),
      voorstel_sleutel: brandingSleutel(o.id, f.sleutel),
    }, [{ volgnr: 1, artikel: f.titel, omschrijving: f.omschrijving, aantal: 1, eenheid: 'forfait', prijs_excl: f.bedrag, btw_pct: btw, korting_pct: 0, is_extra: false, classificatie: 'dienst', bedrijf: 'nextgenmedia' }], invoeg)
      .catch((e) => { mislukt = e; return null })
    if (!id || id === 'dubbel') continue
    ids.push(id)
    try { await admin.from('invoice_wijzigingen').insert({ invoice_id: id, actie: 'aangemaakt', veld: 'offerte', oud: null, nieuw: `Betaalschema branding ${p.naam} (${o.offertenummer ?? o.id})`, actor_email: door }) } catch { /* */ }
  }
  if (mislukt) throw mislukt
  if (ids.length) {
    try { await admin.from('offerte_events').insert({ offerte_id: o.id, soort: 'branding_facturen', meta: { invoice_ids: ids, pakket: p.key, schema: schemaTekst(p.schema) } }) } catch { /* logboek is een extra */ }
    try { revalidatePath('/admin/invoices'); revalidatePath('/admin') } catch { /* buiten een request */ }
  }
  return { aantal: ids.length }
}

/** Facturen die wachten op dit moment vrijgeven: factuurdatum vandaag, vervaldag opnieuw. Twee keer = één keer. */
export async function zetBrandingKlaar(admin: Admin, offerteId: string, moment: BrandingMoment, door: string | null): Promise<number> {
  const wacht = wachtOpVan(moment)
  if (!wacht || !UUID.test(offerteId)) return 0
  const wachtend = await admin.from('invoices').select('id, payment_term_days, voorstel_sleutel').like('voorstel_sleutel', `branding:${offerteId}:%`).eq('wacht_op', wacht).eq('status', 'te_versturen')
  stopBijLeesfout(wachtend)
  let n = 0
  for (const f of (wachtend.data ?? []) as { id: string; payment_term_days: number | null }[]) n += await geefVrij(admin, f, wacht, door)
  return n
}

async function geefVrij(admin: Admin, f: { id: string; payment_term_days: number | null }, wacht: WachtOp, door: string | null, reden = 'Goedgekeurd in Opleveringen'): Promise<number> {
  const dag = vandaag()
  const termijn = Number.isFinite(Number(f.payment_term_days)) && f.payment_term_days !== null ? Number(f.payment_term_days) : 30
  const { data, error } = await admin.from('invoices').update({ wacht_op: null, invoice_date: dag, invoice_month: dag.slice(0, 7), due_date: plusDagen(dag, termijn), updated_at: new Date().toISOString() })
    .eq('id', f.id).eq('wacht_op', wacht).select('id')
  if (error) throw new Error(error.message)
  if (!(data ?? []).length) return 0
  try { await admin.from('invoice_wijzigingen').insert({ invoice_id: f.id, actie: 'aangepast', veld: 'wacht_op', oud: wacht, nieuw: 'klaar om te factureren', reden, actor_email: door }) } catch { /* */ }
  try { revalidatePath('/admin/invoices') } catch { /* buiten een request */ }
  return 1
}

/** Eén wachtende factuur zelf vrijgeven (knop Nu klaarzetten). */
export async function geefFactuurVrij(admin: Admin, invoiceId: string, door: string | null): Promise<boolean> {
  if (!UUID.test(invoiceId)) return false
  const f = rijOfFout(await admin.from('invoices').select('id, payment_term_days, wacht_op').eq('id', invoiceId).maybeSingle()) as { id: string; payment_term_days: number | null; wacht_op: WachtOp | null } | null
  if (!f?.wacht_op) return false
  return (await geefVrij(admin, f, f.wacht_op, door, 'Zelf vrijgegeven')) > 0
}

/** Status van een oplevering zonder posters of links (snel). */
async function statusVan(admin: Admin, opleveringId: string): Promise<string> {
  const [vs, fb] = await Promise.all([
    admin.from('oplevering_versies').select('id, nummer, is_finaal, bericht, gepubliceerd_op, verloopt_op, verwijderd_op').eq('oplevering_id', opleveringId),
    admin.from('oplevering_feedback').select('versie_id, soort').eq('oplevering_id', opleveringId),
  ])
  stopBijLeesfout(vs, fb)
  return opleveringStatus((vs.data ?? []) as Versie[], (fb.data ?? []) as { versie_id: string; soort: 'revisie' | 'goedkeuring' | 'opmerking' }[])
}

/**
 * Na een goedkeuring of een finale versie in Opleveringen: hoort de oplevering
 * bij een brandingtraject, dan komt de factuur van die fase vrij.
 */
export async function brandingNaOplevering(admin: Admin, opleveringId: string, door: string | null = null): Promise<number> {
  const o = rijOfFout(await admin.from('opleveringen').select('id, branding_offerte_id, branding_fase').eq('id', opleveringId).maybeSingle()) as { branding_offerte_id: string | null; branding_fase: string | null } | null
  if (!o?.branding_offerte_id || (o.branding_fase !== 'concept' && o.branding_fase !== 'oplevering')) return 0
  if (!opleveringKlaar(await statusVan(admin, opleveringId))) return 0
  return zetBrandingKlaar(admin, o.branding_offerte_id, o.branding_fase, door)
}

/**
 * Vangnet in de planner: lukte het vrijgeven niet toen de klant goedkeurde of de finale versie gedeeld werd, dan komt
 * de factuur van die fase hier alsnog vrij. Wat nog niet goedgekeurd is, blijft wachten.
 */
export async function geefGoedgekeurdeBrandingVrij(admin: Admin): Promise<{ vrij: number; fout: number }> {
  const wacht = await admin.from('invoices').select('voorstel_sleutel').like('voorstel_sleutel', 'branding:%').not('wacht_op', 'is', null).eq('status', 'te_versturen')
  stopBijLeesfout(wacht)
  const offertes = [...new Set(((wacht.data ?? []) as { voorstel_sleutel: string }[]).map((f) => f.voorstel_sleutel.split(':')[1]))]
  const opleveringen = await rijenBijIds<{ id: string }>(offertes, (blok, van, tot) => admin.from('opleveringen').select('id').in('branding_offerte_id', blok).order('id').range(van, tot))
  let vrij = 0, fout = 0
  for (const { id } of opleveringen) {
    // Eén oplevering die niet lukt, houdt de andere niet tegen.
    try { vrij += await brandingNaOplevering(admin, id) } catch (e) { fout++; console.error('[branding] alsnog vrijgeven:', e instanceof Error ? e.message : e) }
  }
  return { vrij, fout }
}

// ── Trajecten per klant ─────────────────────────────────────────────────────

export type TrajectKort = { offerteId: string; nummer: string | null; titel: string; key: BrandingKey; naam: string; revisies: number; aanvaardOp: string; bedrag: number; upgradeVan: string | null }

/** De aanvaarde brandingoffertes van een klant, nieuwste eerst. */
export async function trajectenVanKlant(admin: Admin, clientId: string, b?: BrandingInstellingen): Promise<TrajectKort[]> {
  if (!UUID.test(clientId)) return []
  const [aanvaard, inst] = await Promise.all([
    admin.from('offertes').select(OFFERTE_VELDEN).eq('client_id', clientId).eq('status', 'geaccepteerd').eq('bron', 'opgemaakt').order('geaccepteerd_op', { ascending: false }).limit(50),
    b ? Promise.resolve(b) : leesBranding(admin),
  ])
  stopBijLeesfout(aanvaard)
  const uit: TrajectKort[] = []
  for (const o of (aanvaard.data ?? []) as OfferteRij[]) {
    const p = pakketVan(o, inst)
    if (!p || !o.geaccepteerd_op) continue
    const pk = inst.pakketten.find((x) => x.key === p.key)
    uit.push({ offerteId: o.id, nummer: o.offertenummer, titel: o.titel, key: p.key, naam: p.naam, revisies: pk?.revisies_logo ?? 2, aanvaardOp: o.geaccepteerd_op, bedrag: p.bedrag, upgradeVan: p.upgradeVan })
  }
  return uit
}

/**
 * De vorige brandingofferte van de klant, voor de upgradegarantie. Was die zelf
 * een upgrade, dan telt de volle prijs van dat pakket (wat de klant er in
 * totaal voor betaalde), anders het bedrag op die offerte.
 */
export async function vorigeBranding(admin: Admin, clientId: string): Promise<VorigeBranding | null> {
  const b = await leesBranding(admin)
  const t = (await trajectenVanKlant(admin, clientId, b))[0]
  if (!t) return null
  const prijs = b.pakketten.find((x) => x.key === t.key)?.prijs ?? t.bedrag
  return { offerteId: t.offerteId, nummer: t.nummer, key: t.key, naam: t.naam, waarde: t.upgradeVan ? prijs : t.bedrag, aanvaardOp: t.aanvaardOp }
}

export type BrandingRij = { id: string; description: string | null; amount_excl: number | string | null; status: string; gebundeld_in: string | null }
/**
 * `aanvaard` = wat de klant op de offertes van het project samen aanvaardde (excl. btw), null als een bedrag ontbreekt.
 * `verrekend` = wat van de audit op een workflow verrekend werd (de facturen van een deal, dealFacturenVan).
 */
export type BrandingBijContract = { facturen: BrandingRij[]; aanvaard: number | null; verrekend?: number }

/**
 * Per contract de facturen die de aanvaarde brandingofferte van zijn project al klaarzette (geannuleerde tellen niet,
 * samengevoegde wel). Ze hangen niet aan het contract zelf: wie telt wat er al staat, vraagt ze hier bij.
 */
export async function brandingFacturenVan(admin: Admin, contractIds: string[]): Promise<Map<string, BrandingBijContract>> {
  const uit = new Map<string, BrandingBijContract>()
  const kaarten = await rijenBijIds<{ id: string; contract_id: string }>(contractIds, (blok, van, tot) => admin.from('opdrachten').select('id, contract_id').in('contract_id', blok).order('id').range(van, tot))
  const offertes = await rijenBijIds<{ id: string; opdracht_id: string; bedrag_excl: number | string | null }>(kaarten.map((k) => k.id), (blok, van, tot) => admin.from('offertes').select('id, opdracht_id, bedrag_excl').in('opdracht_id', blok).eq('status', 'geaccepteerd').order('id').range(van, tot))
  await Promise.all(offertes.map(async (o) => {
    const { data, error } = await admin.from('invoices').select('id, description, amount_excl, status, gebundeld_in').like('voorstel_sleutel', `branding:${o.id}:%`).order('voorstel_sleutel')
    if (error) throw new Error(error.message)
    const contract = kaarten.find((k) => k.id === o.opdracht_id)?.contract_id
    if (!contract) return
    const al = uit.get(contract), bedrag = Number(o.bedrag_excl) || null
    uit.set(contract, {
      facturen: [...(al?.facturen ?? []), ...((data ?? []) as BrandingRij[]).filter(factuurBestaat)],
      aanvaard: !al ? bedrag : al.aanvaard && bedrag ? al.aanvaard + bedrag : null,
    })
  }))
  return uit
}

/**
 * Hoort een oplevering bij een brandingtraject? Enkel een aanvaarde
 * brandingofferte van dezelfde klant, als concept of als eindoplevering.
 * Zonder `branding_offerte_id` in de vraag verandert er niets.
 */
export async function brandingKoppeling(admin: Admin, clientId: string, b: Record<string, unknown>): Promise<{ velden: Record<string, unknown> } | { fout: string }> {
  if (!('branding_offerte_id' in b)) return { velden: {} }
  const id = String(b.branding_offerte_id ?? '')
  if (!id) return { velden: { branding_offerte_id: null, branding_fase: null } }
  const fase = b.branding_fase === 'concept' || b.branding_fase === 'oplevering' ? b.branding_fase : null
  if (!fase) return { fout: 'Kies of dit het concept of de eindoplevering is.' }
  const trajecten = await trajectenVanKlant(admin, clientId)
  if (!trajecten.some((t) => t.offerteId === id)) return { fout: 'Die brandingofferte hoort niet bij deze klant.' }
  return { velden: { branding_offerte_id: id, branding_fase: fase } }
}

// ── Het traject in beeld ────────────────────────────────────────────────────

/** `factuur_id` = de factuur waarop dit deel staat: samen op een andere factuur gezet, dan is dat de hoofdfactuur. */
export type TrajectFactuur = { id: string; factuur_id: string; titel: string; bedrag: number; status: string; wacht_op: WachtOp | null; betaald: boolean; betaald_op: string | null; datum: string | null; moment: BrandingMoment | null }
export type BrandingTraject = {
  offerte: { id: string; nummer: string | null; titel: string; clientId: string; klant: string | null; aanvaardOp: string }
  pakket: { key: BrandingKey; naam: string; revisies: number; doorlooptijd: string; weken_tot: number }
  bedrag: number; schema: string
  facturen: TrajectFactuur[]
  stappen: StartStap[]; start: string | null
  opleveringen: { id: string; titel: string; fase: string | null; status: string }[]
  vertraging: Vertraging; verwacht: string | null
  intake: { sjabloon: boolean; verstuurd: boolean; formulieren: string }
  extraRonde: number; feedbackWerkdagen: number; bevestigd: boolean
}

export async function laadTraject(admin: Admin, offerteId: string): Promise<BrandingTraject | null> {
  if (!UUID.test(offerteId)) return null
  const [offerte, b] = await Promise.all([admin.from('offertes').select(OFFERTE_VELDEN).eq('id', offerteId).maybeSingle(), leesBranding(admin)])
  const o = rijOfFout(offerte) as OfferteRij | null
  if (!o || o.status !== 'geaccepteerd' || !o.client_id || !o.geaccepteerd_op) return null
  const p = pakketVan(o, b)
  if (!p) return null
  const pk = b.pakketten.find((x) => x.key === p.key)
  const lezingen = await Promise.all([
    admin.from('invoices').select('id, description, amount_excl, status, wacht_op, betaalstatus, betaald_op, betaald_bedrag, amount_incl, invoice_date, voorstel_sleutel, gebundeld_in').like('voorstel_sleutel', `branding:${o.id}:%`).order('voorstel_sleutel'),
    admin.from('opleveringen').select('id, titel, branding_fase').eq('branding_offerte_id', o.id),
    admin.from('formulier_inzendingen').select('created_at, formulier_id, formulieren(titel, doel)').eq('client_id', o.client_id).order('created_at', { ascending: false }).limit(50),
    admin.from('formulier_links').select('formulier_id, formulieren(titel, doel)').eq('client_id', o.client_id).limit(50),
    admin.from('clients').select('company_name').eq('id', o.client_id).maybeSingle(),
  ])
  stopBijLeesfout(...lezingen)
  const [{ data: fs }, { data: ops }, { data: inz }, { data: links }, { data: klant }] = lezingen
  const delen = (fs ?? []) as Record<string, unknown>[]
  // Samen op een andere factuur gezet: dan zegt die hoofdfactuur of het deel verstuurd en betaald is.
  const samen = delen.map((f) => f.gebundeld_in).filter(Boolean)
  const hs = samen.length ? await admin.from('invoices').select('id, status, betaalstatus, betaald_op, betaald_bedrag, amount_incl, invoice_date').in('id', samen) : { data: [], error: null }
  stopBijLeesfout(hs)
  const hoofden = (hs.data ?? []) as Record<string, unknown>[]
  const facturen: TrajectFactuur[] = delen.map((f) => {
    const hoofd = hoofden.find((h) => h.id === f.gebundeld_in) ?? f
    const incl = Number(hoofd.amount_incl) || 0
    const betaald = hoofd.betaalstatus === 'betaald' || (incl > 0 && (Number(hoofd.betaald_bedrag) || 0) >= incl - 0.005)
    return {
      id: String(f.id), factuur_id: String(hoofd.id), titel: String(f.description ?? ''), bedrag: Number(f.amount_excl) || 0, status: String(hoofd.status), wacht_op: (f.wacht_op as WachtOp | null) ?? null,
      betaald, betaald_op: betaald ? (hoofd.betaald_op ? String(hoofd.betaald_op).slice(0, 10) : null) : null, datum: hoofd.invoice_date ? String(hoofd.invoice_date).slice(0, 10) : null,
      moment: momentVanSleutel(f.voorstel_sleutel as string | null),
    }
  }).filter((f) => !['geannuleerd', 'gecrediteerd'].includes(f.status))
  const voorschot = facturen.find((f) => f.moment === 'start') ?? null
  // Geen betaalschema omdat het contract zijn facturen al plande (brandingNaAkkoord)? Dan zit het voorschot daarin.
  const viaContract = !facturen.length && await contractPlandeAl(admin, await leesKaart(admin, o))

  type Inz = { created_at: string; formulieren?: { titel?: string | null; doel?: string | null } | null }
  const intakeInz = ((inz ?? []) as Inz[]).filter((x) => x.formulieren && isIntakeHuisstijl(x.formulieren))
  const verstuurd = ((links ?? []) as Inz[]).some((x) => x.formulieren && isIntakeHuisstijl(x.formulieren))
  const sjabloon = SJABLONEN.some((s) => isIntakeHuisstijl({ doel: s.doel, titel: s.titel }))
  const st = starttoestand({
    aanvaardOp: o.geaccepteerd_op, voorschotBestaat: !!voorschot, viaContract,
    // Betaald zonder datum (zo gezet in Facturen): dan telt vandaag, de dag dat we het zien.
    voorschotBetaaldOp: voorschot?.betaald ? (voorschot.betaald_op ?? vandaag()) : null,
    vragenlijstOp: intakeInz[0]?.created_at ?? null, sjabloon, verstuurd: verstuurd || intakeInz.length > 0,
  })

  // Feedback per gedeelde versie van de gekoppelde opleveringen.
  const opIds = ((ops ?? []) as { id: string }[]).map((x) => x.id)
  const [vs, fb] = opIds.length
    ? await Promise.all([
        admin.from('oplevering_versies').select('id, oplevering_id, nummer, is_finaal, bericht, gepubliceerd_op, verloopt_op, verwijderd_op').in('oplevering_id', opIds),
        admin.from('oplevering_feedback').select('versie_id, oplevering_id, soort, created_at').in('oplevering_id', opIds).order('created_at'),
      ])
    : [{ data: [], error: null }, { data: [], error: null }]
  stopBijLeesfout(vs, fb)
  const versies = (vs.data ?? []) as (Versie & { oplevering_id: string })[]
  const feedback = (fb.data ?? []) as { versie_id: string; oplevering_id: string; soort: 'revisie' | 'goedkeuring' | 'opmerking'; created_at: string }[]
  const rondes = versies.filter((v) => v.gepubliceerd_op && !v.is_finaal).map((v) => ({
    gedeeld: v.gepubliceerd_op as string,
    antwoord: feedback.find((f) => f.versie_id === v.id && f.soort !== 'opmerking')?.created_at ?? null,
  }))
  const vertraging = feedbackVertraging(rondes, b.feedback_werkdagen, vandaag())
  const weken = pk?.weken_tot ?? 0
  return {
    offerte: { id: o.id, nummer: o.offertenummer, titel: o.titel, clientId: o.client_id, klant: (klant as { company_name?: string | null } | null)?.company_name ?? o.klant_naam, aanvaardOp: o.geaccepteerd_op },
    pakket: { key: p.key, naam: p.naam, revisies: pk?.revisies_logo ?? 2, doorlooptijd: pk ? doorlooptijdTekst(pk) : '', weken_tot: weken },
    bedrag: p.bedrag, schema: schemaTekst(p.schema), facturen, stappen: st.stappen, start: st.start,
    opleveringen: ((ops ?? []) as { id: string; titel: string; branding_fase: string | null }[]).map((x) => ({
      id: x.id, titel: x.titel, fase: x.branding_fase,
      status: opleveringStatus(versies.filter((v) => v.oplevering_id === x.id), feedback.filter((f) => f.oplevering_id === x.id)),
    })),
    vertraging, verwacht: verwachteOplevering(st.start, weken, vertraging.dagen),
    intake: { sjabloon, verstuurd: verstuurd || intakeInz.length > 0, formulieren: `/admin/formulieren?klant=${o.client_id}` },
    extraRonde: b.extra_ronde, feedbackWerkdagen: b.feedback_werkdagen, bevestigd: b.bevestigd,
  }
}
