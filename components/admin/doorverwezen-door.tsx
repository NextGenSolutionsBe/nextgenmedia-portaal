'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Check, Gift, Loader2 } from 'lucide-react'
import { KlantKiezer, type KlantOptie } from '@/components/admin/klant-kiezer'

type Rij = { id: string; door_client_id: string | null; door_naam: string | null; door_klant: string | null; cadeau_taak_id: string | null; cadeau_op: string | null }

/**
 * Bron Doorverwezen (werking versie 3, fase 5): wie raadde ons aan? Een klant of
 * een vrije naam. Wordt de nieuwe klant getekend, dan komt er een taak in de
 * Agenda "Persoonlijk cadeau voor …" bij de verantwoordelijke. Nooit een korting.
 */
export function DoorverwezenDoor({ api, waarbij }: { api: string; waarbij: { opdracht_id: string } | { ngs_deal_id: string } }) {
  const [rij, setRij] = useState<Rij | null | undefined>(undefined)
  const [klanten, setKlanten] = useState<KlantOptie[] | null>(null)
  const [klant, setKlant] = useState('')
  const [naam, setNaam] = useState('')
  const [bezig, setBezig] = useState(false)
  const qs = new URLSearchParams(waarbij as Record<string, string>).toString()

  useEffect(() => {
    let weg = false
    fetch(`${api}?${qs}`, { cache: 'no-store' }).then((r) => r.json()).then((j) => {
      if (weg) return
      const d = (j.doorverwijzing ?? null) as Rij | null
      setRij(d); setKlant(d?.door_client_id ?? ''); setNaam(d?.door_naam ?? '')
    }).catch(() => { if (!weg) setRij(null) })
    fetch('/api/admin/clients-list', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { clients: [] })).then((j) => { if (!weg) setKlanten(j.clients ?? []) }).catch(() => { if (!weg) setKlanten([]) })
    return () => { weg = true }
  }, [api, qs])

  const bewaar = async () => {
    setBezig(true)
    try {
      const r = await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...waarbij, door_client_id: klant || null, door_naam: klant ? null : naam }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Bewaren mislukt')
      setRij(j.doorverwijzing ?? null); toast.success('Bewaard.')
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') } finally { setBezig(false) }
  }

  if (rij === undefined) return <Loader2 className="h-4 w-4 animate-spin text-gray-300" />
  const gewijzigd = (klant || null) !== (rij?.door_client_id ?? null) || (!klant && naam.trim() !== (rij?.door_naam ?? ''))
  return (
    <div className="rounded-xl border border-gray-200 p-3 space-y-2">
      <div className="text-xs font-medium text-gray-600 flex items-center gap-1.5"><Gift className="h-3.5 w-3.5" />Wie raadde ons aan?</div>
      <KlantKiezer klanten={klanten} waarde={klant} onKies={(k) => setKlant(k?.id ?? '')} onNieuw={(k) => setKlanten((l) => [...(l ?? []), k])} leegLabel="Geen klant: vrije naam" bron="doorverwijzing" id={`doorverwezen-${'opdracht_id' in waarbij ? waarbij.opdracht_id : waarbij.ngs_deal_id}`} />
      {!klant && <input className="input-base text-sm" value={naam} onChange={(e) => setNaam(e.target.value)} placeholder="Naam van wie ons aanraadde" maxLength={120} aria-label="Naam van wie ons aanraadde" />}
      {gewijzigd && <button type="button" onClick={bewaar} disabled={bezig || (!klant && naam.trim().length < 2)} className="btn-secondary !py-1 !text-xs">{bezig ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}Bewaren</button>}
      <p className="text-[11px] text-gray-500">
        {rij?.cadeau_taak_id ? 'De taak voor een persoonlijk cadeau staat in de agenda.' : 'Tekent de nieuwe klant, dan komt er een taak in de agenda voor een persoonlijk cadeau. Nooit een korting.'}
      </p>
    </div>
  )
}
