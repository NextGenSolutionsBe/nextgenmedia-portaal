'use client'

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Loader2, Pencil, Save } from 'lucide-react'
import { Dialoog, INP } from '@/app/admin/instellingen/ui'
import { SERVICE_LABELS } from '@/lib/utils'
import { DURATION_TYPES } from '@/lib/contract-status'
import { KlantKiezer, useDocKlant, vulOndertekenaar, type KlantOptie } from '@/components/admin/klant-kiezer'
import { enkelGewijzigd } from '@/lib/enkel-gewijzigd'
import { useMagModule } from '@/components/admin/mijn-modules'

type Gegevens = { title: string; client_id: string | null; service_slug: string | null; signer_name: string | null; signer_email: string | null; duration_type: string | null }
const LBL = 'block text-xs font-medium text-gray-600 mb-1'
/** Zoals de server ze bewaart: leeg = niets. */
const naarServer = (g: Gegevens) => ({ ...g, title: g.title.trim(), signer_name: g.signer_name?.trim() || null, signer_email: g.signer_email?.trim() || null })

/**
 * Titel, klant, dienst, ondertekenaar en contractduur van een contract
 * aanpassen. Bewaart via PATCH action 'gegevens' (met logboek). Start- en
 * einddatum, type en looptijdstatus hebben elk hun eigen bewerker op de pagina.
 */
export function ContractGegevens({ contractId, begin, isSigned, klanten: beginKlanten }: { contractId: string; begin: Gegevens; isSigned: boolean; klanten: KlantOptie[] }) {
  const [klanten, setKlanten] = useState<KlantOptie[]>(beginKlanten)
  const router = useRouter()
  const magFacturen = useMagModule()('invoices')
  const [open, setOpen] = useState(false)
  const [v, setV] = useState<Gegevens>(begin)
  /** Zoals het venster openging: enkel wat je veranderde gaat mee. */
  const gezien = useRef(begin)
  const [bezig, setBezig] = useState(false)
  // Zonder klant: op vraag de klant uit de pdf van dit contract laten lezen.
  const doc = useDocKlant()
  const zet = <K extends keyof Gegevens>(k: K, w: Gegevens[K]) => setV((o) => ({ ...o, [k]: w }))
  const bewaar = async () => {
    setBezig(true)
    try {
      const r = await fetch(`/api/admin/contracts/${contractId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'gegevens', ...enkelGewijzigd(naarServer(v), naarServer(gezien.current)) }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Opslaan mislukt')
      toast.success('Contractgegevens bewaard.'); setOpen(false); router.refresh()
      // Een andere klant: aan facturen verandert de app zelf niets, dus zeggen wat nog op de vorige staat.
      if (j.facturen) toast.warning(j.facturen, { duration: 20000, ...(magFacturen ? { action: { label: 'Naar Facturen', onClick: () => router.push('/admin/invoices') } } : {}) })
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Opslaan mislukt') } finally { setBezig(false) }
  }
  return (
    <>
      <button type="button" onClick={() => { setV(begin); gezien.current = begin; setOpen(true) }} className="btn-secondary" title="Titel, klant, dienst, ondertekenaar en duur aanpassen"><Pencil className="h-4 w-4" />Gegevens</button>
      {open && (
        <Dialoog titel="Contractgegevens" onSluit={() => setOpen(false)} breed>
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2"><label className={LBL}>Titel *</label><input className={INP} value={v.title} onChange={(e) => zet('title', e.target.value)} /></div>
              <div className="sm:col-span-2"><label className={LBL} htmlFor="gegevens-klant">Klant</label>
                <KlantKiezer id="gegevens-klant" klanten={klanten} waarde={v.client_id ?? ''} leegLabel="Geen klant" bron="contract-gegevens"
                  voorstel={doc.voorstel} voorstelBron="het contract" voorstelBezig={doc.bezig} onVoorstelLezen={() => void doc.lees({ soort: 'contract', id: contractId })}
                  onNieuw={(k) => setKlanten((l) => [...l, k])}
                  onKies={(k) => setV((o) => {
                    const s = vulOndertekenaar({ naam: o.signer_name, email: o.signer_email }, klanten.find((c) => c.id === o.client_id), k)
                    return { ...o, client_id: k?.id ?? null, signer_name: s.naam || null, signer_email: s.email || null }
                  })} /></div>
              <div><label className={LBL}>Dienst</label>
                <select className={INP} value={v.service_slug ?? ''} onChange={(e) => zet('service_slug', e.target.value || null)}>
                  <option value="">— Geen dienst —</option>
                  {Object.entries(SERVICE_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select></div>
              <div><label className={LBL}>Naam ondertekenaar</label><input className={INP} value={v.signer_name ?? ''} onChange={(e) => zet('signer_name', e.target.value)} /></div>
              <div><label className={LBL}>E-mail ondertekenaar</label><input type="email" className={INP} value={v.signer_email ?? ''} onChange={(e) => zet('signer_email', e.target.value)} /></div>
              <div><label className={LBL}>Contractduur</label>
                <select className={INP} value={v.duration_type ?? ''} onChange={(e) => zet('duration_type', e.target.value || null)}>
                  <option value="">—</option>
                  {DURATION_TYPES.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
                </select></div>
            </div>
            {isSigned && <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2">Dit contract is al getekend. De ondertekende pdf en het certificaat blijven ongewijzigd; je past enkel de gegevens in de app aan. Elke wijziging komt in de tijdlijn.</p>}
            <p className="text-[11px] text-gray-500">Start- en einddatum, contracttype en looptijdstatus pas je rechtstreeks op de pagina aan.</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setOpen(false)} className="btn-secondary">Annuleren</button>
              <button type="button" disabled={bezig || !v.title.trim()} onClick={bewaar} className="btn-primary">{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Bewaren</button>
            </div>
          </div>
        </Dialoog>
      )}
    </>
  )
}
