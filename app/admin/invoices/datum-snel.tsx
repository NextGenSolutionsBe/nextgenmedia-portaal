'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CalendarClock, ChevronLeft, ChevronRight } from 'lucide-react'
import { NaarBody } from '@/components/admin/naar-body'
import { DAGEN_KORT, datumLang, isDatum, maandNaam, shiftYM, vandaagBrussel, ymVan } from '@/lib/facturatie/planner-model'
import { maandRaster, snelleDatums } from '@/lib/facturatie/verplaatsen'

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

/**
 * Enkel de datum (10 dec 2026, op vraag): één veld, een dag kiezen = meteen
 * bewaard. Sinds 21 dec 2026 een eigen kalendertje in plaats van dat van de
 * browser: dat viel in het smalle detailvenster over het factuurnummer en
 * rechts buiten beeld. Dit staat in <body> (NaarBody) en blijft altijd binnen
 * het scherm (rechts uitgelijnd met het veld, boven als er onderaan geen plaats is).
 */
export function DatumVeld({ huidig, onKies, bezig }: { huidig: string; onKies: (d: string) => void; bezig?: boolean }) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const [maand, setMaand] = useState(() => ymVan(isDatum(huidig) ? huidig : vandaagBrussel()))
  const knop = useRef<HTMLButtonElement>(null)
  const vandaag = vandaagBrussel()

  useEffect(() => {
    if (!open) return
    const toets = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); knop.current?.focus() } }
    const weg = () => setOpen(false)
    window.addEventListener('keydown', toets)
    window.addEventListener('resize', weg)
    // Scrollt het venster eronder, dan klopt de plek niet meer: dicht.
    const scroll = (e: Event) => { if (!(e.target instanceof Node && document.getElementById('datumveld-kalender')?.contains(e.target))) setOpen(false) }
    window.addEventListener('scroll', scroll, true)
    return () => { window.removeEventListener('keydown', toets); window.removeEventListener('resize', weg); window.removeEventListener('scroll', scroll, true) }
  }, [open])

  const openen = () => {
    const r = knop.current?.getBoundingClientRect()
    if (!r) return
    const breed = Math.min(296, window.innerWidth - 16)
    const hoog = 330
    const top = r.bottom + 6 + hoog > window.innerHeight ? Math.max(8, r.top - hoog - 6) : r.bottom + 6
    // Rechts uitgelijnd met het veld, nooit buiten het scherm.
    const left = Math.max(8, Math.min(r.right - breed, window.innerWidth - breed - 8))
    setMaand(ymVan(isDatum(huidig) ? huidig : vandaag))
    setPos({ top, left })
    setOpen(true)
  }
  const kies = (d: string) => {
    setOpen(false)
    if (isDatum(d) && d !== huidig) onKies(d)
  }

  return (
    <>
      <button ref={knop} type="button" disabled={bezig} onClick={() => (open ? setOpen(false) : openen())}
        aria-haspopup="dialog" aria-expanded={open} aria-label={`Factuurdatum: ${isDatum(huidig) ? datumLang(huidig) : 'geen'}. Klik om te wijzigen.`}
        className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-semibold text-gray-900 tabular-nums hover:border-gray-900 disabled:opacity-50">
        <CalendarClock className="h-4 w-4 text-gray-500" />
        {isDatum(huidig) ? datumLang(huidig) : 'Kies een datum'}
      </button>
      {open && pos && (
        <NaarBody>
          <div onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
            <div className="fixed inset-0 z-[70]" onClick={() => setOpen(false)} aria-hidden />
            <div id="datumveld-kalender" role="dialog" aria-label="Factuurdatum kiezen"
              className="fixed z-[71] w-[min(296px,calc(100vw-16px))] rounded-xl border border-gray-200 bg-white p-3 shadow-xl"
              style={{ top: pos.top, left: pos.left }}>
              <div className="flex items-center justify-between mb-2">
                <button type="button" onClick={() => setMaand((m) => shiftYM(m, -1))} className="rounded-lg p-1.5 text-gray-600 hover:bg-gray-100" aria-label="Vorige maand"><ChevronLeft className="h-4 w-4" /></button>
                <span className="text-sm font-semibold text-gray-900 capitalize">{maandNaam(maand)}</span>
                <button type="button" onClick={() => setMaand((m) => shiftYM(m, 1))} className="rounded-lg p-1.5 text-gray-600 hover:bg-gray-100" aria-label="Volgende maand"><ChevronRight className="h-4 w-4" /></button>
              </div>
              <div className="grid grid-cols-7 gap-0.5 text-center">
                {DAGEN_KORT.map((d) => <div key={d} className="label-mono text-[10px] text-gray-400 py-1">{d}</div>)}
                {maandRaster(maand).map((d) => {
                  const gekozen = d === huidig
                  const deze = ymVan(d) === maand
                  return (
                    <button key={d} type="button" onClick={() => kies(d)} aria-label={datumLang(d)} aria-pressed={gekozen}
                      className={`h-9 rounded-lg text-sm tabular-nums ${gekozen ? 'bg-gray-900 text-white font-semibold' : d === vandaag ? 'ring-1 ring-gray-900 text-gray-900 font-semibold hover:bg-gray-100' : deze ? 'text-gray-900 hover:bg-gray-100' : 'text-gray-300 hover:bg-gray-50'}`}>
                      {Number(d.slice(8, 10))}
                    </button>
                  )
                })}
              </div>
              <div className="mt-2 flex items-center justify-between border-t border-gray-100 pt-2 text-xs">
                <button type="button" onClick={() => setMaand(ymVan(vandaag))} className="text-gray-600 underline">Naar deze maand</button>
                <button type="button" onClick={() => setOpen(false)} className="text-gray-600 underline">Sluiten</button>
              </div>
            </div>
          </div>
        </NaarBody>
      )}
    </>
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
