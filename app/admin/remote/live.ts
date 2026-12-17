'use client'

import { useEffect, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { kanaalVoor, type AgentPresence } from '@/lib/remote/protocol'

/**
 * Live status van laptops via presence op hun privékanaal. Enkel voor
 * laptops waar je toegang toe hebt (de databank laat anderen niet toe).
 * Geeft per apparaat-id de presence van de agent, of null als hij er niet is.
 */
export function useLivePresence(ids: string[]): Record<string, AgentPresence | null> {
  const [stand, setStand] = useState<Record<string, AgentPresence | null>>({})
  const sleutel = [...ids].sort().join(',')
  const supa = useRef<ReturnType<typeof createClient> | null>(null)

  useEffect(() => {
    if (!sleutel) return
    const supabase = (supa.current ??= createClient())
    let weg = false
    const kanalen: ReturnType<typeof supabase.channel>[] = []
    ;(async () => {
      try { await supabase.realtime.setAuth() } catch { /* zonder sessie lukt het kanaal toch niet */ }
      if (weg) return
      for (const id of sleutel.split(',')) {
        const ch = supabase.channel(kanaalVoor(id), { config: { private: true, broadcast: { self: false } } })
        const lees = () => {
          const st = ch.presenceState() as Record<string, (AgentPresence & { presence_ref?: string })[]>
          const agent = st.agent?.[st.agent.length - 1] ?? null
          setStand((s) => ({ ...s, [id]: agent && agent.rol === 'agent' ? agent : null }))
        }
        ch.on('presence', { event: 'sync' }, lees).subscribe()
        kanalen.push(ch)
      }
    })()
    return () => {
      weg = true
      for (const ch of kanalen) supabase.removeChannel(ch)
    }
  }, [sleutel])

  return stand
}
