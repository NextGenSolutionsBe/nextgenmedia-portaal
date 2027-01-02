'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Check, CircleCheckBig, Flag, Loader2 } from 'lucide-react'
import { deadlineLabel } from '@/lib/agenda/model'
import type { MijnDeadline } from '@/lib/agenda/deadlines-server'
import { actie, api, focusRing } from './gedeeld'
import { LaadFout } from '@/components/ui/laad-fout'
import { vloei } from '@/lib/beweging'

/**
 * Command Center, links bovenaan: jouw deadlines van vandaag (en wat de voorbije week niet af raakte) met
 * hoeveel er al af is (`af`). Het rondje vooraan vinkt meteen af. Niets = "Geen deadlines vandaag",
 * niet te lezen (`begin` null) = dat staat er dan.
 */
const KORT = 5
export function DeadlinesBlok({ begin, magAanpassen, af = 0 }: { begin: MijnDeadline[] | null; magAanpassen: boolean; af?: number }) {
  const [lijst, setLijst] = useState(begin ?? [])
  const [mislukt, setMislukt] = useState(!begin)
  const [bezig, setBezig] = useState<string | null>(null)
  const [klaarNu, setKlaarNu] = useState(0)
  const [alles, setAlles] = useState(false)
  // Na een ingesproken taak of een wijziging elders: opnieuw ophalen.
  const her = useCallback(() => { api<{ deadlines: MijnDeadline[] }>('/api/admin/agenda?deadlines=1').then((j) => { setLijst(j.deadlines); setMislukt(false) }).catch(() => null) }, [])
  useEffect(() => {
    window.addEventListener('agenda:gewijzigd', her)
    return () => window.removeEventListener('agenda:gewijzigd', her)
  }, [her])
  const teLaat = lijst.filter((d) => d.teLaat).length

  const klaar = async (d: MijnDeadline) => {
    setBezig(d.id)
    try {
      await actie({ actie: 'item.wijzig', id: d.id, status: 'klaar' })
      setLijst((x) => x.filter((y) => y.id !== d.id)); setKlaarNu((n) => n + 1)
      toast.success(`Completed: ${d.titel}`, {
        action: { label: 'Ongedaan maken', onClick: () => { actie({ actie: 'item.wijzig', id: d.id, status: 'open' }).then(() => { setKlaarNu((n) => n - 1); setLijst((x) => [...x, d].sort((a, b) => a.deadline_op.localeCompare(b.deadline_op))) }).catch(() => toast.error('Terugzetten mislukt')) } },
      })
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Afvinken mislukt') } finally { setBezig(null) }
  }

  const gedaan = af + klaarNu, totaal = gedaan + lijst.length, pct = totaal ? Math.round((gedaan / totaal) * 100) : 100
  const zichtbaar = alles ? lijst : lijst.slice(0, KORT)
  return (
    <section className="card-base h-full flex flex-col" aria-labelledby="deadlines-kop">
      <h2 id="deadlines-kop" className="text-base font-normal text-gray-600">Deadlines</h2>
      {mislukt ? <LaadFout opnieuw={her} klein /> : (
        <p className="text-sm text-gray-500 mt-0.5">{!lijst.length ? (gedaan ? 'Alles van vandaag is af.' : 'Geen deadlines vandaag.') : <>{lijst.length - teLaat} vandaag{teLaat ? <span className="text-red-600 font-medium"> · {teLaat} voorbij</span> : null}</>}</p>
      )}
      {!mislukt && totaal > 0 && (
        <div className="mt-3 flex items-center gap-3">
          <div className="h-2 flex-1 rounded-full bg-gray-200 overflow-hidden" role="img" aria-label={`${gedaan} van ${totaal} af`}><div className="h-full rounded-full bg-green-600" style={{ width: `${pct}%` }} /></div>
          <span className="text-sm text-green-700 tabular-nums">{gedaan}/{totaal}</span>
        </div>
      )}
      {zichtbaar.length > 0 && (
        <ul ref={vloei} className="binnenvlak mt-3 flex-1">
          {zichtbaar.map((d) => {
            const l = deadlineLabel(d.deadline_op)
            return (
              <li key={d.id} className="flex items-center gap-3 px-3 py-2">
                {magAanpassen && (
                  <button type="button" onClick={() => klaar(d)} disabled={bezig === d.id} title="Complete" aria-label={`Complete: ${d.titel}`} className="rond-vink">
                    {bezig === d.id ? <Loader2 className="h-3.5 w-3.5 animate-spin text-gray-500" /> : <Check className="h-3.5 w-3.5" />}
                  </button>
                )}
                <a href={`/admin/agenda?item=${d.id}`} className={`min-w-0 flex-1 rounded ${focusRing}`}>
                  <div className="text-sm text-gray-900 truncate flex items-center gap-1.5">{d.urgent && <Flag className="h-3.5 w-3.5 shrink-0 text-red-600 fill-red-600" />}<span className="truncate">{d.titel}</span></div>
                  <div className="text-xs text-gray-500 truncate">{[d.pad, d.samenMet.length ? `samen met ${d.samenMet.join(', ')}` : null].filter(Boolean).join(' · ')}</div>
                </a>
                <span title={l.tekst} className={`shrink-0 text-xs tabular-nums ${l.teLaat ? 'text-red-600 font-medium' : 'text-gray-600'}`}>{l.tekst.replace(/^Deadline /, '')}</span>
              </li>
            )
          })}
        </ul>
      )}
      {!lijst.length && !mislukt && <div className="flex-1 flex items-center justify-center py-8"><CircleCheckBig className="h-9 w-9 text-green-600" strokeWidth={1.4} aria-hidden /></div>}
      {lijst.length > KORT && <button type="button" onClick={() => setAlles((a) => !a)} className="mt-2 self-start text-sm text-gray-600 hover:text-gray-900">{alles ? 'Minder tonen' : `Alle ${lijst.length} tonen`}</button>}
    </section>
  )
}
