/**
 * Vestigingsprincipe — het contractmodel van de samenwerkingsovereenkomst.
 *
 * Marco verwerft aandelen (0% → maximaal 33%) op twee manieren:
 *
 *  1. De WAM-portefeuille: zijn eigen klanten van vóór de samenwerking. Elke
 *     volledige €5.000 netto ontvangen levert 1% op, tot 5%. Kosten die bij
 *     WAM gemaakt worden gaan er eerst af.
 *  2. Contracten die hij binnenhaalt. De ONDERTEKENINGSDATUM bepaalt het
 *     contractjaar en daarmee het tarief boven de eerste 10%: jaar 1 €10.000
 *     per procent, jaar 2 €12.000, jaar 3 €15.000. Tot een totaal van 10%
 *     geldt een goedkoper regulier tarief van €5.000 per procent.
 *     De vestigingstermijn loopt van 1 augustus 2026 t.e.m. 31 juli 2029.
 *     Contracten getekend vóór de start tellen mee als jaar 1; wat na het
 *     einde getekend wordt, telt niet meer.
 *
 * De VOLLEDIGE contractwaarde op het moment van ondertekening telt mee — ook
 * een contract van €50.000 dat op 25 juli 2029 getekend wordt — maar enkel
 * als het ook effectief betaald wordt. Daarom heeft elk contract termijnen
 * (facturen): zolang niet alles uit het contract betaald is, is de waarde
 * voorlopig; is alles betaald (of staat het contract op voltooid), dan is ze
 * definitief. Niet-betaler = €0. Vroegtijdig stopgezet: enkel wat de klant
 * werkelijk betaalde telt (`betaald_bij_stop`); zolang dat niet ingevuld is,
 * €0. Een contract telt naar rato van Marco's aandeel in het binnenhalen: 50%
 * voor de afspraak, 50% voor het closen.
 *
 * Bram krijgt wat Marco niet verwerft; Chiara staat vast op 33%.
 *
 * PURE MODULE. Geen database, geen server-only imports: dezelfde berekening
 * draait op de server en in het scherm, en is los te controleren tegen het
 * Excel waaruit dit model komt (MARCO VESTIGINGSPRINCIPE.xlsx). Alle drempels
 * komen uit `VestingInstellingen`; er staat hier geen enkel getal hard.
 *
 * Wijzigt geen echte aandelen. Dit is de berekening, niet de notaris.
 */

import { normaliseerVerzendstatus } from './facturen/status'
import { btwOfStandaard } from './invoices'
import { dagBrussel } from '@/lib/personeel/tijd'

export type ContractStatus = 'actief' | 'voltooid' | 'stopgezet' | 'niet_betaler'
export type Facturatiemodel = 'maandcontract' | 'eenmalig'
export type Contractjaar = 'jaar1' | 'jaar2' | 'jaar3' | 'buiten'
export type Erkenning = 'voorlopig' | 'definitief' | 'uitgesloten' | 'onvolledig'

export const STATUS_LABEL: Record<ContractStatus, string> = {
  actief: 'Actief', voltooid: 'Voltooid', stopgezet: 'Vroegtijdig stopgezet', niet_betaler: 'Niet-betaler',
}
export const ERKENNING_LABEL: Record<Erkenning, string> = {
  voorlopig: 'Voorlopig', definitief: 'Definitief', uitgesloten: 'Uitgesloten', onvolledig: 'Onvolledig',
}
export const JAAR_LABEL: Record<Contractjaar, string> = {
  jaar1: 'Jaar 1', jaar2: 'Jaar 2', jaar3: 'Jaar 3', buiten: 'Buiten periode',
}
export const DIENSTEN = [
  'Social media management', 'Webdesign', 'Websiteverhuur', 'Grafisch ontwerp',
  'E-mailmarketing', 'AI-automatisatie', 'AI-project NextGenSolutions', 'Andere',
] as const

export type VestingInstellingen = {
  max_aandeel_marco: number
  vast_aandeel_chiara: number
  startaandeel_marco: number
  startaandeel_bram: number
  wam_bedrag_per_pct: number
  wam_max_aandeel: number
  regulier_tarief: number
  einde_goedkope_schijf: number
  jaar1_start: string; jaar1_eind: string; jaar1_tarief: number
  jaar2_start: string; jaar2_eind: string; jaar2_tarief: number
  jaar3_start: string; jaar3_eind: string; jaar3_tarief: number
}

export const STANDAARD_INSTELLINGEN: VestingInstellingen = {
  max_aandeel_marco: 0.33, vast_aandeel_chiara: 0.33, startaandeel_marco: 0, startaandeel_bram: 0.67,
  wam_bedrag_per_pct: 5000, wam_max_aandeel: 0.05, regulier_tarief: 5000, einde_goedkope_schijf: 0.10,
  jaar1_start: '2026-08-01', jaar1_eind: '2027-07-31', jaar1_tarief: 10000,
  jaar2_start: '2027-08-01', jaar2_eind: '2028-07-31', jaar2_tarief: 12000,
  jaar3_start: '2028-08-01', jaar3_eind: '2029-07-31', jaar3_tarief: 15000,
}

/** Database-rijen komen als tekst of null binnen; hier worden het getallen. */
export function leesInstellingen(rij: Record<string, unknown> | null | undefined): VestingInstellingen {
  const uit = { ...STANDAARD_INSTELLINGEN }
  if (!rij) return uit
  for (const k of Object.keys(uit) as (keyof VestingInstellingen)[]) {
    const v = rij[k]
    if (v === undefined || v === null || v === '') continue
    if (typeof uit[k] === 'number') (uit as Record<string, unknown>)[k] = Number(v)
    else (uit as Record<string, unknown>)[k] = String(v).slice(0, 10)
  }
  return uit
}

export type Contract = {
  id: string
  nr: string
  klant: string
  ondertekend_op: string
  start_dienst: string | null
  einde_dienst: string | null
  dienst: string | null
  facturatiemodel: Facturatiemodel
  maandbedrag: number | null
  duur_maanden: number | null
  handmatige_totaalwaarde: number | null
  uitgesloten_kosten: number
  status: ContractStatus
  betalingen_op_schema: boolean
  appointment_door_marco: boolean
  closed_door_marco: boolean
  laatste_betaalde_maand: string | null
  reden_stop: string | null
  /**
   * Vroegtijdig stopgezet: wat de klant werkelijk betaalde (€ excl. btw),
   * handmatig ingevuld. Marco's deel = dit bedrag × toerekening, in plaats van
   * de volledige contractwaarde. Leeg = telt voor €0.
   */
  betaald_bij_stop?: number | null
  notitie: string | null
  /** Het contract in de Contractenmodule waar dit op slaat, als het er is. */
  contract_id: string | null
  /** Eigen toerekening in procent (0–100). Leeg = 50% appointment + 50% closing. */
  toerekening_pct?: number | null
  /**
   * Hoe de opdracht binnenkwam (regels commerciële verdeling). Leeg = outbound:
   * afspraak 50% + closing 50%. Inbound NextGenSolutions: Marco closet 50%,
   * Bram closet 25%. Inbound NextGenMedia: 0%.
   */
  lead_soort?: LeadSoort | null
  /**
   * Wat het team aanduidde: 'outbound' of een soort inbound. Leeg = nog niet
   * aangeduid; dan rekent het zoals outbound (afspraak + closing), zoals vroeger.
   */
  herkomst?: Herkomst | null
  /**
   * Klant vroeger gestopt: het bedrag dat effectief meetelt voor Marco, door het
   * team vastgelegd met een beschrijving (`meetellend_uitleg`). Geen rekensom
   * meer: dit bedrag telt zo. Enkel bij status stopgezet.
   */
  meetellend_vast?: number | null
  meetellend_uitleg?: string | null
  /**
   * Opgesplitst per dienst: elk deel van het contract met een eigen rol van
   * Marco. Leeg = niet opgesplitst. Gaat voor op de rest van de verdeling.
   */
  verdeling?: DienstDeel[] | null
  /** Gekoppelde klant uit het klantenbestand (optioneel; `klant` blijft de naam). */
  client_id?: string | null
  /**
   * Directe (doorgerekende) kosten op de facturen van het gekoppelde contract,
   * excl. btw — afgeleid, niet ingevoerd. null = geen koppeling of geen facturen.
   * Telt mee als aftrek, maar nooit bovenop `uitgesloten_kosten`: het hoogste
   * van de twee wordt gebruikt, zodat niets dubbel wordt afgetrokken.
   */
  directe_kosten_facturen?: number | null
  /** Status van de kostengegevens op die facturen (volledig / voorlopig / …). */
  kostenstatus_facturen?: 'volledig' | 'voorlopig' | 'controle_vereist' | 'geen_directe_kosten' | 'ongecontroleerd' | null
  /** Aantal klantfacturen dat aan het contract hangt. */
  facturen_gekoppeld?: number | null
}

export type Frequentie = 'maandelijks' | 'kwartaal' | 'halfjaar' | 'jaarlijks' | 'eenmalig'
export const FREQUENTIES: { key: Frequentie; label: string; maanden: number }[] = [
  { key: 'maandelijks', label: 'Maandelijks', maanden: 1 },
  { key: 'kwartaal', label: 'Per kwartaal', maanden: 3 },
  { key: 'halfjaar', label: 'Per half jaar', maanden: 6 },
  { key: 'jaarlijks', label: 'Jaarlijks', maanden: 12 },
  { key: 'eenmalig', label: 'Eenmalig', maanden: 0 },
]

export type WamRij = {
  id: string; nr: string; klant: string
  /** Gekoppelde klant uit het klantenbestand; nodig om een factuur op naam te zetten. */
  client_id: string | null
  /** Het contract in de Contractenmodule waar deze WAM-klant op slaat (optioneel). */
  contract_id?: string | null
  contractwaarde: number
  /** Wat er al binnen was VÓÓR de facturatie via de app liep (historiek). */
  netto_ontvangen: number
  status: ContractStatus; betalingen_op_schema: boolean; notitie: string | null
  // Het facturatieschema. Leeg = geen schema; dan telt enkel de historiek.
  start_datum: string | null
  contract_maanden: number | null
  bedrag_per_factuur: number | null
  frequentie: Frequentie | null
  btw_pct: number
  omschrijving: string | null
}
export type WamKost = { id: string; datum: string | null; omschrijving: string; bedrag: number }

export type TermijnStatus = 'gepland' | 'gefactureerd' | 'betaald' | 'geannuleerd'
export const TERMIJN_LABEL: Record<TermijnStatus, string> = {
  // 'gepland' heet 'Te factureren', zoals in de Facturen-module.
  gepland: 'Te factureren', gefactureerd: 'Gefactureerd', betaald: 'Betaald', geannuleerd: 'Geannuleerd',
}
export type WamTermijn = {
  id: string; wam_id: string; volgnr: number; periode: string; factuurdatum: string
  bedrag_excl: number; btw_pct: number; status: TermijnStatus; betaald_op: string | null
  invoice_id: string | null; clickup_task_id: string | null; notitie: string | null
}

/**
 * Het facturatieschema van een WAM-klant: welke termijnen horen er te zijn?
 *
 * Maandelijks over 6 maanden = 6 termijnen; per kwartaal over 6 maanden = 2;
 * eenmalig = 1. De factuurdatum is de eerste dag van de periode. Dit is de
 * PROGNOSE; wat er effectief gefactureerd en betaald is staat op de termijnen
 * zelf, zodat een gewijzigd schema nooit een betaalde termijn overschrijft.
 */
export function wamSchema(r: Pick<WamRij, 'start_datum' | 'contract_maanden' | 'bedrag_per_factuur' | 'frequentie' | 'btw_pct'>):
  { volgnr: number; periode: string; factuurdatum: string; bedrag_excl: number; btw_pct: number }[] {
  const start = dag(r.start_datum)
  const bedrag = n(r.bedrag_per_factuur)
  if (!start || !r.frequentie || bedrag <= 0) return []
  const freq = FREQUENTIES.find((f) => f.key === r.frequentie)
  if (!freq) return []
  const maanden = Math.max(0, Math.round(n(r.contract_maanden)))
  const aantal = freq.maanden === 0 ? 1 : (maanden > 0 ? Math.ceil(maanden / freq.maanden) : 0)
  const uit: { volgnr: number; periode: string; factuurdatum: string; bedrag_excl: number; btw_pct: number }[] = []
  for (let i = 0; i < aantal; i++) {
    const d = new Date(start.getFullYear(), start.getMonth() + i * (freq.maanden || 0), 1)
    const periode = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    const dagNr = Math.min(start.getDate(), new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())
    const factuurdatum = `${periode}-${String(dagNr).padStart(2, '0')}`
    uit.push({ volgnr: i + 1, periode, factuurdatum, bedrag_excl: bedrag, btw_pct: btwOfStandaard(r.btw_pct) })
  }
  return uit
}

export type SchemaTermijn = ReturnType<typeof wamSchema>[number]
export type BestaandeTermijn = {
  id: string; volgnr: number; periode: string; factuurdatum: string
  bedrag_excl: number | string; btw_pct: number | string; status: string
  invoice_id: string | null; notitie?: string | null
}
export type TermijnSyncPlan = {
  /** Eerst: losse (extra) termijnen die een nieuwe schemaplaats bezetten, naar achteren schuiven. */
  hernummeren: { id: string; volgnr: number }[]
  /** Geplande schematermijnen die buiten het nieuwe schema vallen. */
  verwijderen: string[]
  /** Geplande schematermijnen die het nieuwe schema volgen. */
  bijwerken: { id: string; periode: string; factuurdatum: string; bedrag_excl: number; btw_pct: number }[]
  /** Nieuwe schemaplaatsen zonder termijn. */
  invoegen: SchemaTermijn[]
}

/** Staat deze termijn nog exact zoals het schema hem maakte (gepland, geen factuur, niets aangepast)? */
function volgtSchema(t: BestaandeTermijn, s: SchemaTermijn | undefined): boolean {
  return !!s && t.status === 'gepland' && !t.invoice_id
    && String(t.periode).slice(0, 7) === s.periode
    && String(t.factuurdatum).slice(0, 10) === s.factuurdatum
    && Math.abs(n(t.bedrag_excl) - s.bedrag_excl) < 0.005
    && Math.abs(n(t.btw_pct) - s.btw_pct) < 0.005
}

/**
 * Wat moet er met de termijnen gebeuren als het facturatieschema van een
 * WAM-klant wijzigt? PURE functie — de route voert het plan enkel uit.
 *
 * Er is geen kolom die een losse (extra) termijn onderscheidt van een
 * schematermijn, dus dat leiden we af uit het OUDE schema (vóór de wijziging):
 *  · een termijn op een plaats van het oude schema die er nog exact zo bij
 *    staat als het schema hem maakte, volgt het schema (bijwerken of, als het
 *    schema korter wordt, verwijderen — tenzij er een notitie op staat);
 *  · een termijn op een schemaplaats die met de hand is aangepast, een factuur
 *    heeft of geannuleerd is, blijft ongemoeid;
 *  · een termijn voorbij het oude schema is een losse extra termijn: die blijft
 *    altijd bestaan. Bezet hij een plaats die het nieuwe (langere) schema nodig
 *    heeft, dan schuift hij naar achteren in plaats van overschreven te worden.
 */
export function planTermijnSync(oudSchema: SchemaTermijn[], nieuwSchema: SchemaTermijn[], bestaand: BestaandeTermijn[]): TermijnSyncPlan {
  const oudPer = new Map(oudSchema.map((s) => [s.volgnr, s]))
  const opSchemaplaats = (t: BestaandeTermijn) => t.volgnr >= 1 && t.volgnr <= oudSchema.length
  const conform = (t: BestaandeTermijn) => opSchemaplaats(t) && volgtSchema(t, oudPer.get(t.volgnr))
  const plan: TermijnSyncPlan = { hernummeren: [], verwijderen: [], bijwerken: [], invoegen: [] }

  const perVolgnr = new Map(bestaand.map((t) => [t.volgnr, t]))
  let vrij = Math.max(nieuwSchema.length, 0, ...bestaand.map((t) => Number(t.volgnr) || 0)) + 1
  for (const t of [...bestaand].sort((a, b) => a.volgnr - b.volgnr)) {
    if (!opSchemaplaats(t) && t.volgnr >= 1 && t.volgnr <= nieuwSchema.length) {
      plan.hernummeren.push({ id: t.id, volgnr: vrij++ })
      perVolgnr.delete(t.volgnr)
    }
  }
  for (const t of bestaand) {
    if (conform(t) && t.volgnr > nieuwSchema.length && !(t.notitie ?? '').trim()) plan.verwijderen.push(t.id)
  }
  for (const s of nieuwSchema) {
    const t = perVolgnr.get(s.volgnr)
    if (!t) { plan.invoegen.push(s); continue }
    if (!conform(t)) continue
    if (!volgtSchema(t, s)) plan.bijwerken.push({ id: t.id, periode: s.periode, factuurdatum: s.factuurdatum, bedrag_excl: s.bedrag_excl, btw_pct: s.btw_pct })
  }
  return plan
}

/**
 * De facturen (termijnen) van een vestingcontract. Elke termijn is één factuur:
 * gepland → gefactureerd → betaald. `in_contract` = hoort bij de contractwaarde;
 * een extra factuur buiten het contract (meerwerk) wordt gelogd maar telt niet
 * mee voor de vesting — die telt op de getekende waarde.
 * Is een factuur uit Facturen gekoppeld (`invoice_id`), dan volgt de status
 * die factuur (betaald in Facturen = betaald hier).
 */
export type ContractTermijn = {
  id: string; contract_id: string; volgnr: number; periode: string; factuurdatum: string
  bedrag_excl: number; btw_pct: number; status: TermijnStatus; betaald_op: string | null
  invoice_id: string | null; in_contract: boolean; notitie: string | null
}
/** Een factuur uit Facturen, zoals de vesting ze nodig heeft. */
export type GekoppeldeFactuur = {
  id: string; referentie: string | null; datum: string | null; maand: string | null
  bedrag_excl: number; betaald: boolean; betaald_op: string | null; geannuleerd: boolean
  /** Al naar de klant verstuurd? Nee = in Facturen nog "Te factureren". Ontbreekt = verstuurd (oude gegevens). */
  verstuurd?: boolean
  /** Het contract in de Contractenmodule waar de factuur aan hangt. */
  contract_id: string | null
}
export type ContractTermijnBerekend = ContractTermijn & {
  /** De status die telt: van de gekoppelde factuur als die er is, anders de eigen. */
  effectief: TermijnStatus
  factuur: GekoppeldeFactuur | null
}

/** Een rij uit `invoices` naar wat de vesting nodig heeft (betaald / geannuleerd afgeleid). */
export function factuurUitRij(r: Record<string, unknown>): GekoppeldeFactuur {
  const incl = Number(r.amount_incl) || 0
  return {
    id: String(r.id), referentie: (r.reference as string | null) ?? null,
    datum: r.invoice_date ? String(r.invoice_date).slice(0, 10) : null,
    maand: r.invoice_month ? String(r.invoice_month).slice(0, 7) : (r.invoice_date ? String(r.invoice_date).slice(0, 7) : null),
    bedrag_excl: Number(r.amount_excl) || 0,
    betaald: r.betaalstatus === 'betaald' || (incl > 0 && (Number(r.betaald_bedrag) || 0) >= incl - 0.005),
    betaald_op: r.betaald_op ? String(r.betaald_op).slice(0, 10) : null,
    geannuleerd: r.status === 'geannuleerd' || !!r.cancelled_at || !!r.credited_at,
    verstuurd: normaliseerVerzendstatus(r.status as string | null) === 'verstuurd',
    contract_id: (r.contract_id as string | null) ?? null,
  }
}

/** Welke status telt voor een termijn? Een gekoppelde factuur gaat voor. */
export function effectieveStatus(t: Pick<ContractTermijn, 'status' | 'invoice_id'>, f: GekoppeldeFactuur | null | undefined): TermijnStatus {
  if (t.status === 'geannuleerd') return 'geannuleerd'
  if (t.invoice_id && f) {
    if (f.geannuleerd) return 'gepland'      // factuur geannuleerd → termijn is weer te factureren
    if (f.betaald) return 'betaald'
    // In Facturen nog "Te factureren" (niet verstuurd) → hier ook te factureren, niet gefactureerd.
    return f.verstuurd === false ? 'gepland' : 'gefactureerd'
  }
  return t.status
}

/**
 * Het facturatieschema van een vestingcontract: maandcontract = één factuur
 * per maand over de duur (vanaf de start van de dienst, anders de
 * ondertekening); eenmalig = één factuur voor de totaalwaarde.
 */
export function contractSchema(c: Pick<Contract, 'facturatiemodel' | 'maandbedrag' | 'duur_maanden' | 'handmatige_totaalwaarde' | 'start_dienst' | 'einde_dienst' | 'ondertekend_op'>): SchemaTermijn[] {
  const start = c.start_dienst || c.ondertekend_op || null
  if (c.facturatiemodel === 'eenmalig') {
    return wamSchema({ start_datum: start, contract_maanden: null, bedrag_per_factuur: c.handmatige_totaalwaarde, frequentie: 'eenmalig', btw_pct: 21 })
  }
  const duur = c.duur_maanden ?? duurUitData(c.start_dienst, c.einde_dienst)
  return wamSchema({ start_datum: start, contract_maanden: duur === null ? null : Math.round(duur), bedrag_per_factuur: c.maandbedrag, frequentie: 'maandelijks', btw_pct: 21 })
}

/**
 * Welke factuur uit Facturen hoort bij welke termijn? Automatisch koppelen op
 * dezelfde maand (en hetzelfde bedrag als er meerdere zijn), enkel voor
 * termijnen zonder factuur en facturen die nog nergens hangen.
 */
export function stelKoppelingenVoor(
  termijnen: Pick<ContractTermijn, 'id' | 'periode' | 'bedrag_excl' | 'invoice_id' | 'status'>[],
  facturen: GekoppeldeFactuur[],
): { termijn_id: string; invoice_id: string }[] {
  const bezet = new Set(termijnen.map((t) => t.invoice_id).filter(Boolean) as string[])
  const uit: { termijn_id: string; invoice_id: string }[] = []
  for (const t of [...termijnen].sort((a, b) => a.periode.localeCompare(b.periode))) {
    if (t.invoice_id || t.status === 'geannuleerd') continue
    const kandidaten = facturen.filter((f) => !f.geannuleerd && !bezet.has(f.id) && (f.maand ?? f.datum?.slice(0, 7)) === t.periode)
    const keuze = kandidaten.find((f) => Math.abs(f.bedrag_excl - n(t.bedrag_excl)) < 0.005) ?? (kandidaten.length === 1 ? kandidaten[0] : undefined)
    if (keuze) { bezet.add(keuze.id); uit.push({ termijn_id: t.id, invoice_id: keuze.id }) }
  }
  // Tweede ronde: wat nog overblijft, op exact hetzelfde bedrag (bv. een
  // eenmalig project dat in een andere maand gefactureerd werd dan getekend).
  const gekoppeld = new Set(uit.map((u) => u.termijn_id))
  for (const t of [...termijnen].sort((a, b) => a.periode.localeCompare(b.periode))) {
    if (t.invoice_id || t.status === 'geannuleerd' || gekoppeld.has(t.id)) continue
    const keuze = facturen
      .filter((f) => !f.geannuleerd && !bezet.has(f.id) && Math.abs(f.bedrag_excl - n(t.bedrag_excl)) < 0.005)
      .sort((a, b) => (a.datum ?? '').localeCompare(b.datum ?? ''))[0]
    if (keuze) { bezet.add(keuze.id); uit.push({ termijn_id: t.id, invoice_id: keuze.id }) }
  }
  return uit
}

const n = (v: unknown): number => { const x = Number(v); return Number.isFinite(x) ? x : 0 }
const dag =(s: string | null | undefined): Date | null => {
  if (!s) return null
  const d = new Date(String(s).slice(0, 10) + 'T00:00:00')
  return Number.isFinite(d.getTime()) ? d : null
}

// ── Contractjaar en tarief ───────────────────────────────────────────────────

/**
 * In welk contractjaar valt een ondertekening? Grenzen zijn inclusief.
 * Getekend vóór de start van jaar 1 telt mee als jaar 1 (afspraak: de eerste
 * contracten van vóór de officiële start horen erbij). Na het einde van jaar 3
 * = buiten de periode.
 */
export function contractjaar(ondertekendOp: string, i: VestingInstellingen): Contractjaar {
  const d = dag(ondertekendOp)
  if (!d) return 'buiten'
  const t = d.getTime()
  const in_ = (a: string, b: string) => { const x = dag(a), y = dag(b); return !!x && !!y && t >= x.getTime() && t <= y.getTime() }
  const start1 = dag(i.jaar1_start)
  if (start1 && t < start1.getTime()) return 'jaar1'
  if (in_(i.jaar1_start, i.jaar1_eind)) return 'jaar1'
  if (in_(i.jaar2_start, i.jaar2_eind)) return 'jaar2'
  if (in_(i.jaar3_start, i.jaar3_eind)) return 'jaar3'
  return 'buiten'
}

/** € omzet per 1% boven de goedkope schijf, voor dit contractjaar. */
export function jaartarief(jaar: Contractjaar, i: VestingInstellingen): number | null {
  if (jaar === 'jaar1') return i.jaar1_tarief
  if (jaar === 'jaar2') return i.jaar2_tarief
  if (jaar === 'jaar3') return i.jaar3_tarief
  return null
}

// ── Eén contract ─────────────────────────────────────────────────────────────

export type ContractBerekend = Contract & {
  jaar: Contractjaar
  tarief: number | null
  /** Duur in maanden: ingevoerd, anders afgeleid uit start en einde. */
  duur: number | null
  /** Totale contractwaarde: maandbedrag × duur, of de handmatige waarde. */
  totaal: number | null
  /** Totaal min de kostenaftrek, nooit negatief. */
  netto: number | null
  /** Wat er effectief afgetrokken is: het hoogste van `uitgesloten_kosten` en de directe kosten uit facturen. */
  kostenAftrek: number
  /** Waarschuwing over de kostengegevens (voorlopig, conflict handmatig ↔ facturen, definitief met onvolledige kosten). */
  kostenWaarschuwing: string | null
  /** Marco's aandeel in het binnenhalen: 0 / 0,5 / 1. */
  factor: number
  /** Wat er in de aandelenpot telt: netto × factor, of €0. */
  meetellend: number
  /**
   * Algemene kosten (bv. de afsluiting van WAM) die WAM niet kon dragen, gaan
   * van de contracten af, vanaf het eerste contract. Dit deel ervan valt op dit contract.
   */
  algemeneKostenAftrek: number
  /** Wat er na die aftrek in de aandelen telt: `meetellend − algemeneKostenAftrek`. */
  teltVoorAandeel: number
  /** Gekoppeld aan een contract dat de klant nog niet tekende: telt pas mee na ondertekening. */
  wachtOpKlant: boolean
  erkenning: Erkenning
  /** Som van `meetellend` van alle eerdere contracten (chronologisch). */
  cumulatiefVoor: number
  /** Deel dat nog tegen het reguliere tarief gaat. */
  goedkopeSchijf: number
  /** Deel dat tegen het jaartarief gaat. */
  jaarschijf: number
  /** Verworven aandeel uit dit contract, als fractie (0,0123 = 1,23%). */
  ruweVesting: number
  /** Bij stop: aantal betaalde maanden, uit de laatste betaalde maand. */
  betaaldeMaanden: number | null
  /** Bij stop: wat er werkelijk ontvangen is vóór de stop. */
  ontvangenVoorStop: number | null
  /** Bij stop of niet-betaler: wat er van de contractwaarde wegvalt. */
  uitgevallen: number
  /** Vroegtijdig stopgezet mét betaald bedrag: Marco's deel telt op dat bedrag, niet op de contractwaarde. */
  opBetaaldBedrag: boolean
  /** Klant vroeger gestopt met een vastgelegd meetellend bedrag: dat bedrag telt zo. */
  opVastBedrag: boolean
  /** Loopt nog (niet gestopt, geen niet-betaler): contractwaarde die nog moet binnenkomen. */
  nogBinnen: number
  /** De facturen (termijnen) van dit contract, met de status die telt. */
  termijnen: ContractTermijnBerekend[]
  /** Som van de termijnen die in het contract staan (niet geannuleerd). */
  inContract: number
  /** In-contract termijnen met een factuur (gefactureerd of betaald). */
  gefactureerd: number
  /** In-contract termijnen die betaald zijn. */
  betaald: number
  /** Gefactureerd maar nog niet betaald. */
  openstaand: number
  /** Contractwaarde die nog gefactureerd moet worden. */
  nogTeFactureren: number
  /** Extra facturen buiten het contract (gelogd, tellen niet mee). */
  extraGefactureerd: number
  /** Is alles uit het contract betaald? */
  volledigBetaald: boolean
  /** Termijnen in contract ≠ contractwaarde (bv. na splitsen of een tikfout). */
  termijnVerschil: number | null
}

/** Maanden tussen twee data, afgerond op één cijfer — 30,4375 dagen per maand zoals in het Excel. */
export function duurUitData(start: string | null, einde: string | null): number | null {
  const s = dag(start), e = dag(einde)
  if (!s || !e) return null
  return Math.round(((e.getTime() - s.getTime()) / 86_400_000 / 30.4375) * 10) / 10
}

export function totaalwaarde(c: Pick<Contract, 'facturatiemodel' | 'maandbedrag' | 'duur_maanden' | 'handmatige_totaalwaarde' | 'start_dienst' | 'einde_dienst'>): number | null {
  if (c.facturatiemodel === 'maandcontract') {
    const duur = c.duur_maanden ?? duurUitData(c.start_dienst, c.einde_dienst)
    if (c.maandbedrag === null || c.maandbedrag === undefined || duur === null) return null
    return n(c.maandbedrag) * duur
  }
  return c.handmatige_totaalwaarde === null || c.handmatige_totaalwaarde === undefined ? null : n(c.handmatige_totaalwaarde)
}

/**
 * Inbound: hoe de opdracht binnenkwam, met het deel van Marco (regels
 * commerciële verdeling, 15 nov 2026). Outbound staat hier niet bij: dat is
 * leeg, en dan telt afspraak 50% + closing 50%.
 */
export type LeadSoort = 'inbound_ngs_marco' | 'inbound_ngs_bram' | 'inbound_ngm'
export const LEAD_SOORTEN: { key: LeadSoort; label: string; kort: string; pct: number }[] = [
  { key: 'inbound_ngs_marco', label: 'Inbound NextGenSolutions, Marco closet', kort: 'inbound NextGenSolutions, Marco closet', pct: 50 },
  { key: 'inbound_ngs_bram', label: 'Inbound NextGenSolutions, Bram closet', kort: 'inbound NextGenSolutions, Bram closet', pct: 25 },
  { key: 'inbound_ngm', label: 'Inbound NextGenMedia', kort: 'inbound NextGenMedia', pct: 0 },
]
/**
 * Wat er aangeduid is: outbound of een soort inbound. Opgeslagen in
 * `vesting_contracten.lead_soort`; leeg = nog niet aangeduid (rekent als outbound).
 * 'outbound' komt nooit in de getekende tekst: afspraak en closing staan daar al.
 */
export type Herkomst = 'outbound' | LeadSoort
export function herkomstVan(v: unknown): Herkomst | null {
  return v === 'outbound' ? 'outbound' : leadSoortVan(v)
}
export function leadSoortVan(v: unknown): LeadSoort | null {
  return LEAD_SOORTEN.some((l) => l.key === v) ? v as LeadSoort : null
}
export const leadInfo = (v: unknown) => LEAD_SOORTEN.find((l) => l.key === v) ?? null

/** Afgeleid uit appointment/closing: 50% + 50%. */
export function standaardToerekening(c: Pick<Contract, 'appointment_door_marco' | 'closed_door_marco'>): number {
  return Math.min(1, (c.appointment_door_marco ? 0.5 : 0) + (c.closed_door_marco ? 0.5 : 0))
}
/**
 * Eén contract, meerdere diensten (14 dec 2026): per dienst het bedrag en wat
 * Marco deed (afspraak 50% + closing 50%) of een eigen percentage. Bv. sociale
 * media € 11.748 met enkel de afspraak (50%) en advertenties € 8.400 met
 * afspraak en closing (100%).
 */
export type DienstDeel = {
  dienst: string
  /** Het deel van de contractwaarde voor deze dienst, excl. btw. */
  bedrag: number
  afspraak: boolean
  closing: boolean
  /** Eigen percentage (0–100) voor deze dienst; leeg = afspraak + closing. */
  pct: number | null
}
export const MAX_DIENST_DELEN = 12
/** Voorstellen voor de naam van een dienst (vrij te typen). */
export const DIENST_VOORSTELLEN = [
  'Social media management', 'Advertising', 'Webdesign', 'Websiteverhuur', 'Hosting en onderhoud', 'Grafisch ontwerp',
  'Foto en video', 'E-mailmarketing', 'SEO', 'Consultancy', 'AI-automatisatie', 'AI-project NextGenSolutions',
] as const

/** Het deel van Marco voor één dienst, als fractie. */
export function dienstFactor(d: Pick<DienstDeel, 'afspraak' | 'closing' | 'pct'>): number {
  if (d.pct !== null && d.pct !== undefined && Number.isFinite(Number(d.pct))) return Math.max(0, Math.min(1, Number(d.pct) / 100))
  return standaardToerekening({ appointment_door_marco: d.afspraak, closed_door_marco: d.closing })
}

/**
 * Het deel van Marco voor het hele contract als het opgesplitst is: het
 * gewogen gemiddelde (Σ bedrag × deel ÷ Σ bedrag). Kosten gaan dus naar rato
 * van de diensten af. null = niet opgesplitst (of samen € 0).
 */
export function verdelingFactor(verdeling: DienstDeel[] | null | undefined): number | null {
  if (!verdeling?.length) return null
  const som = verdeling.reduce((s, d) => s + Math.max(0, n(d.bedrag)), 0)
  if (!(som > 0)) return null
  return verdeling.reduce((s, d) => s + Math.max(0, n(d.bedrag)) * dienstFactor(d), 0) / som
}

/** Wat Marco van de diensten samen krijgt, in euro (voor de contractwaarde, vóór kosten). */
export const verdelingVoorMarco = (verdeling: DienstDeel[]): number =>
  verdeling.reduce((s, d) => s + Math.max(0, n(d.bedrag)) * dienstFactor(d), 0)

/**
 * Een opsplitsing nakijken (uit de databank of uit een verzoek). Lege rijen
 * vallen weg; leeg of samen € 0 = niet opgesplitst (null). Een fout geeft een
 * zin terug die het scherm kan tonen.
 */
export function controleerVerdeling(v: unknown): { verdeling: DienstDeel[] | null; fout?: string } {
  if (v === null || v === undefined || v === '') return { verdeling: null }
  if (!Array.isArray(v)) return { verdeling: null, fout: 'Ongeldige opsplitsing.' }
  const uit: DienstDeel[] = []
  for (const r of v) {
    if (!r || typeof r !== 'object') return { verdeling: null, fout: 'Ongeldige opsplitsing.' }
    const o = r as Record<string, unknown>
    const dienst = String(o.dienst ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)
    const bedragRuw = o.bedrag === null || o.bedrag === undefined || o.bedrag === '' ? null : Number(String(o.bedrag).replace(',', '.'))
    if (!dienst && (bedragRuw === null || bedragRuw === 0)) continue
    if (!dienst) return { verdeling: null, fout: 'Geef elke dienst een naam.' }
    if (bedragRuw === null || !Number.isFinite(bedragRuw) || bedragRuw < 0) return { verdeling: null, fout: `Geef een bedrag voor ${dienst}.` }
    if (bedragRuw > 10_000_000) return { verdeling: null, fout: `Het bedrag voor ${dienst} is te groot.` }
    const pctRuw = o.pct === null || o.pct === undefined || o.pct === '' ? null : Number(String(o.pct).replace(',', '.'))
    if (pctRuw !== null && (!Number.isFinite(pctRuw) || pctRuw < 0 || pctRuw > 100)) return { verdeling: null, fout: `Het percentage voor ${dienst} ligt tussen 0 en 100.` }
    uit.push({
      dienst, bedrag: Math.round(bedragRuw * 100) / 100,
      afspraak: o.afspraak === true, closing: o.closing === true,
      pct: pctRuw === null ? null : Math.round(pctRuw * 100) / 100,
    })
  }
  if (uit.length > MAX_DIENST_DELEN) return { verdeling: null, fout: `Hoogstens ${MAX_DIENST_DELEN} diensten.` }
  if (!uit.length || !(uit.reduce((s, d) => s + d.bedrag, 0) > 0)) return { verdeling: null }
  return { verdeling: uit }
}

/** Uit de databank: wat niet klopt, telt als niet opgesplitst. */
export const leesVerdeling = (v: unknown): DienstDeel[] | null => { const r = controleerVerdeling(v); return r.fout ? null : r.verdeling }

/**
 * De toerekening van één contract: opgesplitst per dienst als dat zo is,
 * anders het eigen percentage als dat ingevuld is, anders de soort lead
 * (inbound NextGenSolutions: Marco 50%, Bram 25%; inbound NextGenMedia 0%),
 * anders outbound: 50% afspraak + 50% closing.
 */
export function toerekeningsfactor(c: Pick<Contract, 'appointment_door_marco' | 'closed_door_marco'> & { toerekening_pct?: number | null; lead_soort?: LeadSoort | string | null; verdeling?: DienstDeel[] | null }): number {
  const perDienst = verdelingFactor(c.verdeling)
  if (perDienst !== null) return perDienst
  const eigen = c.toerekening_pct
  if (eigen !== null && eigen !== undefined && Number.isFinite(Number(eigen))) return Math.max(0, Math.min(1, Number(eigen) / 100))
  const lead = leadInfo(c.lead_soort)
  if (lead) return lead.pct / 100
  return standaardToerekening(c)
}

type StatusVelden = Pick<Contract, 'status' | 'betalingen_op_schema'> & { betaald_bij_stop?: number | null; meetellend_vast?: number | null }

/** Klant vroeger gestopt met een vastgelegd meetellend bedrag? Dan telt dat bedrag zo, zonder rekensom. */
export function vastBedragVan(c: { status: ContractStatus; meetellend_vast?: number | null }): number | null {
  if (c.status !== 'stopgezet') return null
  const v = c.meetellend_vast
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return null
  return Math.max(0, Number(v))
}

/** Vroegtijdig stopgezet en het werkelijk betaalde bedrag is ingevuld? Dan telt dat bedrag (× toerekening). */
export function stopMetBetaling(c: { status: ContractStatus; betaald_bij_stop?: number | null }): boolean {
  return c.status === 'stopgezet' && c.betaald_bij_stop !== null && c.betaald_bij_stop !== undefined && Number.isFinite(Number(c.betaald_bij_stop))
}

/**
 * Telt dit contract mee? Nee bij niet-betaler, betalingen niet op schema of
 * buiten de periode. Vroegtijdig stopgezet telt enkel mee als het betaalde
 * bedrag ingevuld is; "betalingen op schema" speelt dan geen rol meer.
 */
export function isUitgesloten(c: StatusVelden, jaar: Contractjaar): boolean {
  if (jaar === 'buiten') return true
  if (vastBedragVan(c) !== null || stopMetBetaling(c)) return false
  return c.status === 'stopgezet' || c.status === 'niet_betaler' || !c.betalingen_op_schema
}

export function erkenningVan(c: StatusVelden, jaar: Contractjaar, volledigBetaald = false): Erkenning {
  if (isUitgesloten(c, jaar)) return 'uitgesloten'
  // Gestopt met een vastgelegd bedrag: er komt niets meer bij, dus definitief.
  if (vastBedragVan(c) !== null || stopMetBetaling(c)) return 'definitief'
  // Definitief zodra het contract voltooid is óf alles uit het contract betaald is.
  if (c.status === 'voltooid' || volledigBetaald) return 'definitief'
  if (c.status === 'actief') return 'voorlopig'
  return 'onvolledig'
}

/** Betaalde maanden bij een stop: van startmaand t.e.m. laatste betaalde maand. */
export function betaaldeMaanden(start: string | null, laatsteBetaald: string | null): number | null {
  const s = dag(start), l = dag(laatsteBetaald)
  if (!s || !l) return null
  return Math.max(0, (l.getFullYear() - s.getFullYear()) * 12 + l.getMonth() - s.getMonth() + 1)
}

// ── De WAM-portefeuille ──────────────────────────────────────────────────────

export type WamRijBerekend = WamRij & {
  meetellend: number
  erkenning: Erkenning
  termijnen: WamTermijn[]
  /** Historiek + alle geplande/gefactureerde/betaalde termijnen. */
  prognose: number
  /** Termijnen waarvoor een factuur bestaat (gefactureerd of betaald). */
  gefactureerd: number
  /** Betaalde termijnen. */
  betaald: number
  /** Historiek + betaald: wat er effectief binnen is. Dít telt voor de vesting. */
  ontvangen: number
  /** Gefactureerd maar nog niet betaald. */
  openstaand: number
  /** Stopgezet of niet-betaler: wat er van de klant nooit meer binnenkomt. */
  uitgevallen: number
  /** Loopt nog: geplande en openstaande termijnen die nog moeten binnenkomen. */
  nogBinnen: number
}

export type WamBerekend = {
  rijen: WamRijBerekend[]
  /** Som van `ontvangen` over alle klanten (historiek + betaald). */
  nettoOntvangen: number
  prognose: number
  gefactureerd: number
  betaald: number
  openstaand: number
  /** Som van `nogBinnen`: geld van lopende klanten dat nog moet binnenkomen. */
  nogBinnen: number
  kosten: number
  /** Netto ontvangen min kosten, nooit negatief. */
  nettoMeetellend: number
  /** Aandeel op basis van alles wat ontvangen is (fractie). */
  voorlopig: number
  /** Aandeel op basis van enkel voltooide klanten (fractie). */
  definitief: number
  /** Hoeveel € netto tot de volgende hele procent; null bij het maximum. */
  volgendeDrempel: number | null
}

export function berekenWam(rijen: WamRij[], kosten: WamKost[], i: VestingInstellingen, termijnen: WamTermijn[] = []): WamBerekend {
  const uitgewerkt: WamRijBerekend[] = rijen.map((r) => {
    const eigen = termijnen.filter((t) => t.wam_id === r.id).sort((a, b) => a.volgnr - b.volgnr)
    const som = (f: (t: WamTermijn) => boolean) => eigen.filter(f).reduce((s, t) => s + n(t.bedrag_excl), 0)
    const gefactureerd = som((t) => t.status === 'gefactureerd' || t.status === 'betaald')
    const betaald = som((t) => t.status === 'betaald')
    const historiek = n(r.netto_ontvangen)
    const prognose = historiek + som((t) => t.status !== 'geannuleerd')
    // Wat er effectief binnen is: de historiek van vóór de app, plus wat via
    // de termijnen als betaald is aangeduid. Alleen dít telt voor het aandeel.
    const ontvangen = historiek + betaald
    // Stopgezet of niet-betaler: €0, hoeveel er ook binnenkwam.
    const uit = r.status === 'stopgezet' || r.status === 'niet_betaler' || !r.betalingen_op_schema
    // Wat er nog niet binnen is, is enkel "uitgevallen" als de klant stopte of niet
    // betaalt. Bij een lopende klant zijn het gewoon facturen die nog moeten komen.
    const gestopt = r.status === 'stopgezet' || r.status === 'niet_betaler'
    const nogNietBinnen = Math.max(0, (prognose > 0 ? prognose : n(r.contractwaarde)) - ontvangen)
    return {
      ...r, termijnen: eigen, prognose, gefactureerd, betaald, ontvangen,
      openstaand: Math.max(0, gefactureerd - betaald),
      uitgevallen: gestopt ? nogNietBinnen : 0,
      nogBinnen: gestopt ? 0 : nogNietBinnen,
      meetellend: uit ? 0 : ontvangen, erkenning: erkenningVan(r, 'jaar1'),
    }
  })
  const nettoOntvangen = uitgewerkt.reduce((s, r) => s + r.ontvangen, 0)
  const kostenTotaal = kosten.reduce((s, k) => s + n(k.bedrag), 0)
  const nettoMeetellend = Math.max(0, uitgewerkt.reduce((s, r) => s + r.meetellend, 0) - kostenTotaal)
  // Eerst op de cent: een som van precies 5.000 kan als 4.999,999… uit de optelling komen.
  const heel = (bedrag: number) => Math.min(i.wam_max_aandeel, Math.floor(Math.round(bedrag * 100) / 100 / i.wam_bedrag_per_pct + 1e-9) / 100)
  const voorlopig = heel(nettoMeetellend)
  const voltooid = uitgewerkt.filter((r) => r.status === 'voltooid').reduce((s, r) => s + r.meetellend, 0)
  const definitief = heel(Math.max(0, voltooid - kostenTotaal))
  const volgendeDrempel = voorlopig >= i.wam_max_aandeel ? null : (Math.round(voorlopig * 100) + 1) * i.wam_bedrag_per_pct
  return {
    rijen: uitgewerkt, nettoOntvangen,
    prognose: uitgewerkt.reduce((s, r) => s + r.prognose, 0),
    gefactureerd: uitgewerkt.reduce((s, r) => s + r.gefactureerd, 0),
    betaald: uitgewerkt.reduce((s, r) => s + r.betaald, 0),
    openstaand: uitgewerkt.reduce((s, r) => s + r.openstaand, 0),
    nogBinnen: uitgewerkt.reduce((s, r) => s + r.nogBinnen, 0),
    kosten: kostenTotaal, nettoMeetellend, voorlopig, definitief, volgendeDrempel,
  }
}

// ── Alles samen ──────────────────────────────────────────────────────────────

export type JaarOverzicht = {
  jaar: Contractjaar
  label: string
  periode: { van: string; tot: string } | null
  tarief: number | null
  meetellend: number
  ruweVesting: number
  aantal: number
}

export type VestingOverzicht = {
  instellingen: VestingInstellingen
  contracten: ContractBerekend[]
  wam: WamBerekend
  /** WAM netto + alle meetellende contractwaarde. */
  meetellendeWaarde: number
  /** Marco's aandeel nu, als fractie, op hele procenten afgekapt. */
  marcoVoorlopig: number
  /** Marco's aandeel op basis van enkel definitieve contracten. */
  marcoDefinitief: number
  bram: number
  chiara: number
  /**
   * Algemene kosten (afsluiting WAM e.d.) gaan van Marco's totaal af: eerst van
   * wat WAM opbracht, wat overblijft van de contracten.
   */
  algemeneKosten: { totaal: number; vanWam: number; vanContracten: number; nietGedekt: number }
  /** Contractwaarde die wegviel door stop, niet-betaling of WAM-kosten. Nooit geld dat nog moet komen. */
  uitgevallenWaarde: number
  /** Geld van lopende klanten dat nog moet binnenkomen (geplande en openstaande facturen). */
  nogBinnen: { totaal: number; wam: number; contracten: number }
  perJaar: JaarOverzicht[]
  /** Hoeveel € meetellende waarde nog tot de volgende hele procent. */
  volgendeProcent: { nodig: number; tarief: number } | null
  /** Contracten samen: getekend vs effectief gefactureerd en betaald. */
  contractTotalen: {
    /** Getekende contractwaarde (100%) van de contracten die meetellen; bij een stop het betaalde bedrag. */
    getekend: number
    /** Waar Marco recht op heeft: netto × toerekening (= meetellend). */
    marcoRecht: number
    gefactureerd: number
    betaald: number
    openstaand: number
    nogTeFactureren: number
    extraGefactureerd: number
  }
}

/**
 * Het hele model doorrekenen.
 *
 * De contracten worden hier CHRONOLOGISCH op ondertekeningsdatum verwerkt,
 * ongeacht de volgorde waarin ze zijn ingevoerd. Dat moet, want de goedkope
 * schijf wordt in volgorde opgebruikt: het eerste contract krijgt het
 * reguliere tarief, wat er daarna komt schuift op naar het jaartarief. In het
 * Excel hing dat af van de rijvolgorde — hier niet meer.
 */
export function berekenVesting(
  contractRijen: Contract[], wamRijen: WamRij[], wamKosten: WamKost[], i: VestingInstellingen,
  wamTermijnen: WamTermijn[] = [], contractTermijnen: ContractTermijn[] = [], facturen: GekoppeldeFactuur[] = [],
): VestingOverzicht {
  const wam = berekenWam(wamRijen, wamKosten, i, wamTermijnen)
  const factuurPerId = new Map(facturen.map((f) => [f.id, f]))

  /**
   * De goedkope schijf loopt tot een TOTAAL aandeel van 10%, WAM inbegrepen.
   * Wat WAM al opleverde, gaat er dus af. (Het Excel verwees hier naar een
   * lege cel en rekende daardoor altijd met de volle 10%; de bedoeling staat
   * in de instellingen: "regulier tarief tot totaal 10%".)
   */
  const goedkoopBudget = Math.max(0, (i.einde_goedkope_schijf - wam.voorlopig) * 100 * i.regulier_tarief)

  // Nog niet door de klant getekend (geen datum) komt achteraan.
  const sorteerDatum = (c: Contract) => c.ondertekend_op || '9999-12-31'
  const gesorteerd = [...contractRijen].sort((a, b) =>
    sorteerDatum(a).localeCompare(sorteerDatum(b)) || a.nr.localeCompare(b.nr, 'nl', { numeric: true }))

  // Algemene kosten die WAM niet draagt (WAM bracht minder op dan de kosten),
  // gaan van de contracten af, vanaf het eerste contract.
  const wamBruto = wam.rijen.reduce((s, r) => s + r.meetellend, 0)
  const kostenVanWam = Math.min(wam.kosten, wamBruto)
  let restKosten = Math.max(0, wam.kosten - wamBruto)

  let cumulatief = 0
  const contracten: ContractBerekend[] = gesorteerd.map((c) => {
    const jaar = contractjaar(c.ondertekend_op, i)
    const tarief = jaartarief(jaar, i)
    const duur = c.duur_maanden ?? duurUitData(c.start_dienst, c.einde_dienst)
    const totaal = totaalwaarde(c)
    // Kostenaftrek: het handmatige veld óf de directe kosten uit de facturen van
    // het gekoppelde contract — het hoogste van de twee, nooit de som.
    const uitFacturen = c.directe_kosten_facturen ?? null
    const handmatig = n(c.uitgesloten_kosten)
    const kostenAftrek = Math.max(handmatig, uitFacturen ?? 0)
    const netto = totaal === null ? null : Math.max(0, totaal - kostenAftrek)
    const waarschuwingen: string[] = []
    if (uitFacturen !== null && handmatig > 0 && Math.abs(uitFacturen - handmatig) > 0.005) waarschuwingen.push(`handmatig ${Math.round(handmatig)} ≠ uit facturen ${Math.round(uitFacturen)}; het hoogste telt`)
    const ks = c.kostenstatus_facturen ?? null
    // "Nog niet gecontroleerd" tonen we hier niet: dat stond bij bijna elk contract en zei niets.
    if (ks === 'voorlopig' || ks === 'controle_vereist') {
      waarschuwingen.push(c.status === 'voltooid' ? `definitief met onvolledige kosten (${ks === 'voorlopig' ? 'voorlopig' : 'controle vereist'})` : `kosten op facturen ${ks === 'voorlopig' ? 'voorlopig' : 'onder controle'}`)
    }
    const kostenWaarschuwing = waarschuwingen.length ? waarschuwingen.join(' · ') : null
    const factor = toerekeningsfactor(c)

    // De facturen van dit contract en wat er al gefactureerd/betaald is.
    const termijnen: ContractTermijnBerekend[] = contractTermijnen
      .filter((t) => t.contract_id === c.id)
      .sort((a, b) => a.volgnr - b.volgnr)
      .map((t) => { const f = t.invoice_id ? factuurPerId.get(t.invoice_id) ?? null : null; return { ...t, factuur: f, effectief: effectieveStatus(t, f) } })
    const somT = (f: (t: ContractTermijnBerekend) => boolean) => termijnen.filter(f).reduce((s, t) => s + n(t.bedrag_excl), 0)
    const inC = (t: ContractTermijnBerekend) => t.in_contract && t.effectief !== 'geannuleerd'
    const inContract = somT(inC)
    const gefactureerd = somT((t) => inC(t) && (t.effectief === 'gefactureerd' || t.effectief === 'betaald'))
    const betaald = somT((t) => inC(t) && t.effectief === 'betaald')
    const extraGefactureerd = somT((t) => !t.in_contract && t.effectief !== 'geannuleerd' && t.effectief !== 'gepland')
    const inContractTermijnen = termijnen.filter(inC)
    const volledigBetaald = inContractTermijnen.length > 0 && inContractTermijnen.every((t) => t.effectief === 'betaald')
      && (totaal === null || betaald >= totaal - 0.01)
    const termijnVerschil = totaal !== null && inContractTermijnen.length > 0 && Math.abs(inContract - totaal) >= 0.01 ? inContract - totaal : null

    const erkenning = erkenningVan(c, jaar, volledigBetaald)
    // Vroegtijdig stopgezet: werkelijk betaald bedrag × toerekening (bv. €3.000 × 50% = €1.500).
    // Klant vroeger gestopt met een vastgelegd bedrag: dat bedrag telt zo.
    const vast = vastBedragVan(c)
    const opVastBedrag = vast !== null
    const betaaldBijStop = stopMetBetaling(c) ? Math.max(0, n(c.betaald_bij_stop)) : null
    const opBetaaldBedrag = !opVastBedrag && betaaldBijStop !== null
    const meetellend = erkenning === 'uitgesloten' ? 0
      : vast !== null ? vast
      : betaaldBijStop !== null ? betaaldBijStop * factor
      : netto === null ? 0 : netto * factor

    const algemeneKostenAftrek = Math.min(meetellend, restKosten)
    restKosten -= algemeneKostenAftrek
    const teltVoorAandeel = meetellend - algemeneKostenAftrek
    const goedkopeSchijf = Math.min(teltVoorAandeel, Math.max(0, goedkoopBudget - cumulatief))
    const jaarschijf = Math.max(0, teltVoorAandeel - goedkopeSchijf)
    const ruweVesting = goedkopeSchijf / i.regulier_tarief / 100 + (tarief ? jaarschijf / tarief / 100 : 0)

    const maanden = betaaldeMaanden(c.start_dienst, c.laatste_betaalde_maand)
    const ontvangenVoorStop = maanden === null || totaal === null ? null
      : c.facturatiemodel === 'maandcontract' && c.maandbedrag !== null ? Math.min(totaal, maanden * n(c.maandbedrag))
      : null
    // Uitgevallen = wat de klant nooit betaalde van een gestopt of niet-betaald
    // contract. Zonder stopinfo: de hele contractwaarde.
    const gestopt = c.status === 'stopgezet' || c.status === 'niet_betaler'
    const uitgevallen = gestopt && totaal !== null
      ? Math.max(0, totaal - (betaaldBijStop ?? ontvangenVoorStop ?? vast ?? 0)) : 0
    // Lopend contract: wat er van de contractwaarde nog niet betaald is, komt nog binnen.
    const nogBinnen = gestopt ? 0 : Math.max(0, (totaal ?? inContract) - betaald)

    const uit: ContractBerekend = {
      ...c, jaar, tarief, duur, totaal, netto, kostenAftrek, kostenWaarschuwing, factor, meetellend, erkenning,
      algemeneKostenAftrek, teltVoorAandeel, wachtOpKlant: !c.ondertekend_op,
      cumulatiefVoor: cumulatief, goedkopeSchijf, jaarschijf, ruweVesting,
      betaaldeMaanden: maanden, ontvangenVoorStop, uitgevallen, opBetaaldBedrag, opVastBedrag, nogBinnen,
      termijnen, inContract, gefactureerd, betaald, openstaand: Math.max(0, gefactureerd - betaald),
      // Vroegtijdig stopgezet: er wordt niets meer gefactureerd.
      nogTeFactureren: c.status === 'stopgezet' ? 0 : Math.max(0, (totaal ?? inContract) - gefactureerd), extraGefactureerd, volledigBetaald, termijnVerschil,
    }
    cumulatief += teltVoorAandeel
    return uit
  })

  // Hele procenten, afgekapt: 2,45% is 2%. Zo staat het in de overeenkomst.
  const afkap = (fractie: number) => Math.floor(fractie * 100 + 1e-9) / 100
  const somVesting = contracten.reduce((s, c) => s + c.ruweVesting, 0)
  const somDefinitief = contracten.filter((c) => c.erkenning === 'definitief').reduce((s, c) => s + c.ruweVesting, 0)
  const marcoVoorlopig = Math.min(i.max_aandeel_marco, wam.voorlopig + afkap(somVesting))
  const marcoDefinitief = Math.min(i.max_aandeel_marco, wam.definitief + afkap(somDefinitief))

  const meetellendeWaarde = wam.nettoMeetellend + contracten.reduce((s, c) => s + c.teltVoorAandeel, 0)
  const kostenVanContracten = contracten.reduce((s, c) => s + c.algemeneKostenAftrek, 0)
  const algemeneKosten = { totaal: wam.kosten, vanWam: kostenVanWam, vanContracten: kostenVanContracten, nietGedekt: Math.max(0, restKosten) }
  // Uitgevallen = enkel stopgezet, niet-betaler en WAM-kosten. Wat een lopende klant
  // nog moet betalen, staat apart onder nogBinnen.
  const uitgevallenWaarde = contracten.reduce((s, c) => s + c.uitgevallen, 0)
    + wam.kosten
    + wam.rijen.reduce((s, r) => s + r.uitgevallen, 0)
  const nogBinnenContracten = contracten.reduce((s, c) => s + c.nogBinnen, 0)
  const nogBinnen = { totaal: wam.nogBinnen + nogBinnenContracten, wam: wam.nogBinnen, contracten: nogBinnenContracten }

  const perJaar: JaarOverzicht[] = (['jaar1', 'jaar2', 'jaar3'] as const).map((jaar) => {
    const van = contracten.filter((c) => c.jaar === jaar)
    const periode = jaar === 'jaar1' ? { van: i.jaar1_start, tot: i.jaar1_eind }
      : jaar === 'jaar2' ? { van: i.jaar2_start, tot: i.jaar2_eind }
      : { van: i.jaar3_start, tot: i.jaar3_eind }
    return {
      jaar, label: JAAR_LABEL[jaar], periode, tarief: jaartarief(jaar, i),
      meetellend: van.reduce((s, c) => s + c.teltVoorAandeel, 0),
      ruweVesting: van.reduce((s, c) => s + c.ruweVesting, 0),
      aantal: van.length,
    }
  })

  // Hoeveel omzet nog tot de volgende hele procent, tegen het tarief dat NU
  // geldt: goedkoop zolang het budget niet op is, anders het tarief van het
  // huidige contractjaar.
  let volgendeProcent: VestingOverzicht['volgendeProcent'] = null
  if (marcoVoorlopig < i.max_aandeel_marco) {
    const resterendGoedkoop = Math.max(0, goedkoopBudget - cumulatief)
    const huidigJaar = contractjaar(dagBrussel(new Date()), i)
    const tariefNu = resterendGoedkoop > 0 ? i.regulier_tarief : (jaartarief(huidigJaar, i) ?? i.jaar3_tarief)
    const fractieOver = somVesting - Math.floor(somVesting * 100 + 1e-9) / 100   // wat al richting de volgende % staat
    const nodig = Math.max(0, (0.01 - fractieOver) * 100 * tariefNu)
    volgendeProcent = { nodig, tarief: tariefNu }
  }

  const bram = i.startaandeel_bram - (marcoVoorlopig - i.startaandeel_marco)

  const tellen = contracten.filter((c) => c.erkenning !== 'uitgesloten')
  const som = (f: (c: ContractBerekend) => number, lijst = contracten) => lijst.reduce((s, c) => s + f(c), 0)
  const contractTotalen = {
    getekend: som((c) => (c.opBetaaldBedrag ? n(c.betaald_bij_stop) : c.totaal ?? 0), tellen),
    marcoRecht: som((c) => c.meetellend),
    gefactureerd: som((c) => c.gefactureerd),
    betaald: som((c) => c.betaald),
    openstaand: som((c) => c.openstaand),
    nogTeFactureren: som((c) => c.nogTeFactureren, tellen),
    extraGefactureerd: som((c) => c.extraGefactureerd),
  }

  return {
    instellingen: i, contracten, wam, meetellendeWaarde, algemeneKosten,
    marcoVoorlopig, marcoDefinitief, bram, chiara: i.vast_aandeel_chiara,
    uitgevallenWaarde, nogBinnen, perJaar, volgendeProcent, contractTotalen,
  }
}

/** "C-007" — het eerstvolgende nummer in een reeks. */
export function volgendNr(bestaande: string[], voorvoegsel: 'C' | 'CW'): string {
  const hoogste = bestaande
    .map((s) => { const m = new RegExp(`^${voorvoegsel}-(\\d+)$`, 'i').exec(s.trim()); return m ? Number(m[1]) : 0 })
    .reduce((a, b) => Math.max(a, b), 0)
  const volgend = hoogste + 1
  return voorvoegsel === 'C' ? `C-${String(volgend).padStart(3, '0')}` : `CW-${volgend}`
}

export const pct = (fractie: number, cijfers = 0): string =>
  `${(fractie * 100).toLocaleString('nl-BE', { minimumFractionDigits: cijfers, maximumFractionDigits: cijfers })}%`
