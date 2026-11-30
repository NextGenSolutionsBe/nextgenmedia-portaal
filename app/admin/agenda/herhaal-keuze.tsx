'use client'

import { HERHALINGEN, type Herhaling } from '@/lib/agenda/herhaling'
import { dag, type Item } from '@/lib/agenda/model'
import { focusRing } from './gedeeld'

/** De dag waarop een taak staat (begin, anders einde, anders de deadline), in Brusselse tijd. */
export const itemDatum = (i: Pick<Item, 'start_op' | 'eind_op' | 'deadline_op'>): string | null => {
  const t = i.start_op ?? i.eind_op ?? i.deadline_op
  return t ? dag(t) : null
}

/** "maandag 14 december" */
export const langeDag = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('nl-BE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })

/** Niet, Elke dag, Elke week, Elke maand, Elk jaar: één keuze, nog eens klikken = niet meer herhalen. */
export function HerhaalKeuze({ waarde, onKies, disabled, uitleg }: { waarde: Herhaling | null; onKies: (h: Herhaling | null) => void; disabled?: boolean; uitleg?: string | null }) {
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Herhalen">
        <button type="button" disabled={disabled} aria-pressed={!waarde} onClick={() => onKies(null)}
          className={`rounded-full border px-2.5 py-1 text-xs ${!waarde ? 'bg-gray-900 border-gray-900 text-white' : 'border-gray-200 text-gray-600 hover:border-gray-400'} ${focusRing}`}>Niet</button>
        {HERHALINGEN.map((h) => (
          <button key={h.key} type="button" disabled={disabled} aria-pressed={waarde === h.key} onClick={() => onKies(waarde === h.key ? null : h.key)}
            className={`rounded-full border px-2.5 py-1 text-xs ${waarde === h.key ? 'bg-gray-900 border-gray-900 text-white' : 'border-gray-200 text-gray-600 hover:border-gray-400'} ${focusRing}`}>{h.label}</button>
        ))}
      </div>
      {uitleg && <p className="text-xs text-gray-500">{uitleg}</p>}
    </div>
  )
}
