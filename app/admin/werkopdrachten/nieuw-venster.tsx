'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Loader2, Plus, Send, X } from 'lucide-react'
import { KlantKiezer, type KlantOptie } from '@/components/admin/klant-kiezer'
import { Gezicht, maakApi, type Mens } from '@/components/werkopdrachten/gedeeld'

const API = maakApi('/api/admin/werkopdrachten')

/**
 * Nieuwe werkopdracht: wat, voor wie, tegen wanneer en de briefing. Koppelen aan
 * een klant, een projectkaart en een contract kan (de medewerker ziet het
 * contract en de bedragen nooit). Bewaren als concept of meteen aanbieden.
 */
export function NieuwVenster({ onDicht, begin }: { onDicht: () => void; begin?: { clientId?: string | null; opdrachtId?: string | null; contractId?: string | null; titel?: string } }) {
  const router = useRouter()
  const [klanten, setKlanten] = useState<KlantOptie[] | null>(null)
  const [klant, setKlant] = useState(begin?.clientId ?? '')
  const [kaarten, setKaarten] = useState<{ id: string; titel: string; status: string }[]>([])
  const [contracten, setContracten] = useState<{ id: string; titel: string; status: string }[]>([])
  const [opdracht, setOpdracht] = useState(begin?.opdrachtId ?? '')
  const [contract, setContract] = useState(begin?.contractId ?? '')
  const [medewerkers, setMedewerkers] = useState<Mens[]>([])
  const [mensen, setMensen] = useState<string[]>([])
  const [titel, setTitel] = useState(begin?.titel ?? '')
  const [briefing, setBriefing] = useState('')
  const [deliverables, setDeliverables] = useState('')
  const [start, setStart] = useState('')
  const [deadlineDag, setDeadlineDag] = useState('')
  const [deadlineUur, setDeadlineUur] = useState('17:00')
  const [uren, setUren] = useState('')
  const [prioriteit, setPrioriteit] = useState('normaal')
  const [fases, setFases] = useState<{ naam: string; deadline: string }[]>([])
  const [bezig, setBezig] = useState(false)

  useEffect(() => {
    fetch('/api/admin/clients-list').then((r) => r.json()).then((j) => setKlanten(j.clients ?? [])).catch(() => setKlanten([]))
    API.get<{ medewerkers: Mens[] }>('?medewerkers=1').then((j) => setMedewerkers(j.medewerkers)).catch(() => setMedewerkers([]))
  }, [])
  useEffect(() => {
    if (!klant) { setKaarten([]); setContracten([]); return }
    API.get<{ kaarten: typeof kaarten; contracten: typeof contracten }>(`?koppelen=${klant}`).then((j) => { setKaarten(j.kaarten); setContracten(j.contracten) }).catch(() => undefined)
  }, [klant])

  const bewaar = async (aanbieden: boolean) => {
    setBezig(true)
    try {
      const deadline = deadlineDag ? new Date(`${deadlineDag}T${deadlineUur || '17:00'}:00`).toISOString() : null
      const j = await API.post<{ id: string }>({
        actie: 'maak', aanbieden, titel, client_id: klant || null, opdracht_id: opdracht || null, contract_id: contract || null,
        briefing, deliverables, start_op: start || null, deadline_op: deadline, geschatte_uren: uren || null, prioriteit,
        personeel_ids: mensen, fases: fases.filter((f) => f.naam.trim()).map((f) => ({ naam: f.naam, deadline: f.deadline || null })),
      })
      toast.success(aanbieden ? 'Werkopdracht aangeboden.' : 'Werkopdracht bewaard als concept.')
      router.push(`/admin/werkopdrachten/${j.id}`)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren mislukt') } finally { setBezig(false) }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/30 p-0 sm:p-4" onClick={onDicht}>
      <div className="w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl bg-white p-5 space-y-4 max-h-[92dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-semibold flex-1">Nieuwe werkopdracht</h2>
          <button type="button" onClick={onDicht} className="p-1 text-gray-400 hover:text-black" aria-label="Sluiten"><X className="h-5 w-5" /></button>
        </div>

        <input className="input-base text-base" placeholder="Wat is de opdracht? Bv. Huisstijl Bakkerij Peeters uitwerken" value={titel} maxLength={200} onChange={(e) => setTitel(e.target.value)} autoFocus />

        <div>
          <div className="label-mono text-[11px] text-gray-500 mb-1.5">Voor wie</div>
          {medewerkers.length === 0 ? <p className="text-sm text-gray-500">Nog geen medewerkers met een login. Nodig ze uit via Personeel.</p> : (
            <div className="flex flex-wrap gap-2">
              {medewerkers.map((m) => {
                const aan = mensen.includes(m.id)
                return (
                  <button key={m.id} type="button" onClick={() => setMensen((x) => (aan ? x.filter((y) => y !== m.id) : [...x, m.id]))}
                    className={`inline-flex items-center gap-2 rounded-full border pl-1 pr-3 py-1 text-sm ${aan ? 'border-black bg-black text-white' : 'border-gray-200 text-gray-700 hover:border-gray-400'}`}>
                    <Gezicht mens={m} maat={24} />{m.voornaam}{m.functie ? <span className={`text-[11px] ${aan ? 'text-gray-300' : 'text-gray-400'}`}>{m.functie}</span> : null}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <div className="label-mono text-[11px] text-gray-500 mb-1.5">Klant</div>
            <KlantKiezer klanten={klanten} waarde={klant} onKies={(k) => { setKlant(k?.id ?? ''); setOpdracht(''); setContract('') }} onNieuw={(k) => setKlanten((x) => [...(x ?? []), k])} leegLabel="Geen klant (intern werk)" id="wo-klant" />
          </div>
          <div className="grid grid-cols-1 gap-3">
            <label className="text-xs text-gray-600">Projectkaart
              <select className="input-base mt-1" value={opdracht} disabled={!klant} onChange={(e) => setOpdracht(e.target.value)}>
                <option value="">{klant ? 'Geen projectkaart' : 'Kies eerst een klant'}</option>
                {kaarten.map((k) => <option key={k.id} value={k.id}>{k.titel}</option>)}
              </select>
            </label>
            <label className="text-xs text-gray-600">Contract
              <select className="input-base mt-1" value={contract} disabled={!klant} onChange={(e) => setContract(e.target.value)}>
                <option value="">Geen contract</option>
                {contracten.map((c) => <option key={c.id} value={c.id}>{c.titel}</option>)}
              </select>
            </label>
          </div>
        </div>
        <p className="text-[11px] text-gray-500 -mt-2">De medewerker ziet het contract en de bedragen nooit. Levert hij alles op, dan komt de projectkaart op Afgerond.</p>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <label className="text-xs text-gray-600">Start<input type="date" className="input-base mt-1" value={start} onChange={(e) => setStart(e.target.value)} /></label>
          <label className="text-xs text-gray-600">Deadline<input type="date" className="input-base mt-1" value={deadlineDag} onChange={(e) => setDeadlineDag(e.target.value)} /></label>
          <label className="text-xs text-gray-600">Om<input type="time" className="input-base mt-1" value={deadlineUur} onChange={(e) => setDeadlineUur(e.target.value)} /></label>
          <label className="text-xs text-gray-600">Geschatte uren<input inputMode="decimal" className="input-base mt-1" placeholder="8" value={uren} onChange={(e) => setUren(e.target.value)} /></label>
        </div>
        <div className="flex gap-1.5">
          {(['laag', 'normaal', 'hoog', 'dringend'] as const).map((p) => <button key={p} type="button" onClick={() => setPrioriteit(p)} className={`rounded-full px-3 py-1 text-xs border capitalize ${prioriteit === p ? 'bg-black text-white border-black' : 'border-gray-200 text-gray-600'}`}>{p}</button>)}
        </div>

        <div>
          <div className="label-mono text-[11px] text-gray-500 mb-1.5">Briefing</div>
          <textarea className="input-base min-h-[120px]" placeholder="Wat moet er gebeuren, hoe, voor wie, waarop letten. Na het bewaren kan je de briefing opmaken en bestanden toevoegen." value={briefing} maxLength={40_000} onChange={(e) => setBriefing(e.target.value)} />
        </div>
        <div>
          <div className="label-mono text-[11px] text-gray-500 mb-1.5">Wat leveren ze op?</div>
          <textarea className="input-base min-h-[60px]" placeholder="Bv. logo in kleur en zwart-wit (ai, pdf, png), kleurenpalet, lettertypes" value={deliverables} maxLength={4000} onChange={(e) => setDeliverables(e.target.value)} />
        </div>

        <div>
          <div className="label-mono text-[11px] text-gray-500 mb-1.5">Fases (mag leeg)</div>
          <div className="space-y-1.5">
            {fases.map((f, i) => (
              <div key={i} className="flex gap-2">
                <input className="input-base !py-1.5 text-sm flex-1" placeholder={`Fase ${i + 1}`} value={f.naam} onChange={(e) => setFases((x) => x.map((y, j) => (j === i ? { ...y, naam: e.target.value } : y)))} />
                <input type="date" className="input-base !py-1.5 text-sm w-40" value={f.deadline} onChange={(e) => setFases((x) => x.map((y, j) => (j === i ? { ...y, deadline: e.target.value } : y)))} />
                <button type="button" className="p-1.5 text-gray-400 hover:text-red-600" onClick={() => setFases((x) => x.filter((_, j) => j !== i))} aria-label="Fase weg"><X className="h-4 w-4" /></button>
              </div>
            ))}
            <button type="button" className="text-sm text-gray-600 hover:text-black inline-flex items-center gap-1" onClick={() => setFases((x) => [...x, { naam: '', deadline: '' }])}><Plus className="h-4 w-4" />Fase</button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-gray-100">
          <span className="flex-1" />
          <button type="button" className="btn-secondary text-sm" disabled={bezig || titel.trim().length < 3} onClick={() => void bewaar(false)}>Bewaren als concept</button>
          <button type="button" className="btn-primary text-sm" disabled={bezig || titel.trim().length < 3 || !mensen.length} onClick={() => void bewaar(true)} title={!mensen.length ? 'Kies eerst wie de opdracht krijgt' : undefined}>
            {bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}Aanbieden
          </button>
        </div>
      </div>
    </div>
  )
}
