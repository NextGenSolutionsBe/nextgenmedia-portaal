'use client'

import dynamic from 'next/dynamic'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { markdownVanDoc, schoonDocJson, type DocNode } from '@/lib/agenda/doc-opmaak'

// Dezelfde editor als de agenda en de documenten, pas geladen als de briefing in beeld komt.
const RijkeEditor = dynamic(() => import('@/app/admin/agenda/rijke-editor').then((m) => m.RijkeEditor), {
  ssr: false,
  loading: () => <div className="min-h-[80px] rounded-lg bg-gray-50 animate-pulse" />,
})

/**
 * De briefing: opgemaakte tekst (koppen, vet, lijstjes, afvinklijst, tabellen,
 * links). Het team schrijft en bewaart vanzelf; de medewerker leest.
 */
export function Briefing({ woId, json, tekst, mag, onBewaar }: { woId: string; json: unknown; tekst: string | null; mag: boolean; onBewaar?: (json: DocNode, tekst: string, gezien: string[]) => Promise<unknown> }) {
  const klok = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // Enkel echte invoer bewaart: de editor zet de tekst bij het openen netjes, dat mag geen opslag geven.
  const aangeraakt = useRef(false)
  // Eén bewaring tegelijk: komt er tijdens een trage bewaring nieuwe tekst bij, dan vertrekt enkel de
  // laatste versie erna. Anders komt een oude versie soms na de nieuwe toe.
  const loopt = useRef(false)
  const wacht = useRef<[DocNode, string] | null>(null)
  // De tekst die er volgens dit venster bewaard staat, en de laatst verstuurde (viel het antwoord weg, dan staat die er misschien toch).
  const bekend = useRef(tekst ?? '')
  const verstuurd = useRef<string | null>(null)
  // Schreef iemand anders er intussen in, dan blijft staan wat jij typte en bewaart er niets meer vanzelf.
  const [botsing, setBotsing] = useState('')
  const gestopt = useRef(false)
  const bewaar = async (j: DocNode, t: string): Promise<void> => {
    if (gestopt.current) return
    if (loopt.current) { wacht.current = [j, t]; return }
    loopt.current = true
    const gezien = [bekend.current, ...(verstuurd.current === null ? [] : [verstuurd.current])]
    verstuurd.current = markdownVanDoc(schoonDocJson(j))
    try { await onBewaar?.(j, t, gezien); bekend.current = verstuurd.current } catch (e) {
      const fout = e instanceof Error ? e.message : 'Bewaren mislukt'
      if ((e as { status?: number } | null)?.status === 409) { gestopt.current = true; setBotsing(fout) } else toast.error(fout)
    } finally { loopt.current = false }
    const v = wacht.current
    wacht.current = null
    if (v) await bewaar(...v)
  }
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
          klok.current = setTimeout(() => void bewaar(j, t), 900)
        }}
      />
      {botsing && <p role="alert" className="mt-2 text-xs text-red-700">{botsing}</p>}
    </div>
  )
}
