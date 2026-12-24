'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Loader2, Save, RotateCcw, AlertTriangle } from 'lucide-react'
import { paramsVoor } from '@/lib/financieel/planning/belgie'
import { advies, planJaar, type PlanInstellingen } from '@/lib/financieel/planning/model'
import type { PlanBasis } from '@/lib/financieel/planning/server'
import type { PlanTab } from './page'
import { Overzicht } from './overzicht'
import { Kosten } from './kosten'
import { Lonen } from './lonen'
import { Belastingen } from './belastingen'
import { Advies } from './advies'
import { Instellingen } from './instellingen'

const TABS: { key: PlanTab; label: string }[] = [
  { key: 'overzicht', label: 'Overzicht' },
  { key: 'kosten', label: 'Kosten' },
  { key: 'lonen', label: 'Lonen' },
  { key: 'belastingen', label: 'Belastingen' },
  { key: 'advies', label: 'Advies' },
  { key: 'instellingen', label: 'Instellingen' },
]

export function PlanningClient({ data, jaren, beginTab }: { data: PlanBasis; jaren: number[]; beginTab: PlanTab }) {
  const router = useRouter()
  const [tab, setTab] = useState<PlanTab>(beginTab)
  const [inst, setInst] = useState<PlanInstellingen>(data.instellingen)
  const [bezig, setBezig] = useState(false)
  const gewijzigd = JSON.stringify(inst) !== JSON.stringify(data.instellingen)

  const p = useMemo(() => paramsVoor(data.jaar), [data.jaar])
  const opts = { boekjaarNr: data.boekjaarNr, vandaag: data.vandaag, vvprNaInbreng: data.vvprNaInbreng }
  const plan = useMemo(() => planJaar(data.jaar, data.basis, inst, p, opts), [data, inst, p]) // eslint-disable-line react-hooks/exhaustive-deps
  const adv = useMemo(() => advies(plan, inst, p, opts), [plan, inst, p]) // eslint-disable-line react-hooks/exhaustive-deps
  const lopend = data.vandaag.slice(0, 4) === String(data.jaar) ? data.vandaag.slice(0, 7) : data.vandaag.slice(0, 4) < String(data.jaar) ? `${data.jaar}-01` : `${data.jaar}-12`

  const naar = (j: number, t = tab) => router.push(`/admin/financiele-planning?jaar=${j}&tab=${t}`)
  const kiesTab = (t: PlanTab) => { setTab(t); window.history.replaceState(null, '', `/admin/financiele-planning?jaar=${data.jaar}&tab=${t}`) }

  const bewaar = async () => {
    setBezig(true)
    try {
      const r = await fetch('/api/admin/financiele-planning', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actie: 'instellingen', instellingen: inst }) })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'Bewaren mislukt')
      setInst(j.instellingen); toast.success('Bewaard.'); router.refresh()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren mislukt') } finally { setBezig(false) }
  }

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold">Financiële planning</h1>
          <p className="text-sm text-gray-500 mt-0.5">NextGen Agency: wat we verdienen, wat het kost en wat er overblijft.</p>
        </div>
        <div className="tab-strook" role="tablist" aria-label="Jaar">
          {jaren.map((j) => <button key={j} type="button" role="tab" aria-selected={j === data.jaar} onClick={() => naar(j)} className="tab-pil">{j}</button>)}
        </div>
      </div>

      <div className="overflow-x-auto -mx-1 px-1">
        <div className="tab-strook" role="tablist" aria-label="Onderdeel">
          {TABS.map((t) => <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => kiesTab(t.key)} className="tab-pil">{t.label}</button>)}
        </div>
      </div>

      {data.jaar === 2026 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 text-amber-900 px-3 py-2 text-sm flex gap-2"><AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />In 2026 zitten ook de facturen van de eenmanszaak (tot 5 november). De BV bestaat sinds 6 november 2026.</div>
      )}

      {tab === 'overzicht' && <Overzicht plan={plan} />}
      {tab === 'kosten' && <Kosten plan={plan} costs={data.costs} door={data.door} perCategorie={data.kostenPerCategorie} lopend={lopend} />}
      {tab === 'lonen' && <Lonen plan={plan} inst={inst} setInst={setInst} p={p} />}
      {tab === 'belastingen' && <Belastingen plan={plan} inst={inst} p={p} boekjaarNr={data.boekjaarNr} />}
      {tab === 'advies' && <Advies adv={adv} plan={plan} />}
      {tab === 'instellingen' && <Instellingen inst={inst} setInst={setInst} />}

      {gewijzigd && (
        <div className="sticky bottom-3 z-20">
          <div className="mx-auto max-w-xl rounded-2xl bg-gray-900 text-white px-4 py-3 shadow-xl flex items-center gap-3 flex-wrap">
            <span className="text-sm flex-1 min-w-0">Nog niet bewaard. De cijfers hierboven rekenen al met je wijziging.</span>
            <button type="button" onClick={() => setInst(data.instellingen)} disabled={bezig} className="text-sm underline inline-flex items-center gap-1"><RotateCcw className="h-3.5 w-3.5" />Terugzetten</button>
            <button type="button" onClick={bewaar} disabled={bezig} className="rounded-full bg-white text-gray-900 px-4 py-1.5 text-sm font-semibold inline-flex items-center gap-1.5">{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Bewaren</button>
          </div>
        </div>
      )}
    </div>
  )
}
