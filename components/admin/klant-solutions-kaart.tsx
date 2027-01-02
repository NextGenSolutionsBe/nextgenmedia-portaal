'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Check, Loader2 } from 'lucide-react'
import type { NgsDienst } from '@/lib/klanten/solutions'
import { LaadFout } from '@/components/ui/laad-fout'
import { PaginaLink } from '@/components/admin/mijn-modules'

type Antwoord = {
  diensten: NgsDienst[]
  keuzes: { key: NgsDienst; label: string; uitleg: string }[]
  urenProjecten: { id: string; titel: string }[]
  kanAanpassen: boolean
}

/**
 * Klant van NextGenSolutions (13 dec 2026): aanduiden wat de klant afneemt, AI
 * software op maat en/of Opleiding. Bij AI software op maat ziet de klant in de
 * klantapp de uren van zijn projecten per uur en wat hij deze maand verschuldigd is.
 */
export function KlantSolutionsKaart({ clientId }: { clientId: string }) {
  const [a, setA] = useState<Antwoord | null>(null)
  const [geen, setGeen] = useState(false)
  const [mislukt, setMislukt] = useState(false)
  const [bezig, setBezig] = useState<NgsDienst | null>(null)

  const laad = useCallback(() => {
    fetch(`/api/admin/clients/${clientId}/solutions`, { cache: 'no-store' })
      .then(async (r) => { if (r.status === 403) { setGeen(true); return } if (!r.ok) throw new Error(); setA(await r.json()); setMislukt(false) })
      .catch(() => setMislukt(true))
  }, [clientId])
  useEffect(() => { laad() }, [laad])

  if (geen) return null
  if (mislukt) return <div className="card-base"><LaadFout klein opnieuw={laad} tekst="De diensten van NextGenSolutions konden even niet geladen worden." /></div>
  if (!a) return <div className="card-base py-6 flex justify-center"><Loader2 className="h-4 w-4 animate-spin text-gray-400" /></div>

  const wissel = async (key: NgsDienst) => {
    const nieuw = a.diensten.includes(key) ? a.diensten.filter((d) => d !== key) : [...a.diensten, key]
    const vorig = a.diensten
    setBezig(key)
    setA({ ...a, diensten: nieuw })
    try {
      const r = await fetch(`/api/admin/clients/${clientId}/solutions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dienst: key, aan: nieuw.includes(key) }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Bewaren mislukt')
      setA((x) => (x ? { ...x, diensten: j.diensten } : x))
    } catch (e) {
      setA((x) => (x ? { ...x, diensten: vorig } : x))
      toast.error(e instanceof Error ? e.message : 'Bewaren mislukt')
    } finally { setBezig(null) }
  }
  const ai = a.diensten.includes('ai_software')

  return (
    <div className="card-base space-y-3">
      <div className="flex items-center gap-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logos/nextgensolutions-icoon-128.png" alt="" width={20} height={20} className="h-5 w-5" />
        <h2 className="font-semibold text-sm text-gray-900">Klant van NextGenSolutions</h2>
        {!a.diensten.length && <span className="text-xs text-gray-500">nog niets aangeduid</span>}
      </div>
      <div className="flex flex-wrap gap-2">
        {a.keuzes.map((k) => {
          const aan = a.diensten.includes(k.key)
          return (
            <button key={k.key} type="button" disabled={!a.kanAanpassen || !!bezig} onClick={() => void wissel(k.key)} aria-pressed={aan} title={k.uitleg}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition disabled:cursor-default ${aan ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white border-gray-200 text-gray-700 hover:border-gray-400'}`}>
              {bezig === k.key ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : aan ? <Check className="h-3.5 w-3.5" /> : null}{k.label}
            </button>
          )
        })}
      </div>
      {ai && (
        <div className="rounded-lg bg-blue-50/60 border border-blue-100 px-3 py-2 text-xs text-blue-950 space-y-1">
          <p>De klant ziet in de klantapp, bij Software en automatisatie, elke dag waaraan we werkten, hoe lang, en wat hij deze maand verschuldigd is.</p>
          {a.urenProjecten.length
            ? <p>Projecten per uur: {a.urenProjecten.map((p, n) => <span key={p.id}>{n ? ', ' : ''}<PaginaLink href={`/admin/projecten/solutions?kaart=${p.id}`} className="font-semibold" klik="underline">{p.titel}</PaginaLink></span>)}</p>
            : <p className="font-semibold">Nog geen project per uur bij deze klant. Zet op Projecten van NextGenSolutions een project op Per uur met deze klant.</p>}
        </div>
      )}
    </div>
  )
}
