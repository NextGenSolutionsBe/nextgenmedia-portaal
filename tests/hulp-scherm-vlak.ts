// Een scherm tekenen zonder browser: net genoeg van React om een component op te roepen, te lezen wat er
// staat en op een knop te klikken. Enkel het scherm zelf: een ander component erin blijft één element, met
// de gegevens die het kreeg. Importeer dit vóór het scherm (het vervangt de haken van React).
/* eslint-disable @typescript-eslint/no-explicit-any */
import Module from 'module'

export type El = { type: any; props: Record<string, any> }
let cellen: any[] = [], nr = 0, effecten: (() => void)[] = []
const anders = (a?: unknown[], b?: unknown[]) => !a || !b || a.length !== b.length || a.some((x, i) => !Object.is(x, b[i]))
const onthoud = <T>(maak: () => T, deps?: unknown[]): T => {
  const i = nr++
  if (!cellen[i] || anders(cellen[i].deps, deps)) cellen[i] = { deps, waarde: maak() }
  return cellen[i].waarde
}
const haken = {
  useState: (begin: any) => {
    const mijn = cellen, i = nr++
    mijn[i] ??= { waarde: typeof begin === 'function' ? begin() : begin }
    return [mijn[i].waarde, (v: any) => { mijn[i].waarde = typeof v === 'function' ? v(mijn[i].waarde) : v }]
  },
  useRef: (begin: unknown) => onthoud(() => ({ current: begin }), []),
  useMemo: onthoud,
  useCallback: (f: unknown, deps?: unknown[]) => onthoud(() => f, deps),
  // Een context zonder provider: haar beginwaarde.
  useContext: (c: { _currentValue: unknown }) => c._currentValue,
  useEffect: (f: () => void, deps?: unknown[]) => { onthoud(() => { effecten.push(f) }, deps) },
}
const laad = (Module as any)._load
;(Module as any)._load = function (naam: string, ...rest: unknown[]) {
  const m = laad.call(this, naam, ...rest)
  return naam === 'react' ? { ...m, ...haken } : m
}
// tsx maakt van JSX gewoon React.createElement(...), zonder zelf React te laden.
;(globalThis as any).React = require('react') // eslint-disable-line @typescript-eslint/no-require-imports

const alle = (x: any): El[] => (Array.isArray(x) ? x.flatMap(alle) : x && typeof x === 'object' && x.props ? [x, ...alle(x.props.children)] : [])
const tekstVan = (x: any): string => (Array.isArray(x) ? x.map(tekstVan).join('') : typeof x === 'string' || typeof x === 'number' ? String(x) : x?.props ? tekstVan(x.props.children) : '')

export function scherm(Component: (p: any) => any, props: Record<string, unknown> = {}) {
  const mijn: any[] = []
  /** Opnieuw tekenen met de laatste stand (en wat bij het openen moet gebeuren). */
  const teken = () => {
    cellen = mijn; nr = 0; effecten = []
    const uit = alle(Component(props))
    for (const f of effecten.splice(0)) f()
    return uit
  }
  const rust = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)) }
  return {
    teken,
    rust,
    /** Alle tekst op het scherm. */
    tekst: () => teken().filter((e) => typeof e.type === 'string').map((e) => tekstVan([e.props.children].flat().filter((c: any) => typeof c === 'string' || typeof c === 'number'))).join(' '),
    knop: (naam: string) => teken().find((e) => e.type === 'button' && tekstVan(e).trim() === naam),
    klik: async (naam: string) => {
      const k = teken().find((e) => e.type === 'button' && tekstVan(e).trim() === naam)
      if (!k || k.props.disabled) throw new Error(`Geen knop ${naam} om op te klikken`)
      k.props.onClick()
      await rust()
    },
  }
}
