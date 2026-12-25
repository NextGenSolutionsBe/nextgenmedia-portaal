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
