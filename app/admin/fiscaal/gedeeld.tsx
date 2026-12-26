'use client'

import { kleurVan, resterend, statusLabel, ondernemingKort, deadlineVanTaak, datumKort, type FiscaleTaak, type Kleur, type Instellingen } from '@/lib/fiscaal/model'

export type Data = { taken: FiscaleTaak[]; instellingen: Instellingen; personen: string[]; actueel: string[] }

export const vandaag = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
export const geld = (n: number | null | undefined) => (n == null ? '' : n.toLocaleString('nl-BE', { style: 'currency', currency: 'EUR' }))

export async function api<T>(body: Record<string, unknown>): Promise<T> {
  const r = await fetch('/api/admin/fiscaal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error ?? 'Er ging iets mis')
  return j as T
}

export const KLEUR: Record<Kleur, { chip: string; streep: string; rand: string; uitleg: string }> = {
  rood: { rand: 'border-red-500', chip: 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-200', streep: 'bg-red-500', uitleg: 'Te laat' },
  oranje: { rand: 'border-orange-500', chip: 'bg-orange-50 text-orange-700 ring-1 ring-inset ring-orange-200', streep: 'bg-orange-500', uitleg: 'Binnen zeven dagen' },
  geel: { rand: 'border-amber-400', chip: 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200', streep: 'bg-amber-400', uitleg: 'Binnen dertig dagen' },
  groen: { rand: 'border-green-500', chip: 'bg-green-50 text-green-700 ring-1 ring-inset ring-green-200', streep: 'bg-green-500', uitleg: 'Ingediend en betaald' },
  blauw: { rand: 'border-blue-500', chip: 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-200', streep: 'bg-blue-500', uitleg: 'Terugbetaling verwacht' },
  grijs: { rand: 'border-gray-300', chip: 'bg-gray-100 text-gray-500', streep: 'bg-gray-300', uitleg: 'Niet van toepassing of nog niet actief' },
  geen: { rand: 'border-gray-200', chip: 'bg-gray-100 text-gray-700', streep: 'bg-gray-200', uitleg: '' },
}

export function Legende() {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-gray-500">
      {(['rood', 'oranje', 'geel', 'groen', 'blauw', 'grijs'] as Kleur[]).map((k) => (
        <span key={k} className="inline-flex items-center gap-1.5"><span className={`h-2 w-2 rounded-full ${KLEUR[k].streep}`} />{KLEUR[k].uitleg}</span>
      ))}
    </div>
  )
}

/** Het bedrag dat bij een taak hoort: te betalen, anders terug te krijgen. */
export function bedragVan(t: FiscaleTaak): string {
  if (t.bedrag_te_betalen != null && t.bedrag_te_betalen > 0) return geld(t.bedrag_te_betalen)
  if (t.bedrag_terug != null && t.bedrag_terug > 0) return `${geld(t.bedrag_terug)} terug`
  return ''
}

export function StatusChip({ t }: { t: FiscaleTaak }) {
  const k = kleurVan(t, vandaag())
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${KLEUR[k].chip}`}>{t.actief ? statusLabel(t.status) : 'Niet actief'}</span>
}

export function Resterend({ t }: { t: FiscaleTaak }) {
  const d = deadlineVanTaak(t)
  const k = kleurVan(t, vandaag())
  if (!d) return <span className="text-xs text-gray-400">{t.deadline_te_bevestigen ? 'Deadline nog te bevestigen' : 'Geen deadline'}</span>
  const tekst = k === 'groen' || k === 'blauw' || k === 'grijs' ? datumKort(d) : resterend(d, vandaag())
  return <span className={`text-xs whitespace-nowrap ${k === 'rood' ? 'text-red-700 font-semibold' : k === 'oranje' ? 'text-orange-700 font-semibold' : 'text-gray-600'}`}>{tekst}</span>
}

export const ondKort = ondernemingKort
