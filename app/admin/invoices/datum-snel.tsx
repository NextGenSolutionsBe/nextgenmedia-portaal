'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CalendarClock } from 'lucide-react'
import { NaarBody } from '@/components/admin/naar-body'
import { datumLang, isDatum } from '@/lib/facturatie/planner-model'
import { snelleDatums } from '@/lib/facturatie/verplaatsen'

/**
 * De geplande facturatiedatum snel aanpassen: vandaag, morgen, volgende week,
 * 1ste van volgende maand, of een eigen datum. Enkel de datum verandert.
 */
export function SnelleDatumKnoppen({ huidig, vandaag, onKies, bezig }: { huidig: string; vandaag: string; onKies: (d: string) => void; bezig?: boolean }) {
  const [eigen, setEigen] = useState(huidig)
  useEffect(() => setEigen(huidig), [huidig])
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {snelleDatums(vandaag).map((s) => (
        <button key={s.key} type="button" disabled={bezig || s.datum === huidig} onClick={() => onKies(s.datum)} title={datumLang(s.datum)}
          className="rounded-full border border-gray-200 bg-white px-2.5 py-1 text-xs font-medium text-gray-800 hover:border-gray-900 disabled:opacity-40 disabled:hover:border-gray-200">
          {s.label}
        </button>
      ))}
      <span className="inline-flex items-center gap-1">
        <input type="date" value={eigen} onChange={(e) => setEigen(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && isDatum(eigen) && eigen !== huidig) onKies(eigen) }}
          className="rounded-lg border border-gray-200 bg-white px-2 py-1 text-xs" aria-label="Andere datum" />
        <button type="button" disabled={bezig || !isDatum(eigen) || eigen === huidig} onClick={() => onKies(eigen)} className="btn-secondary text-xs !py-1">Zetten</button>
      </span>
    </div>
  )
}

/** Een datum die je wil bewaren: volledig ingevuld en een redelijk jaar (niet "0202" halverwege het typen). */
const bruikbaar = (d: string): boolean => isDatum(d) && Number(d.slice(0, 4)) >= 2000 && Number(d.slice(0, 4)) <= 2100

/**
 * Enkel de datum (10 dec 2026, op vraag): één datumveld, aanpassen = meteen
 * bewaard. Kiezen in de kalender bewaart na een halve seconde, typen zodra de
 * datum volledig is; Enter of het veld verlaten bewaart meteen.
 */
export function DatumVeld({ huidig, onKies, bezig }: { huidig: string; onKies: (d: string) => void; bezig?: boolean }) {
  const [waarde, setWaarde] = useState(huidig)
  const wacht = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => setWaarde(huidig), [huidig])
  useEffect(() => () => { if (wacht.current) clearTimeout(wacht.current) }, [])
  const bewaar = (d: string) => {
    if (wacht.current) { clearTimeout(wacht.current); wacht.current = null }
    if (bruikbaar(d) && d !== huidig) onKies(d)
  }
  return (
    <input type="date" value={waarde} disabled={bezig} aria-label="Factuurdatum"
      onChange={(e) => {
        const d = e.target.value
        setWaarde(d)
        if (wacht.current) clearTimeout(wacht.current)
        if (bruikbaar(d) && d !== huidig) wacht.current = setTimeout(() => bewaar(d), 600)
      }}
      onBlur={() => bewaar(waarde)}
      onKeyDown={(e) => { if (e.key === 'Enter') bewaar(waarde) }}
      className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-base font-semibold text-gray-900 tabular-nums" />
  )
}

/**
 * Klik op een datum in de lijst: een klein menu met de snelle keuzes. Staat in
 * <body> (NaarBody), want de tabel knipt alles af wat erbuiten valt.
 */
export function DatumMenu({ datum, vandaag, onKies, children, label = 'Datum aanpassen', className = '' }: {
  datum: string; vandaag: string; onKies: (d: string) => void; children: ReactNode; label?: string; className?: string
}) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const knop = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const toets = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    const weg = () => setOpen(false)
    window.addEventListener('keydown', toets)
    window.addEventListener('resize', weg)
    return () => { window.removeEventListener('keydown', toets); window.removeEventListener('resize', weg) }
  }, [open])
  const openen = (e: React.MouseEvent) => {
    e.stopPropagation()
    const r = knop.current?.getBoundingClientRect()
    if (!r) return
    const breed = Math.min(300, window.innerWidth - 16)
    const hoog = 150
    const top = r.bottom + 6 + hoog > window.innerHeight ? Math.max(8, r.top - hoog - 6) : r.bottom + 6
    setPos({ top, left: Math.max(8, Math.min(r.left, window.innerWidth - breed - 8)) })
    setOpen(true)
  }
  const kies = (d: string) => { setOpen(false); onKies(d) }
  return (
    <>
      <button ref={knop} type="button" onClick={openen} title={label} aria-label={label} aria-haspopup="dialog" aria-expanded={open} className={className}>{children}</button>
      {open && pos && (
        <NaarBody>
          {/* Klikken in het menu mag de rij eronder niet openen (React laat events door een portal bubbelen). */}
          <div onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
            <div className="fixed inset-0 z-[70]" onClick={() => setOpen(false)} aria-hidden />
            <div role="dialog" aria-label={label} className="fixed z-[71] w-[min(300px,calc(100vw-16px))] rounded-xl border border-gray-200 bg-white p-3 shadow-xl space-y-2" style={{ top: pos.top, left: pos.left }}>
              <div className="text-xs text-gray-500 inline-flex items-center gap-1.5"><CalendarClock className="h-3.5 w-3.5" />Gepland op <b className="text-gray-900 font-semibold">{datumLang(datum)}</b></div>
              <SnelleDatumKnoppen huidig={datum} vandaag={vandaag} onKies={kies} />
            </div>
          </div>
        </NaarBody>
      )}
    </>
  )
}
