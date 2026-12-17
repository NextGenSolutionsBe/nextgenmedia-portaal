'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import { NaarBody } from '@/components/admin/naar-body'
import type { BelBedrijf } from '@/lib/bellijsten/model'
import { api, type Lead, type Lijst, type Rechten, type AgendaLijsten } from './gedeeld'
import { FocusMode } from './focus'

type Data = { lijst: Lijst; lead: Lead; agendaLijsten: AgendaLijsten; vast: BelBedrijf | null; vandaag: string; rechten: Rechten }

/**
 * Een terugbeltaak in de agenda: dezelfde focus mode als in de bellijst, voor
 * die ene lead. Niet opgenomen, geen interesse, later terugbellen, mail of
 * afspraak: alles zoals in de bellijst (een nieuwe terugbeltaak vinkt de oude af).
 */
export function BelTaakFocus({ leadId, onSluit, onAgenda }: {
  leadId: string
  /** veranderd = er werd iets bewaard: de agenda herlaadt. */
  onSluit: (veranderd: boolean) => void
  /** Afspraak vastleggen: een vrij moment kiezen in de agenda die al open staat. */
  onAgenda: (lead: Lead, bedrijf: BelBedrijf) => void
}) {
  const [d, setD] = useState<Data | null>(null)
  const veranderd = useRef(false)
  const laad = useCallback(() => api<Data>(`/api/admin/bellijsten?lead=${leadId}&focus=1`).then(setD), [leadId])
  useEffect(() => {
    laad().catch((e) => { toast.error(e instanceof Error ? e.message : 'De lead kon niet geladen worden.'); onSluit(false) })
  }, [laad]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!d) {
    return (
      <NaarBody>
        <div className="fixed inset-0 z-40 bg-gray-50/90 flex items-center justify-center" role="status" aria-label="Laden"><Loader2 className="h-6 w-6 animate-spin text-gray-400" /></div>
      </NaarBody>
    )
  }
  return (
    <FocusMode lijst={d.lijst} leads={[d.lead]} ids={[d.lead.id]} start={0} vandaag={d.vandaag} agendaLijsten={d.agendaLijsten} vast={d.vast} terug={null} rechten={d.rechten}
      eenmalig
      onAgenda={(bedrijf) => onAgenda(d.lead, bedrijf)}
      onVeranderd={() => { veranderd.current = true; laad().catch(() => undefined) }}
      onSluit={() => onSluit(veranderd.current)} />
  )
}
