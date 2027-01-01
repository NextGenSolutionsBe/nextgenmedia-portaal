'use client'

import { useState, type ReactNode } from 'react'
import { balkBreedte } from '@/lib/financieel/rapport'
import { RolCijfer } from '@/components/ui/rol-cijfer'

/**
 * Horizontale balken, één kleur (monochroom), dun, met label, bedrag en
 * aandeel ernaast. Elke balk heeft een tooltip; "Tabel" toont dezelfde
 * cijfers als tabel.
 */
export type BalkRij = {
  sleutel: string
  label: string
  /** Waarde voor de balklengte (zelfde eenheid voor alle rijen). */
  waarde: number
  bedrag: string
  aandeel: number
  aantal: number
  /** Kleine extra regel onder het label (bv. groei). */
  sub?: ReactNode
  /** Extra kolommen in de tabelweergave. */
  extra?: string[]
}

export function BalkPaneel({ titel, ondertitel, rijen, eenheidAantal = 'facturen', extraKoppen = [], onKlik, leeg = 'Niets in deze periode.', voet }: {
  titel: string
  ondertitel?: ReactNode
  rijen: BalkRij[]
  eenheidAantal?: string
  extraKoppen?: string[]
  onKlik?: (sleutel: string) => void
  leeg?: string
  voet?: ReactNode
}) {
  const [tabel, setTabel] = useState(false)
  const grootste = Math.max(0, ...rijen.map((r) => r.waarde))
  return (
    <section className="card-base space-y-3 min-w-0">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0"><h2 className="font-semibold">{titel}</h2>{ondertitel && <div className="text-xs text-gray-500">{ondertitel}</div>}</div>
        {rijen.length > 0 && (
          <div className="inline-flex rounded-lg border border-gray-200 p-0.5 bg-gray-50 shrink-0" role="group" aria-label={`Weergave ${titel}`}>
            {([[false, 'Balken'], [true, 'Tabel']] as const).map(([w, l]) => (
              <button key={l} type="button" aria-pressed={tabel === w} onClick={() => setTabel(w)} className={`px-2 py-0.5 rounded-md text-[11px] font-medium ${tabel === w ? 'bg-black text-white' : 'text-gray-600 hover:bg-white'}`}>{l}</button>
            ))}
          </div>
        )}
      </div>
      {rijen.length === 0 && <p className="text-sm text-gray-400 py-4 text-center">{leeg}</p>}
      {rijen.length > 0 && !tabel && (
        <ul className="space-y-2.5">
          {rijen.map((r) => {
            const inhoud = (
              <>
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="truncate min-w-0" title={r.label}>{r.label}</span>
                  <span className="shrink-0 tabular-nums whitespace-nowrap"><b className="font-semibold">{r.bedrag}</b><span className="text-gray-500 text-xs ml-1.5">{r.aandeel.toLocaleString('nl-BE', { maximumFractionDigits: 1 })}%</span></span>
                </div>
                <div className="mt-1 h-2 rounded-full bg-gray-100" title={`${r.label}: ${r.bedrag} · ${r.aandeel.toLocaleString('nl-BE', { maximumFractionDigits: 1 })}% · ${r.aantal} ${eenheidAantal}`}>
                  <div className="h-2 rounded-full bg-gray-900" style={{ width: `${balkBreedte(r.waarde, grootste)}%` }} />
                </div>
                <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-gray-500"><span>{r.aantal} {eenheidAantal}</span>{r.sub}</div>
              </>
            )
            return (
              <li key={r.sleutel}>
                {onKlik
                  ? <button type="button" onClick={() => onKlik(r.sleutel)} className="w-full text-left rounded-lg -mx-1.5 px-1.5 py-1 hover:bg-gray-50">{inhoud}</button>
                  : <div className="px-0 py-1">{inhoud}</div>}
              </li>
            )
          })}
        </ul>
      )}
      {rijen.length > 0 && tabel && (
        <div className="overflow-x-auto -mx-1">
          <table className="w-full text-sm">
            <thead><tr className="text-[11px] text-gray-500 border-b border-gray-200 text-left">
              <th className="px-1 py-1.5 font-medium">Naam</th><th className="px-1 py-1.5 font-medium text-right">Bedrag</th><th className="px-1 py-1.5 font-medium text-right">Aandeel</th><th className="px-1 py-1.5 font-medium text-right">Aantal</th>
              {extraKoppen.map((k) => <th key={k} className="px-1 py-1.5 font-medium text-right">{k}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-gray-100">
              {rijen.map((r) => (
                <tr key={r.sleutel} onClick={onKlik ? () => onKlik(r.sleutel) : undefined} className={onKlik ? 'cursor-pointer hover:bg-gray-50' : ''}>
                  <td className="px-1 py-1.5">{r.label}</td>
                  <td className="px-1 py-1.5 text-right tabular-nums whitespace-nowrap">{r.bedrag}</td>
                  <td className="px-1 py-1.5 text-right tabular-nums">{r.aandeel.toLocaleString('nl-BE', { maximumFractionDigits: 1 })}%</td>
                  <td className="px-1 py-1.5 text-right tabular-nums">{r.aantal}</td>
                  {(r.extra ?? []).map((x, i) => <td key={i} className="px-1 py-1.5 text-right tabular-nums whitespace-nowrap">{x}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {voet}
    </section>
  )
}

/** Kerncijfer: bedrag nooit afgebroken (text-lg sm:text-2xl). */
export function Tegel({ titel, waarde, sub }: { titel: string; waarde: string; sub?: ReactNode }) {
  return (
    <div className="tegel !gap-2">
      <div className="tegel-kop"><span className="tegel-titel !font-medium !text-gray-500">{titel}</span></div>
      <div className="tegel-cijfer whitespace-nowrap !text-lg sm:!text-[26px]"><RolCijfer tekst={waarde} /></div>
      {sub && <div className="text-[11px] text-gray-500">{sub}</div>}
    </div>
  )
}
