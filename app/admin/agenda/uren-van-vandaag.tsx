'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Check, Clock, Loader2, Plus, Square } from 'lucide-react'
import { DicteerKnop } from '@/components/admin/dicteer-knop'
import { kortDag } from '@/lib/agenda/model'
import { dagStand, duurTekst, lopendeMinuten, TIMER_NAKIJKEN_MIN, NOTITIE_MAX } from '@/lib/uitvoering/tijd'
import { leesDuur } from '@/lib/duur'
import type { MijnDag, DagRegel } from '@/lib/uitvoering/tijd-server'
import { focusRing } from './gedeeld'
import { UrenExcel } from '@/components/admin/uren-excel'
import { LaadFout } from '@/components/ui/laad-fout'
import { bewaarRij } from '@/lib/bewaar-rij'

const uurVan = (iso: string) => new Date(iso).toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Brussels' })

async function post(body: Record<string, unknown>) {
  const r = await fetch('/api/admin/projecten', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || 'Bewaren mislukt')
  return j
}
const timerVeranderd = () => { try { window.dispatchEvent(new Event('ngm-timer')) } catch { /* */ } }

/**
 * Je uren van vandaag bij Dag afsluiten (4 dec 2026): per regel van de timer (of met
 * de hand) schrijf of spreek je in wat je deed. Bewaart vanzelf. Daaronder de regels
 * van de voorbije week die het nog niet zeggen, en uren toevoegen die je zonder timer
 * deed. Enkel je eigen uren; wie Projecten niet ziet, krijgt dit blok niet.
 */
export function UrenVanVandaag({ onGewijzigd }: { onGewijzigd: () => void }) {
  const [data, setData] = useState<(MijnDag & { zaakvoerder?: boolean }) | null>(null)
  const [geenToegang, setGeenToegang] = useState(false)
  const [mislukt, setMislukt] = useState(false)
  const [, tik] = useState(0)

  const laad = useCallback(async () => {
    try {
      const r = await fetch('/api/admin/projecten?mijndag=1', { cache: 'no-store' })
      if (r.status === 401 || r.status === 403) { setGeenToegang(true); return }
      if (!r.ok) throw new Error()
      setData(await r.json())
    } catch { setMislukt(true) }
  }, [])
  useEffect(() => { void laad() }, [laad])
  const lopend = data?.regels.some((r) => r.lopend)
  useEffect(() => {
    if (!lopend) return
    const i = window.setInterval(() => tik((n) => n + 1), 30_000)
    return () => window.clearInterval(i)
  }, [lopend])

  if (geenToegang) return null
  if (!data) return mislukt ? <LaadFout klein tekst="Je uren van vandaag konden even niet geladen worden." opnieuw={laad} /> : null
  if (!data.regels.length && !data.eerder.length && !data.projecten.length) return null

  // De stand van het scherm zelf: een notitie die net bewaard werd, telt meteen mee.
  const stand = dagStand(data.regels)
  const zetNotitie = (id: string, notitie: string | null) => setData((d) => d && ({
    ...d, regels: d.regels.map((r) => (r.id === id ? { ...r, notitie } : r)), eerder: d.eerder.map((r) => (r.id === id ? { ...r, notitie } : r)),
  }))

  return (
    <section>
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1.5">
        <div className="label-mono text-[10px] uppercase text-gray-500">
          Je uren van vandaag{stand.regels ? ` · ${duurTekst(stand.minuten)}` : ''}
        </div>
        <div className="flex items-center gap-2">
          {stand.regels > 0 && (
            <div className={`text-xs ${stand.beschreven === stand.regels ? 'text-gray-500' : 'font-semibold text-gray-800'}`}>
              {stand.beschreven === stand.regels ? 'Alles beschreven' : `${stand.beschreven} van ${stand.regels} beschreven`}
            </div>
          )}
          <UrenExcel zaakvoerder={!!data.zaakvoerder} />
        </div>
      </div>
      {!data.regels.length && (
        <p className="rounded-xl border border-dashed border-gray-200 px-4 py-3 text-sm text-gray-500">Vandaag liep er geen timer. Werkte je toch aan een project? Voeg het hieronder toe.</p>
      )}
      <ul className="space-y-1.5">
        {data.regels.map((r) => <RegelRij key={r.id} r={r} onNotitie={(n) => zetNotitie(r.id, n)} onGestopt={() => { void laad(); onGewijzigd(); timerVeranderd() }} />)}
      </ul>

      {data.eerder.length > 0 && (
        <details className="mt-2 rounded-xl border border-gray-200 bg-white px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium text-gray-800">
            Eerder nog te beschrijven ({data.eerder.filter((r) => !r.notitie?.trim()).length})
          </summary>
          <ul className="space-y-1.5 mt-2">
            {data.eerder.map((r) => <RegelRij key={r.id} r={r} metDag onNotitie={(n) => zetNotitie(r.id, n)} onGestopt={() => void laad()} />)}
          </ul>
        </details>
      )}

      {data.projecten.length > 0 && <UrenToevoegen dag={data.dag} projecten={data.projecten} onToegevoegd={() => { void laad(); onGewijzigd() }} />}
    </section>
  )
}

/** Eén regel uren met "Wat heb je gedaan?": bewaart een seconde na het typen en bij het verlaten van het vak. */
function RegelRij({ r, metDag, onNotitie, onGestopt }: { r: DagRegel; metDag?: boolean; onNotitie: (n: string | null) => void; onGestopt: () => void }) {
  const [tekst, setTekst] = useState(r.notitie ?? '')
  const [stand, setStand] = useState<'stil' | 'bewaart' | 'bewaard'>('stil')
  const [spreekt, setSpreekt] = useState(false)
  const [stopt, setStopt] = useState(false)
  const [nakijken, setNakijken] = useState<string | null>(null)
  const bewaard = useRef(r.notitie ?? '')
  const timer = useRef<number | null>(null)

  const doe = useRef(async (_t: string) => {})
  doe.current = async (waarde: string) => {
    const t = waarde.trim()
    if (t === bewaard.current.trim()) return
    setStand('bewaart')
    await post({ actie: 'tijd.wijzig', regel_id: r.id, notitie: t })
    bewaard.current = t
    onNotitie(t || null)
    setStand('bewaard')
  }
  // Eén bewaring tegelijk: een trage of herhaalde oude versie komt zo nooit na de nieuwe toe.
  const [rij] = useState(() => bewaarRij<string>((t) => doe.current(t)))
  const bewaar = useCallback(async (waarde: string) => {
    try { await rij.zet(waarde) } catch (e) { setStand('stil'); toast.error(e instanceof Error ? e.message : 'Bewaren mislukt') }
  }, [rij])

  // Wie typt en meteen sluit: wat nog niet bewaard is, gaat bij het sluiten nog mee.
  const laatste = useRef(tekst)
  laatste.current = tekst
  useEffect(() => () => { void bewaar(laatste.current) }, [bewaar])

  // Typen bewaart vanzelf na een seconde stilte; tijdens het inspreken wachten we tot het klaar is.
  useEffect(() => {
    if (spreekt) return
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => { void bewaar(tekst) }, 1000)
    return () => { if (timer.current) window.clearTimeout(timer.current) }
  }, [tekst, spreekt, bewaar])

  const minuten = r.lopend && r.start_op ? lopendeMinuten(r.start_op) : (r.minuten ?? 0)
  const wanneer = r.start_op
    ? `${uurVan(r.start_op)}–${r.lopend ? 'nu' : r.eind_op ? uurVan(r.eind_op) : '…'}`
    : 'met de hand'

  const stop = async (m?: number) => {
    setStopt(true)
    try {
      await post({ actie: 'tijd.stop', ...(m ? { minuten: m } : {}) })
      // Wat er al getypt staat, mee bewaren voor de lijst herlaadt.
      await bewaar(tekst)
      setNakijken(null)
      onGestopt()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Stoppen mislukt') } finally { setStopt(false) }
  }

  return (
    <li className="rounded-xl border border-gray-200 bg-white px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1 basis-[14rem]">
          <div className="text-sm font-medium text-gray-900 truncate">{r.project}</div>
          <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-gray-500">
            {metDag && <span>{kortDag(r.datum)}</span>}
            <span>{wanneer}</span>
            <span className="font-semibold text-gray-700">{duurTekst(minuten)}</span>
            {r.lopend && <span className="inline-flex items-center gap-1 text-gray-800"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />loopt nog</span>}
          </div>
        </div>
        {r.lopend && nakijken === null && (
          <button type="button" disabled={stopt}
            onClick={() => { if (r.start_op && lopendeMinuten(r.start_op) >= TIMER_NAKIJKEN_MIN) setNakijken(duurTekst(lopendeMinuten(r.start_op)).replace(' ', '')); else void stop() }}
            className={`inline-flex items-center gap-1 rounded-full bg-gray-900 text-white px-2.5 py-1 text-xs font-medium hover:bg-black disabled:opacity-50 ${focusRing}`}>
            {stopt ? <Loader2 className="h-3 w-3 animate-spin" /> : <Square className="h-3 w-3 fill-current" />}Timer stoppen
          </button>
        )}
      </div>
      {nakijken !== null && (
        <form className="mt-2 flex flex-wrap items-center gap-2 text-sm" onSubmit={(e) => { e.preventDefault(); const m = leesDuur(nakijken); if (m) void stop(m) }}>
          <span className="text-xs text-gray-600 basis-full">De timer liep {duurTekst(minuten)}. Hoe lang werkte je echt?</span>
          <input className="input-base !py-1 text-sm !w-24" value={nakijken} onChange={(e) => setNakijken(e.target.value)} autoFocus aria-label="Hoe lang" />
          <button type="submit" disabled={stopt || !leesDuur(nakijken)} className="btn-primary !py-1 !text-xs">Stoppen en bewaren</button>
          <button type="button" onClick={() => setNakijken(null)} className="btn-secondary !py-1 !text-xs">Annuleren</button>
        </form>
      )}
      <div className="mt-2 flex items-start gap-1.5">
        <textarea value={tekst} onChange={(e) => setTekst(e.target.value)} onBlur={() => { if (!spreekt) void bewaar(tekst) }}
          rows={2} maxLength={NOTITIE_MAX} className="input-base text-sm flex-1"
          placeholder="Wat heb je gedaan? Bv. flow voor de offertes gebouwd en getest met de klant." aria-label={`Wat je deed op ${r.project}`} />
        <DicteerKnop zet={setTekst} context={r.project} klein onBezig={setSpreekt} />
      </div>
      <div className="h-4 mt-0.5 text-[11px] text-gray-500 flex items-center gap-1">
        {stand === 'bewaart' && <><Loader2 className="h-3 w-3 animate-spin" />Bewaren…</>}
        {stand === 'bewaard' && <><Check className="h-3 w-3" />Bewaard</>}
      </div>
    </li>
  )
}

/** Uren die je zonder timer deed: project, hoe lang en wat je deed. */
function UrenToevoegen({ dag, projecten, onToegevoegd }: { dag: string; projecten: MijnDag['projecten']; onToegevoegd: () => void }) {
  const [open, setOpen] = useState(false)
  const [kaart, setKaart] = useState(projecten[0]?.id ?? '')
  const [duur, setDuur] = useState('')
  const [notitie, setNotitie] = useState('')
  const [bezig, setBezig] = useState(false)
  const project = projecten.find((p) => p.id === kaart)

  const voegToe = async () => {
    if (!kaart || !leesDuur(duur) || bezig) return
    setBezig(true)
    try {
      await post({ actie: 'tijd.hand', id: kaart, datum: dag, duur, notitie })
      toast.success(`${duurTekst(leesDuur(duur) ?? 0)} op ${project?.naam ?? 'het project'}.`)
      setDuur(''); setNotitie(''); setOpen(false); onToegevoegd()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Toevoegen mislukt') } finally { setBezig(false) }
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={`mt-2 inline-flex items-center gap-1 rounded-full border border-gray-200 bg-white px-2.5 py-1 text-xs font-medium text-gray-800 hover:border-gray-400 ${focusRing}`}>
        <Plus className="h-3 w-3" />Uren toevoegen die je zonder timer deed
      </button>
    )
  }
  return (
    <div className="mt-2 rounded-xl border border-gray-200 bg-white p-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <select value={kaart} onChange={(e) => setKaart(e.target.value)} className="input-base !py-1.5 text-sm flex-1 min-w-[12rem]" aria-label="Project">
          {projecten.map((p) => <option key={p.id} value={p.id}>{p.naam}</option>)}
        </select>
        <div className="relative">
          <Clock className="h-3.5 w-3.5 absolute left-2 top-1/2 -translate-y-1/2 text-gray-400" />
          <input value={duur} onChange={(e) => setDuur(e.target.value)} placeholder="1u30" aria-label="Hoe lang" className="input-base !py-1.5 !pl-7 text-sm !w-28" />
        </div>
      </div>
      <div className="flex items-start gap-1.5">
        <textarea value={notitie} onChange={(e) => setNotitie(e.target.value)} rows={2} maxLength={NOTITIE_MAX} className="input-base text-sm flex-1"
          placeholder="Wat heb je gedaan?" aria-label="Wat je deed" />
        <DicteerKnop zet={setNotitie} context={project?.naam ?? null} klein />
      </div>
      <div className="flex justify-end gap-1.5">
        <button type="button" onClick={() => setOpen(false)} className="btn-secondary !py-1 !text-xs">Annuleren</button>
        <button type="button" onClick={voegToe} disabled={!kaart || !leesDuur(duur) || bezig} className="btn-primary !py-1 !text-xs">
          {bezig && <Loader2 className="h-3 w-3 animate-spin" />}Toevoegen
        </button>
      </div>
    </div>
  )
}
