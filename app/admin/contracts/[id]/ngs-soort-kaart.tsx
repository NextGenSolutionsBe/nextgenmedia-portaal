'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Layers } from 'lucide-react'
import { NgsSoortKiezer } from '@/components/admin/ngs-soort-kiezer'
import { ngsSoortLabel, type NgsSoort } from '@/lib/uitvoering/model'

/**
 * Soort van een contract van NextGenSolutions (30 nov 2026): audit, implementatie
 * of anders. Zegt welke kaart er op Projecten komt als het werk start; aan het
 * contract zelf verandert niets.
 */
export function NgsSoortKaart({ contractId, begin }: { contractId: string; begin: NgsSoort | null }) {
  const router = useRouter()
  const [soort, setSoort] = useState<NgsSoort | null>(begin)
  const [open, setOpen] = useState(!begin)
  const [bezig, setBezig] = useState(false)

  const zet = async (nieuw: NgsSoort) => {
    if (nieuw === soort) { setOpen(false); return }
    setBezig(true)
    try {
      const r = await fetch(`/api/admin/contracts/${contractId}/soort`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ soort: nieuw }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Bewaren mislukt')
      setSoort(nieuw); setOpen(false)
      toast.success('Soort bewaard.')
      router.refresh()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren mislukt') } finally { setBezig(false) }
  }

  return (
    <div className={`rounded-xl border px-4 py-3 ${soort ? 'border-gray-200 bg-white' : 'border-amber-300 bg-amber-50'}`}>
      <div className="flex items-center gap-3 flex-wrap">
        <Layers className={`h-4 w-4 shrink-0 ${soort ? 'text-gray-400' : 'text-amber-700'}`} />
        <div className="flex-1 min-w-[200px] flex items-center gap-2 flex-wrap">
          <span className="text-sm font-medium text-gray-900">Waarvoor</span>
          {soort
            ? <span className="status-badge bg-blue-50 text-blue-700 text-xs px-2.5 py-1">{ngsSoortLabel(soort)}</span>
            : <span className="text-sm text-amber-800">Audit, implementatie of iets anders?</span>}
        </div>
        {!open && <button type="button" onClick={() => setOpen(true)} className="btn-secondary !py-1.5 text-sm">Aanpassen</button>}
      </div>
      {open && (
        <div className="mt-3">
          <NgsSoortKiezer waarde={soort} onChange={zet} disabled={bezig} />
          <p className="text-[11px] text-gray-500 mt-1.5">Bepaalt welke kaart er op Projecten van NextGenSolutions komt zodra het werk start.</p>
        </div>
      )}
    </div>
  )
}
