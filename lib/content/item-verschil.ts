import { normaliseerKanalen } from '@/lib/social-platforms'

/**
 * Een post aanpassen terwijl een collega of de klant hem ook open heeft (25 dec 2026): het paneel stuurt enkel de
 * velden die je zelf veranderde, met wat er stond toen je begon (`gezien`). Zo zet Opslaan nooit een tekst of dag van
 * iemand anders terug. Veranderde iemand intussen precies hetzelfde veld, dan weigert de server.
 */
type Rij = Record<string, unknown>

const vlak = (veld: string, v: unknown): string => {
  if (veld === 'platforms') return normaliseerKanalen(v).sort().join(',')
  const t = v === null || v === undefined ? '' : String(v)
  return veld === 'planned_time' ? t.slice(0, 5) : veld === 'planned_date' ? t.slice(0, 10) : t
}

/** Wat je zelf veranderde sinds `basis`, en wat daar toen stond. */
export function itemVerschil(basis: Rij, nu: Rij): { patch: Rij; gezien: Rij } {
  const patch: Rij = {}, gezien: Rij = {}
  for (const [veld, waarde] of Object.entries(nu)) {
    const was = veld === 'platforms' && !(basis.platforms as unknown[] | null)?.length ? basis.platform : basis[veld]
    if (vlak(veld, waarde) === vlak(veld, was)) continue
    patch[veld] = waarde
    gezien[veld] = was ?? null
  }
  return { patch, gezien }
}

/** Velden die iemand anders intussen aanpaste: er staat nu niet meer wat het scherm toonde, en ook niet wat je bewaart. */
export function intussenGewijzigd(rij: Rij, gezien: unknown, nieuw: Rij): string[] {
  if (!gezien || typeof gezien !== 'object' || Array.isArray(gezien)) return []
  return Object.entries(gezien as Rij).filter(([veld, was]) => {
    if (!(veld in nieuw)) return false
    const staat = veld === 'platforms' && !(rij.platforms as unknown[] | null)?.length ? rij.platform : rij[veld]
    return vlak(veld, staat) !== vlak(veld, was) && vlak(veld, staat) !== vlak(veld, nieuw[veld])
  }).map(([veld]) => veld)
}

export const INTUSSEN_GEWIJZIGD = 'Iemand paste dit item intussen ook aan. Kopieer wat je typte, vernieuw de pagina en pas het opnieuw aan.'
