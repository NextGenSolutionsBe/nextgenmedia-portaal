'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import dynamic from 'next/dynamic'
import { toast } from 'sonner'
import { Loader2, MessageCircle } from 'lucide-react'
import { INP } from '@/app/admin/instellingen/ui'
import { Modal } from '@/app/admin/materiaal/dialogen'
import { DicteerKnop } from '@/components/admin/dicteer-knop'
import { snelleDatums } from '@/lib/sales/lead-taken'
import { leesUur, BEL_BEDRIJVEN, type BelBedrijf } from '@/lib/bellijsten/model'
import type { Opties, Meeting } from '@/app/admin/meetings/meetings-client'
import { api, post, ApiFout, focusRing, type Lead, type AgendaLijsten } from './gedeeld'
import { cn } from '@/lib/utils'
import { DatumInvoer } from '@/components/ui/datum-invoer'

const PlanVenster = dynamic(() => import('@/app/admin/meetings/meetings-client').then((m) => m.PlanVenster), { ssr: false, loading: () => null })
const DetailVenster = dynamic(() => import('@/app/admin/meetings/meetings-client').then((m) => m.DetailVenster), { ssr: false, loading: () => null })

const lbl = 'block text-xs font-medium text-gray-700 mb-1'

/** Niet opgenomen en geen interesse, met Ongedaan maken. */
export function useUitkomsten(onVeranderd: () => void) {
  const ongedaan = (lead: Lead, notitieId: string | null) => {
    if (!notitieId) return
    post({ actie: 'ongedaan', id: lead.id, notitie_id: notitieId })
      .then(() => { toast.success('Ongedaan gemaakt.'); onVeranderd() })
      .catch((e) => toast.error(e instanceof Error ? e.message : 'Ongedaan maken lukte niet.'))
  }
  return {
    async nietOpgenomen(lead: Lead): Promise<boolean> {
      try {
        const r = await post<{ notitieId: string | null }>({ actie: 'niet_opgenomen', id: lead.id })
        toast.success(`${lead.naam}: niet opgenomen. Blijft in de lijst.`, { action: { label: 'Ongedaan maken', onClick: () => ongedaan(lead, r.notitieId) } })
        onVeranderd(); return true
      } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren lukte niet.'); return false }
    },
    async geenInteresse(lead: Lead, reden: string): Promise<boolean> {
      try {
        const r = await post<{ notitieId: string | null }>({ actie: 'geen_interesse', id: lead.id, reden })
        toast.success(`${lead.naam} staat in de prullenmand.`, { action: { label: 'Ongedaan maken', onClick: () => ongedaan(lead, r.notitieId) } })
        onVeranderd(); return true
      } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren lukte niet.'); return false }
    },
    async terugzetten(lead: Lead): Promise<boolean> {
      try {
        await post({ actie: 'terug', id: lead.id })
        toast.success(`${lead.naam} staat terug in de lijst.`)
        onVeranderd(); return true
      } catch (e) { toast.error(e instanceof Error ? e.message : 'Terugzetten lukte niet.'); return false }
    },
  }
}

/** Geen interesse: de reden mag, hoeft niet. */
export function GeenInteresseForm({ lead, onBevestig, onAnnuleer, compact = false, gsm = false }: { lead: Lead; onBevestig: (reden: string) => Promise<unknown>; onAnnuleer: () => void; compact?: boolean; gsm?: boolean }) {
  const [reden, setReden] = useState('')
  const [bezig, setBezig] = useState(false)
  const klaar = async () => { setBezig(true); await onBevestig(reden.trim()); setBezig(false) }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void klaar() }} className={cn('space-y-2', !compact && 'rounded-xl border border-red-100 bg-red-50/40 p-3')}>
      <label className={lbl} htmlFor={`gi-${lead.id}`}>Waarom geen interesse? <span className="font-normal text-gray-500">(mag leeg)</span></label>
      <input id={`gi-${lead.id}`} autoFocus={!gsm} className={INP} value={reden} maxLength={500} onChange={(e) => setReden(e.target.value)} placeholder="Bv. heeft al een bureau, te klein, geen budget"
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onAnnuleer() } }} />
      <div className={cn('flex gap-2', gsm ? 'flex-col-reverse' : 'justify-end')}>
        <button type="button" onClick={onAnnuleer} className={cn('btn-secondary', gsm && 'justify-center py-3.5')}>Annuleren</button>
        <button type="submit" disabled={bezig} className={cn('btn-danger', gsm && 'justify-center py-3.5 text-base')}>{bezig && <Loader2 className="h-4 w-4 animate-spin" />}Naar de prullenmand</button>
      </div>
    </form>
  )
}

/** Later terugbellen: wanneer (snel te kiezen), eventueel een uur, en waarom. Er komt een taak in je agenda. */
export function TerugbellenForm({ lead, vandaag, onKlaar, onAnnuleer, compact = false, gsm = false, startNotitie = '' }: { lead: Lead; vandaag: string; onKlaar: () => void; onAnnuleer: () => void; compact?: boolean; gsm?: boolean; startNotitie?: string }) {
  const keuzes = useMemo(() => [{ label: 'Vandaag', dag: vandaag }, ...snelleDatums(vandaag)], [vandaag])
  const [datum, setDatum] = useState(keuzes[1]?.dag ?? vandaag)
  const [uur, setUur] = useState('')
  const [notitie, setNotitie] = useState(startNotitie)
  const [bezig, setBezig] = useState(false)
  const uurOk = leesUur(uur) !== false
  const bewaar = async () => {
    if (!uurOk) { toast.error('Geen geldig uur (bv. 14:30).'); return }
    setBezig(true)
    try {
      const r = await post<{ taakFout: string | null }>({ actie: 'terugbellen', id: lead.id, datum, uur, notitie })
      if (r.taakFout) toast.error(`Bewaard, maar de taak in de agenda lukte niet: ${r.taakFout}`)
      else toast.success(`Terugbellen staat in je agenda.`)
      onKlaar()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren lukte niet.') }
    setBezig(false)
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void bewaar() }} className={cn('space-y-3', !compact && 'rounded-xl border border-blue-100 bg-blue-50/40 p-3')}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onAnnuleer() } }}>
      <div>
        <div className={lbl}>Wanneer terugbellen?</div>
        <div className="flex flex-wrap gap-1.5">
          {keuzes.map((k) => (
            <button key={k.dag + k.label} type="button" onClick={() => setDatum(k.dag)}
              className={cn('rounded-full border', gsm ? 'px-4 py-2.5 text-sm' : 'px-3 py-1.5 text-xs', datum === k.dag ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-200 hover:bg-gray-50', focusRing)}>{k.label}</button>
          ))}
          <DatumInvoer className={cn(INP, 'w-auto', gsm ? 'py-2 text-sm' : 'py-1 text-xs')} waarde={datum} min={vandaag} onKies={setDatum} aria-label="Zelf een dag kiezen" />
          <input inputMode="numeric" className={cn(INP, 'w-24', gsm ? 'py-2 text-sm' : 'py-1 text-xs', !uurOk && 'border-red-300')} value={uur} onChange={(e) => setUur(e.target.value)} placeholder="Uur (mag)" aria-label="Uur" />
        </div>
      </div>
      <div>
        <div className="flex items-center justify-between"><label className={lbl} htmlFor={`tb-${lead.id}`}>Waarom en wat moet er gebeuren?</label>
          <DicteerKnop klein zet={(f) => setNotitie((n) => f(n))} context={lead.naam} /></div>
        <textarea id={`tb-${lead.id}`} autoFocus={!gsm} className={cn(INP, 'min-h-[72px]')} value={notitie} maxLength={2000} onChange={(e) => setNotitie(e.target.value)}
          placeholder="Bv. zaakvoerder is pas maandag terug, vragen naar de website" />
      </div>
      <div className={cn('flex gap-2', gsm ? 'flex-col-reverse' : 'justify-end')}>
        <button type="button" onClick={onAnnuleer} className={cn('btn-secondary', gsm && 'justify-center py-3.5')}>Annuleren</button>
        <button type="submit" disabled={bezig} className={cn('btn-primary', gsm && 'justify-center py-3.5 text-base')}>{bezig && <Loader2 className="h-4 w-4 animate-spin" />}Terugbellen in mijn agenda</button>
      </div>
    </form>
  )
}

let optiesCache: Opties | null = null

/**
 * Afspraak vastleggen: eerst altijd kiezen voor NextGenMedia of
 * NextGenSolutions (de Pipeline waar de kaart komt), dan het planvenster van
 * de Meeting Inplanner met het e-mailadres en de gegevens van de lead al
 * ingevuld. Na het inplannen staat de lead op Afspraak en in de Pipeline van
 * dat bedrijf (de server doet dat bij het inplannen; dit scherm vraagt het
 * nog eens na, twee keer = één keer).
 */
export function AfspraakPlanner({ lead, agendaLijsten, lijstBedrijf, vast, terug, onAgenda, onSluit, onKlaar }: {
  lead: Lead; agendaLijsten: AgendaLijsten; lijstBedrijf: string | null; vast: BelBedrijf | null
  /** Met de agenda: na de keuze naar de agenda (vrij moment kiezen), daarna terug naar dit adres. Zonder: het planvenster hier. */
  terug?: string | null
  /** Al in de agenda (terugbeltaak): na de keuze meteen daar een vrij moment kiezen. */
  onAgenda?: (bedrijf: BelBedrijf) => void
  onSluit: () => void; onKlaar: () => void
}) {
  const router = useRouter()
  const [opties, setOpties] = useState<Opties | null>(optiesCache)
  const [detail, setDetail] = useState<{ id: string; mail: boolean } | null>(null)
  const [bedrijf, setBedrijf] = useState<BelBedrijf | null>(null)
  // Al ingepland via een andere weg (later teruggebeld, WhatsApp …): op Afspraak zonder meeting.
  const [andereWeg, setAndereWeg] = useState(false)
  useEffect(() => {
    if (opties || terug || onAgenda) return
    api<Opties>('/api/admin/meetings?opties=1').then((o) => { optiesCache = o; setOpties(o) }).catch((e) => { toast.error(e instanceof Error ? e.message : 'De Meeting Inplanner kon niet laden.'); onSluit() })
  }, [opties, onSluit, terug, onAgenda])
  if (andereWeg) {
    return (
      <Modal titel="Afspraak via een andere weg" sub={lead.naam} onSluit={onSluit}>
        <AndereWegForm lead={lead} lijstBedrijf={lijstBedrijf} vast={vast} onTerug={() => setAndereWeg(false)} onKlaar={onKlaar} />
      </Modal>
    )
  }
  if (!bedrijf) {
    return (
      <Modal titel="Afspraak voor welk bedrijf?" sub={lead.naam} onSluit={onSluit}>
        <p className="text-sm text-gray-600">De afspraak komt in de Pipeline van het bedrijf dat je kiest.{terug || onAgenda ? ' Daarna kies je een vrij moment in je agenda.' : ''}</p>
        <div className="grid grid-cols-2 gap-3">
          {BEL_BEDRIJVEN.map((b) => {
            const uit = !!vast && vast !== b.key
            return (
              <button key={b.key} type="button" disabled={uit} autoFocus={!uit && (lijstBedrijf === b.key || (!lijstBedrijf && b.key === 'nextgenmedia'))}
                onClick={() => {
                  if (onAgenda) onAgenda(b.key)
                  else if (terug) router.push(`/admin/agenda?bel=${lead.id}&belbedrijf=${b.key}&terug=${encodeURIComponent(terug)}`)
                  else setBedrijf(b.key)
                }}
                style={{ borderLeftColor: b.key === 'nextgensolutions' ? '#BCD2F7' : '#F1DB8A' }}
                className={cn('rounded-2xl border border-gray-200 border-l-4 p-4 text-left hover:bg-gray-50 disabled:opacity-40 disabled:hover:bg-white', focusRing)}>
                <div className="font-semibold">{b.naam}</div>
                <div className="text-xs text-gray-500 mt-0.5">{lijstBedrijf === b.key ? 'Bedrijf van deze lijst' : 'Pipeline van ' + (b.key === 'nextgensolutions' ? 'Solutions' : 'Media')}</div>
              </button>
            )
          })}
        </div>
        <button type="button" onClick={() => setAndereWeg(true)}
          className={cn('w-full rounded-2xl border border-dashed border-gray-300 px-4 py-3 text-left hover:bg-gray-50 flex items-center gap-3', focusRing)}>
          <MessageCircle className="h-5 w-5 text-gray-500 shrink-0" />
          <span className="min-w-0">
            <span className="block text-sm font-semibold">Al ingepland via een andere weg</span>
            <span className="block text-xs text-gray-500">Later teruggebeld, via WhatsApp of zelf in je agenda gezet. Telt als afspraak gezet.</span>
          </span>
        </button>
      </Modal>
    )
  }
  if (!opties) return <Modal titel="Afspraak vastleggen" onSluit={onSluit}><div className="py-8 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div></Modal>
  const magMeetings = opties.rechten.meetings !== false
  if (detail && magMeetings) {
    return <DetailVenster id={detail.id} mailMeteen={detail.mail} opties={opties} onSluit={onKlaar} onVeranderd={() => undefined} onWijzig={() => onKlaar()} onAnnuleer={() => onKlaar()} />
  }
  const adres = [lead.adres, lead.gemeente].filter(Boolean).join(', ')
  const naam = BEL_BEDRIJVEN.find((b) => b.key === bedrijf)?.naam ?? ''
  return (
    <PlanVenster opties={opties} bestaand={null} soort="afspraak" controleerVrij
      voorinvul={{
        titel: `Kennismaking ${lead.naam}`, agLijst: agendaLijsten[bedrijf], locatie: adres || null, belLeadId: lead.id, belBedrijf: bedrijf,
        genodigden: lead.email ? [{ naam: lead.contactpersoon ?? '', email: lead.email }] : undefined,
      }}
      onSluit={onSluit}
      onOpen={(id) => (magMeetings ? setDetail({ id, mail: false }) : onSluit())}
      onKlaar={async (m: Meeting, melding: string, extra?: { mail: boolean; belKaart?: boolean }) => {
        try {
          const r = await post<{ nieuweKaart: boolean }>({ actie: 'afspraak', id: lead.id, meeting_id: m.id, bedrijf, kaart: extra?.belKaart !== false })
          toast.success(extra?.belKaart === false ? `${melding ? `${melding} ` : ''}Afspraak met ${lead.naam} vastgelegd, zonder kaart in de Pipeline.` : `${melding ? `${melding} ` : ''}${lead.naam} staat in de Pipeline van ${naam} in Afspraak${r.nieuweKaart ? ' (nieuwe kaart)' : ''}.`)
        } catch (e) {
          toast.error(`De afspraak staat in de agenda, maar de lead werd niet bijgewerkt: ${e instanceof ApiFout ? e.message : 'onbekende fout'}.`)
        }
        if (extra?.mail && magMeetings) setDetail({ id: m.id, mail: true })
        else onKlaar()
      }} />
  )
}

/**
 * Afspraak ingepland via een andere weg: voor welk bedrijf, wat er afgesproken is (mag leeg) en of de
 * lead in de Pipeline van dat bedrijf komt. De lead staat daarna op Afspraak en telt als afspraak gezet.
 */
function AndereWegForm({ lead, lijstBedrijf, vast, onTerug, onKlaar }: {
  lead: Lead; lijstBedrijf: string | null; vast: BelBedrijf | null; onTerug: () => void; onKlaar: () => void
}) {
  const start: BelBedrijf | null = vast ?? (lijstBedrijf === 'nextgenmedia' || lijstBedrijf === 'nextgensolutions' ? lijstBedrijf : null)
  const [bedrijf, setBedrijf] = useState<BelBedrijf | null>(start)
  const [uitleg, setUitleg] = useState('')
  const [kaart, setKaart] = useState(true)
  const [bezig, setBezig] = useState(false)
  const naam = BEL_BEDRIJVEN.find((b) => b.key === bedrijf)?.naam ?? ''
  const bewaar = async () => {
    if (!bedrijf) { toast.error('Kies voor welk bedrijf de afspraak is.'); return }
    setBezig(true)
    try {
      const r = await post<{ al: boolean; nieuweKaart: boolean }>({ actie: 'afspraak_andere_weg', id: lead.id, bedrijf, uitleg, kaart })
      toast.success(r.al ? `${lead.naam} stond al op Afspraak.` : kaart ? `${lead.naam} staat op Afspraak en in de Pipeline van ${naam}${r.nieuweKaart ? ' (nieuwe kaart)' : ''}.` : `${lead.naam} staat op Afspraak.`)
      onKlaar()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren lukte niet.') }
    setBezig(false)
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void bewaar() }} className="space-y-4">
      <div>
        <div className={lbl}>Voor welk bedrijf?</div>
        <div className="grid grid-cols-2 gap-2">
          {BEL_BEDRIJVEN.map((b) => {
            const uit = !!vast && vast !== b.key
            return (
              <button key={b.key} type="button" disabled={uit} onClick={() => setBedrijf(b.key)} aria-pressed={bedrijf === b.key}
                style={{ borderLeftColor: b.key === 'nextgensolutions' ? '#BCD2F7' : '#F1DB8A' }}
                className={cn('rounded-xl border border-l-4 px-3 py-2.5 text-left text-sm font-semibold disabled:opacity-40', bedrijf === b.key ? 'border-gray-900 bg-gray-50' : 'border-gray-200 hover:bg-gray-50', focusRing)}>
                {b.naam}
              </button>
            )
          })}
        </div>
      </div>
      <div>
        <div className="flex items-center justify-between"><label className={lbl} htmlFor={`aw-${lead.id}`}>Wat is er afgesproken? <span className="font-normal text-gray-500">(mag leeg)</span></label>
          <DicteerKnop klein zet={(f) => setUitleg((n) => f(n))} context={lead.naam} /></div>
        <textarea id={`aw-${lead.id}`} autoFocus className={cn(INP, 'min-h-[72px]')} value={uitleg} maxLength={2000} onChange={(e) => setUitleg(e.target.value)}
          placeholder="Bv. later teruggebeld, afspraak op do 18 dec om 10u bij hen" />
      </div>
      <label className="flex items-start gap-2.5 rounded-xl border border-gray-200 p-3 cursor-pointer">
        <input type="checkbox" className="mt-0.5 h-4 w-4" checked={kaart} onChange={(e) => setKaart(e.target.checked)} />
        <span className="text-sm">
          <span className="font-medium">Kaart in de Pipeline{naam ? ` van ${naam}` : ''}</span>
          <span className="block text-xs text-gray-500">{lead.naam} komt in Afspraak. Zo telt een getekend contract als geclosed.</span>
        </span>
      </label>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onTerug} className="btn-secondary">Terug</button>
        <button type="submit" disabled={bezig || !bedrijf} className="btn-primary">{bezig && <Loader2 className="h-4 w-4 animate-spin" />}Op Afspraak zetten</button>
      </div>
    </form>
  )
}
