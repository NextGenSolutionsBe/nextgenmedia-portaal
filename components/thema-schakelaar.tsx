'use client'

import { useEffect, useState } from 'react'
import { Moon, Sun } from 'lucide-react'
import { cn } from '@/lib/utils'
import { huidigThema, zetThema, THEMA_SLEUTEL, type Thema } from '@/lib/thema/schakelaar'
import { cirkelWissel } from '@/lib/beweging'

/**
 * Dag of nacht voor de app (9 dec 2026). Twee pillen naast elkaar, zoals de tabbladen.
 * Volgt ook een wissel in een ander tabblad (storage-event).
 */
export function ThemaSchakelaar({ className }: { className?: string }) {
  const [thema, setThema] = useState<Thema>('dag')
  useEffect(() => {
    setThema(huidigThema())
    const opEvent = (e: Event) => setThema((e as CustomEvent<Thema>).detail)
    const opOpslag = (e: StorageEvent) => {
      if (e.key !== THEMA_SLEUTEL) return
      const t: Thema = e.newValue === 'donker' ? 'donker' : 'dag'
      zetThema(t)
    }
    window.addEventListener('ngm-thema', opEvent)
    window.addEventListener('storage', opOpslag)
    return () => { window.removeEventListener('ngm-thema', opEvent); window.removeEventListener('storage', opOpslag) }
  }, [])

  const knop = (t: Thema, label: string, Icoon: typeof Sun) => (
    <button type="button" onClick={(e) => { if (t !== thema) cirkelWissel(e.currentTarget, () => { zetThema(t); setThema(t) }) }} aria-pressed={thema === t}
      className={cn('flex-1 inline-flex items-center justify-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-medium transition-colors',
        thema === t ? 'bg-gray-900 text-white' : 'text-gray-500 hover:text-gray-900')}>
      <Icoon className={cn('h-3.5 w-3.5 transition-transform duration-500', thema !== t && (t === 'dag' ? '-rotate-90' : 'rotate-45'))} />{label}
    </button>
  )

  return (
    <div role="group" aria-label="Dag of nacht" className={cn('flex items-center gap-1 rounded-full border border-black/[0.08] bg-white/60 p-1', className)}>
      {knop('dag', 'Dag', Sun)}
      {knop('donker', 'Nacht', Moon)}
    </div>
  )
}
