'use client'

import { useState } from 'react'
import { Clock, Loader2 } from 'lucide-react'
import { duurTekst } from '@/lib/uitvoering/tijd'
import type { KlantMaand, KlantUren } from '@/lib/klanten/solutions'

const BLAUW = '#1E40AF'
const MAANDEN = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december']
const maandNaam = (m: string) => `${MAANDEN[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`
const dagMaand = (d: string) => `${Number(d.slice(8, 10))} ${MAANDEN[Number(d.slice(5, 7)) - 1]}`
const hoofd = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
const dagLang = (d: string) => hoofd(new Date(`${d}T12:00:00Z`).toLocaleDateString('nl-BE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }))
const euro = (n: number) => n.toLocaleString('nl-BE', { style: 'currency', currency: 'EUR' })
const urenGetal = (m: number) => (Math.round((m / 60) * 100) / 100).toLocaleString('nl-BE')
const laatste = (maand: string) => { const [j, m] = maand.split('-').map(Number); return new Date(Date.UTC(j, m, 0)).toISOString().slice(0, 10) }

function standTekst(m: KlantMaand): string {
  if (m.stand === 'gefactureerd') return 'Gefactureerd'
  if (m.stand === 'loopt') return `Telt nog op tot ${dagMaand(laatste(m.maand))}. Op ${dagMaand(m.factuurDatum)} sturen we de factuur.`
  return `Op ${dagMaand(m.factuurDatum)} sturen we de factuur.`
}

/**
 * Klantapp: de uren van NextGenSolutions (13 dec 2026), voor klanten met AI software
 * op maat. Per maand de uren en wat je verschuldigd bent (excl. btw), en elke dag
 * waaraan we werkten. Enkel lezen.
 */
export function UrenKlant({ start }: { start: KlantUren }) {
  const [u, setU] = useState(start)
  const [laden, setLaden] = useState(false)
  const [fout, setFout] = useState<string | null>(null)

  const kies = async (maand: string) => {
    if (maand === u.maand.maand) return
    setLaden(true); setFout(null)
    try {
      const r = await fetch(`/api/portal/solutions?uren=${maand}`, { cache: 'no-store' })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Laden mislukt')
      setU(j.uren as KlantUren)
    } catch (e) { setFout(e instanceof Error ? e.message : 'Laden mislukt') } finally { setLaden(false) }
  }

  const m = u.maand
  const heeftTarief = u.projecten.some((p) => p.bedrag !== null)
  return (
    <section className="card-base space-y-4">
      <div className="flex items-center gap-2 flex-wrap">
        <h2 className="font-semibold flex items-center gap-2"><Clock className="h-5 w-5" style={{ color: BLAUW }} />Uren</h2>
        <select value={m.maand} onChange={(e) => void kies(e.target.value)} className="input-base !py-1 text-sm w-auto ml-auto" aria-label="Maand kiezen">
          {u.maanden.map((x) => <option key={x.maand} value={x.maand}>{hoofd(maandNaam(x.maand))}</option>)}
        </select>
        {laden && <Loader2 className="h-4 w-4 animate-spin text-gray-400" />}
      </div>
      {fout && <p className="text-sm text-red-700">{fout}</p>}

      <div className="grid gap-2 sm:grid-cols-3">
        <div className="rounded-xl border border-gray-200 p-3">
          <p className="text-xs text-gray-500">Uren {maandNaam(m.maand)}</p>
          <p className="text-lg sm:text-2xl font-bold tabular-nums mt-0.5">{m.minuten ? duurTekst(m.minuten) : '0 uur'}</p>
          {m.minuten > 0 && <p className="text-xs text-gray-500">{urenGetal(m.minuten)} uur</p>}
        </div>
        <div className="rounded-xl p-3 text-white" style={{ background: BLAUW }}>
          <p className="text-xs text-white/80">{m.stand === 'loopt' ? 'Verschuldigd tot nu' : 'Verschuldigd voor deze maand'}</p>
          <p className="text-lg sm:text-2xl font-bold tabular-nums mt-0.5">{m.bedrag !== null ? euro(m.bedrag) : '–'}</p>
          <p className="text-xs text-white/80">excl. btw</p>
        </div>
        <div className="rounded-xl border border-gray-200 p-3">
          <p className="text-xs text-gray-500">Factuur</p>
          <p className="text-sm font-semibold mt-0.5">{standTekst(m)}</p>
        </div>
      </div>

      {u.projecten.length > 0 && (u.projecten.length > 1 || heeftTarief) && (
        <ul className="divide-y divide-gray-100 rounded-xl border border-gray-100">
          {u.projecten.map((p) => (
            <li key={p.id} className="px-3 py-2 flex items-center gap-3 flex-wrap text-sm">
              <span className="font-medium flex-1 min-w-[160px]">{p.titel}</span>
              <span className="tabular-nums text-gray-600">{duurTekst(p.minuten)}</span>
              {p.perUur ? <span className="text-xs text-gray-500">aan {euro(p.perUur)} per uur</span> : null}
              {p.bedrag !== null && <span className="tabular-nums font-semibold w-24 text-right">{euro(p.bedrag)}</span>}
            </li>
          ))}
        </ul>
      )}

      <div>
        <h3 className="text-sm font-semibold mb-2">Waaraan we werkten</h3>
        {u.dagen.length === 0 ? (
          <p className="text-sm text-gray-500">{m.stand === 'loopt' ? 'Deze maand nog geen uren. Zodra we eraan werken, zie je het hier.' : 'Geen uren in deze maand.'}</p>
        ) : (
          <ul className="space-y-3">
            {u.dagen.map((d) => (
              <li key={d.datum} className="rounded-xl border border-gray-100">
                <div className="flex items-baseline justify-between gap-2 px-3 py-2 bg-gray-50 rounded-t-xl">
                  <span className="text-sm font-semibold">{dagLang(d.datum)}</span>
                  <span className="text-sm tabular-nums text-gray-700">{duurTekst(d.minuten)}</span>
                </div>
                <ul className="divide-y divide-gray-100">
                  {d.regels.map((r, n) => (
                    <li key={n} className="px-3 py-2 flex gap-3 text-sm">
                      <span className="w-16 shrink-0 tabular-nums text-gray-600">{duurTekst(r.minuten)}</span>
                      <span className="flex-1 min-w-0 whitespace-pre-line text-gray-800">{r.notitie ?? <span className="text-gray-400">Werk aan je project</span>}</span>
                      <span className="text-xs text-gray-500 shrink-0">{r.wie}</span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </div>

      {u.maanden.length > 1 && (
        <div>
          <h3 className="text-sm font-semibold mb-2">Per maand</h3>
          <ul className="divide-y divide-gray-100 rounded-xl border border-gray-100">
            {u.maanden.map((x) => (
              <li key={x.maand}>
                <button type="button" onClick={() => void kies(x.maand)} className={`w-full px-3 py-2 flex items-center gap-3 flex-wrap text-sm text-left hover:bg-gray-50 ${x.maand === m.maand ? 'bg-gray-50' : ''}`}>
                  <span className="flex-1 min-w-[120px] font-medium">{hoofd(maandNaam(x.maand))}</span>
                  <span className="tabular-nums text-gray-600">{x.minuten ? duurTekst(x.minuten) : '0 uur'}</span>
                  <span className="tabular-nums font-semibold w-24 text-right">{x.bedrag !== null ? euro(x.bedrag) : '–'}</span>
                  <span className={`text-xs w-full sm:w-28 sm:text-right ${x.stand === 'gefactureerd' ? 'text-emerald-700' : 'text-gray-500'}`}>{x.stand === 'gefactureerd' ? 'Gefactureerd' : x.stand === 'loopt' ? 'Loopt nog' : 'Nog te factureren'}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
