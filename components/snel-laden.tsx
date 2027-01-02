'use client'

import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { installeer, begin, voorladenVoorLink, zetGeopendVoor } from '@/lib/snel-laden'

// Zo vroeg mogelijk: zodra dit stukje JavaScript geladen is, nog vóór React de
// pagina tot leven wekt. Zo vangt het ook de allereerste vragen van de pagina op.
if (typeof window !== 'undefined') installeer()

/**
 * Snel laden (zie lib/snel-laden.ts): leert per pagina welke gegevens ze vraagt
 * en haalt die al op bij een klik of als de muis even op een link blijft.
 * `wie` = voor wie de pagina geopend werd: gaat mee met elke schrijfactie (WIE_HEADER).
 * Toont niets.
 */
export function SnelLaden({ wie }: { wie: string }) {
  const pad = usePathname()

  useEffect(() => { zetGeopendVoor(wie); return () => zetGeopendVoor(null) }, [wie])

  useEffect(() => { begin(pad + window.location.search) }, [pad])

  useEffect(() => {
    const linkVan = (t: EventTarget | null): string | null => {
      const a = (t as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return null
      return a.getAttribute('href')
    }
    let klok: ReturnType<typeof setTimeout> | undefined
    let laatste: string | null = null
    const opDruk = (e: PointerEvent) => { const h = linkVan(e.target); if (h) voorladenVoorLink(h) }
    const opMuis = (e: MouseEvent) => {
      const h = linkVan(e.target)
      if (h === laatste) return
      laatste = h
      if (klok) clearTimeout(klok)
      if (h) klok = setTimeout(() => voorladenVoorLink(h), 120)
    }
    document.addEventListener('pointerdown', opDruk, { capture: true, passive: true })
    document.addEventListener('mouseover', opMuis, { passive: true })
    return () => {
      document.removeEventListener('pointerdown', opDruk, { capture: true })
      document.removeEventListener('mouseover', opMuis)
      if (klok) clearTimeout(klok)
    }
  }, [])

  return null
}
