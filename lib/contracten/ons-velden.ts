/**
 * Invulvelden voor ons (29 nov 2026). Een contractveld is van de klant (standaard)
 * of van ons (`wie: 'ons'`): datum, naam, btw-nummer en zo, die Marco, Bram of
 * Chiara invullen bij het tegentekenen. De klant ziet onze velden nooit op
 * /sign/[token] en kan ze ook niet invullen; ze komen op de kopie met onze
 * handtekening. Puur: editor, tekenpagina, server en tests gebruiken dit.
 */

import { BEDRIJF } from '@/lib/offerte-afzender'
import { CONTRACT_FIELD_TYPES, type ContractField } from '@/lib/contract-field'

export type VeldWie = 'klant' | 'ons'

type MetWie = { wie?: unknown }
type Veld = { label: string; type: string; required?: boolean; wie?: unknown }

export const isOnsVeld = (f: object): boolean => (f as MetWie).wie === 'ons'

/** Enkel wat de klant invult (ook de handtekeningvelden). */
export const klantVelden = <T extends object>(velden: T[]): T[] => velden.filter((f) => !isOnsVeld(f))

/** Wat wij invullen, zonder handtekeningvelden (onze handtekening is het gele blok). */
export const onsVelden = <T extends { type: string }>(velden: T[]): T[] => velden.filter((f) => isOnsVeld(f) && f.type !== 'signature')

/** Snelle keuzes in de editor en bij het tegentekenen. */
export const ONS_SNELLE_VELDEN: { label: string; type: ContractField['type'] }[] = [
  { label: 'Datum', type: 'date' },
  { label: 'Naam', type: 'text' },
  { label: 'Functie', type: 'text' },
  { label: 'Btw-nummer', type: 'text' },
  { label: 'Plaats', type: 'text' },
]

const VALID = new Set<string>(CONTRACT_FIELD_TYPES)

/** Eén veld nakijken, zoals de editor het bewaart. Geen label = weg. */
export function saneerVeld(f: Record<string, unknown>): ContractField | null {
  const num = (v: unknown, d: number) => { const n = Number(v); return Number.isFinite(n) ? n : d }
  let type = String(f.type ?? 'text').toLowerCase(); if (!VALID.has(type)) type = 'text'
  // Het label zoals het bewaard werd (de klant vult in op dat label): niet bijknippen.
  const label = String(f.label ?? '').slice(0, 120)
  if (!label.trim()) return null
  const veld: ContractField = {
    label,
    type: type as ContractField['type'],
    page_number: Math.max(1, Math.round(num(f.page_number, 1))),
    x: Math.max(0, Math.min(100, num(f.x, 5))), y: Math.max(0, Math.min(100, num(f.y, 50))),
    width: Math.max(20, num(f.width, 180)), height: Math.max(12, num(f.height, 24)),
    required: !!f.required,
    placeholder: f.placeholder ? String(f.placeholder).slice(0, 120) : undefined,
    confidence: Number.isFinite(Number(f.confidence)) && f.confidence !== null && f.confidence !== '' ? Math.max(0, Math.min(1, Number(f.confidence))) : undefined,
  }
  if (isOnsVeld(f)) veld.wie = 'ons'
  return veld
}

export const saneerVelden = (lijst: unknown): ContractField[] =>
  (Array.isArray(lijst) ? lijst : []).map((f) => (f && typeof f === 'object' ? saneerVeld(f as Record<string, unknown>) : null)).filter((f): f is ContractField => !!f).slice(0, 80)

/** Dezelfde velden, op dezelfde plek? (Wat bewaard staat tegenover wat een scherm toonde.) */
export const zelfdeVelden = (a: unknown, b: unknown): boolean => JSON.stringify(saneerVelden(a)) === JSON.stringify(saneerVelden(b))

/** De datum zoals we ze schrijven: 29/11/2026, in Belgische tijd. */
export function datumKort(op: Date): string {
  const delen = new Intl.DateTimeFormat('nl-BE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Brussels' }).formatToParts(op)
  const deel = (t: string) => delen.find((d) => d.type === t)?.value ?? ''
  return `${deel('day')}/${deel('month')}/${deel('year')}`
}

/**
 * Voorstel voor een veld van ons, uit het label en het soort veld. Altijd aan te
 * passen; wat we niet herkennen blijft leeg.
 */
export function voorstelOnsWaarde(f: Veld, ctx: { naam: string; email?: string | null; op: Date; vennootschap?: string }): string {
  const l = f.label.toLowerCase()
  if (f.type === 'checkbox') return ''
  if (f.type === 'date' || /datum|date\b/.test(l)) return datumKort(ctx.op)
  if (/btw|vat|tva/.test(l)) return BEDRIJF.btw
  if (/ondernemingsnummer|kbo|bedrijfsnummer|registratienummer/.test(l)) return BEDRIJF.ondernemingsnummer
  if (f.type === 'email' || /e-?mail/.test(l)) return ctx.email ?? ''
  if (/adres|zetel|straat/.test(l)) return BEDRIJF.adres
  if (/functie|hoedanigheid|rol\b|titel/.test(l)) return 'Zaakvoerder'
  if (/plaats|opgemaakt te|gemeente|^te$/.test(l)) return 'Hasselt'
  if (/bedrijf|vennootschap|firma|onderneming|organisatie|dienstverlener/.test(l)) return ctx.vennootschap ?? BEDRIJF.vennootschap
  if (/naam|name|ondergetekende|vertegenwoordig/.test(l)) return ctx.naam
  return ''
}

/** Unieke labels van onze velden, in de volgorde van het contract (zelfde label = één waarde). */
export function onsLabels(velden: Veld[]): { label: string; type: string; verplicht: boolean }[] {
  const uit = new Map<string, { label: string; type: string; verplicht: boolean }>()
  for (const f of onsVelden(velden)) {
    const al = uit.get(f.label)
    if (al) al.verplicht = al.verplicht || !!f.required
    else uit.set(f.label, { label: f.label, type: f.type, verplicht: !!f.required })
  }
  return [...uit.values()]
}

/**
 * Wat we bij het tegentekenen invulden nakijken: enkel onze velden, tekst
 * hoogstens 200 tekens, een vinkje = "X". Een verplicht veld zonder waarde =
 * fout met de namen erbij.
 */
export function controleerOnsWaarden(velden: Veld[], invoer: unknown): { ok: true; waarden: Record<string, string> } | { ok: false; fout: string } {
  const bron = invoer && typeof invoer === 'object' && !Array.isArray(invoer) ? invoer as Record<string, unknown> : {}
  const waarden: Record<string, string> = {}
  const ontbreekt: string[] = []
  for (const { label, type, verplicht } of onsLabels(velden)) {
    const ruw = bron[label]
    const tekst = type === 'checkbox'
      ? (ruw === true || ruw === 'X' || ruw === 'ja' || ruw === 'true' ? 'X' : '')
      : (typeof ruw === 'string' || typeof ruw === 'number' ? String(ruw).replace(/\s+/g, ' ').trim().slice(0, 200) : '')
    if (tekst) waarden[label] = tekst
    else if (verplicht && type !== 'checkbox') ontbreekt.push(label)
  }
  if (ontbreekt.length) return { ok: false, fout: `Vul nog in: ${ontbreekt.join(', ')}.` }
  return { ok: true, waarden }
}

/**
 * Onze velden zoals ze bij het tegentekenen aangepast of toegevoegd werden, in
 * de velden van het contract zetten: de velden van de klant blijven exact staan,
 * die van ons worden vervangen door de nieuwe lijst.
 */
export function metOnsVelden(bestaand: unknown, nieuw: unknown): ContractField[] {
  const klant = klantVelden(saneerVelden(bestaand))
  const ons = saneerVelden(nieuw).filter((f) => f.type !== 'signature').map((f) => ({ ...f, wie: 'ons' as const }))
  return [...klant, ...ons]
}
