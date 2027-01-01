'use client'

import { zekerWeten } from '@/lib/bevestig'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import type { Editor } from '@tiptap/react'
import { toast } from 'sonner'
import {
  Check, Flag, Loader2, Trash2, Copy, Video, MapPin, Lock, Plus, Tag, Users, Building2, ListTree, Palette, CalendarClock, ChevronRight, Search, Paperclip, FileText, FilePlus2, Clock, Repeat, Link2, KanbanSquare,
  ArrowRightLeft, Aperture, ListChecks, PhoneCall, Landmark,
} from 'lucide-react'
import { dag, uur, zoneNaarIso, plusDagen, vandaag, enkelDeadline, snelleDeadlines, type Item } from '@/lib/agenda/model'
import { zoekVeld } from '@/lib/zoekveld'
import { PersoonFoto } from '@/components/admin/persoon-foto'
import { actie, api, padVan, Lade, Popover, PersonenLijst, KleurKeuze, Schakel, MapKiezer, MapLabel, WieKiezer, labelVoorstel, focusRing, ApiFout, meldNietBewaard, type BoomData } from './gedeeld'
import { DeadlineLabel, KLAAR_STIJL } from './kalender'
import { DeadlineVerschuiven } from '@/components/admin/deadline-verschuiven'
import { volgendeKeer } from '@/lib/agenda/herhaling'
import { HerhaalKeuze, itemDatum, langeDag } from './herhaal-keuze'
import { DicteerKnop } from '@/components/admin/dicteer-knop'
import { AdresLink } from '@/components/admin/adres-invoer'
import { laadTaakBestandOp, voegTaakLinkToe, LinkInvoer, uitPlaksel } from './bijlagen'
import { isBeeld, linkNaam } from '@/lib/agenda/bijlagen'
import { markdownVanDoc, schoonDocJson, type DocNode } from '@/lib/agenda/doc-opmaak'
import type { PipelineKaart } from '@/lib/agenda/pipeline'
import { PipelineVeld } from './pipeline-keuze'
import { VerstuurdeMails } from '@/app/admin/bellijsten/verstuurde-mails'
import { kanOmzetten, type OmzetNaar } from '@/lib/agenda/omzetten'
import { bewaarRij } from '@/lib/bewaar-rij'
import { DatumInvoer } from '@/components/ui/datum-invoer'
import { useEenTegelijk } from '@/lib/een-tegelijk'
import { PaginaLink } from '@/components/admin/mijn-modules'

// De editor (TipTap) pas laden als een taak opengaat.
const RijkeEditor = dynamic(() => import('./rijke-editor').then((m) => m.RijkeEditor), {
  ssr: false,
  loading: () => <div className="py-6 flex justify-center"><Loader2 className="h-4 w-4 animate-spin text-gray-400" /></div>,
})

type Bijlage = { id: string; naam: string; type: string | null; grootte: number | null; geupload_door: string | null; created_at: string; url?: string | null }
type TaakDoc = { id: string; titel: string; updated_at: string; bijgewerkt_door: string | null }
type Detail = { item: Item; beschrijving_json?: DocNode | null; subtaken: Item[]; ouder: { id: string; titel: string } | null; gemaakt_door: string | null; gemaakt_op: string; bijlagen: Bijlage[]; docs: TaakDoc[]; voorlopig?: true
  /** De kaart in de Pipeline waar de taak bij hoort (Agenda → Pipeline, 4 dec 2026); null = geen of geen recht, leeg = niet gelezen. */
  pipeline?: PipelineKaart | null }

/**
 * Sneller openen: een taak wordt al geladen zodra de muis erover gaat (of de vinger erop
 * drukt), en het venster toont meteen wat de kalender al weet. Hoogstens 15 seconden oud.
 */
const voorraad = new Map<string, { t: number; p: Promise<Detail> }>()
export function voorladen(id: string): Promise<Detail> {
  const v = voorraad.get(id)
  if (v && Date.now() - v.t < 15_000) return v.p
  const p = api<Detail>(`/api/admin/agenda?item=${id}`)
  p.catch(() => voorraad.delete(id))
  voorraad.set(id, { t: Date.now(), p })
  if (voorraad.size > 40) voorraad.delete(voorraad.keys().next().value as string)
  return p
}
const vanVoorraad = (id: string) => { const p = voorladen(id); voorraad.delete(id); return p }
/** Velden van de taak bewaren; geeft terug of het gelukt is. */
type Bewaar = (velden: Record<string, unknown>) => Promise<boolean>
const voorlopigeDetail = (i: Item): Detail => ({ item: i, subtaken: [], ouder: null, gemaakt_door: null, gemaakt_op: '', bijlagen: [], docs: [], voorlopig: true })

/** Velden die de app zelf bijhoudt (bv. bij welke lead een terugbeltaak hoort): niet tonen bij Velden. */
const INTERNE_VELDEN = new Set(['bellijst', 'fiscaal', 'herhaal_dag', 'app_tekst', 'akkoord', 'facturen', 'content_sync', 'nodig'])

/** De fiscale taak achter een taak in de space Boekhouding & Fiscaal. */
function fiscaleTaak(velden: Item['velden']): string | null {
  const f = (velden as Record<string, unknown> | null | undefined)?.fiscaal as { taak_id?: unknown } | undefined
  return typeof f?.taak_id === 'string' ? f.taak_id : null
}

/** De lead van een terugbeltaak uit een bellijst. */
function belLead(velden: Item['velden']): string | null {
  const b = (velden as Record<string, unknown> | null | undefined)?.bellijst as { lead_id?: unknown } | undefined
  return typeof b?.lead_id === 'string' && /^[0-9a-f-]{36}$/i.test(b.lead_id) ? b.lead_id : null
}

export function ItemVenster({ id, boom, voorlopig, onSluit, onGewijzigd, onVerwijderd, onOpen, onDoc, onOmzetten, onBellijst, magMeeting = false }: {
  id: string; boom: BoomData
  /** Terugbeltaak uit een bellijst: de uitkomst loggen zoals in focus mode (16 dec 2026). */
  onBellijst?: (leadId: string) => void
  /** Omzetten naar een afspraak met iemand van buiten (Google Meet of op locatie) of een contentshoot (9 dec 2026). */
  onOmzetten?: (naar: OmzetNaar, item: Item) => void
  /** Mag deze persoon meetings met iemand van buiten plannen (Meeting Inplanner)? */
  magMeeting?: boolean
  /** Wat de kalender al van de taak weet: meteen tonen, de rest komt erbij. */
  voorlopig?: Item | null
  onSluit: () => void
  onDoc: (id: string) => void
  onGewijzigd: () => void
  onVerwijderd: (id: string) => void
  onOpen: (id: string) => void
}) {
  const [d, setD] = useState<Detail | null>(() => (voorlopig && voorlopig.id === id && voorlopig.bron === 'ag' ? voorlopigeDetail(voorlopig) : null))
  const [fout, setFout] = useState<string | null>(null)
  const versie = useRef<string | null>(voorlopig && voorlopig.id === id ? voorlopig.updated_at : null)
  /** Zo staat de taak op de server: wat niet bewaard raakt, gaat daarnaar terug. */
  const opServer = useRef<Item | null>(voorlopig && voorlopig.id === id ? voorlopig : null)
  /** Eén wijziging tegelijk: elke volgende vertrekt met de versie die de vorige teruggaf. */
  const rij = useRef<Promise<unknown>>(Promise.resolve())
  const naElkaar = <T,>(doe: () => Promise<T>): Promise<T> => {
    const deze = rij.current.then(doe)
    rij.current = deze.catch(() => null)
    return deze
  }
  // Iets bewaard terwijl de taak nog laadde: daarna nog eens vers ophalen, zodat niets terugspringt.
  const bewaard = useRef(0)
  /** De laatste wijziging per veld: enkel die zet het veld terug als ze niet bewaard raakt. */
  const laatste = useRef<Record<string, number>>({})
  /** De taak van de server op het scherm, met alles erin wat je zelf net wijzigde. */
  const haal = useCallback(async (eerste?: Promise<Detail>) => {
    // Eerst wat je net wijzigde, dan pas lezen.
    const lees = async () => { await rij.current; return api<Detail>(`/api/admin/agenda?item=${id}`) }
    let teller = bewaard.current
    let j = await (eerste ?? lees())
    const ouder = () => !!versie.current && Date.parse(j.item.updated_at) < Date.parse(versie.current)
    // Kwam er tijdens het lezen een bewaring tussen, dan is dit antwoord ouder dan wat al op het scherm staat: opnieuw,
    // tot je tijdens het lezen niets meer wijzigde. Op de versie alleen hoogstens tien keer, zodat het altijd stopt.
    for (let n = 0; bewaard.current !== teller || (n < 10 && ouder()); n++) { teller = bewaard.current; j = await lees() }
    setD(j); versie.current = j.item.updated_at; opServer.current = j.item
    return j
  }, [id])
  const laad = useCallback(async (vers = true) => {
    try { await haal(vers ? undefined : vanVoorraad(id)); setFout(null) } catch (e) { setFout(e instanceof Error ? e.message : 'Laden mislukt') }
  }, [id, haal])
  useEffect(() => { void laad(false) }, [laad])

  const mag = !!boom.rechten.aanpassen
  const personen = useMemo(() => new Map(boom.personen.map((p) => [p.id, p])), [boom.personen])

  /**
   * De beschrijving bewaart vanzelf, zonder de kalender te herladen. `gezien` = de tekst die dit venster kent: staat er
   * intussen een andere, dan weigert de server (409). Een andere datum of status is geen conflict. Geeft de bewaarde tekst.
   */
  const bewaarBeschrijving = async (json: DocNode, gezien: string[]) => {
    if (!d) return null
    return naElkaar(async () => {
      const r = await actie<{ ok: true; versie: string | null; beschrijving?: string | null }>({ actie: 'item.wijzig', id: d.item.id, beschrijving_json: json, beschrijving_gezien: gezien })
      if (r.versie) versie.current = r.versie
      voorraad.delete(d.item.id)
      return r.beschrijving ?? null
    })
  }
  const herleesTekst = async () => {
    const j = await haal()
    return { json: j.beschrijving_json ?? null, markdown: j.item.beschrijving ?? '' }
  }
  /** Meteen tonen en bewaren. Geeft terug of het gelukt is. */
  const bewaar: Bewaar = async (velden) => {
    if (!d) return false
    const nr = ++bewaard.current
    for (const k of Object.keys(velden)) laatste.current[k] = nr
    setD((x) => (x ? { ...x, item: { ...x.item, ...velden } as Item } : x))
    try {
      await naElkaar(async () => {
        const r = await actie<{ ok: true; versie: string | null }>({ actie: 'item.wijzig', id: d.item.id, versie: versie.current, ...velden })
        if (r.versie) versie.current = r.versie
        opServer.current = { ...(opServer.current ?? d.item), ...velden } as Item
      })
      onGewijzigd()
      return true
    } catch (e) {
      const server = { ...(opServer.current ?? d.item) } as Record<string, unknown>
      const terug = Object.fromEntries(Object.keys(velden).filter((k) => laatste.current[k] === nr).map((k) => [k, server[k]]))
      setD((x) => (x ? { ...x, item: { ...x.item, ...terug } as Item } : x))
      toast.error(e instanceof Error ? e.message : 'Bewaren mislukt')
      if (e instanceof ApiFout && e.status === 409) void laad()
      return false
    }
  }

  const verwijder = async () => {
    if (!d || !(await zekerWeten(`"${d.item.titel}" naar de prullenbak? Je kan het daar terugzetten.`))) return
    try {
      await actie({ actie: 'item.verwijder', id: d.item.id })
      onVerwijderd(d.item.id)
      toast.success('Naar de prullenbak', { action: { label: 'Ongedaan maken', onClick: () => { actie({ actie: 'item.herstel', id: d.item.id }).then(onGewijzigd).catch((e) => toast.error(e instanceof Error ? e.message : 'Terugzetten mislukt')) } } })
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Verwijderen mislukt') }
  }

  // Dupliceren (6 dec 2026): een kopie met alles erop en eraan; je komt meteen in de kopie terecht.
  const [dupliceert, setDupliceert] = useState(false)
  const dupliceer = async () => {
    if (!d || dupliceert) return
    setDupliceert(true)
    try {
      const r = await actie<{ ok: true; id: string; subtaken: number; bijlagen: number }>({ actie: 'item.dupliceer', id: d.item.id })
      const origineel = d.item.id
      onGewijzigd()
      onOpen(r.id)
      const extra = [r.subtaken ? `${r.subtaken} ${r.subtaken === 1 ? 'subtaak' : 'subtaken'}` : '', r.bijlagen ? `${r.bijlagen} ${r.bijlagen === 1 ? 'bijlage' : 'bijlagen'}` : ''].filter(Boolean).join(' en ')
      toast.success(`Kopie gemaakt${extra ? ` met ${extra}` : ''}. Je zit nu in de kopie.`, {
        action: { label: 'Ongedaan maken', onClick: () => { actie({ actie: 'item.verwijder', id: r.id }).then(() => { onGewijzigd(); onOpen(origineel) }).catch(() => toast.error('Ongedaan maken mislukt')) } },
      })
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Dupliceren mislukt') } finally { setDupliceert(false) }
  }

  const pad = d ? padVan(boom, d.item.lijst_id) : []
  return (
    <Lade onSluit={onSluit} maat="groot"
      titel={<span className="flex items-center gap-1 min-w-0">{pad.length ? pad.map((s, n) => <span key={n} className="flex items-center gap-1 min-w-0"><span className="truncate">{s}</span>{n < pad.length - 1 && <ChevronRight className="h-3 w-3 shrink-0" />}</span>) : <span>Agenda</span>}</span>}
      acties={d && (
        <>
          {boom.rechten.toevoegen && !d.voorlopig && <button type="button" onClick={dupliceer} disabled={dupliceert} className={`h-8 w-8 rounded-lg hover:bg-gray-100 text-gray-500 hover:text-gray-900 flex items-center justify-center disabled:opacity-50 ${focusRing}`} aria-label="Dupliceren" title="Dupliceren">{dupliceert ? <Loader2 className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4" />}</button>}
          {boom.rechten.verwijderen && <button type="button" onClick={verwijder} className={`h-8 w-8 rounded-lg hover:bg-red-50 text-gray-500 hover:text-red-600 flex items-center justify-center ${focusRing}`} aria-label="Verwijderen" title="Naar de prullenbak"><Trash2 className="h-4 w-4" /></button>}
        </>
      )}>
      {fout && <div className="m-5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800 p-3">{fout}</div>}
      {!d && !fout && <div className="py-16 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>}
      {d && <Inhoud d={d} boom={boom} mag={mag} personen={personen} bewaar={bewaar} bewaarBeschrijving={bewaarBeschrijving} herleesTekst={herleesTekst} onOpen={onOpen} herlaad={() => void laad()} onGewijzigd={onGewijzigd} onDoc={onDoc}
        onOmzetten={onOmzetten && mag && !d.voorlopig && kanOmzetten(d.item) ? (naar) => onOmzetten(naar, d.item) : undefined} magMeeting={magMeeting} onBellijst={onBellijst} />}
    </Lade>
  )
}

function Inhoud({ d, boom, mag, personen, bewaar, bewaarBeschrijving, herleesTekst, onOpen, herlaad, onGewijzigd, onDoc, onOmzetten, magMeeting, onBellijst }: {
  d: Detail; boom: BoomData; mag: boolean; personen: Map<string, BoomData['personen'][number]>
  bewaar: Bewaar; bewaarBeschrijving: BewaarTekst; herleesTekst: () => Promise<Tekst>; onOpen: (id: string) => void; herlaad: () => void; onGewijzigd: () => void; onDoc: (id: string) => void
  onOmzetten?: (naar: OmzetNaar) => void; magMeeting: boolean
  onBellijst?: (leadId: string) => void
}) {
  const i = d.item
  const [titel, setTitel, titelUit] = useTekst(i.titel, (t) => bewaar({ titel: t }))
  const klaar = i.status === 'klaar'
  const [open, setOpen] = useState<null | 'mensen' | 'labels' | 'klant' | 'lijst' | 'kleur' | 'omzetten'>(null)
  const sluit = useCallback(() => setOpen(null), [])
  const lijst = i.lijst_id ? boom.lijsten.find((l) => l.id === i.lijst_id) : null
  const labelsPer = new Map(boom.labels.map((l) => [l.id, l]))
  const klant = i.client_id ? boom.klanten.find((k) => k.id === i.client_id) : null

  return (
    <div className="px-5 sm:px-8 py-6 space-y-5">
      {d.ouder && <button type="button" onClick={() => onOpen(d.ouder!.id)} className="text-xs text-gray-500 hover:underline flex items-center gap-1"><ChevronRight className="h-3 w-3 rotate-180" />Subtaak van {d.ouder.titel}</button>}

      {/* Titel */}
      <div className="flex items-start gap-3">
        <button type="button" disabled={!mag} onClick={() => bewaar({ status: klaar ? 'open' : 'klaar' })} aria-label={klaar ? 'Terug open zetten' : 'Complete'}
          className={`mt-1.5 h-6 w-6 shrink-0 rounded-full border-2 flex items-center justify-center ${klaar ? 'bg-[#3f9a64] border-[#3f9a64] text-white' : 'border-gray-400 hover:border-gray-900'} ${focusRing}`}>
          {klaar && <Check className="h-3.5 w-3.5" />}
        </button>
        <textarea value={titel} disabled={!mag} rows={1} onChange={(e) => setTitel(e.target.value.replace(/\n/g, ' '))}
          onBlur={() => { void titelUit(titel.trim() || i.titel) }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLTextAreaElement).blur() } }}
          className={`flex-1 resize-none text-[26px] font-bold leading-tight bg-transparent border-0 p-0 focus:ring-0 focus:outline-none ${klaar ? 'line-through text-gray-400' : 'text-gray-900'}`}
          style={{ fieldSizing: 'content' } as React.CSSProperties} aria-label="Titel" />
      </div>

      {/* Snelle knoppen */}
      <div className="flex flex-wrap items-center gap-2">
        {/* Eén duidelijke groene knop om de taak af te ronden; daarna kan je ze terug openzetten. */}
        {klaar ? (
          <span className="inline-flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 h-10 rounded-xl px-3.5 text-sm font-semibold text-[color:var(--klaar-tekst)] border-l-[3px] border-l-[#4caf73]" style={{ backgroundImage: KLAAR_STIJL.backgroundImage }}><Check className="h-4 w-4" />Completed</span>
            {mag && <button type="button" onClick={() => bewaar({ status: 'open' })} className={`h-10 rounded-xl border border-gray-200 bg-white px-3 text-sm text-gray-700 hover:border-gray-400 ${focusRing}`}>Terug open</button>}
          </span>
        ) : (
          <button type="button" disabled={!mag} onClick={() => bewaar({ status: 'klaar' })}
            className={`inline-flex items-center gap-2 h-10 rounded-xl bg-[#2f7a4b] hover:bg-[#276a40] active:bg-[#215a37] text-white px-4 text-sm font-semibold shadow-sm disabled:opacity-50 ${focusRing}`}>
            <Check className="h-4 w-4" />Complete
          </button>
        )}
        {i.deadline_op && <DeadlineLabel i={i} lang />}
        {i.soort === 'meeting' && <span className="status-badge !text-xs"><Video className="h-3 w-3" />Meeting</span>}
        <button type="button" disabled={!mag} onClick={() => bewaar({ urgent: !i.urgent })} aria-pressed={i.urgent}
          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs ${i.urgent ? 'bg-red-50 border-red-300 text-red-700' : 'border-gray-200 text-gray-600 hover:border-gray-400'} ${focusRing}`}>
          <Flag className={`h-3.5 w-3.5 ${i.urgent ? 'fill-red-600 text-red-600' : ''}`} />Dringend
        </button>
        {/* Omzetten (9 dec 2026): taak of interne meeting, of meteen een afspraak met iemand van buiten (Meet of locatie) of een contentshoot. */}
        <div className="relative">
          <button type="button" disabled={!mag} onClick={() => setOpen(open === 'omzetten' ? null : 'omzetten')} aria-expanded={open === 'omzetten'}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs border-gray-200 text-gray-700 hover:border-gray-400 ${focusRing}`}>
            <ArrowRightLeft className="h-3.5 w-3.5" />Omzetten naar
          </button>
          <Popover open={open === 'omzetten'} onSluit={sluit}>
            <div className="w-full md:w-72 p-1.5">
              <OmzetKnop icoon={i.soort === 'meeting' ? <ListChecks className="h-4 w-4" /> : <Users className="h-4 w-4" />}
                titel={i.soort === 'meeting' ? 'Gewone taak' : 'Interne meeting'} tekst={i.soort === 'meeting' ? 'Blijft dezelfde taak, enkel geen meeting meer.' : 'Enkel ons team, geen uitnodiging. Blijft dezelfde taak.'}
                onClick={() => { sluit(); bewaar({ soort: i.soort === 'meeting' ? 'taak' : 'meeting' }) }} />
              {onOmzetten && magMeeting && <>
                <OmzetKnop icoon={<Video className="h-4 w-4" />} titel="Afspraak met Google Meet" tekst="Met iemand van buiten: uitnodiging met de Meet-link en een herinnering."
                  onClick={() => { sluit(); onOmzetten('meet') }} />
                <OmzetKnop icoon={<MapPin className="h-4 w-4" />} titel="Afspraak op locatie" tekst={`Met iemand van buiten, op ${i.locatie ? 'het adres van de taak' : 'Corda Campus of een ander adres'}.`}
                  onClick={() => { sluit(); onOmzetten('locatie') }} />
              </>}
              {onOmzetten && boom.shoots && (
                <OmzetKnop icoon={<Aperture className="h-4 w-4" />} titel="Contentshoot" tekst="Naar de Shoot planner met de dag, het uur, de lijst en wie erbij is."
                  onClick={() => { sluit(); onOmzetten('shoot') }} />
              )}
              {onOmzetten && (magMeeting || boom.shoots) && (
                <p className="px-2 pt-1.5 pb-1 text-[11px] text-gray-500 border-t border-gray-100 mt-1">Bij een afspraak of shoot wordt deze taak afgevinkt zodra die ingepland is. Ze blijft bewaard bij Afgevinkt.</p>
              )}
            </div>
          </Popover>
        </div>
        <span className="flex-1" />
        <Schakel aan={i.prive} disabled={!mag} onWissel={() => bewaar({ prive: !i.prive })} label={<span className="flex items-center gap-1 text-xs text-gray-600"><Lock className="h-3 w-3" />Privé</span>} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px] items-start">
      {/* Eigenschappen: rechts op een groot scherm, bovenaan op de gsm */}
      <aside className="lg:order-2 rounded-2xl bg-gray-50 border border-gray-100 p-4 space-y-4 text-sm">
        {/* Volgorde op vraag: eerst wanneer, dan wie, dan pas de deadline. */}
        <Kop icoon={<CalendarClock className="h-3.5 w-3.5" />}>{i.soort === 'meeting' ? 'Wanneer' : 'Wanneer werk je eraan'}</Kop>
        <Tijden i={i} mag={mag} bewaar={bewaar} />

        <Kop icoon={<Users className="h-3.5 w-3.5" />}>Wie</Kop>
        <WieKiezer boom={boom} gekozen={i.toegewezen} disabled={!mag}
          onWissel={(p) => bewaar({ toegewezen: i.toegewezen.includes(p) ? i.toegewezen.filter((x) => x !== p) : [...i.toegewezen, p] })} />

        {i.soort !== 'meeting' && <>
          <Kop icoon={<Clock className="h-3.5 w-3.5" />}>Deadline</Kop>
          <DeadlineVeld i={i} mag={mag} bewaar={bewaar} naVerschuiven={() => { herlaad(); onGewijzigd() }} />
        </>}

        {i.soort !== 'meeting' && i.bron === 'ag' && <>
          <Kop icoon={<Repeat className="h-3.5 w-3.5" />}>Herhalen</Kop>
          <HerhaalKeuze waarde={i.herhaling ?? null} disabled={!mag} onKies={(h) => bewaar({ herhaling: h })}
            uitleg={i.herhaling ? `Vink je ze af, dan staat ze er opnieuw op ${langeDag(volgendeKeer(itemDatum(i), i.herhaling, vandaag(), i.velden))}.` : null} />
        </>}

        <Kop icoon={<Building2 className="h-3.5 w-3.5" />}>Klant</Kop>
        <div className="relative">
          <button type="button" disabled={!mag} onClick={() => setOpen(open === 'klant' ? null : 'klant')} className={`rounded-lg px-1.5 py-1 -mx-1.5 hover:bg-gray-50 text-left ${focusRing}`}>
            {klant ? <span className="inline-flex items-center gap-1.5">{boom.klantKleuren[klant.id] && <span className="h-2.5 w-2.5 rounded-full" style={{ background: boom.klantKleuren[klant.id] }} />}{klant.naam}</span> : <span className="text-gray-400">Geen klant{lijst?.client_id || lijst?.map_id ? ' (volgt de map)' : ''}</span>}
          </button>
          <Popover open={open === 'klant'} onSluit={sluit}><KlantLijst boom={boom} gekozen={i.client_id} onKies={(k) => { bewaar({ client_id: k }); sluit() }} /></Popover>
        </div>

        {/* Agenda → Pipeline: bij welke kaart de taak hoort, of met één klik een (nieuwe) kaart. */}
        {i.bron === 'ag' && !d.voorlopig && d.pipeline !== undefined && (d.pipeline || boom.pipeline?.nieuw || boom.pipeline?.koppelen) && <>
          <Kop icoon={<KanbanSquare className="h-3.5 w-3.5" />}>Pipeline</Kop>
          <PipelineVeld boom={boom} itemId={i.id} titel={i.titel} lijstId={i.lijst_id} clientId={i.client_id} kaart={d.pipeline ?? null}
            onGekoppeld={() => { onGewijzigd(); herlaad() }} />
        </>}

        <Kop icoon={<Tag className="h-3.5 w-3.5" />}>Labels</Kop>
        <div className="relative">
          <button type="button" disabled={!mag} onClick={() => setOpen(open === 'labels' ? null : 'labels')} className={`flex flex-wrap gap-1 min-h-7 rounded-lg px-1.5 py-1 -mx-1.5 hover:bg-gray-50 ${focusRing}`}>
            {i.labels.filter((l) => labelsPer.has(l)).length ? i.labels.map((l) => labelsPer.get(l)).filter(Boolean).map((l) => (
              <span key={l!.id} className="rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: l!.kleur, color: '#0f0f0f' }}>{l!.naam}</span>
            )) : <span className="text-gray-400">Geen</span>}
          </button>
          {/* Nog geen label: het voorstel uit de titel en de map, één klik om toe te voegen. */}
          {mag && !i.labels.some((l) => labelsPer.has(l)) && (() => {
            const v = labelVoorstel(boom, { titel: i.titel, lijst_id: i.lijst_id, soort: i.soort })
            return v ? (
              <button type="button" onClick={() => bewaar({ labels: [...i.labels, v.id] })} title="Voorstel: klik om toe te voegen"
                className={`mt-1 inline-flex items-center gap-1 rounded-full border border-dashed border-gray-400 px-2.5 py-0.5 text-xs text-gray-700 hover:border-gray-900 ${focusRing}`}>
                <Plus className="h-3 w-3" />{v.naam}<span className="text-gray-400">· voorstel</span>
              </button>
            ) : null
          })()}
          <Popover open={open === 'labels'} onSluit={sluit}>
            <div className="w-full md:w-56 p-2 max-h-72 overflow-y-auto">
              {boom.labels.map((l) => {
                const aan = i.labels.includes(l.id)
                return (
                  <button key={l.id} type="button" role="checkbox" aria-checked={aan} onClick={() => bewaar({ labels: aan ? i.labels.filter((x) => x !== l.id) : [...i.labels, l.id] })}
                    className={`w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-gray-50 ${focusRing}`}>
                    <span className="h-3 w-3 rounded-full" style={{ background: l.kleur }} /><span className="flex-1 text-left">{l.naam}</span>{aan && <Check className="h-4 w-4" />}
                  </button>
                )
              })}
              {!boom.labels.length && <p className="text-xs text-gray-500 p-2">Nog geen labels. Maak ze in Instellingen.</p>}
            </div>
          </Popover>
        </div>

        <Kop icoon={<ListTree className="h-3.5 w-3.5" />}>Map</Kop>
        <div className="relative">
          <button type="button" disabled={!mag} onClick={() => setOpen(open === 'lijst' ? null : 'lijst')} className={`rounded-lg px-1.5 py-1 -mx-1.5 hover:bg-gray-50 text-left max-w-full ${focusRing}`}>
            {lijst ? <MapLabel boom={boom} lijstId={lijst.id} /> : <span className="text-gray-400">Geen map: kies er een</span>}
          </button>
          <Popover open={open === 'lijst'} onSluit={sluit}><MapKiezer boom={boom} gekozen={i.lijst_id} leeg="Geen map (enkel in de agenda)" onKies={(l) => { bewaar({ lijst_id: l }); sluit() }} /></Popover>
        </div>

        <Kop icoon={<Palette className="h-3.5 w-3.5" />}>Kleur</Kop>
        <KleurKeuze waarde={i.kleur} onKies={(k) => mag && bewaar({ kleur: k })} leeg="Automatisch" />

        {/* Plaats bij elke taak (6 dec 2026): een adres geeft de reistijd vanaf Corda Campus in de agenda. */}
        <Kop icoon={<MapPin className="h-3.5 w-3.5" />}>Plaats</Kop>
        <div className="space-y-1">
          <TekstVeld waarde={i.locatie ?? ''} mag={mag} plaats="Adres, voor de reistijd" onBewaar={(v) => bewaar({ locatie: v || null })} />
          {/* Tikken opent het adres in de kaarten-app. */}
          {i.locatie && <AdresLink adres={i.locatie} className="text-xs text-gray-600 break-words" />}
        </div>
        {(i.soort === 'meeting' || i.meet_url) && <>
          <Kop icoon={<Video className="h-3.5 w-3.5" />}>Link</Kop>
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex-1 min-w-0"><TekstVeld waarde={i.meet_url ?? ''} mag={mag} plaats="https://…" onBewaar={(v) => bewaar({ meet_url: v || null })} /></div>
            {i.meet_url && <a href={i.meet_url} target="_blank" rel="noopener noreferrer" className="btn-primary !py-1 !px-2.5 !text-xs shrink-0">Deelnemen</a>}
          </div>
        </>}
      </aside>

      <div className="lg:order-1 space-y-6 min-w-0">
      {/* Terugbeltaak uit een bellijst: verder zoals in focus mode (niet opgenomen, geen interesse, terugbellen, mail, afspraak). */}
      {onBellijst && belLead(i.velden) && (
        <div className="rounded-2xl border border-gray-200 bg-white p-4 flex flex-wrap items-center gap-3">
          <span className="h-9 w-9 rounded-xl bg-gray-900 text-white flex items-center justify-center shrink-0"><PhoneCall className="h-4 w-4" /></span>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold">Uit de bellijst</div>
            <div className="text-xs text-gray-600">Gebeld? Zet hier wat het werd, zoals in focus mode.</div>
          </div>
          <button type="button" onClick={() => onBellijst(belLead(i.velden)!)} className={`btn-primary ${focusRing}`}>Uitkomst invullen</button>
        </div>
      )}
      {/* Boekhouding & Fiscaal (20 dec 2026): status, bedragen, checklist en documenten staan bij de fiscale taak. */}
      {fiscaleTaak(i.velden) && (
        <div className="rounded-2xl border border-gray-200 bg-white p-4 flex flex-wrap items-center gap-3">
          <span className="h-9 w-9 rounded-xl bg-gray-900 text-white flex items-center justify-center shrink-0"><Landmark className="h-4 w-4" /></span>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold">Boekhouding & Fiscaal</div>
            <div className="text-xs text-gray-600">Status, bedragen, checklist en documenten vind je bij de fiscale taak.</div>
          </div>
          <PaginaLink knop href={`/admin/fiscaal?taak=${fiscaleTaak(i.velden)}`} className={`btn-primary ${focusRing}`}>Openen</PaginaLink>
        </div>
      )}
      {/* Welke mail ging er naar die lead en naar wie (17 dec 2026). */}
      {onBellijst && belLead(i.velden) && <VerstuurdeMails leadId={belLead(i.velden)!} />}
      {d.voorlopig ? (
        // De beschrijving, bijlagen en subtaken komen er zo bij (de rest staat er al).
        <div className="space-y-3" aria-busy="true">
          <div className="label-mono text-[10px] uppercase text-gray-500">Beschrijving</div>
          <div className="h-24 rounded-xl border border-gray-100 bg-gray-50 animate-pulse" />
          <div className="h-10 rounded-xl bg-gray-50 animate-pulse" />
        </div>
      ) : <>
        {/* Beschrijving */}
        <Beschrijving key={i.id} json={d.beschrijving_json ?? null} markdown={i.beschrijving ?? ''} itemId={i.id} mag={mag} context={i.titel} opslaan={bewaarBeschrijving} herlees={herleesTekst} />

        {/* Bijlagen en docs */}
        <Bijlagen d={d} mag={mag} magToevoegen={!!boom.rechten.toevoegen} herlaad={herlaad} onDoc={onDoc} />

        {/* Subtaken */}
        <Subtaken d={d} boom={boom} mag={mag && !!boom.rechten.toevoegen} personen={personen} onOpen={onOpen} herlaad={() => { herlaad(); onGewijzigd() }} />
      </>}

      {/* Velden uit ClickUp */}
      {i.velden && Object.keys(i.velden).some((k) => !INTERNE_VELDEN.has(k)) && (
        <div>
          <div className="label-mono text-[10px] uppercase text-gray-500 mb-1.5">Velden</div>
          <dl className="grid grid-cols-[140px_1fr] gap-x-3 gap-y-1 text-sm">
            {Object.entries(i.velden).filter(([k]) => !INTERNE_VELDEN.has(k)).map(([k, v]) => (
              <div key={k} className="contents"><dt className="text-gray-500 truncate">{k}</dt><dd className="text-gray-900 break-words">{Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? 'Ja' : 'Nee') : String(v)}</dd></div>
            ))}
          </dl>
        </div>
      )}

      <div className="text-[11px] text-gray-400 border-t border-gray-100 pt-3 space-y-0.5">
        {d.gemaakt_op && <div>Gemaakt{d.gemaakt_door ? ` door ${d.gemaakt_door}` : ''} op {new Date(d.gemaakt_op).toLocaleString('nl-BE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Brussels' })}</div>}
        {i.afgerond_op && <div>Completed{i.afgerond_door ? ` door ${i.afgerond_door}` : ''} op {new Date(i.afgerond_op).toLocaleString('nl-BE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Brussels' })}</div>}
      </div>
      </div>
      </div>
    </div>
  )
}

function Kop({ icoon, children }: { icoon: React.ReactNode; children: React.ReactNode }) {
  return <div className="flex items-center gap-1.5 label-mono text-[10px] uppercase tracking-wide text-gray-500 -mb-2.5">{icoon}<span>{children}</span></div>
}

/**
 * Een veld met tekst: volgt de taak en bewaart als je eruit gaat. Lukt dat niet, dan blijft staan wat je typte
 * en probeert het veld opnieuw zodra je er weer uit gaat.
 */
function useTekst(waarde: string, bewaar: (t: string) => Promise<boolean>) {
  const [tekst, setTekst] = useState(waarde)
  /** Getypt en nog niet bewaard: dan neemt het veld de tekst van de taak niet over. */
  const nog = useRef<{ bezig: boolean } | null>(null)
  useEffect(() => { if (!nog.current) setTekst(waarde) }, [waarde])
  const uit = async (t = tekst.trim()) => {
    if (t === waarde) { if (!nog.current?.bezig) nog.current = null; setTekst(waarde); return }
    const deze = { bezig: true }
    nog.current = deze
    const gelukt = await bewaar(t)
    deze.bezig = false
    if (!gelukt || nog.current !== deze) return
    nog.current = null
    setTekst((x) => (x.trim() === t ? t : x))
  }
  return [tekst, setTekst, uit] as const
}

function TekstVeld({ waarde, mag, plaats, onBewaar }: { waarde: string; mag: boolean; plaats: string; onBewaar: (v: string) => Promise<boolean> }) {
  const [v, setV, uit] = useTekst(waarde, onBewaar)
  return <input value={v} disabled={!mag} placeholder={plaats} onChange={(e) => setV(e.target.value)} onBlur={() => { void uit() }}
    onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} className="input-base !py-1.5 text-sm" />
}

/**
 * De deadline: tegen wanneer het af moet, altijd met uur. Staat er geen ander
 * moment, dan staat de taak bovenaan die dag. Bij een taak uit ClickUp met enkel
 * een einde schuift dat einde mee.
 */
function DeadlineVeld({ i, mag, bewaar, naVerschuiven }: { i: Item; mag: boolean; bewaar: Bewaar; naVerschuiven: () => void }) {
  const gekoppeld = enkelDeadline(i) && !!i.eind_op
  const zet = (iso: string | null) => bewaar(gekoppeld ? { deadline_op: iso, eind_op: iso } : { deadline_op: iso })
  const dd = i.deadline_op ? dag(i.deadline_op) : '', du = i.deadline_op ? uur(i.deadline_op) : ''
  const inp = 'input-base !py-1 !px-2 text-sm'
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <DatumInvoer leegMag disabled={!mag} waarde={dd} onKies={(v) => zet(v ? zoneNaarIso(v, du || '17:00') : null)} className={`${inp} !w-[9.5rem]`} aria-label="Datum deadline" />
        <DatumInvoer type="time" step={300} disabled={!mag} waarde={du} onKies={(v) => zet(zoneNaarIso(dd || vandaag(), v))} className={`${inp} !w-[6.5rem]`} aria-label="Uur deadline" />
        {mag && i.deadline_op && <button type="button" onClick={() => zet(null)} className="text-xs text-gray-500 underline">wissen</button>}
      </div>
      {mag && (
        <div className="flex flex-wrap gap-1.5">
          {snelleDeadlines().map((s) => (
            <button key={s.label} type="button" onClick={() => zet(s.iso)} aria-pressed={i.deadline_op ? Date.parse(i.deadline_op) === Date.parse(s.iso) : false}
              className={`text-xs rounded-full border px-2 py-0.5 ${i.deadline_op && Date.parse(i.deadline_op) === Date.parse(s.iso) ? 'bg-gray-900 border-gray-900 text-white' : 'border-gray-200 hover:border-gray-400'} ${focusRing}`}>{s.label}</button>
          ))}
        </div>
      )}
      {/* Versie 3, fase 4: vóór de deadline verschuiven met reden en oplossing telt niet als een gebroken afspraak. */}
      {i.bron === 'ag' && i.status !== 'klaar' && <DeadlineVerschuiven doel={{ soort: 'agenda', id: i.id }} deadline={i.deadline_op} onKlaar={naVerschuiven} />}
    </div>
  )
}

/** Datum en uur. Hele dag = enkel datums; anders begin en einde met uur. Alles in Belgische tijd. */
function Tijden({ i, mag, bewaar }: { i: Item; mag: boolean; bewaar: Bewaar }) {
  const sd = i.start_op ? dag(i.start_op) : '', st = i.start_op ? uur(i.start_op) : ''
  const ed = i.eind_op ? dag(i.eind_op) : '', et = i.eind_op ? uur(i.eind_op) : ''
  const zetHeleDag = (aan: boolean) => {
    if (aan) bewaar({ heel_dag: true, start_op: i.start_op && sd !== ed ? zoneNaarIso(sd, '00:00') : null, eind_op: ed ? zoneNaarIso(ed, '00:00') : null })
    else {
      const d = ed || sd || vandaag()
      bewaar({ heel_dag: false, start_op: zoneNaarIso(d, '09:00'), eind_op: zoneNaarIso(d, '10:00') })
    }
  }
  const zetStart = (nd: string, nt: string) => {
    if (!nd) { bewaar({ start_op: null }); return }
    const nieuw = zoneNaarIso(nd, i.heel_dag ? '00:00' : nt || '09:00')
    // Het einde schuift mee zodat de duur blijft.
    const duur = i.start_op && i.eind_op ? Date.parse(i.eind_op) - Date.parse(i.start_op) : i.heel_dag ? 0 : 3600_000
    const eind = !i.eind_op || Date.parse(i.eind_op) < Date.parse(nieuw) || i.start_op ? new Date(Date.parse(nieuw) + duur).toISOString() : i.eind_op
    bewaar({ start_op: nieuw, eind_op: eind })
  }
  const zetEind = (nd: string, nt: string) => {
    if (!nd) { bewaar({ eind_op: null }); return }
    const nieuw = zoneNaarIso(nd, i.heel_dag ? '00:00' : nt || et || '10:00')
    if (i.start_op && Date.parse(nieuw) < Date.parse(i.start_op)) { toast.error('Het einde ligt voor het begin.'); return }
    bewaar({ eind_op: nieuw })
  }
  const inp = 'input-base !py-1 !px-2 text-sm'
  return (
    <div className="space-y-2">
      <Schakel aan={i.heel_dag} disabled={!mag} onWissel={() => zetHeleDag(!i.heel_dag)} label={<span className="text-xs text-gray-600">Hele dag (zonder uur)</span>} />
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-gray-500 w-9">{i.heel_dag ? 'Start' : 'Van'}</span>
        <DatumInvoer leegMag disabled={!mag} waarde={sd} onKies={(v) => zetStart(v, st)} className={`${inp} !w-[9.5rem]`} aria-label="Startdatum" />
        {!i.heel_dag && <DatumInvoer type="time" step={300} disabled={!mag} waarde={st} onKies={(v) => zetStart(sd || ed || vandaag(), v)} className={`${inp} !w-[6.5rem]`} aria-label="Startuur" />}
        {i.heel_dag && sd && <button type="button" onClick={() => bewaar({ start_op: null })} className="text-xs text-gray-500 underline">wissen</button>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-gray-500 w-9">{i.heel_dag ? 'Tegen' : 'Tot'}</span>
        <DatumInvoer leegMag disabled={!mag} waarde={ed} onKies={(v) => zetEind(v, et)} className={`${inp} !w-[9.5rem]`} aria-label="Einddatum" />
        {!i.heel_dag && <DatumInvoer type="time" step={300} disabled={!mag} waarde={et} onKies={(v) => zetEind(ed || sd || vandaag(), v)} className={`${inp} !w-[6.5rem]`} aria-label="Einduur" />}
        {mag && !ed && <>
          <button type="button" onClick={() => zetEind(vandaag(), et)} className="text-xs rounded-full border border-gray-200 px-2 py-0.5 hover:border-gray-400">Vandaag</button>
          <button type="button" onClick={() => zetEind(plusDagen(vandaag(), 1), et)} className="text-xs rounded-full border border-gray-200 px-2 py-0.5 hover:border-gray-400">Morgen</button>
        </>}
      </div>
    </div>
  )
}

/**
 * De beschrijving als opgemaakte tekst, zoals de documenten: koppen, vet, markeren,
 * lijstjes, afvinklijst, tabellen en links. Wat uit ClickUp komt (markdown) wordt
 * netjes getoond. Typen bewaart vanzelf; de microfoon zet tekst onderaan.
 */
type Tekst = { json: DocNode | null; markdown: string }
type BewaarTekst = (json: DocNode, gezien: string[]) => Promise<string | null>

function Beschrijving({ itemId, json, markdown, mag, context, opslaan, herlees }: Tekst & { itemId: string; mag: boolean; context: string; opslaan: BewaarTekst; herlees: () => Promise<Tekst> }) {
  const [stand, setStand] = useState<'' | 'bezig' | 'ok' | 'fout'>('')
  // Waar de editor van vertrok, en welke tekst de server volgens dit venster heeft (`verstuurd`: viel het antwoord weg, dan kan die er toch staan).
  const [bron, setBron] = useState({ json, markdown, n: 0 })
  const bekend = useRef(markdown)
  const verstuurd = useRef<string | null>(null)
  // Schreef iemand anders intussen iets in deze taak, dan blijft staan wat jij typte en bewaart er niets meer vanzelf.
  const [conflict, setConflict] = useState(false)
  const conflictRef = useRef(false)
  const dicht = useRef(false)
  const wacht = useRef<DocNode | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const opslaanRef = useRef(opslaan)
  opslaanRef.current = opslaan
  const editorRef = useRef<Editor | null>(null)
  // Eén bewaring tegelijk, altijd de laatste tekst; wat niet bewaard raakte, gaat mee bij de volgende poging of het sluiten.
  const [rij] = useState(() => bewaarRij<DocNode>(async (j) => {
    if (conflictRef.current) return
    const gezien = [bekend.current, ...(verstuurd.current === null ? [] : [verstuurd.current])]
    verstuurd.current = markdownVanDoc(schoonDocJson(j))
    try { bekend.current = (await opslaanRef.current(j, gezien)) ?? '' } catch (e) {
      if (!(e instanceof ApiFout) || e.status !== 409) throw e
      conflictRef.current = true; setConflict(true)
      if (dicht.current) meldNietBewaard(verstuurd.current)
    }
  }))
  const flush = useCallback(async () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    const j = wacht.current
    wacht.current = null
    if (j) setStand('bezig')
    try { await (j ? rij.zet(j) : rij.rest()); if (conflictRef.current) setStand('fout'); else if (j && !wacht.current) setStand('ok') } catch (e) { setStand('fout'); toast.error(e instanceof Error ? e.message : 'Bewaren mislukt') }
  }, [rij])
  // Venster dicht of andere taak: wat nog niet bewaard was, meteen bewaren.
  useEffect(() => { dicht.current = false; return () => { dicht.current = true; void flush() } }, [flush])
  const toon = useCallback((v: Tekst) => {
    bekend.current = v.markdown; verstuurd.current = null; dicteer.current = null; aangeraakt.current = false
    setBron((b) => ({ ...v, n: b.n + 1 }))
  }, [])
  // De taak werd opnieuw geladen en de tekst is intussen anders: typte je zelf niets, dan toont de editor de nieuwe.
  useEffect(() => {
    if (markdown !== bekend.current && markdown !== verstuurd.current && !wacht.current && !conflictRef.current) toon({ json, markdown })
  }, [markdown, json, toon])
  const laadLaatste = async () => {
    try {
      const v = await herlees()
      if (timer.current) { clearTimeout(timer.current); timer.current = null }
      wacht.current = null; conflictRef.current = false
      setConflict(false); setStand(''); toon(v)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Laden mislukt') }
  }
  // Enkel wat iemand zelf doet telt (typen, afvinken, inspreken). Bij het openen zet de editor
  // tabellen netjes; dat mag niet bewaren, anders telt elke geopende taak als "in de app aangepast".
  const handmatig = useRef(false)
  const aangeraakt = useRef(false)
  const onWijzig = useCallback((j: DocNode, _t: string, e: Editor) => {
    if (!mag || (!aangeraakt.current && !handmatig.current && !e.isFocused)) return
    wacht.current = j
    setStand('')
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => { void flush() }, 900)
  }, [mag, flush])
  const onKlaar = useCallback((e: Editor) => { editorRef.current = e }, [])

  // Inspreken: de tekst komt als nieuwe alinea onderaan; de opgekuiste versie vervangt daarna die alinea.
  const dicteer = useRef<{ from: number; to: number; tekst: string } | null>(null)
  const voegIn = (t: string) => {
    const e = editorRef.current
    const tekst = t.trim()
    if (!e || !tekst) return
    const alinea = { type: 'paragraph', content: [{ type: 'text', text: tekst }] }
    handmatig.current = true
    try {
      if (e.isEmpty) {
        e.chain().insertContentAt({ from: 0, to: e.state.doc.content.size }, alinea).run()
        dicteer.current = { from: 1, to: 1 + tekst.length, tekst }
        return
      }
      const eind = e.state.doc.content.size
      e.chain().insertContentAt(eind, alinea).run()
      dicteer.current = { from: eind + 1, to: eind + 1 + tekst.length, tekst }
    } finally { handmatig.current = false }
  }
  const zetIngesproken = (f: (oud: string) => string) => {
    const e = editorRef.current
    if (!e) return
    const d = dicteer.current
    const staatErNog = !!d && d.to <= e.state.doc.content.size && e.state.doc.textBetween(d.from, d.to) === d.tekst
    if (d && staatErNog) {
      const nieuw = f(d.tekst)
      if (nieuw.startsWith(`${d.tekst}\n`)) { voegIn(nieuw.slice(d.tekst.length + 1)); return }
      if (!nieuw.trim()) return
      handmatig.current = true
      try { e.chain().insertContentAt({ from: d.from, to: d.to }, { type: 'text', text: nieuw }).run() } finally { handmatig.current = false }
      dicteer.current = { from: d.from, to: d.from + nieuw.length, tekst: nieuw }
      return
    }
    voegIn(f(''))
  }

  if (!mag && !markdown.trim() && !json) return null
  return (
    <div>
      <div className="flex items-center justify-between mb-1.5">
        <div className="label-mono text-[10px] uppercase text-gray-500">Beschrijving</div>
        {mag && (
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-gray-400" aria-live="polite">{stand === 'bezig' ? 'Bewaren…' : stand === 'ok' ? 'Bewaard' : stand === 'fout' ? 'Niet bewaard' : ''}</span>
            <DicteerKnop zet={zetIngesproken} context={context} klein />
          </div>
        )}
      </div>
      {conflict && (
        <div role="alert" className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl px-4 py-2.5 bg-amber-50 text-amber-900 text-sm">
          <span className="flex-1 min-w-[14rem]">Iemand anders paste deze tekst intussen aan. Kopieer wat je net typte en laad dan de laatste versie.</span>
          <button type="button" onClick={() => { void laadLaatste() }} className={`btn-secondary !py-1 !px-2.5 !text-xs ${focusRing}`}>Laatste versie laden</button>
        </div>
      )}
      <div onPointerDownCapture={() => { aangeraakt.current = true }} onKeyDownCapture={() => { aangeraakt.current = true }}
        className="rounded-xl border border-gray-100 bg-white px-4 py-3 transition-colors hover:border-gray-200 focus-within:border-gray-300">
        <RijkeEditor key={bron.n} docId={itemId} json={bron.json} markdown={bron.markdown} mag={mag} kort onWijzig={onWijzig} onKlaar={onKlaar}
          placeholder="Schrijf hier. Typ - voor een lijstje, [ ] voor een afvinklijst, # voor een titel. Selecteer tekst om te markeren." />
      </div>
    </div>
  )
}

function Subtaken({ d, boom, mag, personen, onOpen, herlaad }: { d: Detail; boom: BoomData; mag: boolean; personen: Map<string, BoomData['personen'][number]>; onOpen: (id: string) => void; herlaad: () => void }) {
  const [nieuw, setNieuw] = useState('')
  const [bezig, setBezig] = useState(false)
  const voegToe = useEenTegelijk(async () => {
    const t = nieuw.trim()
    if (!t) return
    setBezig(true)
    try {
      await actie({ actie: 'item.nieuw', titel: t, parent_id: d.item.id, lijst_id: d.item.lijst_id, client_id: d.item.client_id, heel_dag: true, toegewezen: d.item.toegewezen })
      setNieuw(''); herlaad()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Toevoegen mislukt') } finally { setBezig(false) }
  })
  if (!d.subtaken.length && !mag) return null
  const wissel = async (s: Item) => {
    try { await actie({ actie: 'item.wijzig', id: s.id, status: s.status === 'klaar' ? 'open' : 'klaar' }); herlaad() } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') }
  }
  const klaar = d.subtaken.filter((s) => s.status === 'klaar').length
  return (
    <div>
      <div className="label-mono text-[10px] uppercase text-gray-500 mb-1.5">Subtaken {d.subtaken.length > 0 && <span className="text-gray-400">· {klaar}/{d.subtaken.length}</span>}</div>
      <ul className="divide-y divide-gray-100 rounded-xl border border-gray-100">
        {d.subtaken.map((s) => (
          <li key={s.id} className="flex items-center gap-2 px-3 py-2">
            <button type="button" disabled={!boom.rechten.aanpassen} onClick={() => wissel(s)} aria-label={s.status === 'klaar' ? 'Terug open zetten' : 'Afvinken'}
              className={`h-4 w-4 shrink-0 rounded-full border flex items-center justify-center ${s.status === 'klaar' ? 'bg-gray-900 border-gray-900 text-white' : 'border-gray-400'} ${focusRing}`}>{s.status === 'klaar' && <Check className="h-2.5 w-2.5" />}</button>
            <button type="button" onClick={() => onOpen(s.id)} className={`flex-1 text-left text-sm truncate hover:underline ${s.status === 'klaar' ? 'line-through text-gray-400' : ''}`}>{s.titel}</button>
            {s.eind_op && <span className="text-[11px] text-gray-500 tabular-nums">{new Date(s.eind_op).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', timeZone: 'Europe/Brussels' })}</span>}
            <span className="inline-flex -space-x-1">{s.toegewezen.slice(0, 2).map((p) => <PersoonFoto key={p} naam={personen.get(p)?.naam ?? '?'} maat={16} />)}</span>
          </li>
        ))}
        {mag && (
          <li className="flex items-center gap-2 px-3 py-1.5">
            <Plus className="h-4 w-4 text-gray-400" />
            <input value={nieuw} onChange={(e) => setNieuw(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') voegToe() }} disabled={bezig} placeholder="Subtaak toevoegen" className="flex-1 bg-transparent text-sm border-0 p-1 focus:ring-0 focus:outline-none" />
            {bezig && <Loader2 className="h-4 w-4 animate-spin text-gray-400" />}
          </li>
        )}
      </ul>
    </div>
  )
}

export function KlantLijst({ boom, gekozen, onKies }: { boom: BoomData; gekozen: string | null; onKies: (id: string | null) => void }) {
  const [q, setQ] = useState('')
  const lijst = boom.klanten.filter((k) => !k.gearchiveerd && k.naam.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 80)
  return (
    <div className="w-full md:w-72 p-2">
      <div className="relative mb-1.5"><Search className="h-3.5 w-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
        <input {...zoekVeld()} autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Zoek een klant…" className="input-base !py-1.5 !pl-8 text-sm" aria-label="Zoek een klant" />
      </div>
      <ul className="max-h-64 overflow-y-auto">
        <li><button type="button" onClick={() => onKies(null)} className="w-full text-left rounded-lg px-2 py-1.5 text-sm text-gray-500 hover:bg-gray-50">Geen klant</button></li>
        {lijst.map((k) => (
          <li key={k.id}><button type="button" onClick={() => onKies(k.id)} className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-gray-50">
            <span className="h-2.5 w-2.5 rounded-full border border-black/10" style={{ background: boom.klantKleuren[k.id] ?? 'transparent' }} />
            <span className="flex-1 text-left truncate">{k.naam}</span>{gekozen === k.id && <Check className="h-4 w-4" />}
          </button></li>
        ))}
      </ul>
    </div>
  )
}

export function LijstKiezer({ boom, gekozen, onKies, zonder = 'Enkel in de agenda (geen lijst)' }: { boom: BoomData; gekozen: string | null; onKies: (id: string | null) => void; zonder?: string | null }) {
  const [q, setQ] = useState('')
  const z = q.trim().toLowerCase()
  const rijen = boom.lijsten.map((l) => ({ l, pad: padVan(boom, l.id) })).filter((x) => !z || x.pad.join(' ').toLowerCase().includes(z))
    .sort((a, b) => a.pad.join('/').localeCompare(b.pad.join('/')))
  return (
    <div className="w-full md:w-80 p-2">
      <div className="relative mb-1.5"><Search className="h-3.5 w-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
        <input {...zoekVeld()} autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Zoek een lijst, map of klant…" className="input-base !py-1.5 !pl-8 text-sm" aria-label="Zoek een lijst" />
      </div>
      <ul className="max-h-72 overflow-y-auto">
        {zonder && <li><button type="button" onClick={() => onKies(null)} className="w-full text-left rounded-lg px-2 py-1.5 text-sm text-gray-500 hover:bg-gray-50">{zonder}</button></li>}
        {rijen.slice(0, 200).map(({ l, pad }) => (
          <li key={l.id}><button type="button" onClick={() => onKies(l.id)} className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-gray-50">
            <span className="flex-1 text-left min-w-0"><span className="block truncate font-medium">{l.naam}</span><span className="block truncate text-[11px] text-gray-500">{pad.slice(0, -1).join(' › ')}</span></span>
            {l.prive && <Lock className="h-3 w-3 text-gray-400" />}{gekozen === l.id && <Check className="h-4 w-4" />}
          </button></li>
        ))}
        {!rijen.length && <li className="px-2 py-3 text-xs text-gray-500">Niets gevonden.</li>}
      </ul>
    </div>
  )
}

const grootteTekst = (b: number | null) => (!b ? '' : b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} kB` : `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB`)

/**
 * Bestanden, links en documenten bij een taak: opladen (rechtstreeks naar de opslag), een link naar een
 * website, een screenshot plakken, foto's als voorbeeld, weghalen (het bestand zelf blijft bewaard).
 */
function Bijlagen({ d, mag, magToevoegen, herlaad, onDoc }: { d: Detail; mag: boolean; magToevoegen: boolean; herlaad: () => void; onDoc: (id: string) => void }) {
  const [bezig, setBezig] = useState<string | null>(null)
  const [linkOpen, setLinkOpen] = useState(false)
  const invoer = useRef<HTMLInputElement>(null)
  const laadOp = async (bestanden: FileList | File[] | null) => {
    const lijst = bestanden ? Array.from(bestanden) : []
    if (!lijst.length) return
    for (const f of lijst) {
      setBezig(f.name)
      try { await laadTaakBestandOp(d.item.id, f) } catch (e) { toast.error(`${f.name}: ${e instanceof Error ? e.message : 'opladen mislukt'}`) }
    }
    setBezig(null)
    if (invoer.current) invoer.current.value = ''
    herlaad()
  }
  const link = async (url: string, naam: string | null) => {
    setBezig(naam || linkNaam(url))
    try { await voegTaakLinkToe(d.item.id, url, naam); setLinkOpen(false); herlaad() } catch (e) { toast.error(e instanceof Error ? e.message : 'Link toevoegen mislukt'); return false } finally { setBezig(null) }
  }
  const weg = async (b: Bijlage) => {
    if (!(await zekerWeten(`"${b.naam}" uit deze taak halen?`))) return
    try { await actie({ actie: 'bijlage.verwijder', id: b.id }); herlaad() } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') }
  }
  const nieuwDoc = async () => {
    try { const r = await actie({ actie: 'doc.nieuw', item_id: d.item.id, titel: `Notities: ${d.item.titel}`.slice(0, 300) }); if (r.id) onDoc(r.id) } catch (e) { toast.error(e instanceof Error ? e.message : 'Aanmaken mislukt') }
  }
  // Een screenshot of een link plakken (Cmd/Ctrl+V) in dit blok.
  const plak = (e: React.ClipboardEvent) => {
    if (!mag || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
    const p = uitPlaksel(e)
    if (p.bestanden.length) { e.preventDefault(); laadOp(p.bestanden) } else if (p.link) { e.preventDefault(); link(p.link, null) }
  }
  const beelden = d.bijlagen.filter((b) => !b.url && isBeeld(b))
  const links = d.bijlagen.filter((b) => !!b.url)
  const bestanden = d.bijlagen.filter((b) => !b.url && !isBeeld(b))
  const leeg = !d.bijlagen.length && !d.docs.length
  const opVal = (e: React.DragEvent) => { e.preventDefault(); if (mag) laadOp(e.dataTransfer.files) }
  if (leeg && !mag) return null
  const verwijderKnop = (b: Bijlage) => mag && <button type="button" onClick={() => weg(b)} aria-label={`${b.naam} weghalen`} className={`h-7 w-7 rounded-lg hover:bg-red-50 text-gray-400 hover:text-red-600 flex items-center justify-center shrink-0 ${focusRing}`}><Trash2 className="h-3.5 w-3.5" /></button>
  return (
    <div onPaste={plak}>
      <div className="flex items-center justify-between mb-1.5 gap-2">
        <div className="label-mono text-[10px] uppercase text-gray-500">Bestanden en links {!leeg && <span className="text-gray-400">· {d.bijlagen.length + d.docs.length}</span>}</div>
        {mag && (
          <div className="flex flex-wrap justify-end gap-1.5">
            {magToevoegen && <button type="button" onClick={nieuwDoc} className="btn-secondary !py-1 !px-2.5 !text-xs"><FilePlus2 className="h-3.5 w-3.5" />Document</button>}
            <button type="button" onClick={() => setLinkOpen(true)} className="btn-secondary !py-1 !px-2.5 !text-xs"><Link2 className="h-3.5 w-3.5" />Link</button>
            <button type="button" disabled={!!bezig} onClick={() => invoer.current?.click()} className="btn-secondary !py-1 !px-2.5 !text-xs">{bezig ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Paperclip className="h-3.5 w-3.5" />}Bestand</button>
            <input ref={invoer} type="file" multiple className="hidden" onChange={(e) => laadOp(e.target.files)} />
          </div>
        )}
      </div>
      {linkOpen && mag && <div className="mb-1.5"><LinkInvoer bezig={!!bezig} onSluit={() => setLinkOpen(false)} onToevoegen={link} /></div>}
      {leeg ? (
        <button type="button" disabled={!mag || !!bezig} onClick={() => invoer.current?.click()}
          onDragOver={(e) => e.preventDefault()} onDrop={opVal}
          className="w-full rounded-xl border border-dashed border-gray-200 px-4 py-5 text-sm text-gray-400 hover:border-gray-400 text-center">
          {bezig ? `Bezig: ${bezig}…` : 'Sleep hier een pdf, foto (png, jpg), Word- of Excelbestand, of klik om te kiezen. Een link naar een website voeg je toe met Link; een screenshot kan je plakken.'}
        </button>
      ) : (
        <div className="space-y-2" onDragOver={(e) => e.preventDefault()} onDrop={opVal}>
          {beelden.length > 0 && (
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
              {beelden.map((b) => (
                <div key={b.id} className="group relative rounded-xl border border-gray-100 overflow-hidden bg-gray-50">
                  <a href={`/api/admin/agenda?bijlage=${b.id}`} target="_blank" rel="noopener noreferrer" title={b.naam} className="block">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/admin/agenda?bijlage=${b.id}`} alt={b.naam} loading="lazy" className="h-20 w-full object-cover" />
                    <span className="block px-1.5 py-1 text-[11px] text-gray-600 truncate">{b.naam}</span>
                  </a>
                  {mag && <button type="button" onClick={() => weg(b)} aria-label={`${b.naam} weghalen`} className={`absolute top-1 right-1 h-6 w-6 rounded-lg bg-white/90 text-gray-500 hover:text-red-600 flex items-center justify-center shadow-sm [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 ${focusRing}`}><Trash2 className="h-3 w-3" /></button>}
                </div>
              ))}
            </div>
          )}
          {(d.docs.length > 0 || links.length > 0 || bestanden.length > 0 || bezig) && (
            <ul className="divide-y divide-gray-100 rounded-xl border border-gray-100">
              {d.docs.map((x) => (
                <li key={x.id} className="flex items-center gap-2.5 px-3 py-2">
                  <FileText className="h-4 w-4 text-gray-500 shrink-0" />
                  <button type="button" onClick={() => onDoc(x.id)} className="flex-1 min-w-0 text-left text-sm truncate hover:underline">{x.titel}</button>
                  <span className="text-[11px] text-gray-400 shrink-0">document</span>
                </li>
              ))}
              {links.map((b) => (
                <li key={b.id} className="flex items-center gap-2.5 px-3 py-2">
                  <Link2 className="h-4 w-4 text-gray-500 shrink-0" />
                  <a href={b.url!} target="_blank" rel="noopener noreferrer nofollow" className="flex-1 min-w-0 text-sm truncate hover:underline" title={b.url!}>{b.naam}</a>
                  <span className="text-[11px] text-gray-400 shrink-0 hidden sm:inline">{linkNaam(b.url!)}{b.geupload_door ? ` · ${b.geupload_door.split(' ')[0]}` : ''}</span>
                  {verwijderKnop(b)}
                </li>
              ))}
              {bestanden.map((b) => (
                <li key={b.id} className="flex items-center gap-2.5 px-3 py-2">
                  <Paperclip className="h-4 w-4 text-gray-500 shrink-0" />
                  <a href={`/api/admin/agenda?bijlage=${b.id}`} target="_blank" rel="noopener noreferrer" className="flex-1 min-w-0 text-sm truncate hover:underline" title={b.naam}>{b.naam}</a>
                  <span className="text-[11px] text-gray-400 shrink-0 hidden sm:inline">{grootteTekst(b.grootte)}{b.geupload_door ? ` · ${b.geupload_door.split(' ')[0]}` : ''}</span>
                  {verwijderKnop(b)}
                </li>
              ))}
              {bezig && <li className="px-3 py-2 text-xs text-gray-500 flex items-center gap-2"><Loader2 className="h-3.5 w-3.5 animate-spin" />Bezig: {bezig}…</li>}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

function OmzetKnop({ icoon, titel, tekst, onClick }: { icoon: React.ReactNode; titel: string; tekst: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={`w-full flex items-start gap-2.5 rounded-lg px-2 py-2 text-left hover:bg-gray-50 ${focusRing}`}>
      <span className="h-8 w-8 rounded-lg bg-gray-100 flex items-center justify-center shrink-0 text-gray-800">{icoon}</span>
      <span className="min-w-0"><span className="block text-sm font-medium text-gray-900">{titel}</span><span className="block text-xs text-gray-500">{tekst}</span></span>
    </button>
  )
}
