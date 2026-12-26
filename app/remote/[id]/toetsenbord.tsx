'use client'

/**
 * Typen op de laptop. Het schermtoetsenbord van de gsm schrijft in een verborgen
 * tekstvak; wat erin verandert gaat als tekst (Unicode) of als toets naar de
 * laptop. Zo werken ook Android-toetsenborden (keyCode 229, woordvoorstellen),
 * vegen en plakken. Een Bluetooth-toetsenbord gaat via keydown/keyup.
 */
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type MutableRefObject } from 'react'
import type { Mod } from '@/lib/remote/protocol'
import { SENTINEL, tekstVerschil, toetsNaarBericht, verschilNaarBerichten, type Platform } from '@/lib/remote/bediening'
import type { Zender, Zichtbaar } from './bediening'

export type ToetsenbordHandle = { open: () => void; sluit: () => void }

type Props = {
  zender: Zender
  plakRef: MutableRefObject<Mod[]>
  onPlakGebruikt: () => void
  platformRef: MutableRefObject<Platform>
  actief: boolean
  onFocus: (focus: boolean) => void
  /** Bovenkant van het zichtbare deel: daar staat het vak, zodat iOS niet gaat scrollen. */
  boven: number
}

export const Toetsenbord = forwardRef<ToetsenbordHandle, Props>(function Toetsenbord(props, ref) {
  const vak = useRef<HTMLTextAreaElement>(null)
  const p = useRef(props)
  p.current = props
  const laatste = useRef(SENTINEL)
  const samenstellen = useRef(false)
  /** Toetsen waarvoor we kd stuurden: enkel die krijgen een ku. */
  const ingedrukt = useRef(new Set<string>())

  function leeg() {
    const ta = vak.current
    if (!ta) return
    ta.value = SENTINEL
    laatste.current = SENTINEL
    try { ta.setSelectionRange(SENTINEL.length, SENTINEL.length) } catch { /* niet gefocust */ }
  }

  /** Vergelijk het vak met de vorige stand en stuur het verschil. */
  function verwerk() {
    const ta = vak.current
    if (!ta) return
    const nieuw = ta.value
    const v = tekstVerschil(laatste.current, nieuw)
    laatste.current = nieuw
    let opnieuw = false
    if ((v.wissen || v.tekst) && p.current.actief) {
      const r = verschilNaarBerichten(v, p.current.plakRef.current)
      for (const b of r.berichten) p.current.zender.input(b)
      if (r.modsGebruikt) { p.current.onPlakGebruikt(); opnieuw = true }
    }
    // Tijdens het samenstellen van een woord (Android) laten we het vak met rust.
    if (!samenstellen.current || opnieuw) leeg()
  }

  useImperativeHandle(ref, () => ({
    open() {
      const ta = vak.current
      if (!ta) return
      // Al gefocust maar het toetsenbord is weg (Android: terugknop): opnieuw focussen.
      if (document.activeElement === ta) ta.blur()
      ta.focus({ preventScroll: true })
      leeg()
    },
    sluit() { vak.current?.blur() },
  }), [])

  useEffect(() => {
    const ta = vak.current
    if (!ta) return
    leeg()
    const opInvoer = () => verwerk()
    const voorInvoer = (e: InputEvent) => {
      // De cursor staat (onzichtbaar) vooraan: Backspace zou niets wissen, dus zelf sturen.
      if (e.inputType === 'deleteContentBackward' && ta.selectionStart === 0 && ta.selectionEnd === 0) {
        e.preventDefault()
        if (p.current.actief) {
          const mods = p.current.plakRef.current
          p.current.zender.input({ e: 'kc', k: 'Backspace', mods: mods.slice() })
          if (mods.length) p.current.onPlakGebruikt()
        }
        leeg()
      }
    }
    const start = () => { samenstellen.current = true }
    const klaar = () => {
      samenstellen.current = false
      // Sommige browsers sturen het laatste input-event pas na compositionend.
      setTimeout(verwerk, 0)
    }
    const focus = () => { leeg(); p.current.onFocus(true) }
    const blur = () => { samenstellen.current = false; p.current.onFocus(false) }
    const cursorAchteraan = () => {
      if (document.activeElement !== ta || samenstellen.current) return
      const eind = ta.value.length
      if (ta.selectionStart !== eind || ta.selectionEnd !== eind) { try { ta.setSelectionRange(eind, eind) } catch { /* */ } }
    }
    ta.addEventListener('input', opInvoer)
    ta.addEventListener('beforeinput', voorInvoer)
    ta.addEventListener('compositionstart', start)
    ta.addEventListener('compositionend', klaar)
    ta.addEventListener('focus', focus)
    ta.addEventListener('blur', blur)
    ta.addEventListener('select', cursorAchteraan)
    document.addEventListener('selectionchange', cursorAchteraan)
    return () => {
      ta.removeEventListener('input', opInvoer)
      ta.removeEventListener('beforeinput', voorInvoer)
      ta.removeEventListener('compositionstart', start)
      ta.removeEventListener('compositionend', klaar)
      ta.removeEventListener('focus', focus)
      ta.removeEventListener('blur', blur)
      ta.removeEventListener('select', cursorAchteraan)
      document.removeEventListener('selectionchange', cursorAchteraan)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Toetsen van een (Bluetooth-)toetsenbord, ook als het vak niet gefocust is.
  useEffect(() => {
    const toets = (e: KeyboardEvent, richting: 'neer' | 'op') => {
      if (!p.current.actief) return
      const ta = vak.current
      const inVak = e.target === ta
      const doel = e.target as HTMLElement | null
      // Andere invoervelden met rust laten.
      if (!inVak && doel && (doel.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(doel.tagName))) return
      const plak = richting === 'neer' ? p.current.plakRef.current : []
      const r = toetsNaarBericht(e, richting, plak, p.current.platformRef.current)
      if (r.bericht) {
        if (r.bericht.e === 'kd') ingedrukt.current.add(r.bericht.k)
        if (r.bericht.e === 'ku') {
          if (!ingedrukt.current.has(r.bericht.k)) { e.preventDefault(); return }
          ingedrukt.current.delete(r.bericht.k)
        }
        p.current.zender.input(r.bericht)
      }
      if (r.modsGebruikt) p.current.onPlakGebruikt()
      if (r.afvangen) { e.preventDefault(); e.stopPropagation(); return }
      // Het vak is niet gefocust (enkel een fysiek toetsenbord): zelf typen.
      if (!inVak && richting === 'neer' && !e.isComposing) {
        if (Array.from(e.key).length === 1 && !e.ctrlKey && !e.metaKey) {
          p.current.zender.input({ e: 'txt', v: e.key })
          e.preventDefault()
        } else if (e.key === 'Backspace' || e.key === 'Enter') {
          p.current.zender.input({ e: 'kc', k: e.key, mods: [] })
          e.preventDefault()
        }
      }
    }
    const neer = (e: KeyboardEvent) => toets(e, 'neer')
    const op = (e: KeyboardEvent) => toets(e, 'op')
    // Wie wegwisselt terwijl een toets ingedrukt is: loslaten op de laptop.
    const los = () => {
      for (const k of ingedrukt.current) p.current.zender.input({ e: 'ku', k })
      ingedrukt.current.clear()
    }
    window.addEventListener('keydown', neer, true)
    window.addEventListener('keyup', op, true)
    window.addEventListener('blur', los)
    return () => {
      window.removeEventListener('keydown', neer, true)
      window.removeEventListener('keyup', op, true)
      window.removeEventListener('blur', los)
    }
  }, [])

  return (
    <textarea
      ref={vak}
      aria-label="Typen op de laptop"
      autoCapitalize="off"
      autoCorrect="off"
      autoComplete="off"
      spellCheck={false}
      enterKeyHint="enter"
      inputMode="text"
      rows={1}
      defaultValue={SENTINEL}
      className="fixed left-0 m-0 resize-none overflow-hidden border-0 p-0 outline-none"
      style={{
        top: props.boven,
        width: 2,
        height: 2,
        opacity: 0.01,
        fontSize: 16, // kleiner zoomt iOS in bij het focussen
        color: 'transparent',
        background: 'transparent',
        caretColor: 'transparent',
        pointerEvents: 'none',
        zIndex: 0,
      }}
    />
  )
})

/** Het zichtbare deel van het scherm (visualViewport): kleiner als het toetsenbord van de gsm open staat. */
export function useZichtbaar(focus: boolean): Zichtbaar {
  const [vv, setVv] = useState({ boven: 0, hoogte: 0, layout: 0 })
  useEffect(() => {
    const v = window.visualViewport
    let kader = 0
    const meet = () => {
      kader = 0
      setVv((oud) => {
        const nieuw = {
          boven: Math.round(v?.offsetTop ?? 0),
          hoogte: Math.round(v?.height ?? window.innerHeight),
          layout: Math.round(document.documentElement.clientHeight || window.innerHeight),
        }
        return oud.boven === nieuw.boven && oud.hoogte === nieuw.hoogte && oud.layout === nieuw.layout ? oud : nieuw
      })
    }
    const plan = () => { if (!kader) kader = requestAnimationFrame(meet) }
    meet()
    v?.addEventListener('resize', plan)
    v?.addEventListener('scroll', plan)
    window.addEventListener('resize', plan)
    return () => {
      if (kader) cancelAnimationFrame(kader)
      v?.removeEventListener('resize', plan)
      v?.removeEventListener('scroll', plan)
      window.removeEventListener('resize', plan)
    }
  }, [])
  const toetsenbord = focus && vv.hoogte > 0 && vv.layout > 0 && vv.hoogte < vv.layout * 0.85
  return useMemo(() => ({ boven: vv.boven, hoogte: vv.hoogte || vv.layout, toetsenbord }), [vv.boven, vv.hoogte, vv.layout, toetsenbord])
}
