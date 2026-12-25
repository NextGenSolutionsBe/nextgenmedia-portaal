// Boven op hulp-postgrest: laat precies één soort vraag mislukken (lezen, tellen, toevoegen, wijzigen of
// wissen, per tabel en op wat erin staat) en beantwoordt ook tellingen (HEAD). Daarnaast een korte manier om
// modules te vervangen die enkel in Next werken. Importeer dit bestand als eerste.
/* eslint-disable @typescript-eslint/no-explicit-any */
import Module from 'module'
import { leegDb } from './hulp-postgrest'

export { db, rijen, type Rij } from './hulp-postgrest'

export type Vraag = { soort: 'lees' | 'tel' | 'nieuw' | 'wijzig' | 'weg'; tabel: string; zoek: string; rij: any }
/** `bij` = welke vraag mislukt; `gedaan` = elke schrijfactie die wel lukte ("tabel.soort"). */
export const hapering = { bij: null as ((v: Vraag) => boolean) | null, gedaan: [] as string[] }
export const STORING = 'canceling statement due to statement timeout'

/** Enkel de eerste vraag die past mislukt, daarna werkt alles weer. */
export const eenKeer = (past: (v: Vraag) => boolean) => { let n = 0; return (v: Vraag) => past(v) && n++ === 0 }
export function opnieuw() { leegDb(); hapering.bij = null; hapering.gedaan = [] }

const SOORT: Record<string, Vraag['soort']> = { GET: 'lees', HEAD: 'tel', POST: 'nieuw', PATCH: 'wijzig', DELETE: 'weg' }
const verder = globalThis.fetch
globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = new URL(String(input instanceof Request ? input.url : input))
  if (url.host !== 'databank.invalid') return verder(input, init)
  const soort = SOORT[init.method ?? 'GET'], tabel = url.pathname.split('/').pop()!
  const v: Vraag = { soort, tabel, zoek: decodeURIComponent(url.search), rij: init.body ? JSON.parse(String(init.body)) : null }
  if (hapering.bij?.(v)) {
    const fout = JSON.stringify({ code: '57014', message: STORING, details: null, hint: null })
    return new Response(soort === 'tel' ? null : fout, { status: 500, headers: { 'content-type': 'application/json' } })
  }
  if (soort !== 'lees' && soort !== 'tel') hapering.gedaan.push(`${tabel}.${soort}`)
  if (soort !== 'tel') return verder(input, init)
  const n = ((await (await verder(input, { ...init, method: 'GET' })).json()) as unknown[]).length
  return new Response(null, { status: 200, headers: { 'content-range': `*/${n}` } })
}) as typeof fetch

/** Vervangt modules op hun naam zoals ze geïmporteerd worden; de rest laadt gewoon. */
export function vervang(nep: Record<string, unknown>) {
  const M = Module as any, vorige = M._load
  M._load = function (naam: string, ...rest: unknown[]) {
    if (naam in nep) return nep[naam]
    if (naam === 'server-only') return {}
    const echt = vorige.call(this, naam, ...rest)
    // In een route onthoudt React niets; in Node bestaat cache() niet.
    return naam === 'react' ? { ...echt, cache: (f: unknown) => f } : echt
  }
}
