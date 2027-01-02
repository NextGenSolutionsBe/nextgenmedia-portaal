'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { lijstVoorstellen } from '@/lib/agenda/lijst-voorstel'
import { LijstKeuze } from './extra'
import { padVan, focusRing, type BoomData } from './gedeeld'

// De lijst van een meeting kiezen (6 dec 2026), ook buiten de agenda (Meeting Inplanner):
// de boom komt dan één keer per pagina van de agenda zelf (wat jij mag zien). Zonder recht
// op de agenda toont dit niets.

let boomVraag: { t: number; p: Promise<BoomData | null> } | null = null
function laadBoom(): Promise<BoomData | null> {
  if (boomVraag && Date.now() - boomVraag.t < 5 * 60_000) return boomVraag.p
  const p = fetch('/api/admin/agenda?boom=1', { cache: 'no-store' }).then((r) => (r.ok ? r.json() as Promise<BoomData> : null)).catch(() => null)
  boomVraag = { t: Date.now(), p }
  p.then((b) => { if (!b) boomVraag = null })
  return p
}

export function LijstKiezer({ boom: gegeven, lijst, onKies, titel, clientId, fout = false, kop, uitleg, onGeladen }: {
  boom?: BoomData | null; lijst: string | null; onKies: (id: string | null) => void
  /** Voor het voorstel: de titel en de klant van de meeting. */
  titel?: string | null; clientId?: string | null
  fout?: boolean
  /** Titel en uitleg rond de kiezer; zonder agenda (geen recht) staat er niets. */
  kop?: ReactNode; uitleg?: ReactNode
  /** Zegt of er gekozen kan worden (de agenda is geladen en je mag ze zien). */
  onGeladen?: (kan: boolean) => void
}) {
  const [boom, setBoom] = useState<BoomData | null | undefined>(gegeven ?? undefined)
  useEffect(() => {
    if (gegeven) { setBoom(gegeven); return }
    let weg = false
    laadBoom().then((b) => { if (!weg) setBoom(b) })
    return () => { weg = true }
  }, [gegeven])
  useEffect(() => { if (boom !== undefined) onGeladen?.(!!boom) }, [boom]) // eslint-disable-line react-hooks/exhaustive-deps
  const voorstellen = useMemo(() => (boom && !lijst ? lijstVoorstellen(boom, { clientId, titel }) : []), [boom, lijst, clientId, titel])
  if (boom === null) return null
  if (boom === undefined) return <div>{kop}<p className="text-xs text-gray-500 flex items-center gap-1.5"><Loader2 className="h-3.5 w-3.5 animate-spin" />Lijsten laden…</p></div>
  return (
    <div>
      {kop}
      {voorstellen.length > 0 && (
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-gray-500">Voorstel:</span>
          {voorstellen.map((id) => (
            <button key={id} type="button" onClick={() => onKies(id)} className={`rounded-full border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-800 hover:border-gray-900 ${focusRing}`}>
              {padVan(boom, id).slice(-2).join(' › ')}
            </button>
          ))}
        </div>
      )}
      <LijstKeuze boom={boom} lijst={lijst} onKies={onKies} fout={fout} leeg="Kies de lijst van de klant, bv. Metaalwerken Bartels" />
      {uitleg}
    </div>
  )
}
