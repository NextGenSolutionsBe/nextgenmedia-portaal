'use client'

import { zekerWeten } from '@/lib/bevestig'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import dynamic from 'next/dynamic'
import { useRouter, useSearchParams } from 'next/navigation'
import { toast } from 'sonner'
import {
  Plus, Loader2, Video, Check, AlertTriangle, Clock, Minus, Copy, RotateCcw, Pencil, Ban, X, Users,
  ChevronRight, CalendarDays, ShieldCheck, ArrowLeft, MapPin, Mail, Phone, Globe, UserRound, ArrowUpRight,
} from 'lucide-react'
import { INP } from '@/app/admin/instellingen/ui'
import { Modal, focusRing } from '@/app/admin/materiaal/dialogen'
import { MailDialog } from '@/components/admin/mail-composer'
import { AdresInvoer, AdresLink } from '@/components/admin/adres-invoer'
import { EIGEN_UITNODIGING, viaApp } from '@/lib/meetings/uitnodiging'
import { zoekVeld } from '@/lib/zoekveld'
import { SparrapportVenster } from '@/components/admin/sparrapport'
import { NaarBody } from '@/components/admin/naar-body'
import { STATUS_LABEL as SPAR_STATUS, sessieVoorbij } from '@/lib/sparrapport/model'
import {
  DUUR_OPTIES, STANDAARD_TIJDZONE, TIJDZONE_OPTIES, valideerMeeting, kiesHerinnering, herinneringsMail, datumKort, datumLang, uur, dag,
  duurMinuten, wanneer, tijdzoneLabel, naamZonderKlant, ANTWOORD_LABEL, waarTekst, MAX_LOCATIE, KANTOOR,
  stapAgenda, stapMeet, stapUitnodiging, stapHerinnering, momentLabel, isEmail, klantMailStand, KLANT_MAIL_OPEN, metKlantInMeeting, type Persoon, type StapWeergave, type Toon, type UitKlant,
} from '@/lib/meetings/model'
import { deelnemersMetTeam, teamOpAfspraak, zonderTeam, type TeamLid } from '@/lib/agenda/afspraak-team'
import type { PipelineKeuze, PipelineKaart } from '@/lib/agenda/pipeline'
import { PipelineVeld, kaartLink } from '@/app/admin/agenda/pipeline-keuze'
import type { MeetingLead } from '@/lib/bellijsten/server'
import type { BoomData } from '@/app/admin/agenda/gedeeld'
import { useLaatsteVraag } from '@/lib/laatste-vraag'
import { enkelGewijzigd } from '@/lib/enkel-gewijzigd'
import { DatumInvoer } from '@/components/ui/datum-invoer'
import { PaginaLink, useMagPagina } from '@/components/admin/mijn-modules'

// De lijst in de agenda kiezen (6 dec 2026), ook in de Meeting Inplanner: pas geladen als het venster opengaat.
const LijstKiezer = dynamic(() => import('@/app/admin/agenda/lijst-kiezer').then((m) => m.LijstKiezer), { ssr: false, loading: () => null })

/**
 * Vanuit de agenda (3 dec 2026): de afspraak hoort bij een lijst (kleur in de agenda,
 * verplicht bij een nieuwe) en je duidt aan wie van ons erbij is. De velden zelf komen
 * uit de agenda (lijstVeld, teamVeld), zodat dit venster de agenda niet hoeft te laden.
 */
export type AgendaVelden = {
  team: TeamLid[]
  ik: string | null
  standaardLijst: string | null
  lijstNaam: (id: string) => string
  lijstVeld: (p: { lijst: string | null; kies: (id: string | null) => void; fout: boolean; titel?: string; clientId?: string | null }) => ReactNode
  teamVeld: (p: { gekozen: string[]; wissel: (id: string) => void }) => ReactNode
  /**
   * Agenda → Pipeline (4 dec 2026): een nieuwe kaart of een bestaande; de meeting hangt eraan (project_id).
   * Enkel bij een nieuwe afspraak en met recht op de Pipeline.
   */
  pipelineVeld?: (p: { titel: string; lijst: string | null; aan: boolean; onAan: (aan: boolean) => void; toonFout: boolean; onStand: (s: { keuze: PipelineKeuze | null; fout: string | null }) => void }) => ReactNode
  /** Maakt de nieuwe kaart in de Pipeline (via de Pipeline zelf) en geeft haar id. */
  maakKaart?: (keuze: Extract<PipelineKeuze, { soort: 'nieuw' }>) => Promise<string>
}

/**
 * Meetingplanner — plannen, bekijken, verplaatsen en annuleren zonder de app
 * te verlaten. Eén scherm: lijst of week, een planvenster met controlestap en
 * een detailvenster met de status per stap (Google Agenda, Meet, uitnodiging,
 * ClickUp, herinneringsmail).
 */

type Herinnering = {
  id: string; status: string; moment: string; gepland_voor: string; verzonden_op: string | null; fout: string | null
  ontvangers: Persoon[]; pogingen: number; created_at: string
}
export type Meeting = {
  id: string; client_id: string | null; klant_naam: string; titel: string; beschrijving: string | null; starts_at: string; ends_at: string
  tijdzone: string; status: 'ingepland' | 'geannuleerd'; agenda_id: string | null; organisator_naam: string | null
  klant_ontvangers: Persoon[]; deelnemers: Persoon[]; herinnering_aan: boolean
  google_status: string; google_fout: string | null; meet_url: string | null
  clickup_task_id: string | null; clickup_status: string; clickup_fout: string | null
  project_id?: string | null; clickup_item_id?: string | null
  uitnodiging_status?: string | null; uitnodiging_op?: string | null; uitnodiging_naar?: string[] | null
  /** 1 dec 2026: 'app' = de app stuurde de uitnodiging vanaf het adres van de organisator. */
  uitnodiging_via?: string | null; uitnodiging_fout?: string | null; organisator_email?: string | null
  bron?: 'intern' | 'klantboeking'; boeker_bedrijf?: string | null; boeker_reden?: string | null
  /** Het bedrijf van de meeting (nextgenmedia, nextgensolutions of algemeen). */
  bedrijf?: string | null
  bevestiging_status?: string | null; bevestiging_op?: string | null; bevestiging_fout?: string | null
  gsm_melding_status?: string | null; gsm_melding_fout?: string | null; google_event_id?: string | null
  vorm?: 'online' | 'locatie' | null; locatie?: string | null; met_meet?: boolean | null
  /** 'sparren' = Maandelijks sparren: na de sessie een sparrapport (werking versie 3, fase 6b). */
  meeting_soort?: string | null
  /** De lijst in de agenda (3 dec 2026). */
  ag_lijst_id?: string | null
  created_by_email: string | null; created_at: string; geannuleerd_op: string | null; geannuleerd_door: string | null
  herinnering: Herinnering | null
}
type Klant = { id: string; company_name: string | null; contact_name: string | null; email: string | null; adres?: string | null }
type Project = { id: string; titel: string; client_id: string | null; klant_vrij: string | null }
export type Opties = {
  klanten: Klant[]; contacten: { client_id: string; name: string | null; email: string | null }[]; projecten: Project[]
  agendas: { id: string; naam: string; gekoppeld: boolean }[]; standaardAgenda: string | null; mijnAgenda?: string | null
  ik: { naam: string | null; email: string }; rechten: { toevoegen: boolean; aanpassen: boolean; meetings?: boolean; verkoop?: boolean }
}
type Detail = {
  meeting: Meeting; herinneringen: Herinnering[]; mail?: { onderwerp: string; tekst: string }
  antwoorden: { email: string; antwoord: string }[] | null; antwoordenFout: string | null
  klant: { id: string; company_name: string | null } | null; project: { id: string; titel: string } | null
  /** Gsm-melding zoals Google ze nu op het event heeft (minuten vooraf), of null. */
  gsmLive?: number | null
  /** Mails aan de deelnemers (vanuit info@nextgenmedia.be). */
  mails?: { id: string; created_at: string; to_email: string; subject: string; status: string; error: string | null; from_email: string | null; sent_by_email: string | null }[]
  /** De lijst in de agenda als pad (6 dec 2026). */
  agLijst?: { id: string; pad: string[] } | null
  /** De kaart in de Pipeline waar de meeting aan hangt (16 dec 2026). Ontbreekt het veld, dan kon ze niet gelezen worden. */
  kaart?: PipelineKaart | null
  /** Gepland vanuit de bellijst: de lead met alles wat in de lijst stond (16 dec 2026). */
  belLead?: MeetingLead | null
}

const lbl = 'block text-xs font-medium text-gray-700 mb-1'
const nieuweSleutel = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : '')
const morgen = () => dag(new Date(Date.now() + 86400000).toISOString())
const MEET_PLAATSHOUDER = '[Google Meet-link, wordt aangemaakt bij het inplannen]'
const minVan = (u: string) => { const [h, m] = u.split(':').map(Number); return h * 60 + m }
const uurVan = (n: number) => `${String(Math.floor(((n % 1440) + 1440) % 1440 / 60)).padStart(2, '0')}:${String(((n % 60) + 60) % 60).padStart(2, '0')}`
const agendaNaamKort = (naam?: string) => naam?.split(/\s+[—-]\s+/)[0] ?? ''

export class ApiFout extends Error { constructor(msg: string, public status: number, public data: Record<string, unknown>) { super(msg) } }
export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { cache: 'no-store', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new ApiFout(j.error || 'Er ging iets mis', r.status, j)
  return j as T
}

// ── Kleine bouwstenen ────────────────────────────────────────────────────────

const TOON: Record<Toon, { cls: string; icoon: typeof Check }> = {
  ok: { cls: 'border-gray-300 text-gray-900 bg-white', icoon: Check },
  bezig: { cls: 'border-gray-200 text-gray-600 bg-gray-50', icoon: Clock },
  fout: { cls: 'border-red-200 text-red-700 bg-red-50', icoon: AlertTriangle },
  neutraal: { cls: 'border-gray-200 text-gray-500 bg-white', icoon: Minus },
}
function StapChip({ s }: { s: StapWeergave }) {
  const t = TOON[s.toon]
  return <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${t.cls}`}><t.icoon className="h-3 w-3" aria-hidden />{s.label}</span>
}
// Geen ClickUp-stap meer (werking v3): de meeting staat rechtstreeks in de agenda van de app.
const stappen = (m: Meeting) => [stapAgenda(m), stapMeet(m), stapUitnodiging(m), stapHerinnering(m, m.herinnering)]
/** Gsm-melding: wat Google echt op het event heeft (live), anders de laatst bewaarde status. */
function stapGsm(m: Meeting, live?: number | null): StapWeergave {
  if (m.status === 'geannuleerd') return { label: 'Melding vervallen', toon: 'neutraal' }
  if (m.google_status !== 'ok') return { label: 'Wacht op agenda', toon: 'neutraal' }
  if (live === 15 || (live === undefined && m.gsm_melding_status === 'ingesteld')) return { label: 'Gsm-melding 15 min ingesteld', toon: 'ok' }
  if (m.gsm_melding_status === 'mislukt') return { label: 'Gsm-melding mislukt', toon: 'fout' }
  return { label: 'Gsm-melding wordt ingesteld', toon: 'bezig' }
}
const persoonTekst = (p: Persoon) => (p.naam ? `${p.naam} <${p.email}>` : p.email)

const websiteLink = (w: string) => (/^https?:\/\//i.test(w) ? w : `https://${w.replace(/^\/+/, '')}`)
const BEL_UITKOMST: Record<string, string> = { niet_opgenomen: 'Niet opgenomen', geen_interesse: 'Geen interesse', terugbellen: 'Later terugbellen', afspraak: 'Afspraak', voicemail: 'Voicemail' }

/** Wat er in de bellijst stond over deze prospect (16 dec 2026): contact, telefoon, e-mail, website, notities. Enkel tonen. */
function BelLeadBlok({ lead }: { lead: MeetingLead }) {
  const rij = (icoon: ReactNode, inhoud: ReactNode, kopie?: string | null) => (
    <div className="flex items-center gap-2 min-w-0">
      <span className="text-gray-400 shrink-0">{icoon}</span>
      <span className="min-w-0 flex-1 break-words">{inhoud}</span>
      {kopie && <Kopieer tekst={kopie} />}
    </div>
  )
  const adres = [lead.adres, lead.gemeente].filter(Boolean).join(', ')
  return (
    <section className="rounded-xl border border-gray-200 bg-gray-50/60 p-3 space-y-2.5 text-sm" aria-label="Uit de bellijst">
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div className="min-w-0">
          <div className="text-[11px] font-medium uppercase tracking-wide text-gray-500">Uit de bellijst{lead.lijst ? ` · ${lead.lijst}` : ''}</div>
          <div className="font-semibold text-gray-900 break-words">{lead.naam}</div>
          {lead.afspraakDoor && <div className="text-xs text-gray-500">Afspraak gezet door {lead.afspraakDoor}</div>}
        </div>
        <PaginaLink knop href={`/admin/bellijsten?lijst=${lead.lijstId ?? ''}&lead=${lead.id}`} className={`btn-secondary !px-2.5 !py-1 text-xs ${focusRing}`}>In de bellijst<ArrowUpRight className="h-3.5 w-3.5" /></PaginaLink>
      </div>
      <div className="grid sm:grid-cols-2 gap-x-4 gap-y-1.5">
        {lead.contactpersoon && rij(<UserRound className="h-4 w-4" />, <>{lead.contactpersoon}{lead.functie ? <span className="text-gray-500"> · {lead.functie}</span> : null}</>)}
        {lead.telefoon && rij(<Phone className="h-4 w-4" />, <a href={`tel:${lead.telefoon.replace(/[^\d+]/g, '')}`} className="underline underline-offset-2 tabular-nums">{lead.telefoon}</a>, lead.telefoon)}
        {lead.email && rij(<Mail className="h-4 w-4" />, <a href={`mailto:${lead.email}`} className="underline underline-offset-2">{lead.email}</a>, lead.email)}
        {lead.website && rij(<Globe className="h-4 w-4" />, <a href={websiteLink(lead.website)} target="_blank" rel="noreferrer" className="underline underline-offset-2">{lead.website}</a>)}
        {adres && rij(<MapPin className="h-4 w-4" />, <AdresLink adres={adres} />)}
      </div>
      {(lead.sector || lead.btw || lead.extra.length > 0) && (
        <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-0.5 text-xs">
          {lead.sector && <><dt className="text-gray-500">Sector</dt><dd className="break-words">{lead.sector}</dd></>}
          {lead.btw && <><dt className="text-gray-500">Btw-nummer</dt><dd className="tabular-nums">{lead.btw}</dd></>}
          {lead.extra.map((x) => <span key={x.kop} className="contents"><dt className="text-gray-500 break-words">{x.kop}</dt><dd className="break-words">{x.waarde}</dd></span>)}
        </dl>
      )}
      {lead.notitie && <p className="text-xs text-gray-700 whitespace-pre-wrap"><span className="text-gray-500">Notitie: </span>{lead.notitie}</p>}
      {lead.notities.length > 0 && (
        <details className="text-xs">
          <summary className={`cursor-pointer text-gray-600 hover:text-black rounded ${focusRing}`}>Wat er in de bellijst gebeurde ({lead.notities.length})</summary>
          <ul className="mt-1.5 space-y-1.5">
            {lead.notities.map((n, i) => (
              <li key={i} className="border-l-2 border-gray-200 pl-2">
                <div className="text-gray-500">{datumKort(n.op)}{n.door ? ` · ${n.door}` : ''}{n.uitkomst ? ` · ${BEL_UITKOMST[n.uitkomst] ?? n.uitkomst}` : ''}</div>
                {n.tekst && <div className="text-gray-800 whitespace-pre-wrap">{n.tekst}</div>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}

function Kopieer({ tekst }: { tekst: string }) {
  return (
    <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(tekst); toast.success('Gekopieerd.') } catch { toast.error('Kopiëren lukte niet.') } }}
      className={`h-7 w-7 inline-flex items-center justify-center rounded-md border border-gray-200 hover:bg-gray-50 ${focusRing}`} aria-label="Kopiëren"><Copy className="h-3.5 w-3.5" /></button>
  )
}

// ── Personenlijst ────────────────────────────────────────────────────────────

type Rij = { naam: string; email: string }
function Personen({ rijen, zet, label, uitleg, leegTekst }: { rijen: Rij[]; zet: (r: Rij[]) => void; label: string; uitleg: string; leegTekst: string }) {
  return (
    <fieldset className="space-y-1.5">
      <legend className={lbl}>{label}</legend>
      <p className="text-[11px] text-gray-500 -mt-0.5">{uitleg}</p>
      {rijen.length === 0 && <p className="text-xs text-gray-500">{leegTekst}</p>}
      {rijen.map((r, i) => {
        const slecht = r.email.trim() !== '' && !isEmail(r.email)
        return (
          <div key={i} className="flex gap-1.5 items-start">
            <div className="flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-5 gap-1.5">
              <input className={`${INP} sm:col-span-2`} placeholder="Naam (optioneel)" value={r.naam} aria-label={`${label}: naam ${i + 1}`}
                onChange={(e) => zet(rijen.map((x, j) => (j === i ? { ...x, naam: e.target.value } : x)))} />
              <div className="sm:col-span-3 min-w-0">
                <input className={`${INP} ${slecht ? 'border-red-300' : ''}`} type="email" inputMode="email" placeholder="naam@bedrijf.be" value={r.email} aria-label={`${label}: e-mail ${i + 1}`}
                  aria-invalid={slecht} onChange={(e) => zet(rijen.map((x, j) => (j === i ? { ...x, email: e.target.value } : x)))} />
                {slecht && <p className="text-[11px] text-red-700 mt-0.5">Geen geldig e-mailadres.</p>}
              </div>
            </div>
            <button type="button" onClick={() => zet(rijen.filter((_, j) => j !== i))} className={`h-9 w-9 shrink-0 inline-flex items-center justify-center rounded-lg hover:bg-gray-100 ${focusRing}`} aria-label="Verwijderen"><X className="h-4 w-4" /></button>
          </div>
        )
      })}
      <button type="button" onClick={() => zet([...rijen, { naam: '', email: '' }])} className={`text-xs font-medium underline underline-offset-2 ${focusRing}`}>+ toevoegen</button>
    </fieldset>
  )
}

function Rijtje({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex flex-col sm:flex-row gap-0.5 sm:gap-3 py-1.5"><dt className="sm:w-40 shrink-0 text-xs text-gray-500">{label}</dt><dd className="text-sm text-gray-900 min-w-0 break-words">{children}</dd></div>
}

// ── Planvenster (nieuw of aanpassen) ─────────────────────────────────────────

export function PlanVenster({ opties, bestaand, startDag, voorinvul, controleerVrij, onSluit, onKlaar, onOpen, soort, agendaVelden, omzetTekst }: {
  opties: Opties; bestaand: Meeting | null; startDag?: string
  /** Een taak uit de agenda wordt omgezet: een regel bovenaan dat de taak daarna afgevinkt wordt. */
  omzetTekst?: string
  /** Vanuit de agenda: lijst en wie van ons erbij is (zie AgendaVelden). */
  agendaVelden?: AgendaVelden
  /**
   * Vanuit Calendar: een algemene afspraak (stage, verzekering, overleg; standaard op ons kantoor) of een meeting met een klant.
   * Vanuit de agenda: `afspraak` = eerst kiezen tussen Google Meet en op locatie; met wie en de klant blijven erbij.
   */
  soort?: 'algemeen' | 'klant' | 'afspraak'
  /** Vanuit Calendar (gesleept of getikt): datum, uur, duur en agenda alvast ingevuld. */
  voorinvul?: {
    dag?: string; uur?: string; duur?: number; agendaId?: string | null; clientId?: string | null; ngsDealId?: string | null; ngsWorkflowId?: string | null
    /** Vanuit een taak in de agenda (omzetten, 9 dec 2026): wat er al op de taak stond. */
    titel?: string; beschrijving?: string | null; vorm?: 'online' | 'locatie'; locatie?: string | null; agLijst?: string | null; wieVanOns?: string[]
    /** Het e-mailadres van de klant (clientId) alvast als genodigde. */
    klantGenodigde?: boolean
    /** Vanuit een bellijst (Verkoop, 15 dec 2026): de genodigden en de lead; na het inplannen staat de lead in de Pipeline. */
    genodigden?: { naam: string; email: string }[]
    belLeadId?: string
    /** Altijd gekozen bij een afspraak uit een bellijst: de Pipeline van dit bedrijf. */
    belBedrijf?: 'nextgenmedia' | 'nextgensolutions'
    /** Naam van de lead, voor de keuze "Kaart in de Pipeline". */
    belNaam?: string
  }
  /** Vlak vóór het opslaan opnieuw nagaan of het moment nog vrij is (Calendar). */
  controleerVrij?: boolean
  /** `mail`: na het inplannen meteen de persoonlijke mail aan de genodigden openen (9 dec 2026). */
  onSluit: () => void; onKlaar: (m: Meeting, melding: string, extra?: { mail: boolean; belKaart?: boolean }) => void; onOpen: (id: string) => void
}) {
  const [sleutel] = useState(nieuweSleutel)
  const [stap, setStap] = useState<'invullen' | 'controle'>('invullen')
  const tzStart = bestaand?.tijdzone ?? STANDAARD_TIJDZONE
  const [clientId, setClientId] = useState(bestaand?.client_id ?? voorinvul?.clientId ?? '')
  const [zoek, setZoek] = useState('')
  const [toonKlanten, setToonKlanten] = useState(false)
  const [projectId, setProjectId] = useState(bestaand?.project_id ?? '')
  // Het veld ClickUp-item is weg (werking v3): een bestaande koppeling gaat ongewijzigd mee en blokkeert nooit.
  const [clickupItem] = useState(bestaand?.clickup_item_id ? `https://app.clickup.com/t/${bestaand.clickup_item_id}` : '')
  const [titel, setTitel] = useState(bestaand?.titel ?? voorinvul?.titel ?? '')
  const [beschrijving, setBeschrijving] = useState(bestaand?.beschrijving ?? voorinvul?.beschrijving ?? '')
  // Na het inplannen meteen een persoonlijke mail (briefing, wat mee te brengen) aan de genodigden; versturen blijft een klik.
  const [mailErna, setMailErna] = useState(true)
  const [tijdzone, setTijdzone] = useState(tzStart)
  const [datum, setDatum] = useState(bestaand ? dag(bestaand.starts_at, tzStart) : voorinvul?.dag ?? startDag ?? morgen())
  const [tijd, setTijd] = useState(bestaand ? uur(bestaand.starts_at, tzStart) : voorinvul?.uur ?? '10:00')
  const [duur, setDuur] = useState(bestaand ? duurMinuten(bestaand.starts_at, bestaand.ends_at) : voorinvul?.duur ?? 30)
  const [agendaId, setAgendaId] = useState(bestaand?.agenda_id
    ?? opties.agendas.find((a) => a.id === voorinvul?.agendaId && a.gekoppeld)?.id
    ?? opties.agendas.find((a) => a.id === opties.mijnAgenda && a.gekoppeld)?.id
    ?? opties.agendas.find((a) => a.id === opties.standaardAgenda && a.gekoppeld)?.id ?? opties.agendas.find((a) => a.gekoppeld)?.id ?? '')
  const [organisator, setOrganisator] = useState(bestaand?.organisator_naam ?? '')
  const [genodigden, setGenodigden] = useState<Rij[]>(() => {
    if (bestaand) return bestaand.klant_ontvangers.map((p) => ({ naam: p.naam ?? '', email: p.email }))
    if (voorinvul?.genodigden?.length) return voorinvul.genodigden.map((p) => ({ naam: p.naam, email: p.email }))
    // Omgezet uit een taak met een klant: het adres van de klant alvast als genodigde (aan te passen).
    const id = voorinvul?.klantGenodigde ? voorinvul.clientId : null
    const k = id ? opties.klanten.find((x) => x.id === id) : null
    if (k?.email) return [{ naam: k.contact_name ?? '', email: k.email }]
    const c = id ? opties.contacten.find((x) => x.client_id === id && x.email) : null
    return c ? [{ naam: c.name ?? '', email: c.email as string }] : [{ naam: '', email: '' }]
  })
  // Vanuit de agenda staan teamleden apart (Wie van ons); het vrije veld houdt de anderen.
  const [extra, setExtra] = useState<Rij[]>(() => {
    const rijen = (bestaand?.deelnemers ?? []).map((p) => ({ naam: p.naam ?? '', email: p.email }))
    return agendaVelden ? zonderTeam(rijen, agendaVelden.team) : rijen
  })
  const [agLijst, setAgLijst] = useState<string | null>(bestaand ? bestaand.ag_lijst_id ?? null : voorinvul?.agLijst ?? agendaVelden?.standaardLijst ?? null)
  // In de Meeting Inplanner: kan je een lijst kiezen (je ziet de agenda)? Dan is ze verplicht bij een nieuwe meeting.
  const [kanLijst, setKanLijst] = useState(false)
  const metLijst = !!agendaVelden || kanLijst
  const [wieVanOns, setWieVanOns] = useState<string[]>(() => {
    if (!agendaVelden) return []
    if (bestaand) return teamOpAfspraak(agendaVelden.team, bestaand.deelnemers, bestaand.organisator_email)
    if (voorinvul?.wieVanOns?.length) return voorinvul.wieVanOns.filter((id) => agendaVelden.team.some((t) => t.id === id && t.email))
    const v = agendaVelden
    return v.ik && v.team.some((t) => t.id === v.ik && t.email) ? [v.ik] : []
  })
  // Agenda → Pipeline (4 dec 2026): een nieuwe of bestaande kaart; een gemaakte kaart wordt bij opnieuw proberen hergebruikt.
  const metPipeline = !bestaand && !!agendaVelden?.pipelineVeld && !!agendaVelden.maakKaart
  const [pipelineAan, setPipelineAan] = useState(false)
  const [pipeline, setPipeline] = useState<{ keuze: PipelineKeuze | null; fout: string | null }>({ keuze: null, fout: null })
  const [pipelineFout, setPipelineFout] = useState(false)
  const [gemaakteKaart, setGemaakteKaart] = useState<string | null>(null)
  // Vanuit een bellijst (Verkoop): na het inplannen een kaart in de Pipeline van het gekozen bedrijf (standaard aan).
  const metBelKaart = !bestaand && !!voorinvul?.belLeadId
  const [belKaart, setBelKaart] = useState(true)
  const [herinnering, setHerinnering] = useState(bestaand?.herinnering_aan ?? true)
  const [vorm, setVorm] = useState<'online' | 'locatie'>(bestaand ? (bestaand.vorm === 'locatie' ? 'locatie' : 'online') : voorinvul?.vorm ?? (soort === 'algemeen' ? 'locatie' : 'online'))
  const [locatie, setLocatie] = useState(bestaand?.locatie ?? voorinvul?.locatie ?? (soort === 'algemeen' ? KANTOOR.adres : ''))
  const [metMeet, setMetMeet] = useState(bestaand?.vorm === 'locatie' ? !!bestaand.met_meet : false)
  const [sparren, setSparren] = useState(bestaand?.meeting_soort === 'sparren')
  // Wie zien de genodigden als organisator van de Google-uitnodiging? (agenda en Google-account)
  const [uitnodiger, setUitnodiger] = useState<{ agenda: string; account: string | null; viaInfo: boolean; van?: { naam: string; email: string } | null } | { fout: string } | null>(null)
  // Sinds 1 dec 2026 stuurt de app de uitnodiging zelf (vanaf het adres van de organisator); meetings van vroeger blijven via Google.
  const eigenNieuw = EIGEN_UITNODIGING && !!uitnodiger && !('fout' in uitnodiger) && !!uitnodiger.van
  const eigen = bestaand ? viaApp(bestaand) : eigenNieuw
  const [toonVoorbeeld, setToonVoorbeeld] = useState(false)
  const [bezig, setBezig] = useState(false)
  const [fout, setFout] = useState<string | null>(null)
  const [dubbel, setDubbel] = useState<Meeting | null>(null)
  const [onzeker, setOnzeker] = useState<string | null>(null)
  // Overlap met iets anders in de agenda: intern mag het, maar je moet het weten.
  const [conflict, setConflict] = useState<{ lijst: { titel: string; start: string; eind: string; bron: string }[]; betrouwbaar: boolean; melding: string } | null>(null)

  const klant = opties.klanten.find((k) => k.id === clientId) ?? null
  const klantNaam = klant ? (klant.company_name || klant.contact_name || 'Klant') : null
  const suggesties = useMemo(() => {
    if (!clientId) return [] as Rij[]
    const uit: Rij[] = []
    if (klant?.email) uit.push({ naam: klant.contact_name ?? '', email: klant.email })
    for (const c of opties.contacten) if (c.client_id === clientId && c.email) uit.push({ naam: c.name ?? '', email: c.email })
    const gezien = new Set<string>()
    return uit.filter((r) => { const k = r.email.trim().toLowerCase(); if (gezien.has(k)) return false; gezien.add(k); return true })
  }, [clientId, klant, opties.contacten])
  const projecten = opties.projecten.filter((p) => !clientId || !p.client_id || p.client_id === clientId)

  /** Genodigde en titel uit de klant; het klantdossier wijzigt niet. */
  const vanKlant = (id: string): UitKlant => {
    const k = opties.klanten.find((x) => x.id === id)
    const c = k?.email ? null : opties.contacten.find((x) => x.client_id === id && x.email)
    return { gast: k?.email ? { naam: k.contact_name ?? '', email: k.email } : c ? { naam: c.name ?? '', email: c.email as string } : null, titel: `Meeting ${k?.company_name ?? ''}`.trim() }
  }
  // Wat dit venster zelf uit de klant invulde, schuift mee als je een andere klant kiest.
  const uitKlant = useRef<UitKlant | null>(!bestaand && !voorinvul?.genodigden?.length && voorinvul?.klantGenodigde && voorinvul.clientId ? vanKlant(voorinvul.clientId) : null)
  /** `id` leeg = loskoppelen. */
  const kiesKlant = (id: string) => {
    setClientId(id); setZoek(''); setToonKlanten(false)
    if (!id) setProjectId('')
    const nieuw = id ? vanKlant(id) : null
    const r = metKlantInMeeting({ genodigden, titel }, uitKlant.current, nieuw)
    uitKlant.current = nieuw
    setGenodigden(r.genodigden); setTitel(r.titel)
  }

  const eindUur = uurVan(minVan(tijd || '00:00') + duur)
  const zetEind = (v: string) => { if (!v || !tijd) return; const d = minVan(v) - minVan(tijd); if (d > 0) setDuur(d) }

  const meet = vorm === 'online' || metMeet
  // De organisator (de gekozen Google-agenda) staat er altijd op: niet nog eens als deelnemer.
  const orgEmail = bestaand?.organisator_email ?? (uitnodiger && !('fout' in uitnodiger) ? uitnodiger.van?.email ?? null : null)
  const ontvangers = genodigden.filter((r) => r.email.trim()).map((r) => ({ naam: r.naam, email: r.email }))
  const vrij = extra.filter((r) => r.email.trim()).map((r) => ({ naam: r.naam, email: r.email }))
  const invoer = {
    titel, beschrijving, dag: datum, uur: tijd, duur_minuten: duur, tijdzone, herinnering_aan: herinnering,
    vorm, locatie: vorm === 'locatie' ? locatie : null, met_meet: vorm === 'locatie' ? metMeet : true,
    klant_ontvangers: ontvangers,
    // Vanuit de agenda: de vrije deelnemers plus wie van ons erbij is (met een e-mailadres).
    deelnemers: agendaVelden ? deelnemersMetTeam(vrij, agendaVelden.team, wieVanOns, orgEmail, ontvangers) : vrij,
  }
  // Een bestaande meeting: enkel wat je hier veranderde gaat mee, anders verplaatst een nieuwe titel de meeting ook terug naar het
  // uur van toen dit venster openging. Dag en uur horen samen, de plaats ook; de duur staat apart: langer maken verplaatst niets.
  const velden = {
    titel, beschrijving, herinnering_aan: herinnering, klant_ontvangers: ontvangers, deelnemers: invoer.deelnemers, duur_minuten: duur,
    moment: { dag: datum, uur: tijd, tijdzone }, plaats: { vorm, locatie: invoer.locatie, met_meet: invoer.met_meet },
    client_id: clientId || null, project_id: projectId || null, meeting_soort: clientId && sparren ? 'sparren' : null, ag_lijst_id: agLijst,
  }
  const begin = useRef(velden)
  const wisselWie = (id: string) => setWieVanOns((w) => (w.includes(id) ? w.filter((x) => x !== id) : [...w, id]))
  const controle = valideerMeeting(invoer)
  const startsAt = controle.ok ? controle.waarde.startsAt : null
  const keuze = startsAt ? kiesHerinnering(startsAt) : null
  const agenda = opties.agendas.find((a) => a.id === agendaId)
  const browserTz = typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : STANDAARD_TIJDZONE
  const zones = TIJDZONE_OPTIES.some((o) => o.key === tijdzone) ? TIJDZONE_OPTIES : [...TIJDZONE_OPTIES, { key: tijdzone, label: tijdzone }]
  const weergaveNaam = klantNaam ?? (controle.ok ? naamZonderKlant(controle.waarde.klant_ontvangers) : '')
  const project = opties.projecten.find((p) => p.id === projectId) ?? null

  const voorbeeld = controle.ok ? herinneringsMail({
    klant_naam: weergaveNaam, titel: controle.waarde.titel, starts_at: controle.waarde.startsAt, meet_url: meet ? bestaand?.meet_url ?? MEET_PLAATSHOUDER : null,
    beschrijving: controle.waarde.beschrijving, organisator_naam: organisator.trim() || agendaNaamKort(agenda?.naam) || null,
    organisator_email: bestaand?.organisator_email ?? null,
    ontvangers: controle.waarde.klant_ontvangers, tijdzone, locatie: controle.waarde.locatie,
  }) : null

  // In de controlestap: wie staat er als organisator op de Google-uitnodiging?
  const uitnodigerAgenda = bestaand?.agenda_id ?? agendaId
  const metAgenda = !!agendaVelden
  useEffect(() => {
    // Vanuit de agenda al bij het invullen: zo weten we wie organisator is (die staat er altijd op).
    if ((stap !== 'controle' && !metAgenda) || !uitnodigerAgenda) return
    let weg = false
    api<{ agenda: string; account: string | null; viaInfo: boolean; van?: { naam: string; email: string } | null }>(`/api/admin/meetings?organisator=${uitnodigerAgenda}`)
      .then((j) => { if (!weg) setUitnodiger(j) })
      .catch((e) => { if (!weg) setUitnodiger({ fout: e instanceof Error ? e.message : 'Niet na te gaan' }) })
    return () => { weg = true }
  }, [stap, uitnodigerAgenda, metAgenda])

  const probleem = !controle.ok ? controle.fout : !bestaand && !agendaId ? 'Kies de Google-agenda waarin de meeting komt.' : !bestaand && agenda && !agenda.gekoppeld ? 'De Google-koppeling van deze agenda is verlopen. Koppel ze opnieuw via Verkoop → Agenda.'
    : metLijst && !bestaand && !agLijst ? 'Kies bij welke lijst in de agenda dit hoort.'
    : metPipeline && pipelineAan && !pipeline.keuze && !gemaakteKaart ? (pipeline.fout ?? 'Vul de kaart voor de Pipeline aan.') : null

  async function bewaar(tochInplannen = false, tochConflict = false) {
    if (probleem) { if (metPipeline && pipelineAan) setPipelineFout(true); toast.error(probleem); return }
    setBezig(true); setFout(null); setDubbel(null); setConflict(null)
    // In de Pipeline: eerst de kaart (één keer, ook als je daarna opnieuw probeert), dan hangt de meeting eraan.
    let kaartId: string | null = null
    if (metPipeline && pipelineAan) {
      try {
        if (pipeline.keuze?.soort === 'bestaand') kaartId = pipeline.keuze.id
        else if (gemaakteKaart) kaartId = gemaakteKaart
        else if (pipeline.keuze?.soort === 'nieuw' && agendaVelden?.maakKaart) { kaartId = await agendaVelden.maakKaart(pipeline.keuze); setGemaakteKaart(kaartId) }
      } catch (e) {
        setFout(`De kaart in de Pipeline lukte niet: ${e instanceof Error ? e.message : 'onbekende fout'}. Er is nog niets ingepland.`)
        setBezig(false); return
      }
    }
    const koppel = { client_id: clientId || null, project_id: kaartId ?? (projectId || null), clickup_item: clickupItem.trim(), meeting_soort: clientId && sparren ? 'sparren' : null, ...(!bestaand && voorinvul?.ngsDealId ? { ngs_deal_id: voorinvul.ngsDealId } : {}), ...(!bestaand && voorinvul?.ngsWorkflowId ? { ngs_workflow_id: voorinvul.ngsWorkflowId } : {}), ...(!bestaand && voorinvul?.belLeadId ? { bel_lead_id: voorinvul.belLeadId, bel_bedrijf: voorinvul.belBedrijf ?? null, bel_kaart: belKaart } : {}), ...(metLijst ? { ag_lijst_id: agLijst } : {}) }
    try {
      if (bestaand) {
        const { moment, plaats, ...deel } = enkelGewijzigd(velden, begin.current)
        const gezien = { klant_ontvangers: begin.current.klant_ontvangers, deelnemers: begin.current.deelnemers }
        const j = await api<{ meeting: Meeting; ongewijzigd?: boolean; herinneringFout?: string | null; googleFout?: string | null }>(`/api/admin/meetings/${bestaand.id}`, { method: 'PATCH', body: JSON.stringify({ actie: 'wijzig', ...deel, ...moment, ...plaats, gezien, controleer_vrij: !!controleerVrij, toch_conflict: tochConflict }) })
        if (j.googleFout) { toast.error(j.googleFout); onKlaar(j.meeting, ''); return }
        onKlaar(j.meeting, j.ongewijzigd ? 'Er was niets gewijzigd.' : j.herinneringFout ? `Aangepast, maar de herinnering is niet opnieuw gepland: ${j.herinneringFout}` : (j.meeting.uitnodiging_via === 'app' ? 'Meeting aangepast. De genodigden krijgen de wijziging.' : 'Meeting aangepast. De genodigden krijgen de wijziging van Google.'))
      } else {
        const j = await api<{ meeting: Meeting; herhaald?: boolean; herinneringFout?: string | null }>('/api/admin/meetings', {
          method: 'POST', body: JSON.stringify({ aanvraag_sleutel: sleutel, agenda_id: agendaId, organisator_naam: organisator, toch_inplannen: tochInplannen, controleer_vrij: !!controleerVrij, toch_conflict: tochConflict, ...invoer, ...koppel }),
        })
        onKlaar(j.meeting, j.herhaald ? 'Deze meeting stond al ingepland.' : j.herinneringFout ? `Ingepland, maar de herinnering kon niet gepland worden: ${j.herinneringFout}` : j.meeting.uitnodiging_via === 'app' && j.meeting.uitnodiging_status === 'mislukt' ? `Ingepland, maar de uitnodiging is niet vertrokken: ${j.meeting.uitnodiging_fout ?? 'onbekende fout'}` : !(j.meeting.klant_ontvangers ?? []).length ? 'Meeting ingepland. Er staat niemand bij de genodigden, dus niemand kreeg een uitnodiging.' : j.meeting.uitnodiging_via === 'app' ? `Meeting ingepland. De uitnodiging ging per mail naar ${(j.meeting.uitnodiging_naar ?? []).join(', ') || 'de genodigden'}.` : 'Meeting ingepland. Google stuurt de uitnodiging.', { mail: mailErna && !j.herhaald, belKaart })
      }
    } catch (e) {
      if (e instanceof ApiFout && e.status === 409 && e.data.bestaand) { setDubbel(e.data.bestaand as Meeting); return }
      if (e instanceof ApiFout && e.status === 409 && e.data.conflict) {
        setConflict({ lijst: (e.data.conflicten ?? []) as { titel: string; start: string; eind: string; bron: string }[], betrouwbaar: e.data.betrouwbaar !== false, melding: e.message })
        return
      }
      if (e instanceof ApiFout && e.data.nietVrij) { setFout(`${e.message} Er is niets opgeslagen. Ga terug en kies een ander tijdstip.`); return }
      if (e instanceof ApiFout && e.data.meeting) { setFout(e.message); setOnzeker((e.data.meeting as Meeting).id); toast.error('Niet ingepland in Google Agenda.'); return }
      setFout(e instanceof Error ? e.message : 'Inplannen mislukt')
    } finally { setBezig(false) }
  }

  const klantLijst = opties.klanten.filter((k) => `${k.company_name ?? ''} ${k.contact_name ?? ''} ${k.email ?? ''}`.toLowerCase().includes(zoek.trim().toLowerCase())).slice(0, 50)

  // ── Stap 2: controleweergave ───────────────────────────────────────────────
  if (stap === 'controle' && controle.ok) {
    const w = controle.waarde
    return (
      <Modal breed titel={bestaand ? 'Wijzigingen nakijken' : 'Nakijken en inplannen'} sub={eigen ? 'Klopt alles? Na bevestigen komt de afspraak in Google Agenda en vertrekt de uitnodiging.' : 'Klopt alles? Na bevestigen maakt Google de afspraak aan en verstuurt de uitnodiging.'} onSluit={onSluit}
        voet={<>
          <button type="button" onClick={() => { setStap('invullen'); setFout(null); setDubbel(null) }} className={`btn-secondary ${focusRing}`}><ArrowLeft className="h-4 w-4" />Terug</button>
          <button type="button" onClick={() => bewaar(false)} disabled={bezig} className={`btn-primary ${focusRing}`}>
            {bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}{bestaand ? 'Bevestigen en bijwerken' : 'Bevestigen en inplannen'}
          </button>
        </>}>
        <dl className="divide-y divide-gray-100">
          <Rijtje label="Titel">{w.titel}</Rijtje>
          {agendaVelden && (
            <>
              <Rijtje label="In de agenda">{agLijst ? agendaVelden.lijstNaam(agLijst) : <span className="text-gray-500">Geen lijst</span>}</Rijtje>
              <Rijtje label="Wie van ons">{wieVanOns.length ? wieVanOns.map((id) => agendaVelden.team.find((t) => t.id === id)?.naam ?? '').filter(Boolean).join(', ') : <span className="text-gray-500">Enkel de organisator</span>}</Rijtje>
              {metPipeline && pipelineAan && pipeline.keuze && (
                <Rijtje label="Pipeline">{pipeline.keuze.soort === 'bestaand' ? pipeline.keuze.naam : `Nieuwe kaart in Afspraak: ${pipeline.keuze.klant_vrij ? `${pipeline.keuze.klant_vrij} · ` : ''}${pipeline.keuze.titel}`}</Rijtje>
              )}
            </>
          )}
          <Rijtje label="Wanneer">{wanneer(w.startsAt, w.tijdzone)} – {uur(w.endsAt, w.tijdzone)} <span className="text-gray-500">({tijdzoneLabel(w.tijdzone)}, {w.duur} min)</span>
            {w.tijdzone !== STANDAARD_TIJDZONE && <div className="text-xs text-gray-500">In België: {wanneer(w.startsAt)}</div>}</Rijtje>
          <Rijtje label={eigen ? 'Uitnodiging naar' : 'Uitnodiging via Google naar'}>
            <ul>{w.klant_ontvangers.map((p) => <li key={p.email} className="font-medium">{persoonTekst(p)}</li>)}{w.deelnemers.map((p) => <li key={p.email}>{persoonTekst(p)} <span className="text-xs text-gray-500">(extra deelnemer)</span></li>)}</ul>
          </Rijtje>
          <Rijtje label="Herinneringsmail">
            {!w.herinnering_aan ? 'Geen' : keuze ? <>{datumLang(keuze.geplandVoor)} om {uur(keuze.geplandVoor)} ({keuze.label}) naar {w.klant_ontvangers.map((p) => p.email).join(', ')}</> : <span className="text-amber-700">Geen: de meeting begint te snel.</span>}
          </Rijtje>
          <Rijtje label="Waar">{w.vorm === 'locatie'
            ? <><AdresLink adres={w.locatie} /><div className="text-xs text-gray-500">{w.metMeet ? 'Met een Google Meet-link erbij.' : 'Geen Google Meet-link.'} Het adres staat in de agenda-afspraak en de herinneringsmail.</div></>
            : <span className="inline-flex items-center gap-1"><Video className="h-3.5 w-3.5" aria-hidden />Online via Google Meet</span>}</Rijtje>
          <Rijtje label="Google-agenda">{bestaand
            ? (w.metMeet ? (bestaand.meet_url ? 'Zelfde afspraak, wordt bijgewerkt (Meet-link blijft)' : 'Zelfde afspraak, wordt bijgewerkt en krijgt een Meet-link') : 'Zelfde afspraak, wordt bijgewerkt (zonder Meet-link)')
            : `${agenda?.naam ?? '—'}, ${w.metMeet ? 'met Google Meet-link' : 'zonder Meet-link'}`}</Rijtje>
          <Rijtje label="Uitnodiging van">{!uitnodiger ? <span className="text-gray-500">Even nagaan…</span>
            : 'fout' in uitnodiger ? <span className="text-amber-700">Niet na te gaan: {uitnodiger.fout}</span>
            : eigen && uitnodiger.van ? <>
                <b>{uitnodiger.van.naam}</b> ({uitnodiger.van.email}), in de huisstijl, met de Meet-link en een agendabestand. Google stuurt niets.
              </>
            : <>
                Google stuurt de uitnodiging. Genodigden zien als organisator <b>{uitnodiger.agenda}</b>{uitnodiger.account ? <> (Google-account {uitnodiger.account})</> : null}.
                {!uitnodiger.viaInfo && <div className="text-xs text-amber-800 mt-1">Niet info@nextgenmedia.be. Wil je dat wel: koppel via &quot;Agenda toevoegen&quot; een Google-agenda waarmee je inlogt als info@nextgenmedia.be, en kies die agenda hier.</div>}
              </>}</Rijtje>
          <Rijtje label="Gsm-melding">15 minuten vooraf, via de Google Agenda-app</Rijtje>
          {controleerVrij && <Rijtje label="Conflicten">Vlak vóór het opslaan kijken we of er intussen iets anders op dit moment staat (Google Agenda en de agenda van de app).</Rijtje>}
          <Rijtje label="Klant">{klantNaam ?? <span className="text-gray-500">Geen klant gekoppeld</span>}</Rijtje>
          {klantNaam && sparren && <Rijtje label="Soort">Maandelijks sparren <span className="text-gray-500">(na de sessie maak je het sparrapport)</span></Rijtje>}
          {project && <Rijtje label="Project">{project.titel}</Rijtje>}
          {w.beschrijving && <Rijtje label="Beschrijving"><span className="whitespace-pre-wrap">{w.beschrijving}</span></Rijtje>}
        </dl>
        {/* Nooit een klant vergeten te verwittigen (9 dec 2026): na het inplannen meteen de mail, met een grote knop. */}
        {!bestaand && (
          <label className={`flex items-start gap-2.5 rounded-xl border p-3 cursor-pointer ${mailErna ? 'border-gray-900 bg-gray-50' : 'border-amber-300 bg-amber-50'}`}>
            <input type="checkbox" checked={mailErna} onChange={(e) => setMailErna(e.target.checked)} className="mt-0.5 h-4 w-4" />
            <span className="text-sm">
              <span className="font-semibold text-gray-900 flex items-center gap-1.5"><Mail className="h-4 w-4" aria-hidden />Daarna meteen een mail sturen aan {w.klant_ontvangers.map((p) => p.naam || p.email).join(', ')}</span>
              <span className="block text-xs text-gray-600 mt-0.5">{mailErna
                ? 'Na het inplannen opent de mail vanzelf, met datum, ' + (w.vorm === 'locatie' ? 'adres' : 'Meet-link') + ' en ruimte voor een briefing. Versturen is één klik.'
                : 'Zonder vinkje krijgen ze enkel de uitnodiging. Vergeet zeker geen mail te sturen als je ze iets wil laten weten.'}</span>
            </span>
          </label>
        )}
        {dubbel && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 space-y-2" role="alert">
            <p>Deze meeting staat al ingepland: <strong>{dubbel.titel}</strong> op {wanneer(dubbel.starts_at, dubbel.tijdzone)}. Twee keer inplannen stuurt twee uitnodigingen.</p>
            <div className="flex gap-2 flex-wrap">
              <button type="button" onClick={() => onOpen(dubbel.id)} className={`btn-secondary !py-1 text-xs ${focusRing}`}>Bestaande meeting openen</button>
              <button type="button" onClick={() => bewaar(true)} disabled={bezig} className={`btn-secondary !py-1 text-xs ${focusRing}`}>Toch nog eens inplannen</button>
            </div>
          </div>
        )}
        {conflict && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 space-y-2" role="alert">
            <p className="font-medium">{conflict.melding}</p>
            {conflict.lijst.length > 0 && (
              <ul className="list-disc pl-5">{conflict.lijst.map((c, i) => <li key={i}>{c.titel} · {datumKort(c.start)} {uur(c.start)}–{uur(c.eind)}</li>)}</ul>
            )}
            <p className="text-xs">Intern mag je op elk tijdstip plannen. Ga terug om een ander uur te kiezen, of plan het bewust toch zo in.</p>
            <div className="flex gap-2 flex-wrap">
              <button type="button" onClick={() => { setStap('invullen'); setConflict(null) }} className={`btn-secondary !py-1 text-xs ${focusRing}`}>Ander tijdstip kiezen</button>
              <button type="button" onClick={() => bewaar(false, true)} disabled={bezig} className={`btn-secondary !py-1 text-xs ${focusRing}`}>{bestaand ? 'Toch zo opslaan' : 'Toch inplannen'}</button>
            </div>
          </div>
        )}
        {fout && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800 space-y-2" role="alert">
            <p>{fout}</p>
            {onzeker && <button type="button" onClick={() => onOpen(onzeker)} className={`btn-secondary !py-1 text-xs ${focusRing}`}>Meeting openen</button>}
          </div>
        )}
      </Modal>
    )
  }

  // Waar: Google Meet of op locatie. Bij een afspraak uit de agenda staat dit bovenaan, anders onder het tijdstip.
  const waarBlok = (
    <fieldset className="space-y-2">
      <legend className={lbl}>Waar</legend>
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Online of op locatie">
        {([['online', soort === 'afspraak' ? 'Google Meet' : 'Online via Google Meet', Video], ['locatie', 'Op locatie', MapPin]] as const).map(([k, label, Icoon]) => (
          <button key={k} type="button" role="radio" aria-checked={vorm === k} onClick={() => setVorm(k)}
            className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-sm ${vorm === k ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 hover:border-gray-400'} ${focusRing}`}>
            <Icoon className="h-4 w-4" aria-hidden />{label}
          </button>
        ))}
      </div>
      {vorm === 'online'
        ? <p className="text-[11px] text-gray-500">De Meet-link maakt Google aan bij het inplannen; hij staat in de afspraak en in de herinneringsmail.</p>
        : (
          <div className="space-y-2">
            <div>
              {/* Voorstellen terwijl je typt; Corda Campus met één klik. */}
              <AdresInvoer waarde={locatie} onChange={(a) => setLocatie(a)} label="Adres" placeholder="Straat en nummer, postcode en gemeente"
                snel={locatie.trim() !== KANTOOR.adres ? [{ label: 'Corda Campus', adres: KANTOOR.adres }] : undefined} />
              {locatie.length > MAX_LOCATIE && <p className="text-[11px] text-red-700 mt-0.5">Hoogstens {MAX_LOCATIE} tekens.</p>}
              {klant?.adres && locatie.trim() !== klant.adres && (
                <button type="button" onClick={() => setLocatie(klant.adres ?? '')} className={`mt-1 text-xs underline underline-offset-2 ${focusRing}`}>Adres van {klantNaam} gebruiken: {klant.adres}</button>
              )}
            </div>
            <label className="flex items-center gap-2 text-sm cursor-pointer"><input type="checkbox" checked={metMeet} onChange={(e) => setMetMeet(e.target.checked)} />Ook een Google Meet-link toevoegen</label>
          </div>
        )}
    </fieldset>
  )

  // ── Stap 1: invullen ───────────────────────────────────────────────────────
  return (
    <Modal breed titel={bestaand ? 'Meeting aanpassen of verplaatsen' : soort === 'algemeen' ? 'Algemene afspraak' : soort === 'klant' ? 'Meeting met een klant' : soort === 'afspraak' ? 'Afspraak' : 'Meeting plannen'}
      sub={bestaand ? 'Zelfde Google-afspraak en Meet-link; de genodigden krijgen een update' : soort === 'algemeen' ? 'Stagebespreking, verzekering, overleg … Google Agenda met uitnodiging en herinneringsmail' : soort === 'afspraak' ? 'Google Meet of op locatie, met uitnodiging en herinneringsmail' : 'Google Agenda met Meet-link, uitnodiging en herinneringsmail'} onSluit={onSluit}
      voet={<>
        <button type="button" onClick={onSluit} className={`btn-secondary ${focusRing}`}>Annuleren</button>
        <button type="button" onClick={() => { if (probleem) { toast.error(probleem); return } setStap('controle') }} disabled={!!probleem} className={`btn-primary ${focusRing}`} title={probleem ?? undefined}>
          Nakijken<ChevronRight className="h-4 w-4" />
        </button>
      </>}>
      {omzetTekst && <p className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-700">{omzetTekst}</p>}
      <div>
        <label className={lbl} htmlFor="mt-titel">{soort === 'algemeen' || soort === 'afspraak' ? 'Waarover gaat de afspraak?' : 'Titel'}</label>
        <input id="mt-titel" autoFocus={!bestaand} className={INP} value={titel} maxLength={200} onChange={(e) => setTitel(e.target.value)} placeholder={soort === 'algemeen' ? 'Bv. Stagebespreking Semih, nieuwe verzekering' : 'Bv. Kennismaking'} />
      </div>
      {/* Afspraak uit de agenda: meteen kiezen hoe (Google Meet of op locatie). */}
      {soort === 'afspraak' && waarBlok}

      {/* In de Meeting Inplanner (6 dec 2026): ook hier de lijst van de klant, voor de kleur in de agenda. */}
      {!agendaVelden && (
        <LijstKiezer lijst={agLijst} onKies={setAgLijst} titel={titel} clientId={clientId || null} onGeladen={setKanLijst}
          fout={!bestaand && !agLijst && !!titel.trim()}
          kop={<span className={lbl}>Bij welke lijst in de agenda?{!bestaand && <span className="text-red-600"> *</span>}</span>}
          uitleg={<p className="text-[11px] text-gray-500 mt-1">De meeting krijgt in de agenda de kleur van die lijst.</p>} />
      )}

      {/* Vanuit de agenda: bij welke lijst (kleur) en wie van ons erbij is, zoals bij een taak. */}
      {agendaVelden && (
        <>
          <div>
            <span className={lbl}>Bij welke lijst in de agenda?{!bestaand && <span className="text-red-600"> *</span>}</span>
            {agendaVelden.lijstVeld({ lijst: agLijst, kies: setAgLijst, fout: !bestaand && !agLijst && !!titel.trim(), titel, clientId: clientId || null })}
            <p className="text-[11px] text-gray-500 mt-1">De afspraak krijgt de kleur van die lijst.</p>
          </div>
          <div>
            <span className={lbl}>Wie van ons is erbij?</span>
            {agendaVelden.teamVeld({ gekozen: wieVanOns, wissel: wisselWie })}
            <p className="text-[11px] text-gray-500 mt-1">Krijgen de uitnodiging ook, zonder herinneringsmail. Wie de Google-agenda heeft (de organisator) staat er altijd bij.</p>
          </div>
          {metPipeline && agendaVelden.pipelineVeld?.({
            titel, lijst: agLijst, aan: pipelineAan, toonFout: pipelineFout, onStand: setPipeline,
            onAan: (a) => { setPipelineAan(a); if (!a) setPipelineFout(false) },
          })}
        </>
      )}

      {metBelKaart && (
        <label className="flex items-start gap-2.5 rounded-xl border border-gray-200 p-3 cursor-pointer">
          <input type="checkbox" className="mt-0.5 h-4 w-4" checked={belKaart} onChange={(e) => setBelKaart(e.target.checked)} />
          <span className="text-sm">
            <span className="font-medium">Kaart in de Pipeline{voorinvul?.belBedrijf ? ` van ${voorinvul.belBedrijf === 'nextgensolutions' ? 'NextGenSolutions' : 'NextGenMedia'}` : ''}</span>
            <span className="block text-xs text-gray-500">{voorinvul?.belNaam ?? 'De lead'} komt in Afspraak, met de meeting eraan. Zo telt een getekend contract als geclosed.</span>
          </span>
        </label>
      )}

      <Personen label={soort === 'algemeen' || soort === 'afspraak' ? 'Met wie?' : 'Genodigden'} rijen={genodigden} zet={setGenodigden}
        uitleg={soort === 'algemeen' ? 'Bv. de stagiair of de verzekeraar: krijgt de agenda-uitnodiging en de herinneringsmail.' : soort === 'afspraak' ? 'Krijgt de uitnodiging en de herinneringsmail. Iedereen kan, ook wie geen klant is.' : 'Krijgen de agenda-uitnodiging van Google én de herinneringsmail. Iedereen kan, ook wie geen klant is.'}
        leegTekst="Nog niemand. Voeg minstens één e-mailadres toe." />
      {suggesties.length > 0 && (
        <div className="flex flex-wrap gap-1.5 -mt-1" aria-label="Contactpersonen van de klant">
          {suggesties.map((s) => {
            const al = genodigden.some((r) => r.email.trim().toLowerCase() === s.email.toLowerCase())
            return <button key={s.email} type="button" disabled={al} onClick={() => setGenodigden([...genodigden.filter((r) => r.email.trim()), s])} className={`rounded-full border px-2 py-0.5 text-[11px] ${al ? 'border-gray-200 text-gray-400' : 'border-gray-300 hover:bg-gray-50'} ${focusRing}`}>{al ? '✓ ' : '+ '}{s.naam || s.email}</button>
          })}
        </div>
      )}
      <Personen label={agendaVelden ? 'Andere deelnemers' : 'Extra deelnemers'} rijen={extra} zet={setExtra} uitleg={agendaVelden ? 'Enkel de agenda-uitnodiging, geen herinneringsmail.' : "Enkel de agenda-uitnodiging, geen herinneringsmail. Bv. collega's."} leegTekst={agendaVelden ? 'Geen andere deelnemers.' : 'Geen extra deelnemers.'} />

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div className="col-span-2 sm:col-span-1"><label className={lbl} htmlFor="mt-dag">Datum</label><input id="mt-dag" type="date" className={INP} value={datum} onChange={(e) => setDatum(e.target.value)} /></div>
        <div><label className={lbl} htmlFor="mt-uur">Starttijd</label><input id="mt-uur" type="time" step={300} className={INP} value={tijd} onChange={(e) => setTijd(e.target.value)} /></div>
        <div><label className={lbl} htmlFor="mt-eind">Eindtijd</label><DatumInvoer id="mt-eind" type="time" step={300} className={INP} waarde={eindUur} onKies={zetEind} /></div>
        <div className="col-span-2 sm:col-span-1"><label className={lbl} htmlFor="mt-duur">Duur</label>
          <select id="mt-duur" className={INP} value={duur} onChange={(e) => setDuur(Number(e.target.value))}>
            {[...new Set([...DUUR_OPTIES, duur])].sort((a, b) => a - b).map((d) => <option key={d} value={d}>{d < 60 ? `${d} min` : `${Math.floor(d / 60)} u${d % 60 ? ` ${d % 60}` : ''}`}</option>)}
          </select>
        </div>
      </div>
      <div className="grid sm:grid-cols-2 gap-2 items-end">
        <div>
          <label className={lbl} htmlFor="mt-tz">Tijdzone</label>
          <select id="mt-tz" className={INP} value={tijdzone} onChange={(e) => setTijdzone(e.target.value)}>
            {zones.map((z) => <option key={z.key} value={z.key}>{z.label}{z.key === STANDAARD_TIJDZONE ? ' — standaard' : ''}</option>)}
          </select>
        </div>
        <p className="text-[11px] text-gray-600 pb-2">
          {startsAt && controle.ok ? <>{wanneer(startsAt, tijdzone)} – {uur(controle.waarde.endsAt, tijdzone)}{tijdzone !== STANDAARD_TIJDZONE && <> · in België {uur(startsAt)}</>}</> : null}
          {browserTz !== tijdzone && <span className="block text-gray-500">Je toestel staat op {browserTz}; de tijd geldt in de gekozen tijdzone.</span>}
        </p>
      </div>

      {soort !== 'afspraak' && waarBlok}

      {!bestaand && (
        <div className="grid sm:grid-cols-2 gap-2">
          <div>
            <label className={lbl} htmlFor="mt-agenda">Google-agenda</label>
            <select id="mt-agenda" className={INP} value={agendaId} onChange={(e) => setAgendaId(e.target.value)}>
              <option value="">Kies…</option>
              {opties.agendas.map((a) => <option key={a.id} value={a.id} disabled={!a.gekoppeld}>{a.naam}{a.gekoppeld ? '' : ' (koppeling verlopen)'}</option>)}
            </select>
            <p className="text-[11px] text-gray-500 mt-0.5">Dezelfde koppeling als de afsprakentool.</p>
          </div>
          <div>
            <label className={lbl} htmlFor="mt-org">Organisator (in de herinneringsmail)</label>
            <input id="mt-org" className={INP} value={organisator} maxLength={120} onChange={(e) => setOrganisator(e.target.value)} placeholder={agendaNaamKort(agenda?.naam) || 'Naam'} />
          </div>
        </div>
      )}

      <div>
        <label className={lbl} htmlFor="mt-besch">Beschrijving of agenda <span className="font-normal text-gray-500">(optioneel, staat ook in de uitnodiging)</span></label>
        <textarea id="mt-besch" rows={3} className={INP} value={beschrijving} maxLength={5000} onChange={(e) => setBeschrijving(e.target.value)} placeholder="Wat bespreken we?" />
      </div>

      <details className="rounded-lg border border-gray-200" open={!!(clientId || projectId) || soort === 'klant'}>
        <summary className={`px-3 py-2 text-xs font-medium cursor-pointer ${focusRing}`}>Koppelen aan klant of project <span className="font-normal text-gray-500">(optioneel)</span></summary>
        <div className="px-3 pb-3 space-y-3">
          <div>
            <span className={lbl}>Klant</span>
            {klant ? (
              <div className="flex items-center gap-2 rounded-lg border border-gray-900 bg-gray-50 px-3 py-2 text-sm">
                <span className="flex-1 font-medium truncate">{klantNaam}</span>
                <button type="button" onClick={() => kiesKlant('')} className={`text-xs underline ${focusRing}`}>loskoppelen</button>
              </div>
            ) : (
              <>
                <input {...zoekVeld()} className={INP} placeholder="Zoek klant of contactpersoon…" value={zoek} onFocus={() => setToonKlanten(true)} onChange={(e) => { setZoek(e.target.value); setToonKlanten(true) }} aria-label="Zoek klant" />
                {toonKlanten && (
                  <ul className="mt-1.5 max-h-40 overflow-y-auto divide-y divide-gray-100 rounded-lg border border-gray-200">
                    {klantLijst.map((k) => (
                      <li key={k.id}><button type="button" onClick={() => kiesKlant(k.id)} className={`w-full text-left px-3 py-2 text-sm hover:bg-gray-50 ${focusRing}`}>
                        <span className="font-medium">{k.company_name || k.contact_name}</span>
                        <span className="text-[11px] text-gray-500"> {[k.contact_name, k.email].filter(Boolean).join(' · ')}</span>
                      </button></li>
                    ))}
                    {klantLijst.length === 0 && <li className="px-3 py-3 text-xs text-gray-500">Geen klant gevonden.</li>}
                  </ul>
                )}
              </>
            )}
          </div>
          {klant && (
            <label className="flex items-start gap-2 text-sm cursor-pointer">
              <input type="checkbox" className="mt-0.5" checked={sparren} onChange={(e) => setSparren(e.target.checked)} />
              <span><span className="font-medium">Maandelijks sparren</span><span className="block text-[11px] text-gray-500">Na de sessie staat hier de knop Rapport opmaken.</span></span>
            </label>
          )}
          <div>
            <label className={lbl} htmlFor="mt-project">Project / opdracht</label>
            <select id="mt-project" className={INP} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">Geen</option>
              {projecten.map((p) => <option key={p.id} value={p.id}>{p.titel}{p.klant_vrij ? ` · ${p.klant_vrij}` : ''}</option>)}
            </select>
          </div>
        </div>
      </details>

      <div className="rounded-lg border border-gray-200 p-3 space-y-2">
        <label className="flex items-start gap-2 text-sm cursor-pointer">
          <input type="checkbox" className="mt-0.5" checked={herinnering} onChange={(e) => setHerinnering(e.target.checked)} />
          <span>
            <span className="font-medium">Herinneringsmail naar de genodigden</span>
            <span className="block text-[11px] text-gray-500">Apart van de uitnodiging. Vertrekt automatisch, ook als niemand de app open heeft.</span>
          </span>
        </label>
        {herinnering && startsAt && (keuze
          ? <p className="text-xs text-gray-700">Wordt verstuurd op <strong>{datumLang(keuze.geplandVoor)} om {uur(keuze.geplandVoor)}</strong> (Belgische tijd, {keuze.label}).{keuze.moment !== '24u' && ' 24 uur vooraf is al voorbij.'}</p>
          : <p className="text-xs text-amber-700 flex gap-1"><AlertTriangle className="h-3.5 w-3.5 shrink-0" />De meeting begint te snel: er wordt geen herinnering gepland.</p>)}
        {herinnering && voorbeeld && (
          <div>
            <button type="button" onClick={() => setToonVoorbeeld(!toonVoorbeeld)} className={`text-xs font-medium underline underline-offset-2 ${focusRing}`}>{toonVoorbeeld ? 'Voorbeeld verbergen' : 'Voorbeeld van de herinnering bekijken'}</button>
            {toonVoorbeeld && (
              <div className="mt-2 rounded-md border border-gray-200 bg-gray-50 p-3 text-xs">
                <p className="text-gray-500">Aan: {controle.ok ? controle.waarde.klant_ontvangers.map(persoonTekst).join(', ') : ''}</p>
                <p className="font-semibold mt-1">{voorbeeld.onderwerp}</p>
                <pre className="mt-2 whitespace-pre-wrap font-sans text-gray-800">{voorbeeld.tekst}</pre>
              </div>
            )}
          </div>
        )}
      </div>

      {probleem && genodigden.some((r) => r.email.trim()) && titel && <p className="text-xs text-red-700" role="alert">{probleem}</p>}
    </Modal>
  )
}

// ── Verplaatsen ──────────────────────────────────────────────────────────────

/**
 * Enkel het moment verzetten (4 dec 2026): nieuwe dag, uur en duur. Alles anders blijft
 * (genodigden, plaats, Meet-link, beschrijving). Langs dezelfde weg als Aanpassen
 * (PATCH `wijzig`): Google schuift mee, de herinnering wordt opnieuw gepland en de
 * genodigden krijgen "Verplaatst: …" met het nieuwe moment (van de app of van Google).
 */
export function VerplaatsVenster({ m, onSluit, onKlaar }: { m: Meeting; onSluit: () => void; onKlaar: (m: Meeting, melding: string) => void }) {
  const tz = m.tijdzone || STANDAARD_TIJDZONE
  const oud = { dag: dag(m.starts_at, tz), uur: uur(m.starts_at, tz), duur: duurMinuten(m.starts_at, m.ends_at) }
  const [datum, setDatum] = useState(oud.dag)
  const [tijd, setTijd] = useState(oud.uur)
  const [duur, setDuur] = useState(oud.duur)
  const [bezig, setBezig] = useState(false)
  const [conflict, setConflict] = useState<{ lijst: { titel: string; start: string; eind: string; bron: string }[]; melding: string } | null>(null)
  const zelfde = datum === oud.dag && tijd === oud.uur && duur === oud.duur
  const geldig = /^\d{4}-\d{2}-\d{2}$/.test(datum) && /^\d{2}:\d{2}$/.test(tijd)
  const genodigden = m.klant_ontvangers.length + m.deelnemers.length
  const eigen = viaApp(m)
  const wieKrijgtHet = !genodigden ? 'Er staan geen genodigden op deze meeting, dus er vertrekt geen mail.'
    : eigen ? `${genodigden === 1 ? 'De genodigde krijgt' : `De ${genodigden} genodigden krijgen`} een mail "Verplaatst" met het oude en het nieuwe moment, en de afspraak schuift mee in hun agenda.`
      : 'Google laat de genodigden het nieuwe moment weten en de afspraak schuift mee in hun agenda.'

  async function doe(toch = false) {
    if (!geldig || zelfde) return
    setBezig(true); setConflict(null)
    try {
      const j = await api<{ meeting: Meeting; ongewijzigd?: boolean; herinneringFout?: string | null; googleFout?: string | null }>(`/api/admin/meetings/${m.id}`, {
        method: 'PATCH', body: JSON.stringify({ actie: 'wijzig', dag: datum, uur: tijd, duur_minuten: duur, controleer_vrij: true, toch_conflict: toch }),
      })
      if (j.googleFout) { toast.error(j.googleFout); onKlaar(j.meeting, ''); return }
      const n = j.meeting
      const melding = j.ongewijzigd ? 'Er was niets gewijzigd.'
        : n.uitnodiging_via === 'app' && n.uitnodiging_fout ? `Verplaatst, maar de mail naar de genodigden is niet vertrokken: ${n.uitnodiging_fout}`
          : j.herinneringFout ? `Verplaatst, maar de herinnering is niet opnieuw gepland: ${j.herinneringFout}`
            : !genodigden ? 'Meeting verplaatst.'
              : n.uitnodiging_via === 'app' ? 'Meeting verplaatst. De genodigden kregen een mail met het nieuwe moment.' : 'Meeting verplaatst. Google laat de genodigden het nieuwe moment weten.'
      onKlaar(n, melding)
    } catch (e) {
      if (e instanceof ApiFout && e.status === 409 && e.data.conflict) {
        setConflict({ lijst: (e.data.conflicten ?? []) as { titel: string; start: string; eind: string; bron: string }[], melding: e.message })
        return
      }
      toast.error(e instanceof Error ? e.message : 'Verplaatsen mislukt')
    } finally { setBezig(false) }
  }

  return (
    <Modal titel="Meeting verplaatsen" sub={`${m.titel} · nu ${wanneer(m.starts_at, tz)}`} onSluit={onSluit}
      voet={<>
        <button type="button" onClick={onSluit} className={`btn-secondary ${focusRing}`}>Terug</button>
        <button type="button" onClick={() => doe(false)} disabled={bezig || zelfde || !geldig} className={`btn-primary ${focusRing}`}>
          {bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarDays className="h-4 w-4" />}Verplaatsen
        </button>
      </>}>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <label className="col-span-2 sm:col-span-1"><span className={lbl}>Nieuwe dag</span>
          <input type="date" value={datum} min={dag(new Date().toISOString(), tz)} onChange={(e) => { setDatum(e.target.value); setConflict(null) }} className={INP} />
        </label>
        <label><span className={lbl}>Uur</span>
          <input type="time" step={300} value={tijd} onChange={(e) => { setTijd(e.target.value); setConflict(null) }} className={INP} />
        </label>
        <label><span className={lbl}>Duur</span>
          <select value={duur} onChange={(e) => { setDuur(Number(e.target.value)); setConflict(null) }} className={INP}>
            {[...new Set([...DUUR_OPTIES, duur])].sort((a, b) => a - b).map((d) => <option key={d} value={d}>{d < 60 ? `${d} min` : `${Math.floor(d / 60)} u${d % 60 ? ` ${d % 60}` : ''}`}</option>)}
          </select>
        </label>
      </div>
      {geldig && !zelfde && <p className="text-sm text-gray-700">Nieuw moment: <span className="font-semibold">{datumLang(`${datum}T12:00:00Z`)}, {tijd} tot {uurVan(minVan(tijd) + duur)}</span>{tz !== STANDAARD_TIJDZONE ? ` (${tijdzoneLabel(tz)})` : ''}</p>}
      <p className="text-xs text-gray-600">{wieKrijgtHet} Plaats, link en beschrijving blijven zoals ze zijn.</p>
      {conflict && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" role="alert">
          <p className="font-medium">{conflict.melding}</p>
          {conflict.lijst.length > 0 && <ul className="mt-1 space-y-0.5 text-xs">{conflict.lijst.slice(0, 5).map((c, i) => <li key={i}>{c.titel} · {uur(c.start, tz)}–{uur(c.eind, tz)}</li>)}</ul>}
          <button type="button" onClick={() => doe(true)} disabled={bezig} className={`btn-secondary !px-2.5 !py-1 text-xs mt-2 ${focusRing}`}>Toch verplaatsen</button>
        </div>
      )}
    </Modal>
  )
}

// ── Annuleren ────────────────────────────────────────────────────────────────

export function AnnuleerVenster({ m, onSluit, onKlaar }: { m: Meeting; onSluit: () => void; onKlaar: (m: Meeting) => void }) {
  const [verwittigen, setVerwittigen] = useState(true)
  const [bezig, setBezig] = useState(false)
  async function doe() {
    setBezig(true)
    try {
      const j = await api<{ meeting: Meeting }>(`/api/admin/meetings/${m.id}`, { method: 'PATCH', body: JSON.stringify({ actie: 'annuleer', genodigden_verwittigen: verwittigen }) })
      onKlaar(j.meeting)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Annuleren mislukt') } finally { setBezig(false) }
  }
  return (
    <Modal titel="Meeting annuleren" sub={`${m.titel} · ${wanneer(m.starts_at, m.tijdzone)}`} onSluit={onSluit}
      voet={<>
        <button type="button" onClick={onSluit} className={`btn-secondary ${focusRing}`}>Terug</button>
        <button type="button" onClick={doe} disabled={bezig} className={`btn-danger ${focusRing}`}>{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4" />}Meeting annuleren</button>
      </>}>
      <ul className="text-sm text-gray-700 space-y-1 list-disc pl-5">
        <li>De afspraak in Google Agenda wordt geannuleerd.</li>
        <li>Een nog niet verstuurde herinneringsmail wordt ingetrokken.</li>
        {!viaApp(m) && <li>De app stuurt zelf geen annuleringsmail.</li>}
      </ul>
      <label className="flex items-start gap-2 text-sm cursor-pointer">
        <input type="checkbox" className="mt-0.5" checked={verwittigen} onChange={(e) => setVerwittigen(e.target.checked)} />
        {viaApp(m)
          ? <span>De genodigden krijgen een mail dat de meeting niet doorgaat<span className="block text-[11px] text-gray-500">De afspraak verdwijnt dan ook uit hun agenda.</span></span>
          : <span>Google laat de genodigden weten dat de afspraak vervalt<span className="block text-[11px] text-gray-500">Zonder dit blijft de afspraak in agenda&apos;s buiten Google soms gewoon staan.</span></span>}
      </label>
    </Modal>
  )
}

// ── Koppelingen controleren ──────────────────────────────────────────────────

function KoppelingenVenster({ opties, onSluit }: { opties: Opties; onSluit: () => void }) {
  const [agendaId, setAgendaId] = useState(opties.standaardAgenda ?? opties.agendas[0]?.id ?? '')
  const [checks, setChecks] = useState<{ onderdeel: string; ok: boolean; melding: string }[] | null>(null)
  const [bezig, setBezig] = useState(false)
  const vraag = useLaatsteVraag()
  const doe = useCallback(async () => {
    const geldt = vraag()
    setBezig(true); setChecks(null)
    try {
      const { checks } = await api<{ checks: { onderdeel: string; ok: boolean; melding: string }[] }>(`/api/admin/meetings?koppelingen=${agendaId}`)
      if (geldt()) setChecks(checks)
    } catch (e) { if (geldt()) toast.error(e instanceof Error ? e.message : 'Controle mislukt') } finally { if (geldt()) setBezig(false) }
  }, [agendaId, vraag])
  useEffect(() => { doe() }, [doe])
  return (
    <Modal titel="Koppelingen controleren" sub="Leest enkel: er wordt niets aangemaakt of verstuurd." onSluit={onSluit}
      voet={<button type="button" onClick={doe} disabled={bezig} className={`btn-secondary ${focusRing}`}>{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}Opnieuw controleren</button>}>
      <div>
        <label className={lbl} htmlFor="kc-agenda">Google-agenda</label>
        <select id="kc-agenda" className={INP} value={agendaId} onChange={(e) => setAgendaId(e.target.value)}>
          {opties.agendas.map((a) => <option key={a.id} value={a.id}>{a.naam}{a.gekoppeld ? '' : ' (koppeling verlopen)'}</option>)}
        </select>
      </div>
      {!checks && <div className="py-6 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>}
      {checks && (
        <ul className="divide-y divide-gray-100 border-y border-gray-100">
          {checks.map((c) => (
            <li key={c.onderdeel} className="py-2.5 flex gap-2">
              {c.ok ? <Check className="h-4 w-4 mt-0.5 shrink-0" aria-label="In orde" /> : <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0 text-red-700" aria-label="Probleem" />}
              <div className="min-w-0"><div className="text-sm font-medium">{c.onderdeel}</div><div className={`text-xs ${c.ok ? 'text-gray-600' : 'text-red-700'} break-words`}>{c.melding}</div></div>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}

// ── Detail ───────────────────────────────────────────────────────────────────

const H_LABEL: Record<string, string> = { gepland: 'Gepland', bezig: 'Bezig', verzonden: 'Verzonden', mislukt: 'Mislukt', geannuleerd: 'Ingetrokken', overgeslagen: 'Te laat, niet verstuurd' }

export function DetailVenster({ id, opties, onSluit, onWijzig, onAnnuleer, onVeranderd, boom, mailMeteen = false }: {
  id: string; opties: Opties; onSluit: () => void; onWijzig: (m: Meeting) => void; onAnnuleer: (m: Meeting) => void; onVeranderd: () => void
  /** Vanuit de agenda: de boom die er al is, zodat de lijstkiezer niets hoeft te laden. */
  boom?: BoomData | null
  /** Net ingepland met "Daarna meteen een mail sturen": de mail opent vanzelf (9 dec 2026). */
  mailMeteen?: boolean
}) {
  const [d, setD] = useState<Detail | null>(null)
  const [mailOpen, setMailOpen] = useState(mailMeteen)
  // Sluiten terwijl de klant nog niets kreeg (of de beloofde mail nog niet vertrok): eerst even vragen.
  const [vraagSluiten, setVraagSluiten] = useState(false)
  const [lijstOpen, setLijstOpen] = useState(false)
  const [bezig, setBezig] = useState<string | null>(null)
  const [rapportOpen, setRapportOpen] = useState(false)
  const [verplaats, setVerplaats] = useState(false)
  const [sparVersie, setSparVersie] = useState(0)
  const laad = useCallback(async () => {
    try { setD(await api<Detail>(`/api/admin/meetings/${id}`)) } catch (e) { toast.error(e instanceof Error ? e.message : 'Laden mislukt'); onSluit() }
  }, [id, onSluit])
  useEffect(() => { laad() }, [laad])

  async function actie(sleutel: string, body: Record<string, unknown>, ok: string) {
    setBezig(sleutel)
    try {
      await api(`/api/admin/meetings/${id}`, { method: 'PATCH', body: JSON.stringify(body) })
      toast.success(ok); await laad(); onVeranderd()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt'); await laad() } finally { setBezig(null) }
  }

  if (!d) return <Modal titel="Meeting" onSluit={onSluit}><div className="py-8 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div></Modal>
  const m = d.meeting
  const tz = m.tijdzone
  const agenda = opties.agendas.find((a) => a.id === m.agenda_id)
  const kan = opties.rechten.aanpassen
  const actief = m.status === 'ingepland'
  const komend = new Date(m.starts_at).getTime() > Date.now()
  const verstuurdeMails = (d.mails ?? []).filter((x) => x.status === 'sent').length
  const mailStand = klantMailStand(m, verstuurdeMails)
  // Moet er nog een mail vertrekken? De klant kreeg niets, of je koos bij het inplannen voor een mail en die vertrok nog niet.
  const mailNodig = kan && actief && komend && (mailStand.soort === 'open' || (mailMeteen && !verstuurdeMails))
  const sluit = () => { if (mailNodig) setVraagSluiten(true); else onSluit() }
  const naWaarschuwing = mailStand.soort === 'open'
    ? `${KLANT_MAIL_OPEN[mailStand.waarom]} Zonder mail weet de klant niet dat deze meeting gepland staat.`
    : `Je koos bij het inplannen om ${m.klant_ontvangers.map((p) => p.naam || p.email).join(', ')} een mail te sturen. Die is nog niet vertrokken.`
  const mailUitleg = m.uitnodiging_op && m.uitnodiging_via === 'app' && mailStand.soort !== 'open'
    ? `De uitnodiging met het agendabestand ging al naar ${(m.uitnodiging_naar ?? []).join(', ')} om ${uur(m.uitnodiging_op)}. Deze mail komt erbij, bv. met een briefing of wat ze moeten meebrengen.`
    : undefined
  const mailVenster = mailOpen && kan && actief ? (
    <MailDialog context={{ type: 'meeting', meetingId: m.id }} uitleg={mailUitleg}
      waarschuwBijSluiten="Je sluit de mail zonder ze te versturen. De klant hoort dan niets van ons over deze meeting, buiten de uitnodiging."
      onClose={() => setMailOpen(false)} onSent={() => { laad(); onVeranderd() }} />
  ) : null
  const h = m.herinnering
  const antwoordVan = (email: string) => d.antwoorden?.find((a) => a.email.toLowerCase() === email.toLowerCase())?.antwoord
  const knop = (sleutel: string, tekst: string, body: Record<string, unknown>, ok: string) => kan && (
    <button type="button" disabled={!!bezig} onClick={() => actie(sleutel, body, ok)} className={`btn-secondary !px-2.5 !py-1 text-xs ${focusRing}`}>
      {bezig === sleutel ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}{tekst}
    </button>
  )
  const rij = (titel: string, s: StapWeergave, inhoud: ReactNode, actieKnop?: ReactNode) => (
    <div className="py-2.5 flex flex-col sm:flex-row sm:items-start gap-1.5 sm:gap-3">
      <div className="sm:w-28 text-xs font-medium text-gray-500 pt-0.5">{titel}</div>
      <div className="flex-1 min-w-0 space-y-1"><div><StapChip s={s} /></div>{inhoud}</div>
      {actieKnop && <div className="shrink-0">{actieKnop}</div>}
    </div>
  )
  const persoonMetAntwoord = (p: Persoon, extra?: boolean) => {
    const ruw = antwoordVan(p.email)
    // Via de app uitgenodigd: wie niet in Google antwoordt, antwoordt per mail. "Nog niet geantwoord" zou dan niet kloppen.
    const a = m.uitnodiging_via === 'app' && ruw === 'needsAction' ? undefined : ruw
    return <div key={p.email} className="break-words">{persoonTekst(p)}{extra && <span className="text-[11px] text-gray-500"> · extra</span>}{a && actief && <span className={`text-[11px] ${a === 'declined' ? 'text-red-700' : 'text-gray-500'}`}> · {ANTWOORD_LABEL[a] ?? a}</span>}</div>
  }

  return (
    <Modal breed titel={<span className="flex items-center gap-2">{m.titel}{!actief && <span className="status-badge bg-gray-100 text-gray-600">Geannuleerd</span>}</span>}
      sub={`${wanneer(m.starts_at, tz)} – ${uur(m.ends_at, tz)} (${tijdzoneLabel(tz)})`} onSluit={sluit}
      voet={kan && actief && komend ? <>
        <button type="button" onClick={() => onAnnuleer(m)} className={`btn-danger ${focusRing}`}><Ban className="h-4 w-4" />Annuleren</button>
        <button type="button" onClick={() => onWijzig(m)} className={`btn-secondary ${focusRing}`}><Pencil className="h-4 w-4" />Aanpassen</button>
        <button type="button" onClick={() => setVerplaats(true)} className={`btn-primary ${focusRing}`}><CalendarDays className="h-4 w-4" />Meeting verplaatsen</button>
      </> : undefined}>
      {mailVenster}
      {vraagSluiten && (
        <NaarBody>
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/40" role="alertdialog" aria-modal="true" aria-labelledby="meeting-vergeet">
            <div className="w-full max-w-sm rounded-2xl bg-white shadow-xl border border-amber-300 p-5 space-y-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" aria-hidden />
                <div>
                  <p id="meeting-vergeet" className="font-semibold text-gray-900">Vergeet zeker geen mail te sturen</p>
                  <p className="text-sm text-gray-700 mt-1">{naWaarschuwing}</p>
                </div>
              </div>
              <button type="button" autoFocus onClick={() => { setVraagSluiten(false); setMailOpen(true) }} className={`btn-primary w-full justify-center !py-3 ${focusRing}`}><Mail className="h-4 w-4" />Mail versturen</button>
              <button type="button" onClick={() => { setVraagSluiten(false); onSluit() }} className={`btn-secondary w-full justify-center ${focusRing}`}>Toch sluiten zonder mail</button>
            </div>
          </div>
        </NaarBody>
      )}
      {/* Net ingepland met een mail erna, maar het venster van de mail is dicht: groot en duidelijk. */}
      {mailNodig && mailStand.soort !== 'open' && !mailOpen && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-3 flex items-center gap-3 flex-wrap" role="alert">
          <Mail className="h-5 w-5 text-amber-800 shrink-0" aria-hidden />
          <span className="text-sm font-semibold text-amber-950 flex-1 min-w-[12rem]">De mail aan {m.klant_ontvangers.map((p) => p.naam || p.email).join(', ')} is nog niet verstuurd.</span>
          <button type="button" onClick={() => setMailOpen(true)} className={`btn-primary !py-2.5 !px-5 ${focusRing}`}><Mail className="h-4 w-4" />Mail versturen</button>
        </div>
      )}
      {verplaats && <NaarBody><VerplaatsVenster m={m} onSluit={() => setVerplaats(false)} onKlaar={(n, melding) => { if (melding) toast.success(melding); setVerplaats(false); laad(); onVeranderd() }} /></NaarBody>}
      {m.google_status !== 'ok' && actief && (
        <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800" role="alert">Niet ingepland in Google Agenda. Er is (nog) geen uitnodiging verstuurd. Probeer de agenda-stap opnieuw of annuleer de meeting.</p>
      )}
      {/* Kreeg de klant al een mail? (8 dec 2026) De uitnodiging vertrekt vanzelf; staat er iets open, dan luid en met één knop. */}
      {actief && komend && mailStand.soort === 'open' && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 flex items-center gap-2.5 flex-wrap" role="alert">
          <Mail className="h-4 w-4 text-amber-800 shrink-0" aria-hidden />
          <span className="text-sm font-medium text-amber-950 flex-1 min-w-[12rem]">{KLANT_MAIL_OPEN[mailStand.waarom]}</span>
          {kan && <button type="button" onClick={() => setMailOpen(true)} className={`btn-primary !py-2.5 !px-5 ${focusRing}`}><Mail className="h-4 w-4" />Mail versturen</button>}
        </div>
      )}
      {actief && komend && mailStand.soort === 'ok' && mailStand.via === 'uitnodiging' && m.uitnodiging_op && (
        <p className="rounded-xl border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-900 flex items-start gap-2">
          <Check className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />
          <span>De uitnodiging ging per mail naar {(m.uitnodiging_naar ?? []).join(', ') || 'de genodigden'} op {datumKort(m.uitnodiging_op)} om {uur(m.uitnodiging_op)}, met {m.vorm === 'locatie' ? 'het adres' : 'de Meet-link'} en een agendabestand. Een extra mail hoeft niet.</span>
        </p>
      )}
      <div className="text-sm flex items-center gap-1.5 text-gray-700">{m.vorm === 'locatie' ? <MapPin className="h-4 w-4" aria-hidden /> : <Video className="h-4 w-4" aria-hidden />}{m.vorm === 'locatie' ? (m.met_meet ? 'Op locatie, met Google Meet-link' : 'Op locatie') : 'Online via Google Meet'}</div>
      {m.vorm === 'locatie' && m.locatie && (
        <div className="flex items-center gap-2 rounded-lg border border-gray-200 p-3">
          <AdresLink adres={m.locatie} className="text-sm font-medium break-words flex-1" />
          <Kopieer tekst={m.locatie} />
        </div>
      )}
      {m.meet_url && actief && (
        <div className="flex items-center gap-2 rounded-lg border border-gray-200 p-3">
          <Video className="h-4 w-4 shrink-0" aria-hidden />
          <a href={m.meet_url} target="_blank" rel="noreferrer" className="text-sm font-medium underline underline-offset-2 truncate flex-1">{m.meet_url}</a>
          <Kopieer tekst={m.meet_url} />
        </div>
      )}
      {d.belLead && <BelLeadBlok lead={d.belLead} />}
      <div className="grid sm:grid-cols-2 gap-3 text-sm">
        <div><div className={lbl}>Genodigden</div>{m.klant_ontvangers.map((p) => persoonMetAntwoord(p))}{m.deelnemers.map((p) => persoonMetAntwoord(p, true))}</div>
        <div>
          <div className={lbl}>Koppelingen</div>
          <div>{d.klant ? <PaginaLink klik="underline underline-offset-2" href={`/admin/clients/${d.klant.id}`}>{d.klant.company_name}</PaginaLink> : <span className="text-gray-500">Geen klant</span>}</div>
          {d.project && !d.kaart && <div>Project: {d.project.titel}</div>}
        </div>
        {/* In de Pipeline (16 dec 2026): vanuit de agenda de meeting aan een kaart hangen, een nieuwe (mogelijk project) of een bestaande. */}
        {d.kaart !== undefined && (d.kaart || (boom && kan && (boom.pipeline?.nieuw || boom.pipeline?.koppelen))) && (
          <div className="sm:col-span-2">
            <div className={lbl}>Pipeline</div>
            {boom && kan ? (
              <PipelineVeld boom={boom} itemId={m.id} titel={m.titel} lijstId={m.ag_lijst_id ?? null} clientId={m.client_id ?? null} kaart={d.kaart ?? null} wat="meeting"
                klantNaam={d.klant?.company_name ?? d.belLead?.naam ?? m.klant_naam ?? null} merkVoorstel={m.bedrijf ?? null}
                koppel={async (opdrachtId) => {
                  const r = await api<{ kaart: PipelineKaart | null }>(`/api/admin/meetings/${m.id}`, { method: 'PATCH', body: JSON.stringify({ actie: 'pipeline', opdracht_id: opdrachtId }) })
                  if (!r.kaart) throw new Error('De kaart werd niet gevonden.')
                  return r.kaart
                }}
                onGekoppeld={() => { laad(); onVeranderd() }} />
            ) : d.kaart ? (
              <PaginaLink href={kaartLink(d.kaart.id)} klik="underline underline-offset-2">{d.kaart.naam}</PaginaLink>
            ) : null}
            {d.kaart && <div className="text-[11px] text-gray-500">{d.kaart.fase}{d.kaart.verantwoordelijke ? ` · ${d.kaart.verantwoordelijke}` : ''}</div>}
          </div>
        )}
        <div><div className={lbl}>Agenda</div>{agenda?.naam ?? '—'}{m.organisator_naam ? ` · organisator ${m.organisator_naam}` : ''}</div>
        <div><div className={lbl}>{m.bron === 'klantboeking' ? 'Geboekt' : 'Ingepland door'}</div>{m.bron === 'klantboeking' ? 'door de klant via de boekingslink' : (m.created_by_email ?? '—')} · {datumKort(m.created_at)}</div>
        {/* Lijst in de agenda (6 dec 2026): de meeting krijgt de kleur en de klant van die lijst. */}
        <div className="sm:col-span-2">
          {d.agLijst && !lijstOpen ? (
            <>
              <div className={lbl}>Lijst in de agenda</div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="break-words">{d.agLijst.pad.join(' › ') || 'Lijst'}</span>
                {kan && <button type="button" onClick={() => setLijstOpen(true)} className={`btn-secondary !px-2.5 !py-1 text-xs ${focusRing}`}><Pencil className="h-3.5 w-3.5" />Wijzigen</button>}
              </div>
            </>
          ) : kan ? (
            <LijstKiezer boom={boom} lijst={m.ag_lijst_id ?? null} titel={m.titel} clientId={m.client_id ?? null}
              onKies={(lijst) => { setLijstOpen(false); actie('lijst', { actie: 'lijst', ag_lijst_id: lijst }, 'Lijst gekozen. De meeting krijgt die kleur in de agenda.') }}
              kop={<div className={lbl}>Lijst in de agenda{bezig === 'lijst' && <Loader2 className="inline h-3 w-3 ml-1 animate-spin" />}</div>}
              uitleg={<p className="text-[11px] text-gray-500 mt-1">{d.agLijst ? <button type="button" onClick={() => setLijstOpen(false)} className="underline underline-offset-2">Niet wijzigen</button> : 'Nog geen lijst: in de agenda staat de meeting dan in het groen. Kies de lijst van de klant voor de kleur van zijn map.'}</p>} />
          ) : null}
        </div>
        {m.bron === 'klantboeking' && (m.boeker_bedrijf || m.boeker_reden) && (
          <div className="sm:col-span-2"><div className={lbl}>Van de klant</div>{m.boeker_bedrijf && <div>Bedrijf: {m.boeker_bedrijf}</div>}{m.boeker_reden && <div className="whitespace-pre-wrap text-gray-700">{m.boeker_reden}</div>}</div>
        )}
      </div>
      {tz !== STANDAARD_TIJDZONE && <p className="text-xs text-gray-500">In België: {wanneer(m.starts_at)}.</p>}
      {m.beschrijving && <div><div className={lbl}>Beschrijving</div><p className="text-sm whitespace-pre-wrap">{m.beschrijving}</p></div>}
      {d.klant && actief && <SparRij key={sparVersie} m={m} kan={kan} bezig={bezig} onOpen={() => setRapportOpen(true)}
        onSoort={(soort) => { setBezig('soort'); api('/api/admin/meetings/sparrapport', { method: 'PATCH', body: JSON.stringify({ actie: 'soort', meeting: m.id, soort }) }).then(() => { toast.success(soort ? 'Aangeduid als maandelijks sparren.' : 'Geen sparsessie meer.'); return laad() }).then(() => onVeranderd()).catch((e) => toast.error(e instanceof Error ? e.message : 'Mislukt')).finally(() => setBezig(null)) }} />}
      {rapportOpen && <NaarBody><SparrapportVenster meetingId={m.id} onSluit={() => { setRapportOpen(false); setSparVersie((v) => v + 1) }} /></NaarBody>}
      {!actief && <p className="text-xs text-gray-500">Geannuleerd{m.geannuleerd_door ? ` door ${m.geannuleerd_door}` : ''}{m.geannuleerd_op ? ` op ${datumKort(m.geannuleerd_op)} ${uur(m.geannuleerd_op)}` : ''}.</p>}

      <div className="divide-y divide-gray-100 border-y border-gray-100">
        {rij('Google Agenda', stapAgenda(m),
          m.google_fout ? <p className="text-xs text-red-700">{m.google_fout}</p> : null,
          m.google_status === 'fout' ? knop('google', actief ? 'Opnieuw proberen' : 'Annulering opnieuw', { actie: 'opnieuw', stap: 'google' }, actief ? 'Agenda-stap opnieuw uitgevoerd.' : 'Annulering opnieuw geprobeerd.') : null)}
        {rij('Google Meet', stapMeet(m), null,
          actief && m.google_status === 'ok' && !m.meet_url && (m.vorm !== 'locatie' || m.met_meet) ? knop('meet', 'Meet-link aanvragen', { actie: 'opnieuw', stap: 'google' }, 'Meet-link opnieuw aangevraagd.') : null)}
        {rij('Uitnodiging', stapUitnodiging(m),
          <>
            {m.uitnodiging_op && actief && <p className="text-xs text-gray-600">{m.uitnodiging_via === 'app' ? `Verstuurd vanaf ${m.organisator_email ?? 'het adres van de organisator'}` : 'Door Google verstuurd'} op {datumKort(m.uitnodiging_op)} {uur(m.uitnodiging_op)} naar {(m.uitnodiging_naar ?? []).join(', ')}</p>}
            {m.uitnodiging_status === 'in_bevestiging' && actief && <p className="text-xs text-gray-600">Het agendabestand zit in de bevestiging aan de klant.</p>}
            {m.uitnodiging_fout && <p className="text-xs text-red-700">{m.uitnodiging_fout}</p>}
            {d.antwoordenFout && m.uitnodiging_via !== 'app' && <p className="text-xs text-gray-500">Antwoorden niet op te halen: {d.antwoordenFout}</p>}
          </>,
          actief && m.uitnodiging_via === 'app' && (m.uitnodiging_status === 'mislukt' || !!m.uitnodiging_fout) && m.google_status === 'ok' ? knop('uitnodiging', 'Opnieuw versturen', { actie: 'opnieuw', stap: 'google' }, 'Uitnodiging opnieuw verstuurd.') : null)}
        {m.bron === 'klantboeking' && rij('Bevestiging',
          m.status === 'geannuleerd' ? { label: 'Bevestiging vervallen', toon: 'neutraal' } : m.bevestiging_status === 'verzonden' ? { label: 'Bevestiging verstuurd', toon: 'ok' } : m.bevestiging_status === 'mislukt' ? { label: 'Bevestiging mislukt', toon: 'fout' } : { label: 'Geen bevestiging', toon: 'neutraal' },
          <>
            {m.bevestiging_op && <p className="text-xs text-gray-600">Verstuurd op {datumKort(m.bevestiging_op)} {uur(m.bevestiging_op)} naar {m.klant_ontvangers[0]?.email}</p>}
            {m.bevestiging_fout && <p className="text-xs text-red-700">{m.bevestiging_fout}</p>}
          </>,
          actief && komend ? knop('bevestiging', m.bevestiging_status === 'verzonden' ? 'Opnieuw (nieuwe link)' : 'Opnieuw versturen', { actie: 'bevestiging_opnieuw' }, 'Bevestiging verstuurd. De vorige beheerlink werkt niet meer.') : null)}
        {rij('Herinnering', stapHerinnering(m, h),
          <>
            {h && <p className="text-xs text-gray-600">{momentLabel(h.moment)} · {h.status === 'verzonden' && h.verzonden_op ? `verstuurd ${datumKort(h.verzonden_op)} ${uur(h.verzonden_op)}` : `gepland ${datumKort(h.gepland_voor)} ${uur(h.gepland_voor)} (Belgische tijd)`} · naar {h.ontvangers.map((p) => p.email).join(', ')}</p>}
            {h?.fout && <p className={`text-xs ${h.status === 'mislukt' ? 'text-red-700' : 'text-gray-500'}`}>{h.fout}</p>}
            {!h && actief && m.herinnering_aan && m.google_status === 'ok' && <p className="text-xs text-gray-500">Bij het inplannen was 24 en 2 uur vooraf al voorbij, dus er is geen herinnering gepland.</p>}
          </>,
          actief && h?.status === 'mislukt' ? knop('herinnering', 'Nu opnieuw versturen', { actie: 'herinnering_opnieuw' }, 'Herinnering opnieuw verstuurd.')
            : actief && komend && m.google_status === 'ok' && m.herinnering_aan && (!h || h.status === 'geannuleerd') && kiesHerinnering(m.starts_at) ? knop('plan', 'Herinnering plannen', { actie: 'opnieuw', stap: 'herinnering' }, 'Herinnering gepland.') : null)}
        {rij('Extra mail',
          (d.mails ?? []).some((x) => x.status === 'sent') ? { label: 'Mail verstuurd', toon: 'ok' } : (d.mails ?? []).some((x) => x.status === 'error') ? { label: 'Mail mislukt', toon: 'fout' } : mailStand.soort === 'ok' ? { label: 'Niet nodig', toon: 'neutraal' } : { label: 'Nog geen mail', toon: 'neutraal' },
          <>
            {(d.mails ?? []).map((x) => (
              <p key={x.id} className={`text-xs ${x.status === 'error' ? 'text-red-700' : 'text-gray-600'}`}>
                {datumKort(x.created_at)} {uur(x.created_at)} · {x.status === 'sent' ? 'verstuurd' : x.status === 'error' ? `mislukt${x.error ? `: ${x.error}` : ''}` : 'bezig'} · naar {x.to_email}{x.from_email ? ` · van ${x.from_email}` : ''}
              </p>
            ))}
            {!(d.mails ?? []).length && <p className="text-xs text-gray-500">{mailStand.soort === 'ok' ? 'De uitnodiging ging al naar de genodigden. Wil je nog een briefing of extra uitleg sturen, stel hier een mail op.' : `Stel een mail op met de datum, ${m.vorm === 'locatie' ? 'het adres' : 'de Meet-link'} en een korte briefing.`} Vertrekt vanuit info@nextgenmedia.be, pas na je klik op Versturen.</p>}
          </>,
          kan && actief ? <button type="button" onClick={() => setMailOpen(true)} className={`btn-secondary !px-2.5 !py-1 text-xs ${focusRing}`}><Mail className="h-4 w-4" />Mail opstellen</button> : null)}
        {rij('Gsm-melding', stapGsm(m, d.gsmLive),
          <>
            {actief && m.google_status === 'ok' && <p className="text-xs text-gray-600">15 minuten vooraf, als melding van de Google Agenda-app op elk toestel waar deze agenda met meldingen aan staat.</p>}
            {m.gsm_melding_fout && m.gsm_melding_status === 'mislukt' && <p className="text-xs text-red-700">{m.gsm_melding_fout}</p>}
          </>,
          actief && komend && m.google_status === 'ok' && d.gsmLive !== 15 ? knop('gsm', m.gsm_melding_status === 'mislukt' ? 'Opnieuw proberen' : 'Nu instellen', { actie: 'gsm_opnieuw' }, 'Gsm-melding ingesteld in Google Agenda.') : null)}
      </div>

      {d.herinneringen.length > 1 && (
        <div>
          <div className={lbl}>Geschiedenis herinneringen</div>
          <ul className="text-xs text-gray-600 space-y-0.5">
            {d.herinneringen.map((x) => <li key={x.id}>{datumKort(x.gepland_voor)} {uur(x.gepland_voor)} · {H_LABEL[x.status] ?? x.status}{x.fout ? ` · ${x.fout}` : ''}</li>)}
          </ul>
        </div>
      )}

      {actief && m.herinnering_aan && d.mail && (
        <details className="rounded-md border border-gray-200">
          <summary className={`px-3 py-2 text-xs font-medium cursor-pointer ${focusRing}`}>De herinneringsmail zoals hij vertrekt</summary>
          <div className="px-3 pb-3 text-xs">
            <p className="font-semibold">{d.mail.onderwerp}</p>
            <pre className="mt-2 whitespace-pre-wrap font-sans text-gray-800">{d.mail.tekst}</pre>
          </div>
        </details>
      )}
    </Modal>
  )
}

/** Sparsessie (werking versie 3, fase 6b): aanduiden en, na de sessie, het rapport opmaken. */
function SparRij({ m, kan, bezig, onOpen, onSoort }: { m: Meeting; kan: boolean; bezig: string | null; onOpen: () => void; onSoort: (soort: 'sparren' | null) => void }) {
  const [rapport, setRapport] = useState<{ status: keyof typeof SPAR_STATUS } | 'fout' | null | undefined>(undefined)
  const spar = m.meeting_soort === 'sparren'
  useEffect(() => {
    if (!spar) return
    let weg = false
    api<{ rapport: { status: keyof typeof SPAR_STATUS } | null }>(`/api/admin/meetings/sparrapport?meeting=${m.id}`).then((j) => { if (!weg) setRapport(j.rapport) }).catch(() => { if (!weg) setRapport('fout') })
    return () => { weg = true }
  }, [spar, m.id])
  if (!spar) {
    return kan ? (
      <div className="flex items-center gap-2 flex-wrap text-xs text-gray-600">
        <span>Is dit een maandelijkse sparsessie?</span>
        <button type="button" disabled={!!bezig} onClick={() => onSoort('sparren')} className={`btn-secondary !px-2.5 !py-1 text-xs ${focusRing}`}>{bezig === 'soort' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}Aanduiden als maandelijks sparren</button>
      </div>
    ) : null
  }
  const voorbij = sessieVoorbij(m)
  return (
    <div className="rounded-lg border border-gray-200 p-3 flex items-center gap-3 flex-wrap">
      <div className="flex-1 min-w-0">
        <div className="text-sm font-medium">Maandelijks sparren</div>
        <div className="text-xs text-gray-500">{!voorbij ? 'Na de sessie maak je hier het sparrapport.' : rapport === undefined ? 'Even kijken…' : rapport === 'fout' ? 'Het sparrapport kon even niet geladen worden.' : rapport ? `Sparrapport: ${SPAR_STATUS[rapport.status].toLowerCase()}` : 'Nog geen sparrapport.'}</div>
      </div>
      {voorbij && (rapport || kan) && <button type="button" onClick={onOpen} className={`btn-primary !px-3 !py-1.5 text-xs ${focusRing}`}><Pencil className="h-3.5 w-3.5" />{rapport ? 'Rapport openen' : 'Rapport opmaken'}</button>}
      {kan && !rapport && rapport !== undefined && <button type="button" disabled={!!bezig} onClick={() => onSoort(null)} className={`text-xs underline underline-offset-2 text-gray-500 ${focusRing}`}>Geen sparsessie</button>}
    </div>
  )
}

// ── Verkoopafspraken (Calendar) ─────────────────────────────────────────

type Afspraak = {
  id: string; starts_at: string; ends_at: string; status: string; titel: string | null; attendee_email: string | null
  meet_url: string | null; in_google: boolean; clickup_task_id: string | null; calendar_id: string | null; pipeline_id: string | null
  lead_id: string | null; outcome: string | null; adres: string | null; bedrijf: string | null; contact: string | null
  herinnering: Herinnering | null
}
const afspraakTitel = (a: Afspraak) => a.titel || [a.bedrijf, a.contact].filter(Boolean).join(' — ') || 'Verkoopafspraak'
function afspraakStappen(a: Afspraak): StapWeergave[] {
  const actief = a.status !== 'cancelled'
  const v = { status: actief ? 'ingepland' : 'geannuleerd', google_status: a.in_google ? 'ok' : 'fout', meet_url: a.meet_url, clickup_status: a.clickup_task_id ? 'ok' : 'overgeslagen', herinnering_aan: !!a.attendee_email, uitnodiging_status: a.in_google && a.attendee_email ? 'verzonden' : null }
  return [
    actief ? (a.in_google ? { label: 'In Google Agenda', toon: 'ok' as Toon } : { label: 'Niet in Google', toon: 'fout' as Toon }) : { label: 'Geannuleerd', toon: 'neutraal' as Toon },
    a.meet_url ? { label: 'Meet-link klaar', toon: 'ok' as Toon } : a.adres ? { label: 'Ter plaatse', toon: 'neutraal' as Toon } : { label: 'Geen Meet-link', toon: 'neutraal' as Toon },
    actief ? (a.attendee_email ? (a.in_google ? { label: 'Uitnodiging verstuurd', toon: 'ok' as Toon } : { label: 'Uitnodiging niet verstuurd', toon: 'fout' as Toon }) : { label: 'Geen e-mail prospect', toon: 'neutraal' as Toon }) : { label: 'Uitnodiging vervallen', toon: 'neutraal' as Toon },
    stapHerinnering(v, a.herinnering),
  ]
}

function AfspraakVenster({ a, opties, onSluit, onVeranderd }: { a: Afspraak; opties: Opties; onSluit: () => void; onVeranderd: () => void }) {
  const router = useRouter()
  const mag = useMagPagina()
  const [bezig, setBezig] = useState<string | null>(null)
  const agenda = opties.agendas.find((x) => x.id === a.calendar_id)
  const actief = a.status !== 'cancelled'
  const komend = new Date(a.starts_at).getTime() > Date.now()
  const kan = opties.rechten.aanpassen && opties.rechten.verkoop
  async function doe(sleutel: string, fn: () => Promise<unknown>, ok: string) {
    setBezig(sleutel)
    try {
      const r = await fn() as { waarschuwing?: string | null } | null | undefined
      toast.success(ok)
      if (r?.waarschuwing) toast.warning(r.waarschuwing, { duration: 12000 })
      onVeranderd(); onSluit()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') } finally { setBezig(null) }
  }
  const h = a.herinnering
  return (
    <Modal breed titel={<span className="flex items-center gap-2">{afspraakTitel(a)}<span className="status-badge bg-gray-100 text-gray-700">Verkoop</span>{!actief && <span className="status-badge bg-gray-100 text-gray-600">Geannuleerd</span>}</span>}
      sub={`${wanneer(a.starts_at)} – ${uur(a.ends_at)} (Belgische tijd)`} onSluit={onSluit}
      voet={kan && actief && komend ? <>
        <button type="button" disabled={!!bezig} onClick={async () => { if ((await zekerWeten('Deze afspraak annuleren? Het agenda-item wordt geannuleerd en de herinnering ingetrokken.'))) doe('annuleer', () => api(`/api/admin/sales/appointments?id=${a.id}`, { method: 'DELETE' }), 'Afspraak geannuleerd.') }} className={`btn-danger ${focusRing}`}>{bezig === 'annuleer' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4" />}Annuleren</button>
        <button type="button" onClick={() => router.push(`/admin/meetings?tab=agenda&afspraak=${a.id}`)} className={`btn-primary ${focusRing}`}><Pencil className="h-4 w-4" />Bewerken of verplaatsen</button>
      </> : undefined}>
      {a.meet_url && actief && (
        <div className="flex items-center gap-2 rounded-lg border border-gray-200 p-3">
          <Video className="h-4 w-4 shrink-0" aria-hidden />
          <a href={a.meet_url} target="_blank" rel="noreferrer" className="text-sm font-medium underline underline-offset-2 truncate flex-1">{a.meet_url}</a>
          <Kopieer tekst={a.meet_url} />
        </div>
      )}
      <div className="grid sm:grid-cols-2 gap-3 text-sm">
        <div><div className={lbl}>Prospect</div>{[a.bedrijf, a.contact].filter(Boolean).join(' · ') || '—'}{a.attendee_email && <div className="text-gray-600 break-words">{a.attendee_email}</div>}</div>
        <div><div className={lbl}>Agenda</div>{agenda?.naam ?? '—'}</div>
        {a.adres && <div><div className={lbl}>Adres</div>{a.adres}</div>}
        {a.lead_id && mag('/admin/opdrachten') && mag('/admin/sales/pipeline') && <div><div className={lbl}>Pipeline</div><a className="underline underline-offset-2" href={`/admin/sales/pipeline?lead=${a.lead_id}`}>Lead openen</a></div>}
      </div>
      <div className="divide-y divide-gray-100 border-y border-gray-100">
        {afspraakStappen(a).map((s, i) => (
          <div key={i} className="py-2 flex items-start gap-3">
            <div className="w-28 text-xs font-medium text-gray-500 pt-0.5">{['Google Agenda', 'Google Meet', 'Uitnodiging', 'Herinnering'][i]}</div>
            <div className="flex-1 min-w-0 space-y-1">
              <div><StapChip s={s} /></div>
              {i === 3 && h && <p className="text-xs text-gray-600">{momentLabel(h.moment)} · {h.status === 'verzonden' && h.verzonden_op ? `verstuurd ${datumKort(h.verzonden_op)} ${uur(h.verzonden_op)}` : `gepland ${datumKort(h.gepland_voor)} ${uur(h.gepland_voor)}`} · naar {h.ontvangers.map((p) => p.email).join(', ')}</p>}
              {i === 3 && h?.fout && <p className={`text-xs ${h.status === 'mislukt' ? 'text-red-700' : 'text-gray-500'}`}>{h.fout}</p>}
            </div>
            {i === 3 && kan && actief && h?.status === 'mislukt' && (
              <button type="button" disabled={!!bezig} onClick={() => doe('herinnering', () => api(`/api/admin/meetings/afspraak/${a.id}`, { method: 'PATCH', body: JSON.stringify({ actie: 'herinnering_opnieuw' }) }), 'Herinnering opnieuw verstuurd.')} className={`btn-secondary !px-2.5 !py-1 text-xs ${focusRing}`}>{bezig === 'herinnering' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}Opnieuw versturen</button>
            )}
            {i === 3 && kan && actief && komend && a.attendee_email && (!h || h.status === 'geannuleerd') && kiesHerinnering(a.starts_at) && (
              <button type="button" disabled={!!bezig} onClick={() => doe('plan', () => api(`/api/admin/meetings/afspraak/${a.id}`, { method: 'PATCH', body: JSON.stringify({ actie: 'herinnering_plannen' }) }), 'Herinnering gepland.')} className={`btn-secondary !px-2.5 !py-1 text-xs ${focusRing}`}><RotateCcw className="h-3.5 w-3.5" />Herinnering plannen</button>
            )}
          </div>
        ))}
      </div>
      <p className="text-xs text-gray-500">Geboekt via Calendar. Bewerken, verplaatsen en de uitkomst registreren gebeuren daar, met dezelfde regels als voorheen (setter, merk, pipeline).</p>
    </Modal>
  )
}

// ── Overzicht ────────────────────────────────────────────────────────────────

type Item = { soort: 'meeting'; m: Meeting } | { soort: 'afspraak'; a: Afspraak }
const itemStart = (x: Item) => (x.soort === 'meeting' ? x.m.starts_at : x.a.starts_at)
const itemEind = (x: Item) => (x.soort === 'meeting' ? x.m.ends_at : x.a.ends_at)
const itemActief = (x: Item) => (x.soort === 'meeting' ? x.m.status === 'ingepland' : x.a.status !== 'cancelled')
const itemStappen = (x: Item) => (x.soort === 'meeting' ? stappen(x.m) : afspraakStappen(x.a))
const itemId = (x: Item) => `${x.soort}:${x.soort === 'meeting' ? x.m.id : x.a.id}`
function Bron({ x }: { x: Item }) {
  const t = x.soort === 'afspraak' ? 'Verkoop' : x.m.bron === 'klantboeking' ? 'Klantboeking' : 'Intern'
  return <span className="rounded border border-gray-200 px-1 py-px text-[10px] font-medium text-gray-600 whitespace-nowrap">{t}</span>
}

type Tab = 'komend' | 'voorbij' | 'geannuleerd'
type Venster = { soort: 'plan'; meeting: Meeting | null; dag?: string; klant?: string | null; deal?: string | null; workflow?: string | null } | { soort: 'detail'; id: string; mail?: boolean } | { soort: 'annuleer'; meeting: Meeting } | { soort: 'koppelingen' } | { soort: 'afspraak'; a: Afspraak } | null

export function MeetingsClient() {
  const router = useRouter()
  const params = useSearchParams()
  const [meetings, setMeetings] = useState<Meeting[] | null>(null)
  const [afspraken, setAfspraken] = useState<Afspraak[]>([])
  const [opties, setOpties] = useState<Opties | null>(null)
  const [fout, setFout] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('komend')
  const [venster, setVenster] = useState<Venster>(null)

  const laad = useCallback(async () => {
    try {
      const j = await api<{ meetings: Meeting[]; afspraken?: Afspraak[] }>('/api/admin/meetings')
      setMeetings(j.meetings); setAfspraken(j.afspraken ?? []); setFout(null)
    } catch (e) { setFout(e instanceof Error ? e.message : 'Laden mislukt') }
  }, [])
  useEffect(() => {
    laad()
    api<Opties>('/api/admin/meetings?opties=1').then(setOpties).catch((e) => setFout(e instanceof Error ? e.message : 'Laden mislukt'))
  }, [laad])
  // Deep-link vanuit zoeken of een melding: ?meeting=<id>
  useEffect(() => { const id = params.get('meeting'); if (id) setVenster({ soort: 'detail', id }) }, [params])
  // Vanuit Projecten (Account-based marketing): ?plan=1&klant=<id> opent het planvenster met die klant.
  useEffect(() => { if (params.get('plan') === '1') setVenster({ soort: 'plan', meeting: null, klant: params.get('klant'), deal: params.get('deal'), workflow: params.get('workflow') }) }, [params])

  const sluit = useCallback(() => { setVenster(null); if (params.get('meeting')) router.replace('/admin/meetings') }, [params, router])
  const open = (x: Item) => setVenster(x.soort === 'meeting' ? { soort: 'detail', id: x.m.id } : { soort: 'afspraak', a: x.a })

  const nu = Date.now()
  const items = useMemo<Item[]>(() => [
    ...(meetings ?? []).map((m) => ({ soort: 'meeting' as const, m })),
    ...afspraken.map((a) => ({ soort: 'afspraak' as const, a })),
  ].sort((a, b) => itemStart(a).localeCompare(itemStart(b))), [meetings, afspraken])
  const lijsten = useMemo(() => ({
    komend: items.filter((x) => itemActief(x) && new Date(itemEind(x)).getTime() >= nu),
    voorbij: items.filter((x) => itemActief(x) && new Date(itemEind(x)).getTime() < nu).reverse(),
    geannuleerd: items.filter((x) => !itemActief(x)).reverse(),
  }), [items, nu])
  const zichtbaar = lijsten[tab]
  const problemen = lijsten.komend.filter((x) => itemStappen(x).some((s) => s.toon === 'fout')).length

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-end gap-3 flex-wrap">
        <div className="flex gap-2 flex-wrap">
          {opties && <button type="button" onClick={() => setVenster({ soort: 'koppelingen' })} className={`btn-secondary ${focusRing}`}><ShieldCheck className="h-4 w-4" />Koppelingen</button>}
          <button type="button" onClick={() => router.push('/admin/meetings?tab=agenda')} className={`btn-secondary ${focusRing}`}><CalendarDays className="h-4 w-4" />Open Calendar</button>
          {opties?.rechten.toevoegen && <button type="button" onClick={() => setVenster({ soort: 'plan', meeting: null })} className={`btn-primary ${focusRing}`}><Plus className="h-4 w-4" />Meeting plannen</button>}
        </div>
      </div>

      {problemen > 0 && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 flex items-center gap-2" role="status">
          <AlertTriangle className="h-4 w-4 shrink-0" />{problemen === 1 ? 'Eén komende meeting heeft' : `${problemen} komende meetings hebben`} een stap die aandacht nodig heeft. Open de meeting om het opnieuw te proberen.
        </div>
      )}

      <div role="tablist" aria-label="Meetings" className="inline-flex rounded-xl border border-gray-200 bg-gray-50 p-1 max-w-full overflow-x-auto">
        {([['komend', 'Komend'], ['voorbij', 'Voorbij'], ['geannuleerd', 'Geannuleerd']] as [Tab, string][]).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} type="button" onClick={() => setTab(k)} className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap ${tab === k ? 'm-pil' : 'text-gray-700 hover:bg-white'} ${focusRing}`}>
            {l}<span className={`text-xs ${tab === k ? 'text-gray-400' : 'text-gray-500'}`}>{lijsten[k].length}</span>
          </button>
        ))}
      </div>

      {fout && <div className="card-base text-sm text-red-700">{fout}</div>}
      {!meetings && !fout && <div className="card-base flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>}

      {meetings && zichtbaar.length === 0 && (
        <div className="card-base empty-state">
          <Video className="h-6 w-6 mx-auto mb-2 text-gray-300" aria-hidden />
          {tab === 'komend' ? 'Geen komende meetings.' : tab === 'voorbij' ? 'Nog geen voorbije meetings.' : 'Geen geannuleerde meetings.'}
        </div>
      )}

      {meetings && zichtbaar.length > 0 && (
        <ul className="space-y-2">
          {zichtbaar.map((x) => {
            const st = itemStart(x)
            return (
              <li key={itemId(x)}>
                <button type="button" onClick={() => open(x)} className={`card-base !p-3 sm:!p-4 w-full text-left hover:border-gray-300 flex gap-3 sm:gap-4 ${focusRing}`}>
                  <div className="w-14 shrink-0 text-center border-r border-gray-100 pr-3">
                    <div className="text-[11px] uppercase tracking-wide text-gray-500">{datumKort(st).split(' ')[0]}</div>
                    <div className="text-xl font-semibold tabular-nums leading-tight">{datumKort(st).split(' ')[1]}</div>
                    <div className="text-[11px] text-gray-500">{datumKort(st).split(' ').slice(2).join(' ')}</div>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <span className="font-medium text-gray-900 truncate">{x.soort === 'meeting' ? x.m.titel : afspraakTitel(x.a)}</span>
                      {x.soort === 'meeting' && x.m.meeting_soort === 'sparren' && <span className="status-badge bg-gray-100 text-gray-700 shrink-0">Sparren</span>}
                      <span className="text-xs text-gray-500 tabular-nums">{uur(st)}–{uur(itemEind(x))}{x.soort === 'meeting' && x.m.tijdzone !== STANDAARD_TIJDZONE && ` (${uur(st, x.m.tijdzone)} ${x.m.tijdzone})`}</span>
                      <Bron x={x} />
                    </div>
                    <div className="text-xs text-gray-600 truncate">
                      {x.soort === 'meeting'
                        ? <>{x.m.client_id ? x.m.klant_naam : x.m.bron === 'klantboeking' ? (x.m.boeker_bedrijf || 'Geen klant') : 'Geen klant'} · {x.m.klant_ontvangers.map((p) => p.naam || p.email).join(', ')}
                          {x.m.deelnemers.length > 0 && <span className="text-gray-400"> <Users className="h-3 w-3 inline -mt-0.5" aria-hidden /> +{x.m.deelnemers.length}</span>}</>
                        : <>{[x.a.bedrijf, x.a.contact].filter(Boolean).join(' · ') || 'Prospect'}{x.a.attendee_email ? ` · ${x.a.attendee_email}` : ''}</>}
                    </div>
                    {itemActief(x) && <div className="flex flex-wrap gap-1 mt-1.5">{itemStappen(x).map((s, i) => <StapChip key={i} s={s} />)}</div>}
                  </div>
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {venster?.soort === 'plan' && opties && (
        <PlanVenster opties={opties} bestaand={venster.meeting} startDag={venster.dag} voorinvul={venster.klant || venster.deal || venster.workflow ? { clientId: venster.klant ?? null, ngsDealId: venster.deal ?? null, ngsWorkflowId: venster.workflow ?? null } : undefined} onSluit={() => setVenster(venster.meeting ? { soort: 'detail', id: venster.meeting.id } : null)}
          onOpen={(id) => setVenster({ soort: 'detail', id })}
          onKlaar={(m, melding, extra) => { if (melding) toast.success(melding); laad(); setVenster({ soort: 'detail', id: m.id, mail: extra?.mail }) }} />
      )}
      {venster?.soort === 'detail' && opties && (
        <DetailVenster key={venster.id} id={venster.id} mailMeteen={!!venster.mail} opties={opties} onSluit={sluit} onVeranderd={laad}
          onWijzig={(m) => setVenster({ soort: 'plan', meeting: m })} onAnnuleer={(m) => setVenster({ soort: 'annuleer', meeting: m })} />
      )}
      {venster?.soort === 'afspraak' && opties && <AfspraakVenster a={venster.a} opties={opties} onSluit={() => setVenster(null)} onVeranderd={laad} />}
      {venster?.soort === 'annuleer' && (
        <AnnuleerVenster m={venster.meeting} onSluit={() => setVenster({ soort: 'detail', id: venster.meeting.id })}
          onKlaar={(m) => { toast.success('Meeting geannuleerd.'); laad(); setVenster({ soort: 'detail', id: m.id }) }} />
      )}
      {venster?.soort === 'koppelingen' && opties && <KoppelingenVenster opties={opties} onSluit={() => setVenster(null)} />}
    </div>
  )
}
