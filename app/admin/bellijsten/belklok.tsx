'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { Loader2, Play, Square } from 'lucide-react'
import { Modal } from '@/app/admin/materiaal/dialogen'
import { INP } from '@/app/admin/instellingen/ui'
import { NaarBody } from '@/components/admin/naar-body'
import { leesDuur } from '@/lib/duur'
import { duurTekst, urenTekst } from '@/lib/bellijsten/model'
import { api, post } from './gedeeld'
import { cn } from '@/lib/utils'

type Klok = { id: string; start_op: string; lijst_id: string | null } | null

// Eén stand voor alle knoppen op de pagina (lijst en focus mode tonen dezelfde klok).
let stand: { geladen: boolean; klok: Klok } = { geladen: false, klok: null }
const luisteraars = new Set<() => void>()
const zet = (k: Klok) => { stand = { geladen: true, klok: k }; luisteraars.forEach((f) => f()) }
let laden: Promise<void> | null = null
let straks: ReturnType<typeof setTimeout> | undefined
function laadKlok() {
  // Lukt het lezen niet, dan blijft staan wat er stond: een klok die loopt, toont zich nooit als gestopt.
  // Wisten we nog niets, dan blijft de knop laden en vragen we het zo opnieuw, zolang hij op het scherm staat.
  laden ??= api<{ klok: Klok }>('/api/admin/bellijsten?klok=1').then((r) => zet(r.klok))
    .catch(() => { clearTimeout(straks); straks = setTimeout(() => { if (!stand.geladen && luisteraars.size) void laadKlok() }, 10_000) })
    .finally(() => { laden = null })
  return laden
}
const abonneer = (f: () => void) => { luisteraars.add(f); return () => { luisteraars.delete(f) } }

const LANG = 8 * 3600

function tijd(sec: number) {
  const u = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60
  return `${u}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

/**
 * De belklok: Start bellen als je begint met cold callen, Stop als je pauzeert
 * of klaar bent. Telt de uren gebeld in de verkoopstatistieken.
 */
export function BelKlok({ lijstId, klein = false }: { lijstId?: string | null; klein?: boolean }) {
  const s = useSyncExternalStore(abonneer, () => stand, () => stand)
  const [bezig, setBezig] = useState(false)
  const [nu, setNu] = useState(() => Date.now())
  const [vraag, setVraag] = useState<{ sec: number } | null>(null)
  useEffect(() => { if (!stand.geladen) void laadKlok() }, [])
  useEffect(() => {
    if (!s.klok) return
    const t = setInterval(() => setNu(Date.now()), 1000)
    return () => clearInterval(t)
  }, [s.klok])

  const start = async () => {
    setBezig(true)
    try { const r = await post<{ klok: Klok }>({ actie: 'klok.start', lijst_id: lijstId ?? null }); zet(r.klok); toast.success('Belklok gestart.') }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Starten lukte niet.') }
    setBezig(false)
  }
  const stop = async (seconden: number | null) => {
    setBezig(true)
    try {
      const r = await post<{ seconden: number }>({ actie: 'klok.stop', seconden })
      zet(null); setVraag(null)
      toast.success(`Gestopt. ${duurTekst(r.seconden)} gebeld.`)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Stoppen lukte niet.'); void laadKlok() }
    setBezig(false)
  }
  const verstreken = s.klok ? Math.max(0, Math.floor((nu - Date.parse(s.klok.start_op)) / 1000)) : 0
  const klikStop = () => (verstreken >= LANG ? setVraag({ sec: verstreken }) : void stop(null))

  if (!s.geladen) return <span className={cn('btn-secondary opacity-60', klein && 'px-3 py-1.5 text-xs')}><Loader2 className="h-4 w-4 animate-spin" />Belklok</span>
  return (
    <>
      {s.klok ? (
        <span className={cn('inline-flex items-center gap-2 rounded-full bg-green-50 border border-green-200 pl-3 pr-1 py-1', klein ? 'text-xs' : 'text-sm')}>
          <span className="h-2 w-2 rounded-full bg-green-600 animate-pulse" aria-hidden />
          <span className="text-green-900">Aan het bellen <span className="font-mono tabular-nums">{tijd(verstreken)}</span></span>
          <button type="button" onClick={klikStop} disabled={bezig} className={cn('btn-primary', klein ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5')} title="Stop: pauze of klaar">
            {bezig ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Square className="h-3.5 w-3.5" fill="currentColor" />}Stop
          </button>
        </span>
      ) : (
        <button type="button" onClick={start} disabled={bezig} className={cn('btn-secondary border-green-300 text-green-900', klein && 'px-3 py-1.5 text-xs')} title="Start de belklok als je begint met cold callen">
          {bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4 text-green-700" fill="currentColor" />}Start bellen
        </button>
      )}
      {vraag && <LangVraag sec={vraag.sec} bezig={bezig} onSluit={() => setVraag(null)} onStop={stop} />}
    </>
  )
}

/** De klok liep 8 uur of langer: hoe lang werd er echt gebeld? */
function LangVraag({ sec, bezig, onSluit, onStop }: { sec: number; bezig: boolean; onSluit: () => void; onStop: (s: number | null) => void }) {
  const [duur, setDuur] = useState('')
  const min = leesDuur(duur)
  return (
    <NaarBody>
      <Modal titel="Hoe lang heb je echt gebeld?" sub={`De klok liep ${urenTekst(sec)}. Vergeten te stoppen?`} onSluit={onSluit}
        voet={<>
          <button type="button" disabled={bezig} onClick={() => onStop(null)} className="btn-secondary">Klopt, {urenTekst(sec)}</button>
          <button type="button" disabled={bezig || !min} onClick={() => min && onStop(min * 60)} className="btn-primary">Stoppen</button>
        </>}>
        <label className="block text-xs font-medium text-gray-700 mb-1" htmlFor="bel-duur">Echt gebeld</label>
        <input id="bel-duur" autoFocus className={INP} value={duur} onChange={(e) => setDuur(e.target.value)} placeholder="Bv. 2u30 of 90 min" />
      </Modal>
    </NaarBody>
  )
}
