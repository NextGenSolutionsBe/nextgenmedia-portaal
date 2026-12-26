'use client'

import { Fragment, useEffect, useState } from 'react'
import { ChevronDown, Clock, Copy, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { PersoonFoto } from '@/components/admin/persoon-foto'
import { LaadFout } from '@/components/ui/laad-fout'
import { dagLang, duurTekst, factuurStand } from '@/lib/uitvoering/tijd'

/**
 * Het urenverslag van een factuur per uur (9 dec 2026): elke dag met wie, van tot
 * wanneer, hoe lang en wat er gedaan werd. Leest /api/admin/invoices/uren en toont
 * niets als de factuur geen uren heeft. Enkel lezen.
 */

type Regel = { id: string; datum: string; wie: string; van: string | null; tot: string | null; minuten: number; notitie: string | null; bron: 'timer' | 'hand' }
type Verslag = { invoice_id: string; project: string; uurtarief: number | null; minuten: number; regels: Regel[]; perPersoon: { wie: string; minuten: number }[] }
type Kort = { invoice_id: string; titel: string; datum: string | null; status: string; bedrag: number; nummer: string | null; minuten: number; dagen: number; project: string }

const uur = (iso: string | null) => iso ? new Date(iso).toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Brussels' }) : null
const eur = (n: number) => n.toLocaleString('nl-BE', { style: 'currency', currency: 'EUR' })
const hoofd = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
const urenGetal = (m: number) => (Math.round((m / 60) * 100) / 100).toLocaleString('nl-BE')

/** Het verslag als gewone tekst, om te kopiëren (bv. voor de klant). */
function alsTekst(v: Verslag): string {
  const regels = [`Urenverslag ${v.project}`, `Totaal: ${duurTekst(v.minuten)} (${urenGetal(v.minuten)} uur)${v.uurtarief ? ` aan ${eur(v.uurtarief)} per uur` : ''}`, '']
  for (const [dag, rs] of perDag(v.regels)) {
    regels.push(`${dagLang(dag)}: ${duurTekst(rs.reduce((s, r) => s + r.minuten, 0))}`)
    for (const r of rs) regels.push(`  - ${r.wie}${uur(r.van) && uur(r.tot) ? `, ${uur(r.van)}-${uur(r.tot)}` : ''}, ${duurTekst(r.minuten)}${r.notitie ? `: ${r.notitie.replace(/\s+/g, ' ').trim()}` : ''}`)
  }
  return regels.join('\n')
}

/** Geen recht of geen uren: leeg, dan toont het blok niets. Een storing is een fout: dan staat er Opnieuw proberen. */
async function haal<T>(vraag: string, leeg: T): Promise<T> {
  const r = await fetch(`/api/admin/invoices/uren?${vraag}`, { cache: 'no-store' })
  if (r.status >= 500) throw new Error()
  return r.ok ? r.json() : leeg
}

function perDag(regels: Regel[]): [string, Regel[]][] {
  const m = new Map<string, Regel[]>()
  for (const r of regels) m.set(r.datum, [...(m.get(r.datum) ?? []), r])
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b))
}

export function UrenVerslag({ invoiceId, zonderKop = false }: { invoiceId: string; zonderKop?: boolean }) {
  const [v, setV] = useState<Verslag | null | undefined>(undefined)
  const [mislukt, setMislukt] = useState(false)
  const [poging, setPoging] = useState(0)
  useEffect(() => {
    let weg = false
    setV(undefined); setMislukt(false)
    haal<{ verslag: Verslag | null }>(`invoice_id=${invoiceId}`, { verslag: null })
      .then((j) => { if (!weg) setV(j.verslag ?? null) })
      .catch(() => { if (!weg) setMislukt(true) })
    return () => { weg = true }
  }, [invoiceId, poging])

  if (mislukt) return <LaadFout klein tekst="Het urenverslag kon even niet geladen worden." opnieuw={() => setPoging((n) => n + 1)} />
  if (v === undefined) return zonderKop ? <div className="py-3 text-center text-gray-400"><Loader2 className="h-4 w-4 animate-spin mx-auto" /></div> : null
  if (!v) return zonderKop ? <p className="text-xs text-gray-500">Geen uren op deze factuur.</p> : null

  const kopieer = async () => {
    try { await navigator.clipboard.writeText(alsTekst(v)); toast.success('Urenverslag gekopieerd.') } catch { toast.error('Kopiëren lukte niet.') }
  }

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-3 space-y-3">
      <div className="flex items-start gap-2 flex-wrap">
        {!zonderKop && <div className="flex-1 min-w-[180px]">
          <p className="text-sm font-semibold text-gray-900 inline-flex items-center gap-1.5"><Clock className="h-4 w-4" />Urenverslag</p>
          <p className="text-xs text-gray-500">{v.project}</p>
        </div>}
        <div className={`text-sm tabular-nums ${zonderKop ? 'flex-1' : 'text-right'}`}>
          <b className="text-gray-900">{duurTekst(v.minuten)}</b>
          <span className="text-gray-500"> · {urenGetal(v.minuten)} uur{v.uurtarief ? ` × ${eur(v.uurtarief)}` : ''} · {perDag(v.regels).length} {perDag(v.regels).length === 1 ? 'dag' : 'dagen'}</span>
        </div>
        <button type="button" onClick={() => void kopieer()} className="btn-secondary !py-1 text-xs"><Copy className="h-3.5 w-3.5" />Kopieer verslag</button>
      </div>

      {v.perPersoon.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {v.perPersoon.map((p) => (
            <span key={p.wie} className="inline-flex items-center gap-1.5 rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-800"><PersoonFoto naam={p.wie} maat={16} />{p.wie}<b className="tabular-nums">{duurTekst(p.minuten)}</b></span>
          ))}
        </div>
      )}

      <div className="divide-y divide-gray-100 rounded-lg border border-gray-100">
        {perDag(v.regels).map(([dag, rs]) => (
          <div key={dag} className="px-3 py-2">
            <div className="flex items-baseline gap-2">
              <span className="text-sm font-semibold text-gray-900">{hoofd(dagLang(dag))}</span>
              <span className="ml-auto text-sm tabular-nums text-gray-900">{duurTekst(rs.reduce((s, r) => s + r.minuten, 0))}</span>
            </div>
            <ul className="mt-1 space-y-1">
              {rs.map((r) => (
                <li key={r.id} className="grid grid-cols-[auto_1fr_auto] gap-x-2 items-start text-xs">
                  <PersoonFoto naam={r.wie} maat={16} />
                  <div className="min-w-0">
                    <span className="text-gray-800">{r.wie}</span>
                    <span className="text-gray-500">{uur(r.van) && uur(r.tot) ? ` · ${uur(r.van)}–${uur(r.tot)}` : r.bron === 'hand' ? ' · met de hand' : ''}</span>
                    <p className={`whitespace-pre-line ${r.notitie ? 'text-gray-700' : 'text-gray-400 italic'}`}>{r.notitie?.trim() || 'Geen beschrijving'}</p>
                  </div>
                  <span className="tabular-nums text-gray-700">{duurTekst(r.minuten)}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  )
}

/**
 * De facturen met uren van een contract of een klant, per maand, met het verslag
 * van elke maand om open te klikken. Toont niets als er geen zijn.
 */
export function UrenFacturen({ contractId, clientId, titel = 'Uren per maand' }: { contractId?: string | null; clientId?: string | null; titel?: string }) {
  const [lijst, setLijst] = useState<Kort[] | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [mislukt, setMislukt] = useState(false)
  const [poging, setPoging] = useState(0)
  useEffect(() => {
    if (!contractId && !clientId) return
    let weg = false
    setMislukt(false)
    haal<{ facturen: Kort[] }>(contractId ? `contract_id=${contractId}` : `client_id=${clientId}`, { facturen: [] })
      .then((j) => { if (!weg) setLijst(j.facturen ?? []) })
      .catch(() => { if (!weg) setMislukt(true) })
    return () => { weg = true }
  }, [contractId, clientId, poging])

  if (mislukt) return <section className="card-base !p-4"><LaadFout klein tekst="De uren per maand konden even niet geladen worden." opnieuw={() => setPoging((n) => n + 1)} /></section>
  if (!lijst?.length) return null
  const totaal = lijst.reduce((s, f) => s + f.minuten, 0)
  const gefactureerd = lijst.filter((f) => factuurStand(f.status) === 'gefactureerd').reduce((s, f) => s + f.bedrag, 0)
  const nog = lijst.filter((f) => factuurStand(f.status) === 'te_factureren').reduce((s, f) => s + f.bedrag, 0)

  return (
    <section className="card-base !p-4 space-y-3">
      <div className="flex items-baseline gap-2 flex-wrap">
        <h3 className="text-sm font-semibold text-gray-900 inline-flex items-center gap-1.5"><Clock className="h-4 w-4" />{titel}</h3>
        <span className="text-xs text-gray-500">{duurTekst(totaal)} in totaal · gefactureerd {eur(gefactureerd)}{nog ? ` · te factureren ${eur(nog)}` : ''}</span>
      </div>
      <div className="divide-y divide-gray-100 rounded-lg border border-gray-100">
        {lijst.map((f) => {
          const isOpen = open === f.invoice_id
          const stand = factuurStand(f.status)
          return (
            <Fragment key={f.invoice_id}>
              <button type="button" onClick={() => setOpen(isOpen ? null : f.invoice_id)} aria-expanded={isOpen}
                className="w-full px-3 py-2 flex items-center gap-2 flex-wrap text-left hover:bg-gray-50">
                <ChevronDown className={`h-4 w-4 text-gray-400 transition-transform ${isOpen ? '' : '-rotate-90'}`} />
                <span className="flex-1 min-w-[160px] text-sm text-gray-900 truncate">{f.titel}{f.nummer ? <span className="text-gray-500"> · nr. {f.nummer}</span> : null}</span>
                <span className="text-xs text-gray-600 tabular-nums">{duurTekst(f.minuten)} op {f.dagen} {f.dagen === 1 ? 'dag' : 'dagen'}</span>
                <span className={`status-badge ${stand === 'gefactureerd' ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`}>{stand === 'gefactureerd' ? 'Gefactureerd' : 'Te factureren'}</span>
                <span className="w-24 text-right text-sm tabular-nums font-semibold">{eur(f.bedrag)}</span>
              </button>
              {isOpen && <div className="px-3 pb-3"><UrenVerslag invoiceId={f.invoice_id} zonderKop /></div>}
            </Fragment>
          )
        })}
      </div>
    </section>
  )
}
