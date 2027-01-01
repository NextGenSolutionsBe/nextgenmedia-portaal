'use client'

import { zekerWeten } from '@/lib/bevestig'
import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ArrowRight, CalendarDays, Loader2, Plus, Trash2, X } from 'lucide-react'
import { TAAK_KOLOMMEN, volgendeTaakStatus, type TaakStatus } from '@/lib/werkopdrachten/model'
import { enkelGewijzigd } from '@/lib/enkel-gewijzigd'
import { Gezicht, datumKort, vandaagIso, type Api, type Fase, type Mens, type Taak } from './gedeeld'

/**
 * Het takenbord van een werkopdracht: Te doen, Bezig, Ter controle, Klaar.
 * Slepen op de computer, een pijlknop op de gsm. Het team mag alles; een
 * medewerker verplaatst zijn eigen taken (of taken zonder eigenaar) zodra hij
 * de opdracht accepteerde. De server controleert dat nog eens.
 */
export function TakenBord({ woId, api, taken, fases, mensen, team, ikId, nakijken, magWerken, magWijzigen = true, onVeranderd }: {
  woId: string; api: Api; taken: Taak[]; fases: Fase[]; mensen: Mens[]
  team: boolean; ikId?: string; nakijken: boolean; magWerken: boolean
  /** Medewerker: mag hij de tekst van een taak aanpassen (geaccepteerd en niet afgesloten)? */
  magWijzigen?: boolean
  onVeranderd: () => void
}) {
  const [fase, setFase] = useState<string>('')
  const [sleep, setSleep] = useState<string | null>(null)
  const [boven, setBoven] = useState<TaakStatus | null>(null)
  const [nieuw, setNieuw] = useState(false)
  const [open, setOpen] = useState<Taak | null>(null)
  const [lokaal, setLokaal] = useState<Record<string, TaakStatus>>({})
  const v = vandaagIso()
  const mensVan = useMemo(() => new Map(mensen.map((m) => [m.id, m])), [mensen])
  const lijst = taken.map((t) => ({ ...t, status: lokaal[t.id] ?? t.status })).filter((t) => !fase || t.fase_id === fase)

  const magVerplaatsen = (t: Taak) => team || (magWerken && (!t.personeel_id || t.personeel_id === ikId))
  const verplaats = async (t: Taak, naar: TaakStatus) => {
    if (t.status === naar) return
    if (!team && naar === 'klaar' && nakijken) { toast.message('Zet de taak op Ter controle; wij zetten ze op Klaar.'); return }
    setLokaal((x) => ({ ...x, [t.id]: naar }))
    try { await api.post({ actie: 'taak', id: woId, taak_actie: 'verplaats', taak_id: t.id, status: naar }); onVeranderd() } catch (e) {
      setLokaal((x) => { const k = { ...x }; delete k[t.id]; return k })
      toast.error(e instanceof Error ? e.message : 'Verplaatsen mislukt')
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {fases.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => setFase('')} className={`rounded-full px-3 py-1 text-xs border ${!fase ? 'bg-black text-white border-black' : 'border-gray-200 text-gray-600'}`}>Alle fases</button>
            {fases.map((f) => <button key={f.id} type="button" onClick={() => setFase(f.id)} className={`rounded-full px-3 py-1 text-xs border ${fase === f.id ? 'bg-black text-white border-black' : 'border-gray-200 text-gray-600'}`}>{f.naam}</button>)}
          </div>
        )}
        <span className="flex-1" />
        {(team || magWerken) && <button type="button" className="btn-secondary !py-1.5 text-sm" onClick={() => setNieuw(true)}><Plus className="h-4 w-4" />Taak</button>}
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {TAAK_KOLOMMEN.map((k) => {
          const inKolom = lijst.filter((t) => t.status === k.key)
          return (
            <div key={k.key}
              onDragOver={(e) => { if (sleep) { e.preventDefault(); setBoven(k.key) } }}
              onDragLeave={() => setBoven((b) => (b === k.key ? null : b))}
              onDrop={(e) => { e.preventDefault(); const t = lijst.find((x) => x.id === sleep); setSleep(null); setBoven(null); if (t) void verplaats(t, k.key) }}
              className={`rounded-xl border p-2 min-h-[120px] transition ${boven === k.key ? 'border-gray-900 bg-gray-50' : 'border-gray-100 bg-gray-50/60'}`}>
              <div className="flex items-center gap-2 px-1 pb-2">
                <span className="label-mono text-[11px] text-gray-500">{k.label}</span>
                <span className="text-xs text-gray-400">{inKolom.length}</span>
              </div>
              <div className="space-y-2">
                {inKolom.map((t) => {
                  const mens = t.personeel_id ? mensVan.get(t.personeel_id) : null
                  const teLaat = t.status !== 'klaar' && !!t.deadline && t.deadline < v
                  const volgende = volgendeTaakStatus(t.status)
                  const kan = magVerplaatsen(t)
                  return (
                    <div key={t.id} draggable={kan} onDragStart={() => setSleep(t.id)} onDragEnd={() => { setSleep(null); setBoven(null) }}
                      className={`rounded-lg bg-white border border-gray-200 p-2.5 shadow-sm ${kan ? 'cursor-grab active:cursor-grabbing' : ''} ${t.status === 'klaar' ? 'opacity-70' : ''}`}>
                      <button type="button" onClick={() => setOpen(t)} className="block w-full text-left">
                        <div className={`text-sm font-medium ${t.status === 'klaar' ? 'line-through text-gray-500' : 'text-gray-900'}`}>{t.titel}</div>
                        {t.beschrijving && <div className="text-xs text-gray-500 line-clamp-2 mt-0.5">{t.beschrijving}</div>}
                      </button>
                      <div className="mt-2 flex items-center gap-1.5 flex-wrap">
                        {mens ? <Gezicht mens={mens} maat={20} /> : <span className="text-[11px] text-gray-400">Niemand</span>}
                        {t.deadline && <span className={`inline-flex items-center gap-1 text-[11px] ${teLaat ? 'text-red-600 font-medium' : 'text-gray-500'}`}><CalendarDays className="h-3 w-3" />{datumKort(t.deadline)}</span>}
                        {t.fase_id && <span className="text-[11px] text-gray-400">· {fases.find((f) => f.id === t.fase_id)?.naam}</span>}
                        <span className="flex-1" />
                        {kan && volgende && !(volgende === 'klaar' && !team && nakijken) && (
                          <button type="button" onClick={() => void verplaats(t, volgende)} title={`Naar ${TAAK_KOLOMMEN.find((x) => x.key === volgende)?.label}`} className="rounded-md border border-gray-200 px-1.5 py-0.5 text-[11px] text-gray-600 hover:bg-gray-50 inline-flex items-center gap-0.5">
                            <ArrowRight className="h-3 w-3" />{TAAK_KOLOMMEN.find((x) => x.key === volgende)?.label}
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
                {!inKolom.length && <p className="px-1 text-xs text-gray-400">Niets</p>}
              </div>
            </div>
          )
        })}
      </div>

      {(nieuw || open) && (
        <TaakVenster woId={woId} api={api} taak={open} fases={fases} mensen={mensen} team={team} ikId={ikId} magWijzigen={magWijzigen}
          onDicht={() => { setNieuw(false); setOpen(null) }} onBewaard={() => { setNieuw(false); setOpen(null); onVeranderd() }} />
      )}
    </div>
  )
}

function TaakVenster({ woId, api, taak, fases, mensen, team, ikId, magWijzigen, onDicht, onBewaard }: {
  woId: string; api: Api; taak: Taak | null; fases: Fase[]; mensen: Mens[]; team: boolean; ikId?: string; magWijzigen: boolean
  onDicht: () => void; onBewaard: () => void
}) {
  const [titel, setTitel] = useState(taak?.titel ?? '')
  const [beschrijving, setBeschrijving] = useState(taak?.beschrijving ?? '')
  const [deadline, setDeadline] = useState(taak?.deadline ?? '')
  const [persoon, setPersoon] = useState(taak?.personeel_id ?? (team ? '' : ikId ?? ''))
  const [faseId, setFaseId] = useState(taak?.fase_id ?? '')
  const [schatting, setSchatting] = useState(taak?.geschatte_min ? String(taak.geschatte_min) : '')
  const [bezig, setBezig] = useState(false)
  const velden = { titel, beschrijving, deadline: deadline || null, geschatte_min: schatting || null, ...(team ? { personeel_id: persoon || null, fase_id: faseId || null } : {}) }
  const begin = useRef(velden)
  const magAanpassen = team || !taak || (magWijzigen && (!taak.personeel_id || taak.personeel_id === ikId))

  const bewaar = async () => {
    setBezig(true)
    try {
      await api.post({
        actie: 'taak', id: woId, taak_actie: taak ? 'wijzig' : 'nieuw', taak_id: taak?.id,
        ...(taak ? enkelGewijzigd(velden, begin.current) : velden),
      })
      toast.success(taak ? 'Taak bewaard.' : 'Taak toegevoegd.')
      onBewaard()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren mislukt') } finally { setBezig(false) }
  }
  const weg = async () => {
    if (!taak || !(await zekerWeten(`Taak "${taak.titel}" weghalen?`))) return
    setBezig(true)
    try { await api.post({ actie: 'taak', id: woId, taak_actie: 'verwijder', taak_id: taak.id }); onBewaard() } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') } finally { setBezig(false) }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/30 p-0 sm:p-4" onClick={onDicht}>
      <div className="w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl bg-white p-5 space-y-3 max-h-[90dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2">
          <h3 className="font-semibold flex-1">{taak ? 'Taak' : 'Nieuwe taak'}</h3>
          <button type="button" onClick={onDicht} className="p-1 text-gray-400 hover:text-black" aria-label="Sluiten"><X className="h-5 w-5" /></button>
        </div>
        <input className="input-base" placeholder="Wat moet er gebeuren?" value={titel} maxLength={200} disabled={!magAanpassen} onChange={(e) => setTitel(e.target.value)} autoFocus={!taak} />
        <textarea className="input-base min-h-[90px]" placeholder="Hoe, waarop letten, links …" value={beschrijving} maxLength={4000} disabled={!magAanpassen} onChange={(e) => setBeschrijving(e.target.value)} />
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs text-gray-600">Deadline
            <input type="date" className="input-base mt-1" value={deadline} disabled={!team && !!taak} onChange={(e) => setDeadline(e.target.value)} />
          </label>
          <label className="text-xs text-gray-600">Geschatte tijd (min)
            <input inputMode="numeric" className="input-base mt-1" value={schatting} disabled={!team && !!taak} onChange={(e) => setSchatting(e.target.value.replace(/[^\d]/g, ''))} />
          </label>
        </div>
        {team && (
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs text-gray-600">Wie
              <select className="input-base mt-1" value={persoon} onChange={(e) => setPersoon(e.target.value)}>
                <option value="">Niemand (wie ze oppakt)</option>
                {mensen.map((m) => <option key={m.id} value={m.id}>{m.voornaam} {m.achternaam ?? ''}</option>)}
              </select>
            </label>
            <label className="text-xs text-gray-600">Fase
              <select className="input-base mt-1" value={faseId} onChange={(e) => setFaseId(e.target.value)}>
                <option value="">Geen fase</option>
                {fases.map((f) => <option key={f.id} value={f.id}>{f.naam}</option>)}
              </select>
            </label>
          </div>
        )}
        <div className="flex items-center gap-2 pt-1">
          {team && taak && <button type="button" className="btn-secondary text-sm text-red-600" disabled={bezig} onClick={weg}><Trash2 className="h-4 w-4" />Weghalen</button>}
          <span className="flex-1" />
          <button type="button" className="btn-secondary text-sm" onClick={onDicht}>Annuleren</button>
          {magAanpassen && <button type="button" className="btn-primary text-sm" disabled={bezig || titel.trim().length < 2} onClick={bewaar}>{bezig && <Loader2 className="h-4 w-4 animate-spin" />}Bewaren</button>}
        </div>
      </div>
    </div>
  )
}
