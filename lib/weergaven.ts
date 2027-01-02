// Eigen weergaven (2 jan 2027): een combinatie van filters op een lijst, bewaard onder een eigen naam. Elke gebruiker
// ziet enkel zijn eigen weergaven, op elk toestel. Een weergave is enkel een keuze van filters: wat iemand mag zien,
// beslist nog altijd het scherm en de server.

export const LIJSTEN = ['pipeline', 'projecten-media', 'projecten-solutions', 'offertes', 'facturen', 'contracten', 'contractbibliotheek'] as const
export type LijstSleutel = (typeof LIJSTEN)[number]
export const isLijst = (x: unknown): x is LijstSleutel => typeof x === 'string' && (LIJSTEN as readonly string[]).includes(x)

export type Waarde = string | number | boolean | null
export type Stand = Record<string, Waarde>
export type Weergave = { id: string; naam: string; stand: Stand }

export const NAAM_MAX = 40
export const PER_LIJST_MAX = 20
const VELDEN_MAX = 30, TEKST_MAX = 200

/** Enkel gewone filterwaarden: geen geneste dingen, niet te veel en niet te lang. Anders null. */
export function leesStand(x: unknown): Stand | null {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null
  const velden = Object.entries(x as Record<string, unknown>)
  if (velden.length > VELDEN_MAX) return null
  const uit: Stand = {}
  for (const [k, v] of velden) {
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(k)) return null
    if (v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= TEKST_MAX)) uit[k] = v
    else return null
  }
  return uit
}

export function leesNaam(x: unknown): string | null {
  const t = typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : ''
  return t && t.length <= NAAM_MAX ? t : null
}

/** Is er iets anders gekozen dan de beginstand? Een veld dat ontbreekt, telt als de beginstand. */
export const verschil = (stand: Stand, standaard: Stand): Stand =>
  Object.fromEntries(Object.entries(stand).filter(([k, v]) => v !== (standaard[k] ?? null)))

/** Zelfde keuze? Enkel wat afwijkt van de beginstand telt, de volgorde niet. */
export function zelfde(a: Stand, b: Stand, standaard: Stand): boolean {
  const x = verschil(a, standaard), y = verschil(b, standaard), k = Object.keys(x)
  return k.length === Object.keys(y).length && k.every((v) => x[v] === y[v])
}

/** Een bewaarde stand op de filters van nu: onbekende velden en velden van een ander type vallen weg. */
export function opStandaard<S extends Stand>(bewaard: Stand, standaard: S): S {
  const uit: Stand = { ...standaard }
  for (const [k, v] of Object.entries(bewaard)) {
    if (!(k in standaard)) continue
    const s = standaard[k]
    if (v === null || s === null || typeof v === typeof s) uit[k] = v === null && s !== null ? s : v
  }
  return uit as S
}
