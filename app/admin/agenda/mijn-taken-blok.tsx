'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { Check, Clock, Flag, HelpCircle, ListChecks, Loader2, ArrowUpRight } from 'lucide-react'
import { GROEPEN, type MijnTaak } from '@/lib/agenda/mijn-taken'
import { actie, api, focusRing } from './gedeeld'
import { useEenTegelijk } from '@/lib/een-tegelijk'
import { LaadFout } from '@/components/ui/laad-fout'
import { PaginaLink } from '@/components/admin/mijn-modules'
import { vloei } from '@/lib/beweging'

/**
 * Mijn taken (2 dec 2026): het dashboard van een medewerker. Alle open taken waar
 * je op staat, per groep, met waar ze vandaan komen. Afvinken kan hier meteen, en
 * "Ik heb nog iets nodig" zet een regel in de taak en verwittigt wie ze gaf.
 */

const wanneerTekst = (t: MijnTaak) => {
  if (!t.wanneer) return null
  const d = new Date(t.wanneer)
  const dag = d.toLocaleDateString('nl-BE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Brussels' })
  const uur = t.metUur ? ` ${d.toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Brussels' })}` : ''
  return `${t.soortDatum === 'deadline' ? 'Deadline ' : ''}${dag}${uur}`
}

/** `begin` null = niet te lezen: dan staat dat er, nooit "geen open taken". */
export function MijnTakenBlok({ begin }: { begin: MijnTaak[] | null }) {
  const [lijst, setLijst] = useState(begin ?? [])
  const [mislukt, setMislukt] = useState(!begin)
  const [bezig, setBezig] = useState<string | null>(null)
  const [nodigVoor, setNodigVoor] = useState<string | null>(null)
  const [nodig, setNodig] = useState('')
  const her = useCallback(() => api<{ taken: MijnTaak[] }>('/api/admin/agenda?mijn=1').then((j) => { setLijst(j.taken); setMislukt(false) }).catch(() => null), [])
  useEffect(() => {
    window.addEventListener('agenda:gewijzigd', her)
    return () => window.removeEventListener('agenda:gewijzigd', her)
  }, [her])

  const klaar = async (t: MijnTaak) => {
    setBezig(t.id)
    try {
      await actie({ actie: 'item.wijzig', id: t.id, status: 'klaar' })
      setLijst((x) => x.filter((y) => y.id !== t.id))
      toast.success(`Klaar: ${t.titel}`, {
        action: { label: 'Ongedaan maken', onClick: () => { actie({ actie: 'item.wijzig', id: t.id, status: 'open' }).then(() => setLijst((x) => [...x, t])).catch(() => toast.error('Terugzetten mislukt')) } },
      })
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Afvinken mislukt') } finally { setBezig(null) }
  }
  const stuurNodig = useEenTegelijk(async (t: MijnTaak) => {
    if (!nodig.trim()) return
    setBezig(t.id)
    try {
      await actie({ actie: 'item.nodig', id: t.id, tekst: nodig })
      setLijst((x) => x.map((y) => y.id === t.id ? { ...y, nodig: { tekst: nodig.trim(), op: new Date().toISOString() } } : y))
      setNodig(''); setNodigVoor(null)
      toast.success(t.van ? `${t.van.split(' ')[0]} krijgt een melding.` : 'Bewaard in de taak.')
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren mislukt') } finally { setBezig(null) }
  })

  const teLaat = lijst.filter((t) => t.groep === 'telaat').length
  return (
    <section className="card-base">
      <div className="flex items-center gap-2 mb-2">
        <ListChecks className="h-4 w-4" />
        <h2 className="font-semibold text-gray-900">Mijn taken</h2>
        {!mislukt && <span className="text-xs text-gray-500">{lijst.length} open{teLaat ? <span className="text-red-600 font-semibold"> · {teLaat} te laat</span> : null}</span>}
        <Link href="/admin/agenda" className="ml-auto text-xs text-gray-500 hover:underline">Agenda</Link>
      </div>
      {mislukt ? <LaadFout opnieuw={her} klein /> : !lijst.length ? <p className="text-sm text-gray-500 py-2">Geen open taken. Nieuwe taken verschijnen hier en in je agenda.</p> : (
        <div className="space-y-3">
          {GROEPEN.map((g) => {
            const rijen = lijst.filter((t) => t.groep === g.key)
            if (!rijen.length) return null
            return (
              <div key={g.key}>
                <p className={`label-mono text-[11px] uppercase mb-1 ${g.key === 'telaat' ? 'text-red-700' : 'text-gray-500'}`}>{g.label} · {rijen.length}</p>
                <ul ref={vloei} className="divide-y divide-gray-100 rounded-xl border border-gray-100">
                  {rijen.map((t) => (
                    <li key={t.id} className="px-3 py-2.5">
                      <div className="flex items-start gap-3">
                        <button type="button" onClick={() => klaar(t)} disabled={bezig === t.id} title="Klaar" aria-label={`${t.titel} afvinken`}
                          className={`mt-0.5 h-5 w-5 shrink-0 rounded-full border-2 border-gray-300 hover:border-gray-900 flex items-center justify-center ${focusRing}`}>
                          {bezig === t.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3 text-transparent hover:text-gray-900" />}
                        </button>
                        <div className="min-w-0 flex-1">
                          <a href={`/admin/agenda?item=${t.id}`} className={`block text-sm font-medium text-gray-900 hover:underline rounded ${focusRing}`}>
                            {t.urgent && <Flag className="inline h-3.5 w-3.5 mr-1 text-red-600 fill-red-600 -mt-0.5" />}{t.titel}
                          </a>
                          <div className="text-xs text-gray-500 flex items-center gap-x-2 gap-y-0.5 flex-wrap mt-0.5">
                            {wanneerTekst(t) && <span className={`inline-flex items-center gap-1 ${t.groep === 'telaat' ? 'text-red-700 font-semibold' : ''}`}><Clock className="h-3 w-3" />{wanneerTekst(t)}</span>}
                            {t.link && <PaginaLink href={t.link.href} className="group inline-flex items-center gap-0.5" klik="is-link hover:underline">{t.link.label}<ArrowUpRight className="hidden h-3 w-3 group-[.is-link]:inline" /></PaginaLink>}
                            {!t.link && t.pad && <span className="truncate">{t.pad}</span>}
                            {t.van && <span>van {t.van.split(' ')[0]}</span>}
                          </div>
                          {t.nodig && <p className="mt-1 text-xs rounded-md bg-amber-50 text-amber-900 px-2 py-1">Nodig: {t.nodig.tekst}</p>}
                          {nodigVoor === t.id && (
                            <div className="mt-2 flex gap-2">
                              <input autoFocus className="input-base text-sm flex-1" value={nodig} onChange={(e) => setNodig(e.target.value)} placeholder="Wat heb je nog nodig? Bv. de login van hun CRM"
                                onKeyDown={(e) => { if (e.key === 'Enter') void stuurNodig(t); if (e.key === 'Escape') setNodigVoor(null) }} />
                              <button type="button" onClick={() => stuurNodig(t)} disabled={!nodig.trim() || bezig === t.id} className="btn-primary !py-1.5 text-sm">Sturen</button>
                            </div>
                          )}
                        </div>
                        {nodigVoor !== t.id && (
                          <button type="button" onClick={() => { setNodigVoor(t.id); setNodig('') }} title="Ik heb nog iets nodig"
                            className={`shrink-0 inline-flex items-center gap-1 rounded-lg border border-gray-200 px-2 py-1 text-xs text-gray-700 hover:border-gray-400 ${focusRing}`}>
                            <HelpCircle className="h-3.5 w-3.5" /><span className="hidden sm:inline">Nog nodig</span>
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
