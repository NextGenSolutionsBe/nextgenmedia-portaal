/**
 * Klant van NextGenSolutions (13 dec 2026): per klant aanduiden wat hij bij ons
 * afneemt. Twee dingen: AI software op maat (software op maat en AI-automatisaties
 * samen) en Opleiding. Bij AI software op maat ziet de klant in de klantapp de uren
 * van zijn projecten per uur: wat we deden, hoe lang, en wat hij die maand
 * verschuldigd is. Bij Opleiding verandert er niets.
 *
 * Pure regels, getest in tests/klant-solutions.test.ts.
 */
import { dagRegels, dagTotaal, factuurDatumVoor } from '@/lib/uitvoering/tijd'

export type NgsDienst = 'ai_software' | 'opleiding'
export const NGS_DIENSTEN: { key: NgsDienst; label: string; uitleg: string }[] = [
  { key: 'ai_software', label: 'AI software op maat', uitleg: 'Software op maat en AI-automatisaties. De klant ziet in de klantapp de uren, wat we deden en wat hij deze maand verschuldigd is.' },
  { key: 'opleiding', label: 'Opleiding', uitleg: 'Opleidingen.' },
]

/** Enkel gekende diensten, elk één keer, in de vaste volgorde. */
export function leesNgsDiensten(v: unknown): NgsDienst[] {
  const lijst = Array.isArray(v) ? v : []
  return NGS_DIENSTEN.map((d) => d.key).filter((k) => lijst.includes(k))
}
export const heeftAiSoftware = (d: readonly string[] | null | undefined) => (d ?? []).includes('ai_software')

// ── Klantapp: de uren per maand ─────────────────────────────────────────────

export type KlantUurProject = { id: string; titel: string; uurtarief: number | null }
export type KlantUurRegel = {
  kaart_id: string; datum: string; minuten: number; wie: string; notitie: string | null; start_op: string | null
  /** De maand van de factuur waar dit uur op staat of komt, als dat niet de maand van de dag zelf is. */
  maand?: string
  /** Staat het op een factuur die al bij de klant is? Dan telt het bedrag van die factuur. */
  gefactureerd?: boolean
}
/** Het maanditem van een project: gefactureerd of nog niet, en wat er dan op de factuur staat (het bedrag van de uren en de prijs per uur). */
export type KlantUurFactuur = { kaart_id: string; maand: string; gefactureerd: boolean; bedrag?: number; perUur?: number | null }

export type KlantMaandStand = 'loopt' | 'te_factureren' | 'gefactureerd'
export type KlantMaand = { maand: string; minuten: number; bedrag: number | null; stand: KlantMaandStand; factuurDatum: string }
export type KlantDag = { datum: string; minuten: number; regels: { wie: string; minuten: number; notitie: string | null }[] }
export type KlantUren = {
  maanden: KlantMaand[]
  /** De gekozen maand, met de projecten en elke dag. */
  maand: KlantMaand
  /** perUur = het bedrag per uur van dat project: op de factuur, of het afgesproken tarief zolang er geen is. */
  projecten: { id: string; titel: string; minuten: number; bedrag: number | null; perUur: number | null }[]
  dagen: KlantDag[]
}

const rond2 = (n: number) => Math.round(n * 100) / 100
const laatsteDag = (maand: string) => { const [j, m] = maand.split('-').map(Number); return new Date(Date.UTC(j, m, 0)).toISOString().slice(0, 10) }
const voornaam = (n: string) => (n || '').trim().split(/\s+/)[0] || 'Iemand van het team'

/** Hoe een maand staat: loopt nog (tot de laatste dag), te factureren, of gefactureerd (elk project met uren die maand). */
export function maandStand(maand: string, vandaag: string, metUren: string[], facturen: KlantUurFactuur[]): KlantMaandStand {
  const gefactureerd = metUren.length > 0 && metUren.every((id) => facturen.some((f) => f.kaart_id === id && f.maand === maand && f.gefactureerd))
  if (gefactureerd) return 'gefactureerd'
  return vandaag <= laatsteDag(maand) ? 'loopt' : 'te_factureren'
}

/**
 * Het overzicht voor de klant: per maand de uren en het bedrag (excl. btw), en van de
 * gekozen maand elke dag met wat we deden. Wat gefactureerd is, toont het bedrag van de
 * factuur. De rest rekent zoals de factuur het zal doen: per werkdag per persoon de uren
 * (twee cijfers na de komma) maal het uurtarief. Een project zonder uurtarief telt dan
 * mee in de uren, niet in het bedrag.
 */
export function klantUren(i: { projecten: KlantUurProject[]; uren: KlantUurRegel[]; facturen: KlantUurFactuur[]; maand?: string | null; vandaag: string }): KlantUren {
  const huidige = i.vandaag.slice(0, 7)
  const perId = new Map(i.projecten.map((p) => [p.id, p]))
  const uren = i.uren.filter((u) => u.minuten > 0 && perId.has(u.kaart_id))
  const perMaand = new Map<string, KlantUurRegel[]>()
  for (const u of uren) { const m = u.maand ?? u.datum.slice(0, 7); perMaand.set(m, [...(perMaand.get(m) ?? []), u]) }
  if (!perMaand.has(huidige)) perMaand.set(huidige, [])

  const projectenVan = (maand: string) => {
    const regels = perMaand.get(maand) ?? []
    return i.projecten.map((p) => {
      const eigen = regels.filter((u) => u.kaart_id === p.id)
      const minuten = eigen.reduce((s, u) => s + u.minuten, 0)
      const nog = eigen.filter((u) => !u.gefactureerd)
      const f = i.facturen.find((x) => x.kaart_id === p.id && x.maand === maand && x.bedrag !== undefined)
      const teFactureren = nog.length && p.uurtarief && p.uurtarief > 0
        ? dagTotaal(dagRegels(nog.map((u, n) => ({ id: String(n), datum: u.datum, minuten: u.minuten, wie: u.wie, start_op: u.start_op })), maand, p.uurtarief, p.titel)).bedrag
        : null
      const prijzen = new Set([...(f ? [f.perUur ?? null] : []), ...(nog.length ? [p.uurtarief] : [])])
      return {
        id: p.id, titel: p.titel, minuten,
        bedrag: f || teFactureren !== null ? rond2((f?.bedrag ?? 0) + (teFactureren ?? 0)) : null,
        perUur: prijzen.size === 1 ? [...prijzen][0] : null,
      }
    }).filter((p) => p.minuten > 0)
  }
  const maandVan = (maand: string): KlantMaand => {
    const pr = projectenVan(maand)
    const metBedrag = pr.filter((p) => p.bedrag !== null)
    return {
      maand, minuten: pr.reduce((s, p) => s + p.minuten, 0),
      bedrag: metBedrag.length ? rond2(metBedrag.reduce((s, p) => s + (p.bedrag ?? 0), 0)) : null,
      stand: maandStand(maand, i.vandaag, pr.map((p) => p.id), i.facturen),
      factuurDatum: factuurDatumVoor(maand),
    }
  }

  // Een latere maand enkel als er uren naartoe gingen omdat de factuur van deze maand al weg is.
  const maanden = [...perMaand.keys()].filter((m) => m <= huidige || perMaand.get(m)!.some((u) => u.maand)).sort((a, b) => b.localeCompare(a)).slice(0, 24).map(maandVan)
  const gekozen = i.maand && /^\d{4}-\d{2}$/.test(i.maand) && maanden.some((m) => m.maand === i.maand) ? i.maand : huidige
  const dagMap = new Map<string, KlantDag>()
  for (const u of [...(perMaand.get(gekozen) ?? [])].sort((a, b) => a.datum.localeCompare(b.datum) || (a.start_op ?? '').localeCompare(b.start_op ?? ''))) {
    const d = dagMap.get(u.datum) ?? { datum: u.datum, minuten: 0, regels: [] }
    d.minuten += u.minuten
    d.regels.push({ wie: voornaam(u.wie), minuten: u.minuten, notitie: u.notitie?.trim() || null })
    dagMap.set(u.datum, d)
  }
  return {
    maanden,
    maand: maanden.find((m) => m.maand === gekozen) ?? maandVan(gekozen),
    projecten: projectenVan(gekozen),
    // Nieuwste dag bovenaan: wat het laatst gebeurde, zie je eerst.
    dagen: [...dagMap.values()].sort((a, b) => b.datum.localeCompare(a.datum)),
  }
}
