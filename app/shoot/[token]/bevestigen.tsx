'use client'

import { useState } from 'react'
import { CalendarPlus, CheckCircle2, Loader2 } from 'lucide-react'
import { opMoment, type BevestigStand } from '@/lib/shoots/agenda'

/**
 * Bovenaan het shootplan: de shoot bevestigen (één keer per link) en in je
 * agenda zetten. Na het bevestigen blijft "Bevestigd op …" staan.
 */
export function BevestigBlok({ token, stand, bevestigdOp, kan, team, agenda, google, wanneer }: {
  token: string
  stand: BevestigStand
  bevestigdOp: string | null
  /** Bevestigen kan nog (niet geannuleerd, afgerond of voorbij). */
  kan: boolean
  /** Iemand van het team bekijkt de pagina: enkel de ontvanger bevestigt. */
  team: boolean
  /** Link naar het agendabestand (.ics) en naar Google Agenda. */
  agenda: string | null
  google: string | null
  wanneer: string
}) {
  const [op, setOp] = useState<string | null>(bevestigdOp)
  const [huidig, setHuidig] = useState<BevestigStand>(stand)
  const [bezig, setBezig] = useState(false)
  const [fout, setFout] = useState<string | null>(null)

  const bevestig = async () => {
    setBezig(true); setFout(null)
    try {
      const r = await fetch(`/api/shoot/${token}/bevestigen`, { method: 'POST', cache: 'no-store' })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Bevestigen lukte niet. Probeer het zo opnieuw.')
      setOp(j.bevestigd_op ?? new Date().toISOString()); setHuidig('bevestigd')
    } catch (e) { setFout(e instanceof Error ? e.message : 'Bevestigen lukte niet. Probeer het zo opnieuw.') } finally { setBezig(false) }
  }

  const agendaKnoppen = (agenda || google) && (
    <div className="flex flex-wrap gap-2">
      {agenda && <a href={agenda} className="btn-secondary text-sm"><CalendarPlus className="h-4 w-4" />Zet in je agenda</a>}
      {google && <a href={google} target="_blank" rel="noopener noreferrer" className="btn-secondary text-sm">Google Agenda</a>}
    </div>
  )

  if (!op && !kan) return null
  return (
    <section className="card-base space-y-3" aria-live="polite">
      {op ? (
        <div className="flex items-start gap-3">
          <CheckCircle2 className="h-6 w-6 shrink-0 mt-0.5" style={{ color: 'var(--ngm-woud)' }} />
          <div>
            <div className="font-semibold">Bevestigd op {opMoment(op)}</div>
            <p className="text-sm text-gray-600">
              {huidig === 'gewijzigd'
                ? `Het moment is daarna gewijzigd. De shoot staat nu op ${wanneer}. Kijk het programma hieronder even na.`
                : 'Dank je. We zien je op de shoot.'}
            </p>
          </div>
        </div>
      ) : kan ? (
        <div className="space-y-3">
          <div>
            <h2 className="font-semibold">Klopt het plan voor jou?</h2>
            <p className="text-sm text-gray-600">Bevestig de shoot op {wanneer}. Zo weten we dat je erbij bent.</p>
          </div>
          {team ? (
            <p className="text-sm text-gray-600 rounded-xl bg-gray-50 px-3 py-2">Je bekijkt dit als team. Enkel de ontvanger kan de shoot bevestigen.</p>
          ) : (
            <button type="button" onClick={() => void bevestig()} disabled={bezig} className="btn-primary text-base px-5 py-2.5">
              {bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}<span>Shoot bevestigen</span>
            </button>
          )}
          {fout && <p className="text-sm text-red-700" role="alert">{fout}</p>}
        </div>
      ) : null}
      {agendaKnoppen && <div className="border-t border-gray-100 pt-3">{agendaKnoppen}</div>}
    </section>
  )
}
