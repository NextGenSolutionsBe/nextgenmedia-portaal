'use client'

import { zekerWeten } from '@/lib/bevestig'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Loader2, Sparkles, Plus, Trash2, Check, FileDown, ListChecks, CalendarPlus, RotateCcw, MessagesSquare, Undo2 } from 'lucide-react'
import { Modal, focusRing } from '@/app/admin/materiaal/dialogen'
import { INP } from '@/app/admin/instellingen/ui'
import { DicteerKnop } from '@/components/admin/dicteer-knop'
import { MailComposer } from '@/components/admin/mail-composer'
import { LaadFout } from '@/components/ui/laad-fout'
import {
  STATUS_LABEL, WIE_LABEL, nieuwId, waaromNietBevestigen, datumLang, datumKort, dagBrussel, plusDagen,
  type Sparrapport, type SparBevinding, type SparStap, type RapportStatus,
} from '@/lib/sparrapport/model'

/**
 * Het sparrapport (werking versie 3, fase 6b). Na een sessie "Maandelijks
 * sparren": notities typen of inspreken, een voorstel van de AI (bevindingen
 * en volgende stappen, elk met wat, wie en tegen wanneer), aanpassen en
 * bevestigen. Daarna de pdf, met één klik de stappen bij de klant of in de
 * Agenda, en versturen via het mailvenster. Nooit iets vanzelf.
 */

type Persoon = { id: string; naam: string }
type Data = {
  meeting: { id: string; titel: string; starts_at: string; ends_at: string; client_id: string | null; klant_naam: string; status: string; meeting_soort: string | null }
  rapport: Sparrapport | null; klant: string | null; voorbij: boolean; personen: Persoon[]; ik: string | null; magAanpassen: boolean
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { cache: 'no-store', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || 'Er ging iets mis')
  return j as T
}
const patch = <T,>(body: Record<string, unknown>) => api<T>('/api/admin/meetings/sparrapport', { method: 'PATCH', body: JSON.stringify(body) })
const lbl = 'block text-xs font-medium text-gray-700 mb-1'
const BADGE: Record<RapportStatus, string> = { concept: 'bg-gray-100 text-gray-700', bevestigd: 'bg-amber-50 text-amber-800', verstuurd: 'bg-green-50 text-green-800' }

export function SparrapportVenster({ meetingId, onSluit }: { meetingId: string; onSluit: () => void }) {
  const [d, setD] = useState<Data | null>(null)
  const [notities, setNotities] = useState('')
  const [bevindingen, setBevindingen] = useState<SparBevinding[]>([])
  const [stappen, setStappen] = useState<SparStap[]>([])
  const [vorige, setVorige] = useState<{ bevindingen: SparBevinding[]; stappen: SparStap[] } | null>(null)
  const [bezig, setBezig] = useState<string | null>(null)
  const [opgeslagen, setOpgeslagen] = useState('')
  const [mailId, setMailId] = useState<string | null>(null)

  const vul = useCallback((r: Sparrapport | null) => {
    setNotities(r?.notities ?? ''); setBevindingen(r?.bevindingen ?? []); setStappen(r?.stappen ?? [])
    setOpgeslagen(JSON.stringify([r?.notities ?? '', r?.bevindingen ?? [], r?.stappen ?? []]))
  }, [])
  const laad = useCallback(async () => {
    try {
      const j = await api<Data>(`/api/admin/meetings/sparrapport?meeting=${meetingId}`)
      setD(j); vul(j.rapport)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Laden mislukt'); onSluit() }
  }, [meetingId, onSluit, vul])
  useEffect(() => { void laad() }, [laad])

  if (!d) return <Modal titel="Sparrapport" onSluit={onSluit}><div className="py-8 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div></Modal>

  const r = d.rapport
  const status: RapportStatus = r?.status ?? 'concept'
  const bewerken = d.magAanpassen && status === 'concept' && d.voorbij
  const vuil = JSON.stringify([notities, bevindingen, stappen]) !== opgeslagen
  const sessieDag = dagBrussel(d.meeting.starts_at)
  const reden = waaromNietBevestigen({ bevindingen, stappen })
  const klantStappen = stappen.filter((s) => s.wie === 'klant')
  const onsStappen = stappen.filter((s) => s.wie === 'wij')
  const naamVan = (id: string | null) => d.personen.find((p) => p.id === id)?.naam ?? null

  const sluit = async () => { if (vuil && bewerken && !(await zekerWeten('Je wijzigingen zijn nog niet bewaard. Toch sluiten?'))) return; onSluit() }
  const doe = async (sleutel: string, f: () => Promise<void>) => {
    setBezig(sleutel)
    try { await f() } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') } finally { setBezig(null) }
  }
  const bewaar = async (): Promise<Sparrapport> => {
    const j = await patch<{ rapport: Sparrapport }>({ actie: 'bewaar', meeting: d.meeting.id, notities, bevindingen, stappen, versie: r?.versie })
    setD({ ...d, rapport: j.rapport }); vul(j.rapport)
    return j.rapport
  }
  const voorstel = () => doe('ai', async () => {
    const j = await patch<{ voorstel: { bevindingen: SparBevinding[]; stappen: SparStap[] } }>({ actie: 'voorstel', meeting: d.meeting.id, notities, bevindingen, stappen })
    setVorige({ bevindingen, stappen })
    setBevindingen(j.voorstel.bevindingen)
    setStappen(j.voorstel.stappen.map((s) => (s.wie === 'wij' && !s.persoon_id ? { ...s, persoon_id: d.ik } : s)))
    toast.success('Voorstel ingevuld. Kijk het na en pas aan; er is nog niets bewaard.')
  })
  const nieuweStap = (): SparStap => ({ id: nieuwId(), wat: '', wie: 'klant', tegen: plusDagen(sessieDag, 14), persoon_id: null, klanttaak_id: null, agenda_id: null })
  const zetStap = (id: string, w: Partial<SparStap>) => setStappen((l) => l.map((s) => (s.id === id ? { ...s, ...w, ...(w.wie === 'wij' && !s.persoon_id ? { persoon_id: d.ik } : {}) } : s)))
  const na = (j: { rapport: Sparrapport }, melding: string) => { setD({ ...d, rapport: j.rapport }); vul(j.rapport); toast.success(melding) }

  const voet = bewerken ? <>
    <button type="button" onClick={sluit} className={`btn-secondary ${focusRing}`}>Sluiten</button>
    <button type="button" disabled={!!bezig || (!vuil && !!r)} onClick={() => doe('bewaar', async () => { await bewaar(); toast.success('Concept bewaard.') })} className={`btn-secondary ${focusRing}`}>
      {bezig === 'bewaar' ? <Loader2 className="h-4 w-4 animate-spin" /> : null}Concept bewaren
    </button>
    <button type="button" disabled={!!bezig || !!reden} title={reden ?? undefined} onClick={() => doe('bevestig', async () => { const x = await bewaar(); na(await patch<{ rapport: Sparrapport }>({ actie: 'bevestig', rapport: x.id }), 'Bevestigd. De pdf staat klaar; versturen kan nu.') })} className={`btn-primary ${focusRing}`}>
      {bezig === 'bevestig' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Bevestigen
    </button>
  </> : <button type="button" onClick={onSluit} className={`btn-secondary ${focusRing}`}>Sluiten</button>

  return (
    <Modal breed titel={<span className="flex items-center gap-2 flex-wrap">{r?.titel ?? 'Sparrapport'}<span className={`status-badge ${BADGE[status]}`}>{r ? STATUS_LABEL[status] : 'Nieuw'}</span></span>}
      sub={`${d.klant ?? d.meeting.klant_naam} · sessie van ${datumLang(sessieDag)}`} onSluit={sluit} voet={voet}>
      {!d.voorbij && <p className="text-sm text-gray-600">De sessie is nog niet voorbij. Het rapport maak je erna.</p>}

      {bewerken ? (
        <>
          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label className={lbl} htmlFor="spar-notities">Notities van de sessie <span className="font-normal text-gray-500">(intern, de klant ziet ze nooit)</span></label>
              <DicteerKnop zet={setNotities} context={d.klant} klein />
            </div>
            <textarea id="spar-notities" rows={6} className={INP} value={notities} maxLength={30000} onChange={(e) => setNotities(e.target.value)} placeholder="Wat bespraken jullie? Wat viel op? Wat spraken jullie af?" />
            <div className="flex items-center gap-2 flex-wrap mt-2">
              <button type="button" disabled={!!bezig || notities.replace(/\s/g, '').length < 40} onClick={voorstel} className={`btn-secondary text-xs ${focusRing}`}>
                {bezig === 'ai' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}Voorstel uit de notities
              </button>
              {vorige && <button type="button" onClick={() => { setBevindingen(vorige.bevindingen); setStappen(vorige.stappen); setVorige(null) }} className={`text-xs underline underline-offset-2 inline-flex items-center gap-1 ${focusRing}`}><Undo2 className="h-3 w-3" />Ongedaan maken</button>}
              <span className="text-[11px] text-gray-500">Enkel een voorstel: wat er al staat, blijft staan.</span>
            </div>
          </div>

          <section className="space-y-2">
            <h3 className="text-sm font-semibold">Bevindingen</h3>
            {bevindingen.length === 0 && <p className="text-xs text-gray-500">Nog geen bevindingen.</p>}
            {bevindingen.map((b, i) => (
              <div key={b.id} className="flex gap-1.5 items-start">
                <textarea rows={2} className={INP} value={b.tekst} maxLength={1000} aria-label={`Bevinding ${i + 1}`} onChange={(e) => setBevindingen((l) => l.map((x) => (x.id === b.id ? { ...x, tekst: e.target.value } : x)))} />
                <button type="button" onClick={() => setBevindingen((l) => l.filter((x) => x.id !== b.id))} className={`h-9 w-9 shrink-0 inline-flex items-center justify-center rounded-lg text-gray-400 hover:bg-red-50 hover:text-red-600 ${focusRing}`} aria-label="Bevinding weghalen"><Trash2 className="h-4 w-4" /></button>
              </div>
            ))}
            <button type="button" onClick={() => setBevindingen((l) => [...l, { id: nieuwId(), tekst: '' }])} className={`text-xs font-medium underline underline-offset-2 inline-flex items-center gap-1 ${focusRing}`}><Plus className="h-3 w-3" />Bevinding</button>
          </section>

          <section className="space-y-2">
            <h3 className="text-sm font-semibold">Volgende stappen</h3>
            {stappen.length === 0 && <p className="text-xs text-gray-500">Nog geen stappen.</p>}
            {stappen.map((s, i) => (
              <div key={s.id} className="rounded-xl border border-gray-100 p-2.5 space-y-2">
                <div className="flex gap-1.5 items-start">
                  <input className={INP} value={s.wat} maxLength={300} placeholder="Wat" aria-label={`Stap ${i + 1}: wat`} onChange={(e) => zetStap(s.id, { wat: e.target.value })} />
                  <button type="button" onClick={() => setStappen((l) => l.filter((x) => x.id !== s.id))} className={`h-9 w-9 shrink-0 inline-flex items-center justify-center rounded-lg text-gray-400 hover:bg-red-50 hover:text-red-600 ${focusRing}`} aria-label="Stap weghalen"><Trash2 className="h-4 w-4" /></button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <select className={INP} value={s.wie} aria-label={`Stap ${i + 1}: wie`} onChange={(e) => zetStap(s.id, { wie: e.target.value === 'wij' ? 'wij' : 'klant' })}>
                    <option value="klant">{WIE_LABEL.klant}</option>
                    <option value="wij">{WIE_LABEL.wij}</option>
                  </select>
                  <input type="date" className={`${INP} ${s.tegen ? '' : 'border-amber-300'}`} value={s.tegen ?? ''} aria-label={`Stap ${i + 1}: tegen wanneer`} onChange={(e) => zetStap(s.id, { tegen: e.target.value || null })} />
                  {s.wie === 'wij' && (
                    <select className={`${INP} col-span-2 sm:col-span-1`} value={s.persoon_id ?? ''} aria-label={`Stap ${i + 1}: wie van ons`} onChange={(e) => zetStap(s.id, { persoon_id: e.target.value || null })}>
                      <option value="">Wie van ons?</option>
                      {d.personen.map((p) => <option key={p.id} value={p.id}>{p.naam}</option>)}
                    </select>
                  )}
                </div>
              </div>
            ))}
            <button type="button" onClick={() => setStappen((l) => [...l, nieuweStap()])} className={`text-xs font-medium underline underline-offset-2 inline-flex items-center gap-1 ${focusRing}`}><Plus className="h-3 w-3" />Stap</button>
          </section>
          {reden && (bevindingen.length > 0 || stappen.length > 0) && <p className="text-xs text-amber-800" role="status">{reden}</p>}
        </>
      ) : r ? (
        <>
          {r.bevindingen.length > 0 && (
            <section>
              <h3 className="text-sm font-semibold mb-1.5">Bevindingen</h3>
              <ul className="list-disc pl-5 space-y-1 text-sm">{r.bevindingen.map((b) => <li key={b.id} className="whitespace-pre-wrap">{b.tekst}</li>)}</ul>
            </section>
          )}
          {r.stappen.length > 0 && (
            <section>
              <h3 className="text-sm font-semibold mb-1.5">Volgende stappen</h3>
              <ul className="divide-y divide-gray-100 border-y border-gray-100">
                {r.stappen.map((s) => (
                  <li key={s.id} className="py-2 flex flex-wrap gap-x-3 gap-y-0.5 text-sm">
                    <span className="flex-1 min-w-[12rem]">{s.wat}</span>
                    <span className="text-xs text-gray-600 whitespace-nowrap">{s.wie === 'wij' ? (naamVan(s.persoon_id) ?? WIE_LABEL.wij) : WIE_LABEL.klant}{s.tegen ? ` · ${datumKort(s.tegen)}` : ''}{(s.wie === 'klant' ? s.klanttaak_id : s.agenda_id) ? ' · taak gemaakt' : ''}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {r.notities && <details className="rounded-lg border border-gray-200"><summary className={`px-3 py-2 text-xs font-medium cursor-pointer ${focusRing}`}>Notities (intern)</summary><p className="px-3 pb-3 text-sm whitespace-pre-wrap text-gray-700">{r.notities}</p></details>}

          {status === 'concept' && <p className="text-xs text-gray-500">Concept: nog niet bevestigd.</p>}
          {status !== 'concept' && <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!!bezig} onClick={() => doe('pdf', async () => { const j = await api<{ url: string }>(`/api/admin/meetings/sparrapport?pdf=${r.id}`); window.open(j.url, '_blank', 'noopener') })} className={`btn-secondary text-xs ${focusRing}`}>
              {bezig === 'pdf' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />}Pdf bekijken
            </button>
            {d.magAanpassen && klantStappen.some((s) => !s.klanttaak_id) && (
              <button type="button" disabled={!!bezig} onClick={() => doe('klant', async () => { const j = await patch<{ rapport: Sparrapport; nieuw: number }>({ actie: 'klanttaken', rapport: r.id }); na(j, j.nieuw ? `${j.nieuw} ${j.nieuw === 1 ? 'taak staat' : 'taken staan'} bij de klant.` : 'Die taken stonden er al.') })} className={`btn-secondary text-xs ${focusRing}`}>
                {bezig === 'klant' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ListChecks className="h-3.5 w-3.5" />}Bij de taken van de klant zetten ({klantStappen.filter((s) => !s.klanttaak_id).length})
              </button>
            )}
            {d.magAanpassen && onsStappen.some((s) => !s.agenda_id) && (
              <button type="button" disabled={!!bezig} onClick={() => doe('agenda', async () => { const j = await patch<{ rapport: Sparrapport; nieuw: number }>({ actie: 'agenda', rapport: r.id }); na(j, `${j.nieuw} ${j.nieuw === 1 ? 'taak staat' : 'taken staan'} in de agenda.`) })} className={`btn-secondary text-xs ${focusRing}`}>
                {bezig === 'agenda' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CalendarPlus className="h-3.5 w-3.5" />}Onze stappen in de agenda ({onsStappen.filter((s) => !s.agenda_id).length})
              </button>
            )}
            {d.magAanpassen && <MailComposer context={{ type: 'sparrapport', rapportId: r.id }} label={status === 'verstuurd' ? 'Opnieuw versturen' : 'Versturen'} className={`btn-primary text-xs ${focusRing}`}
              onSent={(x) => { setMailId(x.id); void laad() }} />}
            {d.magAanpassen && status === 'bevestigd' && (
              <button type="button" disabled={!!bezig} onClick={() => doe('heropen', async () => na(await patch<{ rapport: Sparrapport }>({ actie: 'heropen', rapport: r.id }), 'Je kan het rapport weer aanpassen.'))} className={`text-xs underline underline-offset-2 inline-flex items-center gap-1 ${focusRing}`}>
                <RotateCcw className="h-3 w-3" />Opnieuw openen
              </button>
            )}
          </div>}
          {status === 'bevestigd' && !mailId && <p className="text-[11px] text-gray-500">De klant ziet het rapport pas in de klantapp nadat je het verstuurt.</p>}
          {status === 'bevestigd' && mailId && (
            <p className="text-xs text-amber-800 flex items-center gap-2 flex-wrap" role="alert">De mail is vertrokken, maar het rapport staat nog niet in de klantapp.
              <button type="button" disabled={!!bezig} onClick={() => doe('verstuurd', async () => na(await patch<{ rapport: Sparrapport }>({ actie: 'verstuurd', rapport: r.id, email_id: mailId }), 'Het rapport staat in de klantapp.'))} className={`underline ${focusRing}`}>Opnieuw proberen</button>
            </p>
          )}
          {status === 'verstuurd' && r.verstuurd_op && <p className="text-[11px] text-gray-500">Verstuurd op {new Date(r.verstuurd_op).toLocaleString('nl-BE', { timeZone: 'Europe/Brussels', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}{r.verstuurd_door ? ` door ${r.verstuurd_door}` : ''}. De klant vindt het in de klantapp bij Consultancy.</p>}
        </>
      ) : <p className="text-sm text-gray-500">Nog geen rapport.</p>}
    </Modal>
  )
}

type Sessie = { id: string; titel: string; starts_at: string; ends_at: string; voorbij: boolean; rapport: { id: string; status: RapportStatus; verstuurd_op: string | null; titel: string } | null }

/**
 * Klantfiche: de sparsessies van de klant met hun rapport, en de knop Rapport
 * opmaken na een sessie. Enkel zichtbaar als er sparsessies zijn en je de
 * Meeting Inplanner mag zien.
 */
export function SparrapportenKaart({ clientId }: { clientId: string }) {
  const [a, setA] = useState<{ sessies: Sessie[]; magAanpassen: boolean } | null>(null)
  const [mislukt, setMislukt] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const laad = useCallback(() => {
    fetch(`/api/admin/meetings/sparrapport?klant=${clientId}`, { cache: 'no-store' })
      .then(async (r) => { setMislukt(r.status >= 500); if (r.ok) setA(await r.json()) })
      .catch(() => setMislukt(true))
  }, [clientId])
  useEffect(() => { laad() }, [laad])
  if (!a && mislukt) return <div className="card-base"><LaadFout klein opnieuw={laad} tekst="De sparsessies konden even niet geladen worden." /></div>
  if (!a?.sessies.length) return null
  const teMaken = a.sessies.filter((s) => s.voorbij && s.rapport?.status !== 'verstuurd').length
  return (
    <div className="card-base space-y-3">
      <h2 className="font-semibold text-sm text-gray-900 flex items-center gap-2"><MessagesSquare className="h-4 w-4 text-gray-400" />Sparsessies{teMaken > 0 && <span className="status-badge bg-amber-50 text-amber-800">{teMaken} rapport{teMaken === 1 ? '' : 'en'} te versturen</span>}</h2>
      <ul className="divide-y divide-gray-100">
        {a.sessies.slice(0, 6).map((s) => (
          <li key={s.id} className="py-2 flex items-center gap-2 flex-wrap">
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium truncate">{datumLang(dagBrussel(s.starts_at))}</div>
              <div className="text-xs text-gray-500">{!s.voorbij ? 'Nog niet voorbij' : s.rapport ? STATUS_LABEL[s.rapport.status] : 'Nog geen rapport'}</div>
            </div>
            {s.voorbij && (s.rapport || a.magAanpassen) && (
              <button type="button" onClick={() => setOpen(s.id)} className={`${s.rapport ? 'btn-secondary' : 'btn-primary'} !px-2.5 !py-1 text-xs ${focusRing}`}>{s.rapport ? 'Openen' : 'Rapport opmaken'}</button>
            )}
          </li>
        ))}
      </ul>
      {open && <SparrapportVenster meetingId={open} onSluit={() => { setOpen(null); laad() }} />}
    </div>
  )
}
