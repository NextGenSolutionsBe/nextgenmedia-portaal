'use client'

import { useEffect, useState } from 'react'
import { Check, EyeOff, Loader2 } from 'lucide-react'
import { CONTROLE_LABEL, controleDag, isGecontroleerd, takenVanDag, type DagControle } from '@/lib/agenda/controle'
import { dag as dagVan, kortDag, vandaag, type Item } from '@/lib/agenda/model'
import { focusRing } from './gedeeld'

/**
 * Dagelijkse controle van de planning (lib/agenda/controle.ts). Staat enkel in de
 * agenda van de controleur als hij de agenda van de planningspersoon bekijkt.
 * Sinds 11 dec 2026 één vinkje, enkel voor die ene dag (`controleDag`).
 */
export function ControleBalk({ van, naam, dagen, items }: { van: string; naam: string; dagen: string[]; items: Item[] }) {
  const nu = vandaag()
  const dag = controleDag(dagen, nu)
  const [stand, setStand] = useState<DagControle | null>(null)
  const [fout, setFout] = useState<string | null>(null)
  const [bezig, setBezig] = useState(false)

  useEffect(() => {
    if (!dag) return
    let weg = false
    setStand(null); setFout(null)
    fetch(`/api/admin/agenda/controle?van=${dag}&tot=${dag}`, { cache: 'no-store' })
      .then(async (r) => { const j = await r.json().catch(() => ({})); if (weg) return; if (r.ok) setStand(j.dagen?.[0] ?? { datum: dag, bekeken: false, uitgevoerd: false, door: null }); else setFout(j.error ?? 'De controle kon niet laden.') })
      .catch(() => { if (!weg) setFout('De controle kon niet laden.') })
    return () => { weg = true }
  }, [dag])

  if (!dag) return null

  const aan = !!stand && isGecontroleerd(stand)
  const zet = async (nieuw: boolean) => {
    const vorig = stand
    setBezig(true); setFout(null)
    setStand((s) => (s ? { ...s, bekeken: nieuw, uitgevoerd: nieuw } : s))
    try {
      const post = (veld: 'bekeken' | 'uitgevoerd') => fetch('/api/admin/agenda/controle', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ datum: dag, veld, aan: nieuw }) })
      const a = await post('bekeken')
      const b = a.ok ? await post('uitgevoerd') : a
      if (!a.ok || !b.ok) { setStand(vorig); const j = await b.json().catch(() => ({})); setFout(j.error ?? 'Bewaren mislukt.') }
    } catch { setStand(vorig); setFout('Bewaren mislukt.') } finally { setBezig(false) }
  }

  const t = takenVanDag(items, van, dag, (iso) => dagVan(iso))
  const voornaam = naam.split(' ')[0]
  return (
    <section aria-label={`Controle planning ${voornaam}`} className="flex items-center gap-x-3 gap-y-1 flex-wrap rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-xs">
      {!stand && !fout ? <Loader2 className="h-4 w-4 animate-spin text-gray-400" /> : (
        <button type="button" role="checkbox" aria-checked={aan} disabled={bezig || !stand} onClick={() => zet(!aan)}
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs disabled:opacity-50 ${aan ? 'bg-[#e8f3ec] border-[#4caf73] text-[#2b4a36]' : 'border-gray-200 text-gray-700 hover:border-gray-400'} ${focusRing}`}>
          <span className={`h-3.5 w-3.5 rounded border inline-flex items-center justify-center ${aan ? 'bg-[#2f7a4b] border-[#2f7a4b] text-white' : 'border-gray-400'}`}>{aan && <Check className="h-2.5 w-2.5" />}</span>
          {CONTROLE_LABEL}
        </button>
      )}
      <span className="text-gray-500">{dag === nu ? 'Vandaag' : kortDag(dag)} · {voornaam}</span>
      {t.totaal > 0 && <span className="text-gray-500 tabular-nums">{t.klaar} van {t.totaal} taken af</span>}
      <span className="inline-flex items-center gap-1 text-gray-400"><EyeOff className="h-3 w-3" />enkel jij ziet dit</span>
      {fout && <span className="text-red-700">{fout}</span>}
    </section>
  )
}
