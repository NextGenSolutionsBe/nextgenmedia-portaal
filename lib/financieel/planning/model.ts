// Financiële planning per maand (24 dec 2026). Puur, zoals belgie.ts: het
// scherm rekent hiermee meteen opnieuw als je een loon of een doel verschuift.
//
// Omzet komt uit de facturen (gefactureerd en nog te factureren, excl. btw),
// kosten uit Kosten (terugkerend en eenmalig), de interne kosten bij facturen,
// het Kantoor en de appointment setters, zoals in Financiën. Daarbovenop de
// lonen van de vennoten: een nettoloon per maand, omgerekend naar wat het de BV
// bruto kost.

import {
  brutoVoorNetto, vanBruto, vennootschapsbelasting, uitkeren, scenario, omslagpunt, nettoPerEuroDividend, marginaalLoon,
  type FiscaleParams, type LoonUitkomst, type VenbUitkomst, type UitkeerRoute, type UitkeerUitkomst, type Scenario,
} from './belgie'

export const VENNOTEN = [
  { key: 'bram', naam: 'Bram' },
  { key: 'marco', naam: 'Marco' },
  { key: 'chiara', naam: 'Chiara' },
] as const
export type VennootKey = (typeof VENNOTEN)[number]['key']

export type LoonRegel = { vanaf: string; netto: number }
export type VennootInst = { lonen: LoonRegel[]; gemeente_pct: number; aandeel_pct: number }

export type PlanInstellingen = {
  /** Winst per maand na alle kosten en lonen (vóór vennootschapsbelasting). */
  doel_winst_maand: number
  /** Het nettoloon per vennoot per maand waar we naartoe willen. */
  doel_netto_vennoot: number
  vennoten: Record<VennootKey, VennootInst>
  /** Beheerskost van het sociaal verzekeringsfonds, als fractie (0,0305 = 3,05%). */
  beheerskost_pct: number
  /** Aandelen uitgegeven tegen inbreng in geld (voorwaarde voor VVPR-bis)? null = nog na te vragen. */
  vvpr_bis: boolean | null
}

export const STANDAARD_PLAN: PlanInstellingen = {
  doel_winst_maand: 10000,
  doel_netto_vennoot: 2500,
  vennoten: {
    bram: { lonen: [{ vanaf: '2027-01', netto: 1000 }], gemeente_pct: 0.07, aandeel_pct: 1 / 3 },
    marco: { lonen: [{ vanaf: '2027-01', netto: 1000 }], gemeente_pct: 0.07, aandeel_pct: 1 / 3 },
    chiara: { lonen: [{ vanaf: '2027-01', netto: 1000 }], gemeente_pct: 0.07, aandeel_pct: 1 / 3 },
  },
  beheerskost_pct: 0.0305,
  vvpr_bis: null,
}

const isMaand = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v)
const getal = (v: unknown, min: number, max: number): number | null => {
  if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '') || typeof v === 'boolean') return null
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'))
  return Number.isFinite(n) && n >= min && n <= max ? n : null
}

/** Wat bewaard is (app_settings.financiele_planning), nagekeken; wat ontbreekt of niet klopt = de beginwaarde. */
export function leesPlan(ruw: unknown): PlanInstellingen {
  const r = (ruw && typeof ruw === 'object' ? ruw : {}) as Record<string, unknown>
  const uit: PlanInstellingen = JSON.parse(JSON.stringify(STANDAARD_PLAN))
  uit.doel_winst_maand = getal(r.doel_winst_maand, 0, 10_000_000) ?? uit.doel_winst_maand
  uit.doel_netto_vennoot = getal(r.doel_netto_vennoot, 0, 1_000_000) ?? uit.doel_netto_vennoot
  uit.beheerskost_pct = getal(r.beheerskost_pct, 0, 0.1) ?? uit.beheerskost_pct
  uit.vvpr_bis = typeof r.vvpr_bis === 'boolean' ? r.vvpr_bis : null
  const vs = (r.vennoten && typeof r.vennoten === 'object' ? r.vennoten : {}) as Record<string, Record<string, unknown>>
  for (const v of VENNOTEN) {
    const x = vs[v.key]
    if (!x) continue
    const lonen = Array.isArray(x.lonen)
      ? (x.lonen as Record<string, unknown>[]).filter((l) => isMaand(l?.vanaf) && getal(l?.netto, 0, 1_000_000) !== null)
        .map((l) => ({ vanaf: String(l.vanaf), netto: getal(l.netto, 0, 1_000_000)! }))
        .sort((a, b) => a.vanaf.localeCompare(b.vanaf))
      : null
    if (lonen) uit.vennoten[v.key].lonen = lonen.filter((l, i, a) => a.findIndex((y) => y.vanaf === l.vanaf) === i)
    uit.vennoten[v.key].gemeente_pct = getal(x.gemeente_pct, 0, 0.12) ?? uit.vennoten[v.key].gemeente_pct
    uit.vennoten[v.key].aandeel_pct = getal(x.aandeel_pct, 0, 1) ?? uit.vennoten[v.key].aandeel_pct
  }
  return uit
}

/** Het nettoloon van een vennoot in een maand: de laatste regel die al begonnen is. */
export function nettoIn(lonen: LoonRegel[], maand: string): number {
  let n = 0
  for (const l of [...lonen].sort((a, b) => a.vanaf.localeCompare(b.vanaf))) if (l.vanaf <= maand) n = l.netto
  return n
}

/**
 * Welk boekjaar van de BV valt in dit kalenderjaar: het eerste boekjaar dat op
 * of na 1 januari afsluit (afsluitdata uit Boekhouding & Fiscaal). 0 = vóór de oprichting.
 */
export function boekjaarVan(jaar: number, afsluit: string[], oprichting: string): number {
  if (`${jaar}-12-31` < oprichting) return 0
  const i = afsluit.findIndex((d) => d >= `${jaar}-01-01`)
  if (i >= 0) return i + 1
  const laatste = Number((afsluit[afsluit.length - 1] ?? oprichting).slice(0, 4))
  return afsluit.length + Math.max(0, jaar - laatste)
}

/** Wat bewaard wordt: dezelfde vorm als leesPlan, zonder iets wat het scherm er nog bij zette. */
export function bewaarbaar(p: PlanInstellingen): PlanInstellingen { return leesPlan(p) }

// ── De basis per maand (uit de databank, zie server.ts) ──────────────────────

export type MaandBasis = {
  maand: string
  omzetGefactureerd: number
  omzetTeFactureren: number
  btwGefactureerd: number
  btwTeFactureren: number
  /** Interne kosten bij facturen (onderaanneming, freelancer, materiaal). */
  interneKosten: number
  /** Terugkerende kosten uit Kosten, omgerekend naar die maand. */
  vasteKosten: number
  /** Eenmalige kosten uit Kosten (ook personeel). */
  eenmaligeKosten: number
  /** Kantoor en appointment setters. */
  andereKosten: number
  /** Btw die we terugkrijgen op de kosten uit Kosten (raming uit hun btw-%). */
  btwAftrekbaar: number
}

export type LoonMaand = { key: VennootKey; netto: number; kost: number }

export type PlanMaand = MaandBasis & {
  omzet: number
  kosten: number
  lonen: LoonMaand[]
  loonkost: number
  winst: number
  doelGehaald: boolean
  /** Opgeteld sinds januari. */
  cumulatief: number
  /** Ligt de maand al achter ons (of is het de lopende maand)? */
  voorbij: boolean
}

export type Kwartaal = { q: number; verkoop: number; verkoopTeFactureren: number; aftrekbaar: number; teBetalen: number; betalenOp: string }

export type VennootJaar = { key: VennootKey; naam: string; brutoJaar: number; loon: LoonUitkomst; nettoMaandNu: number }

export type JaarPlan = {
  jaar: number
  maanden: PlanMaand[]
  omzet: number; omzetGefactureerd: number; omzetTeFactureren: number
  interneKosten: number; vasteKosten: number; eenmaligeKosten: number; andereKosten: number
  kosten: number; loonkost: number
  winst: number
  venb: VenbUitkomst
  vennoten: VennootJaar[]
  kwartalen: Kwartaal[]
  doel: { perMaand: number; jaar: number; maandenGehaald: number; gemiddeldTotNu: number; nodigPerMaandRest: number | null; restMaanden: number; verschilJaar: number }
  uitkeren: Record<UitkeerRoute, UitkeerUitkomst>
}

const som = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((t, x) => t + f(x), 0)

/** De btw van een kwartaal betaal je ten laatste de 25ste van de maand na het kwartaal. */
const btwDag = (jaar: number, q: number) => (q === 4 ? `${jaar + 1}-01-25` : `${jaar}-${String(q * 3 + 1).padStart(2, '0')}-25`)

export function planJaar(jaar: number, basis: MaandBasis[], inst: PlanInstellingen, p: FiscaleParams, opts: { boekjaarNr: number; vandaag: string; vvprNaInbreng?: number }): JaarPlan {
  const loonOpts = (k: VennootKey) => ({ gemeentePct: inst.vennoten[k].gemeente_pct, beheerskostPct: inst.beheerskost_pct })
  // Kost per maand van een nettoloon: het jaarloon dat bij dat netto hoort, gedeeld door 12.
  const cache = new Map<string, LoonUitkomst>()
  const loonVoor = (k: VennootKey, nettoMaand: number) => {
    const sleutel = `${k}:${nettoMaand}`
    if (!cache.has(sleutel)) cache.set(sleutel, brutoVoorNetto(nettoMaand * 12, p, loonOpts(k)))
    return cache.get(sleutel)!
  }
  const lopend = opts.vandaag.slice(0, 7)
  let cumul = 0
  const maanden: PlanMaand[] = basis.map((b) => {
    const omzet = b.omzetGefactureerd + b.omzetTeFactureren
    const kosten = b.interneKosten + b.vasteKosten + b.eenmaligeKosten + b.andereKosten
    const lonen: LoonMaand[] = VENNOTEN.map((v) => {
      const netto = nettoIn(inst.vennoten[v.key].lonen, b.maand)
      return { key: v.key, netto, kost: netto > 0 ? loonVoor(v.key, netto).brutoMaand : 0 }
    })
    const loonkost = som(lonen, (l) => l.kost)
    const winst = omzet - kosten - loonkost
    cumul += winst
    return { ...b, omzet, kosten, lonen, loonkost, winst, doelGehaald: winst >= inst.doel_winst_maand, cumulatief: cumul, voorbij: b.maand <= lopend }
  })

  const vennoten: VennootJaar[] = VENNOTEN.map((v) => {
    const brutoJaar = som(maanden, (m) => m.lonen.find((l) => l.key === v.key)?.kost ?? 0)
    return { key: v.key, naam: v.naam, brutoJaar, loon: vanBruto(brutoJaar, p, loonOpts(v.key)), nettoMaandNu: nettoIn(inst.vennoten[v.key].lonen, lopend < `${jaar}-01` ? `${jaar}-01` : lopend > `${jaar}-12` ? `${jaar}-12` : lopend) }
  })

  const winst = som(maanden, (m) => m.winst)
  const venb = vennootschapsbelasting({ boekjaarNr: opts.boekjaarNr, hoogsteBezoldiging: Math.max(0, ...vennoten.map((v) => v.brutoJaar)), winst }, p)

  const kwartalen: Kwartaal[] = [1, 2, 3, 4].map((q) => {
    const ms = maanden.slice((q - 1) * 3, q * 3)
    const verkoop = som(ms, (m) => m.btwGefactureerd)
    const verkoopTeFactureren = som(ms, (m) => m.btwTeFactureren)
    const aftrekbaar = som(ms, (m) => m.btwAftrekbaar)
    return { q, verkoop, verkoopTeFactureren, aftrekbaar, teBetalen: verkoop + verkoopTeFactureren - aftrekbaar, betalenOp: btwDag(jaar, q) }
  })

  const voorbij = maanden.filter((m) => m.voorbij)
  const rest = maanden.filter((m) => !m.voorbij)
  const doelJaar = inst.doel_winst_maand * 12
  const nogNodig = doelJaar - som(voorbij, (m) => m.winst)
  const doel = {
    perMaand: inst.doel_winst_maand,
    jaar: doelJaar,
    maandenGehaald: maanden.filter((m) => m.doelGehaald).length,
    gemiddeldTotNu: voorbij.length ? som(voorbij, (m) => m.winst) / voorbij.length : 0,
    nodigPerMaandRest: rest.length ? nogNodig / rest.length : null,
    restMaanden: rest.length,
    verschilJaar: winst - doelJaar,
  }

  const naVenb = Math.max(0, venb.naBelasting)
  const uit = {
    dividend: uitkeren(naVenb, 'dividend', p),
    vvpr_bis: uitkeren(naVenb, 'vvpr_bis', p, { vvprNaInbreng: opts.vvprNaInbreng }),
    liquidatiereserve: uitkeren(naVenb, 'liquidatiereserve', p),
  }

  return {
    jaar, maanden,
    omzet: som(maanden, (m) => m.omzet), omzetGefactureerd: som(maanden, (m) => m.omzetGefactureerd), omzetTeFactureren: som(maanden, (m) => m.omzetTeFactureren),
    interneKosten: som(maanden, (m) => m.interneKosten), vasteKosten: som(maanden, (m) => m.vasteKosten), eenmaligeKosten: som(maanden, (m) => m.eenmaligeKosten), andereKosten: som(maanden, (m) => m.andereKosten),
    kosten: som(maanden, (m) => m.kosten), loonkost: som(maanden, (m) => m.loonkost),
    winst, venb, vennoten, kwartalen, doel, uitkeren: uit,
  }
}

// ── Advies: meer loon of meer dividend? ──────────────────────────────────────

export type Advies = {
  /** Netto per € 1 winst als loon (rond het huidige loon) en als dividend per route. */
  perEuro: { loon: number; dividend: number; vvpr_bis: number; liquidatiereserve: number }
  /** Beste manier om winst bovenop het loon uit te keren. */
  besteRoute: UitkeerRoute
  /** Bruto jaarloon per vennoot waarboven een extra euro als dividend meer oplevert. */
  omslagBruto: number | null
  omslagNettoMaand: number | null
  scenarios: Scenario[]
  besteScenario: number | null
  /** Bruto kost per vennoot om het doel-nettoloon te halen, en of de winst dat draagt. */
  doelLoon: { nettoMaand: number; loon: LoonUitkomst; kostDrieJaar: number; draagbaar: boolean }
  zinnen: string[]
}

export function advies(plan: JaarPlan, inst: PlanInstellingen, p: FiscaleParams, opts: { boekjaarNr: number; vvprNaInbreng?: number }): Advies {
  const n = VENNOTEN.length
  const winstVoorLonen = plan.winst + plan.loonkost
  const gem = (k: VennootKey) => ({ gemeentePct: inst.vennoten[k].gemeente_pct, beheerskostPct: inst.beheerskost_pct })
  const o = gem('bram')
  const venbPct = plan.venb.kmo.kmo ? p.venb.kmo_pct : p.venb.normaal_pct
  const perEuro = {
    loon: marginaalLoon(Math.max(...plan.vennoten.map((v) => v.brutoJaar), 0), p, o),
    dividend: nettoPerEuroDividend('dividend', venbPct, p),
    vvpr_bis: nettoPerEuroDividend('vvpr_bis', venbPct, p, { vvprNaInbreng: opts.vvprNaInbreng }),
    liquidatiereserve: nettoPerEuroDividend('liquidatiereserve', venbPct, p),
  }
  const routes: UitkeerRoute[] = inst.vvpr_bis === false ? ['dividend', 'liquidatiereserve'] : ['dividend', 'vvpr_bis', 'liquidatiereserve']
  const besteRoute = routes.reduce((a, b) => (perEuro[b] > perEuro[a] ? b : a))
  const omslagBruto = omslagpunt(perEuro[besteRoute], p, o)
  const omslagNettoMaand = omslagBruto === null ? null : vanBruto(omslagBruto, p, o).nettoMaand

  const opties = Array.from(new Set([1000, 1500, 2000, 2500, 3000, 3500, inst.doel_netto_vennoot])).sort((a, b) => a - b)
  const scenarios = opties.map((nettoMaand) => scenario({ nettoMaand, winstVoorLonen, vennoten: n, boekjaarNr: opts.boekjaarNr, vvprNaInbreng: opts.vvprNaInbreng }, p, o))
  let besteScenario: number | null = null
  scenarios.forEach((s, i) => {
    if (!s.haalbaar) return
    if (besteScenario === null || s.perVennoot[besteRoute] > scenarios[besteScenario].perVennoot[besteRoute]) besteScenario = i
  })

  const doelLoonUit = brutoVoorNetto(inst.doel_netto_vennoot * 12, p, o)
  const kostDrieJaar = doelLoonUit.bruto * n
  const doelLoon = { nettoMaand: inst.doel_netto_vennoot, loon: doelLoonUit, kostDrieJaar, draagbaar: winstVoorLonen >= kostDrieJaar }

  const e = (x: number) => `€ ${Math.round(x).toLocaleString('nl-BE')}`
  const c = (x: number) => `${Math.round(x * 100)} cent`
  const zinnen: string[] = []
  zinnen.push(`Een extra € 1 loon levert nu ongeveer ${c(perEuro.loon)} netto op. Dezelfde € 1 winst als ${besteRoute === 'liquidatiereserve' ? 'liquidatiereserve' : besteRoute === 'vvpr_bis' ? 'dividend met VVPR-bis' : 'gewoon dividend'} levert ${c(perEuro[besteRoute])} op (na ${Math.round(venbPct * 100)}% vennootschapsbelasting).`)
  if (omslagBruto !== null && omslagNettoMaand !== null) {
    zinnen.push(perEuro.loon > perEuro[besteRoute]
      ? `Loon blijft voordeliger tot ongeveer ${e(omslagNettoMaand)} netto per maand per vennoot (${e(omslagBruto)} bruto per jaar). Daarboven is winst in de BV laten en later uitkeren goedkoper.`
      : `Boven ongeveer ${e(omslagNettoMaand)} netto per maand per vennoot (${e(omslagBruto)} bruto per jaar) is een extra euro als dividend voordeliger dan als loon.`)
  }
  zinnen.push(doelLoon.draagbaar
    ? `${e(inst.doel_netto_vennoot)} netto per maand voor elk van jullie kost de BV ${e(doelLoonUit.bruto / 12)} per persoon per maand, samen ${e(kostDrieJaar)} per jaar. De winst van dit jaar draagt dat.`
    : `${e(inst.doel_netto_vennoot)} netto per maand voor elk van jullie kost de BV ${e(doelLoonUit.bruto / 12)} per persoon per maand, samen ${e(kostDrieJaar)} per jaar. Daarvoor is de winst vóór lonen van dit jaar (${e(winstVoorLonen)}) nog te klein.`)
  if (!plan.venb.kmo.kmo || opts.boekjaarNr >= p.venb.start_vrijstelling_boekjaren) {
    zinnen.push(`Vanaf boekjaar ${p.venb.start_vrijstelling_boekjaren + 1} moet minstens één vennoot ${e(p.venb.min_bezoldiging)} bruto per jaar krijgen (of minstens de winst), anders betaalt de BV ${Math.round(p.venb.normaal_pct * 100)}% in plaats van ${Math.round(p.venb.kmo_pct * 100)}%.`)
  } else {
    zinnen.push(`De BV zit in boekjaar ${opts.boekjaarNr}: tot en met boekjaar ${p.venb.start_vrijstelling_boekjaren} geldt het verlaagde tarief zonder minimumloon. Daarna moet minstens één vennoot ${e(p.venb.min_bezoldiging)} bruto per jaar krijgen.`)
  }
  zinnen.push(`Een aftrekbare kost van € 1.000 kost de BV netto ${e(1000 * (1 - venbPct))}: je bespaart ${Math.round(venbPct * 100)}% vennootschapsbelasting, maar het geld is wel uitgegeven. Enkel zinvol voor wat je echt nodig hebt.`)
  if (inst.vvpr_bis === null) zinnen.push('VVPR-bis kan enkel als de aandelen uitgegeven zijn tegen een inbreng in geld. Vraag de boekhouder of dat bij de oprichting zo was, en zet het in de instellingen.')
  return { perEuro, besteRoute, omslagBruto, omslagNettoMaand, scenarios, besteScenario, doelLoon, zinnen }
}
