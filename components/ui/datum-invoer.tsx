'use client'

import { useEffect, useRef, useState, type InputHTMLAttributes } from 'react'
import { isKlaarGetypt } from '@/lib/datum-typen'

/** Een gsm of tablet: daar draai je aan een wieltje en meldt de browser elke stand. */
const metVinger = () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches

/**
 * Een datum, maand of uur dat meteen iets doet (bewaren, laden, een ander veld mee aanpassen) of nooit leeg mag zijn.
 * De browser meldt elke toets: wie 31/12/2026 typt, geeft eerst het jaar 2, 20 en 202 door, en bij de 0 van januari een
 * leeg veld. Een gewoon veld dat leeg niet aanneemt, springt dan terug en maakt van 15/01/2027 het jaar 27. Hier blijft
 * staan wat je typt, en gaat het pas één keer door als het klaar is: in de kalender gekozen, Enter, uit het veld, of
 * even gestopt met typen.
 */
export function DatumInvoer({ waarde, onKies, type = 'date', leegMag = false, ...rest }: {
  waarde: string
  /** Een lege waarde komt er enkel met `leegMag`. */
  onKies: (v: string) => unknown
  type?: 'date' | 'time' | 'month'
  leegMag?: boolean
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'>) {
  const [tekst, setTekst] = useState(waarde)
  /** Gekozen of getypt en nog niet doorgegeven. */
  const open = useRef<string | null>(null)
  const getypt = useRef(false)
  const klok = useRef<ReturnType<typeof setTimeout>>()
  const veld = useRef<HTMLInputElement | null>(null)
  const nu = useRef({ waarde, onKies })
  nu.current = { waarde, onKies }

  const herstel = () => { if (open.current === null) setTekst(nu.current.waarde) }
  useEffect(herstel, [waarde])

  const door = () => {
    clearTimeout(klok.current)
    const v = open.current
    open.current = null
    if (v === null || v === nu.current.waarde) return
    // Een halve of onbestaande datum (31 april, enkel het jaar) geeft de browser door als leeg: dat is geen leegmaken.
    if (v ? !isKlaarGetypt(v, type) : !leegMag || veld.current?.validity?.badInput) return setTekst(nu.current.waarde)
    // Niet bewaard geraakt? Dan staat er straks weer wat er echt bewaard is.
    void Promise.resolve(nu.current.onKies(v)).catch(() => null).then(() => setTimeout(herstel, 0))
  }
  // Het venster gaat dicht terwijl er nog iets klaarstaat: dan toch bewaren.
  const laatsteDoor = useRef(door)
  laatsteDoor.current = door
  useEffect(() => () => laatsteDoor.current(), [])

  return (
    <input {...rest} type={type} value={tekst}
      onKeyDown={(e) => {
        if (e.key === 'Enter') door()
        else if (e.key !== 'Tab' && e.key !== 'Escape') getypt.current = true
        rest.onKeyDown?.(e)
      }}
      onBlur={(e) => { door(); getypt.current = false; rest.onBlur?.(e) }}
      onChange={(e) => {
        const v = e.target.value
        veld.current = e.target
        setTekst(v)
        open.current = v
        clearTimeout(klok.current)
        if (!getypt.current && !metVinger()) door()
        else if (isKlaarGetypt(v, type)) klok.current = setTimeout(door, 1000)
      }} />
  )
}
