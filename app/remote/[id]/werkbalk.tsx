'use client'

/**
 * De werkbalk bovenaan het sessiescherm (verdwijnt na 3 s, een greepje brengt
 * hem terug) en de toetsenrij boven het toetsenbord van de gsm. Grote knoppen
 * (minstens 44 px), donker en doorschijnend over het beeld.
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronDown, Clipboard, Copy, Gauge, Hand, Keyboard, KeyboardOff,
  Layers, Monitor, MousePointer2, Power, Redo2, Scissors, SquareDashed, Undo2, ZoomOut,
} from 'lucide-react'
import type { Kwaliteit, Mod, Scherm } from '@/lib/remote/protocol'
import { modNamen, type Platform, type Sneltoets } from '@/lib/remote/bediening'
import type { Modus } from './bediening'
import type { Verbindingsmeting } from './verbinding'

export type Paneel = 'fn' | 'sneltoetsen' | 'kwaliteit' | 'scherm' | 'verbinding'

const MODS: Mod[] = ['ctrl', 'alt', 'shift', 'meta']

/** Knop zonder focus te stelen (anders sluit het toetsenbord van de gsm). */
export function Knop({ label, actief, onClick, children, className = '', titel }: {
  label: string
  actief?: boolean
  onClick: () => void
  children: ReactNode
  className?: string
  titel?: string
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={titel ?? label}
      aria-pressed={actief === undefined ? undefined : actief}
      onPointerDown={(e) => e.preventDefault()}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`flex h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-xl px-2.5 text-[13px] font-semibold transition-colors ${
        actief ? 'bg-white text-black' : 'text-white/90 active:bg-white/20'
      } ${className}`}
    >
      {children}
    </button>
  )
}

const Scheiding = () => <span aria-hidden className="mx-0.5 h-6 w-px shrink-0 bg-white/15" />

export function meetKleur(rtt: number | null): string {
  if (rtt === null) return 'bg-white/40'
  if (rtt < 60) return 'bg-emerald-400'
  if (rtt < 150) return 'bg-amber-400'
  return 'bg-red-400'
}

type WerkbalkProps = {
  zichtbaar: boolean
  platform: Platform
  modus: Modus
  onModus: (m: Modus) => void
  plak: Mod[]
  onPlak: (m: Mod) => void
  onToets: (k: string) => void
  onSneltoets: (s: Sneltoets) => void
  schermen: { lijst: Scherm[]; actief: string } | null
  onScherm: (id: string) => void
  kwaliteit: Kwaliteit
  onKwaliteit: (k: Kwaliteit) => void
  meting: Verbindingsmeting | null
  ingezoomd: boolean
  onResetZoom: () => void
  toetsenbordOpen: boolean
  onToetsenbord: () => void
  onStop: () => void
  paneel: Paneel | null
  onPaneel: (p: Paneel | null) => void
  /** Elke tik op de balk houdt hem nog 3 s zichtbaar. */
  onInteractie: () => void
}

export function Werkbalk(props: WerkbalkProps) {
  const { platform, plak, schermen, meting, paneel } = props
  const namen = modNamen(platform)
  const balkRef = useRef<HTMLDivElement>(null)
  const [anker, setAnker] = useState<number | null>(null)

  const open = (p: Paneel, e?: { currentTarget: HTMLElement }) => {
    props.onInteractie()
    if (paneel === p) { props.onPaneel(null); return }
    const r = e?.currentTarget.getBoundingClientRect()
    setAnker(r ? r.left + r.width / 2 : null)
    props.onPaneel(p)
  }

  return (
    <div
      className="pointer-events-none absolute inset-x-0 top-0 z-30 transition-transform duration-200 ease-out"
      style={{
        transform: props.zichtbaar ? 'translateY(0)' : 'translateY(-130%)',
        paddingTop: 'max(env(safe-area-inset-top), 6px)',
        paddingLeft: 'max(env(safe-area-inset-left), 8px)',
        paddingRight: 'max(env(safe-area-inset-right), 8px)',
      }}
      onPointerDownCapture={props.onInteractie}
    >
      <div ref={balkRef} className="pointer-events-auto flex items-center gap-1 rounded-2xl bg-black/80 p-1 shadow-lg ring-1 ring-white/10">
        <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto" onScroll={props.onInteractie}>
          <Knop label={props.toetsenbordOpen ? 'Toetsenbord sluiten' : 'Toetsenbord'} actief={props.toetsenbordOpen} onClick={props.onToetsenbord}>
            {props.toetsenbordOpen ? <KeyboardOff className="h-5 w-5" /> : <Keyboard className="h-5 w-5" />}
          </Knop>
          <Knop
            label={props.modus === 'trackpad' ? 'Trackpad (tik om rechtstreeks te tikken)' : 'Rechtstreeks tikken (tik voor trackpad)'}
            onClick={() => props.onModus(props.modus === 'trackpad' ? 'direct' : 'trackpad')}
          >
            {props.modus === 'trackpad' ? <MousePointer2 className="h-5 w-5" /> : <Hand className="h-5 w-5" />}
            <span>{props.modus === 'trackpad' ? 'Trackpad' : 'Tikken'}</span>
          </Knop>
          {schermen && schermen.lijst.length > 1 && (
            <PaneelKnop label="Ander scherm" actief={paneel === 'scherm'} onOpen={(e) => open('scherm', e)}>
              <Monitor className="h-5 w-5" />
              <span>{Math.max(1, schermen.lijst.findIndex((s) => s.id === schermen.actief) + 1)}/{schermen.lijst.length}</span>
            </PaneelKnop>
          )}
          <Scheiding />
          {MODS.map((m) => (
            <Knop key={m} label={`${namen[m]} (blijft aan tot de volgende toets)`} actief={plak.includes(m)} onClick={() => props.onPlak(m)}>
              {namen[m]}
            </Knop>
          ))}
          <Scheiding />
          <Knop label="Escape" onClick={() => props.onToets('Escape')}>Esc</Knop>
          <Knop label="Tab" onClick={() => props.onToets('Tab')}>Tab</Knop>
          <Knop label="Pijl links" onClick={() => props.onToets('ArrowLeft')}><ArrowLeft className="h-5 w-5" /></Knop>
          <Knop label="Pijl omhoog" onClick={() => props.onToets('ArrowUp')}><ArrowUp className="h-5 w-5" /></Knop>
          <Knop label="Pijl omlaag" onClick={() => props.onToets('ArrowDown')}><ArrowDown className="h-5 w-5" /></Knop>
          <Knop label="Pijl rechts" onClick={() => props.onToets('ArrowRight')}><ArrowRight className="h-5 w-5" /></Knop>
          <PaneelKnop label="F1 tot F12 en meer toetsen" actief={paneel === 'fn'} onOpen={(e) => open('fn', e)}>
            <span>Fn</span><ChevronDown className="h-4 w-4 opacity-70" />
          </PaneelKnop>
          <Scheiding />
          <PaneelKnop label="Sneltoetsen" actief={paneel === 'sneltoetsen'} onOpen={(e) => open('sneltoetsen', e)}>
            <Copy className="h-5 w-5" /><ChevronDown className="h-4 w-4 opacity-70" />
          </PaneelKnop>
          <PaneelKnop label="Beeldkwaliteit" actief={paneel === 'kwaliteit'} onOpen={(e) => open('kwaliteit', e)}>
            <Gauge className="h-5 w-5" /><ChevronDown className="h-4 w-4 opacity-70" />
          </PaneelKnop>
        </div>
        {props.ingezoomd && (
          <Knop label="Zoom terug" onClick={props.onResetZoom}><ZoomOut className="h-5 w-5" /></Knop>
        )}
        <PaneelKnop label="Verbinding" actief={paneel === 'verbinding'} onOpen={(e) => open('verbinding', e)}>
          <span className={`h-2 w-2 rounded-full ${meetKleur(meting?.rtt ?? null)}`} />
          <span className="font-mono text-[12px] tabular-nums opacity-80">{meting?.rtt != null ? `${meting.rtt} ms` : '…'}</span>
        </PaneelKnop>
        <button
          type="button"
          onPointerDown={(e) => e.preventDefault()}
          onMouseDown={(e) => e.preventDefault()}
          onClick={props.onStop}
          className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-red-600 px-3 text-[13px] font-semibold text-white active:bg-red-700"
        >
          <Power className="h-4 w-4" />
          Stoppen
        </button>
      </div>

      {paneel && (
        <PaneelVak ankerX={anker} balk={balkRef.current}>
          {paneel === 'fn' && (
            <div className="w-[300px] space-y-2">
              <div className="grid grid-cols-6 gap-1">
                {Array.from({ length: 12 }, (_, i) => `F${i + 1}`).map((k) => (
                  <Knop key={k} label={k} onClick={() => props.onToets(k)} className="bg-white/5 px-0">{k}</Knop>
                ))}
              </div>
              <div className="grid grid-cols-3 gap-1">
                {[['Delete', 'Delete'], ['Home', 'Home'], ['End', 'End'], ['PageUp', 'Page up'], ['PageDown', 'Page down'], ...(platform === 'windows' ? [['Insert', 'Insert']] : [])].map(([k, l]) => (
                  <Knop key={k} label={l} onClick={() => props.onToets(k)} className="bg-white/5 text-[12px]">{l}</Knop>
                ))}
              </div>
            </div>
          )}
          {paneel === 'sneltoetsen' && (
            <div className="grid w-[360px] max-w-[calc(100vw-32px)] grid-cols-2 gap-1">
              {SNELTOETSEN.map((s) => (
                <Knop key={s.s} label={s.label} onClick={() => props.onSneltoets(s.s)} className="justify-start bg-white/5 text-left">
                  <s.icoon className="h-4 w-4 shrink-0 opacity-80" />
                  <span className="min-w-0 truncate">{s.label}</span>
                  <span className="ml-auto pl-1 font-mono text-[10px] font-normal text-white/45">{toetsTekst(s.s, platform)}</span>
                </Knop>
              ))}
            </div>
          )}
          {paneel === 'kwaliteit' && (
            <div className="w-[260px] space-y-1">
              {KWALITEITEN.map((k) => (
                <button
                  key={k.k}
                  type="button"
                  onPointerDown={(e) => e.preventDefault()}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => props.onKwaliteit(k.k)}
                  className={`flex w-full flex-col items-start rounded-xl px-3 py-2 text-left ${props.kwaliteit === k.k ? 'bg-white text-black' : 'text-white active:bg-white/15'}`}
                >
                  <span className="text-[14px] font-semibold">{k.label}</span>
                  <span className={`text-[12px] ${props.kwaliteit === k.k ? 'text-black/60' : 'text-white/55'}`}>{k.uitleg}</span>
                </button>
              ))}
            </div>
          )}
          {paneel === 'scherm' && schermen && (
            <div className="w-[260px] space-y-1">
              {schermen.lijst.map((s, i) => (
                <button
                  key={s.id}
                  type="button"
                  onPointerDown={(e) => e.preventDefault()}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => props.onScherm(s.id)}
                  className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left ${schermen.actief === s.id ? 'bg-white text-black' : 'text-white active:bg-white/15'}`}
                >
                  <Monitor className="h-5 w-5 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold">{s.naam || `Scherm ${i + 1}`}</span>
                    <span className={`block font-mono text-[11px] ${schermen.actief === s.id ? 'text-black/60' : 'text-white/55'}`}>
                      {s.breedte} × {s.hoogte}{s.hoofd ? ' · hoofdscherm' : ''}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
          {paneel === 'verbinding' && (
            <div className="w-[240px] space-y-2 px-1 py-1 text-[13px]">
              <Regel label="Vertraging" waarde={meting?.rtt != null ? `${meting.rtt} ms` : 'nog niet gemeten'} />
              <Regel label="Beelden per seconde" waarde={meting?.fps != null ? String(meting.fps) : 'nog niet gemeten'} />
              <Regel label="Verbinding" waarde={meting?.type === 'relay' ? 'via relay' : meting?.type === 'direct' ? 'rechtstreeks' : 'onbekend'} />
              {meting?.kbps != null && <Regel label="Doorvoer" waarde={meting.kbps >= 1000 ? `${(meting.kbps / 1000).toFixed(1).replace('.', ',')} Mbit/s` : `${meting.kbps} kbit/s`} />}
            </div>
          )}
        </PaneelVak>
      )}
    </div>
  )
}

function Regel({ label, waarde }: { label: string; waarde: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-white/55">{label}</span>
      <span className="font-mono text-[12px] text-white">{waarde}</span>
    </div>
  )
}

function PaneelKnop({ label, actief, onOpen, children }: { label: string; actief: boolean; onOpen: (e: { currentTarget: HTMLElement }) => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-expanded={actief}
      onPointerDown={(e) => e.preventDefault()}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => onOpen(e)}
      className={`flex h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-xl px-2.5 text-[13px] font-semibold ${actief ? 'bg-white text-black' : 'text-white/90 active:bg-white/20'}`}
    >
      {children}
    </button>
  )
}

/** Het paneel onder de balk, horizontaal bij de knop die het opende maar altijd binnen het scherm. */
function PaneelVak({ ankerX, balk, children }: { ankerX: number | null; balk: HTMLElement | null; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [links, setLinks] = useState<number | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const b = el.offsetWidth
    const vw = window.innerWidth
    const x = ankerX ?? vw - b / 2 - 12
    setLinks(Math.max(8, Math.min(vw - b - 8, x - b / 2)))
  }, [ankerX, children])
  const boven = balk ? balk.getBoundingClientRect().bottom + 6 : 64
  return (
    <div
      ref={ref}
      className="pointer-events-auto fixed z-40 overflow-y-auto overscroll-contain rounded-2xl bg-neutral-900 p-2 shadow-2xl ring-1 ring-white/10"
      style={{ top: boven, left: links ?? -9999, maxHeight: `calc(100dvh - ${Math.round(boven) + 8}px)` }}
    >
      {children}
    </div>
  )
}

const SNELTOETSEN: { s: Sneltoets; label: string; icoon: typeof Copy }[] = [
  { s: 'kopieren', label: 'Kopiëren', icoon: Copy },
  { s: 'plakken', label: 'Plakken', icoon: Clipboard },
  { s: 'knippen', label: 'Knippen', icoon: Scissors },
  { s: 'alles', label: 'Alles selecteren', icoon: SquareDashed },
  { s: 'ongedaan', label: 'Ongedaan maken', icoon: Undo2 },
  { s: 'opnieuw', label: 'Opnieuw', icoon: Redo2 },
  { s: 'wisselen', label: 'Andere app', icoon: Layers },
]

function toetsTekst(s: Sneltoets, platform: Platform): string {
  const h = platform === 'mac' ? '⌘' : 'Ctrl+'
  switch (s) {
    case 'kopieren': return `${h}C`
    case 'plakken': return `${h}V`
    case 'knippen': return `${h}X`
    case 'alles': return `${h}A`
    case 'ongedaan': return `${h}Z`
    case 'opnieuw': return platform === 'mac' ? '⇧⌘Z' : 'Ctrl+Y'
    case 'wisselen': return platform === 'mac' ? '⌘Tab' : 'Alt+Tab'
  }
}

const KWALITEITEN: { k: Kwaliteit; label: string; uitleg: string }[] = [
  { k: 'auto', label: 'Auto', uitleg: 'Past zich aan je verbinding aan' },
  { k: 'scherp', label: 'Scherp', uitleg: 'Haarscherpe tekst, enkel op goed wifi' },
  { k: 'vloeiend', label: 'Vloeiend', uitleg: 'Meer beelden per seconde, minder scherp' },
]

/** De toetsenrij net boven het toetsenbord van de gsm: modifiers, Esc, Tab en pijltjes. */
export function ToetsenRij({ boven, platform, plak, onPlak, onToets, onSluit }: {
  /** Onderkant van het zichtbare deel (px vanaf boven): de rij staat er net boven. */
  boven: number
  platform: Platform
  plak: Mod[]
  onPlak: (m: Mod) => void
  onToets: (k: string) => void
  onSluit: () => void
}) {
  const namen = modNamen(platform)
  return (
    <div
      className="fixed inset-x-0 z-30 flex items-center gap-1 bg-neutral-900 py-1 ring-1 ring-white/10"
      style={{
        top: boven - 52,
        height: 52,
        paddingLeft: 'max(env(safe-area-inset-left), 6px)',
        paddingRight: 'max(env(safe-area-inset-right), 6px)',
      }}
    >
      <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        {MODS.map((m) => (
          <Knop key={m} label={`${namen[m]} (blijft aan tot de volgende toets)`} actief={plak.includes(m)} onClick={() => onPlak(m)}>{namen[m]}</Knop>
        ))}
        <Scheiding />
        <Knop label="Escape" onClick={() => onToets('Escape')}>Esc</Knop>
        <Knop label="Tab" onClick={() => onToets('Tab')}>Tab</Knop>
        <Knop label="Pijl links" onClick={() => onToets('ArrowLeft')}><ArrowLeft className="h-5 w-5" /></Knop>
        <Knop label="Pijl omhoog" onClick={() => onToets('ArrowUp')}><ArrowUp className="h-5 w-5" /></Knop>
        <Knop label="Pijl omlaag" onClick={() => onToets('ArrowDown')}><ArrowDown className="h-5 w-5" /></Knop>
        <Knop label="Pijl rechts" onClick={() => onToets('ArrowRight')}><ArrowRight className="h-5 w-5" /></Knop>
      </div>
      <Knop label="Toetsenbord sluiten" onClick={onSluit}><KeyboardOff className="h-5 w-5" /></Knop>
    </div>
  )
}
