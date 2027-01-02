'use client'

import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { X } from 'lucide-react'
import { NaarBody } from './naar-body'
import { groepenVoor, isVraagteken } from '@/lib/sneltoetsen'

export const TOON_TOETSEN = 'ngm-sneltoetsen'

/** `?` toont welke sneltoetsen er zijn: eerst die van de pagina waar je bent, dan die van overal. */
export function Sneltoetsen() {
  const pad = usePathname() ?? ''
  const [open, setOpen] = useState(false)
  const [mac, setMac] = useState(false)
  const sluit = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    setMac(/mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent))
    const toets = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (!isVraagteken(e) || el?.closest?.("input, textarea, select, [contenteditable='true']")) return
      // Een vraag die op een antwoord wacht, gaat voor.
      if (document.querySelector("[role='alertdialog']")) return
      e.preventDefault(); setOpen(true)
    }
    const toon = () => setOpen(true)
    window.addEventListener('keydown', toets); window.addEventListener(TOON_TOETSEN, toon)
    return () => { window.removeEventListener('keydown', toets); window.removeEventListener(TOON_TOETSEN, toon) }
  }, [])
  useEffect(() => { setOpen(false) }, [pad])
  useEffect(() => {
    if (!open) return
    const terug = document.activeElement as HTMLElement | null
    const t = window.setTimeout(() => sluit.current?.focus(), 30)
    // Zolang het overzicht open staat, doen de andere sneltoetsen niets.
    const toets = (e: KeyboardEvent) => { if (e.key === 'Tab' || e.key === 'Enter' || e.key === ' ' || e.metaKey || e.ctrlKey) return; e.stopImmediatePropagation(); if (e.key === 'Escape' || e.key === '?') { e.preventDefault(); setOpen(false) } }
    window.addEventListener('keydown', toets, true)
    return () => { window.clearTimeout(t); window.removeEventListener('keydown', toets, true); terug?.focus?.({ preventScroll: true }) }
  }, [open])
  if (!open) return null
  return (
    <NaarBody>
      <div className="fixed inset-0 z-[80] bg-black/40 flex items-end sm:items-center justify-center sm:p-4" onClick={() => setOpen(false)}>
        <div role="dialog" aria-modal="true" aria-labelledby="toetsen-titel" onClick={(e) => e.stopPropagation()} className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl shadow-2xl max-h-[85dvh] overflow-y-auto p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <h2 id="toetsen-titel" className="text-lg font-medium">Sneltoetsen</h2>
            <button ref={sluit} type="button" onClick={() => setOpen(false)} aria-label="Sluiten" className="h-8 w-8 rounded-lg flex items-center justify-center hover:bg-gray-100"><X className="h-4 w-4" /></button>
          </div>
          {groepenVoor(pad).map((g) => (
            <section key={g.titel} className="mt-4">
              <h3 className="label-mono text-[11px] uppercase text-gray-500">{g.titel}</h3>
              <ul className="mt-1.5 divide-y divide-gray-100">
                {g.toetsen.map((t) => (
                  <li key={t.toetsen.join('+')} className="flex items-center justify-between gap-4 py-2 text-sm text-gray-900">
                    <span>{t.wat}</span>
                    <span className="flex gap-1 shrink-0">{t.toetsen.map((k) => <kbd key={k} className="min-w-[26px] rounded-md border border-gray-300 bg-gray-50 px-1.5 py-0.5 text-center font-mono text-xs text-gray-800">{k === 'mod' ? (mac ? '⌘' : 'Ctrl') : k}</kbd>)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </NaarBody>
  )
}
