'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { NaarBody } from '@/components/admin/naar-body'
import { RolCijfer } from '@/components/ui/rol-cijfer'

export const e0 = (x: number) => new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(Math.round(x))
export const e2 = (x: number) => new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(x)
export const pct = (x: number, dec = 0) => `${(x * 100).toLocaleString('nl-BE', { minimumFractionDigits: dec, maximumFractionDigits: dec })}%`
/** Kort bedrag voor assen en kleine labels: € 25k, € 1,2k, € 800. */
export const eKort = (x: number) => {
  const a = Math.abs(x)
  const s = a >= 1000 ? `€ ${(a / 1000).toLocaleString('nl-BE', { maximumFractionDigits: a >= 10_000 ? 0 : 1 })}k` : `€ ${Math.round(a)}`
  return x < 0 ? `− ${s}` : s
}
/** Op de as nooit afronden: € 12,5k en niet € 13k. */
export const eAs = (x: number) => (Math.abs(x) >= 10_000 && x % 1000 ? `${x < 0 ? '− ' : ''}€ ${(Math.abs(x) / 1000).toLocaleString('nl-BE', { maximumFractionDigits: 2 })}k` : eKort(x))
/** Een mooi rond getal voor de stappen op de as. */
export function stap(bereik: number) {
  if (!(bereik > 0)) return 1
  const ruw = bereik / 4
  const macht = 10 ** Math.floor(Math.log10(ruw))
  const f = ruw / macht
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * macht
}
export const MAANDEN = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec']
export const MAANDEN_LANG = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december']
export const maandLabel = (m: string) => `${MAANDEN_LANG[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`

/** Kleuren voor svg en recharts: de CSS-variabelen van de app, dus dag en nacht vanzelf. */
export const KLEUR = {
  ink: 'rgb(var(--c-gray-900))',
  grijs: 'rgb(var(--c-gray-300))',
  zacht: 'rgb(var(--c-gray-200))',
  lijn: 'rgb(var(--c-gray-200))',
  tekst: 'rgb(var(--c-gray-500))',
  rood: 'rgb(var(--c-red-500))',
  groen: 'rgb(var(--c-green-600))',
}

export const maandKort = (m: string) => `${MAANDEN[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`
export const datumLang = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('nl-BE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
export const datumKort = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

/**
 * Een bolletje met een i. Klikken (of tikken) toont de uitleg in een klein
 * venster; klik ernaast, Esc of scrollen sluit het. Het venster staat in
 * <body> en blijft altijd binnen het scherm.
 */
export function Info({ children, titel }: { children: React.ReactNode; titel?: string }) {
  const knop = useRef<HTMLButtonElement>(null)
  const vak = useRef<HTMLDivElement>(null)
  const [plek, setPlek] = useState<React.CSSProperties | null>(null)
  const sluit = useCallback(() => setPlek(null), [])

  const wissel = (e: React.MouseEvent) => {
    e.stopPropagation()
    e.preventDefault()
    if (plek) { sluit(); return }
    const r = knop.current?.getBoundingClientRect()
    if (!r) return
    const w = Math.min(320, window.innerWidth - 16)
    const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8))
    const onder = window.innerHeight - r.bottom
    setPlek(onder < 240 && r.top > onder ? { left, width: w, bottom: window.innerHeight - r.top + 8 } : { left, width: w, top: r.bottom + 8 })
  }

  useEffect(() => {
    if (!plek) return
    const buiten = (e: Event) => {
      const t = e.target as Node
      if (vak.current?.contains(t) || knop.current?.contains(t)) return
      sluit()
    }
    const toets = (e: KeyboardEvent) => { if (e.key === 'Escape') { sluit(); knop.current?.focus() } }
    const scroll = (e: Event) => { if (!vak.current?.contains(e.target as Node)) sluit() }
    window.addEventListener('mousedown', buiten)
    window.addEventListener('touchstart', buiten)
    window.addEventListener('keydown', toets)
    window.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', sluit)
    return () => {
      window.removeEventListener('mousedown', buiten)
      window.removeEventListener('touchstart', buiten)
      window.removeEventListener('keydown', toets)
      window.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', sluit)
    }
  }, [plek, sluit])

  return (
    <>
      <button ref={knop} type="button" onClick={wissel} onKeyDown={(e) => e.stopPropagation()}
        aria-label={titel ? `Uitleg bij ${titel}` : 'Uitleg'} aria-expanded={!!plek}
        className={`inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border font-mono text-[10px] font-semibold leading-none transition ${plek ? 'bg-gray-900 text-white border-gray-900' : 'border-gray-300 text-gray-500 hover:border-gray-900 hover:text-gray-900'}`}>
        i
      </button>
      {plek && (
        <NaarBody>
          <div ref={vak} role="dialog" aria-label={titel ?? 'Uitleg'} style={{ position: 'fixed', ...plek }}
            onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}
            className="z-[60] max-h-[60vh] overflow-y-auto rounded-2xl bg-gray-900 text-white p-3.5 text-[13px] leading-relaxed shadow-xl [&_a]:underline [&_button]:underline [&_a]:font-medium [&_button]:font-medium">
            {titel && <div className="font-semibold mb-1">{titel}</div>}
            <div className="space-y-1.5 text-white/80">{children}</div>
          </div>
        </NaarBody>
      )}
    </>
  )
}

/** Kleine staafjes per maand onder een cijfer. Licht = een maand die nog moet komen. */
export function Spark({ waarden, later, kleur = 'ink' }: { waarden: number[]; later?: boolean[]; kleur?: 'ink' | 'groen' }) {
  const max = Math.max(1, ...waarden.map((v) => Math.abs(v)))
  return (
    <div className="flex items-end gap-[3px] h-8" aria-hidden>
      {waarden.map((v, i) => (
        <span key={i} className={`flex-1 rounded-[2px] ${!v ? 'bg-gray-100' : v < 0 ? 'bg-red-400' : later?.[i] ? 'bg-gray-200' : kleur === 'groen' ? 'bg-green-600' : 'bg-gray-900'}`}
          style={{ height: `${v ? Math.max(10, (Math.abs(v) / max) * 100) : 8}%` }} />
      ))}
    </div>
  )
}

/**
 * Een blokje met een cijfer. Met onClick is het klikbaar: dan toont het de
 * opbouw van dat bedrag (actief = de opbouw staat open).
 */
export function Tegel({ titel, cijfer, info, voet, sub, spark, periode, toon, onClick, actief, teken, resultaat }: {
  titel: string; cijfer: string; info?: React.ReactNode; voet?: React.ReactNode; sub?: React.ReactNode
  spark?: React.ReactNode; periode?: string; toon?: 'goed' | 'slecht'; onClick?: () => void; actief?: boolean
  /** Een teken voor het cijfer, voor een rekensom over de blokjes heen (− of =). */
  teken?: '+' | '−' | '='
  /** Het blokje met de uitkomst van de rekensom: groen bij winst, rood bij verlies. */
  resultaat?: boolean
}) {
  const onder = voet ?? sub
  const inhoud = (
    <>
      <div className="flex items-center gap-1.5 min-w-0">
        <span className="tegel-titel truncate">{titel}</span>
        {info && <Info titel={titel}>{info}</Info>}
        {periode && <span className="tegel-periode">{periode}</span>}
      </div>
      <div className="min-w-0">
        <div className={`tegel-cijfer whitespace-nowrap !text-xl sm:!text-[26px] ${toon === 'goed' ? '!text-green-700' : toon === 'slecht' ? '!text-red-600' : ''}`}>{teken && <span className="text-gray-300 font-semibold mr-1.5" aria-hidden>{teken}</span>}<RolCijfer tekst={cijfer} /></div>
        {onder && <div className="text-xs text-gray-500 mt-1.5 truncate">{onder}</div>}
      </div>
      {spark}
    </>
  )
  const uitkomst = !resultaat ? '' : toon === 'slecht' ? '!border-red-400 !bg-red-50' : toon === 'goed' ? '!border-green-500 !bg-green-50' : '!border-gray-900'
  if (!onClick) return <div className={`tegel ${uitkomst}`}>{inhoud}</div>
  return (
    <div role="button" tabIndex={0} onClick={onClick} aria-expanded={actief}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick() } }}
      className={`tegel cursor-pointer text-left w-full transition hover:ring-2 hover:ring-gray-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-gray-900 ${uitkomst} ${actief ? '!ring-2 !ring-gray-900' : ''}`}>
      {inhoud}
    </div>
  )
}

/** Een kaart met een titel. De uitleg staat achter het i-bolletje, niet als tekst eronder. */
export function Kaart({ titel, info, sub, rechts, children, className }: {
  titel: string; info?: React.ReactNode; sub?: React.ReactNode; rechts?: React.ReactNode; children: React.ReactNode; className?: string
}) {
  return (
    <section className={`card-base ${className ?? ''}`}>
      <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
        <div className="min-w-0 flex items-center gap-2 flex-wrap">
          <h2 className="font-semibold text-gray-900">{titel}</h2>
          {info && <Info titel={titel}>{info}</Info>}
          {sub && <span className="label-mono">{sub}</span>}
        </div>
        {rechts}
      </div>
      {children}
    </section>
  )
}

/** Eén rij label + bedrag, voor de opbouw van een berekening. `uitleg` staat achter een i-bolletje. */
export function Rij({ label, bedrag, sterk, min, sub, uitleg }: { label: React.ReactNode; bedrag: string; sterk?: boolean; min?: boolean; sub?: React.ReactNode; uitleg?: React.ReactNode }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 py-1.5 ${sterk ? 'border-t border-gray-200 mt-1 pt-2 font-semibold text-gray-900' : 'text-gray-700'}`}>
      <span className="min-w-0 text-sm">
        <span className="inline-flex items-center gap-1.5 flex-wrap">{label}{uitleg && <Info>{uitleg}</Info>}</span>
        {sub && <span className="block text-[11px] text-gray-500 font-normal">{sub}</span>}
      </span>
      <span className={`text-sm tabular-nums whitespace-nowrap ${min ? 'text-gray-500' : ''}`}>{min ? '− ' : ''}{bedrag}</span>
    </div>
  )
}

/** Een kleine schakelaar met pillen (zoals Week / Maand / Jaar). */
export function Schakelaar<T extends string>({ waarde, opties, onKies, label }: { waarde: T; opties: { key: T; label: string }[]; onKies: (k: T) => void; label: string }) {
  return (
    <div className="tab-strook !p-0.5" role="tablist" aria-label={label}>
      {opties.map((o) => (
        <button key={o.key} type="button" role="tab" aria-selected={waarde === o.key} onClick={() => onKies(o.key)} className="tab-pil !px-3 !py-1 !text-xs">{o.label}</button>
      ))}
    </div>
  )
}

/** Een legende: een vakje in een kleur en een korte naam. */
export function Legende({ items }: { items: { label: string; klasse: string; streep?: boolean }[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-gray-500">
      {items.map((x) => (
        <span key={x.label} className="inline-flex items-center gap-1.5">
          {x.streep ? <span className={`w-4 border-t-2 border-dashed ${x.klasse}`} /> : <span className={`h-2.5 w-2.5 rounded-[3px] ${x.klasse}`} />}
          {x.label}
        </span>
      ))}
    </div>
  )
}
