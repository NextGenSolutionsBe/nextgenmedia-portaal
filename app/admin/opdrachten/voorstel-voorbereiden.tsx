'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Check, FileSignature, Loader2, RotateCcw } from 'lucide-react'
import { PersoonFoto } from '@/components/admin/persoon-foto'
import { WerkBijlagen, type Bijlage } from '@/app/admin/projecten/werk-blok'
import { enkelGewijzigd } from '@/lib/enkel-gewijzigd'

/**
 * Voorstel voorbereiden (2 dec 2026): op een pipelinekaart zeg je wie het
 * voorstel maakt, wat erin moet en tegen wanneer, met documenten of links.
 * Wie het maakt krijgt een taak in zijn agenda en zet het hier op klaar; een
 * vennoot verstuurt het. Alles behalve wie is optioneel.
 */

type Stand = { briefing: string | null; door: string | null; deadline: string | null; klaar_op: string | null; taak_id: string | null }

async function post(body: Record<string, unknown>) {
  const r = await fetch('/api/admin/opdrachten/voorstel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || 'Bewaren mislukt')
  return j as Record<string, unknown>
}

const datum = (d: string | null) => d ? new Date(`${d}T12:00:00`).toLocaleDateString('nl-BE', { weekday: 'short', day: 'numeric', month: 'short' }) : null

export function VoorstelVoorbereiden({ opdrachtId, onGewijzigd }: { opdrachtId: string; onGewijzigd?: () => void }) {
  /** Iedereen met een account (uit de agenda): de taak komt in hun agenda. */
  const [personen, setPersonen] = useState<string[]>([])
  const [stand, setStand] = useState<Stand | null>(null)
  const [bijlagen, setBijlagen] = useState<Bijlage[]>([])
  const [geladen, setGeladen] = useState(false)
  const [fout, setFout] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [door, setDoor] = useState('')
  const [briefing, setBriefing] = useState('')
  const [deadline, setDeadline] = useState('')
  const [bezig, setBezig] = useState(false)

  const haal = useCallback(async (): Promise<Stand | null> => {
    const r = await fetch(`/api/admin/opdrachten/voorstel?opdracht=${opdrachtId}`, { cache: 'no-store' })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(j.error || 'Laden mislukt')
    setBijlagen(j.bijlagen ?? []); setPersonen(j.personen ?? [])
    return j.voorstel ?? null
  }, [opdrachtId])
  const laad = useCallback(async () => {
    try {
      const s = await haal()
      setStand(s); setDoor(s?.door ?? ''); setBriefing(s?.briefing ?? ''); setDeadline(s?.deadline ?? ''); setFout(null)
    } catch (e) { setFout(e instanceof Error ? e.message : 'Laden mislukt') } finally { setGeladen(true) }
  }, [haal])
  // Na een bestand of link enkel de bijlagen: wat je net invulde en nog niet bewaarde, blijft staan.
  const laadBijlagen = async () => { try { await haal() } catch (e) { toast.error(e instanceof Error ? e.message : 'Laden mislukt') } }
  useEffect(() => { void laad() }, [laad])

  const bewaar = async () => {
    setBezig(true)
    try {
      // Enkel wat je aanpaste tegenover wat dit venster laadde; de rest blijft zoals het nu op de kaart staat.
      const geladenStand = { door: stand?.door ?? '', briefing: stand?.briefing ?? '', deadline: stand?.deadline ?? null }
      await post({ actie: 'zet', opdracht_id: opdrachtId, ...enkelGewijzigd({ door, briefing, deadline: deadline || null }, geladenStand) })
      toast.success(`${door.split(' ')[0]} krijgt een taak in de agenda.`)
      setOpen(false); await laad(); onGewijzigd?.()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') } finally { setBezig(false) }
  }
  const klaar = async (k: boolean) => {
    setBezig(true)
    try { await post({ actie: 'klaar', opdracht_id: opdrachtId, klaar: k }); await laad(); onGewijzigd?.() }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') } finally { setBezig(false) }
  }

  if (!geladen) return null
  // Zonder de stand geen leeg formulier: bewaren zou schrijven over een voorstel dat er al is.
  if (fout) return <p className="px-5 py-4 border-b border-gray-100 text-xs text-red-700">Voorstel voorbereiden: {fout} <button type="button" onClick={() => void laad()} className="underline">Opnieuw</button></p>
  // Wie nu op het voorstel staat, blijft te zien, ook zonder account.
  const namen = [...new Set([...personen, ...(stand?.door ? [stand.door] : [])])]
  const bewerken = open || !stand

  return (
    <section className="px-5 py-4 space-y-3 border-b border-gray-100">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-gray-700 flex items-center gap-1.5"><FileSignature className="h-3.5 w-3.5" />Voorstel voorbereiden</p>
        {stand && !open && <button type="button" onClick={() => setOpen(true)} className="text-xs underline text-gray-600">Aanpassen</button>}
      </div>

      {stand && !open && (
        <div className={`rounded-xl border px-3 py-2.5 text-sm ${stand.klaar_op ? 'border-green-200 bg-green-50' : 'border-gray-200 bg-white'}`}>
          <div className="flex items-center gap-2 flex-wrap">
            {stand.door && <PersoonFoto naam={stand.door} maat={20} />}
            <span className="font-medium">{stand.klaar_op ? `Voorstel klaar (${stand.door?.split(' ')[0]})` : `${stand.door?.split(' ')[0]} maakt het voorstel`}</span>
            {stand.deadline && !stand.klaar_op && <span className="text-xs text-gray-600">tegen {datum(stand.deadline)}</span>}
            <span className="ml-auto">
              {stand.klaar_op
                ? <button type="button" disabled={bezig} onClick={() => klaar(false)} className="btn-secondary !py-1 !px-2.5 !text-xs"><RotateCcw className="h-3.5 w-3.5" />Terug open</button>
                : <button type="button" disabled={bezig} onClick={() => klaar(true)} className="btn-primary !py-1 !px-2.5 !text-xs">{bezig ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}Voorstel klaar</button>}
            </span>
          </div>
          {stand.briefing && <p className="mt-2 text-[13px] text-gray-800 whitespace-pre-wrap">{stand.briefing}</p>}
          {stand.klaar_op && <p className="mt-1 text-[11px] text-green-800">Klaar om te versturen.</p>}
        </div>
      )}

      {bewerken && (
        <div className="space-y-2.5">
          <div>
            <span className="block text-[11px] text-gray-500 mb-1">Wie maakt het?</span>
            <div className="flex flex-wrap gap-1.5">
              {namen.map((n) => (
                <button key={n} type="button" onClick={() => setDoor(n)} aria-pressed={door === n}
                  className={`inline-flex items-center gap-1.5 pl-1 pr-2.5 py-1 rounded-full text-xs border ${door === n ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white border-gray-200 text-gray-700 hover:border-gray-400'}`}>
                  <PersoonFoto naam={n} maat={18} />{n.split(' ')[0]}
                </button>
              ))}
            </div>
          </div>
          <label className="block">
            <span className="block text-[11px] text-gray-500 mb-1">Wat moet erin? (mag leeg)</span>
            <textarea className="input-base text-sm min-h-[70px]" value={briefing} onChange={(e) => setBriefing(e.target.value)} placeholder="Wat de klant vroeg, welke diensten, prijs of pakket, waarop letten…" />
          </label>
          <div className="flex items-center gap-2 flex-wrap">
            <label className="text-[11px] text-gray-500 flex items-center gap-1.5">Tegen<input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} className="input-base !py-1 text-sm w-auto" /></label>
            <div className="ml-auto flex gap-1.5">
              {stand && <button type="button" onClick={() => setOpen(false)} className="btn-secondary !py-1 !px-2.5 !text-xs">Annuleren</button>}
              <button type="button" disabled={bezig || !door} onClick={bewaar} className="btn-primary !py-1 !px-2.5 !text-xs">{bezig && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{stand ? 'Bewaren' : 'Taak geven'}</button>
            </div>
          </div>
        </div>
      )}

      <WerkBijlagen bijlagen={bijlagen} post={(b) => post({ ...b, opdracht_id: opdrachtId })} open={(id) => `/api/admin/opdrachten/voorstel?bijlage=${id}`} onVernieuw={laadBijlagen} />
    </section>
  )
}
