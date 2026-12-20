'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { Loader2, X } from 'lucide-react'
import { NaarBody } from '@/components/admin/naar-body'
import { UBO_WIJZIGINGEN, VVPR_LABELS } from '@/lib/fiscaal/model'
import { api, vandaag } from './gedeeld'

const SOORTEN = [
  { key: 'ubo', label: 'UBO-wijziging', uitleg: 'Registreren binnen één maand na de wijziging.' },
  { key: 'dimona_in', label: 'Dimona bij indiensttreding', uitleg: 'Moet gebeurd zijn vóór de effectieve start van de werknemer.' },
  { key: 'dimona_uit', label: 'Dimona bij uitdiensttreding', uitleg: 'Bij het einde van de tewerkstelling.' },
  { key: 'dividend', label: 'Dividend toegekend', uitleg: 'De taken voor de uitkering en de roerende voorheffing (binnen 15 kalenderdagen) komen erbij.' },
] as const

/** Een gebeurtenis registreren: de taken die erbij horen komen meteen in de lijst, de kalender en de agenda. */
export function GebeurtenisVenster({ onSluit, onKlaar }: { onSluit: () => void; onKlaar: () => void }) {
  const [soort, setSoort] = useState<(typeof SOORTEN)[number]['key']>('ubo')
  const [datum, setDatum] = useState(vandaag())
  const [wat, setWat] = useState<string>(UBO_WIJZIGINGEN[0])
  const [wie, setWie] = useState('')
  const [labels, setLabels] = useState<string[]>([])
  const [bezig, setBezig] = useState(false)
  const s = SOORTEN.find((x) => x.key === soort)!
  const bewaar = async () => {
    setBezig(true)
    try {
      const r = await api<{ aantal: number }>({ actie: 'gebeurtenis', soort, datum, wat, wie, labels })
      toast.success(r.aantal === 1 ? 'Taak toegevoegd' : `${r.aantal} taken toegevoegd`)
      onKlaar()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') } finally { setBezig(false) }
  }
  const veld = 'block text-[11px] font-semibold text-gray-500 mb-1'
  return (
    <NaarBody>
      <div className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onSluit() }}>
        <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl p-5 space-y-4" role="dialog" aria-modal="true" aria-label="Gebeurtenis registreren">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">Gebeurtenis registreren</h2>
            <button type="button" onClick={onSluit} className="h-8 w-8 rounded-lg hover:bg-gray-100 flex items-center justify-center" aria-label="Sluiten"><X className="h-4 w-4" /></button>
          </div>
          <div className="space-y-1.5">
            {SOORTEN.map((x) => (
              <label key={x.key} className="flex items-center gap-2 text-sm"><input type="radio" name="soort" checked={soort === x.key} onChange={() => setSoort(x.key)} />{x.label}</label>
            ))}
          </div>
          <p className="text-xs text-gray-500">{s.uitleg}</p>
          <label className="block"><span className={veld}>{soort === 'ubo' ? 'Datum van de wijziging' : soort === 'dividend' ? 'Datum van toekenning of betaalbaarstelling' : soort === 'dimona_in' ? 'Startdatum van de werknemer' : 'Laatste werkdag'}</span>
            <input type="date" value={datum} onChange={(e) => setDatum(e.target.value)} className="input-base" />
          </label>
          {soort === 'ubo' && (
            <label className="block"><span className={veld}>Wat wijzigde</span>
              <select value={wat} onChange={(e) => setWat(e.target.value)} className="input-base">{UBO_WIJZIGINGEN.map((w) => <option key={w} value={w}>{w}</option>)}</select>
            </label>
          )}
          {(soort === 'dimona_in' || soort === 'dimona_uit') && (
            <label className="block"><span className={veld}>Naam van de werknemer</span><input value={wie} onChange={(e) => setWie(e.target.value)} className="input-base" /></label>
          )}
          {soort === 'dividend' && (
            <div><span className={veld}>Labels</span>
              <div className="flex flex-wrap gap-2">
                {VVPR_LABELS.map((l) => (
                  <button key={l} type="button" onClick={() => setLabels((x) => (x.includes(l) ? x.filter((y) => y !== l) : [...x, l]))}
                    className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset ${labels.includes(l) ? 'bg-gray-900 text-white ring-gray-900' : 'ring-gray-200 text-gray-700'}`}>{l}</button>
                ))}
              </div>
              <p className="text-xs text-gray-500 mt-1.5">Laat het correcte tarief altijd door de boekhouder bevestigen.</p>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onSluit} className="btn-secondary text-sm">Annuleren</button>
            <button type="button" disabled={bezig || !datum} onClick={() => void bewaar()} className="btn-primary text-sm">{bezig && <Loader2 className="h-4 w-4 animate-spin" />}Toevoegen</button>
          </div>
        </div>
      </div>
    </NaarBody>
  )
}
