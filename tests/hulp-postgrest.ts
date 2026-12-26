// Een nagebootste databank achter de echte service-role client: fetch is hier een kleine PostgREST in
// het geheugen. Zo lopen het opkuisen van vreemde tekens (lib/schone-json.ts) en de echte foutcodes mee.
// Zoals de echte: hoogstens 1000 rijen per vraag, één geweigerde rij weigert het hele pakket, en rijen
// die volgens .order() gelijk staan komen niet altijd in dezelfde volgorde terug.
/* eslint-disable @typescript-eslint/no-explicit-any */
export type Rij = Record<string, any>
/** Een antwoord zoals Postgres het geeft, of 'weg' = de databank is even niet bereikbaar. */
export type Weiger = { code: string; message: string; status?: number } | 'weg' | null

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://databank.invalid'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test'

export const db = {
  tabellen: {} as Record<string, Rij[]>,
  /** Unieke indexen, naast de sleutel van een upsert. */
  uniek: {} as Record<string, string[][]>,
  /** Krijgt elke rij die geschreven wordt (en hoeveel er in dat pakket zitten). */
  weiger: null as ((tabel: string, rij: Rij, aantal: number) => Weiger) | null,
  /** Een lezing die mislukt, per tabel. */
  leesfout: null as ((tabel: string, vraag: string) => Exclude<Weiger, 'weg'>) | null,
  /** Elke schrijfactie: tabel en aantal rijen. */
  geschreven: [] as { tabel: string; aantal: number }[],
  /** Alles wat niet naar de databank gaat (AI …). Standaard gaat er niets naar buiten. */
  buiten: null as ((url: string, init?: RequestInit) => Promise<Response>) | null,
}
export const rijen = (t: string): Rij[] => (db.tabellen[t] ??= [])
export function leegDb() { db.tabellen = {}; db.uniek = {}; db.weiger = null; db.leesfout = null; db.geschreven = []; db.buiten = null }

const leeg = (v: unknown) => v === null || v === undefined
const vergelijk = (a: any, b: any) => (typeof a === 'number' ? a - Number(b) : String(a).localeCompare(String(b)))
const kaal = (s: string) => (s.length > 1 && s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1).replace(/\\(.)/g, '$1') : s)

/** Splitst op komma's die niet tussen haakjes of aanhalingstekens staan. */
function delen(s: string): string[] {
  const uit: string[] = []
  let diep = 0, tekst = false, nu = ''
  for (const c of s) {
    if (c === '"') tekst = !tekst
    if (!tekst && c === '(') diep++
    if (!tekst && c === ')') diep--
    if (!tekst && !diep && c === ',') { uit.push(nu); nu = '' } else nu += c
  }
  return nu ? [...uit, nu] : uit
}
function filter(kol: string, expr: string): (r: Rij) => boolean {
  if (expr.startsWith('not.')) { const f = filter(kol, expr.slice(4)); return (r) => !f(r) }
  const p = expr.indexOf('.'), op = expr.slice(0, p), w = kaal(expr.slice(p + 1))
  const lijkt = () => new RegExp(`^${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')}$`, op === 'ilike' ? 'i' : '')
  if (op === 'eq') return (r) => !leeg(r[kol]) && String(r[kol]) === w
  if (op === 'neq') return (r) => !leeg(r[kol]) && String(r[kol]) !== w
  if (op === 'is') return (r) => (w === 'null' ? leeg(r[kol]) : String(r[kol]) === w)
  if (op === 'in') { const lijst = delen(w.slice(1, -1)).map(kaal); return (r) => !leeg(r[kol]) && lijst.includes(String(r[kol])) }
  if (op === 'cs') { const lijst = delen(w.slice(1, -1)).map(kaal); return (r) => Array.isArray(r[kol]) && lijst.every((x) => r[kol].includes(x)) }
  if (op === 'like' || op === 'ilike') { const re = lijkt(); return (r) => !leeg(r[kol]) && re.test(String(r[kol])) }
  if (op === 'gt') return (r) => !leeg(r[kol]) && vergelijk(r[kol], w) > 0
  if (op === 'gte') return (r) => !leeg(r[kol]) && vergelijk(r[kol], w) >= 0
  if (op === 'lt') return (r) => !leeg(r[kol]) && vergelijk(r[kol], w) < 0
  if (op === 'lte') return (r) => !leeg(r[kol]) && vergelijk(r[kol], w) <= 0
  throw new Error(`filter niet gekend: ${kol}=${expr}`)
}
/** Een voorwaarde uit .or(): `kolom.op.waarde`, of een groep `and(…)`. */
function voorwaarde(d: string): (r: Rij) => boolean {
  const groep = /^and\((.*)\)$/.exec(d)
  if (groep) { const alle = delen(groep[1]).map(voorwaarde); return (r) => alle.every((f) => f(r)) }
  return filter(d.split('.')[0], d.slice(d.indexOf('.') + 1))
}
const NIET_ALS_FILTER = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'])

/** Wat Postgres zelf weigert: een nulteken, een halve emoji of een tijdstip met een jaar van meer dan vier cijfers, waar ook in de rij. */
function vreemdTeken(v: unknown): Weiger {
  if (typeof v === 'string') {
    if (v.includes('\u0000')) return { code: '22P05', message: 'unsupported Unicode escape sequence' }
    if (/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(v)) return { code: '22P02', message: 'invalid input syntax for type json' }
    if (/^[+-]\d{6}-\d\d-\d\dT/.test(v)) return { code: '22009', message: 'time zone displacement out of range' }
    return null
  }
  if (!v || typeof v !== 'object') return null
  for (const x of Object.values(v)) { const f = vreemdTeken(x); if (f) return f }
  return null
}

const antwoord = (body: unknown, status = 200) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const fout = (f: Exclude<Weiger, 'weg' | null>, status = 400) => antwoord({ code: f.code, message: f.message, details: null, hint: null }, f.status ?? status)
let teller = 0, volg = 0

async function databank(url: URL, init: RequestInit): Promise<Response> {
  if (url.pathname.startsWith('/storage/')) return antwoord(url.pathname.includes('/list/') || init.method === 'DELETE' ? [] : { Id: 'x', Key: 'x' })
  const tabel = url.pathname.split('/').pop()!, methode = init.method ?? 'GET'
  const koppen = new Headers(init.headers), prefer = koppen.get('prefer') ?? ''
  const eisen = [...url.searchParams].filter(([k]) => !NIET_ALS_FILTER.has(k))
    .map(([k, v]) => (k === 'or' ? ((mag) => (r: Rij) => mag.some((f) => f(r)))(delen(v.slice(1, -1)).map(voorwaarde)) : filter(k, v)))
  const past = (r: Rij) => eisen.every((e) => e(r))
  let geraakt: Rij[] = []

  if (methode === 'HEAD') {
    const f = db.leesfout?.(tabel, decodeURIComponent(url.search))
    return f ? fout(f, 500) : new Response(null, { status: 200, headers: { 'content-range': `*/${rijen(tabel).filter(past).length}` } })
  }
  if (methode === 'GET') {
    const f = db.leesfout?.(tabel, decodeURIComponent(url.search))
    if (f) return fout(f, 500)
    // Zoals Postgres: wat gelijk staat, heeft geen vaste volgorde. Hier wisselt ze bij elke vraag.
    const alle = rijen(tabel).filter(past)
    geraakt = ++teller % 2 || !url.searchParams.get('order') ? alle : [...alle].reverse()
    for (const o of (url.searchParams.get('order') ?? '').split(',').filter(Boolean).reverse()) {
      const [kol, richting] = o.split('.')
      geraakt = [...geraakt].sort((a, b) => vergelijk(a[kol] ?? '', b[kol] ?? '') * (richting === 'desc' ? -1 : 1))
    }
    const van = Number(url.searchParams.get('offset') ?? 0)
    geraakt = geraakt.slice(van, van + Math.min(1000, Number(url.searchParams.get('limit') ?? 1000)))
  } else if (methode === 'DELETE') {
    geraakt = rijen(tabel).filter(past)
    db.tabellen[tabel] = rijen(tabel).filter((r) => !geraakt.includes(r))
  } else {
    const gelezen = JSON.parse(String(init.body)), lijst: Rij[] = Array.isArray(gelezen) ? gelezen : [gelezen]
    db.geschreven.push({ tabel, aantal: lijst.length })
    for (const r of lijst) {
      const f = vreemdTeken(r) ?? db.weiger?.(tabel, r, lijst.length)
      if (f === 'weg') throw new TypeError('fetch failed')
      if (f) return fout(f)
    }
    if (methode === 'PATCH') {
      geraakt = rijen(tabel).filter(past)
      for (const r of geraakt) Object.assign(r, lijst[0])
    } else {
      const sleutel = url.searchParams.get('on_conflict')?.split(',')
      for (const r of lijst) {
        const al = sleutel && rijen(tabel).find((x) => sleutel.every((k) => x[k] === r[k]))
        if (al) { if (prefer.includes('merge-duplicates')) { Object.assign(al, r); geraakt.push(al) } continue }
        if ((db.uniek[tabel] ?? []).some((u) => rijen(tabel).some((x) => u.every((k) => !leeg(x[k]) && x[k] === r[k])))) {
          return antwoord({ code: '23505', message: 'duplicate key value violates unique constraint' }, 409)
        }
        const nieuw = { id: `id-${++volg}`, created_at: new Date().toISOString(), ...r }
        rijen(tabel).push(nieuw)
        geraakt.push(nieuw)
      }
    }
    if (!prefer.includes('return=representation')) return antwoord(null, methode === 'POST' ? 201 : 204)
  }
  return koppen.get('accept')?.includes('vnd.pgrst.object') ? antwoord(geraakt[0] ?? null, geraakt[0] ? 200 : 406) : antwoord(geraakt)
}

globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = new URL(String(input instanceof Request ? input.url : input))
  if (url.host === 'databank.invalid') return databank(url, init)
  if (db.buiten) return db.buiten(url.href, init)
  throw new Error(`Geen verzoek naar buiten in deze test: ${url.host}`)
}) as typeof fetch

/** Een AI die, zoals elke strenge JSON-lezer, een vraag met een half teken (afgekapt midden in een emoji) weigert. */
export const strengeAi = (antwoord: (init?: RequestInit) => Response) => async (_url: string, init?: RequestInit): Promise<Response> =>
  /\\ud[89a-f][0-9a-f]{2}/i.test(String(init?.body))
    ? new Response(JSON.stringify({ error: { message: 'The request body is not valid JSON' } }), { status: 400 })
    : antwoord(init)
