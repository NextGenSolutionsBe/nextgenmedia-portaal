/**
 * Doelen en capaciteit (nieuwe werking fase 8). Pure regels, getest in
 * tests/doelen-fase8.test.ts. Alle getallen komen uit de databank of uit
 * Instellingen → Werking → Doelen; niets staat vast in de code.
 */
import type { Bouwer, DoelInstellingen } from '@/lib/werking/instellingen'

// ── Trechter Solutions ──────────────────────────────────────────────────────

/** De volgorde van de verkoop bij Solutions (sleutels uit ngs_deals.fase). */
export const RANG: Record<string, number> = { afspraak: 0, voorstel: 1, opvolgen: 1, audit: 2, opvolgen_rapport: 2, won: 3 }

/** Hoe ver raakte een deal? Het hoogste uit de fasegeschiedenis en de fase van nu (lost telt niet). */
export function hoogsteRang(fases: (string | null | undefined)[]): number {
  return Math.max(-1, ...fases.map((f) => (f && f in RANG ? RANG[f] : -1)))
}

export type TrechterStap = { key: 'belletje_afspraak' | 'afspraak_voorstel' | 'voorstel_audit' | 'audit_implementatie'; label: string; van: number; naar: number; pct: number | null; doel: number | null }
export type Trechter = {
  belletjes: number; afspraken: number; voorstellen: number; audits: number; implementaties: number
  stappen: TrechterStap[]
  workflowsPerKlant: number | null; prijsPerWorkflow: number | null
}

const pct = (naar: number, van: number) => (van > 0 ? Math.round((naar / van) * 1000) / 10 : null)
const rond1 = (n: number) => Math.round(n * 10) / 10

/**
 * Trechter over een periode: belletjes uit de ABM-notities van Solutions, de
 * deals die in de periode binnenkwamen en hoe ver ze raakten, en uit de
 * workflows het gemiddelde aantal per klant en de gemiddelde prijs.
 */
export function trechterSolutions(
  belletjes: number,
  deals: { rang: number }[],
  workflows: { deal_id: string | null; prijs: number | null }[],
  doel: DoelInstellingen['trechter_doel'],
): Trechter {
  const n = (r: number) => deals.filter((d) => d.rang >= r).length
  const afspraken = n(0), voorstellen = n(1), audits = n(2), implementaties = n(3)
  const perDeal = new Map<string, number>()
  for (const w of workflows) if (w.deal_id) perDeal.set(w.deal_id, (perDeal.get(w.deal_id) ?? 0) + 1)
  const prijzen = workflows.map((w) => Number(w.prijs)).filter((x) => Number.isFinite(x) && x > 0)
  return {
    belletjes, afspraken, voorstellen, audits, implementaties,
    stappen: [
      { key: 'belletje_afspraak', label: 'Belletje → afspraak', van: belletjes, naar: afspraken, pct: pct(afspraken, belletjes), doel: doel.belletje_afspraak },
      { key: 'afspraak_voorstel', label: 'Afspraak → voorstel', van: afspraken, naar: voorstellen, pct: pct(voorstellen, afspraken), doel: doel.afspraak_voorstel },
      { key: 'voorstel_audit', label: 'Voorstel → audit', van: voorstellen, naar: audits, pct: pct(audits, voorstellen), doel: null },
      { key: 'audit_implementatie', label: 'Audit → implementatie', van: audits, naar: implementaties, pct: pct(implementaties, audits), doel: null },
    ],
    workflowsPerKlant: perDeal.size ? rond1([...perDeal.values()].reduce((s, x) => s + x, 0) / perDeal.size) : null,
    prijsPerWorkflow: prijzen.length ? Math.round(prijzen.reduce((s, x) => s + x, 0) / prijzen.length) : null,
  }
}

// ── Doelcalculator ──────────────────────────────────────────────────────────

export type Bron = 'gegevens' | 'doel' | 'aanname'
export type Gebruikt = { waarde: number; bron: Bron }
/** Voorstel → audit in twee scenario's naast elkaar (versie 3, fase 5): voorzichtig en goed. */
export type Scenario = 'voorzichtig' | 'goed'
export const SCENARIO_LABEL: Record<Scenario, string> = { voorzichtig: 'Voorzichtig', goed: 'Goed' }
export type Calculator = {
  jaar: number; jaardoel: number; terugkerend: number; nieuwNodig: number
  scenario: Scenario
  /** Omzet per klant: workflows per klant × prijs per workflow, of (zolang die ontbreken) de aanname omzet per klant. */
  omzetPerKlant: Gebruikt | null
  /** Per stap de conversie (in %) en waar ze vandaan komt; null = ontbreekt. */
  conversies: Record<TrechterStap['key'], Gebruikt | null>
  workflowsPerKlant: Gebruikt | null; prijsPerWorkflow: Gebruikt | null
  ontbreekt: string[]
  /** Per week nodig om het jaardoel te halen (null als er iets ontbreekt). */
  nodig: { klanten: number; audits: number; voorstellen: number; afspraken: number; belletjes: number; workflows: number | null } | null
  /** Met het ritme van nu (gemiddelde belletjes per week van de laatste 13 weken). */
  ritme: { belletjesPerWeek: number; verwacht: number | null }
  /** Volstaat het aantal belletjes uit de scorecard (bv. 150 per week)? */
  doelBelletjes: number | null
  volstaat: boolean | null
}

/**
 * Van jaardoel terug naar belletjes per week. De terugkerende omzet (Media en
 * Care) gaat eerst van het doel af. Elke stap gebruikt de echte conversie als
 * er genoeg gevallen zijn (`min_gegevens`), anders het doel uit de instellingen
 * (belletje → afspraak, afspraak → voorstel) of een ingevulde aanname (een
 * schatting). Voorstel → audit heeft twee scenario's (voorzichtig en goed). Zolang
 * workflows per klant of prijs per workflow ontbreken, rekent hij met de omzet per
 * klant. Ontbreekt er iets, dan zegt de calculator wat en rekent hij niet verder.
 */
export function doelCalculator(i: {
  jaar: number; jaardoel: number; terugkerendPerJaar: number; trechter: Trechter; belletjesPerWeek: number
  doelBelletjes: number | null; inst: DoelInstellingen; wekenPerJaar?: number; scenario?: Scenario
}): Calculator {
  const scenario: Scenario = i.scenario ?? 'voorzichtig'
  const W = i.wekenPerJaar ?? 52
  const t = i.trechter, a = i.inst.aannames, min = i.inst.min_gegevens
  const stap = (k: TrechterStap['key']): Gebruikt | null => {
    const s = t.stappen.find((x) => x.key === k)!
    if (s.van >= min && s.pct !== null && s.pct > 0) return { waarde: s.pct, bron: 'gegevens' }
    if (s.doel) return { waarde: s.doel, bron: 'doel' }
    const aanname = k === 'voorstel_audit' ? (scenario === 'goed' ? a.voorstel_audit_goed ?? a.voorstel_audit : a.voorstel_audit) : k === 'audit_implementatie' ? a.audit_implementatie : null
    return aanname ? { waarde: aanname, bron: 'aanname' } : null
  }
  const conversies = {
    belletje_afspraak: stap('belletje_afspraak'), afspraak_voorstel: stap('afspraak_voorstel'),
    voorstel_audit: stap('voorstel_audit'), audit_implementatie: stap('audit_implementatie'),
  }
  const klantenMetWorkflows = t.workflowsPerKlant !== null ? t.implementaties : 0
  const wpk: Gebruikt | null = t.workflowsPerKlant !== null && klantenMetWorkflows >= Math.min(min, 3) ? { waarde: t.workflowsPerKlant, bron: 'gegevens' } : a.workflows_per_klant ? { waarde: a.workflows_per_klant, bron: 'aanname' } : null
  const ppw: Gebruikt | null = t.prijsPerWorkflow !== null && klantenMetWorkflows >= Math.min(min, 3) ? { waarde: t.prijsPerWorkflow, bron: 'gegevens' } : a.prijs_per_workflow ? { waarde: a.prijs_per_workflow, bron: 'aanname' } : null

  const ontbreekt: string[] = []
  const LABEL: Record<TrechterStap['key'], string> = { belletje_afspraak: 'belletje → afspraak', afspraak_voorstel: 'afspraak → voorstel', voorstel_audit: 'voorstel → audit', audit_implementatie: 'audit → implementatie' }
  for (const k of Object.keys(conversies) as TrechterStap['key'][]) if (!conversies[k]) ontbreekt.push(`conversie ${LABEL[k]}`)
  // Omzet per klant: uit workflows × prijs als beide er zijn, anders de aanname omzet per klant.
  const opk: Gebruikt | null = wpk && ppw
    ? { waarde: Math.round(wpk.waarde * ppw.waarde), bron: wpk.bron === 'gegevens' && ppw.bron === 'gegevens' ? 'gegevens' : 'aanname' }
    : a.omzet_per_klant ? { waarde: a.omzet_per_klant, bron: 'aanname' } : null
  if (!opk) { if (!wpk) ontbreekt.push('workflows per klant'); if (!ppw) ontbreekt.push('prijs per workflow') }

  const terugkerend = Math.round(i.terugkerendPerJaar)
  const nieuwNodig = Math.max(0, Math.round(i.jaardoel - terugkerend))
  const basis = { jaar: i.jaar, jaardoel: i.jaardoel, terugkerend, nieuwNodig, scenario, omzetPerKlant: opk, conversies, workflowsPerKlant: wpk, prijsPerWorkflow: ppw, ontbreekt, doelBelletjes: i.doelBelletjes }
  const bpw = rond1(i.belletjesPerWeek)
  if (ontbreekt.length) return { ...basis, nodig: null, ritme: { belletjesPerWeek: bpw, verwacht: null }, volstaat: null }

  const c = (k: TrechterStap['key']) => conversies[k]!.waarde / 100
  const perKlant = opk!.waarde
  const klanten = nieuwNodig / perKlant / W
  const audits = klanten / c('audit_implementatie')
  const voorstellen = audits / c('voorstel_audit')
  const afspraken = voorstellen / c('afspraak_voorstel')
  const belletjes = afspraken / c('belletje_afspraak')
  const r = (n: number) => Math.ceil(n * 10) / 10
  const verwacht = Math.round(terugkerend + bpw * c('belletje_afspraak') * c('afspraak_voorstel') * c('voorstel_audit') * c('audit_implementatie') * perKlant * W)
  return {
    ...basis,
    nodig: { klanten: r(klanten), audits: r(audits), voorstellen: r(voorstellen), afspraken: r(afspraken), belletjes: Math.ceil(belletjes), workflows: wpk ? r(klanten * wpk.waarde) : null },
    ritme: { belletjesPerWeek: bpw, verwacht },
    volstaat: i.doelBelletjes ? i.doelBelletjes >= Math.ceil(belletjes) : null,
  }
}

/** Welk jaardoel geldt: het eerste jaar vanaf vandaag waarvoor er een doel is. */
export function jaardoelVoor(jaardoelen: DoelInstellingen['jaardoelen'], vandaag: string, gekozen?: number | null): { jaar: number; bedrag: number } | null {
  if (gekozen) return jaardoelen.find((j) => j.jaar === gekozen) ?? null
  const nu = Number(vandaag.slice(0, 4))
  return jaardoelen.find((j) => j.jaar >= nu) ?? jaardoelen[jaardoelen.length - 1] ?? null
}

// ── Bouwcapaciteit ──────────────────────────────────────────────────────────

export type CapaciteitRij = { naam: string; gepland: number; capaciteit: number | null; rood: boolean; workflows: string[] }

/**
 * Per uitvoerder: workflows die gepland staan of in bouw zijn, tegenover wat hij
 * aankan (workflows tegelijk × dagen per week / 5). Zonder ingestelde capaciteit
 * kleurt niets rood. Workflows van wie niet in de lijst staat, komen er toch bij.
 */
export function capaciteit(bouwers: Bouwer[], workflows: { naam: string; verantwoordelijke: string | null; fase: string | null }[], standaard: string): CapaciteitRij[] {
  const lopend = workflows.filter((w) => w.fase === 'gepland' || w.fase === 'bouw')
  const sleutel = (n: string) => n.trim().toLowerCase()
  const rijen = new Map<string, CapaciteitRij>()
  for (const b of bouwers) {
    const cap = b.tegelijk ? Math.round(b.tegelijk * ((b.dagen ?? 5) / 5) * 10) / 10 : null
    rijen.set(sleutel(b.naam), { naam: b.naam, gepland: 0, capaciteit: cap, rood: false, workflows: [] })
  }
  for (const w of lopend) {
    const wie = (w.verantwoordelijke ?? '').trim() || standaard
    const k = sleutel(wie)
    const r = rijen.get(k) ?? { naam: wie, gepland: 0, capaciteit: null, rood: false, workflows: [] }
    r.gepland++; r.workflows.push(w.naam)
    rijen.set(k, r)
  }
  return [...rijen.values()].map((r) => ({ ...r, rood: r.capaciteit !== null && r.gepland > r.capaciteit }))
}
