'use client'

import { zekerWeten } from '@/lib/bevestig'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Check, Clock, Loader2, Lock, MessageSquare, Plus, Send, Trash2 } from 'lucide-react'
import { duur, leesDuur } from '@/lib/werkopdrachten/model'
import { Gezicht, datumKort, datumUur, vandaagIso, type Api, type Fase, type Gebeurtenis, type Mens, type Taak, type Uur } from './gedeeld'
import { useEenTegelijk } from '@/lib/een-tegelijk'

// ── Fases ────────────────────────────────────────────────────────────────────

/** Fases van de opdracht met hun deadline. Het team voegt toe en vinkt af; de medewerker ziet ze. */
export function Fases({ woId, api, fases, taken, team, onVeranderd }: { woId: string; api: Api; fases: Fase[]; taken: Taak[]; team: boolean; onVeranderd: () => void }) {
  const [nieuw, setNieuw] = useState({ naam: '', deadline: '' })
  const [bezig, setBezig] = useState(false)
  const v = vandaagIso()
  const post = async (b: Record<string, unknown>) => {
    setBezig(true)
    try { await api.post({ actie: 'fase', id: woId, ...b }); onVeranderd(); return true } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt'); return false } finally { setBezig(false) }
  }
  /** De velden zijn meteen vrij voor de volgende fase. Weigert de server, dan staat er weer wat er getypt was. */
  const voegToe = useEenTegelijk(async () => {
    setNieuw({ naam: '', deadline: '' })
    if (!(await post({ fase_actie: 'nieuw', naam: nieuw.naam, deadline: nieuw.deadline || null }))) setNieuw((x) => (x.naam || x.deadline ? x : nieuw))
  })
  if (!fases.length && !team) return null
  return (
    <div className="space-y-2">
      {fases.length > 0 && (
        <ol className="space-y-1.5">
          {fases.map((f, i) => {
            const t = taken.filter((x) => x.fase_id === f.id)
            const klaarTaken = t.filter((x) => x.status === 'klaar').length
            const teLaat = !f.klaar_op && !!f.deadline && f.deadline < v
            return (
              <li key={f.id} className="flex items-center gap-2.5 text-sm">
                <button type="button" disabled={!team || bezig} onClick={() => void post({ fase_actie: 'klaar', fase_id: f.id, klaar: !f.klaar_op })}
                  className={`h-6 w-6 shrink-0 rounded-full border flex items-center justify-center text-[11px] ${f.klaar_op ? 'bg-green-600 border-green-600 text-white' : 'border-gray-300 text-gray-500'} ${team ? 'hover:border-gray-900' : 'cursor-default'}`}
                  title={team ? (f.klaar_op ? 'Terug open' : 'Fase klaar') : undefined}>
                  {f.klaar_op ? <Check className="h-3.5 w-3.5" /> : i + 1}
                </button>
                <span className={`flex-1 min-w-0 truncate ${f.klaar_op ? 'text-gray-500 line-through' : ''}`}>{f.naam}</span>
                {t.length > 0 && <span className="text-xs text-gray-500">{klaarTaken}/{t.length} taken</span>}
                {f.deadline && <span className={`text-xs ${teLaat ? 'text-red-600 font-medium' : 'text-gray-500'}`}>{datumKort(f.deadline)}</span>}
                {team && <button type="button" className="p-1 text-gray-300 hover:text-red-600" title="Fase weghalen" disabled={bezig} onClick={async () => { if ((await zekerWeten(`Fase "${f.naam}" weghalen? De taken blijven.`))) void post({ fase_actie: 'verwijder', fase_id: f.id }) }}><Trash2 className="h-3.5 w-3.5" /></button>}
              </li>
            )
          })}
        </ol>
      )}
      {team && (
        <div className="flex gap-2">
          <input className="input-base !py-1.5 text-sm flex-1" placeholder="Nieuwe fase, bv. Concept, Uitwerking, Oplevering" value={nieuw.naam} maxLength={120} onChange={(e) => setNieuw({ ...nieuw, naam: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' && nieuw.naam.trim().length >= 2) void voegToe() }} />
          <input type="date" className="input-base !py-1.5 text-sm w-40" value={nieuw.deadline} onChange={(e) => setNieuw({ ...nieuw, deadline: e.target.value })} aria-label="Deadline van de fase" />
          <button type="button" className="btn-secondary !py-1.5 text-sm" disabled={bezig || nieuw.naam.trim().length < 2} onClick={() => void voegToe()}><Plus className="h-4 w-4" /></button>
        </div>
      )}
    </div>
  )
}

// ── Uren ─────────────────────────────────────────────────────────────────────

/**
 * Uren: de medewerker noteert zelf (datum, hoe lang, wat), het team ziet het
 * totaal per persoon tegenover de schatting en kan een foute regel weghalen.
 */
export function Uren({ woId, api, uren, taken, mensen, team, ikId, magNoteren, magWeghalen = true, geschat, onVeranderd }: {
  woId: string; api: Api; uren: Uur[]; taken: Taak[]; mensen: Mens[]; team: boolean; ikId?: string; magNoteren: boolean; magWeghalen?: boolean; geschat: number | null; onVeranderd: () => void
}) {
  const [datum, setDatum] = useState(vandaagIso())
  const [tijd, setTijd] = useState('')
  const [wat, setWat] = useState('')
  const [taak, setTaak] = useState('')
  const [bezig, setBezig] = useState(false)
  const totaal = uren.reduce((s, u) => s + u.minuten, 0)
  const perPersoon = useMemo(() => {
    const m = new Map<string, number>()
    for (const u of uren) m.set(u.personeel_id, (m.get(u.personeel_id) ?? 0) + u.minuten)
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }, [uren])
  const mensVan = new Map(mensen.map((m) => [m.id, m]))
  const voorbeeld = leesDuur(tijd)

  const noteer = useEenTegelijk(async () => {
    setBezig(true)
    try {
      await api.post({ actie: 'uren', id: woId, uren_actie: 'noteer', datum, duur: tijd, wat, taak_id: taak || null })
      setTijd(''); setWat(''); setTaak('')
      toast.success('Uren genoteerd.')
      onVeranderd()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') } finally { setBezig(false) }
  })
  const weg = async (u: Uur) => {
    if (!(await zekerWeten('Deze uren weghalen?'))) return
    try { await api.post({ actie: 'uren', id: woId, uren_actie: 'verwijder', uur_id: u.id }); onVeranderd() } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-baseline gap-2 flex-wrap">
        <span className="text-2xl font-semibold">{duur(totaal) === '0 min' ? '0u' : duur(totaal)}</span>
        {geschat !== null && <span className={`text-sm ${totaal / 60 > geschat ? 'text-red-600 font-medium' : 'text-gray-500'}`}>van {String(geschat).replace('.', ',')}u geschat</span>}
      </div>
      {team && perPersoon.length > 1 && (
        <ul className="flex flex-wrap gap-3 text-xs text-gray-600">
          {perPersoon.map(([pid, min]) => <li key={pid} className="inline-flex items-center gap-1.5"><Gezicht mens={mensVan.get(pid)} maat={18} />{duur(min)}</li>)}
        </ul>
      )}
      {magNoteren && (
        <div className="rounded-xl border border-gray-200 p-3 space-y-2">
          <div className="grid grid-cols-[1fr_110px] gap-2">
            <input type="date" className="input-base !py-1.5 text-sm" value={datum} max={vandaagIso()} onChange={(e) => setDatum(e.target.value)} />
            <input className="input-base !py-1.5 text-sm" placeholder="1u30" value={tijd} onChange={(e) => setTijd(e.target.value)} aria-label="Hoe lang" />
          </div>
          <input className="input-base !py-1.5 text-sm" placeholder="Wat deed je?" value={wat} maxLength={1000} onChange={(e) => setWat(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && voorbeeld && wat.trim().length >= 3) void noteer() }} />
          {taken.length > 0 && (
            <select className="input-base !py-1.5 text-sm" value={taak} onChange={(e) => setTaak(e.target.value)}>
              <option value="">Geen specifieke taak</option>
              {taken.filter((t) => team || !t.personeel_id || t.personeel_id === ikId).map((t) => <option key={t.id} value={t.id}>{t.titel}</option>)}
            </select>
          )}
          <div className="flex items-center gap-2">
            <span className="text-xs text-gray-500 flex-1">{tijd ? (voorbeeld ? `= ${duur(voorbeeld)}` : 'Typ bv. 2, 1,5 of 1u30') : ''}</span>
            <button type="button" className="btn-primary !py-1.5 text-sm" disabled={bezig || !voorbeeld || wat.trim().length < 3} onClick={noteer}>{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Clock className="h-4 w-4" />}Noteren</button>
          </div>
        </div>
      )}
      {uren.length === 0 ? <p className="text-sm text-gray-400">Nog geen uren.</p> : (
        <ul className="divide-y divide-gray-100">
          {uren.slice(0, 50).map((u) => (
            <li key={u.id} className="py-1.5 flex items-start gap-2 text-sm">
              {team && <Gezicht mens={mensVan.get(u.personeel_id)} maat={20} />}
              <div className="flex-1 min-w-0">
                <span className="font-medium">{duur(u.minuten)}</span> <span className="text-gray-600">{u.wat}</span>
                <div className="text-[11px] text-gray-400">{datumKort(u.datum)}{u.taak_id ? ` · ${taken.find((t) => t.id === u.taak_id)?.titel ?? ''}` : ''}</div>
              </div>
              {(team || (u.personeel_id === ikId && magWeghalen)) && <button type="button" className="p-1 text-gray-300 hover:text-red-600" title="Weghalen" onClick={() => void weg(u)}><Trash2 className="h-3.5 w-3.5" /></button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// ── Tijdlijn en berichten ────────────────────────────────────────────────────

/** Berichten tussen team en medewerker, met daartussen wat er gebeurde. Het team kan ook een interne notitie zetten. */
export function Tijdlijn({ woId, api, events, team, onVeranderd }: { woId: string; api: Api; events: Gebeurtenis[]; team: boolean; onVeranderd: () => void }) {
  const [tekst, setTekst] = useState('')
  const [intern, setIntern] = useState(false)
  const [bezig, setBezig] = useState(false)
  const [alles, setAlles] = useState(false)
  const zichtbaar = alles ? events : events.filter((e) => e.soort === 'bericht' || e.soort === 'intern' || ['aangeboden', 'geaccepteerd', 'geweigerd', 'opgeleverd', 'afgerond', 'terug', 'project', 'update', 'feedback', 'link'].includes(e.soort))
  const stuur = useEenTegelijk(async () => {
    setBezig(true)
    try { await api.post({ actie: 'bericht', id: woId, tekst, intern }); setTekst(''); onVeranderd() } catch (e) { toast.error(e instanceof Error ? e.message : 'Versturen mislukt') } finally { setBezig(false) }
  })
  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <textarea className="input-base min-h-[70px] text-sm" placeholder={team ? 'Bericht aan de medewerker…' : 'Vraag of bericht aan het team…'} value={tekst} maxLength={4000} onChange={(e) => setTekst(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && tekst.trim()) void stuur() }} />
        <div className="flex items-center gap-2">
          {team && <label className="text-xs text-gray-600 inline-flex items-center gap-1.5"><input type="checkbox" checked={intern} onChange={(e) => setIntern(e.target.checked)} /><Lock className="h-3 w-3" />Enkel intern (de medewerker ziet dit niet)</label>}
          <span className="flex-1" />
          <button type="button" className="btn-primary !py-1.5 text-sm" disabled={bezig || !tekst.trim()} onClick={stuur}>{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}{intern ? 'Notitie' : 'Versturen'}</button>
        </div>
      </div>
      <ul className="space-y-2">
        {zichtbaar.map((e) => {
          const bericht = e.soort === 'bericht' || e.soort === 'intern'
          return (
            <li key={e.id} className={bericht ? `rounded-xl px-3 py-2 text-sm ${e.soort === 'intern' ? 'bg-amber-50 border border-amber-100' : e.van === 'medewerker' ? 'bg-blue-50/70' : 'bg-gray-50'}` : 'text-xs text-gray-500 flex gap-1.5 px-1'}>
              {bericht ? (
                <>
                  <div className="flex items-center gap-1.5 text-[11px] text-gray-500 mb-0.5">
                    {e.soort === 'intern' ? <Lock className="h-3 w-3" /> : <MessageSquare className="h-3 w-3" />}
                    <span className="font-medium text-gray-700">{e.door_naam ?? (e.van === 'team' ? 'Team' : 'Medewerker')}</span> · {datumUur(e.created_at)}{e.soort === 'intern' ? ' · intern' : ''}
                  </div>
                  <div className="whitespace-pre-wrap">{e.tekst}</div>
                </>
              ) : (<><span>{datumUur(e.created_at)}</span><span>·</span><span>{e.tekst}</span></>)}
            </li>
          )
        })}
        {!zichtbaar.length && <li className="text-sm text-gray-400">Nog niets.</li>}
      </ul>
      {events.length > zichtbaar.length && <button type="button" className="text-xs text-gray-500 hover:text-black" onClick={() => setAlles(true)}>Alles tonen ({events.length})</button>}
    </div>
  )
}
