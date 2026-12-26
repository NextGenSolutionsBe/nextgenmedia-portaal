'use client'

import { useEffect, useState } from 'react'
import { KlantKiezer, type KlantOptie } from '@/components/admin/klant-kiezer'
import { haalKlanten } from '@/lib/klanten-lijst'
import { LaadFout } from '@/components/ui/laad-fout'

let klantenGeheugen: Promise<KlantOptie[]> | null = null
// Een lege lijst (niet gelukt) wordt niet onthouden: de volgende keer opnieuw.
const laadKlanten = () => (klantenGeheugen ??= haalKlanten().then((k) => { if (!k.length) klantenGeheugen = null; return k }))

/**
 * Optioneel een klant en een project kiezen (verbeterplan fase 7, punt 80),
 * bv. bij een aankoop of een kost. Zo telt de kost mee in de marge van die
 * klant of dat project. Leeg = algemene kost.
 */
export function KlantProjectKiezer({ clientId, opdrachtId, onChange, id = 'kost-klant' }: {
  clientId: string | null; opdrachtId: string | null; onChange: (v: { client_id: string | null; opdracht_id: string | null }) => void; id?: string
}) {
  const [klanten, setKlanten] = useState<KlantOptie[] | null>(null)
  const [projecten, setProjecten] = useState<{ id: string; naam: string }[]>([])
  const [mislukt, setMislukt] = useState(false)
  const [poging, setPoging] = useState(0)
  useEffect(() => { laadKlanten().then(setKlanten) }, [])
  useEffect(() => {
    setMislukt(false)
    if (!clientId) { setProjecten([]); return }
    let weg = false
    fetch(`/api/admin/purchases/projecten?client_id=${clientId}`).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error); return j })
      .then((j) => { if (!weg) setProjecten(j.projecten ?? []) }).catch(() => { if (!weg) { setProjecten([]); setMislukt(true) } })
    return () => { weg = true }
  }, [clientId, poging])
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <div>
        <span className="block text-xs font-medium text-gray-600 mb-1">Klant (optioneel)</span>
        <KlantKiezer klanten={klanten} waarde={clientId ?? ''} onKies={(k) => onChange({ client_id: k?.id ?? null, opdracht_id: null })} leegLabel="Geen klant (algemene kost)" bron="kost" id={id} />
      </div>
      <label className="block">
        <span className="block text-xs font-medium text-gray-600 mb-1">Project (optioneel)</span>
        <select className="input-base" value={opdrachtId ?? ''} disabled={!clientId || !projecten.length} onChange={(e) => onChange({ client_id: clientId, opdracht_id: e.target.value || null })}>
          <option value="">{!clientId ? 'Kies eerst een klant' : projecten.length ? 'Geen project' : mislukt ? 'Niet geladen' : 'Geen projecten'}</option>
          {projecten.map((p) => <option key={p.id} value={p.id}>{p.naam}</option>)}
        </select>
      </label>
      {mislukt && <div className="sm:col-span-2"><LaadFout klein tekst="De projecten konden even niet geladen worden." opnieuw={() => setPoging((n) => n + 1)} /></div>}
    </div>
  )
}
