'use client'

import { useEffect, useRef, useState } from 'react'
import { Square } from 'lucide-react'
import { klokFijn, bedragNa, duurTekst, lopendeMinuten, TIMER_NAKIJKEN_MIN, type TimerGeld } from '@/lib/uitvoering/tijd'
import { leesDuur } from '@/lib/duur'

/**
 * De losse timer (4 dec 2026): een klein venster dat boven al je vensters blijft
 * staan (Picture-in-Picture in Chrome en Edge, anders een gewoon klein venster),
 * met de klok tot op de honderdste en voor de zaakvoerders het bedrag dat live
 * oploopt aan het uurtarief.
 *
 * De cijfers lopen op het animatiekader van het venster zelf (`win`) en worden
 * rechtstreeks in de tekst gezet, niet via React: zo blijven ze vlot lopen, ook
 * als het tabblad van de app op de achtergrond staat.
 */

export type LopendeTimer = { id: string; kaart_id: string; start_op: string; titel: string; bedrijf: string }

const EUR_LIVE = new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR', minimumFractionDigits: 4, maximumFractionDigits: 4 })
const EUR = new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR', minimumFractionDigits: 0, maximumFractionDigits: 2 })

export function TimerWidget({ lopend, geld, win, bezig, onStop, onOpen }: {
  lopend: LopendeTimer; geld: TimerGeld | null; win: Window; bezig: boolean
  onStop: (minuten?: number) => void; onOpen?: () => void
}) {
  const klokRef = useRef<HTMLSpanElement>(null)
  const geldRef = useRef<HTMLSpanElement>(null)
  const kostRef = useRef<HTMLSpanElement>(null)
  const [nakijken, setNakijken] = useState<string | null>(null)

  useEffect(() => {
    const start = Date.parse(lopend.start_op)
    let id = 0
    const tik = () => {
      const ms = Date.now() - start
      if (klokRef.current) klokRef.current.textContent = klokFijn(ms)
      if (geld && geldRef.current) geldRef.current.textContent = EUR_LIVE.format(bedragNa(geld.per_uur, ms))
      if (geld?.ook_kost && kostRef.current) kostRef.current.textContent = EUR_LIVE.format(bedragNa(geld.ook_kost, ms))
      id = win.requestAnimationFrame(tik)
    }
    tik()
    return () => win.cancelAnimationFrame(id)
  }, [lopend.start_op, geld, win])

  const stop = () => {
    const m = lopendeMinuten(lopend.start_op)
    // Liep de timer heel lang (vergeten?), dan eerst vragen hoe lang er echt gewerkt werd.
    if (m >= TIMER_NAKIJKEN_MIN) { setNakijken(duurTekst(m).replace(' ', '')); return }
    onStop()
  }

  return (
    <div className="fixed inset-0 bg-gray-900 text-white flex flex-col justify-between gap-2 p-4 select-none overflow-hidden">
      <div className="flex items-center gap-2 min-w-0">
        <span className="relative flex h-2.5 w-2.5 shrink-0"><span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60 animate-ping" /><span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400" /></span>
        {onOpen
          ? <button type="button" onClick={onOpen} className="text-xs text-white/70 hover:text-white truncate text-left" title="Project openen">{lopend.titel}</button>
          : <span className="text-xs text-white/70 truncate">{lopend.titel}</span>}
      </div>

      <div className="min-w-0">
        {/* Leeg in React: de klok en het bedrag zet de lus hierboven, zodat een nieuwe render ze nooit terugzet. */}
        <span ref={klokRef} className="block font-mono tabular-nums leading-none text-[clamp(1.75rem,13vw,4.5rem)]" />
        {geld && (
          <div className="mt-2 flex items-baseline gap-2 flex-wrap">
            <span ref={geldRef} className={`font-mono tabular-nums leading-none text-[clamp(1.1rem,8vw,2.75rem)] ${geld.soort === 'opbrengst' ? 'text-emerald-300' : 'text-white'}`} />
            <span className="text-[11px] text-white/50">{geld.soort === 'opbrengst' ? `aan ${EUR.format(geld.per_uur)} per uur` : `kost aan ${EUR.format(geld.per_uur)} per uur`}</span>
          </div>
        )}
        {geld?.ook_kost && (
          <p className="mt-1 text-[11px] text-white/50">kost <span ref={kostRef} className="font-mono tabular-nums" /> aan {EUR.format(geld.ook_kost)} per uur</p>
        )}
      </div>

      {nakijken === null ? (
        <div className="flex items-center justify-end">
          <button type="button" disabled={bezig} onClick={stop}
            className="inline-flex items-center gap-1.5 rounded-lg bg-white text-gray-900 px-3 py-1.5 text-sm font-semibold hover:bg-gray-100 disabled:opacity-60">
            <Square className="h-3.5 w-3.5 fill-current" />Stop
          </button>
        </div>
      ) : (
        <form className="flex items-center gap-2 flex-wrap text-sm" onSubmit={(e) => { e.preventDefault(); const m = leesDuur(nakijken); if (m) onStop(m) }}>
          <span className="text-white/80 text-xs basis-full">De timer liep {duurTekst(lopendeMinuten(lopend.start_op))}. Hoe lang werkte je echt?</span>
          <input className="rounded-lg px-2 py-1 text-sm w-24 text-gray-900" value={nakijken} onChange={(e) => setNakijken(e.target.value)} aria-label="Hoe lang" autoFocus />
          <button type="submit" disabled={bezig || !leesDuur(nakijken)} className="rounded-lg bg-white text-gray-900 px-3 py-1 font-semibold disabled:opacity-60">Bewaren</button>
          <button type="button" onClick={() => setNakijken(null)} className="text-white/70 hover:text-white">Annuleren</button>
        </form>
      )}
    </div>
  )
}

/** Neemt de stijlen van de app over in het losse venster (Tailwind, lettertypes). */
export function kopieerStijlen(van: Document, naar: Document) {
  for (const blad of Array.from(van.styleSheets)) {
    try {
      const st = naar.createElement('style')
      st.textContent = Array.from(blad.cssRules).map((r) => r.cssText).join('\n')
      naar.head.appendChild(st)
    } catch {
      // Een blad van een ander domein mag je niet uitlezen: dan als link.
      if (blad.href) {
        const l = naar.createElement('link')
        l.rel = 'stylesheet'; l.href = blad.href
        naar.head.appendChild(l)
      }
    }
  }
  naar.documentElement.className = van.documentElement.className
  naar.body.className = van.body.className
}

type DocPip = { requestWindow: (o: { width: number; height: number }) => Promise<Window> }

/**
 * Het losse venster openen. Chrome en Edge: Picture-in-Picture (blijft boven alles,
 * ook buiten de browser). Elders: een klein gewoon venster met /timer.
 */
export async function openLosVenster(metGeld: boolean): Promise<Window | null> {
  const dp = (window as unknown as { documentPictureInPicture?: DocPip }).documentPictureInPicture
  const hoogte = metGeld ? 200 : 150
  if (dp?.requestWindow) {
    try {
      const w = await dp.requestWindow({ width: 340, height: hoogte })
      kopieerStijlen(document, w.document)
      w.document.title = 'Timer'
      return w
    } catch { /* geweigerd of niet mogelijk: dan het gewone venster */ }
  }
  window.open('/timer', 'ngm-timer', `popup=yes,width=360,height=${hoogte + 40}`)
  return null
}
