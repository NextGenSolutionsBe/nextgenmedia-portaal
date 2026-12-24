'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { ExternalLink, Loader2, Pencil, Plus, Trash2, X } from 'lucide-react'
import { GetalInvoer } from '@/components/ui/getal-invoer'
import { BTW_KEUZES, VIA_LABEL, sorteerFacturen, type PlanFactuur } from '@/lib/financieel/planning/detail'
import { periodeNaam, type Ctx } from './opbouw'
import { Kaart, e0, e2, datumKort, maandLabel } from './gedeeld'

const BADGE: Record<PlanFactuur['via'], string> = {
  peppol: 'bg-green-100 text-green-800',
  app: 'bg-green-100 text-green-800',
  open: 'bg-gray-100 text-gray-600',
  hand: 'bg-blue-100 text-blue-800',
}

/** Eén factuur in een lijst: klant, wat, nummer, waar ze vandaan komt en het bedrag. */
export function FactuurRegel({ c, f, rechts }: { c: Ctx; f: PlanFactuur; rechts?: React.ReactNode }) {
  const klant = f.klant || c.data.klanten[f.client_id ?? ''] || 'Zonder klant'
  return (
    <div className="flex items-start gap-3 py-2 text-sm">
      <div className="w-16 shrink-0 text-xs text-gray-500 tabular-nums pt-0.5">{f.datum ? datumKort(f.datum) : maandLabel(f.maand)}</div>
      <div className="min-w-0 flex-1">
        <div className="font-medium truncate">{klant}</div>
        <div className="text-xs text-gray-500 truncate">
          {f.omschrijving || (f.bron === 'recurring' ? 'Maand van een reeks' : 'Factuur')}{f.nummer ? ` · ${f.nummer}` : ''}{f.bron === 'recurring' ? ' · maandreeks' : ''}
        </div>
      </div>
      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${BADGE[f.via]}`}>{VIA_LABEL[f.via]}</span>
      <div className="text-right shrink-0">
        <div className="tabular-nums font-semibold">{e2(f.bedrag)}</div>
        {f.btw ? <div className="text-[11px] text-gray-400 tabular-nums">+ {e2(f.btw)} btw</div> : null}
      </div>
      {rechts ?? (f.bron !== 'hand' && (
        <Link href={f.bron === 'invoice' ? `/admin/invoices?factuur=${f.id}` : `/admin/invoices?maand=${f.maand}`} className="shrink-0 text-gray-400 hover:text-gray-900 mt-0.5" aria-label="Openen in Facturen"><ExternalLink className="h-4 w-4" /></Link>
      ))}
    </div>
  )
}

type Invoer = { factuurnummer: string; factuurdatum: string; klant: string; omschrijving: string; bedrag_excl: number | null; btw_pct: number }
const LEEG: Invoer = { factuurnummer: '', factuurdatum: '', klant: '', omschrijving: '', bedrag_excl: null, btw_pct: 21 }

async function post(body: Record<string, unknown>) {
  const r = await fetch('/api/admin/financiele-planning', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || 'Dat lukte niet.')
  return j
}

function Formulier({ id, begin, klanten, onKlaar }: { id: string | null; begin: Invoer; klanten: string[]; onKlaar: () => void }) {
  const router = useRouter()
  const [v, setV] = useState<Invoer>(begin)
  const [bezig, setBezig] = useState(false)
  const zet = <K extends keyof Invoer>(k: K, w: Invoer[K]) => setV((x) => ({ ...x, [k]: w }))
  const btw = Math.round((v.bedrag_excl ?? 0) * v.btw_pct) / 100

  const bewaar = async (e: React.FormEvent) => {
    e.preventDefault()
    setBezig(true)
    try {
      await post({ actie: 'factuur.bewaar', id, factuur: v })
      toast.success(id ? 'Aangepast.' : `${v.factuurnummer} staat erin.`)
      router.refresh()
      if (id) onKlaar()
      else setV((x) => ({ ...LEEG, factuurdatum: x.factuurdatum, btw_pct: x.btw_pct }))
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Dat lukte niet.') } finally { setBezig(false) }
  }

  return (
    <form onSubmit={bewaar} className="rounded-2xl border border-gray-200 bg-gray-50 p-3 sm:p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold text-sm">{id ? 'Factuur aanpassen' : 'Factuur van vóór de app'}</h3>
        <button type="button" onClick={onKlaar} className="text-gray-400 hover:text-gray-900" aria-label="Sluiten"><X className="h-4 w-4" /></button>
      </div>
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
        <label className="block text-sm"><span className="text-xs text-gray-500">Factuurnummer</span>
          <input className="input-base mt-1" value={v.factuurnummer} onChange={(e) => zet('factuurnummer', e.target.value)} placeholder="2027-0012" required autoFocus />
        </label>
        <label className="block text-sm"><span className="text-xs text-gray-500">Factuurdatum</span>
          <input type="date" className="input-base mt-1" value={v.factuurdatum} onChange={(e) => zet('factuurdatum', e.target.value)} required />
        </label>
        <label className="block text-sm"><span className="text-xs text-gray-500">Klant</span>
          <input className="input-base mt-1" value={v.klant} onChange={(e) => zet('klant', e.target.value)} list="planning-klanten" />
          <datalist id="planning-klanten">{klanten.map((k) => <option key={k} value={k} />)}</datalist>
        </label>
        <label className="block text-sm sm:col-span-2 lg:col-span-1"><span className="text-xs text-gray-500">Omschrijving (mag leeg)</span>
          <input className="input-base mt-1" value={v.omschrijving} onChange={(e) => zet('omschrijving', e.target.value)} />
        </label>
        <label className="block text-sm"><span className="text-xs text-gray-500">Bedrag excl. btw</span>
          <GetalInvoer className="input-base mt-1" waarde={v.bedrag_excl} onWaarde={(n) => zet('bedrag_excl', n)} placeholder="0,00" required />
        </label>
        <label className="block text-sm"><span className="text-xs text-gray-500">Btw</span>
          <select className="input-base mt-1" value={v.btw_pct} onChange={(e) => zet('btw_pct', Number(e.target.value))}>
            {BTW_KEUZES.map((p) => <option key={p} value={p}>{p}%</option>)}
          </select>
        </label>
      </div>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <span className="text-xs text-gray-500 tabular-nums">Btw {e2(btw)} · incl. btw {e2((v.bedrag_excl ?? 0) + btw)}</span>
        <button type="submit" disabled={bezig} className="btn-primary inline-flex items-center gap-1.5">
          {bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{id ? 'Bewaren' : 'Toevoegen'}
        </button>
      </div>
    </form>
  )
}

/**
 * De omzet van de BV factuur per factuur, in volgorde: wat uit de app vertrok
 * (vanaf de eerste factuur via Peppol), wat zelf ingevoerd werd en wat nog te
 * factureren is, met wat het samen al is.
 */
export function Facturen({ c }: { c: Ctx }) {
  const router = useRouter()
  const [nieuw, setNieuw] = useState(false)
  const [bewerk, setBewerk] = useState<string | null>(null)

  const lijst = useMemo(() => sorteerFacturen(c.data.facturen.filter((f) => !c.maand || f.maand === c.maand)), [c.data.facturen, c.maand])
  const som = (xs: PlanFactuur[]) => xs.reduce((t, f) => t + f.bedrag, 0)
  const zelf = som(lijst.filter((f) => f.via === 'hand'))
  const app = som(lijst.filter((f) => f.via === 'peppol' || f.via === 'app'))
  const open = som(lijst.filter((f) => f.via === 'open'))
  const kantoor = Object.entries(c.data.kantoorOmzet).filter(([m, b]) => b > 0 && (!c.maand || m === c.maand)).reduce((t, [, b]) => t + b, 0)
  const klanten = useMemo(() => Array.from(new Set([...Object.values(c.data.klanten), ...c.data.facturen.map((f) => f.klant ?? '')].filter(Boolean))).sort((a, b) => a.localeCompare(b, 'nl')), [c.data])
  const start = c.data.peppolStart ? datumKort(c.data.peppolStart.slice(0, 10)) : null

  const weg = async (f: PlanFactuur) => {
    try {
      await post({ actie: 'factuur.weg', id: f.id })
      router.refresh()
      toast(`${f.nummer} is weggehaald.`, {
        action: { label: 'Ongedaan maken', onClick: () => { post({ actie: 'factuur.terug', id: f.id }).then(() => router.refresh()).catch((e) => toast.error(e instanceof Error ? e.message : 'Dat lukte niet.')) } },
      })
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Dat lukte niet.') }
  }

  let totaal = 0
  return (
    <Kaart titel="Omzet van de BV, factuur per factuur" sub={periodeNaam(c)}
      rechts={!nieuw && <button type="button" onClick={() => { setNieuw(true); setBewerk(null) }} className="btn-primary inline-flex items-center gap-1.5"><Plus className="h-4 w-4" />Factuur toevoegen</button>}>
      {start && (
        <p className="text-sm text-gray-600 mb-3">
          Vanaf {start} (de eerste factuur via Peppol) telt wat uit de app vertrok. Wat daarvoor uit de oude boekhouding kwam, voer je hier zelf in.
          {c.data.uitgesloten.aantal > 0 && <span className="text-gray-500"> In de app staan daarvan nog {c.data.uitgesloten.aantal} facturen ({e0(c.data.uitgesloten.bedrag)}); die tellen niet mee.</span>}
        </p>
      )}

      <div className="flex items-end justify-between gap-4 flex-wrap mb-3">
        <div>
          <div className="text-[11px] text-gray-500">Omzet, gefactureerd</div>
          <div className={`text-3xl sm:text-4xl font-bold tabular-nums ${zelf + app + kantoor > 0 ? 'text-green-700' : ''}`}>{e0(zelf + app + kantoor)}</div>
          <div className="text-xs text-gray-500 mt-0.5 tabular-nums">{e0(zelf)} zelf ingevoerd · {e0(app)} uit de app{kantoor > 0 ? ` · ${e0(kantoor)} Kantoor` : ''}</div>
        </div>
        {open > 0 && <div className="text-right text-xs text-gray-500">Verwachte omzet<br /><span className="tabular-nums text-gray-700">nog {e0(open)} te factureren</span></div>}
      </div>

      {nieuw && <div className="mb-3"><Formulier id={null} begin={c.maand ? { ...LEEG, factuurdatum: '' } : LEEG} klanten={klanten} onKlaar={() => setNieuw(false)} /></div>}

      {lijst.length === 0 ? (
        <p className="text-sm text-gray-500 py-4">Geen facturen in deze periode.</p>
      ) : (
        <div className="divide-y divide-gray-100">
          {lijst.map((f) => {
            if (f.gefactureerd) totaal += f.bedrag
            if (bewerk === f.id && f.bron === 'hand') {
              return (
                <div key={f.id} className="py-2">
                  <Formulier id={f.id} klanten={klanten} onKlaar={() => setBewerk(null)}
                    begin={{ factuurnummer: f.nummer ?? '', factuurdatum: f.datum ?? '', klant: f.klant ?? '', omschrijving: f.omschrijving, bedrag_excl: f.bedrag, btw_pct: f.btwPct ?? 21 }} />
                </div>
              )
            }
            const hier = totaal
            return (
              <div key={`${f.bron}-${f.id}-${f.maand}`} className={f.gefactureerd ? '' : 'opacity-60'}>
                <FactuurRegel c={c} f={f} rechts={f.bron === 'hand' ? (
                  <span className="shrink-0 flex items-center gap-1 mt-0.5">
                    <button type="button" onClick={() => { setBewerk(f.id); setNieuw(false) }} className="text-gray-400 hover:text-gray-900" aria-label="Aanpassen"><Pencil className="h-4 w-4" /></button>
                    <button type="button" onClick={() => weg(f)} className="text-gray-400 hover:text-red-600" aria-label="Weghalen"><Trash2 className="h-4 w-4" /></button>
                  </span>
                ) : undefined} />
                <div className="-mt-1.5 pb-1.5 text-right text-[11px] text-gray-400 tabular-nums">{f.gefactureerd ? `Samen ${e0(hier)}` : 'Verwacht'}</div>
              </div>
            )
          })}
        </div>
      )}
      {kantoor > 0 && <p className="text-xs text-gray-500 mt-2">Plus {e0(kantoor)} uit samenwerkingen in het Kantoor.</p>}
    </Kaart>
  )
}
