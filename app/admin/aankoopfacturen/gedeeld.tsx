'use client'

import { Fragment, type ReactNode } from 'react'
import { ENTITEITEN, vervalLabel, mapNaam, type AankoopFactuur, type AankoopStatus, type ClearfactsInstellingen, type Entiteit, type EntiteitFilter, type Portaal, type PortaalStand } from '@/lib/aankoopfacturen/model'
import type { Regimes } from '@/lib/aankoopfacturen/beroepskosten'

// Gedeeld door de lijst, het detailvenster en de instellingen van Aankoopfacturen.

export type MailboxStand = { adres: string; gekoppeld: boolean; laatst_gelezen_op: string | null; fout: string | null; mappen?: { naam: string; fout: string | null }[]; gevoelig?: boolean; koppelen?: string | null }
export type Overgeslagen = { id: string; mailbox: string; map: string | null; van_email: string | null; van_naam: string | null; onderwerp: string | null; bestandsnaam: string; ontvangen_op: string | null; reden: string }
export type GmailStand = { adres: string; laatst_gelezen_op: string | null; fout: string | null; gekoppeld_op: string | null }
export type PortaalMetStand = Portaal & { stand: PortaalStand }
export type Data = {
  facturen: AankoopFactuur[]
  tellers: Record<AankoopStatus, number>
  perEntiteit: Record<EntiteitFilter, number>
  mailboxen: MailboxStand[]
  gmails: GmailStand[]
  portalen: PortaalMetStand[]
  regimes: Regimes
  clearfacts: ClearfactsInstellingen
  overgeslagen: number
}
export type Melding = { tekst: string; terug?: () => void; fout?: boolean }

export const API = '/api/admin/aankoopfacturen'

export const datum = (iso: string | null) => (iso ? new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Brussels' }) : null)
export const uur = (iso: string | null) => (iso ? new Date(iso).toLocaleString('nl-BE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Brussels' }) : null)
export const kloktijd = (iso: string | null) => {
  if (!iso) return null
  const d = new Date(iso)
  const dag = (x: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Brussels' }).format(x)
  const tijd = d.toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Brussels' })
  return dag(d) === dag(new Date()) ? `om ${tijd}` : `op ${uur(iso)}`
}
export const vandaag = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Brussels', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())

export const TOON: Record<string, string> = {
  rood: 'bg-red-50 text-red-700 border-red-200',
  geel: 'bg-amber-50 text-amber-800 border-amber-200',
  grijs: 'bg-gray-50 text-gray-600 border-gray-200',
  groen: 'bg-emerald-50 text-emerald-700 border-emerald-200',
}

export async function post<T = Record<string, unknown>>(body: Record<string, unknown>): Promise<T> {
  const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => null)
  if (!r.ok) throw new Error(j?.error ?? 'Niet gelukt.')
  return j as T
}

/** Naam van de factuur in een melding: "Artlist F-123". */
export const naamVan = (f: AankoopFactuur) => `${f.leverancier ?? f.van_naam ?? f.bestandsnaam}${f.factuurnummer ? ` ${f.factuurnummer}` : ''}`
/** Titel op de kaart: de leverancier, anders de afzender of de bestandsnaam. */
export const titelVan = (f: AankoopFactuur) => f.leverancier ?? f.van_naam ?? f.van_email ?? f.bestandsnaam
/** Waar de factuur vandaan kwam: "info@nextgenmedia.be", "invoices@… (Spam)" of "opgeladen door Bram". */
export const herkomstVan = (f: AankoopFactuur) => (f.mailbox === 'opgeladen' ? `opgeladen${f.opgeladen_door ? ` door ${f.opgeladen_door}` : ''}` : `${f.mailbox}${f.map ? ` (${mapNaam(f.map)})` : ''}`)
export const kortBedrijf = (e: Entiteit | null) => ENTITEITEN.find((x) => x.key === e)?.kort ?? null
export const bronBedrijf = (f: AankoopFactuur) => (f.entiteit_bron === 'btw' ? `Volgens het btw-nummer op de factuur${f.klant_btw ? ` (${f.klant_btw})` : ''}`
  : f.entiteit_bron === 'naam' ? `Volgens de naam op de factuur${f.klant_naam ? ` (${f.klant_naam})` : ''}`
  : f.entiteit_bron === 'hand' ? 'Zelf gekozen' : 'Op de factuur staat geen btw-nummer van ons')

export function VervalBadge({ f, dag }: { f: AankoopFactuur; dag: string }) {
  if (f.status !== 'te_verwerken') return null
  const v = vervalLabel(f.vervaldatum, dag, f.al_betaald, f.factuurdatum)
  if (!v) return null
  return <span className={`text-[11px] font-medium rounded-full border px-2 py-0.5 whitespace-nowrap ${TOON[v.toon]}`}>{v.tekst}</span>
}

/** BV of eenmanszaak kiezen, als twee knoppen naast elkaar. Niets gekozen = geel. */
export function BedrijfKeuze({ waarde, onKies, bezig, groot }: { waarde: Entiteit | null; onKies: (e: Entiteit) => void; bezig?: boolean; groot?: boolean }) {
  return (
    <div role="radiogroup" aria-label="Voor welk bedrijf" className={`inline-flex rounded-full border p-0.5 ${waarde ? 'border-black/[0.12] bg-white' : 'border-amber-300 bg-amber-50'}`}>
      {ENTITEITEN.map((e) => {
        const aan = waarde === e.key
        return (
          <button key={e.key} type="button" role="radio" aria-checked={aan} disabled={bezig} onClick={(ev) => { ev.stopPropagation(); if (!aan) onKies(e.key) }}
            className={`rounded-full font-medium transition-colors disabled:opacity-60 ${groot ? 'px-3.5 py-1.5 text-sm' : 'px-2.5 py-1 text-xs'} ${aan ? 'bg-gray-900 text-white' : 'text-gray-700 hover:bg-black/[0.05]'}`}>
            {groot ? e.label : e.kort}
          </button>
        )
      })}
    </div>
  )
}

/** Tekst met klikbare links (een foutmelding van Google bevat er soms een). */
export function MetLinks({ tekst }: { tekst: string }): ReactNode {
  const delen = tekst.split(/(https:\/\/[^\s)]+)/g)
  return (
    <>
      {delen.map((d, i) => (/^https:\/\//.test(d)
        ? <a key={i} href={d} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 break-all">{d.replace(/^https:\/\//, '').slice(0, 60)}{d.length > 68 ? '…' : ''}</a>
        : <Fragment key={i}>{d}</Fragment>))}
    </>
  )
}

/** Een bolletje voor de stand van een bron: groen in orde, rood fout, grijs nog niet. */
export function Bol({ toon }: { toon: 'groen' | 'rood' | 'grijs' | 'geel' }) {
  const kleur = toon === 'groen' ? 'bg-emerald-500' : toon === 'rood' ? 'bg-red-500' : toon === 'geel' ? 'bg-amber-400' : 'bg-gray-300'
  return <span className={`inline-block h-2 w-2 rounded-full shrink-0 ${kleur}`} aria-hidden />
}
