/**
 * Branding als traject (werking versie 3, fase 6a). Pure regels (client-safe),
 * getest in tests/werking-v3-fase6a.test.ts.
 *
 *  - Het betaalschema van het pakket wordt facturen bij Te factureren
 *    (`brandingFacturen`). De factuur bij de start staat meteen klaar; die na
 *    het concept en bij oplevering wachten tot het concept of de oplevering in
 *    Opleveringen goedgekeurd is. Versturen blijft altijd een mens.
 *  - Het traject start pas als de offerte aanvaard is, het voorschot betaald
 *    is en de vragenlijst terug is (`starttoestand`).
 *  - Feedback later dan de termijn (werkdagen) schuift de planning evenveel
 *    werkdagen op (`feedbackVertraging`, `verwachteOplevering`).
 * Niets hiervan stuurt een mail of plant iets in.
 */
import { BRANDING_MOMENTEN, eur, type BrandingMoment, type SchemaStap } from '@/lib/werking/presets'

const rond = (n: number) => Math.round(n * 100) / 100

export type WachtOp = 'branding_concept' | 'branding_oplevering'
export const WACHT_LABEL: Record<WachtOp, string> = {
  branding_concept: 'Wacht op goedkeuring van het concept in Opleveringen',
  branding_oplevering: 'Wacht op de oplevering in Opleveringen',
}
export const isWachtOp = (v: unknown): v is WachtOp => v === 'branding_concept' || v === 'branding_oplevering'
export const wachtOpVan = (m: BrandingMoment): WachtOp | null => (m === 'concept' ? 'branding_concept' : m === 'oplevering' ? 'branding_oplevering' : null)

export type BrandingFactuur = {
  /** Deel van de sleutel: "1-start", "2-concept", "3-oplevering". */
  sleutel: string
  moment: BrandingMoment
  pct: number
  bedrag: number
  titel: string
  omschrijving: string
  wacht: WachtOp | null
  /** voorschot (eerste), saldo (laatste), anders eenmalig. */
  type: 'voorschot' | 'saldo' | 'eenmalig'
}

const momentLabel = (m: BrandingMoment) => BRANDING_MOMENTEN.find((x) => x.key === m)?.label ?? m

/**
 * De facturen van het betaalschema. De laatste factuur vangt de afronding op,
 * zodat de som altijd exact het bedrag van de offerte is.
 */
export function brandingFacturen(o: { naam: string; bedrag: number; schema: SchemaStap[] }): BrandingFactuur[] {
  if (!(o.bedrag > 0) || !o.schema.length) return []
  let rest = rond(o.bedrag)
  return o.schema.map((s, i) => {
    const laatste = i === o.schema.length - 1
    const bedrag = laatste ? rest : rond((o.bedrag * s.pct) / 100)
    rest = rond(rest - bedrag)
    const pct = String(s.pct).replace('.', ',')
    return {
      sleutel: `${i + 1}-${s.moment}`, moment: s.moment, pct: s.pct, bedrag,
      titel: `Branding ${o.naam}: ${pct}% ${momentLabel(s.moment)}`,
      omschrijving: `Branding, pakket ${o.naam}: ${pct}% van ${eur(rond(o.bedrag))} ${momentLabel(s.moment)}.`,
      wacht: wachtOpVan(s.moment),
      type: o.schema.length > 1 && i === 0 ? 'voorschot' : o.schema.length > 1 && laatste ? 'saldo' : 'eenmalig',
    }
  })
}

/** De voorstel_sleutel van een brandingfactuur: nooit twee keer dezelfde. */
export const brandingSleutel = (offerteId: string, deel: string) => `branding:${offerteId}:${deel}`
/** Bij welk moment hoort een sleutel? "branding:<id>:2-concept" → concept. */
export function momentVanSleutel(s: string | null | undefined): BrandingMoment | null {
  const m = /^branding:[0-9a-f-]{36}:\d-(start|concept|oplevering)$/i.exec(String(s ?? ''))
  return m ? (m[1] as BrandingMoment) : null
}

/** Wat de facturen van het schema samen waard zijn. Eén die samen op een andere van het schema staat, telt al mee in die factuur. */
export function brandingSom(facturen: { id: string; amount_excl: number | string | null; gebundeld_in: string | null }[]): number {
  const ids = new Set(facturen.map((f) => f.id))
  return rond(facturen.reduce((som, f) => som + (f.gebundeld_in && ids.has(f.gebundeld_in) ? 0 : Number(f.amount_excl) || 0), 0))
}
/**
 * Staat met de facturen van het schema heel het contract klaar? Is er nog geen contractwaarde (gewoon bij het tekenen),
 * dan telt wat de klant op de offertes aanvaardde. Is dat meer (bv. ook social media) of weten we het niet, dan nee:
 * de rest moet nog gepland worden. Bij een deal (`verrekend` = wat van de audit afging, dat is al gefactureerd) moet het precies
 * kloppen, met of zonder die aftrek: zijn de audit en de workflows samen meer waard, dan is er werk bij van een ander contract.
 */
export function brandingDekt(b: { facturen: Parameters<typeof brandingSom>[0]; aanvaard: number | null; verrekend?: number } | undefined, contractwaarde: number | string | null | undefined): boolean {
  if (!b?.facturen.length) return false
  const leeg = contractwaarde === null || contractwaarde === undefined || contractwaarde === ''
  const waarde = leeg ? b.aanvaard : Number(contractwaarde)
  if (waarde === null) return false
  const som = brandingSom(b.facturen), metAftrek = som + (b.verrekend ?? 0)
  if (leeg || b.verrekend === undefined) return metAftrek >= waarde - 0.005
  return [som, metAftrek].some((x) => Math.abs(x - waarde) <= 0.005)
}

/** Een oplevering telt als goedgekeurd zodra de klant ze goedkeurde of de finale versie gedeeld is. */
export const opleveringKlaar = (status: string | null | undefined) => status === 'goedgekeurd' || status === 'finaal'

// ── Werkdagen (ma–vr; feestdagen tellen mee als werkdag) ────────────────────

const dag = (d: string) => d.slice(0, 10)
const isWeekend = (d: Date) => d.getUTCDay() === 0 || d.getUTCDay() === 6
/** n werkdagen na een dag. */
export function werkdagenNa(van: string, n: number): string {
  const d = new Date(`${dag(van)}T12:00:00Z`)
  let over = Math.max(0, Math.round(n))
  while (over > 0) { d.setUTCDate(d.getUTCDate() + 1); if (!isWeekend(d)) over-- }
  return d.toISOString().slice(0, 10)
}
/** Volledige werkdagen tussen twee dagen (de dag zelf telt niet). */
export function werkdagenTussen(van: string, tot: string): number {
  const a = new Date(`${dag(van)}T12:00:00Z`), b = new Date(`${dag(tot)}T12:00:00Z`)
  let n = 0
  for (const d = new Date(a); d < b;) { d.setUTCDate(d.getUTCDate() + 1); if (!isWeekend(d)) n++ }
  return n
}

// ── Starttoestand ──────────────────────────────────────────────────────────

export type StartStap = { key: 'offerte' | 'voorschot' | 'vragenlijst'; label: string; klaar: boolean; op: string | null; uitleg: string | null }

/**
 * Het traject start pas als alle drie de stappen klaar zijn. De startdag is
 * de laatste van de drie (een vragenlijst die vóór het akkoord terugkwam, telt
 * vanaf het akkoord). `sjabloon` = er bestaat een sjabloon Intake huisstijl in
 * Formulieren; `verstuurd` = de klant kreeg al een link naar die vragenlijst.
 * `viaContract` = er komt geen aparte voorschotfactuur, dus daar wacht de start niet op.
 */
export function starttoestand(o: { aanvaardOp: string | null; voorschotBetaaldOp: string | null; voorschotBestaat: boolean; vragenlijstOp: string | null; sjabloon: boolean; verstuurd: boolean; viaContract?: boolean }): { stappen: StartStap[]; start: string | null } {
  const stappen: StartStap[] = [
    { key: 'offerte', label: 'Offerte getekend', klaar: !!o.aanvaardOp, op: o.aanvaardOp ? dag(o.aanvaardOp) : null, uitleg: null },
    {
      key: 'voorschot', label: o.viaContract ? 'Voorschot' : 'Voorschot betaald', klaar: !!o.voorschotBetaaldOp || !!o.viaContract, op: o.voorschotBetaaldOp ? dag(o.voorschotBetaaldOp) : null,
      uitleg: o.voorschotBetaaldOp ? null : o.viaContract ? 'Het voorschot zit in de facturen van het contract.' : o.voorschotBestaat ? 'Klik op Voorschot ontvangen zodra de factuur verstuurd is en het geld er is.' : 'De voorschotfactuur staat nog niet bij Te factureren.',
    },
    {
      key: 'vragenlijst', label: 'Vragenlijst terug (Intake huisstijl)', klaar: !!o.vragenlijstOp, op: o.vragenlijstOp ? dag(o.vragenlijstOp) : null,
      uitleg: o.vragenlijstOp ? null : !o.sjabloon ? 'Het sjabloon Intake huisstijl ontbreekt in Formulieren.' : o.verstuurd ? 'De klant kreeg de vragenlijst, nog geen antwoord.' : 'Stuur de vragenlijst via Formulieren (sjabloon Intake huisstijl).',
    },
  ]
  const data = stappen.flatMap((s) => s.op ?? []).sort()
  return { stappen, start: stappen.every((s) => s.klaar) ? data[data.length - 1] : null }
}

/** De voorschotfactuur waarbij je Voorschot ontvangen kan aanklikken: verstuurd en nog niet betaald. Anders geen knop. */
export function voorschotTeOntvangen<F extends { moment: BrandingMoment | null; status: string; betaald: boolean }>(facturen: F[]): F | null {
  const f = facturen.find((x) => x.moment === 'start')
  return f && f.status === 'verstuurd' && !f.betaald ? f : null
}

// ── Feedback en planning ────────────────────────────────────────────────────

export type FeedbackRonde = { gedeeld: string; antwoord: string | null }
export type Vertraging = { dagen: number; rondes: { gedeeld: string; antwoord: string | null; werkdagen: number; teLaat: number }[] }

/**
 * Hoe lang de klant per gedeelde versie deed over zijn reactie (werkdagen).
 * Wat boven de termijn ligt, schuift de planning evenveel werkdagen op. Een
 * versie zonder reactie telt tot vandaag mee.
 */
export function feedbackVertraging(rondes: FeedbackRonde[], termijn: number, vandaag: string): Vertraging {
  const uit = rondes.map((r) => {
    const werkdagen = werkdagenTussen(r.gedeeld, r.antwoord ?? vandaag)
    return { gedeeld: dag(r.gedeeld), antwoord: r.antwoord ? dag(r.antwoord) : null, werkdagen, teLaat: Math.max(0, werkdagen - termijn) }
  })
  return { dagen: uit.reduce((t, r) => t + r.teLaat, 0), rondes: uit }
}

/** Verwachte opleverdatum: start + de doorlooptijd (bovengrens, in weken) + de vertraging in werkdagen. */
export function verwachteOplevering(start: string | null, weken: number, vertraging: number): string | null {
  if (!start) return null
  const d = new Date(`${dag(start)}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + Math.round(weken * 7))
  return werkdagenNa(d.toISOString().slice(0, 10), vertraging)
}

/** Is dit een formulier Intake huisstijl? Op doel of titel ("Intake huisstijl & logo", "Vragenlijst huisstijl …"). */
export const isIntakeHuisstijl = (f: { doel?: string | null; titel?: string | null }) => /huisstijl/i.test(`${f.doel ?? ''} ${f.titel ?? ''}`)
