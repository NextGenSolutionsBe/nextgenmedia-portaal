'use client'

import { zekerWeten } from '@/lib/bevestig'
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import dynamic from 'next/dynamic'
import { toast } from 'sonner'
import { CalendarClock, Check, Loader2, Mail, Phone, X } from 'lucide-react'
import { Modal } from '@/app/admin/materiaal/dialogen'
import { LaadFout } from '@/components/ui/laad-fout'
import { BEL_BEDRIJVEN } from '@/lib/bellijsten/model'
import type { OpenAanvraag } from '@/lib/bellijsten/afspraak-server'
import type { Opties, Meeting } from '@/app/admin/meetings/meetings-client'
import { api, post, ApiFout, focusRing, type AgendaLijsten } from './gedeeld'
import { cn } from '@/lib/utils'

const PlanVenster = dynamic(() => import('@/app/admin/meetings/meetings-client').then((m) => m.PlanVenster), { ssr: false, loading: () => null })

const TZ = 'Europe/Brussels'
const dagVan = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))
const uurVan = (iso: string) => new Intl.DateTimeFormat('nl-BE', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))
const momentTekst = (a: OpenAanvraag) => {
  const d = new Intl.DateTimeFormat('nl-BE', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(a.starts_at))
  return `${d} · ${uurVan(a.starts_at)}–${uurVan(a.ends_at)}`
}

type Antwoord = { aanvragen: OpenAanvraag[]; agendaLijsten: AgendaLijsten }
let optiesCache: Opties | null = null

/**
 * Afspraak aangevraagd: wat een prospect via de link in een mail uit de
 * bellijst aanvroeg. Bevestigen = het planvenster van de Meeting Inplanner met
 * alles ingevuld (Google Meet en de uitnodiging zoals altijd); afwijzen stuurt
 * niets naar de prospect.
 */
export function AanvragenBlok({ open }: { open: string | null }) {
  const [data, setData] = useState<Antwoord | null>(null)
  const [bevestig, setBevestig] = useState<OpenAanvraag | null>(null)
  const [bezig, setBezig] = useState<string | null>(null)
  const [mislukt, setMislukt] = useState(false)

  const laad = useCallback(() => {
    api<Antwoord>('/api/admin/bellijsten?aanvragen=1').then((j) => { setData(j); setMislukt(false) }).catch((e) => {
      // Zonder recht blijft het blok weg. Even niet te lezen: dat zeggen, en wat er al stond blijft staan.
      if (e instanceof ApiFout && e.status < 500) { setData(null); setMislukt(false) } else setMislukt(true)
    })
  }, [])
  useEffect(() => { laad() }, [laad])
  useEffect(() => {
    if (!open || !data) return
    const a = data.aanvragen.find((x) => x.id === open)
    if (a) document.getElementById(`aanvraag-${a.id}`)?.scrollIntoView({ block: 'center' })
  }, [open, data])

  const wijsAf = async (a: OpenAanvraag) => {
    if (!(await zekerWeten(`De aanvraag van ${a.naam} (${momentTekst(a)}) niet bevestigen? ${a.naam} krijgt geen mail: bel of mail zelf voor een ander moment.`))) return
    setBezig(a.id)
    try { await post({ actie: 'aanvraag.afwijzen', aanvraag_id: a.id }); toast.success('Aanvraag niet bevestigd.'); laad() }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Dat lukte niet.') }
    finally { setBezig(null) }
  }

  if (!data && mislukt) return <div className="card-base !py-2"><LaadFout opnieuw={laad} tekst="De aangevraagde afspraken konden even niet geladen worden." klein /></div>
  if (!data?.aanvragen.length) return null
  return (
    <section className="card-base space-y-3">
      <div className="flex items-center gap-2">
        <CalendarClock className="h-4 w-4 text-gray-700" />
        <h2 className="font-semibold">Afspraak aangevraagd</h2>
        <span className="label-mono">{data.aanvragen.length}</span>
      </div>
      <div className="space-y-2">
        {data.aanvragen.map((a) => (
          <div key={a.id} id={`aanvraag-${a.id}`} className={cn('rounded-xl border border-gray-200 p-3 flex flex-wrap items-start gap-3', open === a.id && 'ring-2 ring-gray-900')}>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-semibold text-gray-900">{a.lead_naam}</span>
                <span className="text-xs text-gray-500">{BEL_BEDRIJVEN.find((b) => b.key === a.bedrijf)?.naam}</span>
              </div>
              <div className={cn('text-sm font-medium', a.voorbij ? 'text-red-700' : 'text-gray-900')}>{momentTekst(a)}{a.voorbij ? ' · al voorbij' : ''}</div>
              <div className="text-xs text-gray-600 flex flex-wrap gap-x-3 gap-y-1">
                <span>{a.naam}</span>
                <a href={`mailto:${a.email}`} className="inline-flex items-center gap-1 hover:underline"><Mail className="h-3 w-3" />{a.email}</a>
                {a.telefoon && <a href={`tel:${a.telefoon.replace(/\s+/g, '')}`} className="inline-flex items-center gap-1 hover:underline"><Phone className="h-3 w-3" />{a.telefoon}</a>}
              </div>
              {a.bericht && <p className="text-sm text-gray-700 whitespace-pre-line">{a.bericht}</p>}
              <div className="text-[11px] text-gray-500">
                {a.afzender_naam ? `Via de mail van ${a.afzender_naam}` : 'Via een mail uit de bellijst'}{a.agenda_naam ? ` · agenda ${a.agenda_naam}` : ''}
                {a.lijst_id && <> · <Link href={`/admin/bellijsten?lijst=${a.lijst_id}&lead=${a.lead_id}`} className="underline">{a.lijst_naam ?? 'lijst'}</Link></>}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={!!bezig} onClick={() => setBevestig(a)} className="btn-primary"><Check className="h-4 w-4" />Bevestigen</button>
              <button type="button" disabled={!!bezig} onClick={() => wijsAf(a)} className={cn('btn-secondary', focusRing)}>
                {bezig === a.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}Niet bevestigen
              </button>
            </div>
          </div>
        ))}
      </div>
      {bevestig && <Bevestigen a={bevestig} agendaLijsten={data.agendaLijsten} onSluit={() => setBevestig(null)} onKlaar={() => { setBevestig(null); laad() }} />}
    </section>
  )
}

function Bevestigen({ a, agendaLijsten, onSluit, onKlaar }: { a: OpenAanvraag; agendaLijsten: AgendaLijsten; onSluit: () => void; onKlaar: () => void }) {
  const [opties, setOpties] = useState<Opties | null>(optiesCache)
  useEffect(() => {
    if (opties) return
    api<Opties>('/api/admin/meetings?opties=1').then((o) => { optiesCache = o; setOpties(o) }).catch((e) => { toast.error(e instanceof Error ? e.message : 'De Meeting Inplanner kon niet laden.'); onSluit() })
  }, [opties, onSluit])
  if (!opties) return <Modal titel="Afspraak bevestigen" onSluit={onSluit}><div className="py-8 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div></Modal>
  const duur = Math.max(15, Math.round((Date.parse(a.ends_at) - Date.parse(a.starts_at)) / 60000))
  const naam = BEL_BEDRIJVEN.find((b) => b.key === a.bedrijf)?.naam ?? ''
  return (
    <PlanVenster opties={opties} bestaand={null} soort="afspraak" controleerVrij
      voorinvul={{
        dag: dagVan(a.starts_at), uur: uurVan(a.starts_at), duur, agendaId: a.agenda_id, vorm: 'online',
        titel: `Kennismaking ${a.lead_naam}`, agLijst: agendaLijsten[a.bedrijf], belLeadId: a.lead_id, belBedrijf: a.bedrijf, belNaam: a.lead_naam,
        genodigden: [{ naam: a.naam, email: a.email }],
        beschrijving: a.bericht ? `Bericht bij de aanvraag:\n${a.bericht}` : null,
      }}
      onSluit={onSluit}
      onOpen={() => onKlaar()}
      onKlaar={async (m: Meeting, melding: string, extra?: { mail: boolean; belKaart?: boolean }) => {
        try {
          await post({ actie: 'afspraak', id: a.lead_id, meeting_id: m.id, bedrijf: a.bedrijf, kaart: extra?.belKaart !== false })
          toast.success(`${melding ? `${melding} ` : ''}Afspraak met ${a.lead_naam} bevestigd${extra?.belKaart === false ? '' : `, in de Pipeline van ${naam}`}.`)
        } catch (e) {
          toast.error(`De afspraak staat in de agenda, maar de aanvraag werd niet bijgewerkt: ${e instanceof ApiFout ? e.message : 'onbekende fout'}.`)
        }
        onKlaar()
      }} />
  )
}
