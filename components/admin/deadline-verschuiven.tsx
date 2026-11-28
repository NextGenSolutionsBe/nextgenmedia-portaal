'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { CalendarClock, Loader2, X } from 'lucide-react'
import { NaarBody } from '@/components/admin/naar-body'
import { zoneNaarIso } from '@/lib/meetings/model'
import { kanVerschuiven } from '@/lib/werking/medewerkers'

/**
 * Deadline verschuiven (werking versie 3, fase 4): vóór de deadline, met een
 * reden, een nieuwe deadline en een oplossing. Dat telt niet als een gebroken
 * afspraak. Na de deadline verschijnt de knop niet meer.
 *
 * `doel` zegt wat er verschoven wordt; de route kijkt zelf na wie het mag:
 *  - { soort: 'agenda', id }         een taak in de agenda (wie erop staat, of een zaakvoerder)
 *  - { soort: 'team_taak', id }      een belofte als teamtaak (zaakvoerders, in Ritme)
 *  - { soort: 'overleg', id, week }  een belofte uit het weekoverleg (zaakvoerders, in Ritme)
 */
export type VerschuifDoel = { soort: 'agenda' | 'team_taak' | 'overleg'; id: string; week?: string }

const dagVan = (iso: string) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
const uurVan = (iso: string) => new Date(iso).toLocaleTimeString('nl-BE', { timeZone: 'Europe/Brussels', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

export function DeadlineVerschuiven({ doel, deadline, onKlaar, klein = false }: { doel: VerschuifDoel; deadline: string | null; onKlaar?: (nieuw: string) => void; klein?: boolean }) {
  const [open, setOpen] = useState(false)
  if (!kanVerschuiven(deadline)) return null
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={klein ? 'text-xs inline-flex items-center gap-1 text-gray-600 hover:text-gray-900' : 'btn-secondary !py-1 text-xs'}>
        <CalendarClock className="h-3.5 w-3.5" />Deadline verschuiven
      </button>
      {open && <Venster doel={doel} deadline={deadline!} onSluit={() => setOpen(false)} onKlaar={(n) => { setOpen(false); onKlaar?.(n) }} />}
    </>
  )
}

function Venster({ doel, deadline, onSluit, onKlaar }: { doel: VerschuifDoel; deadline: string; onSluit: () => void; onKlaar: (nieuw: string) => void }) {
  const [reden, setReden] = useState('')
  const [oplossing, setOplossing] = useState('')
  const [dag, setDag] = useState(dagVan(deadline))
  const [uur, setUur] = useState(doel.soort === 'overleg' ? '23:59' : uurVan(deadline))
  const [bezig, setBezig] = useState(false)
  const nieuw = dag && uur ? zoneNaarIso(dag, uur) : ''
  const later = !!nieuw && Date.parse(nieuw) > Date.parse(deadline)
  const klaar = reden.trim().length >= 3 && oplossing.trim().length >= 3 && later
  // Beloftes uit het weekoverleg gaan via Ritme (zaakvoerders); taken via Mijn werking (wie erop staat).
  const url = doel.soort === 'agenda' ? '/api/admin/account/medewerker' : '/api/admin/medewerkers'
  const bewaar = async () => {
    setBezig(true)
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actie: 'deadline.verschuif', ...doel, reden, oplossing, nieuwe_deadline: nieuw }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Verschuiven mislukt')
      toast.success('Deadline verschoven. Dit telt niet als een gebroken afspraak.')
      onKlaar(String(j.deadline ?? nieuw))
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Verschuiven mislukt') } finally { setBezig(false) }
  }
  return (
    <NaarBody>
      <div className="fixed inset-0 z-[60] bg-black/40 flex items-end sm:items-center justify-center sm:p-4" onClick={onSluit}>
        <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl p-5 space-y-3 max-h-[90dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Deadline verschuiven">
          <div className="flex items-center justify-between"><h3 className="font-semibold">Deadline verschuiven</h3><button type="button" onClick={onSluit} aria-label="Sluiten" className="h-8 w-8 rounded-lg hover:bg-gray-100 flex items-center justify-center"><X className="h-4 w-4" /></button></div>
          <p className="text-xs text-gray-500">Vóór de deadline, met een reden en een oplossing: dan is het geen gebroken afspraak.</p>
          <label className="block"><span className="text-xs font-medium text-gray-600">Reden</span><textarea className="input-base mt-1" rows={2} value={reden} onChange={(e) => setReden(e.target.value)} /></label>
          <div>
            <span className="text-xs font-medium text-gray-600">Nieuwe deadline</span>
            <div className="flex gap-2 mt-1">
              <input type="date" className="input-base" value={dag} onChange={(e) => setDag(e.target.value)} aria-label="Nieuwe datum" />
              {doel.soort !== 'overleg' && <input type="time" step={300} className="input-base !w-32" value={uur} onChange={(e) => setUur(e.target.value)} aria-label="Nieuw uur" />}
            </div>
            {!!nieuw && !later && <p className="text-[11px] text-red-700 mt-1">De nieuwe deadline ligt later dan de oude.</p>}
          </div>
          <label className="block"><span className="text-xs font-medium text-gray-600">Oplossing</span><textarea className="input-base mt-1" rows={2} value={oplossing} onChange={(e) => setOplossing(e.target.value)} placeholder="Wat zorgt ervoor dat het nu wel lukt?" /></label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onSluit} className="btn-secondary text-sm" disabled={bezig}>Annuleren</button>
            <button type="button" onClick={bewaar} disabled={!klaar || bezig} className="btn-primary text-sm">{bezig && <Loader2 className="h-4 w-4 animate-spin" />}Verschuiven</button>
          </div>
        </div>
      </div>
    </NaarBody>
  )
}
