'use client'

import { NGS_SOORTEN, type NgsSoort } from '@/lib/uitvoering/model'
import { cn } from '@/lib/utils'

/**
 * Soort van een contract van NextGenSolutions (30 nov 2026): audit, implementatie
 * of anders. Bepaalt welke kaart er op Projecten komt zodra het werk start.
 */
export function NgsSoortKiezer({ waarde, onChange, id, disabled }: {
  waarde: NgsSoort | null
  onChange: (v: NgsSoort) => void
  id?: string
  disabled?: boolean
}) {
  return (
    <div id={id} role="radiogroup" className="grid grid-cols-1 sm:grid-cols-3 gap-2">
      {NGS_SOORTEN.map((s) => {
        const aan = waarde === s.key
        return (
          <button key={s.key} type="button" role="radio" aria-checked={aan} disabled={disabled} onClick={() => onChange(s.key)}
            className={cn('text-left px-3 py-2 rounded-xl border transition-colors disabled:opacity-50',
              aan ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-gray-200 hover:bg-gray-50 text-gray-900')}>
            <div className="text-sm font-medium">{s.label}</div>
            <div className={cn('text-[11px]', aan ? 'text-white/70' : 'text-gray-500')}>{s.uitleg}</div>
          </button>
        )
      })}
    </div>
  )
}
