'use client'

/**
 * Het scrollwiel rechts op het scherm (13 dec 2026): werkt als het wieltje van een
 * muis. Het scrollt waar de cursor op de laptop staat (tik eerst op wat je wil
 * scrollen). Draaien met de vinger: omlaag = naar beneden scrollen. De pijltjes
 * scrollen één inkeping, ingedrukt houden blijft scrollen.
 * Rekenregels in lib/remote/bediening.ts (WIEL, wielStappen, wielBericht).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { WIEL, wielBericht, wielStappen, type Platform } from '@/lib/remote/bediening'
import type { Zender } from './bediening'

type Props = { zender: Zender; platform: Platform }

/** Afstand tussen de ribbels op het wiel (px): schuift mee met de vinger. */
const RIBBEL = 7

export function Scrollwiel({ zender, platform }: Props) {
  const [actief, setActief] = useState(false)
  const wielRef = useRef<HTMLDivElement>(null)
  const sleep = useRef<{ id: number; y: number; rest: number } | null>(null)
  const verschuiving = useRef(0)
  const herhaal = useRef<{ start?: ReturnType<typeof setTimeout>; iv?: ReturnType<typeof setInterval> }>({})
  const platformRef = useRef(platform)
  platformRef.current = platform

  const stuur = useCallback((inkepingen: number) => {
    const b = wielBericht(inkepingen, platformRef.current)
    if (!b) return
    zender.input(b)
    try { navigator.vibrate?.(4) } catch { /* niet ondersteund */ }
  }, [zender])

  const draai = (d: number) => {
    verschuiving.current = (verschuiving.current + d) % (RIBBEL * 1000)
    const el = wielRef.current
    if (el) el.style.backgroundPositionY = `${verschuiving.current}px`
  }

  // ── Het wiel draaien ───────────────────────────────────────────────────────

  const wielNeer = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* */ }
    sleep.current = { id: e.pointerId, y: e.clientY, rest: 0 }
    setActief(true)
  }
  const wielBeweeg = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = sleep.current
    if (!s || s.id !== e.pointerId) return
    e.preventDefault()
    e.stopPropagation()
    const d = e.clientY - s.y
    if (!d) return
    s.y = e.clientY
    draai(d)
    const r = wielStappen(s.rest, d)
    s.rest = r.rest
    if (r.inkepingen) stuur(r.inkepingen)
  }
  const wielLos = (e: React.PointerEvent<HTMLDivElement>) => {
    if (sleep.current?.id !== e.pointerId) return
    e.stopPropagation()
    sleep.current = null
    setActief(false)
  }

  // ── Pijltjes: één inkeping, ingedrukt houden = blijven scrollen ────────────

  const stopHerhaal = useCallback(() => {
    const h = herhaal.current
    if (h.start) clearTimeout(h.start)
    if (h.iv) clearInterval(h.iv)
    herhaal.current = {}
    setActief(false)
  }, [])
  useEffect(() => stopHerhaal, [stopHerhaal])

  const pijlNeer = (richting: 1 | -1) => (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault()
    e.stopPropagation()
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* */ }
    stopHerhaal()
    setActief(true)
    stuur(richting)
    draai(richting * RIBBEL)
    herhaal.current.start = setTimeout(() => {
      herhaal.current.iv = setInterval(() => { stuur(richting); draai(richting * RIBBEL) }, WIEL.herhaalMs)
    }, WIEL.herhaalStartMs)
  }
  const pijlLos = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    stopHerhaal()
  }

  const knop = 'flex h-11 w-full shrink-0 items-center justify-center text-white/85 active:text-white'

  return (
    <div
      role="group"
      aria-label="Scrollwiel"
      className={`absolute z-20 flex w-12 select-none flex-col items-stretch overflow-hidden rounded-full bg-black/55 shadow-lg ring-1 ring-white/15 backdrop-blur-sm transition-opacity duration-150 ${actief ? 'opacity-100' : 'opacity-60'}`}
      style={{
        right: 'max(env(safe-area-inset-right), 8px)',
        top: 'calc(50% + 22px)',
        height: 'min(56dvh, 280px)',
        transform: 'translateY(-50%)',
        touchAction: 'none',
        WebkitTouchCallout: 'none',
        WebkitTapHighlightColor: 'transparent',
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <button
        type="button"
        aria-label="Omhoog scrollen"
        className={knop}
        style={{ touchAction: 'none' }}
        onPointerDown={pijlNeer(-1)}
        onPointerUp={pijlLos}
        onPointerCancel={pijlLos}
        onLostPointerCapture={pijlLos}
      >
        <ChevronUp className="h-5 w-5" strokeWidth={2.5} />
      </button>
      <div
        ref={wielRef}
        aria-hidden
        className="mx-2 flex-1 rounded-full ring-1 ring-white/20"
        style={{
          touchAction: 'none',
          background: `repeating-linear-gradient(to bottom, rgba(255,255,255,0.32) 0px, rgba(255,255,255,0.32) 2px, rgba(255,255,255,0.06) 2px, rgba(255,255,255,0.06) ${RIBBEL}px)`,
          boxShadow: 'inset 0 10px 10px -6px rgba(0,0,0,0.7), inset 0 -10px 10px -6px rgba(0,0,0,0.7)',
        }}
        onPointerDown={wielNeer}
        onPointerMove={wielBeweeg}
        onPointerUp={wielLos}
        onPointerCancel={wielLos}
        onLostPointerCapture={wielLos}
      />
      <button
        type="button"
        aria-label="Omlaag scrollen"
        className={knop}
        style={{ touchAction: 'none' }}
        onPointerDown={pijlNeer(1)}
        onPointerUp={pijlLos}
        onPointerCancel={pijlLos}
        onLostPointerCapture={pijlLos}
      >
        <ChevronDown className="h-5 w-5" strokeWidth={2.5} />
      </button>
    </div>
  )
}
