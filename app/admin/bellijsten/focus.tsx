'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import { AlertTriangle, Archive, ArchiveRestore, CalendarCheck, CalendarClock, ChevronLeft, ChevronRight, ExternalLink, Loader2, Mail, MailCheck, MapPin, PhoneOff, RotateCcw, Send, ThumbsDown, X } from 'lucide-react'
import { NaarBody } from '@/components/admin/naar-body'
import { Modal } from '@/app/admin/materiaal/dialogen'
import { statusVan, telefoonNummers, UITKOMST_LABEL, BEL_BEDRIJVEN, type BelBedrijf } from '@/lib/bellijsten/model'
import { api, post, BelLinks, DubbelControle, DubbelLijst, StandChip, datumUur, focusRing, hostVan, type Lead, type Lijst, type Rechten, type AgendaLijsten } from './gedeeld'
import { toast } from 'sonner'
import { useUitkomsten, GeenInteresseForm, TerugbellenForm, AfspraakPlanner } from './uitkomsten'
import { BelKlok } from './belklok'
import { VerstuurdeMails } from './verstuurde-mails'
import { cn } from '@/lib/utils'
import { useEenTegelijk } from '@/lib/een-tegelijk'
import { LaadFout } from '@/components/ui/laad-fout'
import { PaginaLink } from '@/components/admin/mijn-modules'

type Notitie = { id: string; soort: string; uitkomst: string | null; tekst: string | null; door: string | null; created_at: string }
type Modus = null | 'geen' | 'terug' | 'afspraak' | 'dubbel' | 'mailKies' | 'mail' | 'naMail'

// Het mailvenster pas laden als je het opent.
const MailDialog = dynamic(() => import('@/components/admin/mail-composer').then((m) => m.MailDialog), { ssr: false, loading: () => null })

/** Een smal scherm (gsm): de uitkomsten vast onderaan, binnen bereik van je duim. */
function useGsm() {
  const [gsm, setGsm] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)')
    const zet = () => setGsm(mq.matches)
    zet(); mq.addEventListener('change', zet)
    return () => mq.removeEventListener('change', zet)
  }, [])
  return gsm
}

const isTypen = (t: EventTarget | null) => {
  const el = t as HTMLElement | null
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)
}

/**
 * Focus mode: één bedrijf tegelijk, alles erop en eraan, met sneltoetsen.
 * De rij is een vaste momentopname van de lijst, zodat een gebelde lead op
 * zijn plek blijft en ← terug kan.
 */
export function FocusMode({ lijst, leads, ids, start, vandaag, agendaLijsten, vast, terug, rechten, onVeranderd, onSluit, eenmalig = false, onAgenda }: {
  lijst: Lijst; leads: Lead[]; ids: string[]; start: number; vandaag: string; agendaLijsten: AgendaLijsten; vast: BelBedrijf | null; terug: string | null; rechten: Rechten
  onVeranderd: () => void; onSluit: () => void
  /** Eén lead, vanuit een terugbeltaak in de agenda: na de uitkomst sluit focus mode (geen volgende). */
  eenmalig?: boolean
  /** Al in de agenda: na de keuze van het bedrijf meteen daar een vrij moment kiezen. */
  onAgenda?: (bedrijf: BelBedrijf) => void
}) {
  const [i, setI] = useState(Math.min(Math.max(0, start), Math.max(0, ids.length - 1)))
  const [modus, setModus] = useState<Modus>(null)
  const [klaar, setKlaar] = useState(false)
  const [notities, setNotities] = useState<Notitie[] | null>(null)
  /** De geschiedenis is niet te lezen: dan nooit "Nog niet gebeld". */
  const [nietGelezen, setNietGelezen] = useState(false)
  const [opnieuw, setOpnieuw] = useState(0)
  const perId = useMemo(() => new Map(leads.map((l) => [l.id, l])), [leads])
  const lead = perId.get(ids[i]) ?? null
  const u = useUitkomsten(onVeranderd)
  const gsm = useGsm()
  // Mail vanuit de bellijst: voor welk bedrijf (de lijst zegt het, anders kiezen) en of hij vertrok.
  const [mailMerk, setMailMerk] = useState<BelBedrijf | null>(null)
  const [gemaild, setGemaild] = useState(false)
  const [mailTeller, setMailTeller] = useState(0)
  const mailen = useCallback(() => {
    setGemaild(false)
    const vastMerk = vast ?? (lijst.bedrijf === 'nextgenmedia' || lijst.bedrijf === 'nextgensolutions' ? lijst.bedrijf : null)
    if (vastMerk) { setMailMerk(vastMerk); setModus('mail') } else setModus('mailKies')
  }, [vast, lijst.bedrijf])

  const volgende = useCallback(() => {
    setModus(null)
    if (eenmalig) { onSluit(); return }
    if (i >= ids.length - 1) setKlaar(true)
    else setI(i + 1)
  }, [i, ids.length, eenmalig, onSluit])
  const vorige = useCallback(() => { setModus(null); setKlaar(false); setI((x) => Math.max(0, x - 1)) }, [])

  useEffect(() => {
    if (!lead) return
    setNotities(null); setNietGelezen(false)
    let weg = false
    api<{ notities: Notitie[] }>(`/api/admin/bellijsten?notities=${lead.id}`).then((r) => { if (!weg) setNotities(r.notities) }).catch(() => { if (!weg) setNietGelezen(true) })
    return () => { weg = true }
  }, [lead?.id, lead?.gebeld_aantal, lead?.opvolgen_op, opnieuw]) // eslint-disable-line react-hooks/exhaustive-deps

  // Scrollen van de pagina eronder uit zolang focus mode open is.
  useEffect(() => {
    const oud = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = oud }
  }, [])

  const status = lead ? statusVan(lead) : null
  const kan = rechten.aanpassen && !lead?.gearchiveerd_op && (status === 'te_bellen' || status === 'terugbellen')

  /** Archiveren (blijft bestaan en telt als duplicaat) of terug in de lijst, met Ongedaan maken. */
  const archiveer = useCallback(async (terug: boolean) => {
    if (!lead) return
    try {
      await post({ actie: terug ? 'uit_archief' : 'archiveer', ids: [lead.id] })
      toast.success(terug ? `${lead.naam} staat terug in de lijst.` : `${lead.naam} gearchiveerd. Telt nog als duplicaat.`, {
        action: { label: 'Ongedaan maken', onClick: () => { post({ actie: terug ? 'archiveer' : 'uit_archief', ids: [lead.id] }).then(() => onVeranderd()).catch((e) => toast.error(e instanceof Error ? e.message : 'Ongedaan maken lukte niet.')) } },
      })
      onVeranderd()
      if (!terug) volgende()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Archiveren lukte niet.') }
  }, [lead, onVeranderd, volgende])

  // Eén tik = één belletje, ook als iemand twee keer tikt voor de volgende lead er staat.
  const nietOpgenomen = useEenTegelijk(async () => { if (lead && await u.nietOpgenomen(lead)) volgende() })

  useEffect(() => {
    const toets = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypen(e.target)) return
      if (modus === 'afspraak' || modus === 'dubbel' || modus === 'mail' || modus === 'mailKies') return
      const k = e.key.toLowerCase()
      if (k === 'escape') { e.preventDefault(); if (modus) setModus(null); else onSluit(); return }
      if (modus) return
      if (eenmalig && (k === 'arrowright' || k === 'j' || k === 'arrowleft' || k === 'k')) return
      if (k === 'arrowright' || k === 'j') { e.preventDefault(); volgende(); return }
      if (k === 'arrowleft' || k === 'k') { e.preventDefault(); vorige(); return }
      // Een toets die ingedrukt blijft, geldt één keer.
      if (!lead || klaar || e.repeat) return
      if (k === 'b') {
        const n = telefoonNummers(lead.telefoon)[0]
        if (n) { e.preventDefault(); window.location.href = `tel:${n.tel}` }
        return
      }
      if (!kan) return
      if (k === 'n') { e.preventDefault(); void nietOpgenomen() }
      else if (k === 'g') { e.preventDefault(); setModus('geen') }
      else if (k === 't') { e.preventDefault(); setModus('terug') }
      else if (k === 'a') { e.preventDefault(); setModus('afspraak') }
      else if (k === 'e') { e.preventDefault(); mailen() }
    }
    window.addEventListener('keydown', toets)
    return () => window.removeEventListener('keydown', toets)
  }, [modus, lead, klaar, kan, volgende, vorige, onSluit, nietOpgenomen, mailen, eenmalig])

  const extra = lead?.extra ? Object.entries(lead.extra).filter(([, v]) => v) : []
  const adres = lead ? [lead.adres, lead.gemeente].filter(Boolean).join(', ') : ''

  return (
    <NaarBody>
      <div className="fixed inset-0 z-40 bg-gray-50 overflow-y-auto" role="dialog" aria-modal="true" aria-label={`Focus mode: ${lijst.naam}`}>
        <div className="sticky top-0 z-10 border-b border-gray-200 bg-white/90 backdrop-blur">
          <div className="max-w-4xl mx-auto px-3 sm:px-4 py-2.5 sm:py-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="min-w-0 flex-1">
              <div className="label-mono hidden sm:block">{eenmalig ? 'Terugbellen' : 'Focus mode'}</div>
              <div className="font-semibold truncate">{lijst.naam}</div>
            </div>
            {/* Op de gsm de belklok op een eigen regel, zodat de naam van de lijst leesbaar blijft. */}
            <div className="order-last basis-full sm:order-none sm:basis-auto"><BelKlok lijstId={lijst.id} klein /></div>
            {!eenmalig && <span className="text-sm tabular-nums text-gray-600">{Math.min(i + 1, ids.length)} / {ids.length}</span>}
            <button type="button" onClick={onSluit} className={cn('h-9 w-9 rounded-full hover:bg-gray-100 inline-flex items-center justify-center', focusRing)} aria-label="Focus mode sluiten (Esc)"><X className="h-5 w-5" /></button>
          </div>
          <div className="h-1 bg-gray-100"><div className="h-full bg-gray-900 transition-all" style={{ width: `${ids.length ? ((klaar ? ids.length : i) / ids.length) * 100 : 0}%` }} /></div>
        </div>

        <div className={cn('max-w-4xl mx-auto px-3 sm:px-4 py-4 sm:py-6 space-y-4', gsm && lead && !klaar && (kan || modus === 'geen' || modus === 'terug' || modus === 'naMail') && 'pb-72')}>
          {klaar || !lead ? (
            <div className="card-base text-center py-12 space-y-3">
              <div className="text-xl font-semibold">{klaar ? 'Klaar met deze rij' : 'Deze lead staat niet meer in de lijst'}</div>
              <p className="text-sm text-gray-500">{klaar ? 'Iedereen in deze rij is aan de beurt geweest.' : 'Ga verder met de volgende.'}</p>
              <div className="flex justify-center gap-2">
                <button type="button" onClick={vorige} className="btn-secondary"><ChevronLeft className="h-4 w-4" />Vorige</button>
                {klaar ? <button type="button" onClick={onSluit} className="btn-primary">Terug naar de lijst</button> : <button type="button" onClick={volgende} className="btn-primary">Volgende<ChevronRight className="h-4 w-4" /></button>}
              </div>
            </div>
          ) : (
            <>
              <div className="card-base space-y-4 !p-4 sm:!p-6">
                <div className="flex flex-wrap items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <h2 className="text-2xl sm:text-3xl font-bold leading-tight break-words">{lead.naam}</h2>
                    <div className="text-sm text-gray-500 mt-1">{[lead.sector, lead.gemeente].filter(Boolean).join(' · ') || ' '}</div>
                  </div>
                  <StandChip lead={lead} vandaag={vandaag} />
                </div>

                {lead.dubbels.length > 0 && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 flex flex-wrap items-start gap-3">
                    <AlertTriangle className="h-5 w-5 text-amber-500 shrink-0" fill="currentColor" stroke="white" strokeWidth={1.5} />
                    <div className="flex-1 min-w-0"><div className="text-sm font-semibold text-amber-900 mb-1">Mogelijke duplicaat</div><DubbelLijst dubbels={lead.dubbels} /></div>
                    {rechten.aanpassen && <button type="button" onClick={() => setModus('dubbel')} className="btn-secondary px-3 py-1.5 text-xs">Controleren</button>}
                  </div>
                )}

                <div className="grid sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <div className="label-mono">Verantwoordelijke</div>
                    <div className="text-lg font-semibold">{lead.contactpersoon ?? <span className="text-gray-400 font-normal">Niet gekend</span>}</div>
                    {lead.functie && <div className="text-sm text-gray-500">{lead.functie}</div>}
                  </div>
                  <div className="space-y-2">
                    <div className="label-mono">Bellen <span className="hidden sm:inline normal-case tracking-normal text-gray-400">(B)</span></div>
                    <BelLinks telefoon={lead.telefoon} groot />
                  </div>
                </div>

                <div className="grid sm:grid-cols-3 gap-2 sm:gap-3 text-sm">
                  <Gegeven icoon={<Mail className="h-4 w-4" />} label="E-mail">{lead.email ? <a href={`mailto:${lead.email}`} className="hover:underline break-all">{lead.email}</a> : null}</Gegeven>
                  <Gegeven icoon={<ExternalLink className="h-4 w-4" />} label="Website">{lead.website ? <a href={lead.website} target="_blank" rel="noopener noreferrer" className="hover:underline break-all">{hostVan(lead.website)}</a> : null}</Gegeven>
                  <Gegeven icoon={<MapPin className="h-4 w-4" />} label="Adres">{adres || null}</Gegeven>
                </div>

                {(lead.notitie || extra.length > 0 || lead.btw_nummer) && (
                  <div className="rounded-xl bg-gray-50 p-3 space-y-1.5 text-sm">
                    {lead.notitie && <p className="whitespace-pre-line">{lead.notitie}</p>}
                    {lead.btw_nummer && <div><span className="text-gray-500">Btw-nummer:</span> {lead.btw_nummer}</div>}
                    {extra.map(([k, v]) => <div key={k}><span className="text-gray-500">{k}:</span> {v}</div>)}
                  </div>
                )}
              </div>

              {/* Uitkomst: op de gsm vast onderaan, binnen bereik van je duim. */}
              {kan && !modus && (
                <OnderaanOpGsm gsm={gsm}>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    <Knop toets="N" icoon={<PhoneOff className="h-5 w-5" />} label="Niet opgenomen" onClick={() => void nietOpgenomen()} />
                    <Knop toets="G" icoon={<ThumbsDown className="h-5 w-5 text-red-600" />} label="Geen interesse" onClick={() => setModus('geen')} />
                    <Knop toets="T" icoon={<CalendarClock className="h-5 w-5 text-blue-700" />} label="Later terugbellen" onClick={() => setModus('terug')} />
                    <Knop toets="E" icoon={<Send className="h-5 w-5 text-gray-700" />} label="E-mail sturen" onClick={mailen} />
                    <div className="col-span-2 sm:col-span-1 grid"><Knop toets="A" icoon={<CalendarCheck className="h-5 w-5 text-green-700" />} label="Afspraak vastleggen" onClick={() => setModus('afspraak')} hoofd /></div>
                  </div>
                </OnderaanOpGsm>
              )}
              {modus === 'geen' && (
                <OnderaanOpGsm gsm={gsm} blad>
                  <GeenInteresseForm lead={lead} gsm={gsm} compact={gsm} onAnnuleer={() => setModus(null)} onBevestig={async (reden) => { if (await u.geenInteresse(lead, reden)) volgende() }} />
                </OnderaanOpGsm>
              )}
              {modus === 'terug' && (
                <OnderaanOpGsm gsm={gsm} blad>
                  <TerugbellenForm lead={lead} vandaag={vandaag} gsm={gsm} compact={gsm} startNotitie={gemaild ? 'Mail gestuurd, nog eens bellen.' : ''} onAnnuleer={() => setModus(null)} onKlaar={() => { setGemaild(false); onVeranderd(); volgende() }} />
                </OnderaanOpGsm>
              )}
              {modus === 'naMail' && (
                <OnderaanOpGsm gsm={gsm} blad>
                  <div className={cn('space-y-3', !gsm && 'rounded-xl border border-green-100 bg-green-50/50 p-3')}>
                    <div className="flex items-center gap-2 text-sm font-medium"><MailCheck className="h-4 w-4 text-green-700" />Mail verstuurd. Later nog eens bellen?</div>
                    <div className={cn('flex gap-2', gsm ? 'flex-col' : 'flex-wrap')}>
                      <button type="button" autoFocus={!gsm} onClick={() => setModus('terug')} className={cn('btn-primary', gsm && 'justify-center py-3.5 text-base')}><CalendarClock className="h-4 w-4" />Later terugbellen</button>
                      <button type="button" onClick={() => { setGemaild(false); volgende() }} className={cn('btn-secondary', gsm && 'justify-center py-3.5')}>{eenmalig ? 'Sluiten' : <>Volgende lead<ChevronRight className="h-4 w-4" /></>}</button>
                      <button type="button" onClick={() => { setGemaild(false); setModus(null) }} className={cn('btn-secondary', gsm && 'justify-center py-3.5')}>Hier blijven</button>
                    </div>
                  </div>
                </OnderaanOpGsm>
              )}
              {status === 'geen_interesse' && rechten.aanpassen && (
                <div className="card-base flex flex-wrap items-center gap-3">
                  <div className="flex-1 text-sm">In de prullenmand{lead.geen_interesse_reden ? `: ${lead.geen_interesse_reden}` : ''}.</div>
                  <button type="button" onClick={() => void u.terugzetten(lead)} className="btn-secondary"><RotateCcw className="h-4 w-4" />Terugzetten</button>
                </div>
              )}
              {lead.gearchiveerd_op && rechten.aanpassen && (
                <div className="card-base flex flex-wrap items-center gap-3">
                  <div className="flex-1 text-sm">Gearchiveerd{lead.gearchiveerd_door ? ` door ${lead.gearchiveerd_door}` : ''}. Telt nog als duplicaat.</div>
                  <button type="button" onClick={() => void archiveer(true)} className="btn-secondary"><ArchiveRestore className="h-4 w-4" />Terug in de lijst</button>
                </div>
              )}
              {status === 'afspraak' && (
                <div className="card-base flex flex-wrap items-center gap-3">
                  <div className="flex-1 text-sm">Afspraak vastgelegd{lead.afspraak_door ? ` door ${lead.afspraak_door}` : ''}.</div>
                  {lead.opdracht_id && <PaginaLink knop href={`/admin/opdrachten?opdracht=${lead.opdracht_id}`} className="btn-secondary">In de Pipeline</PaginaLink>}
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                {eenmalig ? <span /> : <button type="button" onClick={vorige} disabled={i === 0} className="btn-secondary"><ChevronLeft className="h-4 w-4" />Vorige</button>}
                <span className="hidden sm:block text-[11px] text-gray-400 text-center">{eenmalig ? '' : '← → bladeren · '}B bellen · N niet opgenomen · G geen interesse · T terugbellen · E mail · A afspraak · Esc sluiten</span>
                <div className="flex items-center gap-2">
                  {rechten.aanpassen && !lead.gearchiveerd_op && <button type="button" onClick={() => void archiveer(false)} className="btn-secondary" title="Archiveren (blijft een duplicaat)"><Archive className="h-4 w-4" /><span className="hidden sm:inline">Archiveren</span></button>}
                  {!eenmalig && <button type="button" onClick={volgende} className="btn-secondary">Volgende<ChevronRight className="h-4 w-4" /></button>}
                </div>
              </div>

              {/* Welke mail ging er naar deze lead en naar wie (17 dec 2026). */}
              <div className="card-base empty:hidden"><VerstuurdeMails leadId={lead.id} ververs={mailTeller} kader={false} /></div>

              <div className="card-base">
                <div className="label-mono mb-2">Geschiedenis</div>
                {nietGelezen ? <LaadFout klein opnieuw={() => setOpnieuw((n) => n + 1)} /> : notities === null ? <Loader2 className="h-4 w-4 animate-spin text-gray-400" />
                  : notities.length === 0 ? <p className="text-sm text-gray-500">Nog niet gebeld.</p>
                  : (
                    <ul className="space-y-2">
                      {notities.map((n) => (
                        <li key={n.id} className="text-sm">
                          <span className="text-gray-500">{datumUur(n.created_at)}{n.door ? ` · ${n.door}` : ''}</span>
                          {n.uitkomst && <span className="ml-2 status-badge bg-gray-100 text-gray-700">{UITKOMST_LABEL[n.uitkomst] ?? n.uitkomst}</span>}
                          {n.tekst && <p className="whitespace-pre-line text-gray-800 mt-0.5">{n.tekst}</p>}
                        </li>
                      ))}
                    </ul>
                  )}
              </div>
            </>
          )}
        </div>
      </div>
      {lead && modus === 'afspraak' && (
        <AfspraakPlanner lead={lead} agendaLijsten={agendaLijsten} lijstBedrijf={lijst.bedrijf} vast={vast} terug={terug} onAgenda={onAgenda} onSluit={() => setModus(null)} onKlaar={() => { onVeranderd(); volgende() }} />
      )}
      {lead && modus === 'mailKies' && (
        <Modal titel="Mail namens welk bedrijf?" sub={lead.naam} onSluit={() => setModus(null)}>
          <div className="grid grid-cols-2 gap-3">
            {BEL_BEDRIJVEN.map((b) => (
              <button key={b.key} type="button" autoFocus={b.key === 'nextgenmedia'} onClick={() => { setMailMerk(b.key); setModus('mail') }}
                style={{ borderLeftColor: b.key === 'nextgensolutions' ? '#BCD2F7' : '#F1DB8A' }}
                className="rounded-2xl border border-gray-200 border-l-4 p-4 text-left hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-900">
                <div className="font-semibold">{b.naam}</div>
                <div className="text-xs text-gray-500 mt-0.5">Huisstijl, mail en website van {b.key === 'nextgensolutions' ? 'Solutions' : 'Media'}</div>
              </button>
            ))}
          </div>
        </Modal>
      )}
      {lead && modus === 'mail' && (
        <MailDialog context={{ type: 'bellijst', leadId: lead.id, merk: mailMerk }}
          onSent={() => { setGemaild(true); setMailTeller((x) => x + 1); onVeranderd() }}
          onClose={() => setModus(gemaild ? 'naMail' : null)} />
      )}
      {lead && modus === 'dubbel' && (
        <DubbelControle dubbels={lead.dubbels} lead={lead} onSluit={() => setModus(null)} onVeranderd={onVeranderd} />
      )}
    </NaarBody>
  )
}

function Gegeven({ icoon, label, children }: { icoon: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-gray-100 p-3 min-w-0">
      <div className="flex items-center gap-1.5 text-xs text-gray-500 mb-0.5">{icoon}{label}</div>
      <div className="font-medium text-gray-900 min-w-0">{children ?? <span className="text-gray-400 font-normal">—</span>}</div>
    </div>
  )
}

function Knop({ toets, icoon, label, onClick, hoofd = false }: { toets: string; icoon: React.ReactNode; label: string; onClick: () => void; hoofd?: boolean }) {
  return (
    <button type="button" onClick={onClick}
      className={cn('min-h-[68px] rounded-2xl border p-3 sm:p-4 flex flex-col items-center justify-center gap-1.5 text-sm font-medium transition-colors touch-manipulation', hoofd ? 'border-green-300 bg-green-50 hover:bg-green-100 text-green-900' : 'border-gray-200 bg-white hover:bg-gray-50', focusRing)}>
      {icoon}
      <span>{label}</span>
      <kbd className="hidden sm:inline text-[10px] font-mono text-gray-500 border border-gray-200 rounded px-1.5">{toets}</kbd>
    </button>
  )
}

/** Op de gsm vast onderaan het scherm (de uitkomsten, of een formulier als blad); op een groter scherm gewoon op zijn plek. */
function OnderaanOpGsm({ gsm, blad = false, children }: { gsm: boolean; blad?: boolean; children: React.ReactNode }) {
  if (!gsm) return <>{children}</>
  return (
    <div className={cn('fixed inset-x-0 bottom-0 z-20 border-t border-gray-200 bg-white/95 backdrop-blur px-3 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] shadow-[0_-8px_24px_rgba(0,0,0,0.06)]',
      blad && 'rounded-t-2xl max-h-[85dvh] overflow-y-auto')}>
      {children}
    </div>
  )
}
