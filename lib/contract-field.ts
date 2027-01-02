// Het soort invulveld op een contract of template. Apart van contract-ai.ts
// (enkel server), zodat editor en tekenpagina dezelfde types gebruiken.

export const CONTRACT_FIELD_TYPES = ['text', 'email', 'phone', 'date', 'number', 'checkbox', 'signature'] as const
export type ContractFieldType = (typeof CONTRACT_FIELD_TYPES)[number]

export type ContractField = {
  label: string
  type: ContractFieldType
  page_number: number      // 1-indexed
  x: number                // % van links (0-100)
  y: number                // % van boven (0-100)
  width: number            // punten
  height: number           // punten
  required: boolean
  placeholder?: string
  confidence?: number      // 0-1; < 0.6 → "controle aanbevolen"
  /** Wie vult in: leeg = de klant, 'ons' = wij bij het tegentekenen (lib/contracten/ons-velden.ts). */
  wie?: 'ons'
}
