'use client'

import { useEffect, useState } from 'react'
import { Send } from 'lucide-react'
import { maandNaam } from '@/lib/facturatie/planner-model'
import type { PeppolTeller } from '@/lib/facturen/peppol-teller'
import { RolCijfer } from '@/components/ui/rol-cijfer'

/**
 * Hoeveel facturen er in de gekozen maand via Peppol (Recommand) vertrokken, van
 * de 25 die per maand mogen. Uit onze eigen lijst van verzendingen.
 */
export function PeppolTellerKaart({ maand, versie }: { maand: string; versie: number }) {
  const [t, setT] = useState<PeppolTeller | null>(null)
  useEffect(() => {
    let weg = false
    fetch(`/api/admin/invoices/peppol?teller=${maand}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (!weg) setT(j as PeppolTeller | null) })
      .catch(() => { if (!weg) setT(null) })
    return () => { weg = true }
  }, [maand, versie])
  if (!t) return null
  const kleur = t.vol ? 'bg-red-600' : t.bijna ? 'bg-amber-500' : 'bg-gray-900'
  return (
    <section aria-label="Peppol-facturen deze maand" className="card-base !rounded-2xl px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-gray-600 inline-flex items-center gap-1.5 whitespace-nowrap"><Send className="h-3.5 w-3.5" />Peppol <span className="capitalize">{maandNaam(maand)}</span></span>
        {t.vol && <span className="rounded-full bg-red-600 text-white px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap">Vol</span>}
      </div>
      <div className="mt-1 flex items-baseline gap-1.5">
        <span className="text-2xl font-bold tabular-nums"><RolCijfer tekst={String(t.aantal)} /></span>
        <span className="text-sm text-gray-500 tabular-nums">van {t.max} verstuurd</span>
      </div>
      <div className="mt-2 grid gap-[3px]" style={{ gridTemplateColumns: `repeat(${t.max}, minmax(0, 1fr))` }} role="img" aria-label={`${t.aantal} van ${t.max} Peppol-facturen verstuurd`}>
        {Array.from({ length: t.max }, (_, i) => (
          <span key={i} className={`h-2 rounded-sm ${i < t.aantal ? kleur : 'bg-gray-200'}`} />
        ))}
      </div>
      <p className={`mt-1.5 text-[11px] ${t.vol ? 'text-red-700 font-medium' : t.bijna ? 'text-amber-800' : 'text-gray-500'}`}>
        {t.vol ? 'Er kan deze maand geen factuur meer via Peppol.' : `Nog ${t.over} deze maand.`}{t.bezig ? ` ${t.bezig} vertrekt nu.` : ''}
      </p>
    </section>
  )
}
