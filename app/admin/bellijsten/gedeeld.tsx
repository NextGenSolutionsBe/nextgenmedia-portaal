'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { AlertTriangle, Loader2, Phone } from 'lucide-react'
import { Modal } from '@/app/admin/materiaal/dialogen'
import { NaarBody } from '@/components/admin/naar-body'
import {
  statusVan, terugbelLabel, telefoonNummers, REDEN_LABEL, bedrijfNaam,
  type BelLead, type Dubbel, type BelLijst,
} from '@/lib/bellijsten/model'
import { cn } from '@/lib/utils'

export type Lead = BelLead & { dubbels: Dubbel[] }
export type Lijst = BelLijst & { tellingen?: { leads: number; teBellen: number; nuTeBellen: number; terugbellen: number; afspraak: number; prullenmand: number; gebeld: number; archief?: number } }
export type Rechten = { toevoegen: boolean; aanpassen: boolean; verwijderen?: boolean; agenda?: boolean }
/** De takenlijst van elk bedrijf in de agenda (kleur van de afspraak). */
export type AgendaLijsten = { nextgenmedia: string | null; nextgensolutions: string | null }

export class ApiFout extends Error {
  constructor(message: string, public status: number) { super(message) }
}

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { cache: 'no-store', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new ApiFout(j.error || 'Er ging iets mis.', r.status)
  return j as T
}

export const post = <T,>(body: Record<string, unknown>) => api<T>('/api/admin/bellijsten', { method: 'POST', body: JSON.stringify(body) })

export const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-900 focus-visible:ring-offset-1'

/**
 * Het oranje driehoekje: mogelijke dubbel. Blokkeert nooit iets. Klikken =
 * controleren: zien waarom, en (met `lead`) Geen duplicaat of Wel een duplicaat.
 */
export function DubbelDriehoek({ dubbels, groot = false, lead, onVeranderd }: { dubbels: Dubbel[]; groot?: boolean; lead?: Lead; onVeranderd?: () => void }) {
  const [open, setOpen] = useState(false)
  if (!dubbels.length) return null
  const titel = dubbels.map((d) => `${d.tekst} (${REDEN_LABEL[d.reden]})`).join('\n')
  return (
    <>
      <button type="button" title={`Mogelijke duplicaat:\n${titel}`} aria-label={`Mogelijke duplicaat, controleren: ${titel}`}
        onClick={(e) => { e.stopPropagation(); setOpen(true) }}
        className={cn('inline-flex items-center justify-center rounded-md text-amber-500 hover:bg-amber-50', groot ? 'h-8 w-8' : 'h-6 w-6', focusRing)}>
        <AlertTriangle className={groot ? 'h-5 w-5' : 'h-4 w-4'} fill="currentColor" stroke="white" strokeWidth={1.5} />
      </button>
      {open && <DubbelControle dubbels={dubbels} lead={lead} onSluit={() => setOpen(false)} onVeranderd={onVeranderd} />}
    </>
  )
}

/** Controleren: waarom het een mogelijke duplicaat is, en beslissen. */
export function DubbelControle({ dubbels, lead, onSluit, onVeranderd }: { dubbels: Dubbel[]; lead?: Lead; onSluit: () => void; onVeranderd?: () => void }) {
  const [bezig, setBezig] = useState<'geen' | 'wel' | null>(null)
  const refs = dubbels.map((d) => d.ref).filter((r): r is string => !!r)
  const beslis = async (soort: 'geen' | 'wel') => {
    if (!lead) return
    setBezig(soort)
    try {
      if (soort === 'geen') {
        await post({ actie: 'dubbel.geen', id: lead.id, refs })
        toast.success(`${lead.naam}: geen duplicaat.`)
      } else {
        await post({ actie: 'dubbel.wel', id: lead.id })
        toast.success(`${lead.naam} is uit de lijst gehaald.`, {
          action: { label: 'Ongedaan maken', onClick: () => { post({ actie: 'herstel', id: lead.id }).then(() => onVeranderd?.()).catch(() => toast.error('Terugzetten lukte niet.')) } },
        })
      }
      onSluit(); onVeranderd?.()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren lukte niet.') }
    setBezig(null)
  }
  return (
    <NaarBody>
      <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onSluit() } }}>
        <Modal titel={<span className="inline-flex items-center gap-2"><AlertTriangle className="h-4 w-4 text-amber-500" fill="currentColor" stroke="white" strokeWidth={1.5} />Mogelijke duplicaat</span>}
          sub={lead?.naam} onSluit={onSluit}
          voet={lead ? <>
            <button type="button" disabled={!!bezig || !refs.length} onClick={() => beslis('geen')} className="btn-secondary">{bezig === 'geen' && <Loader2 className="h-4 w-4 animate-spin" />}Geen duplicaat</button>
            <button type="button" disabled={!!bezig} onClick={() => beslis('wel')} className="btn-primary">{bezig === 'wel' && <Loader2 className="h-4 w-4 animate-spin" />}Wel een duplicaat</button>
          </> : undefined}>
          <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3"><DubbelLijst dubbels={dubbels} /></div>
          {lead && <p className="text-xs text-gray-500">Wel een duplicaat: deze lead gaat uit de lijst, de andere blijft staan. Geen duplicaat: het driehoekje verdwijnt.</p>}
        </Modal>
      </div>
    </NaarBody>
  )
}

export function DubbelLijst({ dubbels }: { dubbels: Dubbel[] }) {
  return (
    <ul className="space-y-1">
      {dubbels.map((d, i) => (
        <li key={i} className="text-sm text-gray-800 leading-snug">{d.tekst} <span className="text-gray-500 text-xs">· {REDEN_LABEL[d.reden]}</span></li>
      ))}
    </ul>
  )
}

const STATUS_STIJL: Record<string, string> = {
  te_bellen: 'bg-gray-100 text-gray-700',
  terugbellen: 'bg-blue-50 text-blue-800',
  afspraak: 'bg-green-50 text-green-800',
  geen_interesse: 'bg-red-50 text-red-700',
}

/** Waar de lead staat: te bellen (met hoe vaak gebeld), terugbellen (wanneer), afspraak, geen interesse. */
export function StandChip({ lead, vandaag }: { lead: Lead; vandaag: string }) {
  const s = statusVan(lead)
  if (s === 'terugbellen') {
    const l = terugbelLabel(lead.opvolgen_op, lead.opvolgen_uur, vandaag)
    return <span className={cn('status-badge', l?.toon === 'laat' ? 'bg-red-50 text-red-700' : l?.toon === 'vandaag' ? 'bg-amber-50 text-amber-800' : STATUS_STIJL.terugbellen)}>{l?.tekst ?? 'Terugbellen'}</span>
  }
  if (s === 'afspraak') return <span className={cn('status-badge', STATUS_STIJL.afspraak)}>{lead.afspraak_op ? `Afspraak · ${korteDatum(lead.afspraak_op)}` : 'In de Pipeline'}</span>
  if (s === 'geen_interesse') return <span className={cn('status-badge', STATUS_STIJL.geen_interesse)}>Geen interesse</span>
  return (
    <span className={cn('status-badge', STATUS_STIJL.te_bellen)}>
      {lead.gebeld_aantal > 0 ? `${lead.gebeld_aantal}× niet opgenomen` : 'Nog niet gebeld'}
    </span>
  )
}

export const korteDatum = (ts: string) => new Date(ts).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', timeZone: 'Europe/Brussels' }).replace('.', '')
export const datumUur = (ts: string) => new Date(ts).toLocaleString('nl-BE', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Brussels' }).replace('.', '')

/** De nummers als belknoppen (tel:-link: op de computer belt dat via de gekoppelde gsm). */
export function BelLinks({ telefoon, groot = false, onBel }: { telefoon: string | null; groot?: boolean; onBel?: () => void }) {
  const nummers = telefoonNummers(telefoon)
  if (!nummers.length) return telefoon ? <span className="text-sm text-gray-700">{telefoon}</span> : <span className="text-sm text-gray-400">Geen nummer</span>
  return (
    <span className={cn('flex', groot ? 'flex-col sm:flex-row sm:flex-wrap gap-2' : 'flex-wrap gap-1')}>
      {nummers.map((n) => (
        <a key={n.tel} href={`tel:${n.tel}`} onClick={(e) => { e.stopPropagation(); onBel?.() }}
          className={cn(groot ? 'btn-primary w-full sm:w-auto justify-center text-lg sm:text-base px-5 py-4 sm:py-2.5 tabular-nums' : 'inline-flex items-center gap-1 text-sm text-gray-900 underline-offset-2 hover:underline whitespace-nowrap', focusRing)}>
          <Phone className={groot ? 'h-5 w-5 sm:h-4 sm:w-4' : 'h-3.5 w-3.5 text-gray-500'} />{n.weergave}
        </a>
      ))}
    </span>
  )
}

export const bedrijfLabel = (b: string | null | undefined) => bedrijfNaam(b)

export const hostVan = (url: string | null) => {
  if (!url) return null
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return url }
}
