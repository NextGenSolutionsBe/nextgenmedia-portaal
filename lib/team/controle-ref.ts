import type { NakijkSoort } from '@/lib/werking/medewerkers'

/**
 * Waar een controle (nakijken) over gaat, uit haar sleutel. De goedkeuring geldt voor soort + ref,
 * dus titel en link voor wie goedkeurt komen van hetzelfde stuk werk en nooit uit de browser.
 */
export type ControleDoel =
  | { wat: 'content'; clientId: string; maand: string }
  | { wat: 'audit'; dealId: string }
  | { wat: 'workflow'; workflowId: string }
  | { wat: 'oplevering'; versieId: string }

const U = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const CONTENT = new RegExp(`^content:(${U}):(\\d{4}-(?:0[1-9]|1[0-2]))$`, 'i')
const LOS = new RegExp(`^(audit|workflow|oplevering):(${U})$`, 'i')

/** Null = geen geldige sleutel, of een sleutel die niet bij deze soort hoort. */
export function leesControleRef(soort: NakijkSoort, ref: unknown): ControleDoel | null {
  if (typeof ref !== 'string') return null
  if (soort === 'media_content') {
    const m = ref.match(CONTENT)
    return m ? { wat: 'content', clientId: m[1], maand: m[2] } : null
  }
  const m = ref.match(LOS)
  if (!m) return null
  if (soort === 'solutions_audit') return m[1] === 'audit' ? { wat: 'audit', dealId: m[2] } : null
  if (m[1] === 'oplevering') return { wat: 'oplevering', versieId: m[2] }
  return soort === 'solutions_oplevering' && m[1] === 'workflow' ? { wat: 'workflow', workflowId: m[2] } : null
}

/** Welke soort nakijken hoort bij een oplevering van dit bedrijf (zelfde regel als bij het delen van een versie). */
export const opleveringSoort = (bedrijf: string | null | undefined): NakijkSoort => (bedrijf === 'nextgensolutions' ? 'solutions_oplevering' : 'media_oplevering')
