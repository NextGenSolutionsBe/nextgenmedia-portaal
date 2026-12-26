'use client'

import { isTik, isZijwaarts, VEEG_RUST_MS, vingerRichting, HOUD_MS, HOUD_LEEG_MS, teVerVoorHouden, selectieEinde, geselecteerdTot, beginOpRooster, randScroll } from '@/lib/agenda/veeg'
import { schaalVoor, weekendGewicht, maxBegin, klem, verend, naarStap, zichtVoor, beginNaKnijpen, beginNaVegen, snelheid, dagVanDeel, deelVanDag, RUIM_TOT } from '@/lib/agenda/zoom'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { Check, Flag, Video, MapPin, Plus, Lock, RotateCcw, Clock, Folder, Aperture, Repeat, Paperclip, Car } from 'lucide-react'
import {
  plaatsVan, dagenVan, perDagVan, legUit, vandaag, plusDagen, zoneNaarIso, dag, uur, kortDag, enkelDeadline, deadlineLabel, waarIs,
  type Item, type Weergave, type Persoon,
} from '@/lib/agenda/model'
import { reisZones, reisTekst } from '@/lib/agenda/reistijd'
import { Avatars, focusRing, donkerder } from './gedeeld'

const PX_MIN = 1 // 60 px per uur (computer)
const PX_MIN_GSM = 0.6 // 36 px per uur op de gsm, zoals ClickUp: meer van de dag in beeld
/** Met de vinger een blok aan het verplaatsen (of net gedaan): dan telt een veegbeweging niet als naar de volgende week. */
export const agendaSleep = { bezig: false, tot: 0, veegOp: 0, pan: false }
/** Enkel taken uit de agenda zelf (geen meetings of shoots) worden voorgeladen bij hoveren (item-venster.tsx). */
const voorladenId = (i: Item) => (i.bron === 'ag' ? i.id : undefined)
const stopSleep = () => { if (agendaSleep.bezig) { agendaSleep.bezig = false; agendaSleep.tot = Date.now() } }
const SNAP = 15
const DAGNAAM = ['ma', 'di', 'wo', 'do', 'vr', 'za', 'zo']
const DAGNAAM_LANG = ['Maandag', 'Dinsdag', 'Woensdag', 'Donderdag', 'Vrijdag', 'Zaterdag', 'Zondag']
const weekdag = (d: string) => (new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7

/** Rustige kleur zoals ClickUp: een licht vlak met links een streep in de volle kleur, altijd donkere tekst. */
function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
const mix = (a: [number, number, number], b: [number, number, number], t: number) => `rgb(${a.map((x, i) => Math.round(x + (b[i] - x) * t)).join(',')})`
/** Completed: doorzichtig lichtgroen met fijne lichtgrijze streepjes, zodat je in één oogopslag ziet wat al gedaan is. */
export const KLAAR_STIJL: React.CSSProperties = {
  backgroundImage: 'repeating-linear-gradient(135deg, rgba(134, 214, 160, 0.26) 0px, rgba(134, 214, 160, 0.26) 6px, rgba(150, 156, 152, 0.24) 6px, rgba(150, 156, 152, 0.24) 7.5px)',
  borderLeft: '3px solid #4caf73',
  color: 'var(--klaar-tekst)',
}
const isKlaar = (i: Item) => i.status === 'klaar'
/** Afvinken kan bij taken en bij meetings (ook die uit de Meeting Inplanner). */
// Shoots sinds 3 dec 2026 ook (zoals een meeting; de server kijkt het recht shoots/aanpassen na).
const kanAfvinken = (i: Item) => i.bron === 'ag' || i.bron === 'meeting' || i.bron === 'shoot' || (i.bron === 'reeks' && i.reeks?.soort === 'taak')
const stijlVan = (i: Item, kleur: string) => (isKlaar(i) ? KLAAR_STIJL : vlak(kleur))

export function vlak(kleur: string): React.CSSProperties {
  const geldig = /^#[0-9a-f]{6}$/i.test(kleur) ? kleur : '#e5e7eb'
  const c = rgb(geldig)
  const licht = (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255 > 0.6
  return {
    // Overdag exact zoals vroeger; de mengkleur erover volgt dag of nacht (9 dec 2026):
    // de kleur gemengd met het vlak (wit overdag, #141414 's nachts). Kent de browser
    // color-mix niet, dan valt de laag weg en blijft de kleur van vroeger staan.
    backgroundColor: mix(c, [255, 255, 255], licht ? 0.45 : 0.86),
    backgroundImage: `linear-gradient(${mengVlak(geldig, licht ? 'licht' : 'gewoon')}, ${mengVlak(geldig, licht ? 'licht' : 'gewoon')})`,
    borderLeft: `3px solid ${licht ? mix(c, [0, 0, 0], 0.28) : `rgb(${c.join(',')})`}`,
    color: 'rgb(var(--c-gray-900))',
  }
}
/** De kleur gemengd met het vlak; hoeveel kleur staat in globals.css (--blok-licht, --blok-gewoon), per thema. */
const mengVlak = (hex: string, soort: 'licht' | 'gewoon') => `color-mix(in srgb, ${hex} var(--blok-${soort}), rgb(var(--wit)))`

/** De reistijdzone: dezelfde kleur als het blok, maar vervaagd en fijn gearceerd, met een stippellijn. */
function reisVlak(kleur: string): React.CSSProperties {
  const geldig = /^#[0-9a-f]{6}$/i.test(kleur) ? kleur : '#e5e7eb'
  const c = rgb(geldig)
  const licht = (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255 > 0.6
  // Overdag zoals vroeger; de gemengde laag volgt dag of nacht (globals.css: --reis-kleur, --reis-arcering).
  const gemengd = `color-mix(in srgb, ${geldig} var(--reis-kleur), rgb(var(--wit)))`
  return {
    backgroundColor: mix(c, [255, 255, 255], licht ? 0.7 : 0.9),
    backgroundImage: `repeating-linear-gradient(135deg, var(--reis-arcering) 0 4px, transparent 4px 9px), linear-gradient(${gemengd}, ${gemengd})`,
    borderLeft: `3px dashed ${licht ? mix(c, [0, 0, 0], 0.25) : mix(c, [255, 255, 255], 0.35)}`,
  }
}

/**
 * De reistijd vóór en na alles op locatie (6 dec 2026): een vervaagde, gearceerde zone met "10 min rijden"
 * (vanaf Corda Campus). Een geschatte rit (adres niet op de kaart) zegt dat ook. Onder de blokken.
 */
export function ReisZones({ i, vanMin, totMin, pxMin, kleur, links, breed, compact = false }: { i: Item; vanMin: number; totMin: number; pxMin: number; kleur: string; links: string; breed: string; compact?: boolean }) {
  if (!i.reistijd && !i.reistijdTerug) return null
  const heenMin = i.reistijd ?? 0, terugMin = i.reistijdTerug ?? i.reistijd ?? 0
  const z = reisZones(vanMin, totMin, heenMin, terugMin)
  const tekst = (m: number) => `${i.reisGeschat ? '± ' : ''}${reisTekst(m)}`
  return <>{(['heen', 'terug'] as const).map((k) => {
    const r = z[k]
    if (!r) return null
    const m = k === 'heen' ? heenMin : terugMin
    const hoog = (r.tot - r.van) * pxMin
    const uitleg = `Reistijd ${k === 'heen' ? 'heen' : 'terug'}: ${tekst(m)} rijden vanaf Corda Campus${i.reisGeschat ? ' (geschat: het adres staat niet op de kaart, vul een volledig adres in)' : ''}`
    return (
      <div key={`reis-${k}-${i.bron}-${i.id}`} data-reistijd={k} title={uitleg} aria-label={uitleg}
        className={`absolute overflow-hidden flex items-center gap-1 text-gray-700 font-medium ${compact ? 'rounded-[4px] px-0.5 text-[9.5px]' : 'rounded-md px-1.5 text-[11px]'}`}
        style={{ ...reisVlak(kleur), top: r.van * pxMin + (k === 'heen' ? 1 : 0), height: Math.max(3, hoog - 1), left: links, width: breed }}>
        {hoog >= 14 && <><Car className={`${compact ? 'h-2.5 w-2.5' : 'h-3 w-3'} shrink-0`} /><span className="truncate tabular-nums">{tekst(m)}{!compact ? ' rijden' : ''}</span></>}
      </div>
    )
  })}</>
}

/**
 * Waar het is, op het eerste zicht (6 dec 2026, duidelijker gemaakt dezelfde dag): een zwart labeltje
 * met een camera voor Google Meet en een pin voor een adres (shoot: een lens). Is er plaats in het
 * blok, dan staat er ook "Meet" of "Locatie" bij.
 */
export function WaarBadge({ i, klein = false, tekst = false }: { i: Item; klein?: boolean; tekst?: boolean | 'altijd' }) {
  const w = i.bron === 'shoot' ? { online: false, locatie: false } : waarIs(i)
  const delen: { icoon: typeof Video; label: string; uitleg: string }[] = []
  if (i.bron === 'shoot') delen.push({ icoon: Aperture, label: 'Shoot', uitleg: i.locatie ? `Shoot · ${i.locatie}` : 'Shoot' })
  if (w.online) delen.push({ icoon: Video, label: 'Meet', uitleg: 'Google Meet (online)' })
  if (w.locatie) delen.push({ icoon: MapPin, label: 'Locatie', uitleg: `Op locatie: ${i.locatie}` })
  if (!delen.length) return null
  return <>{delen.map(({ icoon: I, label, uitleg }) => (
    <span key={label} title={uitleg} aria-label={uitleg}
      className={`inline-flex shrink-0 items-center justify-center gap-0.5 rounded-[5px] bg-gray-900 text-white leading-none ${klein ? 'h-[14px] min-w-[14px] px-[2px]' : 'h-[18px] min-w-[18px] px-[3px]'}`}>
      <I className={klein ? 'h-[10px] w-[10px]' : 'h-3 w-3'} strokeWidth={2.4} aria-hidden />
      {tekst && <span className={`${tekst === 'altijd' ? '' : 'hidden [@container(min-width:190px)]:inline'} text-[10px] font-semibold pr-0.5`}>{label}</span>}
    </span>
  ))}</>
}

/** Bestanden, links of docs bij de taak: een wit labeltje met een paperclip en het aantal. */
export function BijlageBadge({ n, klein = false }: { n?: number; klein?: boolean }) {
  if (!n) return null
  const uitleg = `${n} ${n === 1 ? 'bijlage' : 'bijlagen'}`
  return (
    <span title={uitleg} aria-label={uitleg}
      className={`inline-flex shrink-0 items-center gap-0.5 rounded-[5px] bg-white text-gray-900 ring-1 ring-gray-900/25 leading-none font-semibold tabular-nums ${klein ? 'h-[14px] px-[2px] text-[9px]' : 'h-[18px] px-1 text-[10.5px]'}`}>
      <Paperclip className={klein ? 'h-[10px] w-[10px]' : 'h-3 w-3'} strokeWidth={2.4} aria-hidden />
      {n > 1 && <span>{n}</span>}
    </span>
  )
}

export type Verplaatsing = { start_op: string | null; eind_op: string | null; heel_dag: boolean; deadline_op?: string | null }
/** Klant of map van een item ("TM Technics") met de kleur van de map. */
export type Herkomst = { naam: string; kleur: string | null }

/** Klein label met het gekleurde mapje en de klant of map, zodat je ziet waarvoor een blok is. */
function HerkomstLabel({ h, klein = false }: { h: Herkomst | null | undefined; klein?: boolean }) {
  if (!h) return null
  return (
    <span title={h.naam} className={`inline-flex min-w-0 max-w-full items-center gap-1 rounded bg-white/80 ring-1 ring-black/[0.07] font-semibold text-gray-800 leading-none whitespace-nowrap ${klein ? 'h-[18px] px-1 text-[11px]' : 'h-5 px-1.5 text-[12px]'}`}>
      <Folder className={`${klein ? 'h-3 w-3' : 'h-3.5 w-3.5'} shrink-0`} style={{ fill: h.kleur ?? '#e5e7eb', color: h.kleur ? donkerder(h.kleur, 0.35) : '#9ca3af' }} aria-hidden />
      <span className="truncate">{h.naam}</span>
    </span>
  )
}

export type NieuwMoment = { dag: string; vanMin?: number; totMin?: number; heelDag: boolean }

type Props = {
  weergave: Weergave
  datum: string
  items: Item[]
  /** False zolang deze periode nog niet geladen is: dan staat er nergens "Niets gepland". */
  geladen?: boolean
  kleur: (i: Item) => string
  /** Bij welke klant of map een item hoort, als label op het blok. */
  herkomst?: (i: Item) => Herkomst | null
  personen: Map<string, Persoon>
  magAanpassen: boolean
  magToevoegen: boolean
  onOpen: (i: Item) => void
  onKlaar: (i: Item) => void
  onVerplaats: (i: Item, v: Verplaatsing) => void
  onNieuw: (m: NieuwMoment) => void
  onDag: (d: string) => void
  /** Net versleept (id → tijdstip): komt onderaan bij zijn dag in de rij "Hele dag". */
  laatst?: Map<string, number>
  /** Gsm, week en werkweek: hoeveel dagen je ziet (knijpen met twee vingers). Leeg = de hele week. */
  zicht?: number | null
  onZicht?: (k: number) => void
  /** In de carrousel: -1 = vorige periode (toont het einde), 1 = volgende (toont het begin), 0 = wat je ziet. */
  kant?: -1 | 0 | 1
}

const hhmm = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
const snap = (min: number) => Math.max(0, Math.min(1440, Math.round(min / SNAP) * SNAP))
const isoOp = (d: string, min: number) => (min >= 1440 ? zoneNaarIso(plusDagen(d, 1), '00:00') : zoneNaarIso(d, hhmm(min)))
const verschuifDagen = (iso: string | null, n: number) => (iso ? zoneNaarIso(plusDagen(dag(iso), n), uur(iso)) : null)
const dagenTussen = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000)
const sleepbaar = (i: Item, mag: boolean) => mag && i.bron === 'ag'
/** Een taak met enkel een deadline naar een andere dag: de deadline schuift mee, het uur blijft. */
const deadlineVerschoven = (i: Item, n: number): Verplaatsing => ({ start_op: null, eind_op: verschuifDagen(i.eind_op, n), deadline_op: verschuifDagen(i.deadline_op, n), heel_dag: false })

/**
 * De deadline als duidelijk label: zwart met een klokje, rood als ze voorbij is.
 * `lang` = "Deadline 17:00"; anders kort ("17:00", of "vr 17:00" op een andere dag).
 */
export function DeadlineLabel({ i, opDag, lang = false, klein = false, metUur = false }: { i: Pick<Item, 'deadline_op' | 'status'>; opDag?: string; lang?: boolean; klein?: boolean; metUur?: boolean }) {
  if (!i.deadline_op) return null
  const l = deadlineLabel(i.deadline_op, opDag)
  const kort = l.tekst.replace(/^Deadline /, '')
  const laat = l.teLaat && i.status !== 'klaar'
  return (
    <span title={`${l.tekst}${laat ? ' (voorbij)' : ''}`}
      className={`inline-flex shrink-0 items-center gap-0.5 rounded font-semibold tabular-nums leading-none whitespace-nowrap ${klein ? 'h-[19px] px-1.5 text-[11.5px]' : 'h-[22px] px-2 text-[12.5px]'} ${i.status === 'klaar' ? 'bg-black/10 text-current' : laat ? 'bg-red-600 text-white' : 'bg-gray-900 text-white'}`}>
      {/* Naast de titel in een smal blokje enkel het klokje: de titel gaat voor, het uur staat in de tooltip. Op een eigen regel (metUur) staat het uur er, behalve in een half blok. */}
      <Clock className={klein ? 'h-3 w-3' : 'h-3.5 w-3.5'} />{lang ? l.tekst : <span className={!klein ? '' : metUur ? '[@container(max-width:115px)]:hidden' : '[@container(max-width:190px)]:hidden'}>{kort}</span>}
    </span>
  )
}

export function Kalender(p: Props) {
  if (p.weergave === 'maand') return <Maand {...p} />
  if (p.weergave === 'planning') return <Planning {...p} />
  return <Rooster {...p} />
}

/**
 * Een toestel zonder muis (gsm, tablet): een taak zonder uur versleep je dan door ze even in te
 * houden (zoals een blok), niet met het slepen van de browser, dat daar niet of slecht werkt.
 */
function useGrof(): boolean {
  const vraag = '(hover: none) and (pointer: coarse)'
  const [grof, setGrof] = useState(() => typeof window !== 'undefined' && window.matchMedia(vraag).matches)
  useEffect(() => {
    const mq = window.matchMedia(vraag)
    const f = () => setGrof(mq.matches)
    f(); mq.addEventListener('change', f)
    return () => mq.removeEventListener('change', f)
  }, [])
  return grof
}

/** Kort trilsignaal bij het optillen (niet elk toestel kan het, een iPhone bv. niet). */
const tril = () => { try { navigator.vibrate?.(15) } catch { /* niet elk toestel */ } }

/** Gsm-breedte: week en werkweek passen dan op het scherm met compacte blokjes. */
function useSmal(): boolean {
  const [smal, setSmal] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)')
    const f = () => setSmal(mq.matches)
    f(); mq.addEventListener('change', f)
    return () => mq.removeEventListener('change', f)
  }, [])
  return smal
}

// ── Een item als blokje ─────────────────────────────────────────────────────

function Vinkje({ i, onKlaar, klein }: { i: Item; onKlaar: (i: Item) => void; klein?: boolean }) {
  if (!kanAfvinken(i)) return null
  const aan = i.status === 'klaar'
  return (
    <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onKlaar(i) }} aria-label={aan ? 'Terug open zetten' : 'Afvinken'}
      className={`shrink-0 ${klein ? 'h-3.5 w-3.5' : 'h-4 w-4'} rounded-full border flex items-center justify-center ${aan ? 'bg-[#3f9a64] border-[#3f9a64] text-white' : 'border-current bg-white/60'} ${focusRing}`}>
      {aan && <Check className="h-2.5 w-2.5" />}
    </button>
  )
}

/**
 * Bij hoveren: snel completen (of terug open zetten). Enkel op toestellen met een
 * muis: op een gsm zou de eerste tik anders deze knop tonen in plaats van de taak te openen.
 */
function SnelKlaar({ i, onKlaar, tekst, onder = false }: { i: Item; onKlaar: (i: Item) => void; tekst: boolean; onder?: boolean }) {
  if (!kanAfvinken(i)) return null
  const klaar = i.status === 'klaar'
  return (
    <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onKlaar(i) }}
      title={klaar ? 'Terug open zetten' : 'Complete'} aria-label={klaar ? 'Terug open zetten' : 'Complete'}
      className={`absolute ${onder ? 'bottom-1' : 'top-1/2 -translate-y-1/2'} right-1 z-[3] hidden [@media(hover:hover)]:group-hover:inline-flex focus-visible:inline-flex items-center gap-1 h-[22px] px-2 rounded-md text-[12px] font-semibold shadow-sm ${klaar ? 'bg-white text-gray-900 border border-gray-200' : 'bg-[#2f7a4b] text-white'} ${focusRing}`}>
      {klaar ? <RotateCcw className="h-3 w-3" /> : <Check className="h-3 w-3" />}{tekst && (klaar ? 'Heropen' : 'Complete')}
    </button>
  )
}

/**
 * `onHoud`: met de vinger of pen even inhouden = optillen om naar een andere dag of op een uur te slepen
 * (enkel wat je mag verplaatsen). `staat`: opgetild of onderweg (dan staat hier enkel een schim).
 */
function Chip({ i, kleur, h, onOpen, onKlaar, personen, tijd, sleep, opDag, lang, magKlaar, compact = false, onHoud, staat }: { i: Item; kleur: string; h?: Herkomst | null; onOpen: (i: Item) => void; onKlaar: (i: Item) => void; personen: Map<string, Persoon>; tijd?: string | null; sleep: boolean; opDag?: string; lang?: boolean; magKlaar: boolean; compact?: boolean; onHoud?: (e: RPointerEvent) => void; staat?: 'opgetild' | 'weg' | null }) {
  const klaar = isKlaar(i)
  const dl = enkelDeadline(i)
  // Net met de vinger versleept: dat loslaten opent de taak niet.
  const open = () => { if (Date.now() - agendaSleep.tot < 400) return; onOpen(i) }
  const houdProps = onHoud ? { onPointerDown: (e: RPointerEvent) => { if (e.pointerType !== 'mouse') onHoud(e) } } : {}
  const staatCls = staat === 'weg' ? 'opacity-30' : staat === 'opgetild' ? 'z-10 ring-2 ring-gray-900 shadow-lg scale-[1.03] transition-transform' : ''
  // Smalle kolom (week op de gsm): enkel de titel, tikken opent de taak.
  if (compact) {
    return (
      <div data-item={voorladenId(i)} onClick={open} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(i) }} {...houdProps}
        className={`relative flex items-center rounded-[4px] pl-[3px] pr-0 h-[22px] text-[11.5px] font-normal tracking-[-0.01em] leading-none cursor-pointer select-none [-webkit-touch-callout:none] overflow-hidden ${staatCls} ${focusRing}`}
        style={{ ...stijlVan(i, kleur), borderLeftWidth: 2 }} title={h ? `${i.titel} · ${h.naam}` : i.titel}>
        {/* Zonder puntjes: zo past er meer van de titel in, net als in ClickUp. */}
        <span className={`whitespace-nowrap overflow-hidden ${klaar ? 'line-through decoration-1 opacity-80' : ''}`}>{i.titel}</span>
      </div>
    )
  }
  return (
    <div data-item={voorladenId(i)} draggable={sleep} onDragStart={(e) => { e.dataTransfer.setData('text/agenda-item', i.id); e.dataTransfer.setData('text/agenda-lijst', i.lijst_id ?? ''); e.dataTransfer.effectAllowed = 'move' }}
      onClick={open} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(i) }} {...houdProps}
      className={`group relative flex items-center gap-1.5 rounded-lg pl-2 pr-1 h-[30px] [container-type:inline-size] text-[13px] font-medium leading-none cursor-pointer select-none [-webkit-touch-callout:none] shadow-[0_1px_2px_rgba(0,0,0,0.05)] hover:brightness-[0.97] ${staatCls} ${focusRing}`}
      style={stijlVan(i, kleur)} title={h ? `${i.titel} · ${h.naam}` : i.titel}>
      <Vinkje i={i} onKlaar={onKlaar} klein />
      {i.urgent && !klaar && <Flag className="h-3.5 w-3.5 shrink-0 text-red-600 fill-red-600" />}
      <WaarBadge i={i} />
      {dl ? <DeadlineLabel i={i} opDag={opDag ?? dag(i.deadline_op!)} lang={lang} klein /> : tijd && <span className="shrink-0 tabular-nums opacity-75">{tijd}</span>}
      <span className={`truncate min-w-0 flex-auto ${klaar ? 'line-through decoration-1 opacity-80' : ''}`}>{i.titel}</span>
      {/* De titel gaat voor: is het smal, dan krimpt eerst het label (tot enkel het mapje). */}
      {h && <span className="inline-flex min-w-0 shrink-[100] overflow-hidden"><HerkomstLabel h={h} klein /></span>}
      {!dl && i.deadline_op && <DeadlineLabel i={i} opDag={opDag} klein />}
      {i.prive && <Lock className="h-2.5 w-2.5 shrink-0 opacity-60 [@container(max-width:160px)]:hidden" />}
      {i.herhaling && <Repeat className="h-2.5 w-2.5 shrink-0 opacity-60 [@container(max-width:160px)]:hidden" aria-label="Terugkerende taak" />}
      <BijlageBadge n={i.bijlagen} />
      {/* Bij een deadline in de week gaat de plaats naar de titel; wie het doet staat in de taak. */}
      {!(dl && !lang) && <span className="hidden sm:inline-flex [@media(hover:hover)]:group-hover:invisible"><Avatars ids={i.toegewezen} personen={personen} max={2} maat={20} /></span>}
      {magKlaar && <SnelKlaar i={i} onKlaar={onKlaar} tekst={false} />}
    </div>
  )
}

// ── Dag en week ─────────────────────────────────────────────────────────────

/** Waar een opgetilde taak zonder uur terechtkomt: een andere dag (rij Hele dag) of een uur in het rooster. */
type Doel = { soort: 'dag'; dagIndex: number } | { soort: 'uur'; dagIndex: number; van: number }

/**
 * `opgetild`: met de vinger eerst ingehouden (gsm); loslaten zonder te bewegen opent dan niets.
 * `zonderUur`: een taak uit de rij Hele dag, met de vinger opgetild (`grijp` = de dag onder de vinger bij het optillen).
 */
type Sleep =
  | { soort: 'nieuw'; dag: string; van: number; tot: number; x: number; y: number; opgetild?: boolean }
  | { soort: 'verplaats'; item: Item; dagIndex: number; van: number; duur: number; grijpMin: number; x: number; y: number; bewogen: boolean; opgetild?: boolean }
  | { soort: 'rek'; item: Item; dag: string; van: number; tot: number; y: number; bewogen: boolean; opgetild?: boolean }
  | { soort: 'zonderUur'; item: Item; grijp: number; x: number; y: number; doel: Doel | null; bewogen: boolean; opgetild: true }

/** Een taak zonder uur op het rooster gelegd duurt een uur (zoals met de muis). */
const DUUR_OP_ROOSTER = 60

/** Breedte per dag (fr): het weekend smaller zolang de hele week past (`weekend` = gsm-week). */
const gewichtenVan = (dagen: string[], weekend: boolean, s: number) => dagen.map((d) => (weekend && weekdag(d) >= 5 ? weekendGewicht(s) : 1))
const kolTplVan = (g: number[]) => g.map((x) => `minmax(0, ${x}fr)`).join(' ')

function Rooster({ weergave, datum, items, kleur, herkomst, personen, magAanpassen, magToevoegen, onOpen, onKlaar, onVerplaats, onNieuw, onDag, laatst, zicht, onZicht, kant = 0 }: Props) {
  const dagen = useMemo(() => dagenVan(weergave, datum), [weergave, datum])
  const kolommenRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const wortelRef = useRef<HTMLDivElement>(null)
  // De strook met de dagen in de rij Hele dag (waar een taak zonder uur naartoe kan).
  const dagRijRef = useRef<HTMLDivElement>(null)
  const [sleep, setSleep] = useState<Sleep | null>(null)
  const smal = useSmal()
  const grof = useGrof()
  const compact = smal && dagen.length > 1
  const pxMin = smal ? PX_MIN_GSM : PX_MIN
  // Inzoomen op de gsm (week en werkweek): k dagen in beeld, de strook met alle dagen is n/k keer zo breed.
  const zoombaar = compact && (weergave === 'week' || weergave === 'werkweek') && !!onZicht
  const nDagen = dagen.length
  const k = zoombaar ? zichtVoor(nDagen, zicht) : nDagen
  const schaal = schaalVoor(nDagen, k)
  const [eersteKeuze, setEerste] = useState(() => {
    if (kant < 0) return nDagen // de vorige week: het einde (wordt geklemd)
    if (kant > 0) return 0
    const i = dagen.indexOf(datum)
    return i >= 0 ? i : datum > dagen[nDagen - 1] ? nDagen : 0
  })
  // In de carrousel toont de vorige week altijd het einde en de volgende het begin: vegen loopt zo door.
  useEffect(() => { if (kant < 0) setEerste(nDagen); else if (kant > 0) setEerste(0) }, [kant, nDagen])
  // Naar een dag gesprongen (Vandaag, een datum) die nu niet in beeld is: daar beginnen.
  useEffect(() => {
    if (kant !== 0 || !zoombaar) return
    const i = dagen.indexOf(datum)
    if (i < 0) return
    setEerste((e) => { const nu = Math.max(0, Math.min(nDagen - k, e)); return i < nu || i >= nu + k ? i : e })
  }, [datum, kant]) // eslint-disable-line react-hooks/exhaustive-deps
  const eerste = Math.max(0, Math.min(nDagen - k, eersteKeuze))
  const begin = schaal > 1 ? eerste / nDagen : 0
  // Meer tonen in een blok als er plaats is (drie dagen of minder).
  const blokCompact = compact && !(zoombaar && k <= RUIM_TOT)
  // Met de vinger: een blok, een taak zonder uur of een leeg moment wacht eerst tot je het even inhoudt.
  // Beweeg je eerder, dan scroll, veeg of knijp je gewoon. `item` leeg = een leeg moment.
  // `openBijLos`: kort getikt = openen (blokken; een taak zonder uur opent via haar eigen klik).
  const houd = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number; item: Item | null; openBijLos: boolean } | null>(null)
  const aanSlepen = useRef(false)
  const stopHouden = () => { if (houd.current) { clearTimeout(houd.current.timer); houd.current = null } }
  useEffect(() => () => stopHouden(), [])
  // Waar de vinger nu is (schermcoördinaten), tijdens het verslepen met de vinger.
  const punt = useRef<{ x: number; y: number } | null>(null)
  // Zolang iets opgetild met de vinger meegaat, scrollt de pagina niet mee (ook boven, in de rij Hele dag).
  // Vast luisteraar (niet-passief), zodat de browser het tegenhouden ook echt toelaat.
  useEffect(() => {
    const el = wortelRef.current
    if (!el) return
    const f = (e: TouchEvent) => { if (aanSlepen.current) e.preventDefault() }
    el.addEventListener('touchmove', f, { passive: false })
    return () => el.removeEventListener('touchmove', f)
  }, [])
  const [nu, setNu] = useState(() => Date.now())
  const [alleDag, setAlleDag] = useState(false)
  // Op de gsm in de week: zaterdag en zondag smaller, zodat de werkdagen meer tekst tonen (zoals Work week in ClickUp).
  // Ingezoomd zijn ze even breed als de andere dagen.
  const gewichten = useMemo(() => gewichtenVan(dagen, compact && weergave === 'week', schaal), [dagen, compact, weergave, schaal])
  const kolTpl = kolTplVan(gewichten)
  /** Welke dag ligt onder x (rekening houdend met smallere weekenddagen)? */
  const dagOnder = (x: number, r: DOMRect): number => {
    const totaal = gewichten.reduce((a, b) => a + b, 0)
    let rest = ((x - r.left) / r.width) * totaal
    for (let n = 0; n < gewichten.length; n++) { rest -= gewichten[n]; if (rest < 0) return n }
    return gewichten.length - 1
  }
  // Slepen in de rij "Hele dag": de dag waarboven je loslaat (ook als daar al taken staan).
  const [dropDag, setDropDag] = useState<number | null>(null)
  useEffect(() => { const t = setInterval(() => setNu(Date.now()), 60_000); return () => clearInterval(t) }, [])

  // Items per dag: rooster (met uur) en de rij "hele dag" (zonder uur of over meerdere dagen).
  const { rooster, balken, banen } = useMemo(() => {
    const rooster = new Map<string, { item: Item; vanMin: number; totMin: number }[]>()
    const bal: { item: Item; van: number; tot: number }[] = []
    const eerste = dagen[0], laatste = dagen[dagen.length - 1]
    for (const i of items) {
      const p = plaatsVan(i)
      if (!p) continue
      if (p.soort === 'rooster') {
        if (p.dag < eerste || p.dag > laatste) continue
        rooster.set(p.dag, [...(rooster.get(p.dag) ?? []), { item: i, vanMin: p.vanMin, totMin: p.totMin }])
      } else {
        if (p.tot < eerste || p.van > laatste) continue
        bal.push({ item: i, van: Math.max(0, dagenTussen(eerste, p.van)), tot: Math.min(dagen.length - 1, dagenTussen(eerste, p.tot)) })
      }
    }
    // Balken in banen leggen (langste eerst), zoals een maandkalender.
    bal.sort((a, b) => a.van - b.van || (b.tot - b.van) - (a.tot - a.van) || (laatst?.get(a.item.id) ?? 0) - (laatst?.get(b.item.id) ?? 0) || Number(a.item.status === 'klaar') - Number(b.item.status === 'klaar') || a.item.titel.localeCompare(b.item.titel))
    const banenEind: number[] = []
    const balken = bal.map((b) => {
      let baan = banenEind.findIndex((e) => e < b.van)
      if (baan < 0) { baan = banenEind.length; banenEind.push(b.tot) } else banenEind[baan] = b.tot
      return { ...b, baan }
    })
    return { rooster, balken, banen: banenEind.length }
  }, [items, dagen])

  // Bij een andere week of dag: naar 07:30, of vroeger als er dan al iets staat.
  const gescrold = useRef<string | null>(null)
  useEffect(() => {
    const el = scrollRef.current
    const sleutel = `${weergave}:${dagen[0]}`
    if (!el || gescrold.current === sleutel) return
    let vroegst = 450
    for (const [, l] of rooster) for (const b of l) vroegst = Math.min(vroegst, b.vanMin)
    el.scrollTop = Math.max(0, (vroegst - 20) * pxMin)
    if (items.length) gescrold.current = sleutel
  }, [weergave, dagen, rooster, items.length])

  const MAX_BANEN = weergave === 'dag' ? 6 : 3
  const toonBanen = alleDag ? banen : Math.min(banen, MAX_BANEN)
  const verborgenPerDag = useMemo(() => {
    const m = new Map<number, number>()
    if (alleDag) return m
    for (const b of balken) if (b.baan >= MAX_BANEN) for (let d = b.van; d <= b.tot; d++) m.set(d, (m.get(d) ?? 0) + 1)
    return m
  }, [balken, alleDag, MAX_BANEN])

  // Pointer → dag en minuut in het rooster.
  const positie = (x: number, y: number): { dagIndex: number; min: number } | null => {
    const el = kolommenRef.current
    if (!el) return null
    const r = el.getBoundingClientRect()
    const dagIndex = Math.max(0, Math.min(dagen.length - 1, dagOnder(x, r)))
    return { dagIndex, min: (y - r.top) / pxMin }
  }

  // Vinger of pen op een leeg moment: kort tikken = daar iets plannen (bij loslaten, geen veeg of scroll);
  // even inhouden = een stuk tijd selecteren, naar beneden trekken maakt het langer.
  const tik = useRef<{ x: number; y: number; t: number; dag: string; van: number } | null>(null)
  const netGeveegd = () => Date.now() - agendaSleep.veegOp < VEEG_RUST_MS
  /** Een tweede vinger terwijl er al iets ingehouden of opgetild is: dat is knijpen of per ongeluk, dan niets. */
  const tweedeVinger = () => {
    if (aanSlepen.current && sleep) return true
    aanSlepen.current = false
    if (houd.current || tik.current) { tik.current = null; stopHouden(); return true }
    return false
  }
  /** Vinger of pen: na `ms` stil inhouden tillen we op (met een kort trilsignaal); beweeg je eerder, dan is het scrollen of vegen. */
  const houdVast = (e: RPointerEvent, item: Item | null, openBijLos: boolean, ms: number, begin: () => void) => {
    const el = e.currentTarget as HTMLElement, id = e.pointerId, x = e.clientX, y = e.clientY
    stopHouden()
    const timer = setTimeout(() => {
      houd.current = null
      tik.current = null
      aanSlepen.current = true
      agendaSleep.bezig = true
      punt.current = { x, y }
      tril()
      try { el.setPointerCapture(id) } catch { /* de vinger is al weg */ }
      begin()
    }, ms)
    houd.current = { timer, x, y, item, openBijLos }
  }
  const startNieuw = (e: RPointerEvent, d: string) => {
    if (!magToevoegen || e.button !== 0) return
    if ((e.target as HTMLElement).closest('[data-blok]')) return
    const pos = positie(e.clientX, e.clientY)
    if (!pos) return
    const van = Math.min(1440 - SNAP, Math.floor(pos.min / SNAP) * SNAP)
    if (e.pointerType !== 'mouse') {
      if (tweedeVinger()) return
      const x = e.clientX, y = e.clientY
      tik.current = { x, y, t: performance.now(), dag: d, van }
      houdVast(e, null, false, HOUD_LEEG_MS, () => setSleep({ soort: 'nieuw', dag: d, van, tot: van + SNAP, x, y, opgetild: true }))
      return
    }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    setSleep({ soort: 'nieuw', dag: d, van, tot: van + SNAP, x: e.clientX, y: e.clientY })
  }
  /** Muis: meteen. Vinger of pen: pas na even inhouden, anders is het scrollen of tikken. */
  const naInhouden = (e: RPointerEvent, item: Item, begin: (opgetild: boolean) => void, openBijLos = true) => {
    if (e.pointerType === 'mouse') {
      try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId) } catch { /* de muis is al weg */ }
      begin(false)
      return
    }
    if (tweedeVinger()) return
    houdVast(e, item, openBijLos, HOUD_MS, () => begin(true))
  }
  /** Een taak uit de rij Hele dag met de vinger optillen: naar een andere dag of op een uur in het rooster. */
  const startZonderUur = (e: RPointerEvent, item: Item) => {
    if (e.button !== 0) return
    const x = e.clientX, y = e.clientY
    const r = dagRijRef.current?.getBoundingClientRect()
    const grijp = r ? dagOnder(x, r) : 0
    naInhouden(e, item, () => setSleep({ soort: 'zonderUur', item, grijp, x, y, doel: null, bewogen: false, opgetild: true }), false)
  }
  const startVerplaats = (e: RPointerEvent, item: Item, dagIndex: number, van: number, tot: number) => {
    if (e.button !== 0) return
    e.stopPropagation()
    const x = e.clientX, y = e.clientY
    naInhouden(e, item, (opgetild) => {
      const pos = positie(x, y)
      setSleep({ soort: 'verplaats', item, dagIndex, van, duur: tot - van, grijpMin: pos ? pos.min - van : 0, x, y, bewogen: false, opgetild })
    })
  }
  const startRek = (e: RPointerEvent, item: Item, d: string, van: number, tot: number) => {
    if (e.button !== 0) return
    e.stopPropagation()
    const y = e.clientY
    naInhouden(e, item, (opgetild) => setSleep({ soort: 'rek', item, dag: d, van, tot, y, bewogen: false, opgetild }))
  }
  /** Waar een opgetilde taak zonder uur nu zou landen: in het rooster op een uur, erboven op een andere dag. */
  const doelOnder = (x: number, y: number, pos: { dagIndex: number; min: number }): Doel => {
    const raster = scrollRef.current?.getBoundingClientRect()
    if (raster && y >= raster.top) return { soort: 'uur', dagIndex: pos.dagIndex, van: beginOpRooster(pos.min, DUUR_OP_ROOSTER) }
    const rij = dagRijRef.current?.getBoundingClientRect()
    return { soort: 'dag', dagIndex: rij ? Math.max(0, Math.min(dagen.length - 1, dagOnder(x, rij))) : pos.dagIndex }
  }
  /** Wat je sleept volgt de vinger of de muis (ook als het rooster onder de vinger meescrolt). */
  const volg = (x: number, y: number, e?: RPointerEvent) => {
    if (!sleep) return
    const pos = positie(x, y)
    if (!pos) return
    if (sleep.soort === 'nieuw') {
      // Met de muis: vooral opzij (of net geveegd met de touchpad) = geen nieuwe afspraak. Met de vinger ingehouden telt het altijd.
      if (!sleep.opgetild && (isZijwaarts(x - sleep.x, y - sleep.y) || netGeveegd())) { if (e) { try { (e.target as HTMLElement).releasePointerCapture?.(e.pointerId) } catch { /* al los */ } } setSleep(null); return }
      setSleep({ ...sleep, tot: selectieEinde(sleep.van, pos.min) })
    }
    if (sleep.soort === 'verplaats') {
      const ver = Math.abs(x - sleep.x) + Math.abs(y - sleep.y) > 4
      if (!ver && !sleep.bewogen) return
      const van = Math.max(0, Math.min(1440 - sleep.duur, snap(pos.min - sleep.grijpMin)))
      setSleep({ ...sleep, dagIndex: pos.dagIndex, van, bewogen: true })
    }
    if (sleep.soort === 'rek') {
      if (Math.abs(y - sleep.y) < 3 && !sleep.bewogen) return
      setSleep({ ...sleep, tot: Math.max(sleep.van + SNAP, Math.min(1440, snap(pos.min))), bewogen: true })
    }
    if (sleep.soort === 'zonderUur') {
      if (!sleep.bewogen && Math.abs(x - sleep.x) + Math.abs(y - sleep.y) <= 4) return
      setSleep({ ...sleep, doel: doelOnder(x, y, pos), bewogen: true })
    }
  }
  const volgRef = useRef(volg)
  volgRef.current = volg
  const beweeg = (e: RPointerEvent) => {
    // Een tik die beweegt is vegen of scrollen: dan plant hij niets.
    if (tik.current && !isTik(e.clientX - tik.current.x, e.clientY - tik.current.y, 0)) tik.current = null
    // Nog niet ingehouden en de vinger beweegt: dat is scrollen of vegen, geen verplaatsen of selecteren.
    if (houd.current) {
      if (teVerVoorHouden(e.clientX - houd.current.x, e.clientY - houd.current.y)) stopHouden()
      return
    }
    if (!sleep) return
    if (aanSlepen.current && punt.current) punt.current = { x: e.clientX, y: e.clientY }
    volg(e.clientX, e.clientY, e)
  }
  const annuleer = () => { tik.current = null; stopHouden(); aanSlepen.current = false; punt.current = null; stopSleep(); setSleep(null) }
  const los = (e?: RPointerEvent) => {
    aanSlepen.current = false
    punt.current = null
    stopSleep()
    // Kort getikt op een leeg moment (vinger of pen): daar iets plannen. Na een veeg nooit.
    const t = tik.current
    tik.current = null
    if (t) {
      stopHouden()
      if (e && isTik(e.clientX - t.x, e.clientY - t.y, performance.now() - t.t) && !netGeveegd()) onNieuw({ dag: t.dag, vanMin: t.van, totMin: Math.min(1440, t.van + 60), heelDag: false })
      return
    }
    // Kort getikt op een blok (niet ingehouden): openen. Een taak zonder uur opent via haar eigen klik.
    if (houd.current) { const h = houd.current; stopHouden(); if (h.openBijLos && h.item) onOpen(h.item); return }
    const s = sleep
    setSleep(null)
    if (!s) return
    if (s.soort === 'nieuw') {
      if (!s.opgetild && netGeveegd()) return
      onNieuw({ dag: s.dag, vanMin: s.van, totMin: geselecteerdTot(s.van, s.tot), heelDag: false })
    }
    if (s.soort === 'verplaats') {
      if (!s.bewogen) { if (!s.opgetild) onOpen(s.item); return }
      const d = dagen[s.dagIndex]
      onVerplaats(s.item, { start_op: isoOp(d, s.van), eind_op: isoOp(d, s.van + s.duur), heel_dag: false })
    }
    if (s.soort === 'rek' && s.bewogen) onVerplaats(s.item, { start_op: s.item.start_op ?? isoOp(s.dag, s.van), eind_op: isoOp(s.dag, s.tot), heel_dag: false })
    if (s.soort === 'zonderUur' && s.bewogen && s.doel) {
      const d = dagen[s.doel.dagIndex]
      if (s.doel.soort === 'uur') onVerplaats(s.item, { start_op: isoOp(d, s.doel.van), eind_op: isoOp(d, s.doel.van + DUUR_OP_ROOSTER), heel_dag: false })
      else if (s.doel.dagIndex !== s.grijp) naarDag(s.item, s.doel.dagIndex - s.grijp)
    }
  }
  // Met de vinger tot aan de boven- of onderrand van het rooster: het rooster scrolt mee (pas als je al iets bewoog).
  const getild = !!sleep?.opgetild
  useEffect(() => {
    if (!getild) return
    const start = punt.current
    let raf = 0
    const stap = () => {
      const el = scrollRef.current, p = punt.current
      if (el && p && start && Math.abs(p.x - start.x) + Math.abs(p.y - start.y) > 12) {
        const r = el.getBoundingClientRect()
        const v = randScroll(p.y, r.top, r.bottom)
        if (v) {
          const voor = el.scrollTop
          el.scrollTop = voor + v
          if (el.scrollTop !== voor) volgRef.current(p.x, p.y)
        }
      }
      raf = requestAnimationFrame(stap)
    }
    raf = requestAnimationFrame(stap)
    return () => cancelAnimationFrame(raf)
  }, [getild])

  // ── Inzoomen (gsm, week en werkweek): knijpen met twee vingers, ingezoomd dag per dag opzij schuiven ──
  // Tijdens het gebaar zetten we breedte en begin rechtstreeks op de pagina (vlot, zonder alles opnieuw
  // op te bouwen); pas na het loslaten komt de keuze in de state en wordt het aantal dagen onthouden.
  const live = useRef({ s: schaal, o: begin })
  const stand = useRef({ n: nDagen, k, dagen, week: weergave === 'week', onZicht })
  stand.current = { n: nDagen, k, dagen, week: weergave === 'week', onZicht }
  const gebaar = useRef(false)
  useLayoutEffect(() => { if (!gebaar.current) live.current = { s: schaal, o: begin } }, [schaal, begin])
  useEffect(() => {
    const w = wortelRef.current
    if (!w || !zoombaar) return
    const g = (s: number) => gewichtenVan(stand.current.dagen, stand.current.week, s)
    const pasToe = (s: number, o: number) => {
      live.current = { s, o }
      w.style.setProperty('--zs', String(s))
      w.style.setProperty('--zo', String(o))
      // In de week wordt het weekend geleidelijk even breed als de rest.
      if (stand.current.week) {
        const tpl = kolTplVan(g(s))
        w.querySelectorAll<HTMLElement>('[data-strook-grid]').forEach((el) => { el.style.gridTemplateColumns = tpl })
      }
    }
    let anim = 0
    let lopend: { s: number; o: number; klaar: () => void } | null = null
    const animeer = (s1: number, o1: number, ms: number, klaar: () => void) => {
      cancelAnimationFrame(anim)
      const { s: s0, o: o0 } = live.current
      const t0 = performance.now()
      lopend = { s: s1, o: o1, klaar }
      const stap = (t: number) => {
        const p = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - p, 3)
        pasToe(s0 + (s1 - s0) * e, o0 + (o1 - o0) * e)
        if (p < 1) { anim = requestAnimationFrame(stap); return }
        lopend = null
        klaar()
      }
      anim = requestAnimationFrame(stap)
    }
    // Een nieuwe aanraking tijdens het uitlopen: meteen op de eindplek zetten.
    const maakAf = () => { if (!lopend) return; cancelAnimationFrame(anim); const l = lopend; lopend = null; pasToe(l.s, l.o); l.klaar() }
    const legVast = (k1: number, e1: number) => {
      gebaar.current = false
      setEerste(e1)
      if (k1 !== stand.current.k) stand.current.onZicht?.(k1)
    }
    const venster = () => w.querySelector<HTMLElement>('[data-zoom-venster]')?.getBoundingClientRect() ?? null
    // Een gebaar is nooit een tik: niets plannen, geen blok optillen.
    const geenTik = () => { tik.current = null; stopHouden(); agendaSleep.veegOp = Date.now() }

    let knijp: { d0: number; s0: number; dag: number; W: number; links: number; fx: number } | null = null
    let veeg: { x: number; y: number; o0: number; W: number; richting: 'opzij' | null; sporen: { x: number; t: number }[] } | null = null
    let wachtTotLos = false // na het knijpen telt een overblijvende vinger niet als vegen

    const opStart = (e: TouchEvent) => {
      if (agendaSleep.bezig) return
      maakAf()
      if (e.touches.length >= 2) {
        const a = e.touches[0], b = e.touches[1]
        const r = venster()
        const d0 = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
        if (!r?.width || d0 < 16) return
        const fx = (a.clientX + b.clientX) / 2 - r.left
        const { s, o } = live.current
        veeg = null
        // De dag onder je vingers (bv. 4,5 = midden vrijdag) blijft daar staan.
        knijp = { d0, s0: s, dag: dagVanDeel(o + fx / (s * r.width), g(s)), W: r.width, links: r.left, fx }
        gebaar.current = true
        agendaSleep.pan = true
        geenTik()
        return
      }
      if (knijp || wachtTotLos || e.touches.length !== 1) return
      const t = e.touches[0]
      const r = venster()
      if (!r?.width) return
      veeg = { x: t.clientX, y: t.clientY, o0: live.current.o, W: r.width, richting: null, sporen: [{ x: t.clientX, t: performance.now() }] }
    }
    const opBeweeg = (e: TouchEvent) => {
      if (knijp) {
        if (e.touches.length < 2) return
        if (e.cancelable) e.preventDefault() // niet de hele pagina inzoomen
        const a = e.touches[0], b = e.touches[1]
        const s = Math.max(1, Math.min(stand.current.n, (knijp.s0 * Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)) / knijp.d0))
        knijp.fx = (a.clientX + b.clientX) / 2 - knijp.links
        pasToe(s, klem(deelVanDag(knijp.dag, g(s)) - knijp.fx / (s * knijp.W), s))
        agendaSleep.veegOp = Date.now()
        return
      }
      if (!veeg || e.touches.length !== 1) return
      if (agendaSleep.bezig) { veeg = null; return }
      const t = e.touches[0]
      const dx = t.clientX - veeg.x, dy = t.clientY - veeg.y
      if (!veeg.richting) {
        const r = vingerRichting(dx, dy)
        if (!r) return
        const { s } = live.current
        // Enkel als er in die richting nog dagen zijn; anders gaat de veeg naar de vorige of volgende week (veeg.ts).
        const kan = s > 1.001 && (dx < 0 ? veeg.o0 < maxBegin(s) - 0.001 : veeg.o0 > 0.001)
        if (r !== 'opzij' || !kan) { veeg = null; return }
        veeg.richting = 'opzij'
        gebaar.current = true
        agendaSleep.pan = true
        geenTik()
      }
      if (e.cancelable) e.preventDefault()
      agendaSleep.veegOp = Date.now()
      const { s } = live.current
      pasToe(s, verend(veeg.o0 - dx / (s * veeg.W), s))
      veeg.sporen.push({ x: t.clientX, t: performance.now() })
      if (veeg.sporen.length > 8) veeg.sporen.shift()
    }
    const opEind = (e: TouchEvent) => {
      if (knijp) {
        if (e.touches.length >= 2) return
        const { n } = stand.current
        const k1 = naarStap(n, live.current.s, knijp.s0)
        const e1 = beginNaKnijpen(knijp.dag / n, knijp.fx / knijp.W, n, k1)
        const s1 = schaalVoor(n, k1)
        knijp = null
        wachtTotLos = e.touches.length > 0
        if (!wachtTotLos) agendaSleep.pan = false
        agendaSleep.veegOp = Date.now()
        animeer(s1, s1 > 1 ? e1 / n : 0, 240, () => legVast(k1, e1))
        return
      }
      if (wachtTotLos) { if (!e.touches.length) { wachtTotLos = false; agendaSleep.pan = false } return }
      const v = veeg
      veeg = null
      if (!v || v.richting !== 'opzij') return
      agendaSleep.pan = false
      agendaSleep.veegOp = Date.now()
      const { n, k: k1 } = stand.current
      const { s, o } = live.current
      const e1 = beginNaVegen(o, -snelheid(v.sporen), s * v.W, n, k1, Math.round(v.o0 * n))
      animeer(s, e1 / n, 260, () => legVast(k1, e1))
    }
    // Safari zoomt anders de hele pagina in (gesturestart); de rest van de pagina blijft gewoon in te zoomen.
    const geenPaginaZoom = (e: Event) => e.preventDefault()
    w.addEventListener('touchstart', opStart, { passive: true })
    w.addEventListener('touchmove', opBeweeg, { passive: false })
    w.addEventListener('touchend', opEind)
    w.addEventListener('touchcancel', opEind)
    w.addEventListener('gesturestart', geenPaginaZoom)
    w.addEventListener('gesturechange', geenPaginaZoom)
    return () => {
      cancelAnimationFrame(anim)
      if (gebaar.current) { gebaar.current = false; agendaSleep.pan = false }
      w.removeEventListener('touchstart', opStart)
      w.removeEventListener('touchmove', opBeweeg)
      w.removeEventListener('touchend', opEind)
      w.removeEventListener('touchcancel', opEind)
      w.removeEventListener('gesturestart', geenPaginaZoom)
      w.removeEventListener('gesturechange', geenPaginaZoom)
    }
  }, [zoombaar]) // eslint-disable-line react-hooks/exhaustive-deps

  // Een blokje uit de rij "hele dag" naar het rooster of naar een andere dag slepen.
  const dropOpRooster = (e: React.DragEvent, d: string) => {
    const id = e.dataTransfer.getData('text/agenda-item')
    const item = items.find((x) => x.id === id)
    if (!item) return
    e.preventDefault()
    const pos = positie(e.clientX, e.clientY)
    const van = pos ? Math.min(1440 - 60, snap(pos.min)) : 540
    onVerplaats(item, { start_op: isoOp(d, van), eind_op: isoOp(d, van + 60), heel_dag: false })
  }
  /** Een taak uit de rij Hele dag `n` dagen verder (of terug). */
  const naarDag = (item: Item, n: number) => {
    if (!n) return
    if (enkelDeadline(item)) { onVerplaats(item, deadlineVerschoven(item, n)); return }
    // Iets met uren over meerdere dagen staat ook in deze rij: het houdt zijn uren en zijn lengte.
    onVerplaats(item, { start_op: verschuifDagen(item.start_op, n), eind_op: verschuifDagen(item.eind_op, n), heel_dag: item.heel_dag })
  }
  // Een balk over meerdere dagen schuift zoveel dagen op als je sleepte: de dag waar je hem vastnam telt (zoals met de vinger).
  const gegrepen = useRef<number | null>(null)
  const dropOpDag = (e: React.DragEvent, n: number) => {
    const id = e.dataTransfer.getData('text/agenda-item')
    const item = items.find((x) => x.id === id)
    if (!item) return
    e.preventDefault()
    const p = plaatsVan(item)
    const van = p ? (p.soort === 'dag' ? p.van : p.dag) : dagen[n]
    naarDag(item, gegrepen.current !== null ? n - gegrepen.current : dagenTussen(van, dagen[n]))
  }

  const vandaagD = vandaag()
  const nuMin = (() => { const t = new Date(nu); return dag(t.toISOString()) === vandaagD ? Number(uur(t.toISOString()).slice(0, 2)) * 60 + Number(uur(t.toISOString()).slice(3)) : -1 })()
  const cols = `${smal ? 34 : 60}px minmax(0, 1fr)`
  // De strook met alle dagen: ingezoomd breder dan het scherm en opzij geschoven (--zs, --zo).
  const strook: React.CSSProperties | undefined = zoombaar ? { width: 'calc(var(--zs, 1) * 100%)', transform: 'translateX(calc(var(--zo, 0) * -100%))' } : undefined
  const venster = zoombaar ? 'overflow-hidden' : ''
  // Een taak zonder uur met de vinger op weg naar een andere dag: die dag licht op.
  const doelDag = sleep?.soort === 'zonderUur' && sleep.bewogen && sleep.doel?.soort === 'dag' ? sleep.doel.dagIndex : null
  // Met de vinger: boven de vinger staat waar het terechtkomt (de vinger zelf bedekt het blok).
  const zweef = (() => {
    const p = punt.current, w = wortelRef.current
    if (!sleep?.opgetild || !p || !w) return null
    let tekst: string | null = null
    if (sleep.soort === 'nieuw') tekst = `${kortDag(sleep.dag)} ${hhmm(sleep.van)}–${hhmm(sleep.tot)}`
    else if (sleep.soort === 'verplaats' && sleep.bewogen) tekst = `${kortDag(dagen[sleep.dagIndex])} ${hhmm(sleep.van)}–${hhmm(sleep.van + sleep.duur)}`
    else if (sleep.soort === 'zonderUur' && sleep.bewogen && sleep.doel) tekst = sleep.doel.soort === 'uur' ? `${kortDag(dagen[sleep.doel.dagIndex])} ${hhmm(sleep.doel.van)} · ${sleep.item.titel}` : `${kortDag(dagen[sleep.doel.dagIndex])} · ${sleep.item.titel}`
    if (!tekst) return null
    const r = w.getBoundingClientRect()
    const x = p.x - r.left, y = p.y - r.top
    return { tekst, left: Math.max(4, Math.min(x - 70, r.width - 224)), top: y > 64 ? y - 56 : y + 32 }
  })()

  return (
    <div ref={wortelRef} className={`relative card-base !p-0 overflow-hidden h-full max-md:!rounded-none max-md:!border-x-0 max-md:!shadow-none ${zoombaar ? 'touch-pan-y' : ''}`}
      style={zoombaar ? ({ '--zs': String(schaal), '--zo': String(begin) } as React.CSSProperties) : undefined}
      onPointerMove={beweeg} onPointerUp={los} onPointerCancel={annuleer}
      onContextMenu={(e) => { if (houd.current || aanSlepen.current) e.preventDefault() }}>
     {zweef && (
       <div className="absolute z-40 pointer-events-none max-w-[220px] truncate rounded-lg bg-gray-900 text-white text-[12px] font-semibold tabular-nums px-2 py-1 shadow-lg" style={{ left: zweef.left, top: zweef.top }} aria-hidden>{zweef.tekst}</div>
     )}
     {/* Op de gsm past de hele week (of werkweek) op het scherm, met compacte blokjes. */}
     <div className="h-full overflow-x-auto overscroll-x-contain">
      <div className="h-full flex flex-col min-h-0">
      {/* Kop met de dagen */}
      <div className="grid border-b border-gray-200 bg-white" style={{ gridTemplateColumns: cols }}>
        <div />
        <div className={`min-w-0 ${venster}`}>
        <div data-strook-grid className="grid h-full" style={{ gridTemplateColumns: kolTpl, ...strook }}>
        {dagen.map((d) => {
          const wd = weekdag(d)
          if (compact) {
            return (
              <button key={d} type="button" onClick={() => { if (!netGeveegd()) onDag(d) }} className={`border-l border-gray-100 py-1.5 flex flex-col items-center gap-0.5 ${focusRing}`}>
                <span className={`text-[11px] font-semibold capitalize ${d === vandaagD ? 'text-gray-900' : 'text-gray-500'}`}>{DAGNAAM[wd]}</span>
                <span className={`h-7 min-w-7 px-1 rounded-full flex items-center justify-center text-[14px] font-bold ${d === vandaagD ? 'bg-gray-900 text-white' : 'text-gray-900'}`}>{Number(d.slice(8))}</span>
              </button>
            )
          }
          return (
            <div key={d} className="relative group border-l border-gray-100">
              <button type="button" onClick={() => onDag(d)} className={`w-full h-full py-2.5 px-2 hover:bg-gray-50 flex items-center gap-2 ${weergave === 'dag' ? 'justify-start pl-4' : 'justify-center'} ${magToevoegen ? 'pr-9' : ''} ${focusRing}`}>
                <span className={`h-8 min-w-8 px-1 rounded-full flex items-center justify-center text-[15px] font-bold ${d === vandaagD ? 'bg-gray-900 text-white' : 'text-gray-900'}`}>{Number(d.slice(8))}</span>
                <span className="text-left leading-tight">
                  <span className={`block text-[13px] font-semibold ${d === vandaagD ? 'text-gray-900' : 'text-gray-700'}`}><span className="hidden lg:inline">{DAGNAAM_LANG[wd]}</span><span className="lg:hidden capitalize">{DAGNAAM[wd]}</span></span>
                  {weergave === 'dag' && <span className="block text-[11px] text-gray-500">{new Date(`${d}T12:00:00Z`).toLocaleDateString('nl-BE', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</span>}
                </span>
              </button>
              {/* Taak toevoegen op die dag: altijd zichtbaar, donkerder als je erover gaat. */}
              {magToevoegen && (
                <button type="button" onClick={() => onNieuw({ dag: d, heelDag: true })} title={`Taak toevoegen op ${kortDag(d)}`} aria-label={`Taak toevoegen op ${kortDag(d)}`}
                  className={`absolute right-1.5 top-1/2 -translate-y-1/2 h-7 w-7 rounded-full border border-gray-200 bg-white text-gray-400 group-hover:text-gray-900 group-hover:border-gray-400 hover:!bg-gray-900 hover:!text-white hover:!border-gray-900 flex items-center justify-center transition ${focusRing}`}>
                  <Plus className="h-4 w-4" />
                </button>
              )}
            </div>
          )
        })}
        </div>
        </div>
      </div>

      {/* Hele dag: taken zonder uur en wat over meerdere dagen loopt */}
      {(balken.length > 0 || magToevoegen) && (
        <div className="grid border-b border-gray-200 bg-gray-50/60" style={{ gridTemplateColumns: cols }}>
          <div className={`label-mono text-[9px] text-gray-400 uppercase pt-2.5 leading-tight ${compact ? 'px-0.5 text-center' : 'px-2'}`}>{compact ? 'Dag' : <>Hele<br />dag</>}</div>
          <div className="relative min-w-0">
           <div className={alleDag ? 'max-h-[38vh] overflow-y-auto' : ''}>
            <div className={venster}>
            {/* Loslaten mag overal in de rij, ook bovenop andere taken: de dag onder de muis telt. */}
            <div ref={dagRijRef} className="relative" style={strook}
              onDragOver={(e) => { if (!magAanpassen || !e.dataTransfer.types.includes('text/agenda-item')) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; const n = dagOnder(e.clientX, e.currentTarget.getBoundingClientRect()); if (n !== dropDag) setDropDag(n) }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropDag(null) }}
              onDragStart={(e) => { gegrepen.current = dagOnder(e.clientX, e.currentTarget.getBoundingClientRect()) }} onDragEnd={() => { gegrepen.current = null }}
              onDrop={(e) => { const n = dagOnder(e.clientX, e.currentTarget.getBoundingClientRect()); setDropDag(null); dropOpDag(e, n) }}>
            <div data-strook-grid className="absolute inset-0 grid" style={{ gridTemplateColumns: kolTpl }}>
              {dagen.map((d, n) => (
                <div key={d} className={`border-l border-gray-100 group relative transition-colors ${dropDag === n || doelDag === n ? 'bg-gray-200/60' : ''}`}
                  onDoubleClick={() => magToevoegen && onNieuw({ dag: d, heelDag: true })}>
                  {magToevoegen && <button type="button" onClick={() => onNieuw({ dag: d, heelDag: true })} aria-label={`Taak op ${kortDag(d)}`} className={`absolute right-1 bottom-1 h-5 w-5 rounded-md bg-white border border-gray-200 text-gray-500 hidden [@media(hover:hover)]:flex opacity-0 [@media(hover:hover)]:group-hover:opacity-100 focus:opacity-100 items-center justify-center z-10 ${focusRing}`}><Plus className="h-3 w-3" /></button>}
                  {/* Eén tik klapt open: niets in deze cel verschijnt bij "hover" op een gsm (anders slikt iOS de eerste tik in). */}
                  {verborgenPerDag.get(n) ? <button type="button" onClick={() => setAlleDag(true)} className={`absolute bottom-0 font-semibold text-gray-700 [@media(hover:hover)]:hover:underline z-10 touch-manipulation rounded-md ${compact ? 'left-0 text-[11px] px-1.5 py-1' : 'left-1 text-[12px] px-1 py-1'}`}>+{verborgenPerDag.get(n)}{compact ? '' : ' meer'}</button> : null}
                </div>
              ))}
            </div>
            <div data-strook-grid className={`relative grid pointer-events-none ${compact ? 'gap-y-0.5 py-1 px-0' : 'gap-y-1 py-2 px-1'}`} style={{ gridTemplateColumns: kolTpl, gridAutoRows: compact ? '22px' : '30px', minHeight: magToevoegen ? 44 : undefined, paddingBottom: verborgenPerDag.size ? 24 : undefined }}>
              {balken.filter((b) => b.baan < toonBanen).map((b) => {
                const sl = sleepbaar(b.item, magAanpassen)
                const mijn = sleep?.soort === 'zonderUur' && sleep.item.id === b.item.id
                return (
                  <div key={`${b.item.bron}-${b.item.id}`} className={`pointer-events-auto min-w-0 ${compact ? 'px-0.5' : 'px-1'}`} style={{ gridColumn: `${b.van + 1} / ${b.tot + 2}`, gridRow: b.baan + 1 }}>
                    {/* Zonder muis (gsm, tablet) versleep je door even in te houden; het slepen van de browser staat dan uit. */}
                    <Chip i={b.item} kleur={kleur(b.item)} h={herkomst?.(b.item)} onOpen={onOpen} onKlaar={onKlaar} personen={personen} sleep={sl && !grof} magKlaar={magAanpassen} opDag={dagen[b.van]} lang={weergave === 'dag'} compact={compact}
                      onHoud={sl ? (e) => startZonderUur(e, b.item) : undefined} staat={mijn ? (sleep.bewogen ? 'weg' : 'opgetild') : null} />
                  </div>
                )
              })}
            </div>
            </div>
            </div>
           </div>
            {alleDag && banen > MAX_BANEN && <button type="button" onClick={() => setAlleDag(false)} className="absolute right-3 -bottom-0.5 translate-y-full z-10 rounded-full bg-white border border-gray-200 px-2.5 py-1 text-[11px] font-semibold text-gray-700 [@media(hover:hover)]:hover:border-gray-400 shadow-sm touch-manipulation">Minder tonen</button>}
          </div>
        </div>
      )}

      {/* Uurrooster */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto min-h-0 relative">
        <div className="grid relative" style={{ gridTemplateColumns: cols, height: 1440 * pxMin }}>
          <div className="relative">
            {Array.from({ length: 24 }, (_, h) => h > 0 && <div key={h} className={`absolute -translate-y-1/2 tabular-nums text-gray-500 ${smal ? 'right-1 text-[10px]' : 'right-2 text-[12px]'}`} style={{ top: h * 60 * pxMin }}>{String(h).padStart(2, '0')}:00</div>)}
          </div>
          <div data-zoom-venster className={`relative min-w-0 ${venster}`}>
          {/* Bewegen, loslaten en annuleren vangt de wortel op (ook voor de rij Hele dag). */}
          <div ref={kolommenRef} data-strook-grid className="relative grid select-none [-webkit-touch-callout:none]" style={{ gridTemplateColumns: kolTpl, height: 1440 * pxMin, ...strook }}>
            {/* lijnen */}
            <div className="absolute inset-0 pointer-events-none">
              {Array.from({ length: 24 }, (_, h) => <div key={h} className="absolute left-0 right-0 border-t border-gray-100" style={{ top: h * 60 * pxMin }} />)}
              {!smal && Array.from({ length: 24 }, (_, h) => <div key={`h${h}`} className="absolute left-0 right-0 border-t border-dashed border-gray-50" style={{ top: (h * 60 + 30) * pxMin }} />)}
            </div>
            {dagen.map((d, n) => {
              const blokken = legUit(rooster.get(d) ?? [])
              return (
                <div key={d} className={`relative border-l border-gray-100 ${d === vandaagD ? 'bg-gray-50/50' : ''} ${magToevoegen ? 'cursor-crosshair' : ''}`}
                  onPointerDown={(e) => startNieuw(e, d)} onDragOver={(e) => { if (magAanpassen) e.preventDefault() }} onDrop={(e) => dropOpRooster(e, d)}>
                  {/* Reistijd (6 dec 2026): vóór en na een meeting op locatie een vervaagde zone met de rijtijd
                      vanaf Corda Campus. Onder de blokken; klikken en slepen gaan gewoon naar de dag. */}
                  {blokken.map((b) => (
                    <ReisZones key={`reis-${b.item.bron}-${b.item.id}`} i={b.item} vanMin={b.vanMin} totMin={b.totMin} pxMin={pxMin} kleur={kleur(b.item)} compact={blokCompact}
                      links={`calc(${(b.kolom / b.kolommen) * 100}% + ${blokCompact ? 1 : 3}px)`} breed={`calc(${100 / b.kolommen}% - ${blokCompact ? 2 : 6}px)`} />
                  ))}
                  {blokken.map((b) => {
                    const i = b.item
                    const bezig = sleep && sleep.soort !== 'nieuw' && sleep.item.id === i.id && sleep.bewogen
                    const opgetild = sleep && sleep.soort !== 'nieuw' && sleep.item.id === i.id && sleep.opgetild && !sleep.bewogen
                    const kl = kleur(i)
                    const h = herkomst?.(i) ?? null
                    const hoogte = Math.max(smal ? 16 : 22, (b.totMin - b.vanMin) * pxMin - 2)
                    const sl = sleepbaar(i, magAanpassen)
                    const klaar = isKlaar(i)
                    return (
                      <div key={`${i.bron}-${i.id}`} data-blok data-item={voorladenId(i)} role="button" tabIndex={0}
                        onPointerDown={(e) => (sl ? startVerplaats(e, i, n, b.vanMin, b.totMin) : undefined)}
                        onClick={() => { if (!sl && !netGeveegd()) onOpen(i) }} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(i) }}
                        onContextMenu={(e) => { if (houd.current || aanSlepen.current) e.preventDefault() }}
                        className={`group absolute overflow-hidden [container-type:inline-size] shadow-[0_1px_3px_rgba(0,0,0,0.08)] cursor-pointer select-none [-webkit-touch-callout:none] hover:brightness-[0.97] hover:z-[2] ${blokCompact ? 'rounded-[4px] pl-[3px] pr-0 py-px text-[11.5px] leading-[13px] tracking-[-0.01em]' : smal ? 'rounded-md pl-1.5 pr-1 py-0.5 text-[12.5px] leading-tight' : 'rounded-lg pl-2 pr-1.5 py-1 text-[13.5px] leading-snug'} ${bezig ? 'opacity-30' : ''} ${opgetild ? 'z-10 ring-2 ring-gray-900 shadow-lg scale-[1.03]' : ''} transition-transform ${focusRing}`}
                        style={{ ...stijlVan(i, kl), ...(blokCompact ? { borderLeftWidth: 2 } : {}), top: b.vanMin * pxMin + 1, height: hoogte, left: `calc(${(b.kolom / b.kolommen) * 100}% + ${blokCompact ? 1 : 3}px)`, width: `calc(${100 / b.kolommen}% - ${blokCompact ? 2 : 6}px)` }}
                        title={`${hhmm(b.vanMin)}–${hhmm(b.totMin)} ${i.titel}${h ? ` · ${h.naam}` : ''}`}>
                        {blokCompact ? (
                          // Smalle kolom: de titel (zoveel regels als passen) en bij een groter blok het beginuur.
                          <>
                            <span className={`block font-medium overflow-hidden ${b.kolommen > 1 ? 'whitespace-nowrap' : ''} ${klaar ? 'line-through decoration-1 opacity-80' : ''}`} style={b.kolommen > 1 ? undefined : { maxHeight: Math.max(13, Math.floor((hoogte - (hoogte >= 52 && b.kolommen === 1 ? 14 : 2)) / 13) * 13) }}><span className="inline-flex align-[-2px] mr-0.5 gap-px"><WaarBadge i={i} klein /></span>{i.titel}</span>
                            {hoogte >= 52 && b.kolommen === 1 && <span className="block tabular-nums text-[10px] text-gray-600">{hhmm(b.vanMin)}</span>}
                          </>
                        ) : (<>
                        <div className="flex items-start gap-1">
                          <span className="mt-px"><Vinkje i={i} onKlaar={onKlaar} klein /></span>
                          {i.urgent && !klaar && <Flag className="h-3.5 w-3.5 mt-px shrink-0 text-red-600 fill-red-600" />}
                          {/* Meet of op locatie: meteen naast het vinkje, ook bij een kort blok. */}
                          <span className="mt-[1px] inline-flex shrink-0 gap-0.5"><WaarBadge i={i} tekst /></span>
                          <span className={`font-semibold min-w-0 ${klaar ? 'line-through decoration-1 opacity-80' : ''} ${hoogte < 34 ? 'truncate' : hoogte < 70 ? 'line-clamp-2' : 'line-clamp-3'}`}>{i.titel}</span>
                          {!!i.bijlagen && <span className="mt-[1px] inline-flex shrink-0"><BijlageBadge n={i.bijlagen} /></span>}
                          {i.deadline_op && hoogte < 50 && <span className="ml-auto"><DeadlineLabel i={i} opDag={d} klein /></span>}
                          {/* Kort blok: de klant naast de titel. */}
                          {h && hoogte < 34 && !i.deadline_op && <span className="ml-auto inline-flex min-w-0 shrink-[100] overflow-hidden"><HerkomstLabel h={h} klein /></span>}
                        </div>
                        {i.deadline_op && hoogte >= 50 && <div className="mt-0.5 overflow-hidden"><DeadlineLabel i={i} opDag={d} lang={weergave === 'dag'} klein metUur /></div>}
                        {hoogte >= 34 && (
                          <div className={`flex items-center gap-1 mt-0.5 tabular-nums text-[12px] ${klaar ? 'text-[color:var(--klaar-tekst)] opacity-80' : 'text-gray-600'}`}>
                            <span className={`shrink-0 ${h ? '[@container(max-width:200px)]:hidden' : ''}`}>{hhmm(b.vanMin)}–{hhmm(b.totMin)}</span>
                            {h && <span className="inline-flex min-w-0"><HerkomstLabel h={h} klein /></span>}
                            <span className="flex-1" />
                            {hoogte >= 50 && <span className={sl ? '[@media(hover:hover)]:group-hover:invisible' : ''}><Avatars ids={i.toegewezen} personen={personen} max={3} maat={20} /></span>}
                          </div>
                        )}
                        </>)}
                        {sl && <div onPointerDown={(e) => startRek(e, i, d, b.vanMin, b.totMin)} className="absolute left-0 right-0 bottom-0 h-1.5 cursor-ns-resize" aria-hidden />}
                        {/* Onderaan rechts (waar de foto's staan), zodat de titel leesbaar en klikbaar blijft. */}
                        {magAanpassen && !blokCompact && <SnelKlaar i={i} onKlaar={onKlaar} onder={hoogte >= 34} tekst={b.kolommen === 1 && hoogte >= 34} />}
                      </div>
                    )
                  })}
                  {/* Wat je nu sleept */}
                  {sleep?.soort === 'nieuw' && sleep.dag === d && (
                    <div className="absolute left-0.5 right-0.5 rounded-md bg-gray-900/80 text-white text-[11px] px-1.5 py-1 pointer-events-none z-20" style={{ top: sleep.van * pxMin, height: Math.max(12, (sleep.tot - sleep.van) * pxMin) }}>{hhmm(sleep.van)}–{hhmm(sleep.tot)}</div>
                  )}
                  {sleep?.soort === 'verplaats' && sleep.bewogen && sleep.dagIndex === n && (
                    <div className="absolute left-0.5 right-0.5 rounded-md border-2 border-gray-900 bg-white/80 text-[11px] px-1.5 py-1 pointer-events-none z-20 font-semibold" style={{ top: sleep.van * pxMin, height: Math.max(18, sleep.duur * pxMin) }}>{hhmm(sleep.van)}–{hhmm(sleep.van + sleep.duur)} {sleep.item.titel}</div>
                  )}
                  {sleep?.soort === 'zonderUur' && sleep.bewogen && sleep.doel?.soort === 'uur' && sleep.doel.dagIndex === n && (
                    <div className="absolute left-0.5 right-0.5 rounded-md border-2 border-gray-900 bg-white/80 text-[11px] px-1.5 py-1 pointer-events-none z-20 font-semibold" style={{ top: sleep.doel.van * pxMin, height: Math.max(18, DUUR_OP_ROOSTER * pxMin) }}>{hhmm(sleep.doel.van)}–{hhmm(sleep.doel.van + DUUR_OP_ROOSTER)} {sleep.item.titel}</div>
                  )}
                  {sleep?.soort === 'rek' && sleep.bewogen && sleep.dag === d && (
                    <div className="absolute left-0.5 right-0.5 rounded-md border-2 border-gray-900 bg-white/60 text-[11px] px-1.5 py-1 pointer-events-none z-20" style={{ top: sleep.van * pxMin, height: (sleep.tot - sleep.van) * pxMin }}>tot {hhmm(sleep.tot)}</div>
                  )}
                  {d === vandaagD && nuMin >= 0 && (
                    <div className="absolute left-0 right-0 z-10 pointer-events-none" style={{ top: nuMin * pxMin }}>
                      <div className="h-px bg-red-500" /><div className="absolute -left-1 -top-1 h-2 w-2 rounded-full bg-red-500" />
                    </div>
                  )}
                </div>
              )
            })}
          </div>
          </div>
        </div>
      </div>
      </div>
     </div>
    </div>
  )
}

// ── Maand ───────────────────────────────────────────────────────────────────

/** Eén item als kaart in een daglijst (maand op de gsm, Planning): titel, wanneer, wie. */
function DagKaart({ i, kleur, h, personen, onOpen, onKlaar, opDag }: { i: Item; kleur: string; h?: Herkomst | null; personen: Map<string, Persoon>; onOpen: (i: Item) => void; onKlaar: (i: Item) => void; opDag: string }) {
  const klaar = isKlaar(i)
  const p = plaatsVan(i)
  const tijd = p?.soort === 'rooster' ? `${hhmm(p.vanMin)}–${hhmm(p.totMin)}` : enkelDeadline(i) ? null : p && p.van !== p.tot ? `${kortDag(p.van)} – ${kortDag(p.tot)}` : 'Hele dag'
  return (
    <div data-item={voorladenId(i)} role="button" tabIndex={0} onClick={() => onOpen(i)} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(i) }}
      className={`relative flex items-start gap-2.5 rounded-xl pl-3 pr-2.5 py-2.5 cursor-pointer select-none shadow-[0_1px_2px_rgba(0,0,0,0.05)] hover:brightness-[0.98] ${focusRing}`}
      style={stijlVan(i, kleur)}>
      <span className="mt-0.5"><Vinkje i={i} onKlaar={onKlaar} /></span>
      <div className="min-w-0 flex-1">
        <div className={`flex items-center gap-1.5 text-[14px] font-semibold leading-snug ${klaar ? 'line-through decoration-1 opacity-80' : ''}`}>
          {i.urgent && !klaar && <Flag className="h-3.5 w-3.5 shrink-0 text-red-600 fill-red-600" />}
          <span className="truncate">{i.titel}</span>
          {i.prive && <Lock className="h-3 w-3 shrink-0 opacity-60" />}
          {i.herhaling && <Repeat className="h-3 w-3 shrink-0 opacity-60" aria-label="Terugkerende taak" />}
          <BijlageBadge n={i.bijlagen} />
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-gray-600">
          <span className="inline-flex items-center gap-1"><WaarBadge i={i} tekst="altijd" /></span>
          {i.reistijd ? <span className="inline-flex items-center gap-1"><Car className="h-3 w-3" />{i.reisGeschat ? '± ' : ''}{reisTekst(i.reistijd)} rijden</span> : null}
          {tijd && <span className="inline-flex items-center gap-1 tabular-nums"><Clock className="h-3 w-3" />{tijd}</span>}
          {i.deadline_op && <DeadlineLabel i={i} opDag={opDag} klein />}
          {h && <span className="inline-flex min-w-0 max-w-full"><HerkomstLabel h={h} /></span>}
        </div>
      </div>
      <span className="shrink-0 self-center"><Avatars ids={i.toegewezen} personen={personen} max={3} maat={22} /></span>
    </div>
  )
}

/** Wat er op één dag staat, als lijst (onder de maand op de gsm). */
function DagLijst({ d, items, geladen, kleur, herkomst, personen, magToevoegen, onOpen, onKlaar, onNieuw, onDag }: {
  d: string; items: Item[]; geladen: boolean; kleur: (i: Item) => string; herkomst?: (i: Item) => Herkomst | null; personen: Map<string, Persoon>; magToevoegen: boolean
  onOpen: (i: Item) => void; onKlaar: (i: Item) => void; onNieuw: (m: NieuwMoment) => void; onDag: (d: string) => void
}) {
  const vandaagD = vandaag()
  return (
    <div className="flex-1 min-h-0 overflow-y-auto border-t border-gray-200 bg-gray-50/40">
      <div className="sticky top-0 z-[1] flex items-center gap-2 px-3 py-2 bg-white/95 backdrop-blur border-b border-gray-100">
        <span className={`h-8 min-w-8 px-1 rounded-full flex items-center justify-center text-[15px] font-bold ${d === vandaagD ? 'bg-gray-900 text-white' : 'text-gray-900'}`}>{Number(d.slice(8))}</span>
        <span className="text-[14px] font-semibold text-gray-900 capitalize flex-1 truncate">{new Date(`${d}T12:00:00Z`).toLocaleDateString('nl-BE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })}</span>
        <button type="button" onClick={() => onDag(d)} className={`rounded-lg px-2 py-1 text-xs font-semibold text-gray-700 hover:bg-gray-100 ${focusRing}`}>Dag openen</button>
        {magToevoegen && <button type="button" onClick={() => onNieuw({ dag: d, heelDag: true })} aria-label={`Taak toevoegen op ${kortDag(d)}`} className={`h-8 w-8 rounded-full bg-gray-900 text-white flex items-center justify-center ${focusRing}`}><Plus className="h-4 w-4" /></button>}
      </div>
      <div className="p-2.5 space-y-1.5">
        {items.length ? items.map((i) => <DagKaart key={`${i.bron}-${i.id}`} i={i} kleur={kleur(i)} h={herkomst?.(i)} personen={personen} onOpen={onOpen} onKlaar={onKlaar} opDag={d} />)
          : geladen && <p className="text-sm text-gray-400 text-center py-6">Niets gepland op deze dag.</p>}
      </div>
    </div>
  )
}

function Maand({ datum, items, geladen = true, kleur, herkomst, personen, magAanpassen, magToevoegen, onOpen, onKlaar, onVerplaats, onNieuw, onDag }: Props) {
  const dagen = useMemo(() => dagenVan('maand', datum), [datum])
  const maand = datum.slice(0, 7)
  const perDag = useMemo(() => perDagVan(items, dagen), [items, dagen])
  const vandaagD = vandaag()
  const smal = useSmal()
  // Gsm: de aangetikte dag staat onder de maand (standaard vandaag, of de eerste van de maand).
  const [gekozen, setGekozen] = useState(() => (vandaagD.slice(0, 7) === maand ? vandaagD : `${maand}-01`))
  useEffect(() => { setGekozen((g) => (g.slice(0, 7) === maand ? g : vandaagD.slice(0, 7) === maand ? vandaagD : `${maand}-01`)) }, [maand, vandaagD])
  // De dag waar je een blokje vastnam: iets over meerdere dagen schuift zoveel dagen op als je sleepte.
  const gegrepen = useRef<string | null>(null)
  const drop = (e: React.DragEvent, d: string) => {
    const item = items.find((x) => x.id === e.dataTransfer.getData('text/agenda-item'))
    if (!item) return
    e.preventDefault()
    const p = plaatsVan(item)
    const van = gegrepen.current ?? (p ? (p.soort === 'dag' ? p.van : p.dag) : d)
    const n = dagenTussen(van, d)
    if (!n) return
    if (enkelDeadline(item)) { onVerplaats(item, deadlineVerschoven(item, n)); return }
    onVerplaats(item, { start_op: verschuifDagen(item.start_op, n), eind_op: verschuifDagen(item.eind_op, n), heel_dag: item.heel_dag })
  }
  const bolletje = (i: Item) => (stijlVan(i, kleur(i)).borderLeft as string).replace('3px solid ', '')

  if (smal) {
    return (
      <div className="card-base !p-0 overflow-hidden flex flex-col h-full min-h-0 max-md:!rounded-none max-md:!border-x-0 max-md:!shadow-none">
        <div className="grid grid-cols-7 border-b border-gray-200 shrink-0">
          {DAGNAAM.map((d) => <div key={d} className="text-[11px] font-semibold text-gray-500 text-center py-1.5 capitalize">{d}</div>)}
        </div>
        <div className="grid grid-cols-7 shrink-0 auto-rows-[40px]">
          {dagen.map((d) => {
            const l = perDag.get(d) ?? []
            const aan = d === gekozen
            return (
              <button key={d} type="button" onClick={() => setGekozen(d)} aria-pressed={aan} aria-label={`${kortDag(d)}, ${l.length} items`}
                className={`relative flex flex-col items-center pt-1 border-t border-gray-100 ${d.slice(0, 7) !== maand ? 'bg-gray-50/70' : ''} ${aan ? 'ring-2 ring-inset ring-gray-900 rounded-md' : ''} ${focusRing}`}>
                <span className={`h-[22px] min-w-[22px] px-1 rounded-full flex items-center justify-center text-[13px] font-bold ${d === vandaagD ? 'bg-gray-900 text-white' : d.slice(0, 7) !== maand ? 'text-gray-400' : 'text-gray-800'}`}>{Number(d.slice(8))}</span>
                {l.length > 0 && (
                  <span className="mt-0.5 flex items-center gap-0.5">
                    {l.slice(0, 3).map((i) => <span key={`${i.bron}-${i.id}`} className="h-1.5 w-1.5 rounded-full" style={{ background: bolletje(i) }} />)}
                    {l.length > 3 && <span className="text-[9px] leading-none font-semibold text-gray-500">+{l.length - 3}</span>}
                  </span>
                )}
              </button>
            )
          })}
        </div>
        <DagLijst d={gekozen} items={perDag.get(gekozen) ?? []} geladen={geladen} kleur={kleur} herkomst={herkomst} personen={personen} magToevoegen={magToevoegen}
          onOpen={onOpen} onKlaar={onKlaar} onNieuw={onNieuw} onDag={onDag} />
      </div>
    )
  }

  return (
    <div className="card-base !p-0 overflow-hidden flex flex-col h-full min-h-0">
      <div className="grid grid-cols-7 border-b border-gray-200">
        {DAGNAAM.map((d, n) => <div key={d} className="text-[12px] font-semibold text-gray-600 text-center py-2.5 border-l first:border-l-0 border-gray-100"><span className="hidden lg:inline">{DAGNAAM_LANG[n]}</span><span className="lg:hidden capitalize">{d}</span></div>)}
      </div>
      <div className="grid grid-cols-7 flex-1 min-h-0 overflow-y-auto auto-rows-[minmax(132px,auto)]">
        {dagen.map((d) => {
          const l = perDag.get(d) ?? []
          const toon = l.slice(0, 4)
          return (
            <div key={d} className={`group relative border-l border-t border-gray-100 p-1.5 min-w-0 ${d.slice(0, 7) !== maand ? 'bg-gray-50/70' : ''}`}
              onDragStart={() => { gegrepen.current = d }} onDragEnd={() => { gegrepen.current = null }}
              onDragOver={(e) => { if (magAanpassen) e.preventDefault() }} onDrop={(e) => drop(e, d)}>
              <div className="flex items-center justify-between mb-0.5">
                <button type="button" onClick={() => onDag(d)} className={`h-7 min-w-7 px-1 rounded-full text-[13px] font-bold ${d === vandaagD ? 'bg-gray-900 text-white' : d.slice(0, 7) !== maand ? 'text-gray-400' : 'text-gray-800'} hover:ring-1 hover:ring-gray-300 ${focusRing}`}>{Number(d.slice(8))}</button>
                {magToevoegen && <button type="button" onClick={() => onNieuw({ dag: d, heelDag: true })} aria-label={`Nieuw op ${kortDag(d)}`} className={`h-5 w-5 rounded-md text-gray-500 hover:bg-gray-100 hidden [@media(hover:hover)]:flex opacity-0 [@media(hover:hover)]:group-hover:opacity-100 focus:opacity-100 items-center justify-center ${focusRing}`}><Plus className="h-3 w-3" /></button>}
              </div>
              <div className="space-y-1">
                {toon.map((i) => {
                  const p = plaatsVan(i)
                  return <Chip key={`${i.bron}-${i.id}`} i={i} kleur={kleur(i)} h={herkomst?.(i)} onOpen={onOpen} onKlaar={onKlaar} personen={personen} sleep={sleepbaar(i, magAanpassen)} tijd={p?.soort === 'rooster' ? hhmm(p.vanMin) : null} opDag={d} magKlaar={magAanpassen} />
                })}
                {l.length > toon.length && <button type="button" onClick={() => onDag(d)} className="text-[12px] font-semibold text-gray-700 hover:underline px-1">+{l.length - toon.length} meer</button>}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ── Planning: de week als lijst per dag ─────────────────────────────────────

function Planning({ datum, items, geladen = true, kleur, herkomst, personen, magToevoegen, onOpen, onKlaar, onNieuw, onDag }: Props) {
  const dagen = useMemo(() => dagenVan('planning', datum), [datum])
  const perDag = useMemo(() => perDagVan(items, dagen), [items, dagen])
  const vandaagD = vandaag()
  const totaal = useMemo(() => new Set(dagen.flatMap((d) => (perDag.get(d) ?? []).map((i) => `${i.bron}-${i.id}`))).size, [dagen, perDag])
  return (
    <div className="card-base !p-0 overflow-hidden h-full flex flex-col min-h-0 max-md:!rounded-none max-md:!border-x-0 max-md:!shadow-none">
      <div className="flex-1 min-h-0 overflow-y-auto">
        {geladen && !totaal && <p className="text-sm text-gray-500 text-center pt-6">Niets gepland deze week.</p>}
        {dagen.map((d) => {
          const l = perDag.get(d) ?? []
          const wd = weekdag(d)
          const voorbij = d < vandaagD
          return (
            <section key={d} className={`flex gap-3 px-3 sm:px-5 py-3 border-b border-gray-100 last:border-b-0 ${d === vandaagD ? 'bg-gray-50/70' : ''}`}>
              <button type="button" onClick={() => onDag(d)} title="Dag openen" className={`w-11 shrink-0 flex flex-col items-center pt-0.5 rounded-lg ${focusRing}`}>
                <span className={`label-mono text-[10px] uppercase ${d === vandaagD ? 'text-gray-900' : 'text-gray-500'}`}>{DAGNAAM[wd]}</span>
                <span className={`mt-0.5 h-9 min-w-9 px-1 rounded-full flex items-center justify-center text-[17px] font-bold ${d === vandaagD ? 'bg-gray-900 text-white' : voorbij ? 'text-gray-400' : 'text-gray-900'}`}>{Number(d.slice(8))}</span>
              </button>
              <div className="flex-1 min-w-0 space-y-1.5">
                {l.length ? l.map((i) => <DagKaart key={`${i.bron}-${i.id}`} i={i} kleur={kleur(i)} h={herkomst?.(i)} personen={personen} onOpen={onOpen} onKlaar={onKlaar} opDag={d} />)
                  : geladen && <p className="text-sm text-gray-400 pt-2.5">Niets gepland</p>}
                {magToevoegen && (
                  <button type="button" onClick={() => onNieuw({ dag: d, heelDag: true })} className={`inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-xs text-gray-500 hover:text-gray-900 hover:bg-gray-100 ${focusRing}`}>
                    <Plus className="h-3.5 w-3.5" />Taak toevoegen
                  </button>
                )}
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}
