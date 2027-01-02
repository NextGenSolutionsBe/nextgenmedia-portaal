'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { CalendarCheck, Loader2, RefreshCw } from 'lucide-react'
import { MC_LABEL } from '@/lib/content/metricool-plannen'

type Stand = { status?: string; metricool_status: string | null; metricool_fout: string | null; metricool_uuid?: string | null; metricool_gepland_voor: string | null }
type Concept = { uuid: string; dag: string; uur: string; soort: string; concept: boolean; tekst: string; beeld: string | null; netwerken: string[] }

const datum = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('nl-BE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Brussels' })
const PROBLEEM = ['geen_concept', 'twijfel', 'fout', 'te_laat']
const OK = ['ingepland', 'al_ingepland']

/**
 * Metricool bij een post (enkel voor het team, versie 3 fase 7): staat het
 * concept ingepland, en zo niet waarom. Bij twijfel kies je zelf het concept.
 */
export function MetricoolBlok({ itemId, itemStatus }: { itemId: string; itemStatus: string }) {
  const [stand, setStand] = useState<Stand | null>(null)
  // Niet te lezen is niet "nog niet in Metricool".
  const [mislukt, setMislukt] = useState(false)
  const [concepten, setConcepten] = useState<Concept[] | null>(null)
  const [kiezen, setKiezen] = useState(false)
  const [bezig, setBezig] = useState<string | null>(null)
  const laad = useCallback(() => {
    fetch(`/api/admin/social-content/metricool?item=${itemId}`).then((r) => { if (!r.ok) throw new Error(); return r.json() }).then((j) => { setStand(j.stand ?? null); setConcepten(j.concepten ?? []); setMislukt(false) }).catch(() => setMislukt(true))
  }, [itemId])
  useEffect(() => { laad() }, [laad, itemStatus])

  const doe = async (body: Record<string, unknown>, sleutel: string) => {
    setBezig(sleutel)
    try {
      const r = await fetch('/api/admin/social-content/metricool', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ item: itemId, ...body }) })
      const j = await r.json(); if (!r.ok) throw new Error(j.error)
      if (j.overgeslagen) toast.message(j.overgeslagen)
      else if (OK.includes(j.stand?.metricool_status) && j.stand.metricool_fout) toast.error(j.stand.metricool_fout)
      else if (j.stand?.metricool_status === 'ingepland' || j.stand?.metricool_status === 'al_ingepland') toast.success('Ingepland in Metricool.')
      else toast.message(MC_LABEL[j.stand?.metricool_status ?? ''] ?? 'Bekeken.')
      setKiezen(false); laad()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') } finally { setBezig(null) }
  }

  const s = stand?.metricool_status ?? null
  if (!s && itemStatus !== 'approved') return null
  const probleem = !!s && PROBLEEM.includes(s)
  const ok = !!s && OK.includes(s)
  // Ingepland, maar het laatste verschuiven of terugzetten lukte niet.
  const nietMee = ok && !!stand?.metricool_fout
  const moment = stand?.metricool_gepland_voor
  return (
    <div className={`rounded-lg border p-3 text-xs space-y-2 ${probleem || nietMee ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-gray-200 bg-white text-gray-700'}`}>
      <div className="flex items-center gap-2 flex-wrap">
        <CalendarCheck className="h-3.5 w-3.5 shrink-0" />
        <span className="font-medium">{s ? MC_LABEL[s] ?? s : mislukt ? 'Even niet te lezen of deze post in Metricool staat.' : 'Nog niet in Metricool'}</span>
        {ok && moment && <span className="text-gray-500">{datum(moment.slice(0, 10))} om {moment.slice(11, 16)}</span>}
        <span className="ml-auto flex gap-1.5">
          {(itemStatus === 'approved' || itemStatus === 'scheduled') && (
            <button type="button" onClick={() => doe({ actie: 'plan' }, 'plan')} disabled={!!bezig} className="btn-secondary !py-1 !text-xs">
              {bezig === 'plan' ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}<span>{ok ? 'Opnieuw nakijken' : 'Nu inplannen'}</span>
            </button>
          )}
          {probleem && !!concepten?.length && <button type="button" onClick={() => setKiezen((x) => !x)} className="btn-secondary !py-1 !text-xs">Zelf kiezen</button>}
        </span>
      </div>
      {stand?.metricool_fout && <p>{stand.metricool_fout}</p>}
      {kiezen && concepten && (
        <ul className="space-y-1.5">
          {concepten.map((c) => (
            <li key={c.uuid} className="flex items-start gap-2 rounded-lg border border-gray-200 bg-white p-2 text-gray-700">
              {c.beeld ? <img src={c.beeld} alt="" className="h-10 w-10 rounded object-cover shrink-0" /> : <div className="h-10 w-10 rounded bg-gray-100 shrink-0" />}
              <div className="min-w-0 flex-1">
                <div className="font-medium">{datum(c.dag)} {c.uur} · {c.soort}{c.concept ? ' · concept' : ' · al ingepland'} · {c.netwerken.join(', ')}</div>
                <div className="truncate text-gray-500">{c.tekst || 'Zonder tekst'}</div>
              </div>
              <button type="button" disabled={!!bezig} onClick={() => doe({ actie: 'koppel', uuid: c.uuid }, c.uuid)} className="btn-primary !py-1 !text-xs shrink-0">
                {bezig === c.uuid ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Dit is het'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
