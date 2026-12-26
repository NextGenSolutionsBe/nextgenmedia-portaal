'use client'

import { useState } from 'react'
import { ChevronLeft, ChevronRight, Download, FileSpreadsheet, X } from 'lucide-react'
import { NaarBody } from '@/components/admin/naar-body'
import { PERIODE_SOORTEN, periodeVan, type PeriodeSoort } from '@/lib/uitvoering/uren-export'
import { dagInBrussel } from '@/lib/uitvoering/tijd'
import { DatumInvoer } from '@/components/ui/datum-invoer'

const focusRing = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-black focus-visible:ring-offset-1'
const plus = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }

/**
 * Uren als Excel (5 dec 2026): kies Dag, Week of Maand, blader met de pijltjes,
 * en download. Je eigen uren; een zaakvoerder kan ook die van het hele team.
 * `knop` = hoe de knop eruitziet (op de donkere timerpil of in een licht blok).
 */
export function UrenExcel({ zaakvoerder = false, knop = 'licht', standaard = 'dag' }: { zaakvoerder?: boolean; knop?: 'licht' | 'donker'; standaard?: PeriodeSoort }) {
  const [open, setOpen] = useState(false)
  const vandaag = dagInBrussel(Date.now())
  const [soort, setSoort] = useState<PeriodeSoort>(standaard)
  const [datum, setDatum] = useState(vandaag)
  const [iedereen, setIedereen] = useState(false)
  const p = periodeVan(soort, datum, vandaag)
  const schuif = (richting: -1 | 1) => setDatum(soort === 'dag' ? plus(p.van, richting) : soort === 'week' ? plus(p.van, 7 * richting) : richting < 0 ? plus(p.van, -1) : plus(p.tot, 1))
  const inToekomst = p.van > vandaag
  const url = `/api/admin/projecten?export=uren&periode=${soort}&datum=${p.van}${zaakvoerder && iedereen ? '&wie=iedereen' : ''}`

  return (
    <>
      {knop === 'donker' ? (
        <button type="button" onClick={() => setOpen(true)} aria-label="Uren als Excel" title="Uren als Excel (dag, week of maand)"
          className="h-7 w-7 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center"><FileSpreadsheet className="h-3.5 w-3.5" /></button>
      ) : (
        <button type="button" onClick={() => setOpen(true)} title="Je uren als Excel: dag, week of maand"
          className={`inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 h-8 text-xs font-semibold text-gray-700 hover:border-gray-400 ${focusRing}`}>
          <FileSpreadsheet className="h-3.5 w-3.5" />Excel
        </button>
      )}
      {open && (
        <NaarBody>
          <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/30 sm:p-4" onClick={() => setOpen(false)}>
            <div className="bg-white w-full sm:max-w-sm rounded-t-2xl sm:rounded-2xl shadow-xl p-4 space-y-4" role="dialog" aria-modal="true" aria-label="Uren als Excel" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-start gap-3">
                <div className="flex-1">
                  <h3 className="font-semibold text-gray-900">Uren als Excel</h3>
                  <p className="text-xs text-gray-500 mt-0.5">Elke regel met het project, de tijd en wat je deed.</p>
                </div>
                <button type="button" onClick={() => setOpen(false)} aria-label="Sluiten" className={`h-8 w-8 rounded-lg hover:bg-gray-100 flex items-center justify-center ${focusRing}`}><X className="h-4 w-4" /></button>
              </div>

              <div className="grid grid-cols-3 gap-1 rounded-xl bg-gray-100 p-1" role="tablist" aria-label="Periode">
                {PERIODE_SOORTEN.map((s) => (
                  <button key={s.key} type="button" role="tab" aria-selected={soort === s.key} onClick={() => setSoort(s.key)}
                    className={`rounded-lg py-1.5 text-sm font-semibold ${soort === s.key ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'} ${focusRing}`}>{s.label}</button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <button type="button" onClick={() => schuif(-1)} aria-label="Vorige" className={`h-9 w-9 shrink-0 rounded-lg border border-gray-200 flex items-center justify-center hover:border-gray-400 ${focusRing}`}><ChevronLeft className="h-4 w-4" /></button>
                <div className="flex-1 text-center text-sm font-semibold text-gray-900 capitalize">{p.label}</div>
                <button type="button" onClick={() => schuif(1)} aria-label="Volgende" className={`h-9 w-9 shrink-0 rounded-lg border border-gray-200 flex items-center justify-center hover:border-gray-400 ${focusRing}`}><ChevronRight className="h-4 w-4" /></button>
              </div>
              <div className="flex items-center justify-between gap-2 text-xs">
                <DatumInvoer waarde={datum} max={vandaag} onKies={setDatum} aria-label="Datum" className="input-base !py-1 !text-xs !w-auto" />
                {p.van <= vandaag && p.tot >= vandaag
                  ? <span className="text-gray-500">{soort === 'dag' ? 'Vandaag' : soort === 'week' ? 'Deze week' : 'Deze maand'}</span>
                  : <button type="button" onClick={() => setDatum(vandaag)} className={`font-semibold text-gray-700 underline underline-offset-2 ${focusRing}`}>Naar {soort === 'dag' ? 'vandaag' : soort === 'week' ? 'deze week' : 'deze maand'}</button>}
              </div>

              {zaakvoerder && (
                <div className="grid grid-cols-2 gap-1 rounded-xl bg-gray-100 p-1" role="tablist" aria-label="Wiens uren">
                  {([[false, 'Mijn uren'], [true, 'Iedereen']] as const).map(([w, l]) => (
                    <button key={l} type="button" role="tab" aria-selected={iedereen === w} onClick={() => setIedereen(w)}
                      className={`rounded-lg py-1.5 text-sm font-semibold ${iedereen === w ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'} ${focusRing}`}>{l}</button>
                  ))}
                </div>
              )}

              <a href={inToekomst ? undefined : url} download aria-disabled={inToekomst} onClick={(e) => { if (inToekomst) e.preventDefault(); else window.setTimeout(() => setOpen(false), 300) }}
                className={`btn-primary w-full justify-center ${inToekomst ? 'opacity-50 pointer-events-none' : ''}`}>
                <Download className="h-4 w-4" />Excel downloaden
              </a>
            </div>
          </div>
        </NaarBody>
      )}
    </>
  )
}
