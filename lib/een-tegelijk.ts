import { useCallback, useRef } from 'react'

/**
 * Een actie die niet twee keer tegelijk mag lopen: een tweede tik of Enter terwijl de eerste nog bezig is, doet niets.
 * (Een grijze knop houdt enkel de muis tegen, Enter in een veld niet: zo kwam er een tweede taak, kost of belletje.)
 */
export function useEenTegelijk<A extends unknown[], R>(doe: (...a: A) => Promise<R>): (...a: A) => Promise<R | undefined> {
  const bezig = useRef(false), laatste = useRef(doe)
  laatste.current = doe
  return useCallback(async (...a: A) => {
    if (bezig.current) return undefined
    bezig.current = true
    try { return await laatste.current(...a) } finally { bezig.current = false }
  }, [])
}
