'use client'

import { useEffect, useState } from 'react'
import { Check, EyeOff, Loader2 } from 'lucide-react'
import { CONTROLE_VELDEN, takenVanDag, type ControleVeld, type DagControle } from '@/lib/agenda/controle'
import { dag as dagVan, kortDag, vandaag, type Item } from '@/lib/agenda/model'
import { focusRing } from './gedeeld'

/**
 * Dagelijkse controle van de planning (lib/agenda/controle.ts). Staat enkel in de
 * agenda van de controleur als hij de agenda van de planningspersoon bekijkt.
 * Per dag twee vinkjes, per dag apart; niets schuift door.
 */
export function ControleBalk({ van, naam, dagen, items }: { van: string; naam: string; dagen: string[]; items: Item[] }) {
  const [stand, setStand] = useState<DagControle[] | null>(null)
  const [fout, setFout] = useState<string | null>(null)
  const [bezig, setBezig] = useState<string | null>(null)
  const sleutel = `${dagen[0]}|${dagen[dagen.length - 1]}`

  useEffect(() => {
    let weg = false
    setStand(null); setFout(null)
    fetch(`/api/admin/agenda/controle?van=${dagen[0]}&tot=${dagen[dagen.length - 1]}`, { cache: 'no-store' })
      .then(async (r) => { const j = await r.json().catch(() => ({})); if (weg) return; if (r.ok) setStand(j.dagen ?? []); else setFout(j.error ?? 'De controle kon niet laden.') })
      .catch(() => { if (!weg) setFout('De controle kon niet laden.') })
    return () => { weg = true }
  }, [sleutel]) // eslint-disable-line react-hooks/exhaustive-deps

  const zet = async (datum: string, veld: ControleVeld, aan: boolean) => {
    setBezig(`${datum}:${veld}`)
    setStand((s) => s?.map((d) => (d.datum === datum ? { ...d, [veld]: aan } : d)) ?? s)
    try {
      const r = await fetch('/api/admin/agenda/controle', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ datum, veld, aan }) })
      if (!r.ok) { setStand((s) => s?.map((d) => (d.datum === datum ? { ...d, [veld]: !aan } : d)) ?? s); const j = await r.json().catch(() => ({})); setFout(j.error ?? 'Bewaren mislukt.') }
    } finally { setBezig(null) }
  }

  const voornaam = naam.split(' ')[0]
  const nu = vandaag()
  return (
    <section aria-label={`Controle planning ${voornaam}`} className="rounded-xl border border-gray-200 bg-white px-3 py-2">
      <div className="flex items-center gap-2 text-xs text-gray-500 mb-1.5">
        <span className="label-mono uppercase tracking-wide text-[10px] text-gray-700">Controle planning {voornaam}</span>
        <span className="inline-flex items-center gap-1"><EyeOff className="h-3 w-3" />enkel jij ziet dit</span>
      </div>
      {fout && <p className="text-xs text-red-700">{fout}</p>}
      {!stand && !fout && <Loader2 className="h-4 w-4 animate-spin text-gray-400" />}
      {stand && (
        <ul className="divide-y divide-gray-100">
          {stand.map((d) => {
            const t = takenVanDag(items, van, d.datum, (iso) => dagVan(iso))
            const toekomst = d.datum > nu
            return (
              <li key={d.datum} className={`flex items-center gap-2 flex-wrap py-1.5 ${d.datum === nu ? 'font-semibold' : ''}`}>
                <span className="w-24 shrink-0 text-sm">{d.datum === nu ? 'Vandaag' : kortDag(d.datum)}</span>
                {CONTROLE_VELDEN.map((v) => {
                  const aan = d[v.key]
                  return (
                    <button key={v.key} type="button" role="checkbox" aria-checked={aan} disabled={toekomst || bezig === `${d.datum}:${v.key}`} onClick={() => zet(d.datum, v.key, !aan)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-normal disabled:opacity-40 ${aan ? 'bg-[#e8f3ec] border-[#4caf73] text-[#2b4a36]' : 'border-gray-200 text-gray-700 hover:border-gray-400'} ${focusRing}`}>
                      <span className={`h-3.5 w-3.5 rounded border inline-flex items-center justify-center ${aan ? 'bg-[#2f7a4b] border-[#2f7a4b] text-white' : 'border-gray-400'}`}>{aan && <Check className="h-2.5 w-2.5" />}</span>
                      {v.label}
                    </button>
                  )
                })}
                {t.totaal > 0 && <span className="text-xs text-gray-500 font-normal tabular-nums">{t.klaar} van {t.totaal} taken af</span>}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
