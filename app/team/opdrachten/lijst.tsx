'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { CalendarDays, Check, ChevronRight, Clock, Loader2, X } from 'lucide-react'
import { deadlineTekst, duur, type WoStatus } from '@/lib/werkopdrachten/model'
import { Balk, StatusLabel, maakApi } from '@/components/werkopdrachten/gedeeld'
import { LaadFout } from '@/components/ui/laad-fout'

const API = maakApi('/api/team/werkopdrachten')

type Opdracht = {
  id: string; titel: string; status: WoStatus; prioriteit: string; klant: string | null; deadline_op: string | null
  taken: number; klaar: number; minuten: number; mijnStatus: 'aangeboden' | 'geaccepteerd' | 'geweigerd'
}

/** Mijn opdrachten: nieuw (accepteren of weigeren), lopend en afgewerkt. */
export function MijnOpdrachten() {
  const [lijst, setLijst] = useState<Opdracht[] | null>(null)
  const [mislukt, setMislukt] = useState(false)
  const [weiger, setWeiger] = useState<Opdracht | null>(null)
  const [reden, setReden] = useState('')
  const [bezig, setBezig] = useState<string | null>(null)

  const laad = useCallback(async () => {
    try { setLijst((await API.get<{ opdrachten: Opdracht[] }>()).opdrachten); setMislukt(false) } catch (e) { toast.error(e instanceof Error ? e.message : 'Laden mislukt'); setMislukt(true) }
  }, [])
  useEffect(() => { void laad() }, [laad])

  const beslis = async (o: Opdracht, actie: 'accepteren' | 'weigeren') => {
    setBezig(o.id)
    try {
      await API.post({ actie, id: o.id, reden })
      toast.success(actie === 'accepteren' ? 'Geaccepteerd. Veel succes!' : 'Geweigerd. We laten het team weten waarom.')
      setWeiger(null); setReden('')
      await laad()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') } finally { setBezig(null) }
  }

  if (!lijst && mislukt) return <LaadFout opnieuw={laad} />
  if (!lijst) return <div className="flex justify-center py-12"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>
  const nieuw = lijst.filter((o) => o.mijnStatus === 'aangeboden' && ['aangeboden', 'bezig', 'geweigerd'].includes(o.status))
  const lopend = lijst.filter((o) => o.mijnStatus === 'geaccepteerd' && (o.status === 'bezig' || o.status === 'opgeleverd'))
  const klaar = lijst.filter((o) => o.mijnStatus === 'geaccepteerd' && o.status === 'afgerond')

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">Opdrachten</h1>

      {nieuw.length > 0 && (
        <section className="space-y-2">
          <h2 className="label-mono text-[11px] text-gray-500">Nieuw voor jou</h2>
          {nieuw.map((o) => (
            <div key={o.id} className="card-base space-y-3 border-amber-200">
              <Link href={`/team/opdrachten/${o.id}`} prefetch={false} className="block">
                <div className="font-semibold">{o.titel}</div>
                <div className="text-sm text-gray-500">{[o.klant, o.deadline_op ? deadlineTekst(o.deadline_op) : null].filter(Boolean).join(' · ')}</div>
                <div className="text-xs text-gray-500 mt-1 inline-flex items-center gap-1">Lees eerst de briefing<ChevronRight className="h-3 w-3" /></div>
              </Link>
              <div className="flex gap-2">
                <button type="button" className="btn-primary flex-1 justify-center" disabled={bezig === o.id} onClick={() => void beslis(o, 'accepteren')}>{bezig === o.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Accepteren</button>
                <button type="button" className="btn-secondary flex-1 justify-center" disabled={bezig === o.id} onClick={() => { setWeiger(o); setReden('') }}><X className="h-4 w-4" />Weigeren</button>
              </div>
            </div>
          ))}
        </section>
      )}

      <section className="space-y-2">
        <h2 className="label-mono text-[11px] text-gray-500">Lopend</h2>
        {lopend.length === 0 ? <p className="text-sm text-gray-400">Geen lopende opdrachten.</p> : lopend.map((o) => <Rij key={o.id} o={o} />)}
      </section>

      {klaar.length > 0 && (
        <section className="space-y-2">
          <h2 className="label-mono text-[11px] text-gray-500">Afgerond</h2>
          {klaar.slice(0, 20).map((o) => <Rij key={o.id} o={o} />)}
        </section>
      )}

      {weiger && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/30" onClick={() => setWeiger(null)}>
          <div className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl bg-white p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-semibold">Opdracht weigeren</h3>
            <p className="text-sm text-gray-600">{weiger.titel}</p>
            <textarea className="input-base min-h-[90px]" placeholder="Waarom kan je ze niet doen? Bv. ik zit die week vol." value={reden} onChange={(e) => setReden(e.target.value)} autoFocus />
            <div className="flex gap-2 justify-end">
              <button type="button" className="btn-secondary" onClick={() => setWeiger(null)}>Annuleren</button>
              <button type="button" className="btn-danger" disabled={bezig === weiger.id || reden.trim().length < 5} onClick={() => void beslis(weiger, 'weigeren')}>{bezig === weiger.id && <Loader2 className="h-4 w-4 animate-spin" />}Weigeren</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Rij({ o }: { o: Opdracht }) {
  const procent = o.taken ? Math.round((o.klaar / o.taken) * 100) : o.status === 'opgeleverd' || o.status === 'afgerond' ? 100 : 0
  const laat = !!o.deadline_op && Date.parse(o.deadline_op) < Date.now() && o.status === 'bezig'
  return (
    <Link href={`/team/opdrachten/${o.id}`} prefetch={false} className="card-base block space-y-2 hover:border-gray-400">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="font-semibold leading-snug">{o.titel}</div>
          {o.klant && <div className="text-sm text-gray-500">{o.klant}</div>}
        </div>
        <StatusLabel status={o.status} />
      </div>
      {o.taken > 0 && <div className="flex items-center gap-2"><Balk procent={procent} /><span className="text-xs text-gray-500 shrink-0">{o.klaar}/{o.taken}</span></div>}
      <div className="flex items-center gap-3 text-xs text-gray-500">
        {o.deadline_op && o.status !== 'afgerond' && <span className={`inline-flex items-center gap-1 ${laat ? 'text-red-600 font-medium' : ''}`}><CalendarDays className="h-3.5 w-3.5" />{deadlineTekst(o.deadline_op)}</span>}
        {o.minuten > 0 && <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" />{duur(o.minuten)}</span>}
      </div>
    </Link>
  )
}
