'use client'

import { createContext, useContext } from 'react'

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
