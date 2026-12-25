'use client'

import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import { INP } from '@/app/admin/instellingen/ui'
import { Modal } from '@/app/admin/materiaal/dialogen'
import { BEL_BEDRIJVEN, type BelBedrijf } from '@/lib/bellijsten/model'
import { post, focusRing, type Lijst } from './gedeeld'
import { cn } from '@/lib/utils'
import { enkelGewijzigd } from '@/lib/enkel-gewijzigd'

/** Nieuwe lijst of een lijst aanpassen: naam en voor welk bedrijf. */
export function LijstVenster({ lijst, vast, onSluit, onKlaar }: { lijst: Lijst | null; vast: BelBedrijf | null; onSluit: () => void; onKlaar: (id: string, nieuw: boolean) => void }) {
  const [naam, setNaam] = useState(lijst?.naam ?? '')
  const [bedrijf, setBedrijf] = useState<BelBedrijf | null>(lijst ? lijst.bedrijf : vast)
  const begin = useRef({ naam, bedrijf })
  const [bezig, setBezig] = useState(false)
  const bewaar = async () => {
    setBezig(true)
    try {
      if (lijst) { await post({ actie: 'lijst.wijzig', id: lijst.id, ...enkelGewijzigd({ naam, bedrijf }, begin.current) }); toast.success('Lijst aangepast.'); onKlaar(lijst.id, false) }
      else { const r = await post<{ lijst: Lijst }>({ actie: 'lijst.nieuw', naam, bedrijf }); toast.success('Lijst gemaakt. Importeer nu je leads.'); onKlaar(r.lijst.id, true) }
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren lukte niet.') }
    setBezig(false)
  }
  return (
    <Modal titel={lijst ? 'Lijst aanpassen' : 'Nieuwe bellijst'} onSluit={onSluit}
      voet={<><button type="button" onClick={onSluit} className="btn-secondary">Annuleren</button><button type="button" disabled={bezig || naam.trim().length < 2} onClick={bewaar} className="btn-primary">{bezig && <Loader2 className="h-4 w-4 animate-spin" />}{lijst ? 'Bewaren' : 'Lijst maken'}</button></>}>
      <form onSubmit={(e) => { e.preventDefault(); if (naam.trim().length >= 2) void bewaar() }} className="space-y-4">
        <div>
          <label className="block text-xs font-medium text-gray-700 mb-1" htmlFor="lijst-naam">Naam</label>
          <input id="lijst-naam" autoFocus className={INP} value={naam} maxLength={120} onChange={(e) => setNaam(e.target.value)} placeholder="Bv. Verzekeringskantoren regio Hasselt" />
        </div>
        <div>
          <div className="block text-xs font-medium text-gray-700 mb-1">Voor welk bedrijf bellen we?</div>
          <div className="flex flex-wrap gap-1.5">
            {[...BEL_BEDRIJVEN.map((b) => ({ key: b.key as BelBedrijf | null, naam: b.naam })), ...(vast ? [] : [{ key: null, naam: 'Beide' }])].map((b) => (
              <button key={b.naam} type="button" disabled={!!vast && b.key !== vast} onClick={() => setBedrijf(b.key)}
                className={cn('px-3 py-1.5 rounded-full text-sm border disabled:opacity-40', bedrijf === b.key ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-200 hover:bg-gray-50', focusRing)}>{b.naam}</button>
            ))}
          </div>
          <p className="text-[11px] text-gray-500 mt-1">Een afspraak komt in de Pipeline bij dit bedrijf; de belletjes tellen in de scorecard van dit bedrijf.</p>
        </div>
      </form>
    </Modal>
  )
}
