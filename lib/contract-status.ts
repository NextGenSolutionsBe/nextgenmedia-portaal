// Genormaliseerde contractstatussen. We bewaren bestaande statuswaarden in de DB
// (draft/sent/viewed/signed/expired/cancelled/vervangen) ZONDER risicovolle datamigratie,
// en tonen overal de fase-2 vocabulaire. Oude én nieuwe waarden mappen op één canonieke key.

import { dagBrussel } from '@/lib/personeel/tijd'

export type ContractStatusKey =
  | 'template'
  | 'klaar_voor_verzenden'
  | 'verzonden'
  | 'geopend'
  | 'ingevuld'
  | 'getekend'
  | 'geannuleerd'
  | 'niet_geaccepteerd'
  | 'verlopen'
  | 'vervangen'

export type ContractStatusInfo = { key: ContractStatusKey; label: string; cls: string }

const INFO: Record<ContractStatusKey, { label: string; cls: string }> = {
  template:             { label: 'Template',             cls: 'bg-purple-100 text-purple-700' },
  klaar_voor_verzenden: { label: 'Klaar voor verzenden', cls: 'bg-gray-100 text-gray-600' },
  verzonden:            { label: 'Verzonden',            cls: 'bg-blue-100 text-blue-700' },
  geopend:              { label: 'Geopend',              cls: 'bg-amber-100 text-amber-700' },
  ingevuld:             { label: 'Ingevuld',             cls: 'bg-amber-100 text-amber-700' },
  getekend:             { label: 'Getekend',             cls: 'bg-green-100 text-green-700' },
  geannuleerd:          { label: 'Geannuleerd',          cls: 'bg-gray-100 text-gray-500' },
  niet_geaccepteerd:    { label: 'Niet geaccepteerd',    cls: 'bg-red-50 text-red-700' },
  verlopen:             { label: 'Verlopen',             cls: 'bg-red-100 text-red-700' },
  vervangen:            { label: 'Vervangen',            cls: 'bg-orange-100 text-orange-700' },
}

// Oude/varianten → canonieke key.
const ALIAS: Record<string, ContractStatusKey> = {
  template: 'template',
  draft: 'klaar_voor_verzenden',
  klaar_voor_verzenden: 'klaar_voor_verzenden',
  sent: 'verzonden',
  verzonden: 'verzonden',
  viewed: 'geopend',
  geopend: 'geopend',
  opened: 'geopend',
  ingevuld: 'ingevuld',
  filled: 'ingevuld',
  signed: 'getekend',
  getekend: 'getekend',
  cancelled: 'geannuleerd',
  canceled: 'geannuleerd',
  geannuleerd: 'geannuleerd',
  // De klant heeft het contract niet aanvaard / niet ondertekend.
  niet_geaccepteerd: 'niet_geaccepteerd',
  declined: 'niet_geaccepteerd',
  rejected: 'niet_geaccepteerd',
  geweigerd: 'niet_geaccepteerd',
  expired: 'verlopen',
  verlopen: 'verlopen',
  vervangen: 'vervangen',
  replaced: 'vervangen',
}

/** Canonieke key voor een opgeslagen status (oud of nieuw). */
export function canonicalStatus(status: string | null | undefined): ContractStatusKey {
  if (!status) return 'klaar_voor_verzenden'
  return ALIAS[status.toLowerCase()] ?? 'klaar_voor_verzenden'
}

/** Label + stijl voor weergave. */
export function statusInfo(status: string | null | undefined): ContractStatusInfo {
  const key = canonicalStatus(status)
  return { key, ...INFO[key] }
}

/** Filteropties (canonieke keys) voor de admin-lijst. */
export const STATUS_FILTER_OPTIONS: { value: ContractStatusKey; label: string }[] = [
  { value: 'klaar_voor_verzenden', label: 'Klaar voor verzenden' },
  { value: 'verzonden',            label: 'Verzonden' },
  { value: 'geopend',              label: 'Geopend' },
  { value: 'getekend',             label: 'Getekend' },
  { value: 'verlopen',             label: 'Verlopen' },
  { value: 'geannuleerd',          label: 'Geannuleerd' },
  { value: 'niet_geaccepteerd',    label: 'Niet geaccepteerd' },
  { value: 'vervangen',            label: 'Vervangen' },
]

/**
 * Niet doorgegaan: geannuleerd, niet geaccepteerd door de klant of vervangen
 * door een nieuwe versie. Zo'n contract wordt niet meer getekend, en de
 * facturen die eraan hangen worden niet verstuurd.
 */
export function isNietDoorgegaan(status: string | null | undefined): boolean {
  const k = canonicalStatus(status)
  return k === 'geannuleerd' || k === 'niet_geaccepteerd' || k === 'vervangen'
}

/**
 * Voor een voorwaardelijke update naar "verzonden" (`.not('status', 'in', …)`): een contract dat intussen
 * getekend werd of niet doorging, blijft zoals het is, ook als dat net gebeurde.
 */
export const NIET_NAAR_VERZONDEN = '(signed,getekend,cancelled,canceled,geannuleerd,niet_geaccepteerd,declined,vervangen,replaced,template)'

/**
 * Mag de klant dit contract in de klantapp zien? Een template nooit. Staat het nog klaar, verliep het of
 * ging het niet door, dan enkel als het ooit verstuurd, geopend of getekend werd: anders ziet hij ons interne concept.
 */
export function zichtbaarInKlantapp(c: { status?: string | null; sent_at?: string | null; klant_geopend_op?: string | null; signed_at?: string | null }): boolean {
  const k = canonicalStatus(c.status)
  if (k === 'template') return false
  if (k === 'verzonden' || k === 'geopend' || k === 'ingevuld' || k === 'getekend') return true
  return !!c.sent_at || !!c.klant_geopend_op || !!c.signed_at
}

/** Opvolging/reminders: bepaalt of een contract aandacht vereist (geen automail). */
export type FollowUp = { needs: boolean; level: 'none' | 'warn' | 'urgent'; reason: string }

export function followUp(c: {
  status: string | null | undefined
  sent_at?: string | null
  created_at?: string | null
  expires_at?: string | null
}): FollowUp {
  const key = canonicalStatus(c.status)
  const now = Date.now()
  const days = (d?: string | null) => (d ? Math.floor((now - new Date(d).getTime()) / 86400000) : null)

  // Verlopen → urgent.
  if (key === 'verlopen') return { needs: true, level: 'urgent', reason: 'Tekenlink verlopen' }
  if (c.expires_at && String(c.expires_at).slice(0, 10) < dagBrussel(new Date()) && key !== 'getekend' && !isNietDoorgegaan(c.status)) {
    return { needs: true, level: 'urgent', reason: 'Tekenlink verlopen' }
  }

  // Verzonden/geopend en al een tijd geen handtekening.
  if (key === 'verzonden' || key === 'geopend' || key === 'ingevuld') {
    const age = days(c.sent_at) ?? days(c.created_at)
    if (age !== null && age >= 7) return { needs: true, level: 'urgent', reason: `${age} dagen open` }
    if (age !== null && age >= 3) return { needs: true, level: 'warn', reason: `${age} dagen open` }
  }
  return { needs: false, level: 'none', reason: '' }
}

/** Gemiddelde tekentijd (in dagen) over getekende contracten met sent_at + signed_at. */
export function averageSignDays(contracts: Array<{ status: string | null; sent_at?: string | null; signed_at?: string | null }>): number | null {
  const spans: number[] = []
  for (const c of contracts) {
    if (canonicalStatus(c.status) !== 'getekend') continue
    if (!c.sent_at || !c.signed_at) continue
    const d = (new Date(c.signed_at).getTime() - new Date(c.sent_at).getTime()) / 86400000
    if (Number.isFinite(d) && d >= 0) spans.push(d)
  }
  if (spans.length === 0) return null
  return Math.round((spans.reduce((a, b) => a + b, 0) / spans.length) * 10) / 10
}

/**
 * Historische contracttypes. Sinds 23 sep 2026 zijn contracttypes DATA
 * (tabel `contract_types`, zie `lib/contracten/types.ts` + `lib/contracten/db.ts`):
 * de UI leest de tabel. Deze lijst blijft bestaan als terugval/startlijst voor
 * de migratie en voor code die er nog naar verwijst — voeg hier NIETS meer aan
 * toe, nieuwe types komen via de combobox in de tabel terecht.
 */
export const CONTRACT_TYPES = [
  'Klantcontract',
  'Websitecontract',
  'Social Media contract',
  'Grafisch ontwerpcontract',
  'Foto/videografiecontract',
  'Partnercontract',
  'Onderaannemerscontract',
  'Freelancecontract',
  'Samenwerkingsovereenkomst',
  'NDA / geheimhouding',
  'Overige',
] as const

/** Contractduur-types. */
export const DURATION_TYPES: { value: string; label: string; months?: number }[] = [
  { value: 'eenmalig', label: 'Eenmalig' },
  { value: 'maandelijks', label: 'Maandelijks', months: 1 },
  { value: '3m', label: '3 maanden', months: 3 },
  { value: '6m', label: '6 maanden', months: 6 },
  { value: '12m', label: '12 maanden', months: 12 },
  { value: 'onbepaald', label: 'Onbepaalde duur' },
  { value: 'aangepast', label: 'Aangepast' },
]

export function durationLabel(value: string | null | undefined): string {
  return DURATION_TYPES.find((d) => d.value === value)?.label ?? '—'
}

/** Contracttemplate-categorieën (vaste lijst). */
export const TEMPLATE_CATEGORIES = [
  'Social Media pakket 1',
  'Social Media pakket 2',
  'Social Media pakket 3',
  'Webdesign',
  'Grafisch ontwerp',
  'Fotografie',
  'Videografie',
  'Marketing Consultancy',
  'Partnerovereenkomst',
  'Overige',
] as const
