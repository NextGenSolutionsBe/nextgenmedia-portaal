// Belgische rekenregels voor de financiële planning (24 dec 2026). Puur: geen
// databank, geen 'server-only', zodat browser en server exact hetzelfde rekenen
// en het scherm meteen kan herrekenen als je een loon verschuift.
//
// Alles is een INSCHATTING: de boekhouder en de aanslagen zijn leidend. De
// parameters staan per inkomstenjaar in PARAMS, met hun bron. Een jaar zonder
// eigen parameters rekent met het laatste gekende jaar (en zegt dat).

import { PARAMS, type FiscaleParams } from './parameters'

export type { FiscaleParams }

/** Parameters voor een inkomstenjaar; zonder eigen set het dichtstbijzijnde gekende jaar. */
export function paramsVoor(jaar: number): FiscaleParams & { gevraagd: number; eigenJaar: boolean } {
  const jaren = Object.keys(PARAMS).map(Number).sort((a, b) => a - b)
  const kies = PARAMS[jaar] ? jaar : (jaren.filter((j) => j <= jaar).pop() ?? jaren[0])
  return { ...PARAMS[kies], gevraagd: jaar, eigenJaar: kies === jaar }
}

/**
 * De parameters voor de vennootschapsbelasting van een aanslagjaar (minimumbezoldiging,
 * tarieven): een boekjaar dat op 30 september 2027 afsluit, valt in aanslagjaar 2027.
 */
export function paramsVoorAanslagjaar(aj: number): FiscaleParams & { gevraagd: number; eigenJaar: boolean } {
  const passend = Object.values(PARAMS).find((x) => x.aanslagjaar === aj)
  return passend ? { ...passend, gevraagd: passend.jaar, eigenJaar: true } : paramsVoor(aj - 1)
}

const pos = (x: number) => (Number.isFinite(x) && x > 0 ? x : 0)
export const rond = (x: number) => Math.round(x * 100) / 100

// ── Personenbelasting ────────────────────────────────────────────────────────

/** Belasting volgens de schijven op een bedrag (zonder belastingvrije som). */
export function schijfBelasting(bedrag: number, p: FiscaleParams): number {
  let rest = pos(bedrag), vorige = 0, t = 0
  for (const s of p.pb.schijven) {
    const grens = s.tot ?? Infinity
    const deel = Math.min(rest, grens - vorige)
    if (deel <= 0) break
    t += deel * s.tarief
    rest -= deel; vorige = grens
  }
  return t
}

export type PbUitkomst = { belastbaar: number; federaal: number; korting: number; gemeente: number; totaal: number }

/**
 * Personenbelasting op een belastbaar beroepsinkomen: de schijven, min de
 * belasting op de belastingvrije som (berekend met dezelfde schijven, nooit meer
 * dan de belasting zelf), plus de aanvullende gemeentebelasting.
 */
export function personenbelasting(belastbaar: number, p: FiscaleParams, gemeentePct: number): PbUitkomst {
  const b = pos(belastbaar)
  const federaalBruto = schijfBelasting(b, p)
  const korting = Math.min(federaalBruto, schijfBelasting(p.pb.belastingvrije_som, p))
  const federaal = federaalBruto - korting
  const gemeente = federaal * pos(gemeentePct)
  return { belastbaar: b, federaal, korting, gemeente, totaal: federaal + gemeente }
}

// ── Sociale bijdragen zelfstandige (hoofdberoep) ─────────────────────────────

export type SociaalUitkomst = { inkomen: number; bijdrage: number; beheerskost: number; totaal: number; perKwartaal: number; minimum: boolean }

/**
 * Definitieve sociale bijdragen op het beroepsinkomen van het jaar zelf (de
 * voorlopige bijdragen worden daarop geregulariseerd): het lage percentage tot
 * de eerste grens, het hoge tot het plafond, daarboven niets; nooit minder dan
 * de minimumbijdrage van een hoofdberoep. Plus de beheerskost van het fonds.
 */
export function socialeBijdragen(beroepsinkomen: number, p: FiscaleParams, beheerskostPct: number): SociaalUitkomst {
  const s = p.sociaal
  const inkomen = pos(beroepsinkomen) * s.inkomen_factor
  const laag = Math.min(inkomen, s.grens1) * s.pct1
  const hoog = pos(Math.min(inkomen, s.plafond) - s.grens1) * s.pct2
  const minJaar = s.min_kwartaal * 4
  const bijdrage = Math.max(minJaar, laag + hoog)
  const beheerskost = bijdrage * pos(beheerskostPct)
  const totaal = bijdrage + beheerskost
  return { inkomen, bijdrage, beheerskost, totaal, perKwartaal: totaal / 4, minimum: laag + hoog < minJaar }
}

// ── Bezoldiging van een bedrijfsleider: bruto → netto en netto → bruto ───────

export type LoonUitkomst = {
  /** Bruto bezoldiging per jaar = de kost voor de vennootschap (geen werkgeversbijdrage voor een bedrijfsleider). */
  bruto: number
  sociaal: SociaalUitkomst
  beroepskosten: number
  pb: PbUitkomst
  /** Wat privé overblijft na sociale bijdragen en personenbelasting. */
  netto: number
  /** Kost voor de BV per maand en netto per maand. */
  brutoMaand: number
  nettoMaand: number
}

/**
 * Van bruto bezoldiging (per jaar) naar netto. De sociale bijdragen worden
 * afgetrokken als beroepskost en hangen zelf af van het inkomen na die aftrek:
 * daarom rekenen we ze een paar keer na tot ze vastliggen.
 */
export function vanBruto(brutoJaar: number, p: FiscaleParams, opts: { gemeentePct: number; beheerskostPct: number }): LoonUitkomst {
  const B = pos(brutoJaar)
  if (B === 0) {
    const sociaal = { inkomen: 0, bijdrage: 0, beheerskost: 0, totaal: 0, perKwartaal: 0, minimum: false }
    return { bruto: 0, sociaal, beroepskosten: 0, pb: personenbelasting(0, p, opts.gemeentePct), netto: 0, brutoMaand: 0, nettoMaand: 0 }
  }
  const forfait = (x: number) => Math.min(pos(x) * p.beroepskosten.pct, p.beroepskosten.max)
  let S = 0
  let sociaal = socialeBijdragen(0, p, opts.beheerskostPct)
  for (let i = 0; i < 40; i++) {
    const naS = B - S
    const inkomen = naS - forfait(naS)
    sociaal = socialeBijdragen(inkomen, p, opts.beheerskostPct)
    if (Math.abs(sociaal.totaal - S) < 0.005) { S = sociaal.totaal; break }
    S = sociaal.totaal
  }
  const naS = pos(B - S)
  const beroepskosten = forfait(naS)
  const pb = personenbelasting(naS - beroepskosten, p, opts.gemeentePct)
  const netto = B - S - pb.totaal
  return { bruto: B, sociaal, beroepskosten, pb, netto, brutoMaand: B / 12, nettoMaand: netto / 12 }
}

/** Welke bruto bezoldiging per jaar geeft dit netto per jaar? (Bisectie: netto stijgt altijd met bruto.) */
export function brutoVoorNetto(nettoJaar: number, p: FiscaleParams, opts: { gemeentePct: number; beheerskostPct: number }): LoonUitkomst {
  const doel = pos(nettoJaar)
  if (doel === 0) return vanBruto(0, p, opts)
  let laag = doel, hoog = doel * 3 + 20000
  while (vanBruto(hoog, p, opts).netto < doel && hoog < 5_000_000) hoog *= 2
  for (let i = 0; i < 80; i++) {
    const mid = (laag + hoog) / 2
    if (vanBruto(mid, p, opts).netto < doel) laag = mid; else hoog = mid
    if (hoog - laag < 0.01) break
  }
  return vanBruto(hoog, p, opts)
}

// ── Vennootschapsbelasting ───────────────────────────────────────────────────

export type KmoInvoer = {
  /** Welk boekjaar van de BV (1 = het eerste). */
  boekjaarNr: number
  /** Hoogste bezoldiging van één bedrijfsleider in dat boekjaar (per jaar). */
  hoogsteBezoldiging: number
  /** Belastbare winst vóór vennootschapsbelasting. */
  winst: number
  /** Kleine vennootschap (art. 1:24 WVV)? Standaard ja. */
  klein?: boolean
}
export type KmoUitkomst = { kmo: boolean; reden: string; minimum: number; afzonderlijkeAanslag: number }

/**
 * Verlaagd tarief: enkel voor een kleine vennootschap waarvan minstens één
 * bedrijfsleider het minimum krijgt (of minstens de belastbare winst). Een
 * startende kleine vennootschap is daarvan vrijgesteld in haar eerste
 * belastbare tijdperken. Wie te weinig uitkeert, betaalt (als de wet dat nog
 * voorziet) een afzonderlijke aanslag op het verschil.
 */
export function kmoTarief(inv: KmoInvoer, p: FiscaleParams): KmoUitkomst {
  const v = p.venb
  const minimum = v.min_bezoldiging
  if (inv.klein === false) return { kmo: false, reden: 'Geen kleine vennootschap: het normale tarief.', minimum, afzonderlijkeAanslag: 0 }
  if (inv.boekjaarNr >= 1 && inv.boekjaarNr <= v.start_vrijstelling_boekjaren) {
    return { kmo: true, reden: `Boekjaar ${inv.boekjaarNr} van de BV: de eerste ${v.start_vrijstelling_boekjaren} boekjaren geldt de minimumbezoldiging nog niet.`, minimum, afzonderlijkeAanslag: 0 }
  }
  const hoogste = pos(inv.hoogsteBezoldiging)
  if (hoogste >= minimum) return { kmo: true, reden: 'Minstens één vennoot krijgt de minimumbezoldiging.', minimum, afzonderlijkeAanslag: 0 }
  if (hoogste >= pos(inv.winst)) return { kmo: true, reden: 'De hoogste bezoldiging is minstens even hoog als de belastbare winst.', minimum, afzonderlijkeAanslag: 0 }
  const aanslag = v.afzonderlijke_aanslag_pct ? (minimum - hoogste) * v.afzonderlijke_aanslag_pct : 0
  return { kmo: false, reden: `Niemand krijgt de minimumbezoldiging van ${Math.round(minimum).toLocaleString('nl-BE')} euro: het normale tarief${aanslag ? ' en een afzonderlijke aanslag op het verschil' : ''}.`, minimum, afzonderlijkeAanslag: aanslag }
}

export type VenbUitkomst = { winst: number; belasting: number; tariefTekst: string; kmo: KmoUitkomst; naBelasting: number }

export function vennootschapsbelasting(inv: KmoInvoer, p: FiscaleParams): VenbUitkomst {
  const winst = inv.winst
  const kmo = kmoTarief(inv, p)
  const w = pos(winst)
  const belasting = kmo.kmo
    ? Math.min(w, p.venb.kmo_grens) * p.venb.kmo_pct + pos(w - p.venb.kmo_grens) * p.venb.normaal_pct
    : w * p.venb.normaal_pct
  const totaal = belasting + kmo.afzonderlijkeAanslag
  const tariefTekst = kmo.kmo
    ? `${pct(p.venb.kmo_pct)} op de eerste ${Math.round(p.venb.kmo_grens).toLocaleString('nl-BE')} euro, ${pct(p.venb.normaal_pct)} daarboven`
    : `${pct(p.venb.normaal_pct)}`
  return { winst, belasting: totaal, tariefTekst, kmo, naBelasting: winst - totaal }
}

const pct = (x: number) => `${Math.round(x * 1000) / 10}%`.replace('.', ',')

// ── Winst uitkeren: gewoon dividend, VVPR-bis of liquidatiereserve ───────────

export type UitkeerRoute = 'dividend' | 'vvpr_bis' | 'liquidatiereserve'
export const ROUTE_LABEL: Record<UitkeerRoute, string> = {
  dividend: 'Gewoon dividend',
  vvpr_bis: 'Dividend met VVPR-bis',
  liquidatiereserve: 'Liquidatiereserve',
}

export type UitkeerUitkomst = {
  route: UitkeerRoute
  /** Winst na vennootschapsbelasting die je wil uitkeren of opzijzetten. */
  bedrag: number
  /** Alle belasting op deze route (roerende voorheffing, afzonderlijke aanslag). */
  belasting: number
  netto: number
  tarief: number
  uitleg: string
  /** VVPR-bis die nog het gewone tarief heeft: wat het oplevert zodra het verlaagde tarief geldt. */
  later?: { naInbreng: number; tarief: number; belasting: number; netto: number }
}

/**
 * Wat blijft privé over van winst na vennootschapsbelasting.
 *
 * VVPR-bis: het tarief hangt af van het aantal boekjaren tussen dat van de
 * inbreng en dat van de winst (`vvprNaInbreng`, 0 = het boekjaar van de inbreng).
 * Liquidatiereserve: de afzonderlijke aanslag gaat er meteen af (de reserve is
 * de winst na die aanslag); bij uitkeren na de wachttijd de lage voorheffing.
 */
export function uitkeren(bedrag: number, route: UitkeerRoute, p: FiscaleParams, opts: { vvprNaInbreng?: number } = {}): UitkeerUitkomst {
  const b = pos(bedrag)
  const d = p.dividend
  if (route === 'dividend') {
    const belasting = b * d.rv
    return { route, bedrag: b, belasting, netto: b - belasting, tarief: d.rv, uitleg: `${pct(d.rv)} roerende voorheffing.` }
  }
  if (route === 'vvpr_bis') {
    const na = Math.max(0, Math.round(opts.vvprNaInbreng ?? 3))
    const rv = d.vvpr_bis.find((x) => na >= x.na_inbreng_vanaf && (x.na_inbreng_tot === null || na <= x.na_inbreng_tot))?.rv ?? d.rv
    const vanaf = d.vvpr_bis.find((x) => x.rv < d.rv)
    const belasting = b * rv
    const later = rv >= d.rv && vanaf ? { naInbreng: vanaf.na_inbreng_vanaf, tarief: vanaf.rv, belasting: b * vanaf.rv, netto: b - b * vanaf.rv } : undefined
    return {
      route, bedrag: b, belasting, netto: b - belasting, tarief: rv, later,
      uitleg: rv < d.rv
        ? `${pct(rv)} roerende voorheffing: winst van het ${na}e boekjaar na dat van de inbreng. Enkel voor aandelen uitgegeven tegen een inbreng in geld.`
        : `Nu nog ${pct(rv)}.${vanaf ? ` Vanaf de winstverdeling van het ${vanaf.na_inbreng_vanaf}e boekjaar na dat van de inbreng ${pct(vanaf.rv)}, ook voor winst die je tot dan in de BV spaart.` : ''} Enkel voor aandelen uitgegeven tegen een inbreng in geld.`,
    }
  }
  const l = p.liquidatiereserve
  const reserve = b / (1 + l.aanslag_pct)
  const aanslag = b - reserve
  const rvNa = reserve * l.rv_na_wachttijd
  const belasting = aanslag + rvNa
  return {
    route, bedrag: b, belasting, netto: b - belasting, tarief: b > 0 ? belasting / b : 0,
    uitleg: `${pct(l.aanslag_pct)} afzonderlijke aanslag bij het aanleggen, ${pct(l.rv_na_wachttijd)} roerende voorheffing bij uitkeren na ${l.wachttijd_jaren} jaar (binnen die ${l.wachttijd_jaren} jaar: ${pct(l.rv_voor_wachttijd)}). Bij vereffening: ${pct(l.rv_bij_vereffening)}.`,
  }
}

// ── Advies: loon of dividend ─────────────────────────────────────────────────

/** Hoeveel netto per extra euro bruto loon, rond dit bruto (per jaar). */
export function marginaalLoon(brutoJaar: number, p: FiscaleParams, opts: { gemeentePct: number; beheerskostPct: number }, stap = 1000): number {
  const a = vanBruto(brutoJaar, p, opts).netto
  const b = vanBruto(brutoJaar + stap, p, opts).netto
  return (b - a) / stap
}

/** Hoeveel netto per euro winst vóór belasting als dividend (na VenB en de uitkering). */
export function nettoPerEuroDividend(route: UitkeerRoute, venbPct: number, p: FiscaleParams, opts: { vvprNaInbreng?: number } = {}): number {
  const naVenb = 1 - venbPct
  return uitkeren(naVenb, route, p, opts).netto
}

/**
 * Tot welk bruto loon (per vennoot per jaar) levert een extra euro loon meer
 * netto op dan diezelfde euro als dividend? Voorbij dat punt is dividend
 * voordeliger. null = loon blijft altijd voordeliger binnen het bereik.
 */
export function omslagpunt(dividendPerEuro: number, p: FiscaleParams, opts: { gemeentePct: number; beheerskostPct: number }, maxBruto = 250_000): number | null {
  for (let b = 5000; b <= maxBruto; b += 1000) {
    if (marginaalLoon(b, p, opts) < dividendPerEuro) return b
  }
  return null
}

export type Scenario = {
  nettoMaand: number
  loon: LoonUitkomst
  /** Kost van de lonen voor de BV, voor alle vennoten samen, per jaar. */
  loonkost: number
  winstVoorBelasting: number
  venb: VenbUitkomst
  /** Wat elke vennoot privé krijgt: netto loon + zijn deel van de uitkering. */
  perVennoot: Record<UitkeerRoute, number>
  /** Wat de staat in totaal krijgt (sociale bijdragen, PB, VenB, uitkering). */
  staat: Record<UitkeerRoute, number>
  haalbaar: boolean
}

/**
 * Een jaar met een gegeven winst vóór de lonen van de vennoten: wat levert elk
 * nettoloon op als de rest van de winst na VenB uitgekeerd wordt?
 */
export function scenario(inv: {
  nettoMaand: number; winstVoorLonen: number; vennoten: number; boekjaarNr: number; vvprNaInbreng?: number
}, p: FiscaleParams, opts: { gemeentePct: number; beheerskostPct: number }): Scenario {
  const n = Math.max(1, inv.vennoten)
  const loon = brutoVoorNetto(inv.nettoMaand * 12, p, opts)
  const loonkost = loon.bruto * n
  const winstVoorBelasting = inv.winstVoorLonen - loonkost
  const venb = vennootschapsbelasting({ boekjaarNr: inv.boekjaarNr, hoogsteBezoldiging: loon.bruto, winst: winstVoorBelasting }, p)
  const naVenb = pos(venb.naBelasting)
  const routes: UitkeerRoute[] = ['dividend', 'vvpr_bis', 'liquidatiereserve']
  const perVennoot = {} as Record<UitkeerRoute, number>
  const staat = {} as Record<UitkeerRoute, number>
  const loonStaat = (loon.sociaal.totaal + loon.pb.totaal) * n
  for (const r of routes) {
    const u = uitkeren(naVenb, r, p, { vvprNaInbreng: inv.vvprNaInbreng })
    perVennoot[r] = loon.netto + u.netto / n
    staat[r] = loonStaat + pos(venb.belasting) + u.belasting
  }
  return { nettoMaand: inv.nettoMaand, loon, loonkost, winstVoorBelasting, venb, perVennoot, staat, haalbaar: winstVoorBelasting >= 0 }
}
