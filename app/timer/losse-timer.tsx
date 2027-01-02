'use client'

import { useCallback, useEffect, useState } from 'react'
import { TimerWidget, type LopendeTimer } from '@/components/admin/timer-widget'
import type { TimerGeld } from '@/lib/uitvoering/tijd'

type Stand = { lopend: LopendeTimer | null; geld: TimerGeld | null }

export function LosseTimer() {
  const [stand, setStand] = useState<Stand | null>(null)
  const [bezig, setBezig] = useState(false)

  const laad = useCallback(async () => {
    try {
      const r = await fetch('/api/admin/projecten?lopend=1', { cache: 'no-store' })
      if (!r.ok) return
      const j = await r.json().catch(() => ({}))
      setStand({ lopend: (j.lopend as LopendeTimer | null) ?? null, geld: (j.geld as TimerGeld | null) ?? null })
    } catch { /* geen verbinding: de vorige stand blijft */ }
  }, [])
  useEffect(() => {
    void laad()
    // Wie de timer in de app stopt of start, zie je hier binnen de 20 seconden.
    const i = window.setInterval(() => void laad(), 20_000)
    const zichtbaar = () => { if (document.visibilityState === 'visible') void laad() }
    document.addEventListener('visibilitychange', zichtbaar)
    return () => { window.clearInterval(i); document.removeEventListener('visibilitychange', zichtbaar) }
  }, [laad])

  const stop = async (minuten?: number) => {
    setBezig(true)
    try {
      const r = await fetch('/api/admin/projecten', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actie: 'tijd.stop', ...(minuten ? { minuten } : {}) }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Stoppen mislukt')
      await laad()
    } catch (e) { window.alert(e instanceof Error ? e.message : 'Stoppen mislukt') } finally { setBezig(false) }
  }

  if (!stand) return <div className="fixed inset-0 bg-gray-900" />
  if (!stand.lopend) {
    return (
      <div className="fixed inset-0 bg-gray-900 text-white/70 flex items-center justify-center p-4 text-sm text-center">
        Er loopt geen timer. Start er een op een project, dan verschijnt hij hier.
      </div>
    )
  }
  const l = stand.lopend
  const pad = `/admin/projecten/${l.bedrijf === 'nextgenmedia' ? 'media' : 'solutions'}?kaart=${l.kaart_id}`
  return (
    <TimerWidget lopend={l} geld={stand.geld} win={window} bezig={bezig} onStop={(m) => void stop(m)}
      onOpen={() => {
        const o = window.opener as Window | null
        if (o && !o.closed) { o.location.href = pad; o.focus() } else window.open(pad, '_blank')
      }} />
  )
}
