'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, Loader2, MapPin, Navigation } from 'lucide-react'
import { zoekVeld } from '@/lib/zoekveld'
import { kaartLink } from '@/lib/kaart-link'

/**
 * Adres met voorstellen terwijl je typt (2 dec 2026), voor afspraken op
 * locatie en locaties van een shoot. Zelfde bron als de kilometervergoeding
 * (OpenStreetMap via /api/admin/adressen). Typen blijft altijd werken: kies je
 * geen voorstel, dan geldt wat je typte. Onder het veld staat het adres als
 * link die de kaarten-app opent.
 */

export type AdresKeuze = { adres: string; lat: number | null; lon: number | null }

export function AdresInvoer({
  waarde, onChange, placeholder = 'Straat en nummer, gemeente', label, snel, className = '', zonderLink = false, autoFocus = false,
}: {
  waarde: string
  onChange: (adres: string, keuze?: AdresKeuze) => void
  placeholder?: string
  label?: string
  /** Snelle keuzes boven het veld, bv. Corda Campus. */
  snel?: { label: string; adres: string }[]
  className?: string
  zonderLink?: boolean
  autoFocus?: boolean
}) {
  const [tekst, setTekst] = useState(waarde)
  const [voorstellen, setVoorstellen] = useState<{ adres: string; lat: number; lon: number }[]>([])
  const [open, setOpen] = useState(false)
  const [laden, setLaden] = useState(false)
  const [gekozen, setGekozen] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const vraag = useRef(0)

  useEffect(() => { setTekst(waarde) }, [waarde])
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])

  const typ = (t: string) => {
    setTekst(t)
    setGekozen(false)
    onChange(t)
    if (timer.current) clearTimeout(timer.current)
    if (t.trim().length < 3) { setVoorstellen([]); setOpen(false); return }
    timer.current = setTimeout(async () => {
      const mijn = ++vraag.current
      setLaden(true)
      try {
        const r = await fetch(`/api/admin/adressen?q=${encodeURIComponent(t.trim())}`, { cache: 'no-store' })
        const j = await r.json().catch(() => ({}))
        if (mijn === vraag.current) { setVoorstellen(Array.isArray(j.voorstellen) ? j.voorstellen : []); setOpen(true) }
      } catch { /* typen blijft werken */ } finally { if (mijn === vraag.current) setLaden(false) }
    }, 300)
  }
  const kies = (adres: string, lat: number | null = null, lon: number | null = null) => {
    setTekst(adres); setOpen(false); setVoorstellen([]); setGekozen(true)
    onChange(adres, { adres, lat, lon })
  }
  const link = kaartLink(tekst)

  return (
    <div className={`relative ${className}`}>
      {(label || snel?.length) && (
        <div className="flex items-center justify-between gap-2 mb-1 flex-wrap">
          {label ? <span className="text-xs font-medium text-gray-600">{label}</span> : <span />}
          {!!snel?.length && (
            <div className="flex gap-1 flex-wrap">
              {snel.map((s) => (
                <button key={s.label} type="button" onClick={() => kies(s.adres)} className="px-2 py-0.5 rounded-full text-[11px] border border-gray-200 text-gray-600 hover:border-gray-400 inline-flex items-center gap-1">
                  <MapPin className="h-3 w-3" />{s.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="relative">
        <input {...zoekVeld('adres')} enterKeyHint="done" autoFocus={autoFocus} className="input-base w-full pr-8" value={tekst} placeholder={placeholder}
          aria-label={label ?? 'Adres'} onChange={(e) => typ(e.target.value)}
          onFocus={() => voorstellen.length && setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} />
        <span className="absolute right-3 top-1/2 -translate-y-1/2">
          {laden ? <Loader2 className="h-3.5 w-3.5 animate-spin text-gray-400" /> : gekozen ? <Check className="h-3.5 w-3.5 text-green-600" aria-label="Adres gekozen" /> : null}
        </span>
      </div>
      {open && voorstellen.length > 0 && (
        <ul className="absolute z-30 mt-1 w-full rounded-xl border border-gray-200 bg-white shadow-lg overflow-hidden" role="listbox">
          {voorstellen.map((p) => (
            <li key={`${p.adres}-${p.lat}`}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => kies(p.adres, p.lat, p.lon)}
                className="w-full text-left px-3 py-2 text-sm hover:bg-gray-50 flex items-start gap-2">
                <MapPin className="h-3.5 w-3.5 mt-0.5 text-gray-400 shrink-0" /><span className="min-w-0">{p.adres}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {!zonderLink && link && tekst.trim().length >= 5 && (
        <a href={link} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs text-gray-600 hover:underline">
          <Navigation className="h-3 w-3" />Openen in kaarten
        </a>
      )}
    </div>
  )
}

/** Een adres om te tonen: klikbaar, opent de kaarten-app. */
export function AdresLink({ adres, className = '' }: { adres: string | null | undefined; className?: string }) {
  const link = kaartLink(adres)
  if (!adres || !link) return null
  return (
    <a href={link} target="_blank" rel="noopener noreferrer" className={`inline-flex items-start gap-1 hover:underline ${className}`}>
      <MapPin className="h-3.5 w-3.5 mt-0.5 shrink-0" /><span>{adres}</span>
    </a>
  )
}
