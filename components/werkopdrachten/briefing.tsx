'use client'

import dynamic from 'next/dynamic'
import { useRef } from 'react'
import type { DocNode } from '@/lib/agenda/doc-opmaak'

// Dezelfde editor als de agenda en de documenten, pas geladen als de briefing in beeld komt.
const RijkeEditor = dynamic(() => import('@/app/admin/agenda/rijke-editor').then((m) => m.RijkeEditor), {
  ssr: false,
  loading: () => <div className="min-h-[80px] rounded-lg bg-gray-50 animate-pulse" />,
})

/**
 * De briefing: opgemaakte tekst (koppen, vet, lijstjes, afvinklijst, tabellen,
 * links). Het team schrijft en bewaart vanzelf; de medewerker leest.
 */
export function Briefing({ woId, json, tekst, mag, onBewaar }: { woId: string; json: unknown; tekst: string | null; mag: boolean; onBewaar?: (json: DocNode, tekst: string) => void }) {
  const klok = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // Enkel echte invoer bewaart: de editor zet de tekst bij het openen netjes, dat mag geen opslag geven.
  const aangeraakt = useRef(false)
  if (!mag && !json && !tekst) return <p className="text-sm text-gray-400">Nog geen briefing.</p>
  return (
    <div className="prose-sm max-w-none" onKeyDown={() => { aangeraakt.current = true }} onPaste={() => { aangeraakt.current = true }} onMouseUp={() => { aangeraakt.current = true }}>
      <RijkeEditor
        docId={`wo-${woId}`}
        json={(json as DocNode | null) ?? null}
        markdown={tekst ?? ''}
        mag={mag}
        kort
        placeholder="Wat moet er gebeuren, hoe, voor wie en waarop letten…"
        onWijzig={(j, t) => {
          if (!onBewaar || !aangeraakt.current) return
          if (klok.current) clearTimeout(klok.current)
          klok.current = setTimeout(() => onBewaar(j, t), 900)
        }}
      />
    </div>
  )
}
