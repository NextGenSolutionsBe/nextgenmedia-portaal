'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Loader2, X, RefreshCw, Link2, FileSpreadsheet, ExternalLink, Pause, Play, Plus } from 'lucide-react'
import { LaadFout } from '@/components/ui/laad-fout'
import { DatumInvoer } from '@/components/ui/datum-invoer'

type Recent = { naam: string | null; status: string; opdracht_id: string | null; lead_op: string | null; fout: string | null }
type Bron = {
  id: string; naam: string; link: string; bedrijf: string; vanaf: string | null; actief: boolean
  gekoppeld: boolean; account_email: string | null; laatst_gelezen_op: string | null; laatste_fout: string | null
  rijen_gezien: number | null; telling: Record<string, number>; recent: Recent[]
}

const STATUS: Record<string, string> = {
  kaart: 'Nieuwe kaart', notitie: 'Notitie op een lopende kaart', test: 'Testlead van Meta (niet op het bord)',
  te_oud: 'Van vóór de startdatum', fout: 'Lukte niet', bezig: 'Bezig',
}
const BEDRIJF: Record<string, string> = { nextgenmedia: 'NextGenMedia', nextgensolutions: 'NextGenSolutions' }

const tijd = (iso: string | null) => (iso ? new Intl.DateTimeFormat('nl-BE', { timeZone: 'Europe/Brussels', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) : '')
const dag = (iso: string | null) => (iso ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Brussels', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso)) : '')

/**
 * Leads uit Meta-advertenties (8 dec 2026). Meta zet elke lead in een Google-blad;
 * de app leest dat blad om de 5 minuten en zet nieuwe leads in Afspraak. Hier
 * koppel je het blad met Google (enkel leesrecht) en zie je wat er binnenkwam.
 */
export function MetaLeadsVenster({ onClose }: { onClose: () => void }) {
  const [bronnen, setBronnen] = useState<Bron[]>([])
  const [googleKlaar, setGoogleKlaar] = useState(true)
  const [laden, setLaden] = useState(true)
  // Nog niets kunnen lezen is niet "nog geen blad gekoppeld".
  const [geladen, setGeladen] = useState(false)
  const [bezig, setBezig] = useState<string | null>(null)
  const [nieuw, setNieuw] = useState<{ link: string; bedrijf: string } | null>(null)

  const laad = useCallback(async () => {
    try {
      const r = await fetch('/api/admin/leads/bronnen', { cache: 'no-store' })
      const j = await r.json(); if (!r.ok) throw new Error(j.error)
      setBronnen(j.bronnen ?? []); setGoogleKlaar(j.googleKlaar !== false); setGeladen(true)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Laden mislukt') } finally { setLaden(false) }
  }, [])
  useEffect(() => { void laad() }, [laad])

  const post = async (body: Record<string, unknown>, sleutel: string) => {
    setBezig(sleutel)
    try {
      const r = await fetch('/api/admin/leads/bronnen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await r.json(); if (!r.ok) throw new Error(j.error)
      return j
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt'); return null } finally { setBezig(null) }
  }

  const lees = async (b: Bron) => {
    const j = await post({ actie: 'lees', id: b.id }, `lees:${b.id}`)
    if (j?.uitkomst) {
      const u = j.uitkomst as { kaarten: number; notities: number; fout?: string }
      if (u.fout) toast.error(u.fout)
      else toast.success(u.kaarten || u.notities ? `${u.kaarten} nieuwe kaart${u.kaarten === 1 ? '' : 'en'}${u.notities ? `, ${u.notities} notitie${u.notities === 1 ? '' : 's'}` : ''}.` : 'Gelezen. Geen nieuwe leads.')
    }
    await laad()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/30">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-xl max-h-[90dvh] flex flex-col overflow-hidden">
        <div className="flex items-start justify-between gap-3 p-5 border-b border-gray-100">
          <div>
            <h3 className="font-semibold text-gray-900 flex items-center gap-2"><FileSpreadsheet className="h-4 w-4 text-gray-400" />Leads uit Meta</h3>
            <p className="text-sm text-gray-600 mt-0.5">Elke lead uit het Google-blad komt om de 5 minuten als kaart in Afspraak.</p>
          </div>
          <button onClick={onClose} className="h-7 w-7 flex items-center justify-center rounded-lg hover:bg-gray-100" aria-label="Sluiten"><X className="h-4 w-4" /></button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {laden ? <div className="py-10 text-center text-gray-400"><Loader2 className="h-5 w-5 animate-spin mx-auto" /></div> : !geladen ? <LaadFout klein opnieuw={laad} /> : (
            <>
              {!googleKlaar && <p className="text-sm rounded-lg border border-amber-200 bg-amber-50 text-amber-900 px-3 py-2">Google is nog niet ingesteld op de server (GOOGLE_CLIENT_ID en GOOGLE_CLIENT_SECRET).</p>}
              {bronnen.length === 0 && <p className="text-sm text-gray-500">Nog geen blad gekoppeld.</p>}
              {bronnen.map((b) => {
                const t = b.telling
                return (
                  <div key={b.id} className="rounded-xl border border-gray-200 p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium text-gray-900 truncate">{b.naam}</div>
                        <a href={b.link} target="_blank" rel="noreferrer" className="text-xs text-gray-500 hover:text-black inline-flex items-center gap-1">Blad openen <ExternalLink className="h-3 w-3" /></a>
                      </div>
                      <span className="text-[11px] rounded-full border border-gray-200 px-2 py-0.5 text-gray-600 whitespace-nowrap">{BEDRIJF[b.bedrijf] ?? b.bedrijf}</span>
                    </div>

                    {!b.gekoppeld ? (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                        Nog niet gekoppeld. Log in met het Google-account dat het blad bezit; de app krijgt enkel leesrecht.
                      </div>
                    ) : b.laatste_fout ? (
                      <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 break-words">{b.laatste_fout}</div>
                    ) : (
                      <p className="text-sm text-gray-600">
                        Gekoppeld{b.account_email ? ` als ${b.account_email}` : ''}{b.laatst_gelezen_op ? ` · laatst gelezen ${tijd(b.laatst_gelezen_op)}` : ''}{!b.actief ? ' · gepauzeerd' : ''}
                      </p>
                    )}

                    <div className="flex flex-wrap gap-2">
                      <a href={`/api/admin/leads/bronnen/koppel?id=${b.id}`} className={b.gekoppeld && !b.laatste_fout ? 'btn-secondary text-sm' : 'btn-primary text-sm'}>
                        <Link2 className="h-4 w-4" />{b.gekoppeld ? 'Opnieuw koppelen' : 'Koppelen met Google'}
                      </a>
                      {b.gekoppeld && (
                        <button onClick={() => lees(b)} disabled={!!bezig} className="btn-secondary text-sm">
                          {bezig === `lees:${b.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}Nu lezen
                        </button>
                      )}
                      <button onClick={async () => { if (await post({ actie: 'wijzig', id: b.id, actief: !b.actief }, `actief:${b.id}`)) await laad() }} disabled={!!bezig} className="btn-secondary text-sm">
                        {b.actief ? <><Pause className="h-4 w-4" />Pauzeren</> : <><Play className="h-4 w-4" />Aanzetten</>}
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <label className="block">
                        <span className="block text-xs font-medium text-gray-600 mb-1">Bedrijf</span>
                        <select className="input-base" value={b.bedrijf} onChange={async (e) => { if (await post({ actie: 'wijzig', id: b.id, bedrijf: e.target.value }, `bedrijf:${b.id}`)) await laad() }}>
                          <option value="nextgenmedia">NextGenMedia</option>
                          <option value="nextgensolutions">NextGenSolutions</option>
                        </select>
                      </label>
                      <label className="block">
                        <span className="block text-xs font-medium text-gray-600 mb-1">Leads vanaf</span>
                        <DatumInvoer className="input-base" waarde={dag(b.vanaf)} leegMag onKies={async (v) => { if (await post({ actie: 'wijzig', id: b.id, vanaf: v || null }, `vanaf:${b.id}`)) await laad() }} />
                      </label>
                    </div>

                    {(t.kaart || t.notitie || t.test || t.fout) ? (
                      <p className="text-xs text-gray-500">
                        {[t.kaart && `${t.kaart} nieuwe kaart${t.kaart === 1 ? '' : 'en'}`, t.notitie && `${t.notitie} op een lopende kaart`, t.test && `${t.test} testlead${t.test === 1 ? '' : 's'}`, t.fout && `${t.fout} mislukt`].filter(Boolean).join(' · ')}
                      </p>
                    ) : null}

                    {b.recent.length > 0 && (
                      <ul className="divide-y divide-gray-100 border-t border-gray-100">
                        {b.recent.map((r, i) => (
                          <li key={i} className="py-1.5 flex items-center justify-between gap-2 text-sm">
                            <span className="min-w-0 truncate">
                              {r.opdracht_id ? <a href={`/admin/opdrachten?opdracht=${r.opdracht_id}`} className="font-medium text-gray-900 hover:underline">{r.naam ?? 'Lead'}</a> : <span className="text-gray-700">{r.naam ?? 'Lead'}</span>}
                              <span className="text-gray-400"> · {tijd(r.lead_op)}</span>
                            </span>
                            <span className={`text-xs whitespace-nowrap ${r.status === 'fout' ? 'text-red-700' : 'text-gray-500'}`} title={r.fout ?? undefined}>{STATUS[r.status] ?? r.status}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )
              })}

              {nieuw ? (
                <div className="rounded-xl border border-gray-200 p-4 space-y-2">
                  <input className="input-base" placeholder="Link van het Google-blad" value={nieuw.link} onChange={(e) => setNieuw({ ...nieuw, link: e.target.value })} />
                  <select className="input-base" value={nieuw.bedrijf} onChange={(e) => setNieuw({ ...nieuw, bedrijf: e.target.value })}>
                    <option value="nextgenmedia">NextGenMedia</option>
                    <option value="nextgensolutions">NextGenSolutions</option>
                  </select>
                  <div className="flex gap-2">
                    <button className="btn-primary text-sm" disabled={!nieuw.link.trim() || !!bezig} onClick={async () => {
                      if (await post({ actie: 'nieuw', link: nieuw.link, bedrijf: nieuw.bedrijf, naam: nieuw.bedrijf === 'nextgensolutions' ? 'NextGenSolutions – Meta leads' : 'NextGenMedia – Meta leads' }, 'nieuw')) { setNieuw(null); await laad() }
                    }}>{bezig === 'nieuw' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}Toevoegen</button>
                    <button className="btn-secondary text-sm" onClick={() => setNieuw(null)}>Annuleer</button>
                  </div>
                </div>
              ) : (
                <button className="text-sm text-gray-600 hover:text-black inline-flex items-center gap-1" onClick={() => setNieuw({ link: '', bedrijf: 'nextgenmedia' })}><Plus className="h-4 w-4" />Ander blad toevoegen</button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
