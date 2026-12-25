'use client'

import { installeerVangnetten } from '@/lib/vangnetten'

// Zodra dit stukje geladen is, nog vóór React de pagina tot leven wekt.
if (typeof window !== 'undefined') installeerVangnetten()

/** Vangnetten voor alle schermen (lib/vangnetten.ts). Toont niets. */
export function Vangnetten() {
  return null
}
