/**
 * Invulvelden in de Contractbibliotheek (7 dec 2026), zoals bij de klantovereenkomsten:
 * de AI zoekt de velden in de pdf en zet ze op de lijnen; een veld is van ons
 * (`wie: 'ons'`, wij vullen het in bij het tekenen) of van de andere partij (geen
 * `wie`, zij vullen het in via hun link). De waarden komen op dezelfde kopie als
 * de handtekening. Puur: scherm, server en tests gebruiken dit.
 */
import { saneerVelden, onsVelden, isOnsVeld, controleerOnsWaarden } from '@/lib/contracten/ons-velden'
import type { ContractField } from '@/lib/contract-field'
import type { Zone } from './model'

export type AcVeld = ContractField

/** Wat al ingevuld en op de pdf gezet is: per kant, per label. */
export type VeldWaarden = { ons: Record<string, string>; partij: Record<string, string> }

export const LEGE_WAARDEN: VeldWaarden = { ons: {}, partij: {} }

/** Snelle keuzes voor de velden van de andere partij. */
export const PARTIJ_SNELLE_VELDEN: { label: string; type: ContractField['type'] }[] = [
  { label: 'Naam', type: 'text' },
  { label: 'Datum', type: 'date' },
  { label: 'Functie', type: 'text' },
  { label: 'Plaats', type: 'text' },
  { label: 'Btw-nummer', type: 'text' },
]

export const leesVeldWaarden = (v: unknown): VeldWaarden => {
  const o = v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
  const kant = (x: unknown): Record<string, string> => {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return {}
    const uit: Record<string, string> = {}
    for (const [k, w] of Object.entries(x as Record<string, unknown>)) if (typeof w === 'string' && w) uit[k.slice(0, 120)] = w.slice(0, 200)
    return uit
  }
  return { ons: kant(o.ons), partij: kant(o.partij) }
}

/** Velden van de andere partij (zonder handtekeningvelden: hun handtekening is het blauwe vak). */
export const partijVelden = (velden: AcVeld[]): AcVeld[] => velden.filter((f) => !isOnsVeld(f) && f.type !== 'signature')

/** Onze velden die nog niet op de pdf staan (een collega die eerder tekende, vulde de rest al in). */
export const onsNogInTeVullen = (velden: AcVeld[], al: VeldWaarden): AcVeld[] => onsVelden(velden).filter((f) => !(f.label in al.ons))

/**
 * Wat de andere partij invulde nakijken, met dezelfde regels als onze velden:
 * tekst tot 200 tekens, een vinkje = "X", verplicht en leeg = fout.
 */
export function controleerPartijWaarden(velden: AcVeld[], invoer: unknown): { ok: true; waarden: Record<string, string> } | { ok: false; fout: string } {
  return controleerOnsWaarden(partijVelden(velden).map((f) => ({ ...f, wie: 'ons' as const })), invoer)
}

/** Onze waarden nakijken: enkel de velden die nog niet ingevuld zijn. */
export function controleerOnsNieuw(velden: AcVeld[], al: VeldWaarden, invoer: unknown): { ok: true; waarden: Record<string, string> } | { ok: false; fout: string } {
  return controleerOnsWaarden(onsNogInTeVullen(velden, al), invoer)
}

/**
 * De velden zoals ze bij het tekenen aangepast werden (verplaatst, toegevoegd,
 * weggehaald). Wat al op de pdf staat, blijft exact zoals het was: dat kan niet
 * meer verschuiven of verdwijnen.
 */
export function veldenNaAanpassing(bestaand: AcVeld[], nieuw: unknown, al: VeldWaarden, paginas: number): AcVeld[] {
  const vast = bestaand.filter((f) => (isOnsVeld(f) ? f.label in al.ons : f.label in al.partij))
  const sleutel = (f: AcVeld) => `${isOnsVeld(f) ? 'ons' : 'partij'}:${f.label}`
  const vastSleutels = new Set(vast.map(sleutel))
  const rest = saneerVelden(nieuw)
    .filter((f) => !vastSleutels.has(sleutel(f)))
    .map((f) => ({ ...f, page_number: Math.min(Math.max(1, paginas), f.page_number) }))
  return [...vast, ...rest].slice(0, 80)
}

/** De te stempelen velden (met hun waarden) voor één kant. */
export function invulling(velden: AcVeld[], waarden: Record<string, string>, wie: 'ons' | 'partij'): { velden: AcVeld[]; waarden: Record<string, string> } {
  const lijst = (wie === 'ons' ? onsVelden(velden) : partijVelden(velden)).filter((f) => !!waarden[f.label])
  return { velden: lijst, waarden }
}

// ── Het antwoord van de AI ──────────────────────────────────────────────────

type ZoneIn = { page: number; x: number; y: number; width: number; height: number }

const zoneUit = (z: unknown): ZoneIn | null => {
  if (!z || typeof z !== 'object') return null
  const o = z as Record<string, unknown>
  const n = (v: unknown, d: number) => { const x = Number(v); return Number.isFinite(x) ? x : d }
  return {
    page: Math.max(1, Math.round(n(o.page ?? o.page_number, 1))),
    x: Math.max(0, Math.min(95, n(o.x, 10))), y: Math.max(0, Math.min(95, n(o.y, 80))),
    width: Math.max(60, Math.min(400, n(o.width, 180))), height: Math.max(30, Math.min(200, n(o.height, 60))),
  }
}

/**
 * Het antwoord van de AI lezen: velden met `wie` "ons" of "partij" (partij = geen
 * `wie`), en de plaats van onze handtekening en die van de andere partij.
 */
export function leesAcVeldenAntwoord(text: string, paginas: number): { velden: AcVeld[]; ons: ZoneIn | null; partij: ZoneIn | null } {
  const a = text.indexOf('{'), z = text.lastIndexOf('}')
  if (a === -1 || z <= a) return { velden: [], ons: null, partij: null }
  let p: Record<string, unknown>
  try { p = JSON.parse(text.slice(a, z + 1)) } catch { return { velden: [], ons: null, partij: null } }
  const ruw = Array.isArray(p.fields) ? p.fields : []
  const velden = saneerVelden(ruw.map((f) => {
    const o = f && typeof f === 'object' ? { ...(f as Record<string, unknown>) } : {}
    const wie = String(o.wie ?? '').toLowerCase()
    if (wie === 'ons') o.wie = 'ons'; else delete o.wie
    if (o.required === undefined) o.required = false
    return o
  })).filter((f) => f.type !== 'signature' && f.page_number <= Math.max(1, paginas)).slice(0, 40)
  const binnen = (zz: ZoneIn | null) => (zz && zz.page <= Math.max(1, paginas) ? zz : null)
  return { velden: uniekeLabels(velden), ons: binnen(zoneUit(p.handtekening_ons)), partij: binnen(zoneUit(p.handtekening_partij)) }
}

/** Twee velden met hetzelfde label aan dezelfde kant krijgen "2", "3" erachter (één label = één waarde). */
function uniekeLabels(velden: AcVeld[]): AcVeld[] {
  const gezien = new Map<string, number>()
  return velden.map((f) => {
    const k = `${isOnsVeld(f) ? 'ons' : 'partij'}:${f.label.toLowerCase()}`
    const n = (gezien.get(k) ?? 0) + 1
    gezien.set(k, n)
    return n === 1 ? f : { ...f, label: `${f.label} ${n}` }
  })
}

/** Van een zone van de uitlijning (breedte/hoogte) naar de zone van de bibliotheek (w/h). */
export const naarZone = (z: ZoneIn | null): Zone | null => (z ? { page: z.page, x: z.x, y: z.y, w: Math.round(z.width), h: Math.round(z.height) } : null)
