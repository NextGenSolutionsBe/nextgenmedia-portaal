'use client'

import { useState, useTransition } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { BEDRIJF_FILTERS, type BedrijfFilter } from '@/lib/bedrijven/model'
import { blijftZichtbaar } from '@/lib/bedrijven/zijbalk-weergave'
import { cn } from '@/lib/utils'

/**
 * Eigen weergave: Agency (alles), Media of Solutions. Filtert de lijsten en het
 * Command Center op het bedrijf; "Algemeen" en wat nog geen bedrijf heeft,
 * blijft overal zichtbaar. In Agency staan de secties van NextGenMedia en
 * NextGenSolutions niet in de zijbalk; in Media of Solutions enkel de sectie van
 * dat bedrijf. Enkel voor jezelf, onthouden per gebruiker.
 *
 * `links`: per weergave de links in de zijbalk. Staat de pagina waar je bent in
 * de zijbalk, maar niet in de nieuwe weergave, dan ga je naar het Command Center.
 */
export function BedrijfSchakelaar({ huidig, vast = false, links }: { huidig: BedrijfFilter; vast?: boolean; links?: Record<BedrijfFilter, string[]> }) {
  const router = useRouter()
  const pad = usePathname() ?? ''
  const [keuze, setKeuze] = useState<BedrijfFilter>(huidig)
  const [, start] = useTransition()

  const kies = async (b: BedrijfFilter) => {
    if (b === keuze) return
    const vorige = keuze
    setKeuze(b)
    try {
      const r = await fetch('/api/admin/bedrijven', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actie: 'weergave', bedrijf: b }) })
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Bewaren mislukt')
      if (links && !blijftZichtbaar(pad, links, b)) start(() => { router.push('/admin'); router.refresh() })
      else start(() => router.refresh())
    } catch (e) {
      setKeuze(vorige)
      toast.error(e instanceof Error ? e.message : 'Bewaren mislukt')
    }
  }

  // Enkel toegang tot één bedrijf: de weergave staat vast, dan is er niets te kiezen (versie 3: niet tonen).
  if (vast) return null

  return (
    <div role="radiogroup" aria-label="Weergave per bedrijf" className="mx-3 mb-1 grid grid-cols-3 gap-0.5 p-0.5 rounded-xl bg-white/50 border border-white/80">
      {BEDRIJF_FILTERS.map((f) => (
        <button key={f.key} type="button" role="radio" aria-checked={keuze === f.key} onClick={() => kies(f.key)}
          className={cn('py-1 rounded-lg text-[11px] font-medium transition-colors',
            keuze === f.key ? (f.key === 'nextgensolutions' ? 'bg-blue-600 text-white' : 'bg-black text-white') : 'text-gray-500 hover:text-gray-900 hover:bg-white/70')}>
          {f.label}
        </button>
      ))}
    </div>
  )
}
