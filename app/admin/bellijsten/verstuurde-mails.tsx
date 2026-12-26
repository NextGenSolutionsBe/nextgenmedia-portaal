'use client'

import { useEffect, useState } from 'react'
import { ChevronDown, Mail } from 'lucide-react'
import { LaadFout } from '@/components/ui/laad-fout'

type VerstuurdeMail = {
  id: string; op: string; door: string | null; aan: string; aan_naam: string | null
  onderwerp: string | null; bedrijf: 'nextgenmedia' | 'nextgensolutions' | null; tekst: string | null
}

const wanneer = (ts: string) => new Date(ts).toLocaleString('nl-BE', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Brussels' }).replace('.', '')
const BEDRIJF: Record<string, string> = { nextgenmedia: 'NextGenMedia', nextgensolutions: 'NextGenSolutions' }

/**
 * Welke mail ging er vanuit de bellijst naar deze lead, wanneer en naar welk adres (17 dec 2026).
 * In een terugbeltaak in de agenda en in focus mode. De recentste staat open. Niets als er geen
 * mail vertrok of als je de bellijsten niet mag zien.
 */
export function VerstuurdeMails({ leadId, ververs = 0, kader = true }: { leadId: string; ververs?: number; kader?: boolean }) {
  const [mails, setMails] = useState<VerstuurdeMail[] | null>(null)
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [mislukt, setMislukt] = useState(false)
  const [poging, setPoging] = useState(0)

  useEffect(() => {
    let weg = false
    setMislukt(false)
    fetch(`/api/admin/bellijsten?mails=${leadId}`, { cache: 'no-store' })
      .then((r) => { if (r.status >= 500) throw new Error(); return r.ok ? r.json() : { mails: [] } })
      .then((j: { mails?: VerstuurdeMail[] }) => {
        if (weg) return
        const lijst = Array.isArray(j.mails) ? j.mails : []
        setMails(lijst)
        setOpen(new Set(lijst[0] ? [lijst[0].id] : []))
      })
      .catch(() => { if (!weg) setMislukt(true) })
    return () => { weg = true }
  }, [leadId, ververs, poging])

  if (mislukt) return <LaadFout klein tekst="De verstuurde mails konden even niet geladen worden." opnieuw={() => setPoging((n) => n + 1)} />
  if (!mails || mails.length === 0) return null
  return (
    <section aria-label="Verstuurde mails" className={kader ? 'rounded-2xl border border-gray-200 bg-white p-4 space-y-2.5' : 'space-y-2.5'}>
      <div className="label-mono text-[10px] uppercase text-gray-500">{mails.length === 1 ? 'Mail die je stuurde' : `${mails.length} mails die je stuurde`}</div>
      <ul className="space-y-2">
        {mails.map((m) => {
          const isOpen = open.has(m.id)
          return (
            <li key={m.id} className="rounded-xl border border-gray-100 bg-gray-50/60">
              <button type="button" aria-expanded={isOpen}
                onClick={() => setOpen((s) => { const n = new Set(s); if (n.has(m.id)) n.delete(m.id); else n.add(m.id); return n })}
                className="w-full flex items-start gap-2.5 p-3 text-left rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-900">
                <Mail className="h-4 w-4 text-gray-500 mt-0.5 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-gray-900 break-words">{m.onderwerp || '(zonder onderwerp)'}</span>
                  <span className="block text-xs text-gray-600 mt-0.5 break-words">
                    Naar {m.aan_naam ? `${m.aan_naam} · ` : ''}{m.aan}
                  </span>
                  <span className="block text-[11px] text-gray-500 mt-0.5">
                    {wanneer(m.op)}{m.door ? ` · ${m.door}` : ''}{m.bedrijf ? ` · ${BEDRIJF[m.bedrijf]}` : ''}
                  </span>
                </span>
                <ChevronDown className={`h-4 w-4 text-gray-400 shrink-0 mt-0.5 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
              </button>
              {isOpen && (
                <div className="px-3 pb-3 -mt-1">
                  {m.tekst
                    ? <p className="whitespace-pre-line text-sm text-gray-800 bg-white rounded-lg border border-gray-100 p-3 break-words">{m.tekst}</p>
                    : <p className="text-xs text-gray-500">De tekst van deze mail staat niet in het E-mail Center.</p>}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
