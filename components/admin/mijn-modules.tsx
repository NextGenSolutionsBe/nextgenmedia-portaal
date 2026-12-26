'use client'

import { createContext, useContext } from 'react'
import Link from 'next/link'
import { modulesForPagePath } from '@/lib/staff'

const Modules = createContext<string[] | null>(null)

/** Welke modules deze gebruiker heeft (uit de layout); null = zaakvoerder, alles. */
export function MijnModules({ modules, children }: { modules: string[] | null; children: React.ReactNode }) {
  return <Modules.Provider value={modules}>{children}</Modules.Provider>
}

/**
 * Een knop naar een module die je niet hebt, brengt je zonder uitleg terug naar het Command Center. Toon ze dus enkel als
 * `mag('contracts')` ja zegt. Enkel voor het scherm: de server controleert elke pagina en elke route zelf.
 */
export function useMagModule(): (module: string) => boolean {
  const modules = useContext(Modules)
  return (module) => !modules || modules.includes(module)
}

/** Mag je deze pagina openen? Dezelfde regel als de middleware, gedeelde pagina's inbegrepen (bv. Levering van NextGenSolutions). */
export function useMagPagina(): (href: string) => boolean {
  const modules = useContext(Modules)
  return (href) => {
    const nodig = modules && modulesForPagePath(href.split(/[?#]/)[0])
    return !nodig || nodig.some((m) => modules.includes(m))
  }
}

/**
 * Een link naar een andere pagina van de admin. Wie die pagina niet heeft, ziet dezelfde inhoud zonder link, of niets als het
 * een knop is (`knop`). `klik` = stijl die enkel bij een echte link hoort (hover, onderlijnd).
 */
export function PaginaLink({ href, knop = false, klik = '', className = '', children, ...rest }: {
  href: string; knop?: boolean; klik?: string; className?: string; children: React.ReactNode
} & Omit<React.ComponentProps<typeof Link>, 'href' | 'className' | 'children'>) {
  const mag = useMagPagina()
  if (mag(href)) return <Link href={href} className={`${className} ${klik}`.trim() || undefined} {...rest}>{children}</Link>
  return knop ? null : <span className={className || undefined}>{children}</span>
}
