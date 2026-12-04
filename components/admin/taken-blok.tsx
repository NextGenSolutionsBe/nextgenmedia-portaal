'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { ListTodo, Plus, Loader2, Check, ExternalLink, X, RotateCcw, AlertTriangle, PenLine, ChevronDown, ChevronUp } from 'lucide-react'
import { isVoor, type TeTekenenItem } from '@/lib/te-tekenen'
import { deadlineTekst } from '@/lib/sales/lead-taken'
import { MERK_STIJL } from '@/lib/merk-mail'
import { MailTaken } from '@/components/admin/mail-taken'
import { MAIL_TAKEN_AAN } from '@/lib/mail-opvolging/taken'
import { PersoonKnop, PersoonFoto } from '@/components/admin/persoon-foto'

type Taak = {
  id: string; soort: 'team' | 'opdracht'; omschrijving: string; notitie: string | null; deadline: string | null; merk: string
  persoon_id?: string | null
  clickup_assignee_id: number | null; clickup_assignee_naam: string | null; clickup_url: string | null; clickup_status: string | null
  sync_status: 'wacht' | 'ok' | 'fout'; sync_fout: string | null; klant_naam?: string | null; created_by_email: string | null
  project: { id: string; titel: string; klant: string | null } | null
}
// Personen uit de agenda van de app (iedereen met een account, ook medewerkers en studenten).
type Lid = { id: string; naam: string; email: string }
type Opties = { ingesteld: boolean; leden: Lid[]; lijsten: { merk: string; naam: string; ok: boolean; probleem: string | null }[]; ik: string | null }

/** Staat deze persoon op de taak? Eerst op de persoon uit de agenda, anders op de naam (een taak kan meerdere mensen hebben). */
function taakVan(t: Taak, l: Lid | undefined): boolean {
  if (!l) return false
  if (t.persoon_id && t.persoon_id === l.id) return true
  const namen = (t.clickup_assignee_naam ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)
  return namen.includes(l.naam.trim().toLowerCase())
}

const vandaag = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
const plusDagen = (n: number) => { const d = new Date(`${vandaag()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const voornaam = (n: string | null | undefined) => (n ?? '').trim().split(/\s+/)[0] || '—'
const MERKEN = [
  { key: 'nextgenmedia', label: 'NextGenMedia', kleur: MERK_STIJL.nextgenmedia.kleur, tekst: MERK_STIJL.nextgenmedia.opKleur },
  { key: 'nextgensolutions', label: 'NextGenSolutions', kleur: MERK_STIJL.nextgensolutions.kleur, tekst: MERK_STIJL.nextgensolutions.opKleur },
] as const

async function api<T>(init?: RequestInit, qs = ''): Promise<T> {
  const r = await fetch(`/api/admin/taken${qs}`, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || 'Er ging iets mis')
  return j as T
}

/**
 * Taken in het Command Center: wie moet wat doen, en een taak toewijzen in een
 * paar klikken. Alles staat ook in ClickUp (lijst van NextGenMedia of
 * NextGenSolutions), toegewezen aan de gekozen persoon. Afvinken sluit de taak
 * in ClickUp.
 */
export function TakenBlok() {
  const [taken, setTaken] = useState<Taak[] | null>(null)
  // Nog te tekenen (regels, vesting, uitgaven, tegentekenen): afgeleid, verdwijnt vanzelf na het tekenen.
  const [teTekenen, setTeTekenen] = useState<TeTekenenItem[]>([])
  const [statusFout, setStatusFout] = useState<string | null>(null)
  const [opties, setOpties] = useState<Opties | null>(null)
  // Standaard enkel jouw taken; Iedereen of een collega via het uitklapmenu.
  const [wie, setWie] = useState<string | 'mij' | null>('mij')
  const [menuOpen, setMenuOpen] = useState(false)
  const [optiesKlaar, setOptiesKlaar] = useState(false)
  const [nieuw, setNieuw] = useState(false)
  const [bezig, setBezig] = useState<string | null>(null)

  // Elke nieuwe lezing krijgt een nummer: een trager antwoord van de achtergrondronde
  // mag nooit over een nieuwere stand heen schrijven (bv. net afgevinkt).
  const lezing = useRef(0)
  type Antwoord = { taken: Taak[]; statusFout: string | null; teTekenen?: TeTekenenItem[]; teVerversen?: number }
  // Eerst meteen de laatst gekende stand, daarna op de achtergrond de taken
  // waarvan de stand al wat ouder is opnieuw in ClickUp nakijken.
  const vernieuw = useCallback(async (nr: number) => {
    for (let ronde = 0; ronde < 3; ronde++) {
      let j: Antwoord
      try { j = await api<Antwoord>(undefined, '?vernieuw=1') } catch { return }
      if (lezing.current !== nr) return
      setTaken(j.taken); setStatusFout(j.statusFout); setTeTekenen(j.teTekenen ?? [])
      if (!j.teVerversen) return
    }
  }, [])
  const laad = useCallback(async () => {
    const nr = ++lezing.current
    try {
      const j = await api<Antwoord>()
      if (lezing.current !== nr) return
      setTaken(j.taken); setStatusFout(j.statusFout); setTeTekenen(j.teTekenen ?? [])
      if (j.teVerversen) void vernieuw(nr)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Taken laden mislukt'); setTaken([]) }
  }, [vernieuw])
  useEffect(() => { void laad() }, [laad])
  useEffect(() => { api<Opties>(undefined, '?opties=1').then(setOpties).catch(() => setOpties(null)).finally(() => setOptiesKlaar(true)) }, [])

  const leden = useMemo(() => opties?.leden ?? [], [opties])
  const ik = opties?.ik ?? null
  // Wie we niet als persoon kennen, ziet iedereen; tot we het weten, wachten we even (geen flikkering).
  const filter: string | null = wie === 'mij' ? (optiesKlaar && !ik ? null : ik) : wie
  const wacht = wie === 'mij' && !optiesKlaar
  const gekozen = filter ? leden.find((l) => l.id === filter) : undefined
  const zichtbaar = useMemo(() => (wacht ? [] : (taken ?? []).filter((t) => filter === null || taakVan(t, gekozen))), [taken, filter, gekozen, wacht])
  const zichtbaarTekenen = useMemo(() => (wacht ? [] : teTekenen.filter((t) => filter === null || isVoor(t, gekozen?.naam ?? null))), [teTekenen, filter, gekozen, wacht])
  // Iedereen in het menu: zaakvoerders eerst, dan de rest op naam; met het aantal open taken erbij.
  const menu = useMemo(() => {
    const VOORAAN = ['bram', 'marco', 'chiara']
    return [...leden].sort((a, b) => {
      const ia = VOORAAN.indexOf(voornaam(a.naam).toLowerCase()), ib = VOORAAN.indexOf(voornaam(b.naam).toLowerCase())
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.naam.localeCompare(b.naam)
    }).map((l) => ({ ...l, aantal: (taken ?? []).filter((t) => taakVan(t, l)).length + teTekenen.filter((t) => isVoor(t, l.naam)).length }))
  }, [leden, taken, teTekenen])
  const anderen = menu.filter((l) => l.id !== ik)
  const filterLabel = filter === null ? 'Iedereen' : filter === ik ? 'Mijn taken' : (gekozen ? gekozen.naam : 'Iemand')
  const totaal = zichtbaar.length + zichtbaarTekenen.length
  const vd = vandaag()

  const af = async (t: Taak) => {
    setBezig(t.id)
    try {
      await api({ method: 'PATCH', body: JSON.stringify({ taak_id: t.id, soort: t.soort, actie: 'af' }) })
      setTaken((l) => (l ?? []).filter((x) => x.id !== t.id))
      toast.success('Afgevinkt, ook in de agenda.')
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Afvinken mislukt') } finally { setBezig(null) }
  }
  const opnieuw = async (t: Taak) => {
    setBezig(t.id)
    try {
      const j = await api<{ taak: Taak }>({ method: 'PATCH', body: JSON.stringify({ taak_id: t.id, soort: t.soort, actie: 'opnieuw' }) })
      setTaken((l) => (l ?? []).map((x) => (x.id === t.id ? { ...x, ...j.taak } : x)))
      if (j.taak.sync_status === 'ok') toast.success('Staat nu in de agenda.'); else toast.error(j.taak.sync_fout ?? 'Nog niet in de agenda')
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') } finally { setBezig(null) }
  }

  const chip = (aan: boolean) => `text-xs px-2.5 py-1 rounded-full border whitespace-nowrap ${aan ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-200 text-gray-600 hover:border-gray-400'}`

  return (
    <section className="card-base !p-4" aria-labelledby="taken-kop">
      <div className="flex items-center gap-2 flex-wrap mb-3">
        <ListTodo className="h-4 w-4 text-gray-500" />
        <h2 id="taken-kop" className="text-sm font-semibold text-gray-900">Taken</h2>
        <span className={`min-w-[1.75rem] text-center rounded-full px-2 py-0.5 text-xs font-bold ${totaal ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-400'}`}>{taken === null || wacht ? '…' : totaal}</span>
        <button type="button" onClick={() => setNieuw(true)} className="btn-primary text-xs h-8 ml-auto"><Plus className="h-3.5 w-3.5" />Taak toewijzen</button>
      </div>

      {/* Wie: standaard jij; via één uitklapmenu iedereen in het team (ook medewerkers en studenten). */}
      <div className="relative mb-2">
        <button type="button" onClick={() => setMenuOpen((o) => !o)} aria-haspopup="listbox" aria-expanded={menuOpen}
          className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-white pl-0.5 pr-2.5 py-0.5 text-xs text-gray-800 hover:border-gray-400">
          {gekozen ? <PersoonFoto naam={gekozen.naam} maat={20} /> : <span className="h-5 w-5 rounded-full bg-gray-100 inline-flex items-center justify-center"><ListTodo className="h-3 w-3 text-gray-500" /></span>}
          <span className="font-medium">{filterLabel}</span>
          <ChevronDown className={`h-3.5 w-3.5 text-gray-500 transition-transform ${menuOpen ? 'rotate-180' : ''}`} />
        </button>
        {menuOpen && (
          <>
            <div className="fixed inset-0 z-30" onClick={() => setMenuOpen(false)} aria-hidden />
            <ul role="listbox" aria-label="Taken van" className="absolute left-0 top-full mt-1 z-40 w-64 max-w-[calc(100vw-3rem)] max-h-80 overflow-y-auto rounded-xl border border-gray-200 bg-white shadow-lg py-1">
              {ik && <li><button type="button" role="option" aria-selected={filter === ik} onClick={() => { setWie('mij'); setMenuOpen(false) }}
                  className={`w-full flex items-center gap-2 px-3 py-2 text-sm text-left hover:bg-gray-50 ${filter === ik ? 'font-semibold text-gray-900' : 'text-gray-700'}`}>
                  <PersoonFoto naam={leden.find((l) => l.id === ik)?.naam ?? 'Ik'} maat={22} /><span className="flex-1 truncate">Mijn taken</span><span className="text-xs text-gray-400 tabular-nums">{menu.find((m) => m.id === ik)?.aantal ?? 0}</span>
                </button></li>}
              <li><button type="button" role="option" aria-selected={filter === null} onClick={() => { setWie(null); setMenuOpen(false) }}
                  className={`w-full flex items-center gap-2 px-3 py-2 text-sm text-left hover:bg-gray-50 ${filter === null ? 'font-semibold text-gray-900' : 'text-gray-700'}`}>
                  <span className="h-[22px] w-[22px] shrink-0 rounded-full bg-gray-100 inline-flex items-center justify-center"><ListTodo className="h-3 w-3 text-gray-500" /></span><span className="flex-1 truncate">Iedereen</span><span className="text-xs text-gray-400 tabular-nums">{(taken?.length ?? 0) + teTekenen.length}</span>
                </button></li>
              {anderen.length > 0 && <li className="border-t border-gray-100 my-1" aria-hidden />}
              {anderen.map((l) => (
                <li key={l.id}><button type="button" role="option" aria-selected={filter === l.id} onClick={() => { setWie(l.id); setMenuOpen(false) }}
                  className={`w-full flex items-center gap-2 px-3 py-2 text-sm text-left hover:bg-gray-50 ${filter === l.id ? 'font-semibold text-gray-900' : 'text-gray-700'}`}>
                  <PersoonFoto naam={l.naam} maat={22} /><span className="flex-1 truncate">{l.naam}</span><span className="text-xs text-gray-400 tabular-nums">{l.aantal}</span>
                </button></li>
              ))}
            </ul>
          </>
        )}
      </div>

      {/* Nog te tekenen: bij wie het moet doen; verdwijnt vanzelf zodra getekend. */}
      {zichtbaarTekenen.length > 0 && <TeTekenenLijst items={zichtbaarTekenen} />}

      {/* Taken uit de mail: uitgezet (MAIL_TAKEN_AAN), code blijft bewaard. */}
      {MAIL_TAKEN_AAN && <MailTaken leden={(opties?.leden ?? []) as never} ik={null} onIngepland={laad} />}

      {statusFout && <p className="text-[11px] text-amber-700 mb-2">{statusFout}</p>}

      {taken === null || wacht ? (
        <div className="py-6 flex justify-center"><Loader2 className="h-4 w-4 animate-spin text-gray-400" /></div>
      ) : zichtbaar.length === 0 ? (
        <p className="text-sm text-gray-400 py-2">{!taken.length ? 'Geen open taken. Wijs er een toe met de knop hierboven.' : filter !== null && filter === ik ? 'Jij hebt geen open taken. Kies Iedereen om de rest te zien.' : 'Geen open taken voor deze persoon.'}</p>
      ) : (
        <ul className="divide-y divide-gray-100 -mx-1">
          {zichtbaar.slice(0, 12).map((t) => {
            const dl = deadlineTekst(t.deadline, vd)
            const merk = MERKEN.find((m) => m.key === t.merk) ?? MERKEN[0]
            const context = t.project ? [t.project.klant, t.project.titel].filter(Boolean).join(' – ') : t.klant_naam
            return (
              <li key={`${t.soort}-${t.id}`} className="flex items-start gap-2.5 px-1 py-2">
                <button type="button" onClick={() => af(t)} disabled={bezig === t.id || t.sync_status !== 'ok'} title={t.sync_status === 'ok' ? 'Afvinken (ook in de agenda)' : 'Staat nog niet in de agenda'}
                  className="mt-0.5 h-5 w-5 rounded-full border-2 border-gray-300 hover:border-emerald-500 hover:bg-emerald-50 flex items-center justify-center shrink-0 disabled:opacity-40 group">
                  {bezig === t.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3 text-emerald-600 opacity-0 group-hover:opacity-100" />}
                </button>
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-gray-900 leading-snug">{t.omschrijving}</p>
                  <p className="text-xs text-gray-500 flex items-center gap-1.5 flex-wrap mt-0.5">
                    <span className="h-2 w-2 rounded-full shrink-0 ring-1 ring-black/10" style={{ background: merk.kleur }} title={merk.label} />
                    <span className="font-medium text-gray-700">{voornaam(t.clickup_assignee_naam)}</span>
                    <span className={dl.telaat ? 'text-red-700 font-medium' : dl.vandaag ? 'text-amber-700 font-medium' : ''}>· {dl.tekst}</span>
                    {context && (t.project
                      ? <Link href={`/admin/opdrachten?opdracht=${t.project.id}`} className="truncate max-w-[14rem] hover:text-black underline decoration-gray-300">· {context}</Link>
                      : <span className="truncate max-w-[14rem]">· {context}</span>)}
                  </p>
                  {t.sync_status === 'fout' && (
                    <p className="text-[11px] text-red-700 mt-0.5 flex items-start gap-1"><AlertTriangle className="h-3 w-3 mt-px shrink-0" />{t.sync_fout ?? 'Niet in de agenda'}
                      {t.soort === 'team' && <button type="button" onClick={() => opnieuw(t)} className="underline ml-1 inline-flex items-center gap-0.5"><RotateCcw className="h-3 w-3" />Opnieuw</button>}
                    </p>
                  )}
                </div>
                {/* Enkel de taak in de agenda van de app (link met /); een oude ClickUp-link tonen we niet meer. */}
                {t.clickup_url?.startsWith('/') && <Link href={t.clickup_url} className="text-gray-400 hover:text-gray-800 p-1" title="Openen in de agenda" aria-label="Openen in de agenda"><ExternalLink className="h-3.5 w-3.5" /></Link>}
              </li>
            )
          })}
        </ul>
      )}
      {zichtbaar.length > 12 && <p className="text-xs text-gray-500 mt-1">+ {zichtbaar.length - 12} andere taken.</p>}

      {nieuw && <TaakToewijzen opties={opties} onSluit={() => setNieuw(false)} onKlaar={(t) => { setNieuw(false); setTaken((l) => [t, ...(l ?? [])].sort((a, b) => String(a.deadline ?? '9999').localeCompare(String(b.deadline ?? '9999')))) }} />}
    </section>
  )
}

function TaakToewijzen({ opties, onSluit, onKlaar }: { opties: Opties | null; onSluit: () => void; onKlaar: (t: Taak) => void }) {
  const [omschrijving, setOmschrijving] = useState('')
  const [assignee, setAssignee] = useState<string | null>(null)
  const [merk, setMerk] = useState<'nextgenmedia' | 'nextgensolutions'>('nextgenmedia')
  const [deadline, setDeadline] = useState(plusDagen(1))
  const [notitie, setNotitie] = useState('')
  const [beloofdAan, setBeloofdAan] = useState('')
  const [bezig, setBezig] = useState(false)
  const [sleutel] = useState(() => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : '00000000-0000-4000-8000-000000000000'))
  const lijst = opties?.lijsten.find((l) => l.merk === merk)

  // Zaakvoerders eerst, dan de rest van ClickUp. Dezelfde voornaam twee keer? Dan de volledige naam.
  const VOORAAN = ['bram', 'marco', 'chiara']
  const leden = [...(opties?.leden ?? [])].sort((a, b) => {
    const ia = VOORAAN.indexOf(voornaam(a.naam).toLowerCase()), ib = VOORAAN.indexOf(voornaam(b.naam).toLowerCase())
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.naam.localeCompare(b.naam)
  })
  const dubbel = new Set(leden.map((l) => voornaam(l.naam).toLowerCase()).filter((v, i, a) => a.indexOf(v) !== i))
  const label = (l: Lid) => (dubbel.has(voornaam(l.naam).toLowerCase()) ? l.naam : voornaam(l.naam))
  const snelkeuze = [
    { label: 'Vandaag', dag: plusDagen(0) }, { label: 'Morgen', dag: plusDagen(1) }, { label: 'Over een week', dag: plusDagen(7) },
  ]

  const bewaar = async () => {
    if (omschrijving.trim().length < 2) { toast.error('Wat moet er gebeuren?'); return }
    if (!assignee) { toast.error('Kies voor wie de taak is.'); return }
    setBezig(true)
    try {
      const j = await api<{ taak: Taak }>({ method: 'POST', body: JSON.stringify({ aanvraag_sleutel: sleutel, omschrijving, deadline, notitie, assignee_id: assignee, merk, ...(beloofdAan.trim() ? { beloofd_aan: beloofdAan.trim() } : {}) }) })
      if (j.taak.sync_status === 'ok') toast.success(`Taak voor ${voornaam(j.taak.clickup_assignee_naam)} staat in de agenda.`)
      else toast.error(j.taak.sync_fout ?? 'Bewaard, maar nog niet in de agenda.')
      onKlaar({ ...j.taak, soort: 'team', project: null })
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Toewijzen mislukt'); setBezig(false) }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4" onClick={onSluit}>
      <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl shadow-xl max-h-[92dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Taak toewijzen">
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100 sticky top-0 bg-white">
          <h3 className="font-semibold">Taak toewijzen</h3>
          <button type="button" onClick={onSluit} className="h-8 w-8 flex items-center justify-center rounded-lg hover:bg-gray-100" aria-label="Sluiten"><X className="h-4 w-4" /></button>
        </div>
        <div className="p-5 space-y-4">
          {!opties ? <div className="py-6 flex justify-center"><Loader2 className="h-4 w-4 animate-spin text-gray-400" /></div> : !opties.ingesteld ? (
            <p className="text-sm text-amber-800 bg-amber-50 rounded-lg px-3 py-2">Taken toewijzen lukt nu niet. Probeer het straks opnieuw.</p>
          ) : (
            <>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1" htmlFor="taak-wat">Wat moet er gebeuren?</label>
                <input id="taak-wat" className="input-base" value={omschrijving} onChange={(e) => setOmschrijving(e.target.value)} maxLength={200} placeholder="Bv. Offerte website Apex Fuel nakijken" autoFocus />
              </div>

              <div>
                <span className="block text-xs font-medium text-gray-600 mb-1">Voor wie?</span>
                <div className="flex flex-wrap gap-1.5">
                  {leden.map((l) => (
                    <PersoonKnop key={l.id} naam={l.naam} label={`${label(l)}${l.id === opties.ik ? ' (ik)' : ''}`} rol="button" aan={assignee === l.id} onClick={() => setAssignee(l.id)} />
                  ))}
                </div>
              </div>

              <div>
                <span className="block text-xs font-medium text-gray-600 mb-1">Voor welk bedrijf?</span>
                <div className="grid grid-cols-2 gap-2">
                  {MERKEN.map((m) => (
                    <button key={m.key} type="button" onClick={() => setMerk(m.key)} aria-pressed={merk === m.key}
                      className={`rounded-xl border-2 px-3 py-2 text-sm font-semibold text-left transition ${merk === m.key ? 'shadow-sm' : 'border-gray-200 text-gray-700 hover:border-gray-300'}`}
                      style={merk === m.key ? { background: m.kleur, borderColor: m.kleur, color: m.tekst } : undefined}>
                      {m.label}
                    </button>
                  ))}
                </div>
                {lijst && !lijst.ok && <p className="text-[11px] text-red-700 mt-1">{lijst.probleem}</p>}
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1" htmlFor="taak-deadline">Deadline</label>
                <div className="flex flex-wrap items-center gap-1.5">
                  {snelkeuze.map((k) => (
                    <button key={k.label} type="button" onClick={() => setDeadline(k.dag)} className={`text-xs px-2.5 py-1.5 rounded-lg border ${deadline === k.dag ? 'bg-gray-900 text-white border-gray-900' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}>{k.label}</button>
                  ))}
                  <input id="taak-deadline" type="date" className="input-base !w-auto text-sm" min={plusDagen(0)} value={deadline} onChange={(e) => setDeadline(e.target.value)} />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1" htmlFor="taak-beloofd">Beloofd aan <span className="text-gray-400 font-normal">(optioneel: een klant of collega die erop rekent)</span></label>
                <input id="taak-beloofd" className="input-base mb-3" value={beloofdAan} onChange={(e) => setBeloofdAan(e.target.value)} maxLength={80} placeholder="Bv. een klant of een collega" />
                <label className="block text-xs font-medium text-gray-600 mb-1" htmlFor="taak-notitie">Notitie <span className="text-gray-400 font-normal">(optioneel)</span></label>
                <textarea id="taak-notitie" rows={2} className="input-base" value={notitie} onChange={(e) => setNotitie(e.target.value)} maxLength={5000} placeholder="Extra uitleg of een link" />
              </div>
            </>
          )}
        </div>
        <div className="flex items-center gap-2 px-5 py-4 border-t border-gray-100 sticky bottom-0 bg-white">
          <span className="text-[11px] text-gray-500 mr-auto">Komt in de agenda, bij die persoon.</span>
          <button type="button" onClick={onSluit} className="btn-secondary">Annuleren</button>
          <button type="button" onClick={bewaar} disabled={bezig || !opties?.ingesteld || !assignee || omschrijving.trim().length < 2 || (lijst ? !lijst.ok : false)} className="btn-primary">
            {bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}Toewijzen
          </button>
        </div>
      </div>
    </div>
  )
}

/** Wat nog op een handtekening van ons wacht, elk met een knop om meteen te tekenen. */
function TeTekenenLijst({ items }: { items: TeTekenenItem[] }) {
  const [open, setOpen] = useState<string | null>(null)
  return (
    <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50/60">
      <div className="px-3 pt-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wide text-amber-900">Nog te tekenen</div>
      <ul className="divide-y divide-amber-100">
        {items.map((t) => (
          <li key={t.id} className="px-3 py-2">
            <div className="flex items-start gap-2.5">
              <PenLine className={`h-4 w-4 mt-0.5 shrink-0 ${t.dringend ? 'text-red-600' : 'text-amber-700'}`} />
              <div className="min-w-0 flex-1">
                <p className="text-sm text-gray-900 leading-snug">{t.wat}</p>
                <p className="text-xs text-gray-600 mt-0.5">
                  <span className="font-medium text-gray-800">{t.voor.join(', ')}</span>
                  {t.sub && <span className={t.dringend ? 'text-red-700' : ''}> · {t.sub}</span>}
                </p>
                {t.lijst && t.lijst.length > 0 && (
                  <button type="button" onClick={() => setOpen((x) => (x === t.id ? null : t.id))} className="mt-1 inline-flex items-center gap-0.5 text-xs text-gray-500 hover:text-black">
                    {open === t.id ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}{open === t.id ? 'Verbergen' : `Toon ${t.lijst.length === 1 ? 'het contract' : `de ${t.lijst.length} contracten`}`}
                  </button>
                )}
              </div>
              <Link href={t.href} className="btn-secondary text-xs h-8 shrink-0">Tekenen</Link>
            </div>
            {open === t.id && t.lijst && (
              <ul className="mt-2 ml-6 space-y-1">
                {t.lijst.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-2 text-xs">
                    <span className="min-w-0 truncate text-gray-800">{c.titel}{c.sub && <span className="text-gray-500"> · {c.sub}</span>}</span>
                    <Link href={c.href} className="shrink-0 text-gray-500 hover:text-black underline decoration-gray-300">Tekenen</Link>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
