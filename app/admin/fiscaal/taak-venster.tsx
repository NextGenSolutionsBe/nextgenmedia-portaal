'use client'

import { zekerWeten } from '@/lib/bevestig'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { AlertTriangle, ExternalLink, Info, Link2, Loader2, Paperclip, Plus, Trash2, X, CalendarDays } from 'lucide-react'
import { NaarBody } from '@/components/admin/naar-body'
import {
  CATEGORIEEN, ONDERNEMINGEN, VARIANTEN, VVPR_LABELS, LEGE_VARIANTEN, herhalingLabel, kleurVan, leesBedrag, leesHerinneringen, rodeWaarschuwing,
  resterend, statussenVoor, datumLang, type FiscaleTaak, type DeadlineVarianten,
} from '@/lib/fiscaal/model'
import { laadTaakBestandOp, voegTaakLinkToe, LinkInvoer, uitPlaksel } from '@/app/admin/agenda/bijlagen'
import { actie as agendaActie } from '@/app/admin/agenda/gedeeld'
import { enkelGewijzigd } from '@/lib/enkel-gewijzigd'
import { KLEUR, api, vandaag, type Data } from './gedeeld'
import { LaadFout } from '@/components/ui/laad-fout'

type Vorm = {
  titel: string; onderneming: string; categorie: string; aangifteperiode: string; startdatum: string; wettelijke_deadline: string; interne_deadline: string
  deadline_te_bevestigen: boolean; status: string; verantwoordelijke: string; boekhouder: string; bedrag_te_betalen: string; bedrag_terug: string
  betaaldatum: string; indieningsdatum: string; notities: string; platform_link: string; terugbetaling_aangevraagd: boolean
  bevestigd_door_boekhouder: boolean; betaling_uitgevoerd: boolean; checklist: { tekst: string; af: boolean }[]; herinneringen: string
  labels: string[]; deadline_varianten: DeadlineVarianten | null
}
const bedragTekst = (n: number | null) => (n == null ? '' : n.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
const vanTaak = (t: FiscaleTaak): Vorm => ({
  titel: t.titel, onderneming: t.onderneming, categorie: t.categorie, aangifteperiode: t.aangifteperiode ?? '', startdatum: t.startdatum ?? '',
  wettelijke_deadline: t.wettelijke_deadline ?? '', interne_deadline: t.interne_deadline ?? '', deadline_te_bevestigen: t.deadline_te_bevestigen,
  status: t.status, verantwoordelijke: t.verantwoordelijke ?? '', boekhouder: t.boekhouder ?? '', bedrag_te_betalen: bedragTekst(t.bedrag_te_betalen),
  bedrag_terug: bedragTekst(t.bedrag_terug), betaaldatum: t.betaaldatum ?? '', indieningsdatum: t.indieningsdatum ?? '', notities: t.notities ?? '',
  platform_link: t.platform_link ?? '', terugbetaling_aangevraagd: t.terugbetaling_aangevraagd, bevestigd_door_boekhouder: t.bevestigd_door_boekhouder,
  betaling_uitgevoerd: t.betaling_uitgevoerd, checklist: t.checklist, herinneringen: t.herinneringen.join(', '), labels: t.labels,
  deadline_varianten: t.deadline_varianten,
})

/** Wat veranderde tegenover de taak (enkel dat gaat naar de server). */
function verschil(t: FiscaleTaak, v: Vorm): Record<string, unknown> | string {
  const o = vanTaak(t)
  const uit: Record<string, unknown> = {}
  const tekst = ['titel', 'onderneming', 'categorie', 'aangifteperiode', 'startdatum', 'wettelijke_deadline', 'interne_deadline', 'status', 'verantwoordelijke', 'boekhouder', 'betaaldatum', 'indieningsdatum', 'notities', 'platform_link'] as const
  for (const k of tekst) if (v[k] !== o[k]) uit[k] = v[k] || null
  for (const k of ['deadline_te_bevestigen', 'terugbetaling_aangevraagd', 'bevestigd_door_boekhouder', 'betaling_uitgevoerd'] as const) if (v[k] !== o[k]) uit[k] = v[k]
  for (const k of ['bedrag_te_betalen', 'bedrag_terug'] as const) if (v[k] !== o[k]) {
    const b = leesBedrag(v[k])
    if (b === undefined) return 'Ongeldig bedrag. Schrijf het zoals 1.250,00.'
    uit[k] = b
  }
  if (JSON.stringify(v.checklist) !== JSON.stringify(o.checklist)) uit.checklist = v.checklist
  if (JSON.stringify(v.labels) !== JSON.stringify(o.labels)) uit.labels = v.labels
  if (JSON.stringify(v.deadline_varianten) !== JSON.stringify(o.deadline_varianten)) uit.deadline_varianten = v.deadline_varianten
  if (v.herinneringen !== o.herinneringen) {
    const h = leesHerinneringen(v.herinneringen.split(/[,;\s]+/).filter(Boolean))
    if (!h) return 'Ongeldige herinneringen. Schrijf het zoals 30, 14, 7, 3, 1, 0.'
    uit.herinneringen = h
  }
  return uit
}

export function TaakVenster({ taak, data, onSluit, onBewaard, onHerlaad }: { taak: FiscaleTaak; data: Data; onSluit: () => void; onBewaard: (t: FiscaleTaak) => void; onHerlaad: () => void }) {
  const [v, setV] = useState<Vorm>(() => vanTaak(taak))
  /** Komt de taak opnieuw binnen terwijl het venster openstaat, dan blijft enkel staan wat je zelf al veranderde. */
  const getoond = useRef(taak)
  useEffect(() => {
    const was = vanTaak(getoond.current)
    getoond.current = taak
    setV((x) => ({ ...vanTaak(taak), ...enkelGewijzigd(x, was) }))
  }, [taak])
  const [bezig, setBezig] = useState(false)
  const [nieuwPunt, setNieuwPunt] = useState('')
  const zet = <K extends keyof Vorm>(k: K, w: Vorm[K]) => setV((x) => ({ ...x, [k]: w }))
  const diff = useMemo(() => verschil(taak, v), [taak, v])
  const gewijzigd = typeof diff === 'string' || Object.keys(diff).length > 0
  const vandaagDag = vandaag()
  const k = kleurVan(taak, vandaagDag)
  const opvolging = taak.soort === 'opvolging'
  const plaatshouder = taak.sleutel.startsWith('plh:')
  const gestopt = data.instellingen.series_uit.includes(taak.serie)
  const herhaalbaar = taak.bron === 'generator' && !['eenmalig', 'gebeurtenis'].includes(taak.herhaling) && !plaatshouder

  const bewaar = async (extra?: Record<string, unknown>) => {
    const velden = extra ?? diff
    if (typeof velden === 'string') { toast.error(velden); return }
    if (!Object.keys(velden).length) return
    setBezig(true)
    try {
      const r = await api<{ taak: FiscaleTaak }>({ actie: 'taak.wijzig', id: taak.id, versie: taak.updated_at, velden })
      onBewaard(r.taak)
      setV(vanTaak(r.taak))
      toast.success('Bewaard')
      // De UBO-bevestiging en de goedkeuring van de jaarrekening zetten andere taken mee: alles herladen.
      if (r.taak.serie === 'ubo:bv' || r.taak.sleutel === 'ubow:bv:oprichting' || /:goedkeuren$/.test(r.taak.sleutel) || 'actief' in velden) onHerlaad()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren mislukt') } finally { setBezig(false) }
  }
  const herhaling = async () => {
    if (!gestopt && !(await zekerWeten('Herhaling stoppen? Wat er al staat blijft; er komen geen nieuwe taken van deze reeks meer bij.'))) return
    setBezig(true)
    try { await api({ actie: 'herhaling', serie: taak.serie, aan: gestopt }); toast.success(gestopt ? 'Herhaling hervat' : 'Herhaling gestopt'); onHerlaad() }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') } finally { setBezig(false) }
  }
  const sluit = async () => { if (gewijzigd && !(await zekerWeten('Je wijzigingen zijn nog niet bewaard. Toch sluiten?'))) return; onSluit() }

  useEffect(() => {
    const toets = (e: KeyboardEvent) => {
      if (e.key === 'Escape') sluit()
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void bewaar() }
    }
    window.addEventListener('keydown', toets)
    return () => window.removeEventListener('keydown', toets)
  })

  const wie = [...new Set([...data.personen, ...(taak.verantwoordelijke ? [taak.verantwoordelijke] : [])])].sort()
  const veld = 'block text-[11px] font-semibold text-gray-500 mb-1'

  return (
    <NaarBody>
      <div className="fixed inset-0 z-50 bg-black/30 flex justify-end" onMouseDown={(e) => { if (e.target === e.currentTarget) sluit() }}>
        <div className="h-full w-full max-w-2xl bg-white shadow-2xl flex flex-col" role="dialog" aria-modal="true" aria-label={taak.titel}>
          <div className="flex items-start gap-3 px-5 py-4 border-b border-gray-100">
            <span className={`mt-1 h-3 w-3 rounded-full shrink-0 ${KLEUR[k].streep}`} />
            <div className="min-w-0 flex-1">
              <input value={v.titel} onChange={(e) => zet('titel', e.target.value)} aria-label="Titel" className="w-full text-lg font-semibold bg-transparent outline-none focus:ring-0" />
              <div className="text-xs text-gray-500">{taak.categorie}{taak.aangifteperiode ? ` · ${taak.aangifteperiode}` : ''}{!taak.actief ? ' · Niet actief' : ''}</div>
            </div>
            <button type="button" onClick={sluit} className="h-8 w-8 rounded-lg hover:bg-gray-100 flex items-center justify-center" aria-label="Sluiten"><X className="h-4 w-4" /></button>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
            {rodeWaarschuwing(taak, vandaagDag) && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" />Wettelijke deadline {datumLang(taak.wettelijke_deadline!)} ({resterend(taak.wettelijke_deadline, vandaagDag).toLowerCase()}), nog niet ingediend of betaald.
              </div>
            )}
            {taak.uitleg && <div className="rounded-xl bg-gray-50 px-3 py-2 text-sm text-gray-700 flex gap-2"><Info className="h-4 w-4 shrink-0 mt-0.5 text-gray-500" /><span>{taak.uitleg}</span></div>}

            {!taak.actief && (
              <div className="rounded-xl border border-gray-200 px-3 py-3 flex flex-wrap items-center gap-3">
                <span className="text-sm text-gray-700 flex-1 min-w-[200px]">{plaatshouder ? 'Deze taken komen er vanzelf bij zodra de instelling aan staat.' : 'Deze taak is niet actief en staat niet in de kalender of de agenda.'}</span>
                {!plaatshouder && <button type="button" disabled={bezig} onClick={() => bewaar({ actief: true })} className="btn-primary text-sm">Activeren</button>}
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <label><span className={veld}>Status</span>
                <select value={v.status} onChange={(e) => zet('status', e.target.value)} className="input-base">
                  {statussenVoor(taak.soort).map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                </select>
              </label>
              <label><span className={veld}>Onderneming</span>
                <select value={v.onderneming} onChange={(e) => zet('onderneming', e.target.value)} className="input-base">
                  {ONDERNEMINGEN.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
                </select>
              </label>
              <label><span className={veld}>Categorie</span>
                <select value={v.categorie} onChange={(e) => zet('categorie', e.target.value)} className="input-base">
                  {CATEGORIEEN.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <label><span className={veld}>Aangifteperiode</span><input value={v.aangifteperiode} onChange={(e) => zet('aangifteperiode', e.target.value)} className="input-base" /></label>
              <label><span className={veld}>Startdatum</span><input type="date" value={v.startdatum} onChange={(e) => zet('startdatum', e.target.value)} className="input-base" /></label>
              {!opvolging && (
                <label><span className={veld}>Wettelijke deadline</span>
                  <input type="date" value={v.wettelijke_deadline} disabled={!!v.deadline_varianten} onChange={(e) => zet('wettelijke_deadline', e.target.value)} className="input-base" />
                </label>
              )}
              <label><span className={veld}>{opvolging ? 'Volgende opvolging' : 'Interne deadline'}</span><input type="date" value={v.interne_deadline} onChange={(e) => zet('interne_deadline', e.target.value)} className="input-base" /></label>
              {!opvolging && (
                <label className="flex items-center gap-2 text-sm sm:pt-5">
                  <input type="checkbox" checked={v.deadline_te_bevestigen} onChange={(e) => zet('deadline_te_bevestigen', e.target.checked)} />Deadline nog te bevestigen
                </label>
              )}
            </div>

            {v.deadline_varianten && (
              <div className="rounded-xl border border-gray-200 p-3 space-y-2">
                <div className="text-sm font-semibold">Deadline per manier van indienen</div>
                {VARIANTEN.map((x) => (
                  <div key={x.key} className="flex flex-wrap items-center gap-2">
                    <label className="flex items-center gap-2 text-sm flex-1 min-w-[220px]">
                      <input type="radio" name="variant" checked={v.deadline_varianten?.gekozen === x.key} onChange={() => zet('deadline_varianten', { ...(v.deadline_varianten ?? LEGE_VARIANTEN), gekozen: x.key })} />{x.label}
                    </label>
                    <input type="date" value={v.deadline_varianten?.[x.key] ?? ''} aria-label={x.label} onChange={(e) => zet('deadline_varianten', { ...(v.deadline_varianten ?? LEGE_VARIANTEN), [x.key]: e.target.value || null })} className="input-base w-auto" />
                  </div>
                ))}
                <p className="text-xs text-gray-500">De gekozen manier bepaalt de wettelijke deadline. Leeg = nog te bevestigen.</p>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <label><span className={veld}>Verantwoordelijke</span>
                <select value={v.verantwoordelijke} onChange={(e) => zet('verantwoordelijke', e.target.value)} className="input-base">
                  <option value="">Niemand</option>
                  {wie.map((w) => <option key={w} value={w}>{w}</option>)}
                </select>
              </label>
              <label><span className={veld}>Boekhouder</span><input value={v.boekhouder} onChange={(e) => zet('boekhouder', e.target.value)} className="input-base" /></label>
              {!opvolging && <>
                <label><span className={veld}>Bedrag te betalen</span><input inputMode="decimal" value={v.bedrag_te_betalen} onChange={(e) => zet('bedrag_te_betalen', e.target.value)} placeholder="0,00" className="input-base" /></label>
                <label><span className={veld}>Bedrag terug te krijgen</span><input inputMode="decimal" value={v.bedrag_terug} onChange={(e) => zet('bedrag_terug', e.target.value)} placeholder="0,00" className="input-base" /></label>
              </>}
              <label><span className={veld}>Betaaldatum</span><input type="date" value={v.betaaldatum} onChange={(e) => zet('betaaldatum', e.target.value)} className="input-base" /></label>
              {!opvolging && <label><span className={veld}>Indieningsdatum</span><input type="date" value={v.indieningsdatum} onChange={(e) => zet('indieningsdatum', e.target.value)} className="input-base" /></label>}
            </div>

            {!opvolging && (
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {([['terugbetaling_aangevraagd', 'Terugbetaling aangevraagd'], ['bevestigd_door_boekhouder', 'Bevestigd door boekhouder'], ['betaling_uitgevoerd', 'Betaling uitgevoerd']] as const).map(([key, l]) => (
                  <label key={key} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v[key]} onChange={(e) => zet(key, e.target.checked)} />{l}</label>
                ))}
              </div>
            )}

            {taak.categorie === 'Dividenden' && (
              <div><span className={veld}>Labels</span>
                <div className="flex flex-wrap gap-2">
                  {VVPR_LABELS.map((l) => (
                    <button key={l} type="button" onClick={() => zet('labels', v.labels.includes(l) ? v.labels.filter((x) => x !== l) : [...v.labels, l])}
                      className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset ${v.labels.includes(l) ? 'bg-gray-900 text-white ring-gray-900' : 'ring-gray-200 text-gray-700'}`}>{l}</button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div><span className={veld}>Herhaling</span>
                <div className="flex items-center gap-2 text-sm">
                  <span>{gestopt && herhaalbaar ? 'Gestopt' : herhalingLabel(taak.herhaling)}</span>
                  {herhaalbaar && <button type="button" disabled={bezig} onClick={herhaling} className="text-xs underline text-gray-600">{gestopt ? 'Hervatten' : 'Herhaling stoppen'}</button>}
                </div>
              </div>
              <label><span className={veld}>Herinneringen (dagen vóór de deadline)</span><input value={v.herinneringen} onChange={(e) => zet('herinneringen', e.target.value)} className="input-base" /></label>
            </div>

            <label className="block"><span className={veld}>Link naar overheidsplatform</span>
              <div className="flex gap-2">
                <input value={v.platform_link} onChange={(e) => zet('platform_link', e.target.value)} placeholder="https://…" className="input-base flex-1 min-w-0" />
                {taak.platform_link && <a href={taak.platform_link} target="_blank" rel="noopener noreferrer" className="btn-secondary text-sm shrink-0"><ExternalLink className="h-4 w-4" />Openen</a>}
              </div>
            </label>

            {(v.checklist.length > 0 || !opvolging) && (
              <div>
                <span className={veld}>Checklist {v.checklist.length > 0 && <span className="font-normal">· {v.checklist.filter((c) => c.af).length} van {v.checklist.length}</span>}</span>
                <ul className="space-y-1">
                  {v.checklist.map((c, i) => (
                    <li key={i} className="flex items-center gap-2 group">
                      <label className="flex items-center gap-2 text-sm flex-1 min-w-0">
                        <input type="checkbox" checked={c.af} onChange={(e) => zet('checklist', v.checklist.map((x, j) => (j === i ? { ...x, af: e.target.checked } : x)))} />
                        <span className={c.af ? 'line-through text-gray-400' : ''}>{c.tekst}</span>
                      </label>
                      <button type="button" onClick={() => zet('checklist', v.checklist.filter((_, j) => j !== i))} aria-label="Punt weghalen" className="opacity-0 group-hover:opacity-100 text-gray-400 hover:text-red-600"><Trash2 className="h-3.5 w-3.5" /></button>
                    </li>
                  ))}
                </ul>
                <div className="flex gap-2 mt-2">
                  <input value={nieuwPunt} onChange={(e) => setNieuwPunt(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && nieuwPunt.trim()) { e.preventDefault(); zet('checklist', [...v.checklist, { tekst: nieuwPunt.trim(), af: false }]); setNieuwPunt('') } }}
                    placeholder="Punt toevoegen" className="input-base !py-1.5 text-sm flex-1" />
                  <button type="button" disabled={!nieuwPunt.trim()} onClick={() => { zet('checklist', [...v.checklist, { tekst: nieuwPunt.trim(), af: false }]); setNieuwPunt('') }} className="btn-secondary !py-1.5 text-sm"><Plus className="h-4 w-4" /></button>
                </div>
              </div>
            )}

            <label className="block"><span className={veld}>Notities</span>
              <textarea value={v.notities} onChange={(e) => zet('notities', e.target.value)} rows={4} className="input-base" />
            </label>

            {taak.ag_item_id
              ? <Documenten itemId={taak.ag_item_id} />
              : <div className="text-xs text-gray-500">{taak.actief ? 'Documenten kan je toevoegen zodra de taak in de agenda staat (bij de volgende synchronisatie).' : 'Activeer de taak om documenten toe te voegen.'}</div>}
          </div>

          <div className="border-t border-gray-100 px-5 py-3 flex flex-wrap items-center gap-2">
            {taak.ag_item_id && <a href={`/admin/agenda?item=${taak.ag_item_id}`} className="btn-secondary text-sm"><CalendarDays className="h-4 w-4" />In de agenda</a>}
            {taak.actief && !plaatshouder && (taak.bron !== 'generator' || taak.sleutel.startsWith('cond:') || taak.sleutel.includes(':28150')) && (
              <button type="button" disabled={bezig} onClick={() => bewaar({ actief: false })} className="btn-secondary text-sm">Niet actief zetten</button>
            )}
            <div className="ml-auto flex items-center gap-2">
              <button type="button" onClick={sluit} className="btn-secondary text-sm">Sluiten</button>
              <button type="button" disabled={bezig || !gewijzigd} onClick={() => void bewaar()} className="btn-primary text-sm">{bezig && <Loader2 className="h-4 w-4 animate-spin" />}Bewaren</button>
            </div>
          </div>
        </div>
      </div>
    </NaarBody>
  )
}

type Bijlage = { id: string; naam: string; type: string | null; grootte: number | null; geupload_door: string | null; created_at: string; url?: string | null }

/** Bewijs en documenten: dezelfde bestanden en links als bij de taak in de agenda. */
function Documenten({ itemId }: { itemId: string }) {
  const [lijst, setLijst] = useState<Bijlage[] | null>(null)
  const [mislukt, setMislukt] = useState(false)
  const [bezig, setBezig] = useState<string | null>(null)
  const [linkOpen, setLinkOpen] = useState(false)
  const invoer = useRef<HTMLInputElement>(null)
  const laad = async () => {
    try {
      const r = await fetch(`/api/admin/agenda?item=${itemId}`, { cache: 'no-store' })
      if (!r.ok) throw new Error()
      setLijst(((await r.json()).bijlagen ?? []) as Bijlage[])
      setMislukt(false)
    } catch { setMislukt(true) }
  }
  useEffect(() => { void laad() }, [itemId]) // eslint-disable-line react-hooks/exhaustive-deps
  const laadOp = async (bestanden: FileList | File[] | null) => {
    const l = bestanden ? Array.from(bestanden) : []
    for (const f of l) {
      setBezig(f.name)
      try { await laadTaakBestandOp(itemId, f) } catch (e) { toast.error(`${f.name}: ${e instanceof Error ? e.message : 'opladen mislukt'}`) }
    }
    setBezig(null)
    if (invoer.current) invoer.current.value = ''
    void laad()
  }
  const link = async (url: string, naam: string | null) => {
    setBezig(naam || url)
    try { await voegTaakLinkToe(itemId, url, naam); setLinkOpen(false); void laad() } catch (e) { toast.error(e instanceof Error ? e.message : 'Link toevoegen mislukt'); return false } finally { setBezig(null) }
  }
  const weg = async (b: Bijlage) => {
    if (!(await zekerWeten(`"${b.naam}" weghalen? Het bestand zelf blijft bewaard.`))) return
    try { await agendaActie({ actie: 'bijlage.verwijder', id: b.id }); void laad() } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') }
  }
  return (
    <div onPaste={(e) => { if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return; const p = uitPlaksel(e); if (p.bestanden.length) { e.preventDefault(); void laadOp(p.bestanden) } else if (p.link) { e.preventDefault(); void link(p.link, null) } }}>
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <span className="block text-[11px] font-semibold text-gray-500">Bewijs en documenten</span>
        <div className="flex gap-1.5">
          <button type="button" onClick={() => setLinkOpen(true)} className="btn-secondary !py-1 !px-2.5 !text-xs"><Link2 className="h-3.5 w-3.5" />Link</button>
          <button type="button" disabled={!!bezig} onClick={() => invoer.current?.click()} className="btn-secondary !py-1 !px-2.5 !text-xs">{bezig ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Paperclip className="h-3.5 w-3.5" />}Bestand</button>
          <input ref={invoer} type="file" multiple className="hidden" onChange={(e) => void laadOp(e.target.files)} />
        </div>
      </div>
      {linkOpen && <div className="mb-1.5"><LinkInvoer bezig={!!bezig} onSluit={() => setLinkOpen(false)} onToevoegen={link} /></div>}
      {mislukt && <LaadFout klein opnieuw={laad} />}
      {lijst === null ? (mislukt ? null : <div className="h-12 rounded-xl bg-gray-50 animate-pulse" />)
        : lijst.length === 0 && !mislukt ? (
          <button type="button" disabled={!!bezig} onClick={() => invoer.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void laadOp(e.dataTransfer.files) }}
            className="w-full rounded-xl border border-dashed border-gray-200 px-4 py-5 text-sm text-gray-400 hover:border-gray-400 text-center">
            {bezig ? `Bezig: ${bezig}…` : 'Sleep hier een aangifte, betalingsbewijs of bevestiging (pdf, foto, Excel …), of klik om te kiezen.'}
          </button>
        ) : (
          <ul className="divide-y divide-gray-100 rounded-xl border border-gray-100" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void laadOp(e.dataTransfer.files) }}>
            {lijst.map((b) => (
              <li key={b.id} className="flex items-center gap-2.5 px-3 py-2">
                {b.url ? <Link2 className="h-4 w-4 text-gray-500 shrink-0" /> : <Paperclip className="h-4 w-4 text-gray-500 shrink-0" />}
                <a href={b.url ?? `/api/admin/agenda?bijlage=${b.id}`} target="_blank" rel="noopener noreferrer" className="flex-1 min-w-0 text-sm truncate hover:underline">{b.naam}</a>
                <span className="text-[11px] text-gray-400 shrink-0">{new Date(b.created_at).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', timeZone: 'Europe/Brussels' })}</span>
                <button type="button" onClick={() => void weg(b)} aria-label={`${b.naam} weghalen`} className="h-7 w-7 rounded-lg hover:bg-red-50 text-gray-400 hover:text-red-600 flex items-center justify-center shrink-0"><Trash2 className="h-3.5 w-3.5" /></button>
              </li>
            ))}
            {bezig && <li className="px-3 py-2 text-sm text-gray-500 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />{bezig}</li>}
          </ul>
        )}
    </div>
  )
}
