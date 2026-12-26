'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Loader2, Save, RotateCcw, CalendarRange } from 'lucide-react'
import { paramsVoor, paramsVoorAanslagjaar } from '@/lib/financieel/planning/belgie'
import { advies, planJaar, type PlanInstellingen } from '@/lib/financieel/planning/model'
import type { PlanBasis } from '@/lib/financieel/planning/server'
import { opBewaard } from '@/lib/op-bewaard'
import type { PlanTab } from './page'
import { Overzicht } from './overzicht'
import { Kosten } from './kosten'
import { Facturen } from './facturen'
import { Lonen } from './lonen'
import { Belastingen } from './belastingen'
import { Advies } from './advies'
import { Instellingen } from './instellingen'
import { vvprVanafLabel, type Ctx } from './opbouw'
import { datumKort, maandKort, maandLabel } from './gedeeld'
import { FilterKnop, Keuze } from './filter'

const TABS: { key: PlanTab; label: string }[] = [
  { key: 'overzicht', label: 'Overzicht' },
  { key: 'facturen', label: 'Facturen' },
  { key: 'kosten', label: 'Kosten' },
  { key: 'lonen', label: 'Lonen' },
  { key: 'belastingen', label: 'Belastingen' },
  { key: 'advies', label: 'Advies' },
  { key: 'instellingen', label: 'Instellingen' },
]
/** Op deze tabbladen telt de maandfilter; advies en instellingen gaan over het hele boekjaar. */
const MET_MAAND: PlanTab[] = ['overzicht', 'facturen', 'kosten', 'lonen', 'belastingen']

export function PlanningClient({ data, beginTab, beginMaand }: { data: PlanBasis; beginTab: PlanTab; beginMaand: string | null }) {
  const router = useRouter()
  const [tab, setTab] = useState<PlanTab>(beginTab)
  const [maand, setMaand] = useState<string | null>(beginMaand)
  const [inst, setInst] = useState<PlanInstellingen>(data.instellingen)
  const [bezig, setBezig] = useState(false)
  /** Wat er bewaard stond toen dit scherm het toonde. Komen er verse gegevens, dan blijft enkel staan wat je zelf al veranderde. */
  const [begin, setBegin] = useState<PlanInstellingen>(data.instellingen)
  useEffect(() => {
    setInst((i) => opBewaard(data.instellingen, begin, i))
    setBegin(data.instellingen)
  }, [data.instellingen]) // eslint-disable-line react-hooks/exhaustive-deps
  const gewijzigd = JSON.stringify(inst) !== JSON.stringify(begin)

  // Lonen rekenen met de regels van het jaar waarin het boekjaar afsluit; de
  // vennootschapsbelasting met die van het aanslagjaar.
  const p = useMemo(() => paramsVoor(data.jaar), [data.jaar])
  const pVenb = useMemo(() => paramsVoorAanslagjaar(data.aanslagjaar), [data.aanslagjaar])
  const opts = { boekjaarNr: data.boekjaarNr, vandaag: data.vandaag, vvprNaInbreng: data.vvprNaInbreng, pVenb, vbijdragen: data.vbijdragen, vbijdrageInKosten: false }
  const plan = useMemo(() => planJaar(data.jaar, data.basis, inst, p, opts), [data, inst, p, pVenb]) // eslint-disable-line react-hooks/exhaustive-deps

  const zetUrl = (t: PlanTab, m: string | null) => {
    const q = new URLSearchParams({ jaar: String(data.jaar), tab: t })
    if (m) q.set('maand', m)
    window.history.replaceState(null, '', `/admin/financiele-planning?${q}`)
  }
  const kiesTab = (t: PlanTab) => { setTab(t); zetUrl(t, maand); window.scrollTo({ top: 0, behavior: 'smooth' }) }
  const kiesMaand = (m: string | null) => {
    setMaand(m)
    const t = MET_MAAND.includes(tab) ? tab : 'overzicht'
    setTab(t); zetUrl(t, m); window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const naarJaar = (j: number) => router.push(`/admin/financiele-planning?jaar=${j}&tab=${tab}`)

  const ctx: Ctx = { data, plan, inst, p, pVenb, maand, kiesMaand, kiesTab }
  const adv = useMemo(() => advies(plan, inst, p, { boekjaarNr: data.boekjaarNr, vvprNaInbreng: data.vvprNaInbreng, pVenb, vvprVanafLabel: vvprVanafLabel(ctx) }), [plan, inst, p, pVenb]) // eslint-disable-line react-hooks/exhaustive-deps

  const bewaar = async () => {
    setBezig(true)
    try {
      const r = await fetch('/api/admin/financiele-planning', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actie: 'instellingen', instellingen: inst, gezien: begin }) })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'Bewaren mislukt')
      setInst(j.instellingen); setBegin(j.instellingen); toast.success('Bewaard.'); router.refresh()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren mislukt') } finally { setBezig(false) }
  }

  const bj = data.boekjaar
  return (
    <div className="space-y-5 animate-fade-in">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-semibold">Financiële planning</h1>
          <p className="label-mono mt-1.5 inline-flex items-center gap-1.5">
            <CalendarRange className="h-3.5 w-3.5" />
            {datumKort(bj.start)} tot {datumKort(bj.einde)}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <FilterKnop label="Jaar" waarde={`Boekjaar ${data.jaar}`}>
            {(sluit) => (
              <div className="space-y-0.5">
                {data.boekjaren.map((b) => (
                  <Keuze key={b.label} gekozen={b.label === data.jaar} onClick={() => { sluit(); if (b.label !== data.jaar) naarJaar(b.label) }}
                    sub={`${datumKort(b.start)} tot ${datumKort(b.einde)}${b.nr === 1 ? ' · eerste boekjaar' : ''}`}>
                    Boekjaar {b.label}
                  </Keuze>
                ))}
              </div>
            )}
          </FilterKnop>
          <FilterKnop label="Maand" waarde={maand ? maandLabel(maand) : 'Heel het boekjaar'} actief={!!maand} wis={() => kiesMaand(null)} wisLabel="Terug naar heel het boekjaar">
            {(sluit) => (
              <div className="space-y-2">
                <button type="button" role="menuitemradio" aria-checked={maand === null} onClick={() => { sluit(); kiesMaand(null) }}
                  className={`w-full rounded-xl border px-3 py-2.5 text-sm font-semibold transition ${maand === null ? 'bg-gray-900 text-white border-gray-900' : 'border-gray-300 text-gray-900 hover:border-gray-900 hover:bg-gray-50'}`}>
                  Heel het boekjaar
                </button>
                <div className="grid grid-cols-3 gap-1">
                  {bj.maanden.map((m, i) => (
                    <button key={m} type="button" role="menuitemradio" aria-checked={maand === m} onClick={() => { sluit(); kiesMaand(m) }} title={maandLabel(m)}
                      className={`flex flex-col items-center justify-center rounded-xl px-2 py-2 text-sm transition ${maand === m ? 'bg-gray-900 text-white font-semibold' : 'hover:bg-gray-100 text-gray-900'}`}>
                      {maandKort(m)}
                      {i === 0 && <span className={`block text-[10px] ${maand === m ? 'text-white/70' : 'text-gray-500'}`}>start</span>}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </FilterKnop>
        </div>
      </div>

      <div className="overflow-x-auto -mx-1 px-1">
        <div className="tab-strook" role="tablist" aria-label="Onderdeel">
          {TABS.map((t) => <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => kiesTab(t.key)} className="tab-pil">{t.label}</button>)}
        </div>
      </div>

      {tab === 'overzicht' && <Overzicht c={ctx} />}
      {tab === 'facturen' && <Facturen c={ctx} />}
      {tab === 'kosten' && <Kosten c={ctx} />}
      {tab === 'lonen' && <Lonen c={ctx} setInst={setInst} />}
      {tab === 'belastingen' && <Belastingen c={ctx} />}
      {tab === 'advies' && <Advies adv={adv} c={ctx} />}
      {tab === 'instellingen' && <Instellingen inst={inst} setInst={setInst} data={data} />}

      {gewijzigd && (
        <div className="sticky bottom-3 z-20">
          <div className="mx-auto max-w-xl rounded-2xl bg-gray-900 text-white px-4 py-3 shadow-xl flex items-center gap-3 flex-wrap">
            <span className="text-sm flex-1 min-w-0">Nog niet bewaard</span>
            <button type="button" onClick={() => setInst(begin)} disabled={bezig} className="text-sm underline inline-flex items-center gap-1"><RotateCcw className="h-3.5 w-3.5" />Terugzetten</button>
            <button type="button" onClick={bewaar} disabled={bezig} className="rounded-full bg-white text-gray-900 px-4 py-1.5 text-sm font-semibold inline-flex items-center gap-1.5">{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Bewaren</button>
          </div>
        </div>
      )}
    </div>
  )
}
