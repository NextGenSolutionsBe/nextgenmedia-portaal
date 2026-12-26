// Verkoopstatistieken — pure regels (client-safe), getest in tests/bellijsten.test.ts.
//
// Alles komt uit de belnotities (abm_notities met een uitkomst) en de kaarten
// in de Pipeline waar een afspraak op landde. Niets wordt apart bijgehouden.

import { maandIsGefactureerd, normalizeInvoiceStatus } from '@/lib/invoices'
import { kolomVan } from '@/lib/opdrachten-kanban'
import { isGesprek } from './model'

export type StatNotitie = { abm_id: string; uitkomst: string | null; door: string | null; door_id: string | null; created_at: string }
export type StatLead = {
  id: string; lijst_id: string | null; opdracht_id: string | null
  geen_interesse_op: string | null; afspraak_op: string | null; meeting_id: string | null; opvolgen_op: string | null
  opvolgen_door: string | null; opvolgen_door_id: string | null
  gearchiveerd_op?: string | null
}
export type StatLijst = { id: string; naam: string }

export type Cijfers = {
  /** Uren gebeld volgens de belklok, in seconden. */
  seconden: number
  /** Cold calls: geen interesse, later terugbellen of afspraak (wie opnam). Niet opgenomen telt niet. */
  belletjes: number
  /** Geen hit: geen interesse, plus afspraken die niets werden (kaart verloren). */
  geenHit: number
  /** Verschillende bedrijven met een cold call. */
  gebeld: number
  /** Niet opgenomen of voicemail (telt niet als cold call). */
  nietOpgenomen: number
  /** Zelfde als belletjes (wie opnam). */
  gesprekken: number
  geenInteresse: number
  terugbellen: number
  /** Afspraken: een meeting ingepland in de agenda. */
  afspraken: number
  /** Afspraken ÷ cold calls, in %. */
  afspraakRatio: number | null
  /** Afspraken ÷ cold calls, in % (appointment setting rate). */
  afspraakPerBelletje: number | null
  /** Van de afspraken: geclosed (contract getekend), verloren of nog lopend. */
  gewonnen: number
  verloren: number
  lopend: number
  /** Geclosed ÷ afspraken, in %. */
  closingRate: number | null
}

export type PersoonCijfers = Cijfers & { sleutel: string; naam: string; openTerugbellen: number; teLaat: number }
export type LijstCijfers = Cijfers & { id: string; naam: string; leads: number; teBellen: number; openTerugbellen: number; prullenmand: number }

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null)

/** Gewonnen = getekend, in uitvoering of afgerond; verloren = Verloren; de rest loopt nog. */
export function kaartUitkomst(status: string | null | undefined): 'gewonnen' | 'verloren' | 'lopend' {
  if (!status) return 'lopend'
  const k = kolomVan(status)
  if (k === 'getekend' || k === 'uitvoering' || k === 'afgerond') return 'gewonnen'
  if (k === 'stopgezet') return 'verloren'
  return 'lopend'
}

function leeg(): Cijfers {
  return { seconden: 0, belletjes: 0, geenHit: 0, gebeld: 0, nietOpgenomen: 0, gesprekken: 0, geenInteresse: 0, terugbellen: 0, afspraken: 0, afspraakRatio: null, afspraakPerBelletje: null, gewonnen: 0, verloren: 0, lopend: 0, closingRate: null }
}

/** De cijfers van een groep belnotities. */
export function cijfersVan(notities: StatNotitie[], leads: Map<string, StatLead>, kaarten: Map<string, string>, seconden = 0): Cijfers {
  const c = leeg()
  c.seconden = seconden
  const bedrijven = new Set<string>()
  const metAfspraak = new Set<string>()
  for (const n of notities) {
    if (!n.uitkomst) continue
    if (!isGesprek(n.uitkomst)) { c.nietOpgenomen++; continue }
    c.belletjes++
    c.gesprekken++
    bedrijven.add(n.abm_id)
    if (n.uitkomst === 'geen_interesse') c.geenInteresse++
    if (n.uitkomst === 'terugbellen') c.terugbellen++
    if (n.uitkomst === 'afspraak') metAfspraak.add(n.abm_id)
  }
  c.gebeld = bedrijven.size
  c.afspraken = metAfspraak.size
  for (const id of metAfspraak) {
    const kaart = leads.get(id)?.opdracht_id
    const u = kaart ? kaartUitkomst(kaarten.get(kaart)) : 'lopend'
    c[u]++
  }
  c.geenHit = c.geenInteresse + c.verloren
  c.afspraakRatio = pct(c.afspraken, c.belletjes)
  c.afspraakPerBelletje = c.afspraakRatio
  c.closingRate = pct(c.gewonnen, c.afspraken)
  return c
}

/** Wie: het account als dat er is, anders de naam. */
export const persoonSleutel = (id: string | null | undefined, naam: string | null | undefined) => (id ? `id:${id}` : `naam:${String(naam ?? 'Onbekend').trim().toLowerCase() || 'onbekend'}`)

export type Stats = { totaal: Cijfers; perPersoon: PersoonCijfers[]; perLijst: LijstCijfers[] }

/** Een stuk belklok, al geknipt tot de periode. */
export type StatKlok = { user_id: string; naam: string; seconden: number }

/**
 * Alle cijfers voor een periode. `notities` = de belnotities van de periode,
 * `leads` = alle leads (voor de lijst, de kaart en wat nog openstaat).
 */
export function verkoopStats(input: {
  notities: StatNotitie[]; leads: StatLead[]; kaarten: Map<string, string>; lijsten: StatLijst[]; vandaag: string
  /** Enkel deze persoon (sleutel uit persoonSleutel). */
  persoon?: string | null
  /** Hoeveel leads elke lijst heeft (uit de databank); zonder = geteld uit `leads`. */
  tellingen?: Map<string, { leads: number; teBellen: number; terugbellen: number; prullenmand: number }>
  /** De belklok in de periode. */
  klok?: StatKlok[]
}): Stats {
  const leadMap = new Map(input.leads.map((l) => [l.id, l]))
  const notities = input.persoon ? input.notities.filter((n) => persoonSleutel(n.door_id, n.door) === input.persoon) : input.notities
  const klokPer = new Map<string, { naam: string; seconden: number }>()
  for (const k of input.klok ?? []) {
    const sl = persoonSleutel(k.user_id, k.naam)
    const g = klokPer.get(sl) ?? { naam: k.naam, seconden: 0 }
    g.seconden += k.seconden
    klokPer.set(sl, g)
  }
  const secVan = (sl: string | null | undefined) => (sl ? klokPer.get(sl)?.seconden ?? 0 : [...klokPer.values()].reduce((t, g) => t + g.seconden, 0))
  const totaal = cijfersVan(notities, leadMap, input.kaarten, secVan(input.persoon))

  // Per persoon (salesprofielen): ook wie nog moet terugbellen zonder belletje in de periode.
  const perPersoonNot = new Map<string, { naam: string; lijst: StatNotitie[] }>()
  for (const n of input.notities) {
    if (!n.uitkomst) continue
    const k = persoonSleutel(n.door_id, n.door)
    const g = perPersoonNot.get(k) ?? { naam: (n.door ?? '').trim() || 'Onbekend', lijst: [] }
    g.lijst.push(n)
    perPersoonNot.set(k, g)
  }
  const open = new Map<string, { naam: string; aantal: number; teLaat: number }>()
  for (const l of input.leads) {
    if (l.gearchiveerd_op || l.geen_interesse_op || l.afspraak_op || l.meeting_id || l.opdracht_id || !l.opvolgen_op) continue
    const k = persoonSleutel(l.opvolgen_door_id, l.opvolgen_door)
    const o = open.get(k) ?? { naam: (l.opvolgen_door ?? '').trim() || 'Onbekend', aantal: 0, teLaat: 0 }
    o.aantal++
    if (l.opvolgen_op < input.vandaag) o.teLaat++
    open.set(k, o)
  }
  const sleutels = new Set([...perPersoonNot.keys(), ...open.keys(), ...klokPer.keys()])
  const perPersoon: PersoonCijfers[] = [...sleutels].map((k) => {
    const g = perPersoonNot.get(k)
    const o = open.get(k)
    return { ...cijfersVan(g?.lijst ?? [], leadMap, input.kaarten, secVan(k)), sleutel: k, naam: g?.naam ?? klokPer.get(k)?.naam ?? o?.naam ?? 'Onbekend', openTerugbellen: o?.aantal ?? 0, teLaat: o?.teLaat ?? 0 }
  }).filter((p) => !input.persoon || p.sleutel === input.persoon)
    .sort((a, b) => b.afspraken - a.afspraken || b.belletjes - a.belletjes || b.seconden - a.seconden || a.naam.localeCompare(b.naam))

  // Per lijst.
  const perLijst: LijstCijfers[] = input.lijsten.map((lijst) => {
    const ids = new Set(input.leads.filter((l) => l.lijst_id === lijst.id).map((l) => l.id))
    const leadsHier = input.leads.filter((l) => l.lijst_id === lijst.id && !l.gearchiveerd_op)
    const c = cijfersVan(notities.filter((n) => ids.has(n.abm_id)), leadMap, input.kaarten)
    const t = input.tellingen?.get(lijst.id)
    if (t) return { ...c, id: lijst.id, naam: lijst.naam, leads: t.leads, prullenmand: t.prullenmand, openTerugbellen: t.terugbellen, teBellen: t.teBellen }
    const prullenmand = leadsHier.filter((l) => l.geen_interesse_op).length
    const afspraak = leadsHier.filter((l) => !l.geen_interesse_op && (l.afspraak_op || l.meeting_id || l.opdracht_id)).length
    const terug = leadsHier.filter((l) => !l.geen_interesse_op && !(l.afspraak_op || l.meeting_id || l.opdracht_id) && l.opvolgen_op).length
    return { ...c, id: lijst.id, naam: lijst.naam, leads: leadsHier.length, prullenmand, openTerugbellen: terug, teBellen: leadsHier.length - prullenmand - afspraak - terug }
  }).sort((a, b) => b.belletjes - a.belletjes || a.naam.localeCompare(b.naam))

  return { totaal, perPersoon, perLijst }
}

// ── Klantwaarde over de hele looptijd ───────────────────────────────────────

export type LtvFactuur = { client_id: string | null; amount_excl: number | null; status: string | null; kind: string | null }
/** `wacht`: het contract van de reeks is niet getekend of ging niet door, dus wat nog open staat telt niet. */
export type LtvReeks = { id: string; client_id: string | null; start_month: string | null; end_month: string | null; amount_excl: number | null; active: boolean | null; deleted_at: string | null; wacht?: boolean }
export type LtvMaand = { recurring_id: string; month: string; status: string | null; amount_excl: number | null; invoice_id: string | null; verwijderd_op: string | null }
export type Ltv = { gefactureerd: number; teFactureren: number; totaal: number }

const UITGEREIKT = new Set(['verstuurd', 'gefactureerd', 'betaald'])
const rond2 = (n: number) => Math.round(n * 100) / 100
const volgendeMaand = (m: string) => {
  const [j, mm] = m.split('-').map(Number)
  return mm === 12 ? `${j + 1}-01` : `${j}-${String(mm + 1).padStart(2, '0')}`
}

/**
 * Alles wat een klant bij ons afnam en nog afneemt, excl. btw: elke factuur
 * (gefactureerd of nog te factureren) en elke maand van een maandreeks (met
 * einde: tot het einde; zonder einde: tot deze maand). Geen WAM of setter,
 * niets geannuleerd of weggehaald. Zelfde bronnen als Facturen.
 */
export function lifetimeWaarden(input: { facturen: LtvFactuur[]; reeksen: LtvReeks[]; maanden: LtvMaand[]; huidigeMaand: string }): Map<string, Ltv> {
  const uit = new Map<string, Ltv>()
  const tel = (klant: string | null, bedrag: number, gefactureerd: boolean) => {
    if (!klant || !Number.isFinite(bedrag) || bedrag === 0) return
    const w = uit.get(klant) ?? { gefactureerd: 0, teFactureren: 0, totaal: 0 }
    if (gefactureerd) w.gefactureerd += bedrag; else w.teFactureren += bedrag
    w.totaal += bedrag
    uit.set(klant, w)
  }
  for (const f of input.facturen) {
    const kind = String(f.kind ?? 'client')
    if (kind === 'wam' || kind.startsWith('setter')) continue
    if (UITGEREIKT.has(String(f.status))) tel(f.client_id, Number(f.amount_excl) || 0, true)
    else if (f.status === 'te_versturen') tel(f.client_id, Number(f.amount_excl) || 0, false)
  }
  const perReeks = new Map<string, Map<string, LtvMaand>>()
  for (const m of input.maanden) {
    const k = perReeks.get(m.recurring_id) ?? new Map<string, LtvMaand>()
    k.set(String(m.month).slice(0, 7), m)
    perReeks.set(m.recurring_id, k)
  }
  for (const r of input.reeksen) {
    const maanden = perReeks.get(r.id) ?? new Map<string, LtvMaand>()
    const bedragVan = (rij?: LtvMaand) => (rij && rij.amount_excl !== null ? Number(rij.amount_excl) : Number(r.amount_excl) || 0)
    // Wat al gefactureerd is, blijft tellen, ook als de reeks intussen stopte of korter werd.
    for (const rij of maanden.values()) if (maandIsGefactureerd(rij)) tel(r.client_id, bedragVan(rij), true)
    if (r.wacht || r.deleted_at || !r.start_month || !/^\d{4}-\d{2}/.test(r.start_month)) continue
    const einde = r.end_month && /^\d{4}-\d{2}/.test(r.end_month) ? r.end_month.slice(0, 7) : (r.active === false ? null : input.huidigeMaand)
    // Zonder einde en niet meer actief: enkel de maanden die er al zijn.
    const laatste = einde ?? [...maanden.keys()].sort().pop() ?? null
    if (!laatste) continue
    let m = r.start_month.slice(0, 7)
    for (let i = 0; i < 240 && m <= laatste; i++, m = volgendeMaand(m)) {
      const rij = maanden.get(m)
      if (rij && (rij.verwijderd_op || rij.invoice_id)) continue // weggehaald, of een eigen factuur (die telt hierboven)
      if (normalizeInvoiceStatus(rij?.status) === 'te_versturen') tel(r.client_id, bedragVan(rij), false)
    }
  }
  for (const w of uit.values()) { w.gefactureerd = rond2(w.gefactureerd); w.teFactureren = rond2(w.teFactureren); w.totaal = rond2(w.totaal) }
  return uit
}

export type GeclosedKlant = {
  kaartId: string; clientId: string | null; klant: string
  /** Wie de afspraak zette (het belletje met uitkomst afspraak). */
  setter: string; setterSleutel: string
  /** De verantwoordelijke van de kaart in de Pipeline. */
  closer: string | null
  afspraakOp: string
  waarde: Ltv | null
}

/** Van de afspraken in de periode: welke kaarten werden klant, door wie gezet en geclosed. */
export function geclosedeKlanten(
  notities: StatNotitie[], leads: Map<string, StatLead>,
  kaarten: Map<string, { status: string; client_id: string | null; klant: string; verantwoordelijke: string | null }>,
  persoon?: string | null,
): Omit<GeclosedKlant, 'waarde'>[] {
  const gezien = new Map<string, Omit<GeclosedKlant, 'waarde'>>()
  for (const n of notities) {
    if (n.uitkomst !== 'afspraak') continue
    const sleutel = persoonSleutel(n.door_id, n.door)
    if (persoon && sleutel !== persoon) continue
    const kaartId = leads.get(n.abm_id)?.opdracht_id
    const k = kaartId ? kaarten.get(kaartId) : null
    if (!kaartId || !k || kaartUitkomst(k.status) !== 'gewonnen' || gezien.has(kaartId)) continue
    gezien.set(kaartId, { kaartId, clientId: k.client_id, klant: k.klant, setter: (n.door ?? '').trim() || 'Onbekend', setterSleutel: sleutel, closer: k.verantwoordelijke, afspraakOp: n.created_at })
  }
  return [...gezien.values()].sort((a, b) => b.afspraakOp.localeCompare(a.afspraakOp))
}

// ── Omzet per collega (getekende contracten) ───────────────────────────────

/** Een getekend contract met de verantwoordelijke van zijn projectkaart (Marco, Bram, Chiara of Gezamenlijke lead). */
export type OmzetContract = { id: string; titel: string; klant: string; clientId: string | null; getekendOp: string; waarde: number | null; verantwoordelijke: string | null }
export type OmzetCollega = { naam: string; aantal: number; omzet: number; zonderWaarde: number }
export type OmzetRij = OmzetContract & { wie: string[] }

/** Wie het contract binnenhaalde: een gezamenlijke lead is van Marco en Bram samen. */
export function collegasVan(v: string | null | undefined): string[] {
  const t = String(v ?? '').trim()
  if (!t) return []
  if (/^gezamenlijk/i.test(t)) return ['Marco', 'Bram']
  return [t]
}

/**
 * Omzet per collega: elk getekend contract telt bij wie het binnenhaalde,
 * met zijn contractwaarde (excl. btw). Een gezamenlijke lead telt bij Marco én
 * Bram als contract, de waarde half-half. Zonder waarde telt het contract wel,
 * de omzet niet (`zonderWaarde`). Meeste omzet eerst.
 */
export function omzetPerCollega(contracten: OmzetContract[]): { perCollega: OmzetCollega[]; rijen: OmzetRij[]; totaal: number } {
  const per = new Map<string, OmzetCollega>()
  const rijen: OmzetRij[] = []
  let totaal = 0
  for (const c of contracten) {
    const wie = collegasVan(c.verantwoordelijke)
    rijen.push({ ...c, wie })
    if (c.waarde) totaal += c.waarde
    for (const naam of wie) {
      const g = per.get(naam) ?? { naam, aantal: 0, omzet: 0, zonderWaarde: 0 }
      g.aantal++
      if (c.waarde) g.omzet = Math.round((g.omzet + c.waarde / wie.length) * 100) / 100
      else g.zonderWaarde++
      per.set(naam, g)
    }
  }
  rijen.sort((a, b) => b.getekendOp.localeCompare(a.getekendOp))
  const perCollega = [...per.values()].sort((a, b) => b.omzet - a.omzet || b.aantal - a.aantal || a.naam.localeCompare(b.naam))
  return { perCollega, rijen, totaal: Math.round(totaal * 100) / 100 }
}

// ── Ranglijsten (gamification) ───────────────────────────────────────────────

export type Rang = { sleutel: string; naam: string; waarde: number }
export type RanglijstSoort = 'closer' | 'setter' | 'calls' | 'uren' | 'rate'
export type Ranglijst = { soort: RanglijstSoort; titel: string; uitleg: string; rij: Rang[] }
/** Vanaf hoeveel cold calls iemand meedoet voor de beste appointment setting rate. */
export const MIN_CALLS_RATE = 10

/**
 * De ranglijsten van een periode, telkens het hoogste eerst en enkel wie iets
 * deed: top closer (getekende contracten), beste appointment setter
 * (afspraken), meeste cold calls, meeste uren gebeld en de beste appointment
 * setting rate (vanaf MIN_CALLS_RATE cold calls).
 */
export function ranglijsten(perPersoon: PersoonCijfers[], closers: { naam: string; aantal: number }[]): Ranglijst[] {
  const sorteer = (r: Rang[]) => r.filter((x) => x.waarde > 0).sort((a, b) => b.waarde - a.waarde || a.naam.localeCompare(b.naam))
  const uit = (soort: RanglijstSoort, titel: string, uitleg: string, rij: Rang[]): Ranglijst => ({ soort, titel, uitleg, rij: sorteer(rij) })
  return [
    uit('closer', 'Top closer', 'meeste getekende contracten', closers.map((c) => ({ sleutel: `naam:${c.naam.toLowerCase()}`, naam: c.naam, waarde: c.aantal }))),
    uit('setter', 'Beste appointment setter', 'meeste afspraken gezet', perPersoon.map((p) => ({ sleutel: p.sleutel, naam: p.naam, waarde: p.afspraken }))),
    uit('calls', 'Meeste cold calls', 'niet opgenomen telt niet', perPersoon.map((p) => ({ sleutel: p.sleutel, naam: p.naam, waarde: p.belletjes }))),
    uit('uren', 'Meeste uren gebeld', 'met de belklok', perPersoon.map((p) => ({ sleutel: p.sleutel, naam: p.naam, waarde: p.seconden }))),
    uit('rate', 'Beste appointment setting rate', `afspraken van de cold calls, vanaf ${MIN_CALLS_RATE} calls`, perPersoon.filter((p) => p.belletjes >= MIN_CALLS_RATE).map((p) => ({ sleutel: p.sleutel, naam: p.naam, waarde: p.afspraakPerBelletje ?? 0 }))),
  ]
}

// ── Wat achter een tegel zit (detail, enkel op vraag geladen) ────────────────

export type DetailNotitie = StatNotitie & { tekst: string | null }
export type DetailLead = StatLead & {
  naam: string; contactpersoon: string | null; telefoon: string | null
  opvolgen_uur: string | null; opvolgen_notitie: string | null; terugbel_taak_id: string | null
}
export type DetailRij = {
  leadId: string; lijstId: string | null; naam: string; contact: string | null; telefoon: string | null
  /** Wie het belletje deed (of wie moet terugbellen). */
  wie: string; sleutel: string
  /** Wanneer: het belletje, of de dag van terugbellen. */
  op: string; uur: string | null
  tekst: string | null
  /** Afspraken: wat er van de kaart werd. Geen hit: geen interesse of een afspraak die niets werd. */
  uitkomst: 'gewonnen' | 'verloren' | 'lopend' | null
  soort: 'geen_interesse' | 'verloren' | null
  /** De afspraak werd via een andere weg ingepland (niet met de agenda van de bellijst). */
  andereWeg: boolean
  taakId: string | null
  teLaat: boolean
}
export type StatDetail = { afspraken: DetailRij[]; geenHit: DetailRij[]; terugbellen: DetailRij[] }

/** Een lead die nog teruggebeld moet worden (zelfde regel als de tellingen per persoon). */
export const moetTerugbellen = (l: StatLead) => !l.gearchiveerd_op && !l.geen_interesse_op && !l.afspraak_op && !l.meeting_id && !l.opdracht_id && !!l.opvolgen_op

/**
 * De rijen achter de tegels Afspraken gezet, Geen hit en Terugbellen, met
 * dezelfde regels als de cijfers: een afspraak telt één keer per lead (het
 * laatste belletje met afspraak), geen hit = elk belletje met geen interesse
 * plus elke afspraak waarvan de kaart verloren ging, terugbellen = wie nu nog
 * teruggebeld moet worden (wat het eerst moest, bovenaan).
 */
export function statDetail(input: { notities: DetailNotitie[]; leads: Map<string, DetailLead>; kaarten: Map<string, string>; vandaag: string; persoon?: string | null }): StatDetail {
  const notities = input.persoon ? input.notities.filter((n) => persoonSleutel(n.door_id, n.door) === input.persoon) : input.notities
  const basis = (n: { abm_id: string }, l: DetailLead | undefined) => ({
    leadId: n.abm_id, lijstId: l?.lijst_id ?? null, naam: l?.naam || 'Onbekend', contact: l?.contactpersoon ?? null, telefoon: l?.telefoon ?? null,
  })
  const afspraakPer = new Map<string, DetailNotitie>()
  const geenHit: DetailRij[] = []
  for (const n of notities) {
    if (n.uitkomst === 'afspraak') {
      const al = afspraakPer.get(n.abm_id)
      if (!al || n.created_at > al.created_at) afspraakPer.set(n.abm_id, n)
    } else if (n.uitkomst === 'geen_interesse') {
      const l = input.leads.get(n.abm_id)
      geenHit.push({ ...basis(n, l), wie: (n.door ?? '').trim() || 'Onbekend', sleutel: persoonSleutel(n.door_id, n.door), op: n.created_at, uur: null, tekst: n.tekst?.trim() || null, uitkomst: null, soort: 'geen_interesse', andereWeg: false, taakId: null, teLaat: false })
    }
  }
  const afspraken: DetailRij[] = [...afspraakPer.values()].map((n) => {
    const l = input.leads.get(n.abm_id)
    const uitkomst = l?.opdracht_id ? kaartUitkomst(input.kaarten.get(l.opdracht_id)) : 'lopend'
    const tekst = n.tekst?.trim() || null
    return { ...basis(n, l), wie: (n.door ?? '').trim() || 'Onbekend', sleutel: persoonSleutel(n.door_id, n.door), op: n.created_at, uur: null, tekst, uitkomst, soort: null, andereWeg: !!tekst && /^ingepland via een andere weg/i.test(tekst), taakId: null, teLaat: false }
  })
  for (const a of afspraken) if (a.uitkomst === 'verloren') geenHit.push({ ...a, soort: 'verloren' })
  afspraken.sort((a, b) => b.op.localeCompare(a.op))
  geenHit.sort((a, b) => b.op.localeCompare(a.op))

  const terugbellen: DetailRij[] = []
  for (const l of input.leads.values()) {
    if (!moetTerugbellen(l)) continue
    const sleutel = persoonSleutel(l.opvolgen_door_id, l.opvolgen_door)
    if (input.persoon && sleutel !== input.persoon) continue
    terugbellen.push({
      ...basis({ abm_id: l.id }, l), wie: (l.opvolgen_door ?? '').trim() || 'Onbekend', sleutel, op: l.opvolgen_op!, uur: l.opvolgen_uur ?? null,
      tekst: l.opvolgen_notitie?.trim() || null, uitkomst: null, soort: null, andereWeg: false, taakId: l.terugbel_taak_id ?? null, teLaat: l.opvolgen_op! < input.vandaag,
    })
  }
  terugbellen.sort((a, b) => `${a.op} ${a.uur ?? '99:99'}`.localeCompare(`${b.op} ${b.uur ?? '99:99'}`) || a.naam.localeCompare(b.naam))
  return { afspraken, geenHit, terugbellen }
}
