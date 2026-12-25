import { useCallback, useRef } from 'react'

/**
 * Enkel het antwoord op de laatste vraag telt. Wie snel van maand, klant, lijst of persoon wisselt, krijgt zo nooit het
 * tragere antwoord van de vorige keuze onder de nieuwe titel. Bij elke vraag `const geldt = vraag()`, en na elk antwoord
 * `if (!geldt()) return`.
 */
export function useLaatsteVraag(): () => () => boolean {
  const nr = useRef(0)
  return useCallback(() => { const mijn = ++nr.current; return () => mijn === nr.current }, [])
}

/**
 * Dezelfde functie, maar altijd die van nu. Wie na het bewaren opnieuw laadt, krijgt zo de maand, week of lijst die er op dat
 * moment staat, en niet die van toen er op de knop gedrukt werd: `const laad = useNieuwste(laadKeuze)`.
 */
export function useNieuwste<A extends unknown[], R>(functie: (...a: A) => R): (...a: A) => R {
  const nu = useRef(functie)
  nu.current = functie
  return useCallback((...a: A) => nu.current(...a), [])
}
