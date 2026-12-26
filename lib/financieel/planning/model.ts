// Financiële planning per maand (24 dec 2026). Puur, zoals belgie.ts: het
// scherm rekent hiermee meteen opnieuw als je een loon of een doel verschuift.
//
// Omzet = wat gefactureerd is plus de verwachte omzet (wat nog te factureren
// is), excl. btw. Het scherm toont beide apart: gefactureerd in het groen, de
// verwachte omzet ernaast; de winst rekent met beide (24 dec 2026, op vraag).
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
  /** Winst per maand na alle kosten en lonen (vóór vennootschapsbelasting), voor een boekjaar zonder eigen jaardoel. */
  doel_winst_maand: number
  /** Winstdoel per boekjaar (sleutel = het boekjaar, bv. "2027"), vóór vennootschapsbelasting. Per maand = doel ÷ aantal maanden. */
  doel_winst_jaar: Record<string, number>
  /** Het nettoloon per vennoot per maand waar we naartoe willen. */
  doel_netto_vennoot: number
  vennoten: Record<VennootKey, VennootInst>
  /** Beheerskost van het sociaal verzekeringsfonds, als fractie (0,0305 = 3,05%). */
  beheerskost_pct: number
  /** Aandelen uitgegeven tegen inbreng in geld (voorwaarde voor VVPR-bis)? null = nog na te vragen. */
  vvpr_bis: boolean | null
  /** Vrijstelling vennootschapsbijdrage voor de eerste drie jaar bevestigd door het fonds? Zolang niet: ze telt als kost. */
  vbijdrage_vrij: boolean
}

export const STANDAARD_PLAN: PlanInstellingen = {
  doel_winst_maand: 10000,
  doel_winst_jaar: { '2027': 300000 },
  doel_netto_vennoot: 2500,
  vennoten: {
    bram: { lonen: [{ vanaf: '2027-01', netto: 1000 }], gemeente_pct: 0.07, aandeel_pct: 1 / 3 },
    marco: { lonen: [{ vanaf: '2027-01', netto: 1000 }], gemeente_pct: 0.07, aandeel_pct: 1 / 3 },
    chiara: { lonen: [{ vanaf: '2027-01', netto: 1000 }], gemeente_pct: 0.07, aandeel_pct: 1 / 3 },
  },
  beheerskost_pct: 0.0305,
  vvpr_bis: null,
  vbijdrage_vrij: false,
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
  if (r.doel_winst_jaar && typeof r.doel_winst_jaar === 'object') {
    for (const [j, v] of Object.entries(r.doel_winst_jaar as Record<string, unknown>)) {
      const n = /^\d{4}$/.test(j) ? getal(v, 0, 1_000_000_000) : null
      if (n !== null) uit.doel_winst_jaar[j] = n
    }
  }
  uit.doel_netto_vennoot = getal(r.doel_netto_vennoot, 0, 1_000_000) ?? uit.doel_netto_vennoot
  uit.beheerskost_pct = getal(r.beheerskost_pct, 0, 0.1) ?? uit.beheerskost_pct
  uit.vvpr_bis = typeof r.vvpr_bis === 'boolean' ? r.vvpr_bis : null
  uit.vbijdrage_vrij = r.vbijdrage_vrij === true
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
  /** Budget van de vennoten (Uitgaven vennoten): voorbij = wat uitgegeven werd, lopend en later = het hele budget. */
  budgetVennoten?: number
  /** Btw die we terugkrijgen op de kosten uit Kosten (raming uit hun btw-%). */
  btwAftrekbaar: number
}

export type LoonMaand = { key: VennootKey; netto: number; kost: number }

/** Vennootschapsbijdrage van een bijdragejaar, met de maand waarin ze betaald moet zijn. */
export type Vbijdrage = { jaar: number; dag: string; bedrag: number; vrijAangevraagd: boolean }
export type VbijdrageInPlan = Vbijdrage & { telt: boolean; /** Telt niet vanzelf: de betaalde bijdrage staat bij de kosten. */ viaKosten?: boolean }

export type PlanMaand = MaandBasis & {
  /** Gefactureerd + verwacht (nog te factureren). */
  omzet: number
  /** Vennootschapsbijdrage die in deze maand betaald moet zijn (zit in kosten). */
  vbijdrage: number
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

export type Kwartaal = { q: number; jaar: number; verkoop: number; verkoopTeFactureren: number; aftrekbaar: number; teBetalen: number; betalenOp: string }

export type VennootJaar = { key: VennootKey; naam: string; brutoJaar: number; loon: LoonUitkomst; nettoMaandNu: number }

export type JaarPlan = {
  jaar: number
  maanden: PlanMaand[]
  omzet: number; omzetGefactureerd: number; omzetTeFactureren: number
  interneKosten: number; vasteKosten: number; eenmaligeKosten: number; andereKosten: number; budgetVennoten: number
  vbijdrage: number; vbijdragen: VbijdrageInPlan[]
  kosten: number; loonkost: number
  winst: number
  venb: VenbUitkomst
  vennoten: VennootJaar[]
  kwartalen: Kwartaal[]
  /** De stand als het boekjaar vandaag zou sluiten (maanden tot en met deze maand). */
  nu: StandNu
  doel: { perMaand: number; jaar: number; eigen: boolean; totNu: number; maandenGehaald: number; gemiddeldTotNu: number; nodigPerMaandRest: number | null; restMaanden: number; verschilJaar: number }
  uitkeren: Record<UitkeerRoute, UitkeerUitkomst>
}

const som = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((t, x) => t + f(x), 0)

/** De btw van een kwartaal betaal je ten laatste de 25ste van de maand na het kwartaal. */
const btwDag = (jaar: number, q: number) => (q === 4 ? `${jaar + 1}-01-25` : `${jaar}-${String(q * 3 + 1).padStart(2, '0')}-25`)

/** Het winstdoel van een boekjaar: een eigen jaardoel, anders het doel per maand × het aantal maanden. */
export function doelVanBoekjaar(inst: PlanInstellingen, jaar: number, aantalMaanden: number): { jaar: number; perMaand: number; eigen: boolean } {
  const n = Math.max(1, aantalMaanden)
  const eigen = inst.doel_winst_jaar?.[String(jaar)]
  if (typeof eigen === 'number' && eigen > 0) return { jaar: eigen, perMaand: eigen / n, eigen: true }
  return { jaar: inst.doel_winst_maand * n, perMaand: inst.doel_winst_maand, eigen: false }
}

/** De maanden tot en met deze maand, opgeteld, met de vennootschapsbelasting daarop. */
export type StandNu = {
  maanden: number
  /** De laatste maand die meetelt (null = het boekjaar begint later). */
  tot: string | null
  omzetGefactureerd: number
  omzetTeFactureren: number
  omzet: number
  kosten: number
  loonkost: number
  winst: number
  venb: VenbUitkomst
}

export type PlanOpties = {
  boekjaarNr: number
  vandaag: string
  vvprNaInbreng?: number
  /** Parameters van het aanslagjaar voor de vennootschapsbelasting (anders p). */
  pVenb?: FiscaleParams
  /** Vennootschapsbijdragen die in het boekjaar vallen. */
  vbijdragen?: Vbijdrage[]
  /** false = de bijdrage telt niet vanzelf: ze staat bij de kosten zodra ze betaald is. */
  vbijdrageInKosten?: boolean
}

/**
 * Het plan van één boekjaar: `jaar` is het boekjaar (genoemd naar het jaar
 * waarin het afsluit), `basis` de maanden die erin vallen, in volgorde.
 */
export function planJaar(jaar: number, basis: MaandBasis[], inst: PlanInstellingen, p: FiscaleParams, opts: PlanOpties): JaarPlan {
  const loonOpts = (k: VennootKey) => ({ gemeentePct: inst.vennoten[k].gemeente_pct, beheerskostPct: inst.beheerskost_pct })
  // Kost per maand van een nettoloon: het jaarloon dat bij dat netto hoort, gedeeld door 12.
  const cache = new Map<string, LoonUitkomst>()
  const loonVoor = (k: VennootKey, nettoMaand: number) => {
    const sleutel = `${k}:${nettoMaand}`
    if (!cache.has(sleutel)) cache.set(sleutel, brutoVoorNetto(nettoMaand * 12, p, loonOpts(k)))
    return cache.get(sleutel)!
  }
  const lopend = opts.vandaag.slice(0, 7)
  const vbijdragen: VbijdrageInPlan[] = (opts.vbijdragen ?? [])
    .filter((v) => basis.some((b) => b.maand === v.dag.slice(0, 7)))
    .map((v) => ({ ...v, telt: opts.vbijdrageInKosten !== false && !(inst.vbijdrage_vrij && v.vrijAangevraagd), viaKosten: opts.vbijdrageInKosten === false }))
  const doelBj = doelVanBoekjaar(inst, jaar, basis.length)
  let cumul = 0
  const maanden: PlanMaand[] = basis.map((ruw) => {
    // Een maand die voorbij is, telt enkel wat gefactureerd is; verwacht is
    // enkel voor deze maand en later (24 dec 2026, op vraag).
    const b = ruw.maand < lopend ? { ...ruw, omzetTeFactureren: 0, btwTeFactureren: 0 } : ruw
    const omzet = b.omzetGefactureerd + b.omzetTeFactureren
    const vbijdrage = som(vbijdragen.filter((v) => v.telt && v.dag.slice(0, 7) === b.maand), (v) => v.bedrag)
    const kosten = b.interneKosten + b.vasteKosten + b.eenmaligeKosten + b.andereKosten + (b.budgetVennoten ?? 0) + vbijdrage
    const lonen: LoonMaand[] = VENNOTEN.map((v) => {
      const netto = nettoIn(inst.vennoten[v.key].lonen, b.maand)
      return { key: v.key, netto, kost: netto > 0 ? loonVoor(v.key, netto).brutoMaand : 0 }
    })
    const loonkost = som(lonen, (l) => l.kost)
    const winst = omzet - kosten - loonkost
    cumul += winst
    return { ...b, omzet, vbijdrage, kosten, lonen, loonkost, winst, doelGehaald: winst >= doelBj.perMaand, cumulatief: cumul, voorbij: b.maand <= lopend }
  })

  const eerste = maanden[0]?.maand ?? `${jaar}-01`
  const laatste = maanden[maanden.length - 1]?.maand ?? `${jaar}-12`
  const vennoten: VennootJaar[] = VENNOTEN.map((v) => {
    const brutoJaar = som(maanden, (m) => m.lonen.find((l) => l.key === v.key)?.kost ?? 0)
    return { key: v.key, naam: v.naam, brutoJaar, loon: vanBruto(brutoJaar, p, loonOpts(v.key)), nettoMaandNu: nettoIn(inst.vennoten[v.key].lonen, lopend < eerste ? eerste : lopend > laatste ? laatste : lopend) }
  })

  const winst = som(maanden, (m) => m.winst)
  const venb = vennootschapsbelasting({ boekjaarNr: opts.boekjaarNr, hoogsteBezoldiging: Math.max(0, ...vennoten.map((v) => v.brutoJaar)), winst }, opts.pVenb ?? p)

  // Btw per kalenderkwartaal, ook als het boekjaar niet in januari begint.
  const perQ = new Map<string, PlanMaand[]>()
  for (const m of maanden) {
    const k = `${m.maand.slice(0, 4)}-${Math.ceil(Number(m.maand.slice(5, 7)) / 3)}`
    perQ.set(k, [...(perQ.get(k) ?? []), m])
  }
  const kwartalen: Kwartaal[] = Array.from(perQ.entries()).map(([k, ms]) => {
    const [qj, q] = k.split('-').map(Number)
    const verkoop = som(ms, (m) => m.btwGefactureerd)
    const verkoopTeFactureren = som(ms, (m) => m.btwTeFactureren)
    const aftrekbaar = som(ms, (m) => m.btwAftrekbaar)
    return { q, jaar: qj, verkoop, verkoopTeFactureren, aftrekbaar, teBetalen: verkoop + verkoopTeFactureren - aftrekbaar, betalenOp: btwDag(qj, q) }
  })

  const voorbij = maanden.filter((m) => m.voorbij)
  const rest = maanden.filter((m) => !m.voorbij)
  const doelJaar = doelBj.jaar
  const winstTotNu = som(voorbij, (m) => m.winst)
  const nogNodig = doelJaar - winstTotNu
  const doel = {
    perMaand: doelBj.perMaand,
    jaar: doelJaar,
    eigen: doelBj.eigen,
    totNu: winstTotNu,
    maandenGehaald: maanden.filter((m) => m.doelGehaald).length,
    gemiddeldTotNu: voorbij.length ? som(voorbij, (m) => m.winst) / voorbij.length : 0,
    nodigPerMaandRest: rest.length ? nogNodig / rest.length : null,
    restMaanden: rest.length,
    verschilJaar: winst - doelJaar,
  }

  // Als het boekjaar vandaag zou sluiten: de maanden tot en met deze maand.
  const brutoTotNu = (k: VennootKey) => som(voorbij, (m) => m.lonen.find((l) => l.key === k)?.kost ?? 0)
  const nu: StandNu = {
    maanden: voorbij.length,
    tot: voorbij.length ? voorbij[voorbij.length - 1].maand : null,
    omzetGefactureerd: som(voorbij, (m) => m.omzetGefactureerd), omzetTeFactureren: som(voorbij, (m) => m.omzetTeFactureren),
    omzet: som(voorbij, (m) => m.omzet), kosten: som(voorbij, (m) => m.kosten), loonkost: som(voorbij, (m) => m.loonkost),
    winst: winstTotNu,
    venb: vennootschapsbelasting({ boekjaarNr: opts.boekjaarNr, hoogsteBezoldiging: Math.max(0, ...VENNOTEN.map((v) => brutoTotNu(v.key))), winst: winstTotNu }, opts.pVenb ?? p),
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
    budgetVennoten: som(maanden, (m) => m.budgetVennoten ?? 0),
    interneKosten: som(maanden, (m) => m.interneKosten), vasteKosten: som(maanden, (m) => m.vasteKosten), eenmaligeKosten: som(maanden, (m) => m.eenmaligeKosten), andereKosten: som(maanden, (m) => m.andereKosten),
    vbijdrage: som(maanden, (m) => m.vbijdrage), vbijdragen,
    kosten: som(maanden, (m) => m.kosten), loonkost: som(maanden, (m) => m.loonkost),
    winst, venb, vennoten, kwartalen, doel, nu, uitkeren: uit,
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

export function advies(plan: JaarPlan, inst: PlanInstellingen, p: FiscaleParams, opts: { boekjaarNr: number; vvprNaInbreng?: number; pVenb?: FiscaleParams; vvprVanafLabel?: number | null }): Advies {
  const n = VENNOTEN.length
  const pv = opts.pVenb ?? p
  const winstVoorLonen = plan.winst + plan.loonkost
  const gem = (k: VennootKey) => ({ gemeentePct: inst.vennoten[k].gemeente_pct, beheerskostPct: inst.beheerskost_pct })
  const o = gem('bram')
  const venbPct = plan.venb.kmo.kmo ? pv.venb.kmo_pct : pv.venb.normaal_pct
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
  if (!plan.venb.kmo.kmo || opts.boekjaarNr >= pv.venb.start_vrijstelling_boekjaren) {
    zinnen.push(`Vanaf boekjaar ${pv.venb.start_vrijstelling_boekjaren + 1} van de BV moet minstens één vennoot ${e(pv.venb.min_bezoldiging)} bruto per jaar krijgen (of minstens de winst), anders betaalt de BV ${Math.round(pv.venb.normaal_pct * 100)}% in plaats van ${Math.round(pv.venb.kmo_pct * 100)}%.`)
  } else {
    zinnen.push(`Dit is boekjaar ${opts.boekjaarNr} van de BV: tot en met boekjaar ${pv.venb.start_vrijstelling_boekjaren} geldt het verlaagde tarief zonder minimumloon. Daarna moet minstens één vennoot ${e(pv.venb.min_bezoldiging)} bruto per jaar krijgen.`)
  }
  const vv = plan.uitkeren.vvpr_bis.later
  if (vv && inst.vvpr_bis !== false) {
    zinnen.push(`Met VVPR-bis gaat de belasting op dividend van 30% naar ${Math.round(vv.tarief * 100)}%${opts.vvprVanafLabel ? ` vanaf de winstverdeling van boekjaar ${opts.vvprVanafLabel}` : ''}, ook voor winst die je tot dan in de BV laat staan. Een liquidatiereserve komt ook op ongeveer ${Math.round(plan.uitkeren.liquidatiereserve.tarief * 100)}%, maar je betaalt 10% meteen en wacht 3 jaar per reserve.`)
  }
  zinnen.push(`Een aftrekbare kost van € 1.000 kost de BV netto ${e(1000 * (1 - venbPct))}: je bespaart ${Math.round(venbPct * 100)}% vennootschapsbelasting, maar het geld is wel uitgegeven. Enkel zinvol voor wat je echt nodig hebt.`)
  if (inst.vvpr_bis === null) zinnen.push('VVPR-bis kan enkel als de aandelen uitgegeven zijn tegen een inbreng in geld. Vraag de boekhouder of dat bij de oprichting zo was, en zet het in de instellingen.')
  return { perEuro, besteRoute, omslagBruto, omslagNettoMaand, scenarios, besteScenario, doelLoon, zinnen }
}

// ── Voorwaarden voor het verlaagde tarief (20%) ──────────────────────────────

export type Voorwaarde = { key: string; titel: string; uitleg: string; stand: 'ok' | 'let_op' | 'niet' }

/** Kleine vennootschap (art. 1:24 WVV): hoogstens één van deze drie overschreden. */
export const KLEIN = { omzet: 11_250_000, balans: 6_000_000, werknemers: 50 }

/**
 * De voorwaarden om 20% te betalen op de eerste € 100.000 (art. 215 WIB 92, vanaf
 * aanslagjaar 2027). Wat de app kent rekent ze na (omzet, loon, aandelen); de
 * rest staat er met de grens erbij.
 */
export function voorwaardenKmo(plan: JaarPlan, inst: PlanInstellingen, pv: FiscaleParams, boekjaarNr: number): Voorwaarde[] {
  const e = (x: number) => `€ ${Math.round(x).toLocaleString('nl-BE')}`
  const n = Math.max(1, plan.maanden.length)
  const omzetJaar = (plan.omzet / n) * 12
  const hoogste = Math.max(0, ...plan.vennoten.map((v) => v.brutoJaar))
  const samenBruto = plan.vennoten.reduce((t, v) => t + v.brutoJaar, 0)
  const aandelen = VENNOTEN.reduce((t, v) => t + inst.vennoten[v.key].aandeel_pct, 0)
  const start = pv.venb.start_vrijstelling_boekjaren
  const uit: Voorwaarde[] = []
  uit.push({
    key: 'klein', titel: 'Kleine vennootschap',
    stand: omzetJaar <= KLEIN.omzet ? 'ok' : 'let_op',
    uitleg: `Hoogstens één van drie grenzen overschrijden: ${e(KLEIN.omzet)} omzet (nu ${e(plan.omzet)} in dit boekjaar), ${e(KLEIN.balans)} balanstotaal en ${KLEIN.werknemers} werknemers gemiddeld.`,
  })
  if (boekjaarNr >= 1 && boekjaarNr <= start) {
    uit.push({
      key: 'loon', titel: 'Minimumbezoldiging bedrijfsleider',
      stand: 'let_op',
      uitleg: `Boekjaar ${boekjaarNr} van de BV: de eerste ${start} belastbare tijdperken geldt het minimum nog niet. Vanaf boekjaar ${start + 1} moet minstens één vennoot ${e(pv.venb.min_bezoldiging)} bruto per jaar krijgen (of minstens de winst). Let op: liep dezelfde activiteit al als eenmanszaak, dan kan die termijn al vanaf dat begin tellen. Vraag het na bij de boekhouder.`,
    })
  } else {
    const ok = hoogste >= pv.venb.min_bezoldiging || (plan.winst > 0 && hoogste >= plan.winst)
    uit.push({
      key: 'loon', titel: 'Minimumbezoldiging bedrijfsleider',
      stand: ok ? 'ok' : 'niet',
      uitleg: ok
        ? `Minstens één vennoot krijgt ${e(hoogste)} bruto (minimum ${e(pv.venb.min_bezoldiging)}, of minstens de winst).`
        : `Minstens één vennoot moet ${e(pv.venb.min_bezoldiging)} bruto per jaar krijgen, of minstens de winst (${e(Math.max(0, plan.winst))}). Nu is het hoogste ${e(hoogste)}. Zonder: 25% in plaats van 20%.`,
    })
  }
  uit.push({
    key: 'aandelen', titel: 'Aandelen voor minstens de helft bij natuurlijke personen',
    stand: aandelen >= 0.5 ? 'ok' : 'niet',
    uitleg: `Hoogstens de helft van de aandelen mag van een andere vennootschap zijn. Bram, Marco en Chiara hebben samen ${Math.round(aandelen * 100)}% (Instellingen).`,
  })
  uit.push({
    key: 'financieel', titel: 'Geen financiële vennootschap',
    stand: 'ok',
    uitleg: 'In orde zolang de BV geen aandelen van andere vennootschappen heeft die meer waard zijn dan de helft van het kapitaal plus de belaste reserves (deelnemingen van meer dan 75% tellen niet mee).',
  })
  uit.push({
    key: 'voordelen', titel: 'Voordelen van alle aard hoogstens 20% van de bezoldiging',
    stand: samenBruto > 0 ? 'ok' : 'let_op',
    uitleg: samenBruto > 0
      ? `Bedrijfswagen, gsm, laptop of woning van de BV tellen als voordeel. Voor alle bedrijfsleiders samen hoogstens 20% van de bruto bezoldiging: met ${e(samenBruto)} bruto is dat ${e(samenBruto * 0.2)} per jaar. Daarboven verlies je het verlaagde tarief op de hele winst. Ook voor starters.`
      : 'Bedrijfswagen, gsm, laptop of woning van de BV tellen als voordeel, en mogen samen hoogstens 20% van de bruto bezoldiging zijn. Zonder loon is elk voordeel te veel. Ook voor starters.',
  })
  return uit
}

// ── Rekenmodule: zoveel winst, zoveel loon, wat blijft er privé over? ───────

export type SimRoute = UitkeerRoute | 'sparen'
export type SimInvoer = {
  /** Winst na alle kosten, vóór de lonen van de vennoten. */
  winstVoorLonen: number
  /** Nettoloon per maand, voor elke vennoot met loon hetzelfde. */
  nettoMaand: number
  /** Wie loon krijgt (standaard alle drie). */
  metLoon?: VennootKey[]
  route: SimRoute
  boekjaarNr: number
  /** Aantal boekjaren na dat van de inbreng (VVPR-bis). */
  vvprNaInbreng: number
}
export type SimVennoot = { key: VennootKey; naam: string; loon: number; uitkering: number; minSociaal: number; totaal: number }
export type SimUitkomst = {
  invoer: SimInvoer
  loon: LoonUitkomst
  /** Kost van de lonen voor de BV, voor alle vennoten samen. */
  loonkost: number
  winstVoorBelasting: number
  venb: VenbUitkomst
  naVenb: number
  uitkering: UitkeerUitkomst | null
  /** Wat in de BV blijft (enkel bij sparen). */
  inBv: number
  perVennoot: SimVennoot[]
  prive: number
  belasting: { venb: number; sociaal: number; pb: number; uitkering: number; totaal: number }
  haalbaar: boolean
}

/**
 * Zoveel winst vóór lonen, zoveel nettoloon voor elke vennoot, de rest via één
 * route: wat houden jullie privé over en wat gaat naar de staat. Zonder loon
 * betaal je als zelfstandige toch de minimumbijdrage (privé).
 */
export function simuleer(inv: SimInvoer, inst: PlanInstellingen, p: FiscaleParams, pVenb: FiscaleParams = p): SimUitkomst {
  const o = { gemeentePct: inst.vennoten.bram.gemeente_pct, beheerskostPct: inst.beheerskost_pct }
  const loon = brutoVoorNetto(Math.max(0, inv.nettoMaand) * 12, p, o)
  const met = new Set(inv.metLoon ?? VENNOTEN.map((v) => v.key))
  const n = VENNOTEN.filter((v) => met.has(v.key)).length
  const loonkost = loon.bruto * n
  const winstVoorBelasting = inv.winstVoorLonen - loonkost
  const venb = vennootschapsbelasting({ boekjaarNr: inv.boekjaarNr, hoogsteBezoldiging: n ? loon.bruto : 0, winst: winstVoorBelasting }, pVenb)
  const naVenb = Math.max(0, venb.naBelasting)
  const uitkering = inv.route === 'sparen' ? null : uitkeren(naVenb, inv.route, p, { vvprNaInbreng: inv.vvprNaInbreng })
  const minimum = p.sociaal.min_kwartaal * 4 * (1 + inst.beheerskost_pct)
  const perVennoot: SimVennoot[] = VENNOTEN.map((v) => {
    const heeft = met.has(v.key) && loon.bruto > 0
    const deel = uitkering ? uitkering.netto * inst.vennoten[v.key].aandeel_pct : 0
    const minSociaal = heeft ? 0 : minimum
    const netto = heeft ? loon.netto : 0
    return { key: v.key, naam: v.naam, loon: netto, uitkering: deel, minSociaal, totaal: netto + deel - minSociaal }
  })
  const sociaal = loon.sociaal.totaal * n + som(perVennoot, (v) => v.minSociaal)
  const pb = loon.pb.totaal * n
  const venbB = Math.max(0, venb.belasting)
  const uitB = uitkering?.belasting ?? 0
  return {
    invoer: inv, loon, loonkost, winstVoorBelasting, venb, naVenb, uitkering,
    inBv: uitkering ? 0 : naVenb,
    perVennoot, prive: som(perVennoot, (v) => v.totaal),
    belasting: { venb: venbB, sociaal, pb, uitkering: uitB, totaal: venbB + sociaal + pb + uitB },
    haalbaar: winstVoorBelasting >= 0,
  }
}

/** Het nettoloon en de route die samen het meest privé opleveren (in stappen van € 50). */
export function besteSimulatie(inv: Omit<SimInvoer, 'nettoMaand' | 'route'>, routes: UitkeerRoute[], inst: PlanInstellingen, p: FiscaleParams, pVenb: FiscaleParams = p, stap = 50): SimUitkomst | null {
  let beste: SimUitkomst | null = null
  for (let netto = 0; netto <= 20_000; netto += stap) {
    const eerste = simuleer({ ...inv, nettoMaand: netto, route: routes[0] }, inst, p, pVenb)
    if (!eerste.haalbaar) break
    for (const r of routes) {
      const u = r === routes[0] ? eerste : simuleer({ ...inv, nettoMaand: netto, route: r }, inst, p, pVenb)
      if (!beste || u.prive > beste.prive + 0.5) beste = u
    }
  }
  return beste
}
