'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ClipboardList, Plus } from 'lucide-react'
import { deadlineTekst, type WoStatus } from '@/lib/werkopdrachten/model'
import { Gezicht, MENS_RING, StatusLabel, maakApi, type MensOp } from './gedeeld'
import { NieuwVenster } from '@/app/admin/werkopdrachten/nieuw-venster'
import { useMagModule } from '@/components/admin/mijn-modules'
import { LaadFout } from '@/components/ui/laad-fout'

const API = maakApi('/api/admin/werkopdrachten')
type Wo = { id: string; titel: string; status: WoStatus; deadline_op: string | null; taken: number; klaar: number; mensen: MensOp[] }

/**
 * Werkopdrachten bij een projectkaart: wat de medewerkers ervoor doen, en een
 * nieuwe maken met klant, kaart en contract al ingevuld. Levert de medewerker
 * alles op, dan komt de kaart vanzelf op Afgerond (Instellingen → Werking).
 */
export function WerkopdrachtenBijProject({ opdrachtId, clientId, contractId, titel }: { opdrachtId: string; clientId: string | null; contractId: string | null; titel: string }) {
  const [lijst, setLijst] = useState<Wo[] | null>(null)
  const [mislukt, setMislukt] = useState(false)
  const [nieuw, setNieuw] = useState(false)
  const mag = useMagModule()('werkopdrachten')
  const laad = useCallback(() => {
    API.get<{ werkopdrachten: Wo[] }>(`?opdracht=${opdrachtId}`).then((j) => { setLijst(j.werkopdrachten); setMislukt(false) })
      // Wie werkopdrachten niet mag zien, krijgt een lege lijst. Lukt het lezen even niet, dan staat dat er.
      .catch((e: { status?: number }) => { if (e.status === 403) setLijst([]); else { setLijst(null); setMislukt(true) } })
  }, [opdrachtId])
  useEffect(() => { if (mag) laad() }, [laad, mag])
  if (!mag || (lijst === null && !mislukt)) return null
  return (
    <section className="px-5 py-4 space-y-3 border-b border-gray-100">
      <div className="flex items-center gap-2">
        <p className="text-sm font-semibold flex items-center gap-2 flex-1"><ClipboardList className="h-4 w-4" />Werkopdrachten</p>
        <button type="button" className="btn-secondary !py-1 text-xs" onClick={() => setNieuw(true)}><Plus className="h-3.5 w-3.5" />Werkopdracht maken</button>
      </div>
      {lijst === null ? <LaadFout klein opnieuw={laad} /> : lijst.length === 0 ? <p className="text-xs text-gray-500">Nog geen werkopdracht voor een medewerker.</p> : (
        <ul className="space-y-1.5">
          {lijst.map((w) => (
            <li key={w.id}>
              <Link href={`/admin/werkopdrachten/${w.id}`} prefetch={false} className="flex items-center gap-2 rounded-lg border border-gray-100 px-3 py-2 hover:bg-gray-50">
                <span className="text-sm flex-1 min-w-0 truncate">{w.titel}</span>
                <span className="flex -space-x-1">{w.mensen.map((m) => <Gezicht key={m.personeel_id} mens={m.info} maat={18} ring={MENS_RING[m.status]} />)}</span>
                {w.taken > 0 && <span className="text-[11px] text-gray-500">{w.klaar}/{w.taken}</span>}
                {w.deadline_op && w.status !== 'afgerond' && <span className="text-[11px] text-gray-500">{deadlineTekst(w.deadline_op)}</span>}
                <StatusLabel status={w.status} />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {nieuw && <NieuwVenster onDicht={() => { setNieuw(false); laad() }} begin={{ clientId, opdrachtId, contractId, titel }} />}
    </section>
  )
}
