'use client'

import { useEffect, useState } from 'react'
import { WifiOff } from 'lucide-react'
import { weinigBeweging } from '@/lib/beweging'
import { emailStand } from '@/lib/veld-stand'

/**
 * Het gevoel van de app, één keer per layout (2 jan 2027, uit het UI/UX-handboek):
 * - een uitleg bij knoppen die meteen leesbaar is (in plaats van het trage gele vakje van de browser);
 * - op de gsm een venster van onder wegvegen, precies alsof je ernaast tikt;
 * - een seintje als het internet weg is;
 * - een e-mailadres dat niet klopt krijgt een rode rand zodra je het veld verlaat, en wordt groen zodra het juist is.
 * Alles luistert op het document: schermen hoeven niets te doen en blijven zonder ook gewoon werken.
 */
export function AppGevoel() {
  const [weg, setWeg] = useState(false)
  useEffect(() => {
    const kijk = () => setWeg(!navigator.onLine)
    kijk()
    window.addEventListener('online', kijk); window.addEventListener('offline', kijk)
    const af = [tips(), wegvegen(), veldcheck()]
    return () => { window.removeEventListener('online', kijk); window.removeEventListener('offline', kijk); af.forEach((f) => f()) }
  }, [])
  return (
    <div aria-live="polite" className="fixed inset-x-0 bottom-0 z-[70] flex justify-center pointer-events-none pb-[calc(1rem+env(safe-area-inset-bottom))]">
      {weg && <div className="m-op inline-flex items-center gap-2 rounded-full bg-gray-900 text-white px-4 py-2 text-sm shadow-xl"><WifiOff className="h-4 w-4" />Geen internet. Bewaren lukt pas als je weer verbinding hebt.</div>}
    </div>
  )
}

/**
 * E-mailvelden kleuren mee (enkel tonen: opslaan en versturen kijken zelf na, zoals altijd). Pas een fout als je klaar bent
 * met typen en het veld verlaat; een fout die je verbetert, verdwijnt meteen.
 */
function veldcheck(): () => void {
  const isVeld = (e: Event): HTMLInputElement | null => { const t = e.target; return t instanceof HTMLInputElement && t.type === 'email' && !t.readOnly && !t.disabled ? t : null }
  const zet = (v: HTMLInputElement, uit: '' | 'goed' | 'fout') => {
    if (uit) v.dataset.check = uit; else delete v.dataset.check
    // Enkel ons eigen teken weghalen: een scherm dat zelf een fout meldt, blijft de baas.
    if (uit === 'fout') { if (!v.hasAttribute('aria-invalid')) { v.setAttribute('aria-invalid', 'true'); v.dataset.checkAria = '' } }
    else if (v.dataset.checkAria !== undefined) { v.removeAttribute('aria-invalid'); delete v.dataset.checkAria }
  }
  const typt = (e: Event) => { const v = isVeld(e); if (v) { const s = emailStand(v.value, v.multiple); zet(v, s === 'fout' ? '' : s) } }
  const weg = (e: Event) => { const v = isVeld(e); if (v) { const s = emailStand(v.value, v.multiple); zet(v, s === 'goed' ? '' : s) } }
  document.addEventListener('input', typt); document.addEventListener('focusout', weg)
  return () => { document.removeEventListener('input', typt); document.removeEventListener('focusout', weg) }
}

/** Tooltips uit het gewone `title`-attribuut. Enkel met een muis; het attribuut staat terug zodra de muis weg is. */
function tips(): () => void {
  if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return () => {}
  let doel: HTMLElement | null = null, tekst = '', wacht = 0, laatst = 0
  const vak = document.createElement('div')
  vak.className = 'tip'; vak.setAttribute('role', 'presentation'); vak.setAttribute('aria-hidden', 'true')
  const sluit = () => {
    window.clearTimeout(wacht)
    if (doel && !doel.hasAttribute('title')) doel.setAttribute('title', tekst)
    if (vak.isConnected) { laatst = Date.now(); vak.remove() }
    doel = null
  }
  const toon = () => {
    if (!doel?.isConnected) return sluit()
    const r = doel.getBoundingClientRect()
    vak.textContent = tekst; vak.style.visibility = 'hidden'; document.body.appendChild(vak)
    const v = vak.getBoundingClientRect(), onder = r.top < v.height + 14
    const x = Math.min(Math.max(8, r.left + r.width / 2 - v.width / 2), window.innerWidth - v.width - 8)
    vak.style.left = `${x}px`; vak.style.top = `${onder ? r.bottom + 8 : r.top - v.height - 8}px`; vak.dataset.kant = onder ? 'onder' : 'boven'; vak.style.visibility = ''
  }
  const over = (e: PointerEvent) => {
    const el = (e.target as Element | null)?.closest?.('[title]') as HTMLElement | null
    if (doel && (e.target as Node) && doel.contains(e.target as Node) && (!el || el === doel || el.contains(doel))) return
    sluit()
    const t = el?.getAttribute('title')?.trim()
    if (!el || !t || el.tagName === 'IFRAME' || el.closest('svg, .ProseMirror')) return
    // Zegt de knop het zelf al, dan is een uitleg met dezelfde tekst overbodig.
    if (el.textContent?.trim() === t && el.scrollWidth <= el.clientWidth) return
    doel = el; tekst = t
    if (!el.textContent?.trim() && !el.hasAttribute('aria-label')) el.setAttribute('aria-label', t)
    el.removeAttribute('title')
    // Staat er net een open, dan volgt de volgende meteen.
    wacht = window.setTimeout(toon, Date.now() - laatst < 300 ? 0 : 380)
  }
  const uit = (e: PointerEvent) => { if (doel && !doel.contains(e.relatedTarget as Node | null)) sluit() }
  document.addEventListener('pointerover', over); document.addEventListener('pointerout', uit)
  document.addEventListener('pointerdown', sluit, true); document.addEventListener('keydown', sluit, true); window.addEventListener('scroll', sluit, true); window.addEventListener('blur', sluit)
  return () => {
    sluit(); document.removeEventListener('pointerover', over); document.removeEventListener('pointerout', uit)
    document.removeEventListener('pointerdown', sluit, true); document.removeEventListener('keydown', sluit, true); window.removeEventListener('scroll', sluit, true); window.removeEventListener('blur', sluit)
  }
}

const BLAD = ".fixed.inset-0[class*='bg-black/'].items-end"
/**
 * Een blad van onder in (gsm) volgt je vinger als je het bovenaan vastneemt. Ver genoeg of snel genoeg = alsof je naast het
 * venster tikt, dus met dezelfde vragen ("vergeet geen mail te sturen") en regels als altijd. Sluit het scherm niet, dan veert het terug.
 */
function wegvegen(): () => void {
  let blad: HTMLElement | null = null, rug: HTMLElement | null = null, y0 = 0, x0 = 0, t0 = 0, dy = 0, mee = false
  const begin = (e: TouchEvent) => {
    blad = null
    if (e.touches.length !== 1 || window.innerWidth >= 640) return
    const d = e.target as Element, r = d.closest?.(BLAD) as HTMLElement | null
    if (!r || d === r) return
    const p = Array.from(r.children).find((k) => k.contains(d)) as HTMLElement | undefined
    if (!p || p.scrollTop > 0) return
    const raak = e.touches[0], top = p.getBoundingClientRect().top
    // Enkel aan de kop van het blad, en nooit vanaf een veld of iets dat zelf beweegt.
    if (raak.clientY - top > 64 || d.closest("input, textarea, select, canvas, [contenteditable='true'], [data-geen-veeg]")) return
    blad = p; rug = r; y0 = raak.clientY; x0 = raak.clientX; t0 = Date.now(); dy = 0; mee = false
    // Enkel nu meeluisteren: een vaste luisteraar die mag tegenhouden maakt al het scrollen trager.
    document.addEventListener('touchmove', beweeg, { passive: false })
  }
  const beweeg = (e: TouchEvent) => {
    if (!blad) return
    const r = e.touches[0]; dy = r.clientY - y0
    if (!mee) { if (dy < 6) { if (dy < -4 || Math.abs(r.clientX - x0) > 10) blad = null; return } mee = true; blad.style.animation = 'none'; blad.style.transition = 'none' }
    if (e.cancelable) e.preventDefault()
    blad.style.translate = `0 ${Math.max(0, dy)}px`
  }
  const einde = () => {
    document.removeEventListener('touchmove', beweeg)
    const b = blad, r = rug; blad = null; rug = null
    if (!b || !r || !mee) return
    const sluiten = dy > b.offsetHeight * 0.3 || (dy > 60 && dy / Math.max(1, Date.now() - t0) > 0.6)
    const terug = () => { b.style.transition = weinigBeweging() ? 'none' : 'translate 220ms cubic-bezier(0.32, 0.72, 0, 1)'; b.style.translate = '0 0'; window.setTimeout(() => { b.style.transition = ''; b.style.translate = '' }, 240) }
    if (!sluiten) return terug()
    b.style.transition = weinigBeweging() ? 'none' : 'translate 160ms ease-in'; b.style.translate = '0 100%'
    window.setTimeout(() => { r.click(); window.setTimeout(() => { if (b.isConnected) terug() }, 60) }, weinigBeweging() ? 0 : 150)
  }
  document.addEventListener('touchstart', begin, { passive: true })
  document.addEventListener('touchend', einde); document.addEventListener('touchcancel', einde)
  return () => { document.removeEventListener('touchstart', begin); document.removeEventListener('touchmove', beweeg); document.removeEventListener('touchend', einde); document.removeEventListener('touchcancel', einde) }
}
