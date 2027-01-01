'use client'

import { useEffect, useRef, useState } from 'react'

const waarde = (t: string) => Number((t.match(/[\d.,]+/)?.[0] ?? '').replace(/\./g, '').replace(',', '.')) * (/^\s*[−-]/.test(t) ? -1 : 1)

/**
 * Een bedrag of aantal dat meebeweegt als het verandert: enkel de cijfers die anders zijn schuiven in, omhoog als het
 * meer werd en omlaag als het minder werd. Bij het openen en in rust staat er gewone tekst.
 */
export function RolCijfer({ tekst }: { tekst: string }) {
  const vorige = useRef(tekst)
  const [van, setVan] = useState<string | null>(null)
  useEffect(() => {
    if (vorige.current === tekst) return
    setVan(vorige.current); vorige.current = tekst
    const t = setTimeout(() => setVan(null), 450)
    return () => clearTimeout(t)
  }, [tekst])
  if (van === null || van === tekst) return <>{tekst}</>
  const meer = waarde(tekst) >= waarde(van), schuif = tekst.length - van.length
  return <>{[...tekst].map((c, i) => (c === van[i - schuif] || c === ' ' || c === '\u00a0' ? c : <span key={`${tekst}-${i}`} className={meer ? 'm-rol-op' : 'm-rol-neer'}>{c}</span>))}</>
}
