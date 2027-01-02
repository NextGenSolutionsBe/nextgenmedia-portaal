'use client'

import { zekerWeten } from '@/lib/bevestig'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ChevronDown, Clock, Loader2, Pencil, PictureInPicture2, Play, Plus, RefreshCw, Square, Trash2, Unlink } from 'lucide-react'
import { PersoonFoto } from '@/components/admin/persoon-foto'
import { DicteerKnop } from '@/components/admin/dicteer-knop'
import { UrenExcel } from '@/components/admin/uren-excel'
import { LaadFout } from '@/components/ui/laad-fout'
import { vraagLosmaken } from '@/components/admin/timer-pil'
import { FACTURATIE_SOORTEN, NOTITIE_MAX, TIMER_NAKIJKEN_MIN, duurTekst, klokTekst, lopendeMinuten, type FacturatieSoort } from '@/lib/uitvoering/tijd'
import { leesDuur } from '@/lib/duur'
import { urenMaandVan, urenTekst } from '@/lib/facturatie/planner-model'
import type { TijdData, UrenRegel, ProjectFactuurRij } from '@/lib/uitvoering/tijd-server'
import { bewaarRij } from '@/lib/bewaar-rij'
import { enkelGewijzigd } from '@/lib/enkel-gewijzigd'

const leesMinuten = (v: string) => leesDuur(v)

/**
 * Tijd op een project (4 dec 2026): een timer en uren met de hand voor wie erop
 * staat, en voor de zaakvoerders wat het project kost, opbrengt en of het rendabel is.
 */

type Post = (b: Record<string, unknown>) => Promise<Record<string, unknown>>
const vandaag = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
const eur = (n: number, cent = false) => n.toLocaleString('nl-BE', { style: 'currency', currency: 'EUR', minimumFractionDigits: cent ? 2 : 0, maximumFractionDigits: cent ? 2 : 0 })
const datumKort = (d: string | null) => d ? new Date(`${d}T12:00:00`).toLocaleDateString('nl-BE', { weekday: 'short', day: 'numeric', month: 'short' }) : ''
/** Laat de timer bovenaan (en andere vensters) weten dat er iets veranderde. */
export const meldTimer = () => { try { window.dispatchEvent(new Event('ngm-timer')) } catch { /* buiten de browser */ } }

export function TijdBlok({ kaartId, bedrijf = 'nextgensolutions', post, onGewijzigd }: { kaartId: string; bedrijf?: string; post: Post; onGewijzigd?: () => void }) {
  const [t, setT] = useState<TijdData | null>(null)
  const [fout, setFout] = useState<string | null>(null)
  const [bezig, setBezig] = useState(false)
  const [hand, setHand] = useState(false)
  const [alleUren, setAlleUren] = useState(false)
  const [, tik] = useState(0)

  const laad = useCallback(async () => {
    try {
      const r = await fetch(`/api/admin/projecten?tijd=${kaartId}`, { cache: 'no-store' })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Laden mislukt')
      setT(j as TijdData); setFout(null)
    } catch (e) { setFout(e instanceof Error ? e.message : 'Laden mislukt') }
  }, [kaartId])
  useEffect(() => { void laad() }, [laad])
  useEffect(() => {
    const opnieuw = () => { void laad() }
    window.addEventListener('ngm-timer', opnieuw)
    return () => window.removeEventListener('ngm-timer', opnieuw)
  }, [laad])

  const hier = t?.lopend && t.lopend.kaart_id === kaartId ? t.lopend : null
  useEffect(() => {
    if (!hier) return
    const i = window.setInterval(() => tik((n) => n + 1), 1000)
    return () => window.clearInterval(i)
  }, [hier])

  const doe = async (b: Record<string, unknown>, ok?: string) => {
    setBezig(true)
    try {
      const j = await post(b)
      if (ok) toast.success(ok)
      const gestopt = j.gestopt as { titel?: string; minuten: number } | null | undefined
      if (b.actie === 'tijd.start' && gestopt?.titel) toast.message(`Timer op ${gestopt.titel} gestopt (${duurTekst(gestopt.minuten)}).`)
      meldTimer(); onGewijzigd?.() // meldTimer laat dit blok (en de timer bovenaan) opnieuw laden
      return true
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren mislukt'); return false } finally { setBezig(false) }
  }

  if (fout && !t) return <div className="rounded-xl border border-gray-200 px-3 py-2 text-sm text-gray-500">Tijd: {fout}</div>
  if (!t) return <div className="rounded-xl border border-gray-200 px-3 py-3 text-center text-gray-400"><Loader2 className="h-4 w-4 animate-spin mx-auto" /></div>

  // Eigen regels (gestopt) waar nog niet bij staat wat je deed.
  const zonderNotitie = t.uren.filter((u) => u.mijn && !(!u.eind_op && u.bron === 'timer' && u.minuten === null) && !u.notitie?.trim()).length
  const bewaarNotitie = async (id: string, notitie: string): Promise<boolean> => {
    try {
      await post({ actie: 'tijd.wijzig', regel_id: id, notitie })
      const n = notitie.trim() || null
      setT((d) => d && ({ ...d, uren: d.uren.map((u) => (u.id === id ? { ...u, notitie: n } : u)) }))
      return true
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren mislukt'); return false }
  }

  const perPersoon = new Map<string, number>()
  for (const u of t.uren) perPersoon.set(u.wie_naam, (perPersoon.get(u.wie_naam) ?? 0) + (u.minuten ?? 0))

  return (
    <div className="space-y-3">
      {t.geld ? <FacturatieBlok kaartId={kaartId} t={t} geld={t.geld} doe={doe} />
        : t.zaakvoerder && <LaadFout klein tekst="De bedragen van dit project konden even niet geladen worden." opnieuw={laad} />}
      <div className="rounded-xl border border-gray-200 p-3 space-y-3">
        <div className="flex items-center gap-2 flex-wrap">
          <Clock className="h-4 w-4 text-gray-500" />
          <span className="text-sm font-semibold text-gray-900">Tijd</span>
          {!t.geld && <span className={`status-badge ${t.soort === 'uren' ? 'bg-blue-50 text-blue-900' : 'bg-gray-100 text-gray-700'}`}>{t.soort === 'uren' ? 'Per uur' : 'Vaste prijs'}</span>}
          <span className="text-sm text-gray-500">{t.totaalMinuten ? `${duurTekst(t.totaalMinuten)} in totaal` : 'nog geen uren'}</span>
          <div className="ml-auto flex items-center gap-2 flex-wrap">
            <UrenExcel zaakvoerder={t.zaakvoerder} standaard="week" />
            {t.magLoggen && !hier && t.lopend !== undefined && (
              <button type="button" disabled={bezig} onClick={() => void doe({ actie: 'tijd.start', id: kaartId }, 'Timer loopt.')} className="btn-primary !py-1.5 text-sm">
                <Play className="h-4 w-4" />Start timer
              </button>
            )}
            {t.magLoggen && <button type="button" onClick={() => setHand((h) => !h)} className="btn-secondary !py-1.5 text-sm"><Plus className="h-4 w-4" />Uren toevoegen</button>}
          </div>
        </div>
        {!t.magLoggen && <p className="text-xs text-gray-500">Wie bij "Wie werkt eraan" staat, kan hier zijn uren bijhouden.</p>}
        {t.lopend === undefined && t.magLoggen && <LaadFout klein tekst="Je timer kon even niet geladen worden." opnieuw={laad} />}
        {t.lopend && !hier && t.magLoggen && <p className="text-xs text-gray-500">Je timer loopt nu op {t.lopend.titel}. Start je hier, dan stopt die eerst.</p>}
        {hier && <LopendeTimer key={hier.id} regelId={hier.id} startOp={hier.start_op} notitie={hier.notitie} project={hier.titel} bezig={bezig} post={post}
          onLos={() => vraagLosmaken({ lopend: { ...hier, bedrijf }, metGeld: t.zaakvoerder })}
          onStop={(minuten, notitie) => doe({ actie: 'tijd.stop', ...(minuten ? { minuten } : {}), ...(notitie ? { notitie } : {}) }, 'Uren bewaard.')} />}
        {hand && <HandUren soort={t.soort} bezig={bezig} project={hier?.titel ?? null} onAnnuleer={() => setHand(false)} onBewaar={async (v) => { if (await doe({ actie: 'tijd.hand', id: kaartId, ...v }, 'Uren bewaard.')) setHand(false) }} />}
        {zonderNotitie > 0 && (
          <button type="button" onClick={() => setAlleUren(true)} className="block text-left text-xs font-semibold text-amber-800 hover:text-amber-950">
            {zonderNotitie === 1 ? 'Bij 1 regel van jou staat nog niet wat je deed.' : `Bij ${zonderNotitie} regels van jou staat nog niet wat je deed.`}
          </button>
        )}

        {perPersoon.size > 1 && (
          <div className="flex flex-wrap gap-1.5">
            {[...perPersoon].sort((a, b) => b[1] - a[1]).map(([n, m]) => (
              <span key={n} className="inline-flex items-center gap-1.5 rounded-full bg-gray-100 pl-1 pr-2.5 py-0.5 text-xs text-gray-700"><PersoonFoto naam={n} maat={16} />{n.split(' ')[0]} · {duurTekst(m)}</span>
            ))}
          </div>
        )}
        {t.uren.length > 0 && (
          <ul className="divide-y divide-gray-100 -mx-1">
            {/* Het blok staat bovenaan het venster: standaard enkel de laatste regels. */}
            {t.uren.slice(0, alleUren ? 60 : 3).map((u) => <UrenRij key={u.id} u={u} soort={t.soort} mag={u.mijn || t.zaakvoerder} bezig={bezig} doe={doe} bewaarNotitie={bewaarNotitie} />)}
            {!alleUren && t.uren.length > 3 && (
              <li className="px-1 pt-2"><button type="button" onClick={() => setAlleUren(true)} className="text-xs font-semibold text-gray-700 hover:text-gray-900">Alle uren tonen ({t.uren.length})</button></li>
            )}
            {alleUren && t.uren.length > 60 && <li className="px-1 pt-2 text-xs text-gray-500">En nog {t.uren.length - 60} oudere regels.</li>}
          </ul>
        )}
      </div>
      {t.geld && <Rendabiliteit kaartId={kaartId} t={t} geld={t.geld} doe={doe} />}
    </div>
  )
}

/**
 * De lopende timer op het project, met meteen eronder "Wat doe je?": typen of
 * inspreken terwijl je werkt (bewaart vanzelf). Stop je zonder iets te zeggen,
 * dan vraagt de timer eerst wat je deed.
 */
function LopendeTimer({ regelId, startOp, notitie, project, bezig, post, onStop, onLos }: {
  regelId: string; startOp: string; notitie: string | null; project: string; bezig: boolean; post: Post
  onStop: (minuten?: number, notitie?: string) => Promise<boolean>; onLos: () => void
}) {
  const [nakijken, setNakijken] = useState<string | null>(null)
  const [vraag, setVraag] = useState(false)
  const [wat, setWat] = useState(notitie ?? '')
  const [stand, setStand] = useState<'' | 'bewaren' | 'bewaard' | 'fout'>('')
  const [spreekt, setSpreekt] = useState(false)
  const bewaard = useRef(notitie ?? '')
  const vak = useRef<HTMLTextAreaElement>(null)
  const minuten = lopendeMinuten(startOp)

  const doe = useRef(async (_t: string) => {})
  doe.current = async (tekst: string) => {
    if (tekst === bewaard.current) return
    setStand('bewaren')
    await post({ actie: 'tijd.wijzig', regel_id: regelId, notitie: tekst })
    bewaard.current = tekst
    setStand('bewaard')
  }
  // Eén bewaring tegelijk: een trage of herhaalde oude versie komt zo nooit na de nieuwe toe.
  const [rij] = useState(() => bewaarRij<string>((t) => doe.current(t)))
  const bewaar = useCallback(async (tekst: string) => { try { await rij.zet(tekst) } catch { setStand('fout') } }, [rij])
  // Venster dicht of timer elders gestopt: wat nog niet bewaard was, gaat alsnog mee.
  const laatste = useRef(wat)
  laatste.current = wat
  useEffect(() => () => { void bewaar(laatste.current) }, [bewaar])
  // Bewaart een seconde na het typen (niet terwijl je inspreekt).
  useEffect(() => {
    if (spreekt || wat === bewaard.current) return
    const h = window.setTimeout(() => void bewaar(wat), 1000)
    return () => window.clearTimeout(h)
  }, [wat, spreekt, bewaar])

  // Eerst wat nog aan het bewaren is, anders komt die oudere tekst na het stoppen toe.
  const stopNu = async (minuten?: number, notitie?: string) => { await rij.rest().catch(() => undefined); await onStop(minuten, notitie) }
  const stop = () => {
    // Liep de timer heel lang (vergeten?), dan eerst vragen hoe lang er echt gewerkt werd.
    if (minuten >= TIMER_NAKIJKEN_MIN) setNakijken(duurTekst(minuten).replace(' ', ''))
    if (minuten >= TIMER_NAKIJKEN_MIN || !wat.trim()) { setVraag(true); window.setTimeout(() => vak.current?.focus(), 0); return }
    void stopNu(undefined, wat.trim())
  }
  const bevestig = () => void stopNu(nakijken !== null ? (leesMinuten(nakijken) ?? undefined) : undefined, wat.trim() || undefined)

  return (
    <div className="rounded-lg overflow-hidden ring-1 ring-gray-900">
      <div className="bg-gray-900 text-white px-3 py-2 flex items-center gap-3 flex-wrap">
        <span className="relative flex h-2.5 w-2.5"><span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60 animate-ping" /><span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400" /></span>
        <span className="font-mono text-lg tabular-nums">{klokTekst(startOp)}</span>
        <span className="text-xs text-white/60">sinds {new Date(startOp).toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Brussels' })}</span>
        {!vraag && (
          <div className="ml-auto flex items-center gap-2">
            <button type="button" onClick={onLos} title="De timer als klein venster boven al je vensters" className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 text-white px-3 py-1.5 text-sm font-semibold hover:bg-white/20"><PictureInPicture2 className="h-3.5 w-3.5" />Losmaken</button>
            <button type="button" disabled={bezig} onClick={stop} className="inline-flex items-center gap-1.5 rounded-lg bg-white text-gray-900 px-3 py-1.5 text-sm font-semibold hover:bg-gray-100"><Square className="h-3.5 w-3.5 fill-current" />Stop</button>
          </div>
        )}
      </div>
      <div className="bg-white p-2.5 space-y-2">
        <div className="flex items-start gap-2">
          <textarea ref={vak} rows={2} value={wat} onChange={(e) => setWat(e.target.value)} onBlur={() => { if (!spreekt) void bewaar(wat) }}
            maxLength={NOTITIE_MAX} aria-label="Wat doe je?"
            placeholder={vraag ? 'Wat heb je gedaan?' : 'Wat doe je? Schrijf het erbij terwijl je werkt, het bewaart vanzelf.'}
            className={`input-base text-sm flex-1 min-h-[56px] ${vraag && !wat.trim() ? 'ring-2 ring-amber-300' : ''}`} />
          <DicteerKnop zet={setWat} context={project} klein onBezig={setSpreekt} />
        </div>
        {!vraag && stand && (
          <p className="text-[11px] text-gray-400">{stand === 'bewaren' ? 'Bewaren…' : stand === 'bewaard' ? 'Bewaard' : 'Niet bewaard, probeer opnieuw.'}</p>
        )}
        {vraag && (
          <div className="space-y-2">
            {nakijken !== null && (
              <div className="flex items-center gap-2 flex-wrap text-sm">
                <span className="text-gray-700">De timer liep {duurTekst(minuten)}. Hoe lang werkte je echt?</span>
                <input className="input-base !py-1 text-sm w-24" value={nakijken} onChange={(e) => setNakijken(e.target.value)} aria-label="Hoe lang" />
              </div>
            )}
            {!wat.trim() && <p className="text-xs text-gray-600">Schrijf erbij wat je deed, dan weet iedereen waar de tijd naartoe ging.</p>}
            <div className="flex items-center gap-2 justify-end flex-wrap">
              <button type="button" onClick={() => { setVraag(false); setNakijken(null) }} className="btn-secondary !py-1 text-sm">Verder werken</button>
              <button type="button" disabled={bezig || (nakijken !== null && !leesMinuten(nakijken))} onClick={bevestig} className="btn-primary !py-1 text-sm">
                <Square className="h-3.5 w-3.5 fill-current" />{wat.trim() ? 'Stoppen en bewaren' : 'Stoppen zonder notitie'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function HandUren({ soort, bezig, start, project, onBewaar, onAnnuleer }: {
  soort: FacturatieSoort; bezig: boolean; start?: { datum: string; duur: string; notitie: string; factureerbaar: boolean }; project?: string | null
  onBewaar: (v: Partial<{ datum: string; duur: string; notitie: string; factureerbaar: boolean }>) => void; onAnnuleer: () => void
}) {
  const [v, setV] = useState(start ?? { datum: vandaag(), duur: '', notitie: '', factureerbaar: true })
  // Nieuwe uren gaan volledig mee, van bestaande enkel wat je aanpast.
  const begin = useRef(start ?? {})
  const min = leesMinuten(v.duur)
  return (
    <form className="rounded-lg bg-gray-50 p-2.5 space-y-2" onSubmit={(e) => { e.preventDefault(); if (min) onBewaar(enkelGewijzigd(v, begin.current)) }}>
      <div className="flex gap-2 flex-wrap">
        <input type="date" className="input-base !py-1.5 text-sm w-auto" max={vandaag()} value={v.datum} onChange={(e) => setV({ ...v, datum: e.target.value })} aria-label="Datum" />
        <input className="input-base !py-1.5 text-sm w-28" placeholder="1u30" value={v.duur} onChange={(e) => setV({ ...v, duur: e.target.value })} aria-label="Hoe lang" autoFocus={!start} />
      </div>
      <div className="flex items-start gap-2">
        <textarea rows={2} className="input-base text-sm flex-1 min-h-[56px]" placeholder="Wat heb je gedaan?" maxLength={NOTITIE_MAX}
          value={v.notitie} onChange={(e) => setV({ ...v, notitie: e.target.value })} aria-label="Wat heb je gedaan?" />
        <DicteerKnop zet={(f) => setV((o) => ({ ...o, notitie: f(o.notitie) }))} context={project ?? null} klein />
      </div>
      <div className="flex items-center gap-3 flex-wrap">
        {soort === 'uren' && (
          <label className="inline-flex items-center gap-1.5 text-xs text-gray-700"><input type="checkbox" checked={v.factureerbaar} onChange={(e) => setV({ ...v, factureerbaar: e.target.checked })} />Factureren aan de klant</label>
        )}
        <span className="text-xs text-gray-500">{v.duur ? (min ? duurTekst(min) : 'Typ bv. 1u30, 1,5 of 45 min') : ''}</span>
        <div className="ml-auto flex gap-2">
          <button type="button" onClick={onAnnuleer} className="btn-secondary !py-1 text-sm">Annuleren</button>
          <button type="submit" disabled={bezig || !min} className="btn-primary !py-1 text-sm">Bewaren</button>
        </div>
      </div>
    </form>
  )
}

function UrenRij({ u, soort, mag, bezig, doe, bewaarNotitie }: {
  u: UrenRegel; soort: FacturatieSoort; mag: boolean; bezig: boolean
  doe: (b: Record<string, unknown>, ok?: string) => Promise<boolean>; bewaarNotitie: (id: string, notitie: string) => Promise<boolean>
}) {
  const [bewerk, setBewerk] = useState(false)
  const [schrijf, setSchrijf] = useState(false)
  const loopt = !u.eind_op && u.bron === 'timer' && u.minuten === null
  const vast = u.opFactuur === 'verstuurd'
  if (bewerk) {
    return (
      <li className="px-1 py-2">
        <HandUren soort={soort} bezig={bezig} start={{ datum: u.datum, duur: duurTekst(u.minuten ?? 0).replace(' ', ''), notitie: u.notitie ?? '', factureerbaar: u.factureerbaar }}
          onAnnuleer={() => setBewerk(false)} onBewaar={async (v) => { if (await doe({ actie: 'tijd.wijzig', regel_id: u.id, ...v }, 'Aangepast.')) setBewerk(false) }} />
      </li>
    )
  }
  if (schrijf) {
    return (
      <li className="px-1 py-2">
        <NotitieInvoer start={u.notitie ?? ''} onAnnuleer={() => setSchrijf(false)}
          onBewaar={async (n) => { if (await bewaarNotitie(u.id, n)) setSchrijf(false) }} />
      </li>
    )
  }
  // Wat je deed: aanklikbaar om aan te vullen of aan te passen (eigen regels, zaakvoerders alle).
  const kanSchrijven = mag && !loopt
  return (
    <li className="px-1 py-1.5 flex items-center gap-2 text-sm group">
      <PersoonFoto naam={u.wie_naam} maat={18} />
      <span className="w-24 shrink-0 text-xs text-gray-500">{datumKort(u.datum)}</span>
      <span className="w-16 shrink-0 tabular-nums font-medium text-gray-900">{loopt ? 'loopt' : duurTekst(u.minuten ?? 0)}</span>
      {kanSchrijven ? (
        <button type="button" onClick={() => setSchrijf(true)} title={u.notitie ?? 'Schrijf erbij wat je deed'}
          className={`flex-1 min-w-0 truncate text-left ${u.notitie ? 'text-gray-600 hover:text-gray-900' : 'font-semibold text-amber-800 hover:text-amber-950'}`}>
          {u.notitie || 'Wat heb je gedaan?'}
        </button>
      ) : (
        <span className="flex-1 min-w-0 truncate text-gray-600" title={u.notitie ?? undefined}>{u.notitie || <span className="text-gray-400">{u.wie_naam.split(' ')[0]}</span>}</span>
      )}
      {soort === 'uren' && !u.factureerbaar && <span className="status-badge bg-gray-100 text-gray-600">niet factureren</span>}
      {u.opFactuur === 'open' && <span className="status-badge bg-amber-50 text-amber-900">te factureren</span>}
      {vast && <span className="status-badge bg-emerald-50 text-emerald-800">gefactureerd</span>}
      {mag && !loopt && !vast && (
        <span className="flex items-center gap-0.5 shrink-0 [@media(hover:hover)]:opacity-0 group-hover:opacity-100 focus-within:opacity-100">
          <button type="button" onClick={() => setBewerk(true)} className="h-7 w-7 rounded-md flex items-center justify-center text-gray-400 hover:bg-gray-100 hover:text-gray-900" aria-label="Aanpassen"><Pencil className="h-3.5 w-3.5" /></button>
          <button type="button" disabled={bezig} onClick={async () => { if ((await zekerWeten('Deze uren weghalen?'))) void doe({ actie: 'tijd.weg', regel_id: u.id }, 'Weggehaald.') }} className="h-7 w-7 rounded-md flex items-center justify-center text-gray-400 hover:bg-red-50 hover:text-red-700" aria-label="Weghalen"><Trash2 className="h-3.5 w-3.5" /></button>
        </span>
      )}
    </li>
  )
}

/** "Wat heb je gedaan?" bij een regel: typen of inspreken, Bewaren (of Cmd/Ctrl+Enter). */
function NotitieInvoer({ start, onBewaar, onAnnuleer }: { start: string; onBewaar: (n: string) => void; onAnnuleer: () => void }) {
  const [tekst, setTekst] = useState(start)
  const [bezig, setBezig] = useState(false)
  const bewaar = async () => { setBezig(true); try { await onBewaar(tekst) } finally { setBezig(false) } }
  return (
    <div className="rounded-lg bg-gray-50 p-2.5 space-y-2">
      <div className="flex items-start gap-2">
        <textarea rows={2} autoFocus className="input-base text-sm flex-1 min-h-[56px]" placeholder="Wat heb je gedaan?" maxLength={NOTITIE_MAX}
          value={tekst} onChange={(e) => setTekst(e.target.value)} aria-label="Wat heb je gedaan?"
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void bewaar() } if (e.key === 'Escape') onAnnuleer() }} />
        <DicteerKnop zet={setTekst} klein />
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onAnnuleer} className="btn-secondary !py-1 text-sm">Annuleren</button>
        <button type="button" disabled={bezig || tekst.trim() === start.trim()} onClick={() => void bewaar()} className="btn-primary !py-1 text-sm">Bewaren</button>
      </div>
    </div>
  )
}

// ── Facturatie: per uur of vaste prijs (enkel zaakvoerders, altijd zichtbaar) ──

/**
 * Hoe het project gefactureerd wordt (13 dec 2026, vroeger verstopt onder Rendabiliteit):
 * per uur met het uurtarief, of een vaste prijs. Per uur toont meteen het item van de
 * lopende maand: het bedrag groeit met elke timer en de laatste dag van de maand factureren we.
 */
function FacturatieBlok({ kaartId, t, geld, doe }: { kaartId: string; t: TijdData; geld: Geld; doe: (b: Record<string, unknown>, ok?: string) => Promise<boolean> }) {
  const bewaardeWaarde = geld.projectwaarde ? String(geld.projectwaarde).replace('.', ',') : ''
  const bewaardTarief = geld.uurtarief ? String(geld.uurtarief).replace('.', ',') : ''
  const [waarde, setWaarde] = useState(bewaardeWaarde)
  const [tarief, setTarief] = useState(bewaardTarief)
  // Een bedrag waar je zelf niets in typte, volgt na het herladen wat er bewaard staat en gaat niet mee.
  const begin = useRef({ waarde, tarief })
  useEffect(() => { const oud = begin.current.waarde; begin.current.waarde = bewaardeWaarde; setWaarde((x) => (x === oud ? bewaardeWaarde : x)) }, [bewaardeWaarde])
  useEffect(() => { const oud = begin.current.tarief; begin.current.tarief = bewaardTarief; setTarief((x) => (x === oud ? bewaardTarief : x)) }, [bewaardTarief])
  const zet = (velden: Record<string, unknown>, ok?: string) => doe({ actie: 'project.facturatie', id: kaartId, ...velden }, ok)
  const bronTekst = geld.waarde.bron === 'contract' ? 'uit het contract' : geld.waarde.bron === 'pipeline' ? 'uit de Pipeline' : null
  const nu = vandaag()
  const urenItems = t.soort === 'uren'
    ? geld.facturen.filter((f) => f.bron === 'uren' && f.stand === 'te_factureren' && f.datum).map((f) => ({ f, u: urenMaandVan(f.sleutel, nu) })).filter((x) => x.u)
    : []
  return (
    <div className={`rounded-xl border p-3 space-y-2.5 ${t.soort === 'uren' ? 'border-blue-200 bg-blue-50/40' : 'border-gray-200'}`}>
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-sm font-semibold text-gray-900">Facturatie</span>
        <div className="inline-flex p-1 rounded-full bg-gray-100">
          {FACTURATIE_SOORTEN.map((s) => (
            <button key={s.key} type="button" title={s.uitleg} onClick={() => { if (s.key !== t.soort) void zet({ soort: s.key }, s.key === 'uren' ? 'Dit project wordt per uur gefactureerd.' : 'Vaste prijs.') }} aria-pressed={t.soort === s.key}
              className={`px-3 py-1 rounded-full text-sm transition ${t.soort === s.key ? 'bg-white shadow-sm text-gray-900 font-semibold' : 'text-gray-600 hover:text-gray-900'}`}>{s.label}</button>
          ))}
        </div>
        {t.soort === 'vast' ? (
          <label className="flex items-center gap-2 text-sm">
            <span className="text-gray-600">Projectwaarde</span>
            <input className="input-base !py-1 text-sm w-32" inputMode="decimal" value={waarde} placeholder={geld.waarde.waarde && geld.waarde.bron !== 'kaart' ? String(geld.waarde.waarde).replace('.', ',') : 'excl. btw'}
              onChange={(e) => setWaarde(e.target.value)} onBlur={async () => { if (waarde !== begin.current.waarde && await zet({ projectwaarde: waarde })) begin.current.waarde = waarde }} />
            {bronTekst && !geld.projectwaarde && <span className="text-xs text-gray-500">{eur(geld.waarde.waarde ?? 0)} {bronTekst}</span>}
          </label>
        ) : (
          <label className="flex items-center gap-2 text-sm">
            <span className="text-gray-600">Uurtarief</span>
            <input className="input-base !py-1 text-sm w-24" inputMode="decimal" value={tarief} placeholder="€ per uur"
              onChange={(e) => setTarief(e.target.value)} onBlur={async () => { if (tarief !== begin.current.tarief && await zet({ uurtarief: tarief })) begin.current.tarief = tarief }} />
            <span className="text-xs text-gray-500">excl. btw</span>
          </label>
        )}
      </div>
      <ContractKeuze kaartId={kaartId} contract={geld.contract} doe={doe} />
      {t.soort === 'uren' && (
        !geld.uurtarief ? <p className="text-xs text-amber-900">Geef een uurtarief, dan komen de uren bij Te factureren.</p>
          : !geld.klant ? <p className="text-xs text-amber-900">Dit project heeft nog geen klant. Kies het contract (de klant komt dan mee) of zet de klant op de kaart in de Pipeline.</p>
            : (
              <div className="space-y-1.5">
                {urenItems.map(({ f, u }) => (
                  <Link key={f.id} href={`/admin/invoices?factuur=${f.id}`} className="flex items-center gap-2 flex-wrap rounded-lg bg-white ring-1 ring-blue-200 px-2.5 py-1.5 text-sm hover:ring-blue-400">
                    <span className="text-xs font-semibold text-blue-900">{urenTekst(u!, f.datum!)}</span>
                    <span className="ml-auto font-bold tabular-nums">{eur(f.bedrag, true)}</span>
                  </Link>
                ))}
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="text-xs text-gray-600 flex-1 min-w-[200px]">{urenItems.length ? 'Elke timer telt meteen mee.' : 'Zodra er uren zijn, staan ze bij Te factureren.'} De uren van een maand factureren we op de laatste dag van die maand. Versturen blijft altijd een mens.</p>
                  <button type="button" onClick={() => void doe({ actie: 'uren.sync', id: kaartId }, 'Bijgewerkt.')} className="btn-secondary !py-1 text-xs"><RefreshCw className="h-3.5 w-3.5" />Nu bijwerken</button>
                </div>
              </div>
            )
      )}
    </div>
  )
}

// ── Rendabiliteit (enkel zaakvoerders) ──────────────────────────────────────

type Geld = NonNullable<TijdData['geld']>
const BRON: Record<ProjectFactuurRij['bron'], string> = { contract: 'uit het contract', deal: 'audit of workflow', uren: 'uren', hand: 'gekoppeld' }

function Rendabiliteit({ kaartId, t, geld, doe }: { kaartId: string; t: TijdData; geld: Geld; doe: (b: Record<string, unknown>, ok?: string) => Promise<boolean> }) {
  const r = geld.rendabiliteit
  const [koppel, setKoppel] = useState('')
  const [open, setOpen] = useState(false)
  const oordeel = r.oordeel === 'rendabel'
    ? { tekst: 'Rendabel', klas: 'bg-emerald-50 text-emerald-900 ring-emerald-200' }
    : r.oordeel === 'niet_rendabel'
      ? { tekst: 'Niet rendabel', klas: 'bg-red-50 text-red-900 ring-red-200' }
      : { tekst: 'Nog niet te zeggen', klas: 'bg-gray-100 text-gray-700 ring-gray-200' }

  return (
    <div className="rounded-xl border border-gray-200 p-3 space-y-3">
      {/* Ingeklapt: het oordeel en de winst in één regel, de rest bij een klik. */}
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="w-full flex items-center gap-2 flex-wrap text-left">
        <span className="text-sm font-semibold text-gray-900">Rendabiliteit</span>
        <span className={`status-badge ring-1 ${oordeel.klas}`}>{oordeel.tekst}</span>
        {r.winst !== null && <span className={`text-sm tabular-nums ${r.winst >= 0 ? 'text-emerald-800' : 'text-red-700'}`}>winst {eur(r.winst)}</span>}
        <span className="text-[11px] text-gray-400 ml-auto">Enkel voor de zaakvoerders</span>
        <ChevronDown className={`h-4 w-4 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <>
      {r.waarom && <p className="text-xs text-gray-600">{r.waarom}</p>}

      {/* De cijfers */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <Tegel label={t.soort === 'uren' ? 'Opbrengst (uren × tarief)' : 'Projectwaarde'} waarde={r.opbrengst === null ? '–' : eur(r.opbrengst)} />
        <Tegel label="Kost" waarde={eur(r.kosten)} sub={r.minutenZonderKost ? `${duurTekst(r.minutenZonderKost)} zonder kost` : undefined} />
        <Tegel label="Winst" waarde={r.winst === null ? '–' : eur(r.winst)} toon={r.winst === null ? undefined : r.winst >= 0 ? 'goed' : 'slecht'} />
        <Tegel label="Marge" waarde={r.margePct === null ? '–' : `${r.margePct.toLocaleString('nl-BE')}%`} toon={r.margePct === null ? undefined : r.margePct >= 0 ? 'goed' : 'slecht'} />
      </div>
      <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-1 text-sm">
        <Regel label="Gewerkt" waarde={duurTekst(r.minuten) || '0 min'} />
        {t.soort === 'uren' && <Regel label="Te factureren uren" waarde={duurTekst(r.factureerbareMinuten) || '0 min'} />}
        {r.effectiefUurtarief !== null && <Regel label="Opbrengst per gewerkt uur" waarde={eur(r.effectiefUurtarief, true)} />}
        {r.kostPerUur !== null && <Regel label="Kost per gewerkt uur" waarde={eur(r.kostPerUur, true)} />}
        {r.urenTotBreakEven !== null && <Regel label="Nog uren voor het niets meer opbrengt" waarde={`${r.urenTotBreakEven.toLocaleString('nl-BE')} u`} />}
        <Regel label="Loonkost (uren)" waarde={eur(r.kostUren, true)} />
        {r.extraKosten > 0 && <Regel label="Andere kosten op het project" waarde={eur(r.extraKosten, true)} />}
      </dl>
      {r.perPersoon.length > 0 && (
        <div>
          <p className="label-mono text-[11px] uppercase text-gray-500 mb-1">Per persoon</p>
          <ul className="space-y-1">
            {r.perPersoon.map((p) => {
              const ontbreekt = geld.zonderKost.find((z) => z.naam === p.naam)
              return (
                <li key={p.naam} className="flex items-center gap-2 text-sm flex-wrap">
                  <PersoonFoto naam={p.naam} maat={18} /><span className="text-gray-900">{p.naam}</span>
                  <span className="text-gray-500 tabular-nums">{duurTekst(p.minuten)}</span>
                  <span className="ml-auto tabular-nums">{p.kost === null ? <KostZetten persoon={ontbreekt ?? null} /> : eur(p.kost, true)}</span>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {/* Facturen van het project: te factureren of gefactureerd (betalingen volgt de boekhouding). */}
      <div>
        <div className="flex items-baseline gap-2 flex-wrap mb-1">
          <p className="label-mono text-[11px] uppercase text-gray-500">Facturen</p>
          <span className="text-xs text-gray-600">Gefactureerd {eur(r.gefactureerd)} · Te factureren {eur(r.teFactureren)}{r.nogNietGepland ? ` · Nog op geen factuur ${eur(r.nogNietGepland)}` : ''}</span>
        </div>
        {geld.facturen.length ? (
          <ul className="divide-y divide-gray-100 rounded-lg border border-gray-100">
            {geld.facturen.map((f) => (
              <li key={f.id} className="px-2.5 py-1.5 flex items-center gap-2 text-sm group">
                <Link href={`/admin/invoices?factuur=${f.id}`} className="flex-1 min-w-0 truncate text-gray-900 hover:underline">{f.nummer ? `${f.nummer} · ` : ''}{f.titel}</Link>
                <span className="text-xs text-gray-500 hidden sm:inline">{BRON[f.bron]}</span>
                <span className="text-xs text-gray-500 w-20 text-right">{datumKort(f.datum)}</span>
                <span className={`status-badge ${f.stand === 'gefactureerd' ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`}>{f.stand === 'gefactureerd' ? 'Gefactureerd' : 'Te factureren'}</span>
                <span className="w-24 text-right tabular-nums">{eur(f.bedrag, true)}</span>
                {f.bron !== 'uren' && (
                  <button type="button" title="Niet bij dit project" aria-label="Niet bij dit project" onClick={async () => { if ((await zekerWeten('Deze factuur niet meer bij dit project tellen? De factuur zelf blijft gewoon staan.'))) void doe({ actie: 'factuur.los', id: kaartId, invoice_id: f.id }, 'Niet meer bij dit project.') }}
                    className="h-7 w-7 shrink-0 rounded-md flex items-center justify-center text-gray-400 hover:bg-gray-100 hover:text-gray-900 [@media(hover:hover)]:opacity-0 group-hover:opacity-100"><Unlink className="h-3.5 w-3.5" /></button>
                )}
              </li>
            ))}
          </ul>
        ) : <p className="text-xs text-gray-500">Nog geen facturen bij dit project. Facturen van het contract komen er vanzelf bij.</p>}
        {geld.kandidaten.length > 0 && (
          <div className="mt-2 flex items-center gap-2 flex-wrap">
            <select className="input-base !py-1 text-sm flex-1 min-w-[200px]" value={koppel} onChange={(e) => setKoppel(e.target.value)} aria-label="Factuur van deze klant koppelen">
              <option value="">Een andere factuur van deze klant erbij zetten…</option>
              {geld.kandidaten.map((f) => <option key={f.id} value={f.id}>{datumKort(f.datum)} · {f.titel} · {eur(f.bedrag, true)} · {f.stand === 'gefactureerd' ? 'gefactureerd' : 'te factureren'}</option>)}
            </select>
            <button type="button" disabled={!koppel} onClick={async () => { if (await doe({ actie: 'factuur.koppel', id: kaartId, invoice_id: koppel }, 'Gekoppeld.')) setKoppel('') }} className="btn-secondary !py-1 text-sm">Koppelen</button>
          </div>
        )}
      </div>
      </>}
    </div>
  )
}

/** Het contract van het project: daaruit komen de klant en de koppeling met Klantovereenkomsten en de Pipeline. */
function ContractKeuze({ kaartId, contract, doe }: { kaartId: string; contract: Geld['contract']; doe: (b: Record<string, unknown>, ok?: string) => Promise<boolean> }) {
  const [kiezen, setKiezen] = useState(false)
  const [lijst, setLijst] = useState<{ id: string; titel: string; klant: string | null; getekend: boolean; past: boolean }[] | null>(null)
  const [keuze, setKeuze] = useState('')
  useEffect(() => {
    if (!kiezen || lijst) return
    fetch(`/api/admin/projecten?contracten=${kaartId}`, { cache: 'no-store' }).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error); setLijst(j.contracten ?? []) })
      .catch(() => { setKiezen(false); toast.error('De contracten konden niet geladen worden. Probeer het opnieuw.') })
  }, [kiezen, lijst, kaartId])
  const label = (c: { titel: string; klant: string | null; getekend: boolean }) => `${c.titel}${c.klant ? ` · ${c.klant}` : ''}${c.getekend ? '' : ' (nog niet getekend)'}`
  return (
    <div className="rounded-lg border border-gray-200 px-3 py-2 text-sm flex items-center gap-2 flex-wrap">
      <span className="text-gray-600">Contract</span>
      {contract && !kiezen ? (
        <>
          <Link href={`/admin/contracts/${contract.id}#facturatie`} className="flex-1 min-w-[180px] truncate font-medium text-gray-900 hover:underline">{contract.titel}{contract.klant ? <span className="font-normal text-gray-500"> · {contract.klant}</span> : null}</Link>
          {!contract.vanKaart && <span className="text-[11px] text-gray-500">uit de Pipeline</span>}
          <button type="button" onClick={() => setKiezen(true)} className="btn-secondary !py-1 text-xs">Ander contract</button>
          {contract.vanKaart && <button type="button" onClick={async () => { if ((await zekerWeten('Het contract losmaken van dit project? Het contract en de facturen blijven gewoon staan.'))) void doe({ actie: 'project.contract', id: kaartId, contract_id: null }, 'Contract losgemaakt.') }} className="text-xs text-gray-500 underline">Losmaken</button>}
        </>
      ) : !kiezen ? (
        <>
          <span className="flex-1 min-w-[180px] text-gray-500">Nog geen contract bij dit project.</span>
          <button type="button" onClick={() => setKiezen(true)} className="btn-secondary !py-1 text-xs">Contract kiezen</button>
        </>
      ) : (
        <>
          {lijst === null ? <Loader2 className="h-4 w-4 animate-spin text-gray-400" /> : (
            <select className="input-base !py-1 text-sm flex-1 min-w-[220px]" value={keuze} onChange={(e) => setKeuze(e.target.value)} aria-label="Contract van dit project">
              <option value="">Kies het contract…</option>
              {lijst.some((c) => c.past) && <optgroup label="Hoort er waarschijnlijk bij">{lijst.filter((c) => c.past).map((c) => <option key={c.id} value={c.id}>{label(c)}</option>)}</optgroup>}
              <optgroup label="Andere contracten">{lijst.filter((c) => !c.past).map((c) => <option key={c.id} value={c.id}>{label(c)}</option>)}</optgroup>
            </select>
          )}
          <button type="button" disabled={!keuze} onClick={async () => { if (await doe({ actie: 'project.contract', id: kaartId, contract_id: keuze }, 'Contract gekoppeld. De uren staan nu bij dat contract.')) { setKiezen(false); setKeuze('') } }} className="btn-primary !py-1 text-xs">Koppelen</button>
          <button type="button" onClick={() => { setKiezen(false); setKeuze('') }} className="text-xs text-gray-500 underline">Annuleren</button>
        </>
      )}
    </div>
  )
}

function Tegel({ label, waarde, sub, toon }: { label: string; waarde: string; sub?: string; toon?: 'goed' | 'slecht' }) {
  return (
    <div className="rounded-lg bg-gray-50 px-3 py-2">
      <p className="text-[11px] text-gray-500 leading-tight">{label}</p>
      <p className={`text-lg sm:text-xl font-semibold tabular-nums whitespace-nowrap ${toon === 'goed' ? 'text-emerald-800' : toon === 'slecht' ? 'text-red-700' : 'text-gray-900'}`}>{waarde}</p>
      {sub && <p className="text-[11px] text-amber-800 leading-tight">{sub}</p>}
    </div>
  )
}

function Regel({ label, waarde }: { label: string; waarde: string }) {
  return <div className="flex items-baseline justify-between gap-3 border-b border-dashed border-gray-100 py-0.5"><dt className="text-gray-600">{label}</dt><dd className="tabular-nums text-gray-900">{waarde}</dd></div>
}

/** Iemand zonder tarief: het tarief staat op één plek, in Personeel (tabblad Tarief). */
function KostZetten({ persoon }: { persoon: { personeel_id: string | null; naam: string } | null }) {
  if (!persoon?.personeel_id) return <span className="text-xs text-amber-800">geen kost (niet in Personeel)</span>
  return <Link href={`/admin/personeel/${persoon.personeel_id}?tab=tarief`} className="text-xs font-semibold text-amber-800 hover:underline">Tarief instellen in Personeel</Link>
}

// ── Overzicht van alle projecten (zaakvoerders) ─────────────────────────────

type OverzichtRij = { id: string; naam: string; soort: FacturatieSoort; fase: string; r: Geld['rendabiliteit'] }

export function RendabiliteitOverzicht({ bedrijf, onOpen }: { bedrijf: 'solutions' | 'media'; onOpen: (id: string) => void }) {
  const [rijen, setRijen] = useState<OverzichtRij[] | null>(null)
  const [fout, setFout] = useState<string | null>(null)
  useEffect(() => {
    let weg = false
    fetch(`/api/admin/projecten?rendabiliteit=${bedrijf}`, { cache: 'no-store' })
      .then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Laden mislukt'); if (!weg) setRijen(j.projecten as OverzichtRij[]) })
      .catch((e) => { if (!weg) setFout(e instanceof Error ? e.message : 'Laden mislukt') })
    return () => { weg = true }
  }, [bedrijf])
  if (fout) return <p className="text-sm text-red-700">{fout}</p>
  if (!rijen) return <div className="py-8 text-center text-gray-400"><Loader2 className="h-5 w-5 animate-spin mx-auto" /></div>
  const met = rijen.filter((x) => x.r.minuten > 0 || x.r.opbrengst !== null)
  const som = (f: (x: OverzichtRij) => number | null) => met.reduce((s, x) => s + (f(x) ?? 0), 0)
  const totaal = { minuten: som((x) => x.r.minuten), opbrengst: som((x) => x.r.opbrengst), kosten: som((x) => x.r.kosten), winst: som((x) => x.r.winst), gef: som((x) => x.r.gefactureerd), te: som((x) => x.r.teFactureren) }
  const gesorteerd = [...met].sort((a, b) => (a.r.winst ?? Infinity) - (b.r.winst ?? Infinity))
  if (!met.length) return <p className="text-sm text-gray-500 py-6 text-center">Nog geen uren of projectwaarden. Start een timer op een project en het verschijnt hier.</p>
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <Tegel label="Gewerkt" waarde={duurTekst(totaal.minuten) || '0 min'} />
        <Tegel label="Opbrengst" waarde={eur(totaal.opbrengst)} />
        <Tegel label="Kost" waarde={eur(totaal.kosten)} />
        <Tegel label="Winst" waarde={eur(totaal.winst)} toon={totaal.winst >= 0 ? 'goed' : 'slecht'} />
      </div>
      <p className="text-xs text-gray-600">Gefactureerd {eur(totaal.gef)} · Te factureren {eur(totaal.te)}. De minst rendabele projecten staan bovenaan.</p>
      <div className="overflow-x-auto -mx-1">
        <table className="w-full text-sm min-w-[640px]">
          <thead><tr className="text-left">
            <th className="table-th">Project</th><th className="table-th">Soort</th><th className="table-th text-right">Gewerkt</th>
            <th className="table-th text-right">Opbrengst</th><th className="table-th text-right">Kost</th><th className="table-th text-right">Winst</th><th className="table-th text-right">Marge</th>
          </tr></thead>
          <tbody className="divide-y divide-gray-100">
            {gesorteerd.map((x) => (
              <tr key={x.id} className="hover:bg-gray-50 cursor-pointer" onClick={() => onOpen(x.id)}>
                <td className="py-2 pr-2"><span className="font-medium text-gray-900">{x.naam}</span>{x.r.oordeel === 'onbekend' && x.r.waarom && <span className="block text-[11px] text-gray-500">{x.r.waarom}</span>}</td>
                <td className="py-2 pr-2 text-gray-600">{x.soort === 'uren' ? 'Per uur' : 'Vast'}</td>
                <td className="py-2 pr-2 text-right tabular-nums">{duurTekst(x.r.minuten) || '–'}</td>
                <td className="py-2 pr-2 text-right tabular-nums">{x.r.opbrengst === null ? '–' : eur(x.r.opbrengst)}</td>
                <td className="py-2 pr-2 text-right tabular-nums">{eur(x.r.kosten)}</td>
                <td className={`py-2 pr-2 text-right tabular-nums font-semibold ${x.r.winst === null ? 'text-gray-400' : x.r.winst >= 0 ? 'text-emerald-800' : 'text-red-700'}`}>{x.r.winst === null ? '–' : eur(x.r.winst)}</td>
                <td className="py-2 text-right tabular-nums">{x.r.margePct === null ? '–' : `${x.r.margePct.toLocaleString('nl-BE')}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
