import { useCallback, useEffect, useState } from 'react'

const VOOR = 'ngm-concept:'
const lees = (s: string) => { try { return sessionStorage.getItem(VOOR + s) ?? '' } catch { return '' } }

/**
 * Een notitie die je begon te typen blijft staan als je het venster per ongeluk sluit of naar een andere kaart gaat. Enkel in
 * dit tabblad, en weg bij uitloggen. Leegmaken (na het plaatsen) gooit het concept weg. Nooit voor wachtwoorden of bedragen.
 */
export function useConcept(sleutel: string): [string, (v: string | ((oud: string) => string)) => void] {
  const [tekst, setTekst] = useState('')
  // Na het openen gelezen: zo tonen server en browser eerst hetzelfde.
  useEffect(() => { setTekst(lees(sleutel)) }, [sleutel])
  const zet = useCallback((v: string | ((oud: string) => string)) => setTekst((oud) => {
    const nu = typeof v === 'function' ? v(oud) : v
    try { if (nu) sessionStorage.setItem(VOOR + sleutel, nu); else sessionStorage.removeItem(VOOR + sleutel) } catch { /* geen opslag: dan enkel op het scherm */ }
    return nu
  }), [sleutel])
  return [tekst, zet]
}
