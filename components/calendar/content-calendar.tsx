'use client'

import { useMemo, useState, useCallback, useEffect, useRef } from 'react'
import {
  ChevronLeft, ChevronRight, X, Check, RefreshCw,
  Send, Pencil, Save, Image, Video, FileText, Plus, MessageSquare, Palette, Trash2, CalendarCheck,
} from 'lucide-react'
import { ymd } from '@/lib/utils'
import { dagBrussel, vandaagAlsDatum } from '@/lib/personeel/tijd'
import { STIL_LABEL, deadlineZin, effectieveDeadline, extraRondeOpen } from '@/lib/contentplanning/kwartaal'
import { MetricoolBlok } from './metricool-blok'
import { isIngepland, planningkleur, nuInBrussel, PLANNING_STIJL, type Planningkleur } from '@/lib/content/planning-kleur'
import { TypeKeuze } from './kalender-keuzes'
import { KANAAL_SLUGS, KANALEN, kanaalLabel, normaliseerKanalen, publicatieKanalen } from '@/lib/social-platforms'
import { KanaalLabels } from './kanaal-labels'
import { maandVerder } from '@/lib/maand-verder'
import { itemVerschil } from '@/lib/content/item-verschil'
import {
  magBewerken, magVerwijderen, statusOvergangen, magBeoordelen, overgangLabel, magIngeplandMarkeren, type KalenderRechten,
} from '@/lib/content/kalender-rol'
import {
  BLOK_KLEUREN, FASES, KANAAL_STANDAARD, KLEUREN, TYPES, blokKleurHex, kanaalKleur, kanaalNaam, leegStijl, meng, standaardBlokKleur,
  tekstOp, tinten, typeKleur, typeNaam,
  type BlokKleur, type ContentLabel, type FaseKey, type FaseKleuren, type KalenderStijl, type TypeKey,
} from '@/lib/content/kalender-stijl'
import { useEenTegelijk } from '@/lib/een-tegelijk'

export type SocialContentStatus =
  | 'draft' | 'ready_for_review' | 'approved'
  | 'changes_requested' | 'scheduled' | 'published'

export type SocialContentItem = {
  id: string
  client_id: string
  planned_date: string
  platform: string
  platforms: string[]
  content_type: string
  title: string
  caption: string | null
  script: string | null
  media_notes: string | null
  status: SocialContentStatus
  client_feedback: string | null
  reviewed_at: string | null
  created_at: string
  /** Enkel in de admin geladen (aparte tabel); nooit in het portaal. */
  interne_notitie?: string | null
  /** De klant paste dit item zelf aan in het portaal. */
  klant_gewijzigd_op?: string | null
  klant_gewijzigd_door?: string | null
  /** De klant plande dit item zelf in. */
  klant_aangemaakt_op?: string | null
  /** Tijdstip 'HH:MM' (optioneel). */
  planned_time?: string | null
  published_at?: string | null
  published_url?: string | null
  published_platform?: string | null
  /** Eigen labels van deze klantkalender (ids uit content_labels). */
  labels?: string[] | null
  /** Knop Ingepland: wanneer (en in de admin door wie) de post als ingepland aangeduid werd. Los van de status. */
  ingepland_op?: string | null
  ingepland_door?: string | null
  /** Tegen wanneer de klant goedkeurt (dag van ter goedkeuring + de termijn; een open termijn voor die maand gaat voor). */
  goedkeuring_deadline?: string | null
  /** Goedgekeurd zonder reactie van de klant (stil akkoord). */
  stil_goedgekeurd_op?: string | null
  /** Aantal gevraagde aanpassingen; boven het aantal inbegrepen rondes bevestigt het team. */
  rondes?: number | null
  extra_ronde_bevestigd_op?: string | null
}

/** Goedkeuring volgens de nieuwe werking: rondes per post, stil akkoord en open termijnen van deze klant. */
export type GoedkeuringInfo = { rondes: number; stilAkkoord: boolean; termijnen: { maanden: string[]; deadline: string }[]; clausule?: { tekst: string; versie: string } | null }

export type ContentActiviteit = { op: string; door: string | null; rol: 'klant' | 'nextgenmedia'; actie: string; details: Record<string, unknown> | null }

export type CalendarMode = 'admin' | 'client'

const STATUS_STYLE: Record<SocialContentStatus, { dot: string; badge: string; label: string }> = {
  draft: { dot: 'bg-gray-400', badge: 'bg-gray-100 text-gray-600 border-gray-200', label: 'Concept' },
  ready_for_review: { dot: 'bg-amber-400', badge: 'bg-amber-50 text-amber-700 border-amber-200', label: 'Feedback gevraagd' },
  approved: { dot: 'bg-green-500', badge: 'bg-green-50 text-green-700 border-green-200', label: 'Goedgekeurd' },
  changes_requested: { dot: 'bg-red-500', badge: 'bg-red-50 text-red-700 border-red-200', label: 'Aanpassing gevraagd' },
  scheduled: { dot: 'bg-blue-500', badge: 'bg-blue-50 text-blue-700 border-blue-200', label: 'Ingepland' },
  published: { dot: 'bg-purple-500', badge: 'bg-purple-50 text-purple-700 border-purple-200', label: 'Gepubliceerd' },
}

/** De stijl van een status; een status die we niet kennen toont als concept, zodat één post nooit de hele kalender breekt. */
const statusStijl = (s: SocialContentStatus) => STATUS_STYLE[s] ?? STATUS_STYLE.draft

/** Eigen fasekleur van de klant, anders de vaste stijl. */
function faseBadge(s: SocialContentStatus, kleuren: FaseKleuren): { className: string; style?: React.CSSProperties } {
  const k = kleuren[s as FaseKey]
  if (!k) return { className: statusStijl(s).badge }
  const t = tinten(k)
  return { className: '', style: { backgroundColor: t.achtergrond, borderColor: t.rand, color: t.tekst } }
}
function faseStip(s: SocialContentStatus, kleuren: FaseKleuren): { className: string; style?: React.CSSProperties } {
  const k = kleuren[s as FaseKey]
  return k ? { className: '', style: { backgroundColor: k } } : { className: statusStijl(s).dot }
}
/** Een vakje in een eigen kleur (type, kanaal, label of één kleur): duidelijk gekleurd, volle kleur links, donkere tekst. */
function kleurBlok(k: string): React.CSSProperties {
  const rand = meng(k, 0.45)
  // Elke zijde apart: React mengt geen borderColor met borderLeftColor.
  return { backgroundColor: meng(k, 0.76), color: meng(k, -0.62), borderTopColor: rand, borderRightColor: rand, borderBottomColor: rand, borderLeftColor: k, borderLeftWidth: 3 }
}

/**
 * Ingepland (knop of status): lichtgroen en gearceerd, zoals Completed in de agenda, zodat je in één
 * oogopslag ziet wat al ingepland is. Gaat voor op de kleur van type, kanaal, label of status.
 */
const INGEPLAND_STIJL: React.CSSProperties = {
  backgroundColor: 'rgba(134, 214, 160, 0.22)',
  backgroundImage: 'repeating-linear-gradient(135deg, rgba(76, 175, 115, 0.30) 0px, rgba(76, 175, 115, 0.30) 5px, transparent 5px, transparent 10px)',
  borderTopColor: 'rgba(76, 175, 115, 0.45)', borderRightColor: 'rgba(76, 175, 115, 0.45)', borderBottomColor: 'rgba(76, 175, 115, 0.45)',
  borderLeftColor: '#4caf73', borderLeftWidth: 3,
  color: 'var(--klaar-tekst)',
}

/** Waarop de vakjes kleuren: de keuze van de kalender, of "Planning" (enkel voor jou, in deze browser). */
type KleurOp = BlokKleur | 'planning'
type PersTab = 'vakjes' | 'labels' | 'types' | 'kanalen' | 'fases'

/** Een label als klein gekleurd pilletje. */
function LabelPil({ label, klein = false }: { label: ContentLabel; klein?: boolean }) {
  return (
    <span className={`${klein ? 'text-[9px] px-1' : 'text-[11px] px-1.5 py-0.5'} leading-tight rounded truncate max-w-full font-medium`}
      style={{ backgroundColor: label.kleur, color: tekstOp(label.kleur) }}>{label.naam}</span>
  )
}

/** Labels en fasekleuren van deze klantkalender (lib/content/kalender-stijl.ts). Klant en team zien dezelfde. */
export type KalenderStijlBeheer = {
  stijl: KalenderStijl
  /** Labels en kleuren beheren en labels op posts zetten. Bekijken en filteren kan iedereen. */
  magBeheren: boolean
  /** Eén ingang naar de server: { actie, … } → { stijl?, labels? }. Gooit bij een fout (de melding komt van de handler). */
  actie: (b: Record<string, unknown>) => Promise<{ stijl?: KalenderStijl; labels?: string[] }>
}

const TYPE_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  reel: Video,
  story: Image,
  post: FileText,
  carousel: FileText,
}

const WEEKDAYS = ['Ma', 'Di', 'Wo', 'Do', 'Vr', 'Za', 'Zo']

function startOfMonthGrid(d: Date): Date {
  const first = new Date(d.getFullYear(), d.getMonth(), 1)
  const dow = (first.getDay() + 6) % 7
  return new Date(first.getFullYear(), first.getMonth(), 1 - dow)
}

export type CalendarActions = {
  /** `gezien`: wat er in die velden stond toen je begon (zie lib/content/item-verschil.ts). */
  onUpdate?: (id: string, patch: Partial<SocialContentItem>, gezien?: Record<string, unknown>) => Promise<void>
  onMove?: (id: string, planned_date: string) => Promise<void>
  onSetStatus?: (id: string, status: SocialContentStatus, extra?: Record<string, unknown>) => Promise<void>
  /** Activiteit van een item (wie, wanneer, wat) voor het detailpaneel. */
  onLaadActiviteit?: (id: string) => Promise<ContentActiviteit[]>
  onDelete?: (id: string) => Promise<void>
  onCreateOnDay?: (planned_date: string) => void
  onApprove?: (id: string) => Promise<void>
  onRequestChanges?: (id: string, feedback: string) => Promise<void>
  /** Opmerking bij een item (verandert niets aan inhoud of status); geeft de bijgewerkte activiteit terug (null: even niet te lezen). */
  onOpmerking?: (id: string, tekst: string) => Promise<ContentActiviteit[] | null>
  /** Admin: een aanpassingsronde boven het aantal inbegrepen rondes bevestigen. */
  onRondeBevestigen?: (id: string) => Promise<void>
  /** Knop Ingepland aan of uit (los van de status; verandert niets aan goedkeuring of Metricool). */
  onIngepland?: (id: string, aan: boolean) => Promise<void>
}

/** Zonder rechten (zou niet mogen gebeuren in het portaal): enkel kijken. */
const ALLEEN_KIJKEN: KalenderRechten = { rol: 'bekijken', bekijken: true, opmerkingen: false, aanmaken: false, bewerkbaar: [], verwijderen: 'nooit', goedkeuren: [], afkeuren: [], overgangen: {}, startStatussen: [] }
const tijdstip = (iso: string) => new Date(iso).toLocaleString('nl-BE', { timeZone: 'Europe/Brussels', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const NIET_GELADEN = 'Dit kon even niet geladen worden.'
const wie = (a: ContentActiviteit) => a.door ?? (a.rol === 'klant' ? 'Klant' : 'NextGenMedia')

export function ContentCalendar({
  items: itemsProp, mode, actions, selection, rechten, focus, stijlBeheer, goedkeuring,
}: {
  items: SocialContentItem[] | null
  /** Deadline, stil akkoord en aanpassingsrondes (nieuwe werking fase 7). */
  goedkeuring?: GoedkeuringInfo
  mode: CalendarMode
  actions: CalendarActions
  /** Eigen labels en fasekleuren van deze klant. */
  stijlBeheer?: KalenderStijlBeheer
  /** Portaal: wat deze klantgebruiker mag (lib/content/kalender-rol.ts). De server controleert hetzelfde. */
  rechten?: KalenderRechten
  /** Een item van buitenaf openen (overzicht "wacht op goedkeuring", link ?item=). `n` verhogen = opnieuw openen. */
  focus?: { id: string; n: number } | null
  selection?: {
    enabled: boolean
    selectedIds: Set<string>
    onToggle: (id: string) => void
  }
}) {
  const alleItems = itemsProp ?? []
  // Labels en fasekleuren: lokaal bijgehouden na elke wijziging, opnieuw gezet als de klant wisselt.
  const [stijl, setStijl] = useState<KalenderStijl>(stijlBeheer?.stijl ?? leegStijl)
  useEffect(() => { setStijl(stijlBeheer?.stijl ?? leegStijl) }, [stijlBeheer?.stijl])
  const [labelsVan, setLabelsVan] = useState<Record<string, string[]>>({})
  const [filter, setFilter] = useState<string[]>([])
  const [personaliseer, setPersonaliseer] = useState(false)
  const [persTab, setPersTab] = useState<PersTab>('vakjes')
  const openPers = (tab: PersTab) => { setPersTab(tab); setPersonaliseer(true) }
  const magStijl = !!stijlBeheer?.magBeheren
  const labelMap = useMemo(() => new Map(stijl.labels.map((l) => [l.id, l])), [stijl.labels])
  const labelIds = useCallback((it: SocialContentItem) => (labelsVan[it.id] ?? it.labels ?? []).filter((id) => labelMap.has(id)), [labelsVan, labelMap])
  const actieveFilter = filter.filter((id) => labelMap.has(id))
  const items = actieveFilter.length ? alleItems.filter((it) => labelIds(it).some((id) => actieveFilter.includes(id))) : alleItems
  // De server past elke klik toe op wat er dan bewaard is, dus één tegelijk: de vorige klik moet er al staan.
  const stijlRij = useRef<Promise<unknown>>(Promise.resolve())
  const stijlActie: KalenderStijlBeheer['actie'] = (b) => {
    const klaar = stijlRij.current.then(() => stijlBeheer!.actie(b))
    stijlRij.current = klaar.catch(() => { /* de melding komt van de handler */ })
    return klaar
  }
  const zetItemLabels = async (id: string, ids: string[]) => {
    if (!stijlBeheer) return
    const vorige = labelsVan[id]
    const item = alleItems.find((i) => i.id === id)
    const gezien = item ? labelIds(item) : []
    setLabelsVan((m) => ({ ...m, [id]: ids }))
    try {
      const u = await stijlActie({ actie: 'item_labels', item: id, labels: ids, gezien })
      if (u.labels) setLabelsVan((m) => ({ ...m, [id]: u.labels! }))
    } catch {
      setLabelsVan((m) => { const n = { ...m }; if (vorige) n[id] = vorige; else delete n[id]; return n })
    }
  }
  const [cursor, setCursor] = useState(() => vandaagAlsDatum())
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [view, setView] = useState<'month' | 'week'>('month')
  // Gsm: de cellen zijn te smal voor titels; de gekozen dag staat daar als lijst onder de kalender.
  const [dag, setDag] = useState<string | null>(() => nuInBrussel().dag)
  // Waarop de vakjes kleuren (status, type, kanaal, label, één kleur) is een keuze van de kalender: klant en team
  // zien hetzelfde, wie mag personaliseren kiest. "Planning" (oranje geplaatst · groen ingepland · wit nog niets)
  // is een werkweergave die enkel deze browser onthoudt. Wie niet mag personaliseren, wisselt enkel voor zichzelf.
  const [planningLokaal, setPlanningLokaal] = useState(false)
  const [voorMij, setVoorMij] = useState<BlokKleur | null>(null)
  useEffect(() => { try { if (localStorage.getItem('ngm-kalender-kleur') === 'planning') setPlanningLokaal(true) } catch { /* geen opslag */ } }, [])
  const kleurOp: KleurOp = planningLokaal ? 'planning' : voorMij ?? standaardBlokKleur(stijl)
  const kiesKleur = async (v: KleurOp) => {
    if (v === 'planning') { setPlanningLokaal(true); try { localStorage.setItem('ngm-kalender-kleur', 'planning') } catch { /* geen opslag */ } return }
    setPlanningLokaal(false); try { localStorage.removeItem('ngm-kalender-kleur') } catch { /* geen opslag */ }
    if (!magStijl || !stijlBeheer) { setVoorMij(v); return }
    const vorige = stijl
    setVoorMij(null)
    setStijl({ ...stijl, blokKleur: v })
    try { const u = await stijlActie({ actie: 'weergave', blokKleur: v }); if (u.stijl) setStijl(u.stijl) } catch { setStijl(vorige) }
  }
  const nu = useMemo(() => nuInBrussel(), [])
  const selectMode = !!selection?.enabled
  // Slepen van dag naar dag: welk item, en boven welke dag het nu hangt (die dag licht op).
  const [sleept, setSleept] = useState<string | null>(null)
  const [sleepDag, setSleepDag] = useState<string | null>(null)
  // Admin: alles. Klant: enkel wat zijn rol hem laat aanpassen (dezelfde regel als de server).
  const magSlepen = (it: SocialContentItem) => !!actions.onMove && !selectMode && (mode === 'admin' || magBewerken(rechten ?? ALLEEN_KIJKEN, it))

  const selected = alleItems.find((i) => i.id === selectedId) ?? null
  const today = nuInBrussel().dag
  const wortel = useRef<HTMLDivElement>(null)

  // Van buitenaf geopend: naar de maand van het item, het item selecteren en in beeld brengen.
  useEffect(() => {
    if (!focus) return
    const it = alleItems.find((i) => i.id === focus.id)
    if (!it) return
    setFilter([])
    setView('month')
    setCursor(new Date(`${it.planned_date}T12:00:00`))
    setSelectedId(it.id)
    setDag(it.planned_date)
    wortel.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [focus?.id, focus?.n]) // eslint-disable-line react-hooks/exhaustive-deps

  const days = useMemo(() => {
    const start = view === 'month'
      ? startOfMonthGrid(cursor)
      : (() => {
          const s = new Date(cursor)
          const dow = (s.getDay() + 6) % 7
          return new Date(s.getFullYear(), s.getMonth(), s.getDate() - dow)
        })()
    return Array.from({ length: view === 'month' ? 42 : 7 }, (_, i) => {
      const d = new Date(start)
      d.setDate(start.getDate() + i)
      return d
    })
  }, [cursor, view])

  const byDay = useMemo(() => {
    const map = new Map<string, SocialContentItem[]>()
    for (const it of items) {
      const list = map.get(it.planned_date) ?? []
      list.push(it)
      map.set(it.planned_date, list)
    }
    return map
  }, [items])

  const title = cursor.toLocaleDateString('nl-BE', { month: 'long', year: 'numeric' })

  const navigate = (delta: number) => {
    if (view === 'month') setCursor(maandVerder(cursor, delta))
    else { const d = new Date(cursor); d.setDate(d.getDate() + delta * 7); setCursor(d) }
    setDag(null)
  }

  const onDrop = async (e: React.DragEvent, dayStr: string) => {
    if (!sleept) return
    e.preventDefault()
    const id = sleept
    setSleept(null); setSleepDag(null)
    const it = alleItems.find((i) => i.id === id)
    if (!it || it.planned_date === dayStr || !actions.onMove) return
    try { await actions.onMove(id, dayStr) } catch { /* melding komt van de handler */ }
  }

  const itemKnop = (it: SocialContentItem, lijst = false) => {
    const Icon = TYPE_ICONS[it.content_type] ?? FileText
    const style = statusStijl(it.status)
    const plan: Planningkleur = planningkleur(it, nu)
    const fase = faseBadge(it.status, stijl.faseKleuren)
    // Status: de fasekleur · Planning: de planningkleur · anders de eigen kleur (type, kanaal, label, één kleur); geen kleur = wit.
    const eigenKleur = kleurOp === 'status' || kleurOp === 'planning' ? null : blokKleurHex({ ...it, labels: labelIds(it) }, stijl, kleurOp)
    // Ingepland (knop of status) gaat voor: lichtgroen en gearceerd. "Planning" heeft zijn eigen kleuren.
    const ingepland = kleurOp !== 'planning' && isIngepland(it)
    const badge = ingepland ? '' : kleurOp === 'planning' ? PLANNING_STIJL[plan].badge : kleurOp === 'status' ? fase.className : eigenKleur ? '' : 'bg-white border-gray-200 text-gray-700'
    const blokStijl = ingepland ? INGEPLAND_STIJL : kleurOp === 'planning' ? undefined : kleurOp === 'status' ? fase.style : eigenKleur ? kleurBlok(eigenKleur) : undefined
    const sleepbaar = !lijst && magSlepen(it)
    const kies = () => {
      if (selectMode) {
        selection?.onToggle(it.id)
      } else {
        setSelectedId(it.id === selectedId ? null : it.id)
        // Gsm: het scriptpaneel staat boven de kalender, dus daarheen scrollen.
        if (lijst && it.id !== selectedId) wortel.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
    }
    const stip = faseStip(it.status, stijl.faseKleuren)
    const lbls = labelIds(it).map((id) => labelMap.get(id)!)
    const isChecked = selection?.selectedIds.has(it.id) ?? false
    // Op welke kanalen dit item verschijnt, als kleine labels (met de eigen namen en kleuren van de kalender).
    const kanalen = it.platforms?.length ? it.platforms : [it.platform]
    const kanaalTekst = publicatieKanalen(kanalen).map((k) => kanaalNaam(k.slug, stijl)).filter((x, i, a) => a.indexOf(x) === i).join(', ')
    // Een div (geen button): Firefox start geen sleepactie op een knop.
    return (
      <div
        key={it.id}
        role="button"
        tabIndex={0}
        draggable={sleepbaar}
        onDragStart={(e) => {
          e.dataTransfer.setData('text/plain', it.id)
          e.dataTransfer.effectAllowed = 'move'
          setSleept(it.id)
        }}
        onDragEnd={() => { setSleept(null); setSleepDag(null) }}
        onClick={() => kies()}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); kies() } }}
        style={blokStijl}
        className={`text-left ${lijst ? 'text-sm px-2.5 py-2' : 'text-[11px] px-1.5 py-1'} rounded border ${badge}
          hover:opacity-80 transition flex flex-col gap-0.5 w-full min-w-0 select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-gray-900/30
          ${sleepbaar ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}
          ${sleept === it.id ? 'opacity-40' : ''}
          ${isChecked ? 'ring-2 ring-red-400 bg-red-50' : ''}`}
        title={[it.title, ingepland ? 'Ingepland' : null, kleurOp === 'planning' ? PLANNING_STIJL[plan].label : null, typeNaam(it.content_type, stijl), style.label, kanaalTekst || null, lbls.length ? lbls.map((l) => l.naam).join(', ') : null, sleepbaar ? 'Sleep naar een andere dag om te verplaatsen' : null].filter(Boolean).join(' · ')}
      >
        <span className="flex items-center gap-1 w-full min-w-0">
        {selectMode && (
          <span className={`h-3 w-3 shrink-0 rounded border flex items-center justify-center ${
            isChecked ? 'bg-red-500 border-red-500' : 'border-gray-300 bg-white'
          }`}>
            {isChecked && <Check className="h-2 w-2 text-white" />}
          </span>
        )}
        <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${stip.className}`} style={stip.style} />
        <Icon className={`${lijst ? 'h-3.5 w-3.5' : 'h-2.5 w-2.5'} shrink-0 opacity-70`} />
        <span className="truncate">{it.planned_time ? <span className="tabular-nums opacity-70">{it.planned_time.slice(0, 5)} </span> : null}<span>{it.title}</span></span>
        </span>
        {lbls.length > 0 && (
          <span className="flex flex-wrap gap-0.5 min-w-0">
            {lbls.slice(0, lijst ? 10 : 2).map((l) => <LabelPil key={l.id} label={l} klein={!lijst} />)}
            {!lijst && lbls.length > 2 && <span className="text-[9px] leading-tight opacity-70">+{lbls.length - 2}</span>}
          </span>
        )}
        <KanaalLabels platforms={kanalen} compact stijl={stijl} />
      </div>
    )
  }

  return (
    <div ref={wortel} className="flex flex-col gap-4 scroll-mt-20">
      {/* Script panel — on mobile appears ABOVE calendar when an item is selected */}
      {selected && (
        <div className="lg:hidden">
          <ScriptPanel item={selected} mode={mode} actions={actions} rechten={rechten} onClose={() => setSelectedId(null)} goedkeuring={goedkeuring}
            stijl={stijl} itemLabels={selected ? labelIds(selected) : []} magLabels={magStijl} onLabels={zetItemLabels} />
        </div>
      )}

      <div className="flex flex-col lg:flex-row gap-4">
      {/* Calendar grid */}
      <div className="flex-1 bg-white border border-gray-200 rounded-xl overflow-hidden shadow-sm">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-3 border-b border-gray-100">
          <div className="flex items-center gap-1 min-w-0">
            <button onClick={() => navigate(-1)} className="h-8 w-8 flex items-center justify-center rounded-lg hover:bg-gray-100">
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              onClick={() => { setCursor(vandaagAlsDatum()); setDag(today) }}
              className="text-xs px-3 py-1.5 rounded-lg border border-gray-200 hover:bg-gray-50"
            >
              Vandaag
            </button>
            <button onClick={() => navigate(1)} className="h-8 w-8 flex items-center justify-center rounded-lg hover:bg-gray-100">
              <ChevronRight className="h-4 w-4" />
            </button>
            <span className="ml-2 font-semibold text-sm whitespace-nowrap">{title.charAt(0).toUpperCase() + title.slice(1)}</span>
          </div>
          <div className="flex items-center gap-1 flex-wrap sm:justify-end">
            {/* Waarop de vakjes kleuren. Bewaard voor deze kalender (wie mag personaliseren); Planning enkel voor jou. */}
            <label className="inline-flex items-center gap-1.5 mr-1" title={magStijl ? 'Geldt voor deze kalender: klant en team zien dezelfde kleuren.' : 'Enkel voor jou, tot je de pagina herlaadt.'}>
              <span className="text-[11px] text-gray-500 hidden sm:inline">Kleur vakjes</span>
              <select value={kleurOp} onChange={(e) => void kiesKleur(e.target.value as KleurOp)} aria-label="Kleur van de vakjes"
                className="text-xs rounded-full border border-gray-200 bg-white pl-3 pr-7 py-1.5 w-32 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-gray-900/15">
                {BLOK_KLEUREN.map((b) => <option key={b.key} value={b.key}>{b.label}</option>)}
                <option value="planning">Planning (voor jou)</option>
              </select>
              {kleurOp === 'een' && (
                <button type="button" disabled={!magStijl} onClick={() => openPers('vakjes')} aria-label="Kleur kiezen"
                  className="h-6 w-6 rounded-full border border-black/10 disabled:cursor-default" style={{ backgroundColor: blokKleurHex({ content_type: 'post' }, stijl, 'een') ?? undefined }} />
              )}
            </label>
            <button
              onClick={() => setView('month')}
              className={`text-xs px-3 py-1.5 rounded-lg border ${view === 'month' ? 'bg-black text-white border-black' : 'border-gray-200 hover:bg-gray-50'}`}
            >
              Maand
            </button>
            <button
              onClick={() => setView('week')}
              className={`text-xs px-3 py-1.5 rounded-lg border ${view === 'week' ? 'bg-black text-white border-black' : 'border-gray-200 hover:bg-gray-50'}`}
            >
              Week
            </button>
          </div>
        </div>

        {/* Eigen labels: filteren (iedereen) en beheren (wie de kalender mag aanpassen). */}
        {stijlBeheer && (stijl.labels.length > 0 || magStijl) && (
          <div className="flex flex-wrap items-center gap-1.5 px-3 sm:px-4 py-2 border-b border-gray-100">
            {stijl.labels.length > 0 ? (
              <>
                <span className="text-[11px] text-gray-500 mr-0.5">Labels</span>
                {stijl.labels.map((l) => {
                  const aan = actieveFilter.includes(l.id)
                  return (
                    <button key={l.id} type="button" aria-pressed={aan}
                      onClick={() => setFilter((f) => (f.includes(l.id) ? f.filter((x) => x !== l.id) : [...f, l.id]))}
                      className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full border ${aan ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 text-gray-700 hover:bg-gray-50'}`}>
                      <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: l.kleur }} />{l.naam}
                    </button>
                  )
                })}
                {actieveFilter.length > 0 && (
                  <button type="button" onClick={() => setFilter([])} className="text-[11px] text-gray-500 underline underline-offset-2 ml-1">Alles tonen</button>
                )}
              </>
            ) : (
              <span className="text-[11px] text-gray-500">Personaliseer deze kalender: eigen labels, en een naam en kleur per type, kanaal en fase.</span>
            )}
            {magStijl && (
              <button type="button" onClick={() => (personaliseer ? setPersonaliseer(false) : openPers(stijl.labels.length ? 'vakjes' : 'labels'))} aria-expanded={personaliseer}
                className={`ml-auto inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg border ${personaliseer ? 'bg-black text-white border-black' : 'border-gray-200 hover:bg-gray-50'}`}>
                <Palette className="h-3.5 w-3.5" />Labels en kleuren
              </button>
            )}
          </div>
        )}
        {stijlBeheer && magStijl && personaliseer && (
          <Personaliseren stijl={stijl} actie={stijlActie} onStijl={setStijl} onSluit={() => setPersonaliseer(false)} tab={persTab} onTab={setPersTab} />
        )}

        {/* Weekdays header */}
        <div className="grid grid-cols-7 border-b border-gray-100">
          {WEEKDAYS.map((w) => (
            <div key={w} className="text-center text-[10px] font-semibold text-gray-400 py-2">
              {w}
            </div>
          ))}
        </div>

        {/* Days grid */}
        <div className={`grid grid-cols-7 ${view === 'month' ? 'grid-rows-6' : 'grid-rows-1'}`}>
          {days.map((d, idx) => {
            const dayStr = ymd(d)
            const inMonth = view === 'week' || d.getMonth() === cursor.getMonth()
            const isToday = dayStr === today
            const dayItems = byDay.get(dayStr) ?? []
            const maxShow = view === 'week' ? 10 : 3
            const canAdd = !!actions.onCreateOnDay

            return (
              <div
                key={idx}
                onDragOver={(e) => {
                  if (!sleept) return
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  if (sleepDag !== dayStr) setSleepDag(dayStr)
                }}
                onDragLeave={(e) => { if (sleepDag === dayStr && !e.currentTarget.contains(e.relatedTarget as Node | null)) setSleepDag(null) }}
                onDrop={(e) => onDrop(e, dayStr)}
                onClick={() => setDag(dayStr)}
                className={`group relative border-r border-b border-gray-100 p-1 sm:p-1.5 flex flex-col gap-1 transition-colors
                  ${view === 'month' ? 'min-h-[52px] sm:min-h-[100px]' : 'min-h-[64px] sm:min-h-[200px]'}
                  ${!inMonth ? 'bg-gray-50/50' : ''}
                  ${dag === dayStr ? 'max-sm:bg-gray-100' : ''}
                  ${sleepDag === dayStr ? '!bg-gray-100 ring-2 ring-inset ring-gray-900/25' : ''}
                  ${canAdd ? 'hover:bg-gray-50 cursor-pointer' : ''}`}
              >
                <div className="flex items-center justify-between">
                  <span className={`text-[11px] font-medium px-1 py-0.5 rounded-full
                    ${isToday ? 'bg-gray-900 text-white font-semibold' : inMonth ? 'text-gray-700' : 'text-gray-300'}`}>
                    {d.getDate()}
                  </span>
                  {canAdd && inMonth && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); actions.onCreateOnDay?.(dayStr) }}
                      aria-label="Item toevoegen op deze dag"
                      className="hidden sm:flex opacity-0 group-hover:opacity-100 h-5 w-5 items-center justify-center rounded text-gray-400 hover:bg-gray-900 hover:text-white transition-all"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  )}
                </div>

                {dayItems.length > 0 && (
                  <div className="flex flex-wrap gap-0.5 px-0.5 sm:hidden" aria-hidden>
                    {dayItems.slice(0, 6).map((it) => {
                      const eigen = kleurOp === 'planning' || kleurOp === 'status' ? null : blokKleurHex({ ...it, labels: labelIds(it) }, stijl, kleurOp)
                      const st = kleurOp === 'planning' ? { className: PLANNING_STIJL[planningkleur(it, nu)].dot }
                        : isIngepland(it) ? { className: 'bg-green-500' }
                        : kleurOp === 'status' ? faseStip(it.status, stijl.faseKleuren)
                        : eigen ? { className: '', style: { backgroundColor: eigen } } : { className: 'bg-gray-300' }
                      return <span key={it.id} className={`h-1.5 w-1.5 rounded-full ${st.className}`} style={st.style} />
                    })}
                    {dayItems.length > 6 && <span className="text-[9px] leading-none text-gray-400">+{dayItems.length - 6}</span>}
                  </div>
                )}
                <div className="hidden sm:flex flex-col gap-0.5 overflow-hidden">
                  {dayItems.slice(0, maxShow).map((it) => itemKnop(it))}
                  {dayItems.length > maxShow && (
                    <div className="text-[10px] text-gray-400 px-1">
                      +{dayItems.length - maxShow} meer
                    </div>
                  )}
                </div>
              </div>
            )
          })}
        </div>

        {/* Gsm: de gekozen dag als lijst. */}
        <div className="sm:hidden border-t border-gray-100 px-3 py-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold">
              {dag ? (() => { const t = new Date(`${dag}T12:00:00`).toLocaleDateString('nl-BE', { weekday: 'long', day: 'numeric', month: 'long' }); return t.charAt(0).toUpperCase() + t.slice(1) })() : 'Tik op een dag'}
            </span>
            {dag && actions.onCreateOnDay && (
              <button type="button" onClick={() => actions.onCreateOnDay?.(dag)} className="btn-secondary text-xs px-2.5 py-1.5 shrink-0">
                <Plus className="h-3.5 w-3.5" />Toevoegen
              </button>
            )}
          </div>
          {dag && ((byDay.get(dag) ?? []).length === 0
            ? <p className="text-xs text-gray-500">Niets gepland op deze dag.</p>
            : <div className="flex flex-col gap-1.5">{(byDay.get(dag) ?? []).map((it) => itemKnop(it, true))}</div>)}
        </div>

        {/* Legend */}
        <div className="flex flex-wrap gap-4 px-4 py-3 border-t border-gray-100">
          {kleurOp === 'planning' ? (
            <>
              {(Object.keys(PLANNING_STIJL) as Planningkleur[]).map((k) => (
                <span key={k} className="flex items-center gap-1.5 text-[11px] text-gray-600">
                  <span className={`h-3 w-5 rounded border ${PLANNING_STIJL[k].badge}`} />
                  {PLANNING_STIJL[k].label}
                </span>
              ))}
              <span className="text-[11px] text-gray-400">· het bolletje blijft de status tonen</span>
            </>
          ) : kleurOp !== 'status' ? (
            <>
              {(kleurOp === 'type' ? TYPES.map((t) => ({ k: t.key, naam: typeNaam(t.key, stijl), kleur: typeKleur(t.key, stijl.typeKleuren) }))
                : kleurOp === 'kanaal' ? KANALEN.map((c) => ({ k: c.slug, naam: kanaalNaam(c.slug, stijl), kleur: kanaalKleur(c.slug, stijl) }))
                : kleurOp === 'label' ? [...stijl.labels.map((l) => ({ k: l.id, naam: l.naam, kleur: l.kleur as string | null })), { k: '-', naam: 'Zonder label', kleur: null }]
                : [{ k: 'een', naam: 'Alle vakjes', kleur: blokKleurHex({ content_type: 'post' }, stijl, 'een') }]
              ).map((x) => (
                <span key={x.k} className="flex items-center gap-1.5 text-[11px] text-gray-600">
                  <span className={`h-3 w-5 rounded border ${x.kleur ? '' : 'bg-white border-gray-200'}`} style={x.kleur ? kleurBlok(x.kleur) : undefined} />
                  {x.naam}
                </span>
              ))}
              <span className="text-[11px] text-gray-400">· het bolletje blijft de status tonen</span>
              {magStijl && (
                <button type="button" onClick={() => openPers(kleurOp === 'type' ? 'types' : kleurOp === 'kanaal' ? 'kanalen' : kleurOp === 'label' ? 'labels' : 'vakjes')} className="text-[11px] text-gray-500 underline underline-offset-2">Kleuren aanpassen</button>
              )}
            </>
          ) : (Object.entries(STATUS_STYLE) as [SocialContentStatus, typeof STATUS_STYLE[SocialContentStatus]][]).map(([s, v]) => {
            const st = faseStip(s, stijl.faseKleuren)
            return (
              <span key={s} className="flex items-center gap-1.5 text-[11px] text-gray-500">
                <span className={`h-2 w-2 rounded-full ${st.className}`} style={st.style} />
                {v.label}
              </span>
            )
          })}
          {kleurOp !== 'planning' && (
            <span className="flex items-center gap-1.5 text-[11px] text-gray-600">
              <span className="h-3 w-5 rounded border" style={INGEPLAND_STIJL} />
              Ingepland (vakje gearceerd)
            </span>
          )}
          {actieveFilter.length > 0 && <span className="text-[11px] text-gray-500 ml-auto">Gefilterd op {actieveFilter.map((id) => labelMap.get(id)?.naam).join(', ')} · {items.length} van {alleItems.length}</span>}
        </div>
      </div>

      {/* Script panel — desktop only (mobile version shown above) */}
      <div className="hidden lg:block lg:w-[360px]">
        <ScriptPanel
          item={selected}
          mode={mode}
          actions={actions}
          rechten={rechten}
          onClose={() => setSelectedId(null)}
          goedkeuring={goedkeuring}
          stijl={stijl}
          itemLabels={selected ? labelIds(selected) : []}
          magLabels={magStijl}
          onLabels={zetItemLabels}
        />
      </div>
    </div>
    </div>
  )
}

function ScriptPanel({
  item, mode, actions, rechten, onClose, stijl = leegStijl, itemLabels = [], magLabels = false, onLabels, goedkeuring,
}: {
  item: SocialContentItem | null
  goedkeuring?: GoedkeuringInfo
  mode: CalendarMode
  actions: CalendarActions
  rechten?: KalenderRechten
  onClose: () => void
  stijl?: KalenderStijl
  itemLabels?: string[]
  magLabels?: boolean
  onLabels?: (id: string, ids: string[]) => Promise<void>
}) {
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState<SocialContentItem | null>(null)
  // Het item zoals het was toen je begon te bewerken: enkel wat daarvan verschilt, wordt bewaard.
  const [basis, setBasis] = useState<SocialContentItem | null>(null)
  const [feedback, setFeedback] = useState('')
  const [opmerking, setOpmerking] = useState('')
  const [busy, setBusy] = useState(false)
  const [publiceer, setPubliceer] = useState<{ datum: string; kanaal: string; link: string } | null>(null)
  // Type dat net gekozen werd en nog bewaard wordt (meteen zichtbaar in de knoppen).
  const [typeNu, setTypeNu] = useState<string | null>(null)
  const [activiteit, setActiviteit] = useState<ContentActiviteit[] | null>(null)
  // Niet te lezen is niet "nog geen opmerkingen".
  const [actMislukt, setActMislukt] = useState(false)
  const laadActiviteit = actions.onLaadActiviteit
  useEffect(() => {
    setActiviteit(null); setActMislukt(false); setPubliceer(null)
    if (!item || !laadActiviteit) return
    let weg = false
    laadActiviteit(item.id).then((a) => { if (!weg) setActiviteit(a) }).catch(() => { if (!weg) setActMislukt(true) })
    return () => { weg = true }
  }, [item?.id, item?.status, item?.klant_gewijzigd_op, laadActiviteit]) // eslint-disable-line react-hooks/exhaustive-deps

  if (item && form?.id !== item.id) {
    setForm(item)
    setBasis(item)
    setEditing(false)
    setFeedback(item.client_feedback ?? '')
    setOpmerking('')
  } else if (item && form && !editing && form !== item) {
    // Buiten de bewerkmodus volgt het paneel het item (verslepen, type, Ingepland), zodat Opslaan nooit iets terugzet.
    setForm(item)
    setBasis(item)
  }

  if (!item) {
    return (
      <aside className="w-full bg-white border border-gray-200 rounded-xl p-5 h-fit shadow-sm">
        <div className="text-center py-8">
          <FileText className="h-8 w-8 text-gray-200 mx-auto mb-3" />
          <p className="text-sm text-gray-400">Klik op een item om details te bekijken</p>
        </div>
      </aside>
    )
  }

  const f = form ?? item
  const isAdmin = mode === 'admin'
  const style = statusStijl(item.status)
  // "Goedgekeurd (geen reactie)": stil akkoord, door niemand aangeklikt.
  const statusLabel = item.status === 'approved' && item.stil_goedgekeurd_op ? STIL_LABEL : style.label
  const deadline = item.status === 'ready_for_review' ? effectieveDeadline(item, goedkeuring?.termijnen ?? []) : null
  const rondeOpen = !!goedkeuring && extraRondeOpen(item, goedkeuring.rondes)
  const fase = faseBadge(item.status, stijl.faseKleuren)
  const inp = 'w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-gray-900/15 focus:border-gray-900'

  const save = async () => {
    if (!actions.onUpdate || !form) return
    setBusy(true)
    try {
      const resolvedPlatforms = normaliseerKanalen(
        form.platforms?.length > 0 ? form.platforms : [form.platform],
      )
      const { patch, gezien } = itemVerschil((basis ?? item) as unknown as Record<string, unknown>, {
        title: form.title,
        platforms: resolvedPlatforms,
        content_type: form.content_type, planned_date: form.planned_date, planned_time: form.planned_time ? form.planned_time.slice(0, 5) : null,
        caption: form.caption, script: form.script, media_notes: form.media_notes,
        // De interne notitie bestaat enkel in de admin; de klant ziet of verstuurt ze nooit.
        ...(isAdmin ? { interne_notitie: form.interne_notitie ?? null } : {}),
      })
      if (patch.platforms) patch.platform = resolvedPlatforms[0]
      await actions.onUpdate(item.id, patch as Partial<SocialContentItem>, gezien)
      setEditing(false)
    } catch {
      /* melding komt van de handler; bewerkmodus blijft open */
    } finally { setBusy(false) }
  }

  // Opmerkingen en activiteit komen uit hetzelfde logboek; opmerkingen staan apart, oudste eerst.
  const opmerkingen = (activiteit ?? []).filter((a) => a.actie === 'opmerking').reverse()
  const overigeActiviteit = (activiteit ?? []).filter((a) => a.actie !== 'opmerking')
  // Wie zette dit item op zijn huidige status, en wanneer?
  const laatsteStatus = overigeActiviteit.find((a) => a.details && typeof a.details.naar === 'string')
  const statusDoor = laatsteStatus && laatsteStatus.details?.naar === item.status ? laatsteStatus : null
  const plaatsOpmerking = async () => {
    if (!actions.onOpmerking || !opmerking.trim()) return
    setBusy(true)
    try { const a = await actions.onOpmerking(item.id, opmerking); setActiviteit(a); setActMislukt(!a); setOpmerking('') } catch { /* melding komt van de handler */ } finally { setBusy(false) }
  }
  const zetStatus = async (naar: SocialContentStatus) => {
    setBusy(true)
    try { await actions.onSetStatus?.(item.id, naar) } catch { /* melding komt van de handler */ } finally { setBusy(false) }
  }

  // Portaal: wat mag deze gebruiker bij DIT item (zelfde regels als de server).
  const r = rechten ?? ALLEEN_KIJKEN
  // Type in één klik: buiten de bewerkmodus meteen bewaard (het vakje krijgt meteen zijn kleur),
  // in de bewerkmodus gaat het mee met Opslaan.
  const typeAanpasbaar = !!actions.onUpdate && (isAdmin || magBewerken(r, item))
  const kiesType = async (t: string) => {
    if (editing) { setForm({ ...f, content_type: t }); return }
    if (t === item.content_type || busy) return
    setTypeNu(t)
    setBusy(true)
    try { await actions.onUpdate!(item.id, { content_type: t }) } catch { /* melding komt van de handler; het oude type blijft */ } finally { setTypeNu(null); setBusy(false) }
  }
  // Knop Ingepland (los van de status). Met de status "Ingepland" is hij niet nodig.
  const ingeplandKnop = !!actions.onIngepland && item.status !== 'scheduled' && (isAdmin || magIngeplandMarkeren(r))
  const wisselIngepland = async () => {
    setBusy(true)
    try { await actions.onIngepland!(item.id, !item.ingepland_op) } catch { /* melding komt van de handler */ } finally { setBusy(false) }
  }
  const klantMagBewerken = !isAdmin && !!actions.onUpdate && magBewerken(r, item)
  const klantVergrendeld = !isAdmin && !!actions.onUpdate && !klantMagBewerken
  const klantGoedkeuren = !isAdmin && !!actions.onApprove && magBeoordelen(r, item.status, 'approved')
  const klantAfkeuren = !isAdmin && !!actions.onRequestChanges && magBeoordelen(r, item.status, 'changes_requested')
  const klantPlanning = !isAdmin && actions.onSetStatus ? statusOvergangen(r, item.status) : []
  const klantVerwijderen = !isAdmin && !!actions.onDelete && magVerwijderen(r, item)
  const klantNiets = !klantMagBewerken && !klantGoedkeuren && !klantAfkeuren && klantPlanning.length === 0 && !klantVerwijderen
  const toonActies = isAdmin || editing || !klantNiets || klantVergrendeld || !actions.onOpmerking

  // Eén bron (lib/social-platforms.ts); Instagram + Facebook = Meta.
  const ALL_PLATFORMS = KANAAL_SLUGS
  const togglePlatform = (p: string) => {
    if (!form) return
    const current = normaliseerKanalen(form.platforms?.length > 0 ? form.platforms : [form.platform])
    const next = current.includes(p) ? current.filter((x) => x !== p) : [...current, p]
    setForm({ ...form, platforms: next.length > 0 ? next : [p], platform: next[0] ?? p })
  }

  return (
    <aside className="w-full bg-white border border-gray-200 rounded-xl shadow-sm h-fit lg:sticky lg:top-6 max-h-[80vh] flex flex-col overflow-hidden">
      {/* Header */}
      <div className="p-4 border-b border-gray-100 flex items-start gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-2">
            <span className={`status-badge border ${fase.className}`} style={fase.style}>{statusLabel}</span>
            {item.ingepland_op && item.status !== 'scheduled' && (
              <span className="status-badge border inline-flex items-center gap-1" style={INGEPLAND_STIJL}><CalendarCheck className="h-3 w-3" />Ingepland</span>
            )}
            <span className="text-xs text-gray-400">{f.planned_date}{f.planned_time ? ` · ${f.planned_time.slice(0, 5)}` : ''}</span>
          </div>
          {statusDoor && (
            <p className="text-[11px] text-gray-400 -mt-1 mb-2">Op “{statusLabel}” gezet door {wie(statusDoor)}{statusDoor.rol === 'klant' ? ' (klant)' : ''} · {tijdstip(statusDoor.op)}</p>
          )}
          {editing ? (
            <input
              className={inp}
              value={f.title}
              onChange={(e) => setForm({ ...f, title: e.target.value })}
            />
          ) : (
            <h3 className="font-semibold text-gray-900 leading-snug">{f.title}</h3>
          )}
          <div className="text-xs text-gray-400 mt-1 flex items-center gap-1 flex-wrap">
            {/* Dezelfde kanaallabels als in de kalender (Meta = Instagram + Facebook), met de eigen namen en kleuren. */}
            <KanaalLabels platforms={f.platforms?.length > 0 ? f.platforms : [f.platform]} stijl={stijl} />
            <span className="inline-flex items-center gap-1">· <span className="h-2 w-2 rounded-full" style={{ backgroundColor: typeKleur(f.content_type, stijl.typeKleuren) }} />{typeNaam(f.content_type, stijl)}</span>
          </div>
        </div>
        <button onClick={onClose} className="h-7 w-7 flex items-center justify-center rounded-lg hover:bg-gray-100 text-gray-400 shrink-0">
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {typeAanpasbaar && (
          <div>
            <div className="text-[10px] text-gray-500 mb-1">Type <span className="text-gray-400">· het vakje krijgt de kleur van het type</span></div>
            <TypeKeuze waarde={editing ? f.content_type : typeNu ?? item.content_type} onKies={(t) => void kiesType(t)} stijl={stijl} />
          </div>
        )}
        {ingeplandKnop && (
          <div>
            {item.ingepland_op ? (
              <div className="flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold" style={INGEPLAND_STIJL}>
                  <CalendarCheck className="h-3.5 w-3.5" />Ingepland
                </span>
                <button type="button" disabled={busy} onClick={() => void wisselIngepland()} className="text-xs text-gray-500 underline underline-offset-2 hover:text-gray-800">Ongedaan maken</button>
              </div>
            ) : (
              <button type="button" disabled={busy} onClick={() => void wisselIngepland()} className="btn-secondary text-xs w-full">
                <CalendarCheck className="h-3.5 w-3.5" />Ingepland
              </button>
            )}
            {item.ingepland_op && (
              <p className="text-[11px] text-gray-400 mt-1">Op ingepland gezet {tijdstip(item.ingepland_op)}{item.ingepland_door ? ` door ${item.ingepland_door}` : ''}</p>
            )}
          </div>
        )}
        {(itemLabels.length > 0 || (magLabels && onLabels)) && (
          <div>
            <div className="text-[10px] text-gray-500 mb-1">Labels</div>
            {magLabels && onLabels ? (
              stijl.labels.length === 0 ? (
                <p className="text-xs text-gray-400">Nog geen labels. Maak ze via “Labels en kleuren” boven de kalender.</p>
              ) : (
                <div className="flex flex-wrap gap-1">
                  {stijl.labels.map((l) => {
                    const aan = itemLabels.includes(l.id)
                    return (
                      <button key={l.id} type="button" aria-pressed={aan}
                        onClick={() => onLabels(item.id, aan ? itemLabels.filter((x) => x !== l.id) : [...itemLabels, l.id])}
                        style={aan ? { backgroundColor: l.kleur, borderColor: l.kleur, color: tekstOp(l.kleur) } : undefined}
                        className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full border transition-colors ${aan ? 'font-medium' : 'border-gray-200 text-gray-600 hover:border-gray-400'}`}>
                        {aan ? <Check className="h-3 w-3" /> : <span className="h-2 w-2 rounded-full" style={{ backgroundColor: l.kleur }} />}
                        <span>{l.naam}</span>
                      </button>
                    )
                  })}
                </div>
              )
            ) : (
              <div className="flex flex-wrap gap-1">
                {itemLabels.map((id) => stijl.labels.find((l) => l.id === id)).filter((l): l is ContentLabel => !!l).map((l) => <LabelPil key={l.id} label={l} />)}
              </div>
            )}
          </div>
        )}
        {editing && (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <label>
                <span className="block text-[10px] text-gray-500 mb-1">Datum</span>
                <input type="date" className={inp} value={f.planned_date} onChange={(e) => setForm({ ...f, planned_date: e.target.value })} />
              </label>
              <label>
                <span className="block text-[10px] text-gray-500 mb-1">Tijdstip <span className="normal-case text-gray-400">(optioneel)</span></span>
                <input type="time" className={inp} value={(f.planned_time ?? '').slice(0, 5)} onChange={(e) => setForm({ ...f, planned_time: e.target.value || null })} />
              </label>
            </div>
            <div>
              <span className="block text-[10px] text-gray-500 mb-1">
                Kanalen <span className="normal-case text-gray-400">(meerdere mogelijk)</span>
              </span>
              <div className="flex flex-wrap gap-1.5">
                {ALL_PLATFORMS.map((p) => {
                  const active = normaliseerKanalen(
                    f.platforms?.length > 0 ? f.platforms : [f.platform],
                  ).includes(p)
                  return (
                    <button
                      key={p}
                      type="button"
                      onClick={() => togglePlatform(p)}
                      className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                        active
                          ? 'border-gray-900 bg-gray-100 text-black'
                          : 'border-gray-200 text-gray-500 hover:border-gray-300'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: kanaalKleur(p, stijl) }} />{kanaalNaam(p, stijl)}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        )}

        {(editing || f.caption) && (
          <div>
            <div className="text-[10px] text-gray-500 mb-1">Caption</div>
            {editing ? (
              <textarea rows={3} value={f.caption ?? ''} onChange={(e) => setForm({ ...f, caption: e.target.value })} className={inp} />
            ) : (
              <p className="text-sm whitespace-pre-wrap text-gray-700 leading-relaxed">{f.caption}</p>
            )}
          </div>
        )}

        {(editing || f.script) && (
          <div>
            <div className="text-[10px] text-gray-500 mb-1">Script / Hook / CTA</div>
            {editing ? (
              <textarea rows={6} value={f.script ?? ''} onChange={(e) => setForm({ ...f, script: e.target.value })} className={inp} />
            ) : (
              <p className="text-sm whitespace-pre-wrap text-gray-700 leading-relaxed">{f.script}</p>
            )}
          </div>
        )}

        {(editing || f.media_notes) && (
          <div>
            <div className="text-[10px] text-gray-500 mb-1">Media-notities</div>
            {editing ? (
              <textarea rows={3} value={f.media_notes ?? ''} onChange={(e) => setForm({ ...f, media_notes: e.target.value })} className={inp} />
            ) : (
              <p className="text-sm whitespace-pre-wrap text-gray-700">{f.media_notes}</p>
            )}
          </div>
        )}

        {item.status === 'published' && (item.published_at || item.published_url || item.published_platform) && (
          <div className="rounded-lg border border-purple-200 bg-purple-50 p-2.5 text-sm text-purple-900">
            <div className="text-[10px] mb-0.5">Gepubliceerd</div>
            {item.published_at && <div>{new Date(item.published_at).toLocaleDateString('nl-BE', { timeZone: 'Europe/Brussels' })}{item.published_platform ? ` · ${kanaalNaam(item.published_platform, stijl)}` : ''}</div>}
            {item.published_url && <a href={item.published_url} target="_blank" rel="noopener noreferrer" className="underline break-all">{item.published_url}</a>}
          </div>
        )}

        {isAdmin && (editing || f.interne_notitie) && (
          <div className="rounded-lg border border-dashed border-gray-300 bg-gray-50 p-2.5">
            <div className="text-[10px] text-gray-500 mb-1">Interne notitie <span className="normal-case">— enkel zichtbaar voor NextGenMedia</span></div>
            {editing ? (
              <textarea rows={2} value={f.interne_notitie ?? ''} onChange={(e) => setForm({ ...f, interne_notitie: e.target.value })} className={inp} />
            ) : (
              <p className="text-sm whitespace-pre-wrap text-gray-700">{f.interne_notitie}</p>
            )}
          </div>
        )}

        {isAdmin && item.klant_gewijzigd_op && (
          <p className="text-[11px] text-blue-800 bg-blue-50 border border-blue-200 rounded-lg px-2.5 py-1.5">Aangepast door de klant{item.klant_gewijzigd_door ? ` (${item.klant_gewijzigd_door})` : ''} op {new Date(item.klant_gewijzigd_op).toLocaleString('nl-BE', { timeZone: 'Europe/Brussels', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</p>
        )}

        {laadActiviteit && (opmerkingen.length > 0 || actions.onOpmerking) && (
          <div>
            <div className="text-[10px] text-gray-500 mb-1">Opmerkingen</div>
            {activiteit === null ? <p className="text-xs text-gray-400">{actMislukt ? NIET_GELADEN : 'Laden…'}</p> : opmerkingen.length === 0 ? <p className="text-xs text-gray-400">Nog geen opmerkingen.</p> : (
              <ul className="space-y-1.5">
                {opmerkingen.map((o, i) => (
                  <li key={i} className={`rounded-lg border px-2.5 py-1.5 ${o.rol === 'klant' ? 'border-amber-100 bg-amber-50/60' : 'border-gray-100 bg-gray-50'}`}>
                    <div className="text-[11px] text-gray-500"><b className="font-medium text-gray-800">{wie(o)}</b>{o.rol === 'klant' ? ' (klant)' : ' (NextGenMedia)'} · <span className="tabular-nums">{tijdstip(o.op)}</span></div>
                    <p className="text-sm text-gray-800 whitespace-pre-wrap break-words">{String(o.details?.tekst ?? '')}</p>
                  </li>
                ))}
              </ul>
            )}
            {actions.onOpmerking && (
              <div className="mt-2 space-y-1.5">
                <textarea rows={2} maxLength={2000} value={opmerking} onChange={(e) => setOpmerking(e.target.value)} className={inp} placeholder="Schrijf een opmerking…" aria-label="Opmerking" />
                <button type="button" disabled={busy || !opmerking.trim()} onClick={plaatsOpmerking} className="btn-secondary text-xs w-full">
                  <MessageSquare className="h-3 w-3" />
                  Opmerking plaatsen
                </button>
              </div>
            )}
          </div>
        )}

        {laadActiviteit && (
          <div>
            <div className="text-[10px] text-gray-500 mb-1">Activiteit</div>
            {activiteit === null ? <p className="text-xs text-gray-400">{actMislukt ? NIET_GELADEN : 'Laden…'}</p> : overigeActiviteit.length === 0 ? <p className="text-xs text-gray-400">Nog geen activiteit geregistreerd.</p> : (
              <ul className="space-y-1">
                {overigeActiviteit.slice(0, 12).map((a, i) => (
                  <li key={i} className="text-xs text-gray-600 flex gap-2">
                    <span className="tabular-nums text-gray-400 shrink-0">{tijdstip(a.op)}</span>
                    <span><b className="font-medium text-gray-800">{wie(a)}</b>{a.rol === 'klant' ? ' (klant)' : ''} {a.actie}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {item.status === 'changes_requested' && item.client_feedback && (
          <div className="text-sm rounded-lg border border-red-200 bg-red-50 p-3 text-red-700">
            <strong className="block mb-1 text-xs">Gevraagde aanpassing{(item.rondes ?? 0) > 0 ? ` · ronde ${item.rondes}` : ''}</strong>
            {item.client_feedback}
          </div>
        )}

        {deadline && (
          <p className={`text-xs ${isAdmin ? 'text-gray-500' : 'rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-amber-800'}`}>
            {isAdmin ? `Deadline klant: ${deadlineZin(deadline, false).replace('Keur goed voor ', '').replace(/\.$/, '')}${goedkeuring?.stilAkkoord ? ' · daarna goedgekeurd (geen reactie)' : ''}` : deadlineZin(deadline, !!goedkeuring?.stilAkkoord)}
          </p>
        )}
        {isAdmin && <MetricoolBlok itemId={item.id} itemStatus={item.status} />}
        {deadline && !isAdmin && goedkeuring?.stilAkkoord && goedkeuring.clausule && (
          <details className="-mt-2">
            <summary className="text-[11px] text-gray-500 underline underline-offset-2 cursor-pointer">Wat betekent dit?</summary>
            <p className="mt-1 text-xs text-gray-600 whitespace-pre-wrap">{goedkeuring.clausule.tekst}</p>
          </details>
        )}

        {rondeOpen && goedkeuring && (
          isAdmin ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-2">
              <p>Dit is aanpassingsronde {item.rondes}. Er zitten er {goedkeuring.rondes} in per post. Bevestig dat we deze ronde doen voor het opnieuw naar de klant gaat.</p>
              {actions.onRondeBevestigen && (
                <button type="button" disabled={busy} className="btn-secondary text-xs"
                  onClick={async () => { setBusy(true); try { await actions.onRondeBevestigen!(item.id) } catch { /* melding komt van de handler */ } finally { setBusy(false) } }}>
                  <Check className="h-3 w-3" />Ronde bevestigen
                </button>
              )}
            </div>
          ) : (
            <p className="text-xs text-gray-500">Er zitten {goedkeuring.rondes} aanpassingsrondes in per post. We bekijken je vraag en laten je weten hoe we verdergaan.</p>
          )
        )}
      </div>

      {/* Actions */}
      {toonActies && (
      <div className="p-4 border-t border-gray-100 space-y-3">
        {isAdmin ? (
          <>
            <div className="flex gap-2">
              {editing ? (
                <>
                  <button disabled={busy} onClick={save} className="btn-primary flex-1">
                    {busy ? <span className="h-4 w-4 border-2 border-black/20 border-t-black rounded-full animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                    <span>Opslaan</span>
                  </button>
                  <button onClick={() => { setForm(item); setEditing(false) }} className="btn-secondary">
                    Annuleer
                  </button>
                </>
              ) : (
                <button onClick={() => setEditing(true)} className="btn-secondary w-full">
                  <Pencil className="h-3.5 w-3.5" />
                  Bewerken
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {item.status === 'ready_for_review' && (
                <>
                  <button disabled={busy} onClick={() => zetStatus('approved')} className="btn-secondary text-xs flex-1">
                    <Check className="h-3 w-3" />
                    Goedkeuren
                  </button>
                  <button disabled={busy} onClick={() => zetStatus('draft')} className="btn-secondary text-xs">
                    Terug naar concept
                  </button>
                </>
              )}
              {(item.status === 'draft' || item.status === 'changes_requested') && (
                <button
                  disabled={busy || rondeOpen}
                  title={rondeOpen ? 'Bevestig eerst de extra aanpassingsronde.' : undefined}
                  onClick={async () => { setBusy(true); try { await actions.onSetStatus?.(item.id, 'ready_for_review') } catch { /* melding komt van de handler */ } finally { setBusy(false) } }}
                  className="btn-secondary text-xs flex-1"
                >
                  <Send className="h-3 w-3" />
                  Naar klant
                </button>
              )}
              {item.status === 'approved' && (
                <button
                  disabled={busy}
                  onClick={async () => { setBusy(true); try { await actions.onSetStatus?.(item.id, 'scheduled') } catch { /* melding komt van de handler */ } finally { setBusy(false) } }}
                  className="btn-secondary text-xs"
                >
                  Inplannen
                </button>
              )}
              {item.status === 'scheduled' && (
                <button
                  disabled={busy}
                  onClick={async () => { setBusy(true); try { await actions.onSetStatus?.(item.id, 'published') } catch { /* melding komt van de handler */ } finally { setBusy(false) } }}
                  className="btn-secondary text-xs"
                >
                  Gepubliceerd
                </button>
              )}
              {actions.onDelete && (
                <button
                  disabled={busy}
                  onClick={async () => {
                    if (!confirm('Item verwijderen?')) return
                    setBusy(true)
                    try { await actions.onDelete!(item.id); onClose() } catch { /* melding komt van de handler */ } finally { setBusy(false) }
                  }}
                  className="btn-danger text-xs ml-auto"
                >
                  Verwijder
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            {klantMagBewerken && (
              editing ? (
                <div className="flex gap-2">
                  <button disabled={busy} onClick={save} className="btn-primary flex-1">
                    {busy ? <span className="h-4 w-4 border-2 border-black/20 border-t-black rounded-full animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                    <span>Opslaan</span>
                  </button>
                  <button onClick={() => { setForm(item); setEditing(false) }} className="btn-secondary">Annuleer</button>
                </div>
              ) : (
                <button onClick={() => setEditing(true)} className="btn-secondary w-full">
                  <Pencil className="h-3.5 w-3.5" />
                  Zelf aanpassen
                </button>
              )
            )}
            {!editing && klantVergrendeld && (
              <p className="text-[11px] text-gray-500">Een item met status “{style.label}” kan je niet meer aanpassen.{actions.onOpmerking ? ' Plaats een opmerking als er iets moet veranderen.' : ''}</p>
            )}
            {!editing && (klantGoedkeuren || klantAfkeuren) && (
              <div className="space-y-3">
                {klantAfkeuren && (
                  <div>
                    <label className="block text-[10px] text-gray-500 mb-1">
                      Wat moet er anders?
                    </label>
                    <textarea
                      rows={3}
                      value={feedback}
                      onChange={(e) => setFeedback(e.target.value)}
                      className={inp}
                      placeholder="Beschrijf de aanpassing die je wil"
                    />
                  </div>
                )}
                <div className="flex gap-2">
                  {klantAfkeuren && (
                    <button
                      disabled={busy || !feedback.trim()}
                      onClick={async () => { setBusy(true); try { await actions.onRequestChanges!(item.id, feedback) } catch { /* melding komt van de handler */ } finally { setBusy(false) } }}
                      className="btn-secondary flex-1 text-xs"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Aanpassing vragen
                    </button>
                  )}
                  {klantGoedkeuren && (
                    <button
                      disabled={busy}
                      onClick={async () => { setBusy(true); try { await actions.onApprove!(item.id) } catch { /* melding komt van de handler */ } finally { setBusy(false) } }}
                      className="btn-primary flex-1 text-xs"
                    >
                      <Check className="h-3 w-3" />
                      Goedkeuren
                    </button>
                  )}
                </div>
              </div>
            )}
            {!editing && klantPlanning.length > 0 && (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  {klantPlanning.map((naar) => (
                    <button key={naar} type="button" disabled={busy}
                      onClick={async () => {
                        if (naar === 'published') { setPubliceer({ datum: dagBrussel(new Date()), kanaal: normaliseerKanalen(item.platforms?.length ? item.platforms : [item.platform])[0] ?? '', link: '' }); return }
                        await zetStatus(naar)
                      }}
                      className={naar === 'published' || naar === 'ready_for_review' ? 'btn-primary text-xs flex-1' : 'btn-secondary text-xs flex-1'}>
                      {naar === 'ready_for_review' && <Send className="h-3 w-3" />}
                      <span>{overgangLabel(item.status, naar)}</span>
                    </button>
                  ))}
                </div>
                {publiceer && (
                  <div className="rounded-lg border border-gray-200 p-2.5 space-y-2">
                    <p className="text-[11px] text-gray-500">Enkel de status in de kalender — er wordt niets op sociale media geplaatst.</p>
                    <div className="grid grid-cols-2 gap-2">
                      <label><span className="block text-[10px] text-gray-500 mb-1">Publicatiedatum</span><input type="date" className={inp} max={dagBrussel(new Date())} value={publiceer.datum} onChange={(e) => setPubliceer({ ...publiceer, datum: e.target.value })} /></label>
                      <label><span className="block text-[10px] text-gray-500 mb-1">Kanaal</span><select className={inp} value={publiceer.kanaal} onChange={(e) => setPubliceer({ ...publiceer, kanaal: e.target.value })}>{normaliseerKanalen(item.platforms?.length ? item.platforms : [item.platform]).map((k) => <option key={k} value={k}>{kanaalNaam(k, stijl)}</option>)}</select></label>
                    </div>
                    <label className="block"><span className="block text-[10px] text-gray-500 mb-1">Link naar de post <span className="normal-case text-gray-400">(optioneel)</span></span><input type="url" className={inp} value={publiceer.link} onChange={(e) => setPubliceer({ ...publiceer, link: e.target.value })} placeholder="https://" /></label>
                    <div className="flex gap-2">
                      <button type="button" disabled={busy} onClick={async () => { setBusy(true); try { await actions.onSetStatus!(item.id, 'published', { published_at: publiceer.datum, published_platform: publiceer.kanaal || null, published_url: publiceer.link || null }); setPubliceer(null) } catch { /* melding komt van de handler */ } finally { setBusy(false) } }} className="btn-primary text-xs flex-1">Bevestigen</button>
                      <button type="button" onClick={() => setPubliceer(null)} className="btn-secondary text-xs">Annuleer</button>
                    </div>
                  </div>
                )}
              </div>
            )}
            {!editing && klantVerwijderen && (
              <button
                disabled={busy}
                onClick={async () => {
                  if (!confirm(`“${item.title}” definitief verwijderen? Dit kan niet ongedaan gemaakt worden.`)) return
                  setBusy(true)
                  try { await actions.onDelete!(item.id); onClose() } catch { /* melding komt van de handler */ } finally { setBusy(false) }
                }}
                className="btn-secondary text-xs w-full text-red-700"
              >
                Verwijderen
              </button>
            )}
            {!editing && klantNiets && !klantVergrendeld && !actions.onOpmerking && (
              <p className="text-xs text-gray-400 text-center">Geen actie vereist op dit moment.</p>
            )}
          </>
        )}
      </div>
      )}
    </aside>
  )
}

/**
 * De kalender personaliseren, per klant (klant en team zien hetzelfde):
 * waarop de vakjes kleuren, eigen labels, en een naam en kleur per type,
 * kanaal en fase. Elke wijziging is meteen bewaard.
 */
function Personaliseren({
  stijl, actie, onStijl, onSluit, tab, onTab,
}: {
  stijl: KalenderStijl
  actie: KalenderStijlBeheer['actie']
  onStijl: (s: KalenderStijl) => void
  onSluit: () => void
  tab: PersTab
  onTab: (t: PersTab) => void
}) {
  const [naam, setNaam] = useState('')
  const [kleur, setKleur] = useState(KLEUREN[7])
  /** Het label dat je aanpast, met hoe het was toen je het opende. */
  const [bewerk, setBewerk] = useState<(ContentLabel & { gezien: ContentLabel }) | null>(null)
  const [bezig, setBezig] = useState(false)
  const inp = 'w-full px-3 py-1.5 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-gray-900/15 focus:border-gray-900'
  const blok = standaardBlokKleur(stijl)

  const doe = async (b: Record<string, unknown>): Promise<boolean> => {
    setBezig(true)
    try { const u = await actie(b); if (u.stijl) onStijl(u.stijl); return true } catch { return false } finally { setBezig(false) }
  }
  /** Meteen tonen, bewaren, en terugzetten als het niet lukt. `gezien` = wat hier stond: de server past enkel jouw keuze toe. */
  const weergave = async (deel: Partial<KalenderStijl>) => {
    const vorige = stijl
    onStijl({ ...stijl, ...deel })
    const gezien = Object.fromEntries(Object.keys(deel).map((k) => [k, vorige[k as keyof KalenderStijl]]))
    if (!(await doe({ actie: 'weergave', ...deel, gezien }))) onStijl(vorige)
  }
  const voegToe = useEenTegelijk(async () => {
    if (!naam.trim()) return
    if (await doe({ actie: 'label_maak', naam, kleur })) setNaam('')
  })
  const faseKleur = async (fase: FaseKey, k: string | null) => {
    const vorige = stijl
    const kleuren: FaseKleuren = { ...stijl.faseKleuren }
    if (k) kleuren[fase] = k; else delete kleuren[fase]
    onStijl({ ...stijl, faseKleuren: kleuren })
    if (!(await doe({ actie: 'kleuren', kleuren, gezien: vorige.faseKleuren }))) onStijl(vorige)
  }
  const zet = <T extends Record<string, string | undefined>>(map: T, k: string, v: string | null): T => {
    const n = { ...map } as Record<string, string | undefined>
    if (v) n[k] = v; else delete n[k]
    return n as T
  }
  const typeKleurZet = (t: TypeKey, k: string | null) => void weergave({ typeKleuren: zet(stijl.typeKleuren, t, k) })
  const typeNaamZet = (t: TypeKey, n: string | null) => void weergave({ typeNamen: zet(stijl.typeNamen, t, n) })
  const kanaalKleurZet = (c: string, k: string | null) => void weergave({ kanaalKleuren: zet(stijl.kanaalKleuren, c, k) })
  const kanaalNaamZet = (c: string, n: string | null) => void weergave({ kanaalNamen: zet(stijl.kanaalNamen, c, n) })
  const kiesBlok = (b: BlokKleur) => void weergave({ blokKleur: b })
  const bewaarLabel = async () => { if (bewerk && await doe({ actie: 'label_wijzig', ...bewerk })) setBewerk(null) }

  /** "Zet de vakjes op …" als de kalender nu op iets anders kleurt. */
  const NaarBlok = ({ op, tekst }: { op: BlokKleur; tekst: string }) => blok === op ? null : (
    <button type="button" disabled={bezig} onClick={() => kiesBlok(op)} className="text-[11px] text-gray-600 underline underline-offset-2 hover:text-gray-900">{tekst}</button>
  )

  const TABS: { key: PersTab; label: string }[] = [
    { key: 'vakjes', label: 'Kleur vakjes' }, { key: 'labels', label: 'Labels' }, { key: 'types', label: 'Types' },
    { key: 'kanalen', label: 'Kanalen' }, { key: 'fases', label: 'Fases' },
  ]

  return (
    <div className="border-b border-gray-100 bg-gray-50/60 px-3 sm:px-4 py-4 space-y-4">
      <div className="flex items-center gap-2">
        <div className="flex flex-wrap gap-1 flex-1" role="tablist" aria-label="Personaliseren">
          {TABS.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => onTab(t.key)}
              className={`text-xs px-3 py-1.5 rounded-full border ${tab === t.key ? 'bg-black text-white border-black' : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50'}`}>{t.label}</button>
          ))}
        </div>
        <button type="button" onClick={onSluit} aria-label="Sluiten" className="h-7 w-7 flex items-center justify-center rounded-lg hover:bg-gray-100 text-gray-400 shrink-0"><X className="h-4 w-4" /></button>
      </div>

      {tab === 'vakjes' && (
        <section className="space-y-2.5">
          <p className="text-xs text-gray-500">Waarop krijgen de vakjes in de kalender hun kleur? Geldt voor deze kalender: klant en team zien hetzelfde. Het bolletje in elk vakje blijft de status tonen.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {BLOK_KLEUREN.map((b) => (
              <button key={b.key} type="button" disabled={bezig} onClick={() => kiesBlok(b.key)} aria-pressed={blok === b.key}
                className={`text-left rounded-lg border bg-white px-3 py-2 ${blok === b.key ? 'border-gray-900 ring-1 ring-gray-900' : 'border-gray-200 hover:border-gray-300'}`}>
                <div className="text-sm font-medium">{b.label}</div>
                <div className="text-[11px] text-gray-500">{b.uitleg}</div>
              </button>
            ))}
          </div>
          {blok === 'een' && (
            <div className="rounded-lg border border-gray-200 bg-white px-3 py-2">
              <div className="text-xs font-medium mb-1.5">Kleur van alle vakjes</div>
              <KleurKiezer waarde={stijl.eenKleur ?? '#3b82f6'} onKies={(k) => void weergave({ eenKleur: k })} />
            </div>
          )}
        </section>
      )}

      {tab === 'labels' && (
        <section className="space-y-2.5 max-w-xl">
          <div className="flex items-start gap-2 flex-wrap">
            <p className="text-xs text-gray-500 flex-1 min-w-[200px]">Eigen labels voor deze kalender, bijvoorbeeld “Nieuwbouwproject” of “Renovatiepand”. Een label verandert niets aan de post zelf. Je zet ze op een post in het detailvenster en filtert erop boven de kalender.</p>
            <NaarBlok op="label" tekst="Vakjes kleuren op label" />
          </div>
          {stijl.labels.length > 0 && (
            <ul className="space-y-1">
              {stijl.labels.map((l) => bewerk?.id === l.id ? (
                <li key={l.id} className="rounded-lg border border-gray-200 bg-white p-2 space-y-2">
                  <input className={inp} value={bewerk.naam} maxLength={40} onChange={(e) => setBewerk({ ...bewerk, naam: e.target.value })} aria-label="Naam van het label"
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void bewaarLabel() } }} />
                  <KleurKiezer waarde={bewerk.kleur} onKies={(k) => setBewerk({ ...bewerk, kleur: k })} />
                  <div className="flex gap-2">
                    <button type="button" disabled={bezig || !bewerk.naam.trim()} onClick={() => void bewaarLabel()} className="btn-primary text-xs flex-1">Bewaren</button>
                    <button type="button" onClick={() => setBewerk(null)} className="btn-secondary text-xs">Annuleer</button>
                  </div>
                </li>
              ) : (
                <li key={l.id} className="flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-2 py-1.5">
                  <LabelPil label={l} />
                  <span className="flex-1" />
                  <button type="button" onClick={() => setBewerk({ ...l, gezien: l })} aria-label={`${l.naam} aanpassen`} className="h-6 w-6 flex items-center justify-center rounded hover:bg-gray-100 text-gray-500"><Pencil className="h-3.5 w-3.5" /></button>
                  <button type="button" disabled={bezig} aria-label={`${l.naam} verwijderen`}
                    onClick={() => { if (confirm(`Label “${l.naam}” verwijderen? Het verdwijnt ook van de posts waar het op staat. De posts zelf blijven.`)) void doe({ actie: 'label_verwijder', id: l.id }) }}
                    className="h-6 w-6 flex items-center justify-center rounded hover:bg-red-50 text-gray-500 hover:text-red-600"><Trash2 className="h-3.5 w-3.5" /></button>
                </li>
              ))}
            </ul>
          )}
          <div className="rounded-lg border border-dashed border-gray-300 bg-white p-2 space-y-2">
            <div className="flex gap-2">
              <input className={inp} value={naam} maxLength={40} onChange={(e) => setNaam(e.target.value)} placeholder="Nieuw label" aria-label="Nieuw label"
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void voegToe() } }} />
              <button type="button" disabled={bezig || !naam.trim()} onClick={voegToe} className="btn-primary text-xs shrink-0"><Plus className="h-3.5 w-3.5" />Toevoegen</button>
            </div>
            <KleurKiezer waarde={kleur} onKies={setKleur} />
          </div>
        </section>
      )}

      {tab === 'types' && (
        <section className="space-y-2.5">
          <div className="flex items-start gap-2 flex-wrap">
            <p className="text-xs text-gray-500 flex-1 min-w-[200px]">Een eigen naam en kleur voor elk type. De naam zie je overal: in de kalender, bij het inplannen en in het detail.</p>
            <NaarBlok op="type" tekst="Vakjes kleuren op type" />
          </div>
          <ul className="grid gap-2 md:grid-cols-2">
            {TYPES.map((t) => (
              <OptieRij key={t.key} standaardNaam={t.label} naam={stijl.typeNamen[t.key] ?? null} kleur={stijl.typeKleuren[t.key] ?? null} standaardKleur={t.standaard} bezig={bezig}
                onNaam={(n) => typeNaamZet(t.key, n)} onKleur={(k) => typeKleurZet(t.key, k)} />
            ))}
          </ul>
        </section>
      )}

      {tab === 'kanalen' && (
        <section className="space-y-2.5">
          <div className="flex items-start gap-2 flex-wrap">
            <p className="text-xs text-gray-500 flex-1 min-w-[200px]">Een eigen naam en kleur voor elk kanaal: voor de labels op de vakjes en bij het inplannen. Meta staat in de vakjes als Instagram en Facebook, tenzij je Meta een eigen naam geeft.</p>
            <NaarBlok op="kanaal" tekst="Vakjes kleuren op kanaal" />
          </div>
          <ul className="grid gap-2 md:grid-cols-2">
            {KANALEN.map((c) => (
              <OptieRij key={c.slug} standaardNaam={c.label} naam={stijl.kanaalNamen[c.slug] ?? null} kleur={stijl.kanaalKleuren[c.slug] ?? null} standaardKleur={KANAAL_STANDAARD[c.slug] ?? '#6b7280'} bezig={bezig}
                onNaam={(n) => kanaalNaamZet(c.slug, n)} onKleur={(k) => kanaalKleurZet(c.slug, k)} />
            ))}
          </ul>
        </section>
      )}

      {tab === 'fases' && (
        <section className="space-y-2.5">
          <div className="flex items-start gap-2 flex-wrap">
            <p className="text-xs text-gray-500 flex-1 min-w-[200px]">Een kleur per fase: voor het bolletje in elk vakje, en voor het hele vakje als je op status kleurt.</p>
            <NaarBlok op="status" tekst="Vakjes kleuren op status" />
          </div>
          <ul className="grid gap-2 md:grid-cols-2">
            {FASES.map((f) => {
              const eigen = stijl.faseKleuren[f.key]
              return (
                <li key={f.key} className="rounded-lg border border-gray-200 bg-white px-2.5 py-2">
                  <div className="flex items-center gap-2 mb-1.5">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: eigen ?? f.standaard }} />
                    <span className="text-xs font-medium">{f.label}</span>
                    {eigen && <button type="button" disabled={bezig} onClick={() => faseKleur(f.key, null)} className="ml-auto text-[11px] text-gray-500 underline underline-offset-2">Standaard</button>}
                  </div>
                  <KleurKiezer waarde={eigen ?? f.standaard} onKies={(k) => faseKleur(f.key, k === f.standaard ? null : k)} />
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </div>
  )
}

/** Eén type of kanaal: eigen naam (bewaard bij Enter of het verlaten van het veld) en kleur. */
function OptieRij({ standaardNaam, naam, kleur, standaardKleur, bezig, onNaam, onKleur }: {
  standaardNaam: string; naam: string | null; kleur: string | null; standaardKleur: string; bezig: boolean
  onNaam: (n: string | null) => void; onKleur: (k: string | null) => void
}) {
  const [tekst, setTekst] = useState(naam ?? '')
  useEffect(() => { setTekst(naam ?? '') }, [naam])
  const bewaar = () => {
    const n = tekst.replace(/\s+/g, ' ').trim()
    const nieuw = n && n !== standaardNaam ? n : null
    if (nieuw !== (naam ?? null)) onNaam(nieuw)
    if (!nieuw) setTekst('')
  }
  const k = kleur ?? standaardKleur
  return (
    <li className="rounded-lg border border-gray-200 bg-white px-2.5 py-2 space-y-1.5">
      <div className="flex items-center gap-2">
        <span className="h-3 w-5 rounded border shrink-0" style={kleurBlok(k)} />
        <input value={tekst} onChange={(e) => setTekst(e.target.value)} onBlur={bewaar} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur() } }}
          placeholder={standaardNaam} maxLength={30} aria-label={`Naam voor ${standaardNaam}`}
          className="flex-1 min-w-0 px-2 py-1 text-sm border border-transparent rounded-md hover:border-gray-200 focus:border-gray-900 focus:outline-none font-medium" />
        {(naam || kleur) && <button type="button" disabled={bezig} onClick={() => { if (naam) onNaam(null); if (kleur) onKleur(null); setTekst('') }} className="text-[11px] text-gray-500 underline underline-offset-2 shrink-0">Standaard</button>}
      </div>
      <KleurKiezer waarde={k} onKies={(x) => onKleur(x === standaardKleur ? null : x)} />
    </li>
  )
}

function KleurKiezer({ waarde, onKies }: { waarde: string; onKies: (k: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Kleur">
      {KLEUREN.map((k) => (
        <button key={k} type="button" role="radio" aria-checked={waarde === k} aria-label={k} onClick={() => onKies(k)}
          className={`h-5 w-5 rounded-full border border-black/10 transition ${waarde === k ? 'ring-2 ring-offset-1 ring-gray-900' : 'hover:scale-110'}`}
          style={{ backgroundColor: k }} />
      ))}
    </div>
  )
}
