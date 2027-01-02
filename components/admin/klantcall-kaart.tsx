'use client'

import { zekerWeten } from '@/lib/bevestig'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Check, Loader2, PhoneCall, Trash2 } from 'lucide-react'
import { DicteerKnop } from '@/components/admin/dicteer-knop'
import { LaadFout } from '@/components/ui/laad-fout'
import { CALL_UITKOMSTEN, callUitkomstLabel, teltAlsGebeld, type CallUitkomst } from '@/lib/klantcall'
import type { KlantcallStand } from '@/lib/klantcall-server'

const dag = (d: string) => new Date(d.length === 10 ? `${d}T12:00:00Z` : d).toLocaleDateString('nl-BE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Brussels' })
const maandNaam = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('nl-BE', { month: 'long', timeZone: 'UTC' })

/**
 * Klantfiche (werking versie 3, fase 5): de maandelijkse klantcall. De
 * verantwoordelijke ("Klant van") belt de klant één keer per maand. Na de call
 * log je de uitkomst, met een vinkje "Doorverwijzing gevraagd". Enkel bij
 * klanten met een lopend contract.
 */
export function KlantcallKaart({ clientId }: { clientId: string }) {
  const [s, setS] = useState<KlantcallStand | null>(null)
  const [weg, setWeg] = useState(false)
  const [mislukt, setMislukt] = useState(false)
  const [open, setOpen] = useState(false)
  const [uitkomst, setUitkomst] = useState<CallUitkomst | null>(null)
  const [notitie, setNotitie] = useState('')
  const [doorverwijzing, setDoorverwijzing] = useState(false)
  const [bezig, setBezig] = useState(false)

  const laad = useCallback(() => {
    fetch(`/api/admin/clients/klantcall?client_id=${clientId}`, { cache: 'no-store' })
      .then(async (r) => { if (!r.ok && r.status < 500) { setWeg(true); return } if (!r.ok) throw new Error(); setS(await r.json()); setMislukt(false) })
      .catch(() => setMislukt(true))
  }, [clientId])
  useEffect(() => { laad() }, [laad])

  if (weg) return null
  if (mislukt) return <div className="card-base"><LaadFout klein opnieuw={laad} tekst="De maandelijkse klantcall kon even niet geladen worden." /></div>
  if (!s) return null
  if (!s.telt && !s.calls.length) return null

  const post = async (body: Record<string, unknown>) => {
    const r = await fetch('/api/admin/clients/klantcall', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_id: clientId, ...body }) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(j.error || 'Mislukt')
  }
  const log = async () => {
    if (!uitkomst) { toast.error('Hoe ging de call?'); return }
    setBezig(true)
    try {
      await post({ uitkomst, notitie, doorverwijzing_gevraagd: doorverwijzing })
      toast.success(teltAlsGebeld(uitkomst) ? 'Call gelogd. Deze maand staat in orde.' : 'Gelogd. Probeer het nog eens deze maand.')
      setOpen(false); setUitkomst(null); setNotitie(''); setDoorverwijzing(false); laad()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') } finally { setBezig(false) }
  }
  const haalWeg = async (id: string) => {
    if (!(await zekerWeten('Deze call weghalen?'))) return
    try { await post({ actie: 'weg', id }); laad() } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') }
  }

  return (
    <section id="klantcall" className="card-base space-y-3 scroll-mt-20">
      <div className="flex items-center gap-2 flex-wrap">
        <h2 className="font-semibold flex items-center gap-2 flex-1"><PhoneCall className="h-4 w-4" />Maandelijkse klantcall</h2>
        <span className={`status-badge ${s.gebeld ? 'bg-green-50 text-green-800' : s.nodig ? 'bg-red-50 text-red-700' : 'bg-gray-100 text-gray-700'}`}>
          {s.gebeld ? `Gebeld in ${maandNaam(s.maand)}` : s.nodig ? `Nog niet gebeld in ${maandNaam(s.maand)}` : `Bellen in ${maandNaam(s.maand)}`}
        </span>
      </div>
      <p className="text-sm text-gray-600">
        {s.verantwoordelijke ? `${s.verantwoordelijke} belt deze klant één keer per maand.` : 'Nog geen verantwoordelijke: kies "Klant van" bij de gegevens van de klant.'}
        {!s.gebeld && !s.nodig ? ` Zonder call staat hij vanaf ${dag(s.tegen)} in Op te volgen.` : ''}
      </p>
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} className="btn-secondary !py-1.5 !text-sm"><PhoneCall className="h-4 w-4" />Call loggen</button>
      ) : (
        <div className="rounded-xl border border-gray-200 p-3 space-y-2.5">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Hoe ging de call?">
            {CALL_UITKOMSTEN.map((u) => (
              <button key={u.key} type="button" onClick={() => setUitkomst(uitkomst === u.key ? null : u.key)} aria-pressed={uitkomst === u.key}
                className={`rounded-full border px-2.5 py-1 text-xs font-medium ${uitkomst === u.key ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-700 border-gray-200 hover:border-gray-400'}`}>{u.label}</button>
            ))}
          </div>
          <div className="relative">
            <textarea rows={2} className="input-base text-sm pr-10" value={notitie} onChange={(e) => setNotitie(e.target.value)} placeholder="Wat werd er gezegd? (optioneel)" aria-label="Notitie" />
            <span className="absolute right-2 top-2"><DicteerKnop klein zet={setNotitie} /></span>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4" checked={doorverwijzing} onChange={(e) => setDoorverwijzing(e.target.checked)} />Doorverwijzing gevraagd</label>
          <div className="flex gap-2 flex-wrap">
            <button type="button" onClick={log} disabled={bezig || !uitkomst} className="btn-primary !py-1.5 !text-sm">{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Bewaren</button>
            <button type="button" onClick={() => setOpen(false)} disabled={bezig} className="btn-secondary !py-1.5 !text-sm">Annuleren</button>
          </div>
        </div>
      )}
      {s.calls.length > 0 && (
        <ul className="divide-y divide-gray-100">
          {s.calls.slice(0, 6).map((c) => (
            <li key={c.id} className="py-2 flex items-start gap-2 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{callUitkomstLabel(c.uitkomst)}{c.doorverwijzing_gevraagd ? <span className="ml-2 text-[11px] font-normal rounded-full bg-gray-100 px-2 py-0.5">doorverwijzing gevraagd</span> : null}</p>
                {c.notitie && <p className="text-gray-700 whitespace-pre-wrap break-words">{c.notitie}</p>}
                <p className="text-[11px] text-gray-500">{dag(c.gebeld_op)}{c.door ? ` · ${c.door}` : ''}</p>
              </div>
              <button type="button" onClick={() => haalWeg(c.id)} className="text-gray-400 hover:text-red-600" aria-label="Call weghalen"><Trash2 className="h-4 w-4" /></button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
