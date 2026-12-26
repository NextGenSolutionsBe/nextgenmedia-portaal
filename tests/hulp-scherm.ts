// Een scherm openen zonder browser: voert de echte componenten uit met hun state en effecten, zodat een test
// kan typen (toets per toets), klikken en lezen wat er staat. Moet als EERSTE geïmporteerd worden.
/* eslint-disable @typescript-eslint/no-explicit-any */
import assert from 'node:assert/strict'
import Module from 'node:module'
import * as React from 'react'

type Veld = { type: string; props: Record<string, any>; tekst: string; tot: number }
type Vraag = { url: string; body: any }

/** Wat de schermen deden: meldingen, bezochte pagina's en vragen naar de server. */
export const meldingen: string[] = []
export const paden: string[] = []
export const vragen: Vraag[] = []
/** Het antwoord van de server; een Error is een weigering (400 met die tekst), een Promise komt pas later binnen. */
export const server: { antwoord: (v: Vraag) => unknown; zoek: string } = { antwoord: () => ({}), zoek: '' }

const leeg = () => null
export const nep: Record<string, unknown> = {
  sonner: { toast: { success: (t: string) => meldingen.push(t), error: (t: string) => meldingen.push(`fout: ${t}`) } },
  'next/navigation': { useRouter: () => ({ push: (p: string) => paden.push(p), replace: (p: string) => paden.push(p), refresh: () => {} }), useSearchParams: () => new URLSearchParams(server.zoek) },
  'next/link': { __esModule: true, default: (p: object) => React.createElement('a', p) },
  'lucide-react': new Proxy({}, { get: () => leeg }),
  '@/components/admin/naar-body': { NaarBody: (p: { children: unknown }) => p.children },
  '@/components/admin/dicteer-knop': { DicteerKnop: leeg },
}
const M = Module as unknown as { _load: (req: string, ...rest: unknown[]) => unknown }
const origineel = M._load
M._load = function (req: string, ...rest: unknown[]) { return req in nep ? nep[req] : origineel.call(this, req, ...rest) }
Object.assign(globalThis, {
  React,
  fetch: async (url: string, init?: { body?: string }) => {
    const v = { url, body: init?.body ? JSON.parse(init.body) : null }
    vragen.push(v)
    const a = await server.antwoord(v)
    return a instanceof Error ? Response.json({ error: a.message }, { status: 400 }) : Response.json(a)
  },
})

const intern = (React as any).__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentDispatcher
const anders = (a?: unknown[], b?: unknown[]) => !a || !b || a.length !== b.length || a.some((x, i) => !Object.is(x, b[i]))

export async function open(element: React.ReactElement) {
  /** De haken (useState, useRef …) per component, op zijn plaats in het scherm. */
  const cellen = new Map<string, any[]>()
  let velden: Veld[] = [], gezien = new Set<string>(), effecten: (() => void)[] = []
  let nu: { cel: any[]; i: number } = { cel: [], i: 0 }, vuil = true
  const haak = (maak: () => any) => (nu.cel[nu.i++] ??= maak())
  const useMemo = (f: () => unknown, d?: unknown[]) => { const c = haak(() => ({})); if (anders(c.d, d)) { c.v = f(); c.d = d } return c.v }
  const useEffect = (f: () => unknown, d?: unknown[]) => { const c = haak(() => ({})); if (anders(c.d, d)) { c.d = d; effecten.push(() => { c.weg?.(); c.weg = f() }) } }
  const haken = {
    useState: (begin: unknown) => {
      const c = haak(() => { const c: any = { v: typeof begin === 'function' ? begin() : begin }; c.zet = (n: unknown) => { const v = typeof n === 'function' ? n(c.v) : n; if (!Object.is(v, c.v)) { c.v = v; vuil = true } }; return c })
      return [c.v, c.zet]
    },
    useRef: (v: unknown) => haak(() => ({ current: v })),
    useCallback: (f: unknown, d?: unknown[]) => useMemo(() => f, d),
    useMemo, useEffect, useLayoutEffect: useEffect,
    // Een context zonder provider: haar beginwaarde.
    useContext: (c: { _currentValue: unknown }) => c._currentValue,
    useTransition: () => [false, (f: () => void) => f()],
  }

  const loop = (k: any, pad: string, uit: Veld[]): string => {
    if (k === null || k === undefined || typeof k === 'boolean') return ''
    if (typeof k !== 'object') return String(k)
    if (Array.isArray(k)) return k.map((x, i) => loop(x, `${pad}/${x?.key ?? i}`, uit)).join('')
    if (typeof k.type === 'string') {
      const veld: Veld = { type: k.type, props: k.props, tekst: '', tot: 0 }
      uit.push(veld)
      veld.tekst = loop(k.props.children, `${pad}/${k.type}`, uit)
      veld.tot = uit.length
      return veld.tekst
    }
    if (typeof k.type !== 'function') return loop(k.props.children, pad, uit) // Fragment
    const plek = `${pad}/${k.type.name}${k.key === null || k.key === undefined ? '' : `#${k.key}`}`, vorig = nu
    if (!cellen.has(plek)) cellen.set(plek, [])
    gezien.add(plek)
    nu = { cel: cellen.get(plek)!, i: 0 }
    const inhoud = k.type(k.props)
    nu = vorig
    return loop(inhoud, plek, uit)
  }
  /** Hertekenen tot er niets meer verandert, met de antwoorden van de server erbij. */
  const rust = async () => {
    for (let stil = 0; stil < 5; stil++) {
      for (let n = 0; vuil; n++) {
        assert.ok(n < 50, 'het scherm blijft zichzelf hertekenen')
        vuil = false; stil = 0; gezien = new Set(); effecten = []
        const uit: Veld[] = [], vorig = intern.current
        intern.current = haken
        try { loop(element, '', uit) } finally { intern.current = vorig }
        velden = uit
        // Wat niet meer op het scherm staat, verliest zijn state (en dus wat er getypt stond).
        for (const [plek, cel] of cellen) if (!gezien.has(plek)) { cel.forEach((c) => c?.weg?.()); cellen.delete(plek) }
        for (const e of effecten) e()
      }
      await new Promise((r) => setImmediate(r))
    }
  }

  const isInvoer = (v: Veld) => ['input', 'textarea', 'select'].includes(v.type) && v.props.type !== 'checkbox'
  /** Een invoerveld op zijn naam: aria-label, plaatshouder of het label dat erboven staat. */
  const invoer = (naam: string): Veld => {
    const label = velden.findIndex((x) => x.type === 'label' && x.tekst.startsWith(naam))
    const v = velden.find((x) => isInvoer(x) && (x.props['aria-label'] === naam || x.props.placeholder === naam))
      ?? (label >= 0 ? velden.slice(label).find(isInvoer) : undefined)
    assert.ok(v, `het veld "${naam}" staat niet op het scherm`)
    return v
  }
  const wijzig = async (naam: string, value: string) => { await invoer(naam).props.onChange({ target: { value } }); await rust() }
  /** Toets per toets achter wat er staat, en dan uit het veld. */
  const toetsen = async (naam: string, tekst: string) => {
    for (const toets of tekst) await wijzig(naam, invoer(naam).props.value + toets)
    const getypt = String(invoer(naam).props.value)
    await invoer(naam).props.onBlur?.({ target: { value: getypt } })
    await rust()
    return getypt
  }
  /** Het formulier rond een veld of knop. */
  const formulier = (v: Veld) => { const i = velden.indexOf(v); return velden.findLast((x, j) => x.type === 'form' && j < i && x.tot > i) }
  await rust()
  return {
    /** Een antwoord dat later binnenkwam op het scherm laten komen. */
    rust,
    /** Alles wat er te lezen staat. */
    tekst: () => velden[0]?.tekst ?? '',
    waarde: (naam: string) => String(invoer(naam).props.value ?? ''),
    knoppen: () => velden.filter((x) => x.type === 'button').map((x) => x.tekst || x.props['aria-label']),
    /** Alles op het scherm met zijn gegevens, bv. een rij van een tabel of een vinkje. */
    velden: () => velden,
    /** Het veld selecteren en er toets per toets over typen; '' = leegmaken. */
    typ: async (naam: string, tekst: string) => {
      invoer(naam).props.onFocus?.({})
      await wijzig(naam, tekst.slice(0, 1))
      return toetsen(naam, tekst.slice(1))
    },
    /** Achter wat er al staat typen (bv. een ingevulde 0), zonder het te selecteren. */
    typErachter: async (naam: string, tekst: string) => {
      invoer(naam).props.onFocus?.({})
      return toetsen(naam, tekst)
    },
    /** Enter in een veld: wat het veld daar zelf mee doet, anders het formulier eromheen. */
    enter: async (naam: string) => {
      const v = invoer(naam), e = { key: 'Enter', preventDefault() {}, stopPropagation() {} }
      if (v.props.onKeyDown) v.props.onKeyDown(e)
      else formulier(v)?.props.onSubmit(e)
      await rust()
    },
    klik: async (naam: string) => {
      const vind = (past: (x: Veld) => boolean) => velden.findIndex((x) => x.type === 'button' && past(x))
      const precies = vind((x) => x.tekst === naam || x.props['aria-label'] === naam)
      const i = precies >= 0 ? precies : vind((x) => x.tekst.startsWith(naam))
      assert.ok(i >= 0, `de knop "${naam}" staat niet op het scherm`)
      const { props } = velden[i], e = { preventDefault() {}, stopPropagation() {} }
      assert.ok(!props.disabled, `de knop "${naam}" staat uit`)
      if (props.type === 'submit') formulier(velden[i])?.props.onSubmit(e)
      else props.onClick(e)
      await rust()
    },
  }
}
