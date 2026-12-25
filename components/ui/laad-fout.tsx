'use client'

import { RefreshCw } from 'lucide-react'

/**
 * Laden lukte niet: dat staat er dan, met een knop. Nooit "nog geen …" of € 0 terwijl we het gewoon niet weten.
 * `klein` = binnen een kaart die er al staat.
 */
export function LaadFout({ opnieuw, tekst = 'Dit kon even niet geladen worden.', klein = false }: { opnieuw: () => unknown; tekst?: string; klein?: boolean }) {
  return (
    <div role="alert" className={klein ? 'flex items-center justify-between gap-3 flex-wrap py-2' : 'card-base text-center py-10 space-y-3'}>
      <p className="text-sm text-gray-600">{tekst}</p>
      <button type="button" onClick={() => void opnieuw()} className="btn-secondary text-sm"><RefreshCw className="h-4 w-4" />Opnieuw proberen</button>
    </div>
  )
}
