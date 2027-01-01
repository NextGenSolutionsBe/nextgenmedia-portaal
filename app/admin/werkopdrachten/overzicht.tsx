'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { AlertTriangle, Archive, CalendarDays, Clock, KanbanSquare, Loader2, Plus, Search, Users } from 'lucide-react'
import { BORD_KOLOMMEN, WO_STATUS, deadlineTekst, duur, type WoStatus } from '@/lib/werkopdrachten/model'
import { Balk, Gezicht, MENS_RING, PRIORITEIT, maakApi, type Mens, type MensOp } from '@/components/werkopdrachten/gedeeld'
import { zoekVeld } from '@/lib/zoekveld'
import { haalJson, uitGeheugen } from '@/lib/snel-laden'
import { LaadFout } from '@/components/ui/laad-fout'
import { NieuwVenster } from './nieuw-venster'
import { vloei } from '@/lib/beweging'

type Wo = {
  id: string; titel: string; status: WoStatus; prioriteit: string; klant: string | null; project: string | null
  deadline_op: string | null; geschatte_uren: number | null; taken: number; klaar: number; teLaatTaken: number; minuten: number; feedbackOpen?: number
  mensen: (MensOp & { id: string })[]; updated_at: string; opgeleverd_op: string | null
}
type Antwoord = { werkopdrachten: Wo[]; medewerkers: Mens[]; urenPerPersoon: Record<string, { week: number; maand: number }> }
const LIJST_URL = '/api/admin/werkopdrachten'
const API = maakApi(LIJST_URL)

/** Werkopdrachten: het bord per status en per medewerker. */
export function Overzicht({ magToevoegen }: { magToevoegen: boolean }) {
  const [data, setData] = useState<Antwoord | null>(null)
  const [mislukt, setMislukt] = useState(false)
  const [archief, setArchief] = useState<Wo[] | null>(null)
  const [archiefMislukt, setArchiefMislukt] = useState(false)
  const [tab, setTab] = useState<'bord' | 'mensen' | 'archief'>('bord')
  const [zoek, setZoek] = useState('')
  const [wie, setWie] = useState('')
  const [nieuw, setNieuw] = useState(false)

  const laad = useCallback(async () => {
    // Snel laden: meteen wat dit tabblad de vorige keer zag, daarna vers.
    const eerder = uitGeheugen<Antwoord>(LIJST_URL); if (eerder) setData(eerder)
    try { const { ok, data: j } = await haalJson<Antwoord & { error?: string }>(LIJST_URL); if (!ok) throw new Error(j.error); setData(j); setMislukt(false) } catch (e) { toast.error(e instanceof Error ? e.message : 'Laden mislukt'); setMislukt(true) }
  }, [])
  useEffect(() => { void laad() }, [laad])
  const laadArchief = useCallback(() => { API.get<Antwoord>('?archief=1').then((j) => { setArchief(j.werkopdrachten); setArchiefMislukt(false) }).catch(() => setArchiefMislukt(true)) }, [])
  useEffect(() => { if (tab === 'archief' && !archief) laadArchief() }, [tab, archief, laadArchief])

  const lijst = useMemo(() => {
    const q = zoek.trim().toLowerCase()
    return (data?.werkopdrachten ?? []).filter((w) => w.status !== 'geannuleerd' || tab === 'archief')
      .filter((w) => !q || `${w.titel} ${w.klant ?? ''} ${w.project ?? ''}`.toLowerCase().includes(q))
      .filter((w) => !wie || w.mensen.some((m) => m.personeel_id === wie))
  }, [data, zoek, wie, tab])

  const teLaat = lijst.filter((w) => w.deadline_op && Date.parse(w.deadline_op) < Date.now() && ['aangeboden', 'bezig'].includes(w.status)).length
  const nakijken = lijst.filter((w) => w.status === 'opgeleverd').length

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold">Werkopdrachten</h1>
          <p className="text-sm text-gray-500 mt-0.5">Wat de medewerkers doen, tegen wanneer, en hoe ver ze staan.</p>
        </div>
        {magToevoegen && <button type="button" className="btn-primary" onClick={() => setNieuw(true)}><Plus className="h-4 w-4" />Nieuwe werkopdracht</button>}
      </div>

      {(teLaat > 0 || nakijken > 0) && (
        <div className="flex flex-wrap gap-2 text-sm">
          {nakijken > 0 && <span className="status-badge bg-violet-50 text-violet-800">{nakijken} opgeleverd, na te kijken</span>}
          {teLaat > 0 && <span className="status-badge bg-red-50 text-red-700 inline-flex items-center gap-1"><AlertTriangle className="h-3.5 w-3.5" />{teLaat} over de deadline</span>}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1">
          {([['bord', 'Bord', KanbanSquare], ['mensen', 'Medewerkers', Users], ['archief', 'Archief', Archive]] as const).map(([k, l, I]) => (
            <button key={k} type="button" onClick={() => setTab(k)} className={`rounded-lg px-3 py-1.5 text-sm font-medium inline-flex items-center gap-1.5 ${tab === k ? 'bg-black text-white' : 'bg-white border border-gray-200 text-gray-700'}`}><I className="h-4 w-4" />{l}</button>
          ))}
        </div>
        <span className="flex-1" />
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-gray-400" />
          <input {...zoekVeld()} className="input-base !py-1.5 pl-8 text-sm w-52" placeholder="Zoeken" value={zoek} onChange={(e) => setZoek(e.target.value)} />
        </div>
        {data && data.medewerkers.length > 0 && (
          <select className="input-base !py-1.5 text-sm w-44" value={wie} onChange={(e) => setWie(e.target.value)}>
            <option value="">Iedereen</option>
            {data.medewerkers.map((m) => <option key={m.id} value={m.id}>{m.voornaam}</option>)}
          </select>
        )}
      </div>

      {!data && mislukt ? <LaadFout opnieuw={laad} />
        : !data ? <div className="card-base flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>
        : tab === 'bord' ? <Bord lijst={lijst} />
        : tab === 'mensen' ? <PerMedewerker data={data} lijst={lijst} />
        : !archief && archiefMislukt ? <LaadFout opnieuw={laadArchief} />
        : <Lijst lijst={archief ?? []} laden={!archief} />}

      {nieuw && <NieuwVenster onDicht={() => setNieuw(false)} />}
    </div>
  )
}

function Kaart({ w }: { w: Wo }) {
  const procent = w.taken ? Math.round((w.klaar / w.taken) * 100) : w.status === 'opgeleverd' || w.status === 'afgerond' ? 100 : 0
  const dl = deadlineTekst(w.deadline_op)
  const laat = !!w.deadline_op && Date.parse(w.deadline_op) < Date.now() && ['aangeboden', 'bezig'].includes(w.status)
  return (
    <Link href={`/admin/werkopdrachten/${w.id}`} prefetch={false} className="block rounded-xl bg-white border border-gray-200 p-3 shadow-sm hover:border-gray-400 transition">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-gray-900 leading-snug">{w.titel}</div>
          {(w.klant || w.project) && <div className="text-xs text-gray-500 truncate">{w.klant ?? w.project}</div>}
        </div>
        {w.prioriteit !== 'normaal' && <span className={`status-badge !text-[10px] ${PRIORITEIT[w.prioriteit]?.kleur}`}>{PRIORITEIT[w.prioriteit]?.label}</span>}
      </div>
      {w.taken > 0 && <div className="mt-2.5 flex items-center gap-2"><Balk procent={procent} /><span className="text-[11px] text-gray-500 shrink-0">{w.klaar}/{w.taken}</span></div>}
      <div className="mt-2.5 flex items-center gap-1.5 flex-wrap">
        <div className="flex -space-x-1.5">
          {w.mensen.map((m) => <Gezicht key={m.personeel_id} mens={m.info} maat={22} ring={MENS_RING[m.status]} />)}
        </div>
        <span className="flex-1" />
        {w.minuten > 0 && <span className="text-[11px] text-gray-500 inline-flex items-center gap-0.5"><Clock className="h-3 w-3" />{duur(w.minuten)}{w.geschatte_uren ? `/${String(w.geschatte_uren).replace('.', ',')}u` : ''}</span>}
        {dl && w.status !== 'afgerond' && <span className={`text-[11px] inline-flex items-center gap-0.5 ${laat ? 'text-red-600 font-medium' : 'text-gray-500'}`}><CalendarDays className="h-3 w-3" />{dl}</span>}
        {w.teLaatTaken > 0 && <span className="text-[11px] text-red-600">{w.teLaatTaken} taak te laat</span>}
        {(w.feedbackOpen ?? 0) > 0 && <span className="text-[11px] rounded-full bg-amber-100 px-1.5 text-amber-900">Feedback gevraagd</span>}
      </div>
    </Link>
  )
}

function Bord({ lijst }: { lijst: Wo[] }) {
  const geweigerd = lijst.filter((w) => w.status === 'geweigerd')
  return (
    <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-5">
      {BORD_KOLOMMEN.map((k) => {
        const inKolom = lijst.filter((w) => w.status === k || (k === 'aangeboden' && w.status === 'geweigerd'))
          .filter((w) => k !== 'afgerond' || Date.now() - Date.parse(w.updated_at) < 45 * 86_400_000)
        return (
          <div key={k} className="rounded-xl bg-gray-50/70 border border-gray-100 p-2 min-h-[160px]">
            <div className="flex items-center gap-2 px-1 pb-2">
              <span className="label-mono text-[11px] text-gray-500">{WO_STATUS[k].label}</span>
              <span className="text-xs text-gray-400">{inKolom.length}</span>
              {k === 'aangeboden' && geweigerd.length > 0 && <span className="text-[11px] text-red-600">{geweigerd.length} geweigerd</span>}
            </div>
            <div ref={vloei} className="space-y-2">
              {inKolom.map((w) => <Kaart key={w.id} w={w} />)}
              {!inKolom.length && <p className="px-1 text-xs text-gray-400">Niets</p>}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function PerMedewerker({ data, lijst }: { data: Antwoord; lijst: Wo[] }) {
  if (!data.medewerkers.length) return <div className="card-base text-sm text-gray-500">Nog geen medewerkers met een login. Nodig ze uit via Personeel.</div>
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {data.medewerkers.map((m) => {
        const mijn = lijst.filter((w) => w.mensen.some((x) => x.personeel_id === m.id && x.status !== 'geweigerd') && w.status !== 'afgerond' && w.status !== 'geannuleerd')
        const u = data.urenPerPersoon[m.id] ?? { week: 0, maand: 0 }
        const laat = mijn.filter((w) => w.deadline_op && Date.parse(w.deadline_op) < Date.now() && w.status === 'bezig').length
        return (
          <div key={m.id} className="card-base space-y-3">
            <div className="flex items-center gap-3">
              <Gezicht mens={m} maat={40} />
              <div className="min-w-0 flex-1">
                <div className="font-semibold">{m.voornaam} {m.achternaam ?? ''}</div>
                {m.functie && <div className="text-xs text-gray-500">{m.functie}</div>}
              </div>
              <div className="text-right text-xs text-gray-500">
                <div><span className="font-semibold text-gray-900">{duur(u.week)}</span> deze week</div>
                <div>{duur(u.maand)} deze maand</div>
              </div>
            </div>
            {laat > 0 && <div className="text-xs text-red-600 inline-flex items-center gap-1"><AlertTriangle className="h-3.5 w-3.5" />{laat} over de deadline</div>}
            {mijn.length === 0 ? <p className="text-sm text-gray-400">Geen lopende opdrachten.</p> : (
              <ul className="space-y-2">
                {mijn.map((w) => {
                  const ik = w.mensen.find((x) => x.personeel_id === m.id)!
                  const dl = deadlineTekst(w.deadline_op)
                  return (
                    <li key={w.id}>
                      <Link href={`/admin/werkopdrachten/${w.id}`} prefetch={false} className="block rounded-lg border border-gray-100 px-3 py-2 hover:bg-gray-50">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium flex-1 truncate">{w.titel}</span>
                          <span className={`status-badge !text-[10px] ${ik.status === 'aangeboden' ? 'bg-amber-50 text-amber-800' : WO_STATUS[w.status].kleur}`}>{ik.status === 'aangeboden' ? 'Nog te accepteren' : WO_STATUS[w.status].label}</span>
                        </div>
                        <div className="mt-1 flex items-center gap-2 text-[11px] text-gray-500">
                          {w.taken > 0 && <span>{w.klaar}/{w.taken} taken</span>}
                          {dl && <span>{dl}</span>}
                        </div>
                      </Link>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        )
      })}
    </div>
  )
}

function Lijst({ lijst, laden }: { lijst: Wo[]; laden: boolean }) {
  if (laden) return <div className="card-base flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>
  if (!lijst.length) return <div className="card-base text-sm text-gray-500">Het archief is leeg.</div>
  return <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">{lijst.map((w) => <Kaart key={w.id} w={w} />)}</div>
}
