'use client'

import { zekerWeten } from '@/lib/bevestig'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useConcept } from '@/lib/concept-tekst'
import {
  ArrowDownLeft, ArrowRightLeft, ArrowUpRight, BellRing, Briefcase, CalendarCheck, Check, CheckCircle2, ChevronDown, ExternalLink, FileSignature,
  FileText, Info, ListTodo, Loader2, Lock, MessageSquare, PenLine, Plus, Receipt, RotateCcw, Send, Trash2,
} from 'lucide-react'
import { NieuweTaak } from '@/components/admin/clickup-taken'
import { DicteerKnop } from '@/components/admin/dicteer-knop'
import { PersoonFoto } from '@/components/admin/persoon-foto'
import { LaadFout } from '@/components/ui/laad-fout'
import { deadlineTekst, taakIsAf } from '@/lib/sales/lead-taken'
import { bouwActiviteit, relatief, volledig, type ActiviteitItem, type ActiviteitSoort } from '@/lib/opdrachten-activiteit'
import type { Gebeurtenis } from '@/lib/mail-opvolging/regels'
import type { Notitie } from './types'
import { useEenTegelijk } from '@/lib/een-tegelijk'
import { PaginaLink } from '@/components/admin/mijn-modules'

/**
 * Bovenaan het kaartvenster van de Pipeline (2 dec 2026): **Taken** (open
 * taken met deadline en wie, afvinken, toevoegen) en **Activiteit** (één
 * tijdlijn met notities, fases, offerte, contract, mails en taken, nieuwste
 * eerst, met de notitie en Opvolgen bovenaan). Alles via de bestaande routes
 * van de kaart (`/api/admin/opdrachten/<id>/taken` en `/notities`).
 */

export type KaartTaak = {
  id: string; omschrijving: string; notitie: string | null; deadline: string | null; merk: string
  clickup_assignee_naam: string | null; clickup_url: string | null; clickup_status_type: string | null
  sync_status: 'wacht' | 'ok' | 'fout'; sync_fout: string | null; created_at: string; created_by_email: string | null
  afgerond_op?: string | null; persoon_id?: string | null
}
type Lid = { id: string; naam: string }

const vandaag = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
const dagKort = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('nl-BE', { weekday: 'short', day: 'numeric', month: 'short' })

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { cache: 'no-store', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || 'Er ging iets mis')
  return j as T
}

/** De taken van de kaart: één keer geladen, gedeeld door Taken en Activiteit. */
export function useKaartTaken(opdrachtId: string | null) {
  const [taken, setTaken] = useState<KaartTaak[] | null>(null)
  const [statusFout, setStatusFout] = useState<string | null>(null)
  // Niet te laden: dat staat er dan, nooit "Geen open taken". Wat er al stond, blijft staan.
  const [mislukt, setMislukt] = useState(false)
  const laad = useCallback(async () => {
    if (!opdrachtId) return
    try {
      const j = await api<{ taken: KaartTaak[]; statusFout: string | null }>(`/api/admin/opdrachten/${opdrachtId}/taken`)
      setTaken(j.taken ?? []); setStatusFout(j.statusFout); setMislukt(false)
    } catch { setMislukt(true) }
  }, [opdrachtId])
  useEffect(() => { void laad() }, [laad])
  return { taken, setTaken, statusFout, mislukt, laad }
}

/** Open taken eerst op deadline (te laat bovenaan, zonder deadline achteraan). */
const opDeadline = (a: KaartTaak, b: KaartTaak) => (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999') || a.created_at.localeCompare(b.created_at)

export function KaartTaken({ opdrachtId, taken, setTaken, statusFout, mislukt, laad, merk, klant, context, onGewijzigd }: {
  opdrachtId: string
  taken: KaartTaak[] | null
  setTaken: React.Dispatch<React.SetStateAction<KaartTaak[] | null>>
  statusFout: string | null
  mislukt: boolean
  laad: () => Promise<void>
  merk: string
  klant: string | null
  context: string | null
  /** Na toevoegen, afvinken of een andere persoon (bord en tijdlijn verversen). */
  onGewijzigd?: () => void
}) {
  const basis = `/api/admin/opdrachten/${opdrachtId}/taken`
  const [nieuw, setNieuw] = useState(false)
  const [bezig, setBezig] = useState<string | null>(null)
  const [toonAf, setToonAf] = useState(false)
  const [wijzig, setWijzig] = useState<string | null>(null)
  const [leden, setLeden] = useState<Lid[] | null>(null)

  const open = useMemo(() => (taken ?? []).filter((t) => !taakIsAf(t)).sort(opDeadline), [taken])
  const af = useMemo(() => (taken ?? []).filter((t) => taakIsAf(t)).sort((a, b) => (b.afgerond_op ?? '').localeCompare(a.afgerond_op ?? '')), [taken])
  const vervang = (t: KaartTaak) => setTaken((l) => (l ?? []).map((x) => (x.id === t.id ? { ...x, ...t } : x)))

  const heropen = async (t: KaartTaak) => {
    setBezig(t.id)
    try {
      const j = await api<{ taak: KaartTaak }>(basis, { method: 'PATCH', body: JSON.stringify({ taak_id: t.id, actie: 'heropenen' }) })
      vervang(j.taak); toast.success('Taak staat terug open.'); onGewijzigd?.()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Terugzetten mislukt') } finally { setBezig(null) }
  }
  const afvinken = async (t: KaartTaak) => {
    setBezig(t.id)
    const oud = { ...t }
    vervang({ ...t, afgerond_op: new Date().toISOString(), clickup_status_type: 'closed' })
    try {
      const j = await api<{ taak: KaartTaak }>(basis, { method: 'PATCH', body: JSON.stringify({ taak_id: t.id, actie: 'afvinken' }) })
      vervang(j.taak)
      toast.success('Taak afgevinkt.', { action: { label: 'Ongedaan maken', onClick: () => { void heropen(j.taak) } } })
      onGewijzigd?.()
    } catch (e) { vervang(oud); toast.error(e instanceof Error ? e.message : 'Afvinken mislukt') } finally { setBezig(null) }
  }
  const opnieuw = async (t: KaartTaak) => {
    setBezig(t.id)
    try {
      const j = await api<{ taak: KaartTaak }>(basis, { method: 'PATCH', body: JSON.stringify({ taak_id: t.id, actie: 'opnieuw' }) })
      vervang(j.taak)
      if (j.taak.sync_status === 'ok') toast.success('Taak staat nu in de agenda.'); else toast.error(j.taak.sync_fout ?? 'Nog steeds niet gelukt.')
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') } finally { setBezig(null) }
  }
  // Wie: de personen pas laden als iemand erop klikt.
  const openWijzig = async (t: KaartTaak) => {
    setWijzig(t.id)
    if (!leden) {
      try { setLeden((await api<{ leden: Lid[] }>(`${basis}?opties=1`)).leden ?? []) } catch (e) { toast.error(e instanceof Error ? e.message : 'De personen konden niet geladen worden'); setWijzig(null) }
    }
  }
  const zetWie = async (t: KaartTaak, lid: string) => {
    if (!lid || lid === t.persoon_id) { setWijzig(null); return }
    setBezig(t.id)
    try {
      const j = await api<{ taak: KaartTaak }>(basis, { method: 'PATCH', body: JSON.stringify({ taak_id: t.id, actie: 'verantwoordelijke', assignee_id: lid }) })
      vervang(j.taak); setWijzig(null)
      toast.success(`${j.taak.clickup_assignee_naam ?? 'Die persoon'} staat nu op de taak.`); onGewijzigd?.()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') } finally { setBezig(null) }
  }

  const dag = vandaag()
  return (
    <section className="px-5 py-4 border-b border-gray-100">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold flex items-center gap-2"><ListTodo className="h-4 w-4" />Taken{open.length > 0 && <span className="text-xs font-normal text-gray-500">{open.length} open</span>}</p>
        {!nieuw && <button type="button" onClick={() => setNieuw(true)} className="btn-secondary text-xs px-3 py-1.5"><Plus className="h-3.5 w-3.5" />Taak toevoegen</button>}
      </div>
      {nieuw && (
        <div className="mt-3">
          <NieuweTaak basis={basis} waarbij="opdracht" standaardMerk={merk} klant={klant} context={context}
            onSluit={() => setNieuw(false)} onKlaar={() => { setNieuw(false); void laad(); onGewijzigd?.() }} />
        </div>
      )}
      {statusFout && <p className="mt-2 text-[11px] text-amber-700">{statusFout}</p>}
      {mislukt && <LaadFout klein tekst="De taken konden niet geladen worden." opnieuw={laad} />}
      {taken === null ? (
        !mislukt && <div className="py-3 text-center text-gray-300"><Loader2 className="h-4 w-4 animate-spin mx-auto" /></div>
      ) : open.length === 0 ? (
        !nieuw && <p className="mt-2 text-xs text-gray-500">Geen open taken.</p>
      ) : (
        <ul className="mt-2 divide-y divide-gray-100">
          {open.map((t) => {
            const d = t.deadline ? deadlineTekst(t.deadline, dag) : null
            return (
              <li key={t.id} className="flex items-start gap-2.5 py-2">
                <button type="button" onClick={() => afvinken(t)} disabled={bezig === t.id} aria-label={`${t.omschrijving} afvinken`} title="Afvinken"
                  className="group mt-0.5 h-5 w-5 shrink-0 rounded-full border-2 border-gray-300 hover:border-gray-900 flex items-center justify-center transition-colors">
                  {bezig === t.id ? <Loader2 className="h-3 w-3 animate-spin text-gray-400" /> : <Check className="h-3 w-3 text-gray-900 opacity-0 group-hover:opacity-100" />}
                </button>
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-gray-900 break-words">{t.omschrijving}</p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-gray-500">
                    {d && t.deadline && (
                      <span className={d.telaat ? 'text-red-700 font-semibold' : d.vandaag ? 'text-amber-700 font-semibold' : ''} title={`Deadline ${dagKort(t.deadline)}`}>
                        {dagKort(t.deadline)} · {d.tekst}
                      </span>
                    )}
                    {wijzig === t.id ? (
                      <span className="inline-flex items-center gap-1.5">
                        <select autoFocus className="input-base !py-1 text-xs max-w-[14rem]" aria-label="Wie doet het" disabled={!leden || bezig === t.id}
                          defaultValue={t.persoon_id ?? ''} onChange={(e) => zetWie(t, e.target.value)}>
                          <option value="">{leden ? 'Kies…' : 'Laden…'}</option>
                          {leden?.map((m) => <option key={m.id} value={m.id}>{m.naam}</option>)}
                        </select>
                        <button type="button" onClick={() => setWijzig(null)} className="underline">Annuleer</button>
                      </span>
                    ) : (
                      <button type="button" onClick={() => openWijzig(t)} title="Iemand anders aanduiden" className="inline-flex items-center gap-1 hover:text-black">
                        {t.clickup_assignee_naam ? <><PersoonFoto naam={t.clickup_assignee_naam.split(',')[0]} maat={16} />{t.clickup_assignee_naam}</> : 'Nog niemand'}
                      </button>
                    )}
                    {t.clickup_url && t.sync_status === 'ok' && <PaginaLink knop href={t.clickup_url} className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-black">Agenda<ExternalLink className="h-3 w-3" /></PaginaLink>}
                  </div>
                  {t.notitie && <p className="mt-1 text-[12px] text-gray-600 whitespace-pre-line break-words line-clamp-3">{t.notitie}</p>}
                  {t.sync_status === 'fout' && (
                    <p className="mt-1 text-[11px] text-red-700">Niet in de agenda gezet{t.sync_fout ? ` (${t.sync_fout})` : ''}. <button type="button" onClick={() => opnieuw(t)} className="underline">Opnieuw</button></p>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {af.length > 0 && (
        <div className="mt-1">
          <button type="button" onClick={() => setToonAf((x) => !x)} aria-expanded={toonAf} className="text-xs text-gray-500 hover:text-black inline-flex items-center gap-1">
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${toonAf ? 'rotate-180' : ''}`} />Afgevinkt ({af.length})
          </button>
          {toonAf && (
            <ul className="mt-1.5 space-y-1">
              {af.map((t) => (
                <li key={t.id} className="flex items-center gap-2 text-xs text-gray-500">
                  <CheckCircle2 className="h-3.5 w-3.5 text-green-700 shrink-0" />
                  <span className="line-through min-w-0 flex-1 truncate">{t.omschrijving}</span>
                  {t.afgerond_op && <span className="shrink-0" title={volledig(t.afgerond_op)}>{relatief(t.afgerond_op)}</span>}
                  <button type="button" onClick={() => heropen(t)} disabled={bezig === t.id} className="shrink-0 inline-flex items-center gap-1 underline hover:text-black">
                    {bezig === t.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <RotateCcw className="h-3 w-3" />}Terug open
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}

const ICOON: Record<ActiviteitSoort, React.ElementType> = {
  notitie: MessageSquare, fase: ArrowRightLeft, offerte: FileText, contract: FileSignature, mail: ArrowUpRight, mail_in: ArrowDownLeft,
  meeting: CalendarCheck, taak: ListTodo, taak_af: CheckCircle2, voorstel: PenLine, factuur: Receipt, werk: Briefcase, systeem: Info,
}
const STAP = 40

export function KaartActiviteit({ opdrachtId, ik, taken, gebeurtenissen, versie = 0, merk, klant, context, onTaak }: {
  opdrachtId: string
  ik: string | null
  taken: KaartTaak[] | null
  gebeurtenissen: Gebeurtenis[]
  /** Hoger = opnieuw laden (bv. na een opvolgmail of een nieuwe taak). */
  versie?: number
  merk: string
  klant: string | null
  context: string | null
  /** Na een opvolgtaak vanuit de notitie. */
  onTaak?: () => void
}) {
  const [lijst, setLijst] = useState<Notitie[] | null>(null)
  const [mislukt, setMislukt] = useState(false)
  const [tekst, setTekst] = useConcept(`opdracht:${opdrachtId}`)
  // "Opvolgen": de notitie plaatsen en meteen een opvolgtaak (wat, wanneer, wie) met de notitie erbij.
  const [opvolgen, setOpvolgen] = useState<{ notitie: string } | null>(null)
  const [bezig, setBezig] = useState(false)
  const [enkelNotities, setEnkelNotities] = useState(false)
  const [aantal, setAantal] = useState(STAP)

  const laad = useCallback(async () => {
    try {
      const j = await api<{ notities: Notitie[] }>(`/api/admin/opdrachten/${opdrachtId}/notities`)
      setLijst(j.notities ?? []); setMislukt(false)
    } catch { setMislukt(true) }
  }, [opdrachtId])
  useEffect(() => { void laad() }, [laad, versie])

  const plaats = useEenTegelijk(async (metOpvolgen = false) => {
    const t = tekst.trim()
    if (!t) { if (metOpvolgen) setOpvolgen({ notitie: '' }); return }
    setBezig(true)
    try {
      const j = await api<{ notitie: Notitie }>(`/api/admin/opdrachten/${opdrachtId}/notities`, { method: 'POST', body: JSON.stringify({ tekst: t }) })
      setLijst((p) => [j.notitie, ...(p ?? [])])
      setTekst('')
      if (metOpvolgen) setOpvolgen({ notitie: t })
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Plaatsen mislukt') } finally { setBezig(false) }
  })
  const weg = async (id: string) => {
    if (!(await zekerWeten('Deze notitie verwijderen?'))) return
    try {
      await api(`/api/admin/opdrachten/${opdrachtId}/notities?notitie=${id}`, { method: 'DELETE' })
      setLijst((p) => (p ?? []).filter((x) => x.id !== id))
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Verwijderen mislukt') }
  }

  const items = useMemo(() => bouwActiviteit({ notities: lijst ?? [], taken: taken ?? [], gebeurtenissen }), [lijst, taken, gebeurtenissen])
  const zichtbaar = enkelNotities ? items.filter((i) => i.mens) : items
  const filter = (aan: boolean) => `text-xs px-2.5 py-1 rounded-full border transition-colors ${aan ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-700 border-gray-200 hover:border-gray-400'}`

  return (
    <section className="px-5 py-4 border-b border-gray-100">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold flex items-center gap-2">
          <MessageSquare className="h-4 w-4" />Activiteit
          <span className="text-[11px] font-normal text-gray-500 flex items-center gap-1"><Lock className="h-3 w-3" />enkel intern</span>
        </p>
        <div className="flex gap-1" role="group" aria-label="Wat tonen">
          <button type="button" onClick={() => setEnkelNotities(false)} aria-pressed={!enkelNotities} className={filter(!enkelNotities)}>Alles</button>
          <button type="button" onClick={() => setEnkelNotities(true)} aria-pressed={enkelNotities} className={filter(enkelNotities)}>Notities</button>
        </div>
      </div>

      <div className="mt-3 rounded-xl border border-gray-200 bg-white focus-within:ring-2 focus-within:ring-gray-900/15">
        <textarea rows={2} className="w-full px-3 pt-2.5 text-sm outline-none resize-none rounded-t-xl bg-transparent" value={tekst} onChange={(e) => setTekst(e.target.value)} maxLength={4000}
          onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); void plaats() } }}
          placeholder="Schrijf of spreek een notitie in voor het team (Cmd/Ctrl+Enter)" aria-label="Nieuwe notitie" />
        <div className="flex items-center justify-between gap-2 px-2 pb-2">
          <DicteerKnop zet={setTekst} context={context} />
          <span className="flex items-center gap-1.5 shrink-0">
            <button type="button" onClick={() => plaats(true)} disabled={bezig} className="btn-secondary text-xs px-3 py-1.5" title="Notitie plaatsen en meteen zeggen wie het wanneer opvolgt">
              <BellRing className="h-3.5 w-3.5" />Opvolgen
            </button>
            <button type="button" onClick={() => plaats()} disabled={bezig || !tekst.trim()} className="btn-primary text-xs px-3 py-1.5">
              {bezig ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}Plaatsen
            </button>
          </span>
        </div>
      </div>
      {opvolgen && (
        <div className="mt-2">
          <NieuweTaak basis={`/api/admin/opdrachten/${opdrachtId}/taken`} waarbij="opdracht" standaardMerk={merk} klant={klant} context={context}
            voorstellen={['Opvolgen', 'Bellen', 'Mail sturen', 'Offerte opmaken', 'Meeting inplannen']} standaardNotitie={opvolgen.notitie}
            onSluit={() => setOpvolgen(null)} onKlaar={() => { setOpvolgen(null); void laad(); onTaak?.() }} />
        </div>
      )}

      {mislukt && <LaadFout klein tekst="De activiteit kon niet geladen worden." opnieuw={laad} />}
      {lijst === null ? (
        !mislukt && <div className="py-6 text-center text-gray-300"><Loader2 className="h-4 w-4 animate-spin mx-auto" /></div>
      ) : zichtbaar.length === 0 ? (
        <p className="py-5 text-center text-xs text-gray-500">{enkelNotities ? 'Nog geen notities.' : 'Nog niets gebeurd op deze kaart.'}</p>
      ) : (
        <ol className="mt-4 space-y-3">
          {zichtbaar.slice(0, aantal).map((i) => <Regel key={i.sleutel} i={i} ik={ik} onWeg={weg} />)}
        </ol>
      )}
      {zichtbaar.length > aantal && (
        <button type="button" onClick={() => setAantal((n) => n + STAP)} className="mt-3 text-xs text-gray-600 underline hover:text-black">Meer tonen ({zichtbaar.length - aantal})</button>
      )}
    </section>
  )
}

function Tijd({ op }: { op: string }) {
  return <time dateTime={op} title={volledig(op)} className="shrink-0 tabular-nums">{relatief(op)}</time>
}

function Regel({ i, ik, onWeg }: { i: ActiviteitItem; ik: string | null; onWeg: (id: string) => void }) {
  if (i.mens) {
    const naam = i.wie ? (i.wie.includes('@') ? i.wie.split('@')[0] : i.wie) : 'Team'
    return (
      <li className="flex gap-2.5">
        <span className="mt-0.5"><PersoonFoto naam={naam} maat={28} /></span>
        <div className="min-w-0 flex-1 rounded-xl bg-gray-50 border border-gray-100 px-3 py-2.5">
          <div className="flex items-center justify-between gap-2 text-[11px] text-gray-500">
            <span className="font-semibold text-gray-900 truncate">{naam}</span>
            <span className="flex items-center gap-2">
              <Tijd op={i.op} />
              {ik && i.notitieId && i.auteurUserId === ik && (
                <button type="button" onClick={() => onWeg(i.notitieId!)} className="text-gray-400 hover:text-red-600" aria-label="Notitie verwijderen" title="Verwijderen"><Trash2 className="h-3.5 w-3.5" /></button>
              )}
            </span>
          </div>
          <p className="mt-1 text-sm text-gray-800 whitespace-pre-line break-words">{i.tekst}</p>
        </div>
      </li>
    )
  }
  const I = ICOON[i.soort]
  return (
    <li className="flex gap-2.5 text-[12.5px] text-gray-600">
      <span className={`mt-px h-7 w-7 shrink-0 rounded-full flex items-center justify-center ${i.soort === 'taak_af' ? 'bg-green-50 text-green-700' : i.soort === 'mail_in' ? 'bg-blue-50 text-blue-700' : 'bg-gray-100 text-gray-500'}`}>
        <I className="h-3.5 w-3.5" />
      </span>
      <div className="min-w-0 flex-1 pt-1">
        <div className="flex items-start justify-between gap-2">
          <p className="min-w-0 break-words">{i.tekst}{i.wie && <span className="text-gray-400"> · {i.wie.includes('@') ? i.wie.split('@')[0] : i.wie}</span>}</p>
          <span className="text-[11px] text-gray-400"><Tijd op={i.op} /></span>
        </div>
        {i.detail && <p className="mt-0.5 text-[12px] text-gray-500 line-clamp-2 break-words">{i.detail}</p>}
      </div>
    </li>
  )
}
