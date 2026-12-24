'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { NaarBody } from '@/components/admin/naar-body'

const BREEDTE = 288

/**
 * Een filterknop ("Jaar: Boekjaar 2027") die een klein menu opent. Het menu
 * staat in <body> en blijft altijd binnen het scherm; klik ernaast, Esc of
 * scrollen sluit het.
 */
export function FilterKnop({ label, waarde, actief, wis, wisLabel, children }: {
  label: string
  waarde: string
  /** Er staat een filter op (bv. een maand gekozen): de knop is dan zwart. */
  actief?: boolean
  /** Met een filter erop: een kruisje op de knop haalt het weg. */
  wis?: () => void
  wisLabel?: string
  children: (sluit: () => void) => ReactNode
}) {
  const knop = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [plek, setPlek] = useState<{ left: number; top: number } | null>(null)
  const sluit = () => setPlek(null)

  const open = () => {
    const r = knop.current?.getBoundingClientRect()
    if (!r) return
    const breed = Math.min(BREEDTE, window.innerWidth - 16)
    setPlek({ left: Math.max(8, Math.min(r.left, window.innerWidth - breed - 8)), top: r.bottom + 8 })
  }

  useEffect(() => {
    if (!plek) return
    const buiten = (e: MouseEvent | TouchEvent) => {
      const t = e.target as Node
      if (menu.current?.contains(t) || knop.current?.contains(t)) return
      sluit()
    }
    const toets = (e: KeyboardEvent) => { if (e.key === 'Escape') { sluit(); knop.current?.focus() } }
    window.addEventListener('mousedown', buiten)
    window.addEventListener('touchstart', buiten)
    window.addEventListener('keydown', toets)
    window.addEventListener('scroll', sluit, true)
    window.addEventListener('resize', sluit)
    return () => {
      window.removeEventListener('mousedown', buiten)
      window.removeEventListener('touchstart', buiten)
      window.removeEventListener('keydown', toets)
      window.removeEventListener('scroll', sluit, true)
      window.removeEventListener('resize', sluit)
    }
  }, [plek])

  return (
    <>
      <span className={`inline-flex items-center rounded-full border text-sm transition whitespace-nowrap ${actief ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-900 border-gray-200 hover:border-gray-400'}`}>
        <button ref={knop} type="button" onClick={() => (plek ? sluit() : open())} aria-haspopup="menu" aria-expanded={!!plek}
          className={`inline-flex items-center gap-2 py-2 pl-3.5 ${actief && wis ? 'pr-1.5' : 'pr-3.5'}`}>
          <span className={`text-[11px] uppercase tracking-wide font-mono ${actief ? 'text-white/70' : 'text-gray-500'}`}>{label}</span>
          <span className="font-semibold">{waarde}</span>
          <ChevronDown className={`h-4 w-4 transition ${plek ? 'rotate-180' : ''}`} />
        </button>
        {actief && wis && (
          <button type="button" onClick={() => { sluit(); wis() }} aria-label={wisLabel ?? 'Filter weghalen'} title={wisLabel ?? 'Filter weghalen'}
            className="mr-1.5 h-6 w-6 inline-flex items-center justify-center rounded-full bg-white/15 hover:bg-white/30">
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </span>
      {plek && (
        <NaarBody>
          <div ref={menu} role="menu" style={{ left: plek.left, top: plek.top, width: Math.min(BREEDTE, window.innerWidth - 16) }}
            className="fixed z-50 rounded-2xl bg-white border border-gray-200 shadow-xl p-2 max-h-[70vh] overflow-y-auto animate-fade-in">
            {children(sluit)}
          </div>
        </NaarBody>
      )}
    </>
  )
}

/** Eén keuze in het menu. */
export function Keuze({ gekozen, onClick, children, sub }: { gekozen: boolean; onClick: () => void; children: ReactNode; sub?: ReactNode }) {
  return (
    <button type="button" role="menuitemradio" aria-checked={gekozen} onClick={onClick}
      className={`w-full text-left rounded-xl px-3 py-2 text-sm transition ${gekozen ? 'bg-gray-900 text-white' : 'hover:bg-gray-100 text-gray-900'}`}>
      <span className="font-medium">{children}</span>
      {sub && <span className={`block text-xs ${gekozen ? 'text-white/70' : 'text-gray-500'}`}>{sub}</span>}
    </button>
  )
}
