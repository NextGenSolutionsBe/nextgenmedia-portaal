'use client'

/**
 * Gedeelde bouwstenen van Werkopdrachten (admin en Mijn werk): types, de API,
 * een persoon met foto en kleine labels. Zie lib/werkopdrachten/model.ts.
 */
import type { Link, Oordeel, Reactie, TaakStatus, WoStatus } from '@/lib/werkopdrachten/model'
import { laadOpNaarLink, type Voortgang } from '@/lib/grote-upload'

export type Mens = { id: string; voornaam: string; achternaam: string | null; functie: string | null; foto: string | null }
export type Taak = { id: string; fase_id: string | null; titel: string; beschrijving: string | null; status: TaakStatus; personeel_id: string | null; deadline: string | null; geschatte_min: number | null; volgorde: number; klaar_op: string | null; gemaakt_door: string | null; created_at: string }
export type Fase = { id: string; naam: string; volgorde: number; deadline: string | null; klaar_op: string | null }
export type Bestand = { id: string; taak_id: string | null; update_id?: string | null; naam: string; type: string | null; grootte: number | null; van: 'team' | 'medewerker'; door_naam: string | null; personeel_id: string | null; intern: boolean; bij_oplevering: boolean; created_at: string }
export type Uur = { id: string; taak_id: string | null; personeel_id: string; datum: string; minuten: number; wat: string; door_naam: string | null; created_at: string }
export type Gebeurtenis = { id: string; soort: string; tekst: string; van: 'team' | 'medewerker' | 'systeem'; door_naam: string | null; personeel_id: string | null; created_at: string }
export type Update = { id: string; fase_id: string | null; van: 'team' | 'medewerker'; personeel_id: string | null; door_naam: string | null; tekst: string | null; links: Link[]; feedback: 'gevraagd' | 'gegeven' | null; oordeel: Oordeel | null; reacties: Reactie[]; created_at: string; updated_at: string }
export type { Link }
export type MensOp = { personeel_id: string; status: 'aangeboden' | 'geaccepteerd' | 'geweigerd'; reden?: string | null; info: Mens | null }

export type Api = {
  basis: string
  get: <T>(qs?: string) => Promise<T>
  post: <T = { ok: true }>(body: Record<string, unknown>) => Promise<T>
}
export function maakApi(basis: '/api/admin/werkopdrachten' | '/api/team/werkopdrachten'): Api {
  return {
    basis,
    async get<T>(qs = '') {
      const r = await fetch(`${basis}${qs}`, { cache: 'no-store' })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw Object.assign(new Error((j as { error?: string }).error || 'Laden mislukt'), { status: r.status })
      return j as T
    },
    async post<T>(body: Record<string, unknown>) {
      const r = await fetch(basis, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw Object.assign(new Error((j as { error?: string }).error || 'Mislukt'), { status: r.status })
      return j as T
    },
  }
}

/**
 * Eén bestand opladen bij een werkopdracht (of bij een update): uploadlink van
 * de server, dan rechtstreeks naar de opslag (groot = hervatbaar), dan bewaren.
 * Geen limiet van de app; de globale limiet van de opslag geldt.
 */
export async function laadBestandOp(api: Api, woId: string, f: File, opties: { updateId?: string | null; onVoortgang?: (g: Voortgang) => void } = {}): Promise<void> {
  const link = await api.post<{ pad: string; token: string; bucket: string }>({ actie: 'bestand.link', id: woId, naam: f.name, grootte: f.size })
  await laadOpNaarLink({ bestand: f, bucket: link.bucket, pad: link.pad, token: link.token, onVoortgang: opties.onVoortgang })
  await api.post({ actie: 'bestand.bewaar', id: woId, pad: link.pad, naam: f.name, type: f.type, grootte: f.size, update_id: opties.updateId ?? null })
}
export const procent = (g: Voortgang | null) => (g && g.totaal ? Math.round((g.geladen / g.totaal) * 100) : 0)

export function Gezicht({ mens, maat = 28, ring }: { mens: Mens | null | undefined; maat?: number; ring?: string }) {
  const init = mens ? `${mens.voornaam[0] ?? ''}${mens.achternaam?.[0] ?? ''}`.toUpperCase() : '?'
  return (
    <span className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-gray-200 text-gray-700 font-semibold ${ring ?? ''}`} style={{ width: maat, height: maat, fontSize: maat * 0.38 }} title={mens ? `${mens.voornaam} ${mens.achternaam ?? ''}`.trim() : undefined}>
      {mens?.foto ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={mens.foto} alt="" className="h-full w-full object-cover" />
      ) : init}
    </span>
  )
}

/** Ring rond de foto: akkoord groen, wacht geel, geweigerd rood. */
export const MENS_RING: Record<MensOp['status'], string> = {
  geaccepteerd: 'ring-2 ring-green-500 ring-offset-1',
  aangeboden: 'ring-2 ring-amber-400 ring-offset-1',
  geweigerd: 'ring-2 ring-red-500 ring-offset-1 opacity-60',
}
export const MENS_LABEL: Record<MensOp['status'], string> = { geaccepteerd: 'Geaccepteerd', aangeboden: 'Wacht op antwoord', geweigerd: 'Geweigerd' }

export const datumKort = (d: string | null | undefined) => (d ? new Date(d.length === 10 ? `${d}T12:00:00Z` : d).toLocaleDateString('nl-BE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Brussels' }) : '')
export const datumUur = (d: string | null | undefined) => (d ? new Date(d).toLocaleString('nl-BE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Brussels' }) : '')
export const vandaagIso = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Brussels' })
export const grootteTekst = (b: number | null) => (!b ? '' : b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(b / 1024))} kB`)

export const PRIORITEIT: Record<string, { label: string; kleur: string }> = {
  laag: { label: 'Laag', kleur: 'bg-gray-100 text-gray-600' },
  normaal: { label: 'Normaal', kleur: 'bg-gray-100 text-gray-700' },
  hoog: { label: 'Hoog', kleur: 'bg-amber-50 text-amber-800' },
  dringend: { label: 'Dringend', kleur: 'bg-red-50 text-red-700' },
}

export function StatusLabel({ status }: { status: WoStatus }) {
  const k: Record<WoStatus, [string, string]> = {
    concept: ['Concept', 'bg-gray-100 text-gray-700'], aangeboden: ['Wacht op akkoord', 'bg-amber-50 text-amber-800'], bezig: ['Bezig', 'bg-blue-50 text-blue-800'],
    opgeleverd: ['Opgeleverd', 'bg-violet-50 text-violet-800'], afgerond: ['Afgerond', 'bg-green-50 text-green-800'], geweigerd: ['Geweigerd', 'bg-red-50 text-red-700'], geannuleerd: ['Geannuleerd', 'bg-gray-100 text-gray-500'],
  }
  return <span className={`status-badge ${k[status][1]}`}>{k[status][0]}</span>
}

export function Balk({ procent }: { procent: number }) {
  return (
    <div className="h-1.5 w-full rounded-full bg-gray-100 overflow-hidden" role="progressbar" aria-valuenow={procent} aria-valuemin={0} aria-valuemax={100}>
      <div className={`h-full rounded-full ${procent >= 100 ? 'bg-green-500' : 'bg-gray-900'}`} style={{ width: `${Math.min(100, procent)}%` }} />
    </div>
  )
}
