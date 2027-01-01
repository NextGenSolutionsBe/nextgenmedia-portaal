'use client'

import { zekerWeten, vraagTekst } from '@/lib/bevestig'
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'
import { toast } from 'sonner'
import { Check, ChevronLeft, ChevronRight, ListPlus, Loader2, Pencil, Plus, Trash2, X } from 'lucide-react'
import { NieuweTaak } from '@/components/admin/clickup-taken'
import { NaarBody } from '@/components/admin/naar-body'
import { GetalInvoer } from '@/components/ui/getal-invoer'
import { Laden } from '@/components/ui/laad-fout'
import {
  OVERLEG_AGENDA, DOEL_STATUS, kleurVan, kwartaalVan, volgendKwartaal, beloftesPerPersoon, maandagVan, CIJFERS, EIGENAAR_DOMEIN, statusLabel, grootteVan, notitiesVerschil, notitiesNaLaden, leesBeslisBedrag, BEDRAG_FOUT,
  type Actiepunt, type AgendaKey, type Belofte, type Stem, type ScorecardInstellingen, type Week,
} from '@/lib/ritme/model'
import { DOMEINEN, domeinLabel, isEigenaar, eindUur } from '@/lib/werking/instellingen'
import { DeadlineVerschuiven } from '@/components/admin/deadline-verschuiven'
import { zoneNaarIso } from '@/lib/meetings/model'
import { enkelGewijzigd } from '@/lib/enkel-gewijzigd'

const TABS = [['scorecard', 'Scorecard'], ['overleg', 'Weekoverleg'], ['doelen', 'Kwartaaldoelen'], ['beslissingen', 'Beslissingen'], ['beloftes', 'Beloftes']] as const
type Tab = (typeof TABS)[number][0]
// De vennoten komen uit Instellingen → Werking (domeinen), niet uit de code.
let mensenCache: string[] | null = null
function useMensen(): string[] {
  const [m, setM] = useState<string[]>(mensenCache ?? [])
  useEffect(() => {
    if (mensenCache) return
    // Enkel een goed antwoord onthouden: anders kan je tot het herladen niemand kiezen.
    api<{ mensen: string[] }>('/api/admin/ritme?deel=mensen').then((j) => { mensenCache = j.mensen ?? []; setM(mensenCache) }).catch(() => {})
  }, [])
  return m
}
const EUR = (n: number) => n.toLocaleString('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
const dagKort = (d: string | null) => (d ? new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short' }) : '')
const vandaag = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
const plusDagen = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }

async function api<T>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || 'Mislukt')
  return j as T
}

/**
 * Ritme van de zaakvoerders (verbeterplan fase 7): tabblad bij het Command
 * Center. Scorecard (13 weken, eigenaar en doel per cijfer), weekoverleg met
 * vaste agenda, kwartaaldoelen, beslissingen (klein door de verantwoordelijke, groot unaniem) en beloftes.
 */
export function RitmeClient({ start }: { start?: string }) {
  const [tab, setTab] = useState<Tab>(TABS.some(([k]) => k === start) ? (start as Tab) : 'scorecard')
  // Hier en niet in het tabblad: notities die nog niet bewaard zijn, staan er zo nog na een ander tabblad of een andere week.
  const perWeek = useRef<OverlegPerWeek>({})
  return (
    <div className="space-y-4">
      <div className="flex gap-1 flex-wrap">{TABS.map(([k, l]) => <button key={k} type="button" onClick={() => setTab(k)} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${tab === k ? 'bg-black text-white' : 'bg-white border border-gray-200 text-gray-700'}`}>{l}</button>)}</div>
      {tab === 'scorecard' && <Scorecard />}
      {tab === 'overleg' && <Weekoverleg perWeek={perWeek} />}
      {tab === 'doelen' && <Kwartaaldoelen />}
      {tab === 'beslissingen' && <Beslissingen />}
      {tab === 'beloftes' && <Beloftes />}
    </div>
  )
}

// ── Scorecard ──────────────────────────────────────────────────────────────

type ScRij = { key: string; label: string; euro: boolean; eenheid?: '%' | 'dagen' | null; lagerBeter?: boolean; uitleg: string; waarden: (number | null)[]; eigenaar: string | null; doel: number | null; aan: boolean; vanaf?: string | null }

export function Scorecard({ compact = false }: { compact?: boolean }) {
  const [d, setD] = useState<{ weken: Week[]; rijen: ScRij[]; instellingen: ScorecardInstellingen } | null>(null)
  const [bewerk, setBewerk] = useState(false)
  const [mislukt, setMislukt] = useState(false)
  const laad = useCallback(() => { setMislukt(false); api<{ weken: Week[]; rijen: ScRij[]; instellingen: ScorecardInstellingen }>('/api/admin/ritme?deel=scorecard').then(setD).catch((e) => { setMislukt(true); toast.error(e.message) }) }, [])
  useEffect(() => { laad() }, [laad])
  if (!d) return <Laden mislukt={mislukt} opnieuw={laad} />
  const rijen = d.rijen.filter((r) => r.aan)
  const toon = (r: ScRij, v: number | null) => (v === null ? '—' : r.euro ? EUR(v) : r.eenheid === '%' ? `${v}%` : r.eenheid === 'dagen' ? `${v.toLocaleString('nl-BE')} d` : v.toLocaleString('nl-BE'))
  const laatste = d.weken.length - 1
  return (
    <section className="card-base space-y-3">
      <div className="flex items-baseline justify-between gap-2 flex-wrap">
        <h2 className="font-semibold">Scorecard</h2>
        <span className="text-xs text-gray-500">Per week, vanzelf uit de app. Groen = doel gehaald.</span>
        {!compact && <button type="button" onClick={() => setBewerk(true)} className="btn-secondary text-xs ml-auto"><Pencil className="h-3.5 w-3.5" />Eigenaars en doelen</button>}
      </div>
      <div className="overflow-x-auto -mx-2">
        <table className="w-full text-xs min-w-[760px]">
          <thead><tr className="text-gray-500 border-b border-gray-200">
            <th className="text-left font-medium px-2 py-1.5">Cijfer</th><th className="text-left font-medium px-2">Eigenaar</th><th className="text-right font-medium px-2">Doel</th>
            {d.weken.map((w, i) => <th key={w.van} className={`text-right font-medium px-1.5 ${i === laatste ? 'text-gray-900' : ''}`} title={`${dagKort(w.van)} – ${dagKort(w.tot)}`}>{w.label}</th>)}
          </tr></thead>
          <tbody className="divide-y divide-gray-100">
            {rijen.map((r) => (
              <tr key={r.key}>
                <td className="px-2 py-1.5 font-medium" title={r.uitleg}>{r.label}</td>
                <td className="px-2 text-gray-600">{r.eigenaar ?? '—'}</td>
                <td className="px-2 text-right tabular-nums text-gray-600">{r.doel ? toon(r, r.doel) : '—'}</td>
                {r.waarden.map((v, i) => {
                  // Het doel van de belletjes telt pas vanaf de startweek.
                  const k = r.vanaf && d.weken[i].van < r.vanaf ? null : kleurVan(v, r.doel, i === laatste, !!r.lagerBeter)
                  return <td key={i} className={`px-1.5 text-right tabular-nums ${k === 'groen' ? 'text-green-800 font-semibold' : k === 'rood' ? 'text-red-700' : ''}`}>{k === 'rood' ? '▼ ' : ''}{toon(r, v)}</td>
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {bewerk && <ScorecardInstellen inst={d.instellingen} onSluit={() => setBewerk(false)} onBewaard={() => { setBewerk(false); laad() }} />}
    </section>
  )
}

function ScorecardInstellen({ inst, onSluit, onBewaard }: { inst: ScorecardInstellingen; onSluit: () => void; onBewaard: () => void }) {
  const MENSEN = useMensen()
  const [v, setV] = useState(inst)
  const begin = useRef(inst)
  const [bezig, setBezig] = useState(false)
  const zet = (k: string, p: Partial<ScorecardInstellingen[keyof ScorecardInstellingen]>) => setV((x) => ({ ...x, [k]: { ...x[k as keyof ScorecardInstellingen], ...p } }))
  return (
    <Venster titel="Eigenaars en doelen per week" onSluit={onSluit}>
      <div className="space-y-2 max-h-[60vh] overflow-y-auto">
        {CIJFERS.map((c) => (
          <div key={c.key} className="grid grid-cols-[1fr_110px_100px_auto] gap-2 items-center text-sm">
            <span className={v[c.key].aan ? '' : 'text-gray-400'}>{c.label}</span>
            {EIGENAAR_DOMEIN[c.key]
              ? <input className="input-base !py-1.5" disabled value="" placeholder={`Domein ${EIGENAAR_DOMEIN[c.key] === 'media' ? 'Media' : 'Solutions'}`} title="De verantwoordelijke van het domein (Instellingen → Werking)" aria-label={`Eigenaar ${c.label}`} />
              : <input className="input-base !py-1.5" list="ritme-mensen" value={v[c.key].eigenaar ?? ''} onChange={(e) => zet(c.key, { eigenaar: e.target.value || null })} placeholder="Eigenaar" aria-label={`Eigenaar ${c.label}`} />}
            <GetalInvoer className="input-base !py-1.5" waarde={v[c.key].doel} leeg={NaN} onWaarde={(n) => zet(c.key, { doel: Number.isNaN(n) ? null : n })} placeholder="Doel" aria-label={`Doel ${c.label}`} />
            <input type="checkbox" checked={v[c.key].aan} onChange={(e) => zet(c.key, { aan: e.target.checked })} aria-label={`${c.label} tonen`} />
          </div>
        ))}
      </div>
      <datalist id="ritme-mensen">{MENSEN.map((m) => <option key={m} value={m} />)}</datalist>
      <button type="button" disabled={bezig} onClick={async () => { setBezig(true); try { await api('/api/admin/ritme', { actie: 'scorecard.instellingen', instellingen: v, gezien: begin.current }); toast.success('Bewaard.'); onBewaard() } catch (e) { toast.error((e as Error).message) } finally { setBezig(false) } }} className="btn-primary w-full justify-center">{bezig && <Loader2 className="h-4 w-4 animate-spin" />}Bewaren</button>
    </Venster>
  )
}

// ── Weekoverleg ────────────────────────────────────────────────────────────

type Moment = { dag: number; van: string; duur_min: number; reeks_id: string | null }
const DAG_LANG = ['maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag']
type Notities = Partial<Record<AgendaKey, string>>
type Overleg = { week: string; notities: Notities; acties: Actiepunt[]; aanwezig: string[]; afgesloten_op: string | null; bijgewerkt_door: string | null; updated_at?: string | null }
/** Per week wat er bewaard staat en wat er in de tekstvakken staat. Enkel het verschil gaat naar de server, zodat notities van een collega blijven staan. */
type OverlegPerWeek = Record<string, { overleg: Overleg; notities: Notities }>

/** Een antwoord van de server bij zijn eigen week: wat er getypt en nog niet bewaard is, blijft staan. Een ouder antwoord dan wat we al hebben telt niet. */
function verwerk(perWeek: OverlegPerWeek, na: Overleg) {
  const was = perWeek[na.week]
  if (was && (na.updated_at ?? '') < (was.overleg.updated_at ?? '')) return was
  return (perWeek[na.week] = { overleg: na, notities: was ? notitiesNaLaden(was.notities, was.overleg, na) : na.notities })
}

function Weekoverleg({ perWeek }: { perWeek: MutableRefObject<OverlegPerWeek> }) {
  const MENSEN = useMensen()
  const [week, setWeek] = useState(maandagVan(vandaag()))
  const [d, setD] = useState<{ overleg: Overleg; notities: Notities; vorige: Overleg | null; metTaak: string[]; moment?: Moment } | null>(null)
  const [zetBezig, setZetBezig] = useState(false)
  const [mislukt, setMislukt] = useState(false)
  const [taakVoor, setTaakVoor] = useState<Actiepunt | null>(null)
  // De week die nu gekozen is en de week die op het scherm staat. Enkel het antwoord op de laatste vraag telt.
  const gekozen = useRef(week)
  const geladen = useRef(week)
  const vraag = useRef(0)
  const laad = useCallback((welke = gekozen.current) => {
    const deze = ++vraag.current
    const kies = (w: string) => { gekozen.current = w; setWeek(w) }
    kies(welke)
    setMislukt(false)
    api<{ overleg: Overleg; vorige: Overleg | null; metTaak: string[]; moment?: Moment }>(`/api/admin/ritme?deel=overleg&week=${welke}`).then((x) => {
      if (deze !== vraag.current) return
      geladen.current = welke
      setD({ ...x, ...verwerk(perWeek.current, x.overleg) })
    }).catch((e) => {
      toast.error(e.message)
      setMislukt(true)
      // Die week kwam er niet: dan blijft de week op het scherm de gekozen week.
      if (deze === vraag.current) kies(geladen.current)
    })
  }, [perWeek])
  useEffect(() => { laad() }, [laad])
  const post = async (b: Record<string, unknown>, ok?: string) => {
    try {
      // De week die op het scherm staat: na een klik op een andere week is dat nog even de vorige.
      const { overleg: na } = await api<{ overleg: Overleg }>('/api/admin/ritme', { week: d?.overleg.week ?? week, ...b })
      const nu = verwerk(perWeek.current, na)
      // Intussen een andere week geopend? Dan blijft dat scherm staan.
      setD((x) => (x?.overleg.week === na.week ? { ...x, ...nu } : x))
      if (ok) toast.success(ok)
      return true
    } catch (e) { toast.error((e as Error).message); return false }
  }
  if (!d) return <Laden mislukt={mislukt} opnieuw={() => laad()} />
  const { overleg: o, notities } = d
  const typ = (key: AgendaKey, tekst: string) => {
    const w = perWeek.current[o.week]
    w.notities = { ...w.notities, [key]: tekst }
    setD((x) => (x?.overleg.week === o.week ? { ...x, overleg: w.overleg, notities: w.notities } : x))
  }
  const vorigeOpen = (d.vorige?.acties ?? []).filter((a) => !a.klaar)
  const m = d.moment
  const zetVast = async () => {
    setZetBezig(true)
    try { const j = await api<{ nieuw: boolean }>('/api/admin/ritme', { actie: 'overleg.vast_moment' }); toast.success(j.nieuw ? 'Het weekoverleg staat vast in jullie agenda.' : 'Het vaste moment is aangepast.'); laad() } catch (e) { toast.error((e as Error).message) } finally { setZetBezig(false) }
  }
  return (
    <div className="space-y-3">
      {/* Versie 3, fase 4: de gebroken afspraken van de vennoten staan bovenaan het weekoverleg. */}
      <GebrokenVennoten />
      {m && (
        <div className="card-base flex items-center gap-2 flex-wrap text-sm">
          <span className="text-gray-700">{m.reeks_id ? 'Vast moment' : 'Voorstel'}: <b>{DAG_LANG[m.dag - 1]} {m.van}–{eindUur(m.van, m.duur_min)}</b>, de drie vennoten</span>
          <span className="flex-1" />
          <button type="button" disabled={zetBezig} onClick={zetVast} className={m.reeks_id ? 'btn-secondary text-xs' : 'btn-primary text-xs'}>{zetBezig && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{m.reeks_id ? 'Opnieuw vastzetten' : 'Vast moment instellen'}</button>
        </div>
      )}
      <div className="card-base flex items-center gap-2 flex-wrap">
        <button type="button" onClick={() => laad(plusDagen(week, -7))} className="h-8 w-8 rounded-lg hover:bg-gray-100 flex items-center justify-center" aria-label="Vorige week"><ChevronLeft className="h-4 w-4" /></button>
        {/* Altijd de week waarvan de notities hieronder staan: daar wordt ook naartoe bewaard. */}
        <span className="font-semibold text-sm">Week van {dagKort(o.week)}</span>
        <button type="button" onClick={() => laad(plusDagen(week, 7))} className="h-8 w-8 rounded-lg hover:bg-gray-100 flex items-center justify-center" aria-label="Volgende week"><ChevronRight className="h-4 w-4" /></button>
        {week !== o.week && <Loader2 className="h-4 w-4 animate-spin text-gray-400" />}
        <div className="flex gap-1 ml-2">{MENSEN.map((m) => { const aan = o.aanwezig.includes(m); return <button key={m} type="button" aria-pressed={aan} onClick={() => post({ actie: 'overleg.bewaar', aanwezig_wijzig: { naam: m, aan: !aan } })} className={`rounded-full px-2.5 py-0.5 text-xs border ${aan ? 'bg-black text-white border-black' : 'border-gray-200 text-gray-600'}`}>{m}</button> })}</div>
        <span className="flex-1" />
        {o.afgesloten_op ? <span className="text-xs text-green-800">Afgesloten {dagKort(o.afgesloten_op)}</span> : null}
        <button type="button" onClick={() => post({ actie: 'overleg.bewaar', afsluiten: !o.afgesloten_op }, o.afgesloten_op ? 'Weer open.' : 'Overleg afgesloten.')} className="btn-secondary text-xs">{o.afgesloten_op ? 'Weer openen' : 'Overleg afsluiten'}</button>
      </div>

      {vorigeOpen.length > 0 && (
        <div className="card-base">
          <div className="label-mono text-gray-500 mb-1">Open beloftes van vorige keer</div>
          <ul className="text-sm space-y-1">{vorigeOpen.map((a) => <li key={a.id} className="flex items-start gap-2"><span className="flex-1">{a.tekst} <span className="text-gray-500">· {a.wie}{a.aan_wie ? ` aan ${a.aan_wie}` : ''}{a.tegen ? ` · tegen ${dagKort(a.tegen)}` : ''}</span></span></li>)}</ul>
        </div>
      )}

      <div className="card-base space-y-3">
        {OVERLEG_AGENDA.filter((a) => !a.optioneel).map((a) => <AgendaPunt key={a.key} a={a} notities={notities} zet={(t) => typ(a.key, t)} />)}
        <details>
          <summary className="cursor-pointer text-sm text-gray-600">Andere punten</summary>
          <div className="mt-2 space-y-3">
            {OVERLEG_AGENDA.filter((a) => a.optioneel).map((a) => <AgendaPunt key={a.key} a={a} notities={notities} zet={(t) => typ(a.key, t)} />)}
          </div>
        </details>
        <div className="flex justify-end"><button type="button" disabled={!Object.keys(notitiesVerschil(notities, o.notities)).length} onClick={() => post({ actie: 'overleg.bewaar', notities: notitiesVerschil(notities, o.notities) }, 'Notities bewaard.')} className="btn-primary text-sm">Notities bewaren</button></div>
      </div>

      <div className="card-base space-y-2">
        <h3 className="font-semibold text-sm">Afspraken en beloftes</h3>
        <ul className="divide-y divide-gray-100">
          {o.acties.map((a) => {
            const taak = d.metTaak.includes(a.id)
            return (
              <li key={a.id} className="py-2 flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={!!a.klaar} onChange={(e) => post({ actie: 'overleg.actie_wijzig', id: a.id, klaar: e.target.checked })} aria-label={`${a.tekst} afvinken`} />
                <span className={`flex-1 ${a.klaar ? 'line-through text-gray-400' : ''}`}>{a.tekst}<span className="block text-xs text-gray-500">{a.wie}{a.aan_wie ? ` belooft aan ${a.aan_wie}` : ''}{a.tegen ? ` · tegen ${dagKort(a.tegen)}` : ''}{taak ? ' · taak gemaakt' : ''}</span></span>
                {!taak && !a.klaar && a.tegen && <DeadlineVerschuiven klein doel={{ soort: 'overleg', id: a.id, week: o.week }} deadline={zoneNaarIso(a.tegen, '23:59')} onKlaar={() => laad()} />}
                {!taak && !a.klaar && <button type="button" onClick={() => setTaakVoor(a)} className="text-xs inline-flex items-center gap-1 text-gray-600 hover:text-gray-900"><ListPlus className="h-3.5 w-3.5" />Taak</button>}
                <button type="button" onClick={() => post({ actie: 'overleg.actie_wijzig', id: a.id, weg: true })} className="h-7 w-7 rounded-lg hover:bg-gray-100 flex items-center justify-center text-gray-400" aria-label="Weghalen"><Trash2 className="h-3.5 w-3.5" /></button>
              </li>
            )
          })}
        </ul>
        <NieuwActiepunt onToevoegen={(b) => post({ actie: 'overleg.actie', ...b }, 'Toegevoegd.')} />
      </div>

      {taakVoor && (
        <Venster titel="Taak maken" onSluit={() => setTaakVoor(null)}>
          <NieuweTaak basis="/api/admin/taken" waarbij="opvolging" standaardMerk={null} kader={false} voorstellen={[taakVoor.tekst]} standaardDeadline={taakVoor.tegen}
            extra={{ opvolg_ref: `overleg:${taakVoor.id}`, ...(taakVoor.aan_wie ? { beloofd_aan: taakVoor.aan_wie } : {}) }}
            onSluit={() => setTaakVoor(null)} onKlaar={() => { setTaakVoor(null); laad() }} />
        </Venster>
      )}
    </div>
  )
}

function AgendaPunt({ a, notities, zet }: { a: (typeof OVERLEG_AGENDA)[number]; notities: Partial<Record<AgendaKey, string>>; zet: (t: string) => void }) {
  const kop = <span className="text-sm font-semibold">{a.label} <span className="text-gray-400 font-normal">· {a.min} min</span></span>
  if (a.key === 'scorecard') return <details><summary className="cursor-pointer">{kop}</summary><div className="mt-2"><Scorecard compact /></div></details>
  if (a.key === 'beslissingen') return <details><summary className="cursor-pointer">{kop}</summary><div className="mt-2"><Beslissingen /></div></details>
  return (
    <label className="block">
      {kop}
      <textarea className="input-base mt-1" rows={a.key === 'problemen' || a.key === 'beloftes' ? 4 : 2} value={notities[a.key] ?? ''} onChange={(e) => zet(e.target.value)} />
    </label>
  )
}

function NieuwActiepunt({ onToevoegen }: { onToevoegen: (b: Record<string, unknown>) => Promise<boolean> }) {
  const MENSEN = useMensen()
  const [v, setV] = useState({ tekst: '', wie: '', aan_wie: '', tegen: '' })
  const [bezig, setBezig] = useState(false)
  const voegToe = async () => {
    setBezig(true)
    if (await onToevoegen(v)) setV({ tekst: '', wie: '', aan_wie: '', tegen: '' })
    setBezig(false)
  }
  return (
    <div className="grid gap-2 sm:grid-cols-[1fr_110px_120px_140px_auto] items-center">
      <input className="input-base" value={v.tekst} onChange={(e) => setV({ ...v, tekst: e.target.value })} placeholder="Wat?" aria-label="Wat" />
      <input className="input-base" list="ritme-mensen-2" value={v.wie} onChange={(e) => setV({ ...v, wie: e.target.value })} placeholder="Wie?" aria-label="Wie" />
      <input className="input-base" list="ritme-mensen-2" value={v.aan_wie} onChange={(e) => setV({ ...v, aan_wie: e.target.value })} placeholder="Aan wie?" aria-label="Aan wie" />
      <input type="date" className="input-base" value={v.tegen} onChange={(e) => setV({ ...v, tegen: e.target.value })} aria-label="Tegen wanneer" />
      <button type="button" disabled={bezig} onClick={voegToe} className="btn-secondary text-sm"><Plus className="h-4 w-4" />Toevoegen</button>
      <datalist id="ritme-mensen-2">{MENSEN.map((m) => <option key={m} value={m} />)}</datalist>
    </div>
  )
}

// ── Kwartaaldoelen ─────────────────────────────────────────────────────────

type Doel = { id: string; kwartaal: string; titel: string; bedrijf: string | null; eigenaar: string; status: string; notitie: string | null }
const STATUS_KLEUR: Record<string, string> = { op_schema: 'bg-green-50 text-green-800 border-green-200', achter: 'bg-red-50 text-red-700 border-red-200', af: 'bg-gray-900 text-white border-gray-900', niet_gehaald: 'bg-gray-100 text-gray-500 border-gray-200' }
const BEDRIJF: Record<string, string> = { nextgenmedia: 'NextGenMedia', nextgensolutions: 'NextGenSolutions' }

function Kwartaaldoelen() {
  const [kw, setKw] = useState(kwartaalVan(vandaag()))
  // Elk antwoord bij zijn eigen kwartaal: onder de kop staan nooit de doelen van een ander.
  const [perKw, setPerKw] = useState<Record<string, Doel[]>>({})
  const lijst = perKw[kw]
  const [bewerk, setBewerk] = useState<Doel | 'nieuw' | null>(null)
  const [mislukt, setMislukt] = useState(false)
  const laad = useCallback(() => { setMislukt(false); api<{ doelen: Doel[] }>(`/api/admin/ritme?deel=doelen&kwartaal=${kw}`).then((j) => setPerKw((x) => ({ ...x, [kw]: j.doelen }))).catch((e) => { setMislukt(true); toast.error(e.message) }) }, [kw])
  useEffect(() => { laad() }, [laad])
  const vorigKw = (k: string) => { const [j, q] = [Number(k.slice(0, 4)), Number(k.slice(6))]; return q === 1 ? `${j - 1}-Q4` : `${j}-Q${q - 1}` }
  const perEigenaar = new Map<string, Doel[]>()
  for (const d of lijst ?? []) perEigenaar.set(d.eigenaar, [...(perEigenaar.get(d.eigenaar) ?? []), d])
  return (
    <div className="card-base space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <button type="button" onClick={() => setKw(vorigKw(kw))} className="h-8 w-8 rounded-lg hover:bg-gray-100 flex items-center justify-center" aria-label="Vorig kwartaal"><ChevronLeft className="h-4 w-4" /></button>
        <span className="font-semibold text-sm">{kw.replace('-', ' ')}</span>
        <button type="button" onClick={() => setKw(volgendKwartaal(kw))} className="h-8 w-8 rounded-lg hover:bg-gray-100 flex items-center justify-center" aria-label="Volgend kwartaal"><ChevronRight className="h-4 w-4" /></button>
        <span className="flex-1" />
        <button type="button" onClick={() => setBewerk('nieuw')} className="btn-primary text-sm"><Plus className="h-4 w-4" />Doel</button>
      </div>
      {!lijst ? <Laden mislukt={mislukt} opnieuw={laad} klein /> : !lijst.length ? <p className="text-sm text-gray-500">Nog geen doelen voor dit kwartaal.</p> : (
        [...perEigenaar.entries()].map(([wie, l]) => (
          <div key={wie}>
            <div className="label-mono text-gray-500 mb-1">{wie}</div>
            <ul className="space-y-1">{l.map((d) => (
              <li key={d.id} className="flex items-center gap-2 text-sm">
                <span className={`text-[11px] border rounded-full px-2 py-0.5 shrink-0 ${STATUS_KLEUR[d.status] ?? ''}`}>{DOEL_STATUS.find((s) => s.key === d.status)?.label}</span>
                <button type="button" onClick={() => setBewerk(d)} className="flex-1 text-left hover:underline">{d.titel}{d.bedrijf ? <span className="text-xs text-gray-500"> · {BEDRIJF[d.bedrijf]}</span> : null}</button>
              </li>
            ))}</ul>
          </div>
        ))
      )}
      {bewerk && <DoelVenster d={bewerk === 'nieuw' ? null : bewerk} kwartaal={kw} onSluit={() => setBewerk(null)} onBewaard={() => { setBewerk(null); laad() }} />}
    </div>
  )
}

function DoelVenster({ d, kwartaal, onSluit, onBewaard }: { d: Doel | null; kwartaal: string; onSluit: () => void; onBewaard: () => void }) {
  const MENSEN = useMensen()
  const [v, setV] = useState({ titel: d?.titel ?? '', eigenaar: d?.eigenaar ?? '', bedrijf: d?.bedrijf ?? '', status: d?.status ?? 'op_schema', notitie: d?.notitie ?? '' })
  const begin = useRef(v)
  const [bezig, setBezig] = useState(false)
  const doe = async (b: Record<string, unknown>) => { setBezig(true); try { await api('/api/admin/ritme', b); toast.success('Bewaard.'); onBewaard() } catch (e) { toast.error((e as Error).message) } finally { setBezig(false) } }
  return (
    <Venster titel={d ? 'Doel aanpassen' : 'Nieuw kwartaaldoel'} onSluit={onSluit}>
      <input className="input-base" value={v.titel} onChange={(e) => setV({ ...v, titel: e.target.value })} placeholder="Bv. 5 nieuwe retainerklanten bij Media" aria-label="Doel" autoFocus />
      <div className="grid grid-cols-2 gap-2">
        <input className="input-base" list="ritme-mensen-3" value={v.eigenaar} onChange={(e) => setV({ ...v, eigenaar: e.target.value })} placeholder="Eigenaar" aria-label="Eigenaar" />
        <select className="input-base" value={v.bedrijf} onChange={(e) => setV({ ...v, bedrijf: e.target.value })} aria-label="Bedrijf"><option value="">Beide bedrijven</option><option value="nextgenmedia">NextGenMedia</option><option value="nextgensolutions">NextGenSolutions</option></select>
      </div>
      <div className="flex gap-1 flex-wrap">{DOEL_STATUS.map((s) => <button key={s.key} type="button" onClick={() => setV({ ...v, status: s.key })} className={`rounded-full px-2.5 py-1 text-xs border ${v.status === s.key ? 'bg-black text-white border-black' : 'border-gray-200'}`}>{s.label}</button>)}</div>
      <textarea className="input-base" rows={3} value={v.notitie} onChange={(e) => setV({ ...v, notitie: e.target.value })} placeholder="Notitie (optioneel)" aria-label="Notitie" />
      <datalist id="ritme-mensen-3">{MENSEN.map((m) => <option key={m} value={m} />)}</datalist>
      <div className="flex gap-2">
        {d && <button type="button" disabled={bezig} onClick={async () => { if ((await zekerWeten('Doel archiveren?'))) void doe({ actie: 'doel.archiveer', id: d.id }) }} className="btn-secondary text-sm">Archiveren</button>}
        <button type="button" disabled={bezig} onClick={() => doe(d ? { actie: 'doel.wijzig', id: d.id, ...enkelGewijzigd(v, begin.current) } : { actie: 'doel.nieuw', kwartaal, ...v })} className="btn-primary flex-1 justify-center">{bezig && <Loader2 className="h-4 w-4 animate-spin" />}Bewaren</button>
      </div>
    </Venster>
  )
}

// ── Beslissingen ───────────────────────────────────────────────────────────

type Reactie = { id: string; naam: string | null; tekst: string; created_at: string }
type Beslissing = { id: string; titel: string; toelichting: string | null; uitleg?: string | null; bedrijf: string | null; voorgesteld_door: string | null; status: string; beslist_op: string | null; created_at: string; domein?: string | null; eigenaar?: string | null; grootte?: string | null; bedrag?: number | null; groot_door?: string | null; stemmen: { auth_user_id: string; naam: string | null; stem: Stem }[]; reacties?: Reactie[] }
type Domeinen = Record<string, string>
const euroKort = (n: number) => n.toLocaleString('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })

function statusTekst(b: Beslissing): string {
  if (!b.eigenaar) return b.status === 'open' ? 'Wacht op de drie' : statusLabel(b.status)
  if (b.status === 'open') return `Wacht op ${b.eigenaar}`
  return b.status === 'aangenomen' ? `Beslist door ${b.eigenaar}` : `${b.eigenaar}: niet doen`
}

function Beslissingen() {
  const [lijst, setLijst] = useState<Beslissing[] | null>(null)
  const [ik, setIk] = useState<string | null>(null)
  const [domeinen, setDomeinen] = useState<Domeinen>({})
  const [drempel, setDrempel] = useState<number>(0)
  const [nieuw, setNieuw] = useState(false)
  const [mislukt, setMislukt] = useState(false)
  const laad = useCallback(() => { setMislukt(false); api<{ beslissingen: Beslissing[]; ik: string | null; domeinen: Domeinen; drempel: number }>('/api/admin/ritme?deel=beslissingen').then((j) => { setLijst(j.beslissingen); setIk(j.ik); setDomeinen(j.domeinen ?? {}); setDrempel(j.drempel ?? 0) }).catch((e) => { setMislukt(true); toast.error(e.message) }) }, [])
  useEffect(() => { laad() }, [laad])
  /** Geeft terug of het gelukt is, zodat getypte tekst blijft staan als de server weigert. */
  const doe = async (body: Record<string, unknown>, ok?: string) => { try { await api('/api/admin/ritme', body); if (ok) toast.success(ok); laad(); return true } catch (e) { toast.error((e as Error).message); return false } }
  return (
    <div className="card-base space-y-3">
      <div className="flex items-center justify-between"><h2 className="font-semibold">Beslissingen</h2><button type="button" onClick={() => setNieuw(true)} className="btn-primary text-sm"><Plus className="h-4 w-4" />Beslissing</button></div>
      <p className="text-xs text-gray-500">Klein: de verantwoordelijke beslist. Groot{drempel ? ` (boven ${euroKort(drempel)})` : ''}: jullie drie, unaniem.</p>
      {!lijst ? <Laden mislukt={mislukt} opnieuw={laad} klein /> : !lijst.length ? <p className="text-sm text-gray-500">Nog geen beslissingen.</p> : (
        <ul className="divide-y divide-gray-100">
          {lijst.map((b) => <BeslissingRij key={b.id} b={b} ik={ik} doe={doe} />)}
        </ul>
      )}
      {nieuw && <BeslissingVenster ik={ik} domeinen={domeinen} drempel={drempel} onSluit={() => setNieuw(false)} onBewaard={() => { setNieuw(false); laad() }} />}
    </div>
  )
}

function BeslissingRij({ b, ik, doe }: { b: Beslissing; ik: string | null; doe: (body: Record<string, unknown>, ok?: string) => Promise<boolean> }) {
  const [reactie, setReactie] = useState('')
  const [plaatst, setPlaatst] = useState(false)
  const klein = !!b.eigenaar
  const uitleg = b.uitleg ?? b.toelichting
  const beslis = async (besluit: 'ja' | 'nee') => {
    // Zonder uitleg weigert de server: de andere twee moeten weten waarom.
    const reden = uitleg ? '' : await vraagTekst('Waarom? Een korte uitleg, zodat de andere twee het weten.')
    if (reden === null) return
    void doe({ actie: 'beslissing.beslis', id: b.id, besluit, ...(reden ? { uitleg: reden } : {}) })
  }
  const kleur = b.status === 'aangenomen' ? 'bg-green-50 text-green-800 border-green-200' : b.status === 'verworpen' || b.status === 'niet_aangenomen' ? 'bg-red-50 text-red-700 border-red-200' : 'border-gray-200 text-gray-600'
  return (
    <li className="py-2.5 space-y-1.5">
      <div className="flex items-center gap-2 flex-wrap">
        <span className={`text-[11px] border rounded-full px-2 py-0.5 ${kleur}`}>{statusTekst(b)}</span>
        <span className="text-[11px] rounded-full bg-gray-100 px-2 py-0.5 text-gray-700">{klein ? 'Klein' : 'Groot'}</span>
        <span className="font-medium text-sm flex-1 min-w-[10rem]">{b.titel}</span>
        <span className="text-xs text-gray-500">{domeinLabel(b.domein)}{typeof b.bedrag === 'number' ? ` · ${euroKort(b.bedrag)}` : ''} · {b.voorgesteld_door} · {dagKort(b.created_at)}</span>
      </div>
      {uitleg && <p className="text-sm text-gray-700 whitespace-pre-wrap">{uitleg}</p>}
      {b.groot_door && !klein && <p className="text-xs text-gray-500">Als groot aangeduid door {b.groot_door}.</p>}
      <div className="flex items-center gap-2 flex-wrap text-xs">
        {!klein && b.stemmen.map((s) => <span key={s.auth_user_id} className="rounded-full border border-gray-200 px-2 py-0.5">{s.naam}: {s.stem}</span>)}
        {!klein && b.status === 'open' && (['voor', 'tegen'] as Stem[]).map((s) => <button key={s} type="button" onClick={() => doe({ actie: 'beslissing.stem', id: b.id, stem: s })} className="btn-secondary !py-1 text-xs">{s === 'voor' ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}{s === 'voor' ? 'Voor' : 'Tegen'}</button>)}
        {klein && b.status === 'open' && isEigenaar(b.eigenaar ?? null, ik) && (<>
          <button type="button" onClick={() => beslis('ja')} className="btn-secondary !py-1 text-xs"><Check className="h-3 w-3" />Beslist</button>
          <button type="button" onClick={() => beslis('nee')} className="btn-secondary !py-1 text-xs"><X className="h-3 w-3" />Niet doen</button>
        </>)}
        {klein && <button type="button" onClick={async () => { if ((await zekerWeten('Als groot aanduiden? Dan beslissen jullie met drie, unaniem.'))) void doe({ actie: 'beslissing.groot', id: b.id }, 'Nu een grote beslissing.') }} className="btn-secondary !py-1 text-xs">Dit is groot</button>}
      </div>
      {!!b.reacties?.length && (
        <ul className="space-y-0.5 pl-3 border-l-2 border-gray-100">
          {b.reacties.map((r) => <li key={r.id} className="text-xs text-gray-700"><span className="font-semibold">{r.naam}</span> · {dagKort(r.created_at)}: {r.tekst}</li>)}
        </ul>
      )}
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (plaatst || reactie.trim().length < 2) return; setPlaatst(true); void doe({ actie: 'beslissing.reactie', id: b.id, tekst: reactie }).then((ok) => { setPlaatst(false); if (ok) setReactie('') }) }}>
        <input className="input-base !py-1 text-xs flex-1" value={reactie} onChange={(e) => setReactie(e.target.value)} placeholder="Reageren" aria-label="Reageren" />
        {reactie.trim().length >= 2 && <button type="submit" disabled={plaatst} className="btn-secondary !py-1 text-xs">Plaatsen</button>}
      </form>
    </li>
  )
}

function BeslissingVenster({ ik, domeinen, drempel, onSluit, onBewaard }: { ik: string | null; domeinen: Domeinen; drempel: number; onSluit: () => void; onBewaard: () => void }) {
  const [v, setV] = useState({ titel: '', uitleg: '', bedrijf: '', domein: 'meerdere', bedrag: '', groot: false })
  const [bezig, setBezig] = useState(false)
  const bedrag = leesBeslisBedrag(v.bedrag)
  const grootte = grootteVan({ domein: v.domein, bedrag: bedrag === 'fout' ? null : bedrag, groot: v.groot }, drempel)
  const verantwoordelijke = grootte === 'klein' && v.domein !== 'meerdere' ? domeinen[v.domein] ?? null : null
  const zelf = !!verantwoordelijke && isEigenaar(verantwoordelijke, ik)
  // Een bedrag dat we niet kunnen lezen zegt niets over klein of groot: eerst rechtzetten.
  const knop = bedrag === 'fout' ? 'Voorleggen' : zelf ? 'Beslissen' : verantwoordelijke ? `Voorleggen aan ${verantwoordelijke}` : 'Voorleggen aan de drie'
  const uitlegTekst = bedrag === 'fout' ? BEDRAG_FOUT : grootte === 'groot'
    ? 'Groot: jullie beslissen met drie. Drie keer voor is aangenomen, één keer tegen is niet aangenomen.'
    : zelf ? 'Klein en jouw domein: het is meteen beslist. De andere twee zien het en kunnen reageren.' : `${verantwoordelijke} beslist hierover.`
  return (
    <Venster titel="Beslissing" onSluit={onSluit}>
      <input className="input-base" value={v.titel} onChange={(e) => setV({ ...v, titel: e.target.value })} placeholder="Wat beslissen we?" aria-label="Beslissing" autoFocus />
      <textarea className="input-base" rows={4} value={v.uitleg} onChange={(e) => setV({ ...v, uitleg: e.target.value })} placeholder="Korte uitleg: waarom, wat kost het, wat als we het niet doen" aria-label="Uitleg" />
      <select className="input-base" value={v.domein} onChange={(e) => setV({ ...v, domein: e.target.value })} aria-label="Domein">
        {DOMEINEN.map((d) => <option key={d.key} value={d.key}>{d.label}{domeinen[d.key] ? ` · ${domeinen[d.key]}` : ''}</option>)}
        <option value="meerdere">Meerdere domeinen</option>
      </select>
      <div className="grid sm:grid-cols-2 gap-2">
        <input className="input-base" inputMode="decimal" value={v.bedrag} onChange={(e) => setV({ ...v, bedrag: e.target.value })} placeholder="Bedrag (excl. btw, als er een is)" aria-label="Bedrag" />
        <select className="input-base" value={v.bedrijf} onChange={(e) => setV({ ...v, bedrijf: e.target.value })} aria-label="Bedrijf"><option value="">Beide bedrijven</option><option value="nextgenmedia">NextGenMedia</option><option value="nextgensolutions">NextGenSolutions</option></select>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.groot} onChange={(e) => setV({ ...v, groot: e.target.checked })} />Dit is een grote beslissing</label>
      <p className={`text-xs ${bedrag === 'fout' ? 'text-red-700' : 'text-gray-500'}`}>{uitlegTekst}</p>
      <button type="button" disabled={bezig} onClick={async () => { setBezig(true); try { await api('/api/admin/ritme', { actie: 'beslissing.nieuw', ...v, bedrag: v.bedrag.trim() || null }); toast.success(zelf ? 'Beslist.' : 'Voorgelegd.'); onBewaard() } catch (e) { toast.error((e as Error).message) } finally { setBezig(false) } }} className="btn-primary w-full justify-center">{bezig && <Loader2 className="h-4 w-4 animate-spin" />}{knop}</button>
    </Venster>
  )
}

// ── Beloftes ───────────────────────────────────────────────────────────────

function Beloftes() {
  const [d, setD] = useState<{ beloftes: Belofte[]; vandaag: string } | null>(null)
  const [mislukt, setMislukt] = useState(false)
  const laadB = useCallback(() => { setMislukt(false); api<{ beloftes: Belofte[]; vandaag: string }>('/api/admin/ritme?deel=beloftes').then(setD).catch((e) => { setMislukt(true); toast.error(e.message) }) }, [])
  useEffect(() => { laadB() }, [laadB])
  if (!d) return <Laden mislukt={mislukt} opnieuw={laadB} />
  const groepen = beloftesPerPersoon(d.beloftes, d.vandaag)
  return (
    <div className="card-base space-y-3">
      <h2 className="font-semibold">Beloftes per persoon</h2>
      <p className="text-xs text-gray-500">Wie wat beloofde, aan wie en tegen wanneer: uit het weekoverleg en uit taken met "beloofd aan".</p>
      {!groepen.length ? <p className="text-sm text-gray-500">Geen open beloftes.</p> : groepen.map((g) => (
        <div key={g.wie}>
          <div className="flex items-baseline gap-2"><span className="font-semibold text-sm">{g.wie}</span><span className="text-xs text-gray-500">{g.open} open{g.teLaat ? ` · ${g.teLaat} te laat` : ''}</span></div>
          <ul className="mt-1 space-y-0.5">{g.lijst.map((b) => <li key={b.id} className="text-sm flex flex-wrap gap-x-2 gap-y-0.5"><span className="flex-1 min-w-0">{b.wat} <span className="text-gray-500">· aan {b.aan_wie}</span></span>{b.tegen && <span className={`text-xs shrink-0 ${b.teLaat ? 'text-red-700 font-semibold' : 'text-gray-500'}`}>{b.teLaat ? 'te laat · ' : ''}{dagKort(b.tegen)}</span>}{b.tegen && !b.klaar && b.bron && <DeadlineVerschuiven klein doel={b.bron === 'overleg' ? { soort: 'overleg', id: b.id, week: b.week } : { soort: 'team_taak', id: b.id }} deadline={zoneNaarIso(b.tegen, b.bron === 'overleg' ? '23:59' : '17:00')} onKlaar={() => laadB()} />}</li>)}</ul>
        </div>
      ))}
    </div>
  )
}

// ── Gebroken afspraken van de vennoten (versie 3, fase 4) ───────────────────

function GebrokenVennoten() {
  const [d, setD] = useState<{ lijst: { id: string; naam: string | null; titel: string; deadline: string; nieuwe_afspraak: string | null }[]; telperiode: number } | null>(null)
  useEffect(() => { api<NonNullable<typeof d>>('/api/admin/medewerkers?deel=vennoten').then(setD).catch(() => setD(null)) }, [])
  if (!d?.lijst.length) return null
  return (
    <div className="card-base ring-1 ring-red-200">
      <div className="label-mono text-red-700 mb-1">Gebroken afspraken van vennoten, laatste {d.telperiode} dagen</div>
      <ul className="text-sm space-y-1">{d.lijst.map((g) => <li key={g.id}><b>{(g.naam ?? '').split(' ')[0]}</b>: {g.titel} <span className="text-gray-500">· deadline {dagKort(new Date(g.deadline).toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' }))}{g.nieuwe_afspraak ? ` · nieuwe afspraak: ${g.nieuwe_afspraak}` : ''}</span></li>)}</ul>
    </div>
  )
}

// ── Bouwsteen ──────────────────────────────────────────────────────────────

function Venster({ titel, onSluit, children }: { titel: string; onSluit: () => void; children: React.ReactNode }) {
  return (
    <NaarBody>
      <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onSluit}>
        <div className="bg-white w-full sm:max-w-xl rounded-t-2xl sm:rounded-2xl p-5 space-y-3 max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={titel}>
          <div className="flex items-center justify-between"><h3 className="font-semibold">{titel}</h3><button type="button" onClick={onSluit} aria-label="Sluiten" className="h-8 w-8 rounded-lg hover:bg-gray-100 flex items-center justify-center"><X className="h-4 w-4" /></button></div>
          {children}
        </div>
      </div>
    </NaarBody>
  )
}
