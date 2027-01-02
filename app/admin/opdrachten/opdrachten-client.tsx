'use client'

import { zekerWeten } from '@/lib/bevestig'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { onthoudKaart } from '@/lib/beweging'
import { toast } from 'sonner'
import { Loader2, Plus, Search, KanbanSquare, LayoutGrid, List, Sparkles, X, FileSpreadsheet, Settings2, SlidersHorizontal, Users } from 'lucide-react'
import {
  KOLOMMEN, kolomInfo, kolomVan, statusVoorKolom, stapLabel, kaartKleur, DIENSTEN, dienstInfo, sorteerInKolom, projectVerantwoordelijke, projectNaam,
  BEDRIJVEN, WAARDE_SCHIJVEN, inPeriode, inWaardeSchijf, bedrijfLabel,
  type KolomKey, type DienstKey, type Periode, type Bedrijf,
} from '@/lib/opdrachten-kanban'
import type { OpdrachtStatus } from '@/lib/opdrachten'
import { formatEuro } from '@/lib/utils'
import { KanbanBord } from './kanban-bord'
// De kolom Account-based marketing (./abm-kolom) staat niet meer op het bord (30 nov 2026); code en gegevens blijven.
import { OpdrachtVenster } from './opdracht-venster'
import { VerplaatsDialoog, vraagBijVerplaatsen, type VerplaatsSoort } from './verplaats-dialoog'
import { AanvullenDialoog } from './aanvullen-dialoog'
import type { KaartOpdracht, Klant, ContractOptie, FactuurOptie, VerplaatsExtra } from './types'
import { zoekVeld } from '@/lib/zoekveld'
import { EigenWeergaven, useTerugFilters } from '@/components/admin/eigen-weergaven'
import { ReminderSettings } from '@/components/admin/projecten/instellingen-per-bedrijf'
import { useMagModule } from '@/components/admin/mijn-modules'
import { MetaLeadsVenster } from '@/components/admin/projecten/meta-leads'
import { haalJson, uitGeheugen } from '@/lib/snel-laden'
import { LaadFout } from '@/components/ui/laad-fout'
import { PersoonKnop } from '@/components/admin/persoon-foto'
import { MailProjecten } from '@/components/admin/mail-projecten'
import { vandaagAlsDatum } from '@/lib/personeel/tijd'

const MAANDEN = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december']

const WEERGAVE_SLEUTEL = 'ngm-opdrachten-weergave'

/**
 * Projecten: één overzicht voor nieuwe leads en lopende projecten, als bord of
 * als lijst. Eén kaart per project, ook meerdere per klant. Opvolging →
 * Offerte gestuurd → Offerte geaccepteerd → Contract verstuurd → Contract
 * getekend → In uitvoering → Afgerond, of Verloren. Een offerte maken of laten
 * bevestigen, een contract opmaken, laten tekenen en volledig factureren
 * schuiven de kaart vanzelf door; In uitvoering zet je zelf.
 */
const BORD_URL = '/api/admin/opdrachten'
type BordAntwoord = { opdrachten?: KaartOpdracht[]; klanten?: Klant[]; verantwoordelijken?: string[]; contracten?: ContractOptie[]; facturen?: FactuurOptie[]; ik?: string | null; ikNaam?: string | null; hint?: string | null; zonderBedragen?: boolean; ikVolledig?: string | null }

export function OpdrachtenClient({ startBedrijf = '', bedrijfVast = false }: { startBedrijf?: Bedrijf | ''; bedrijfVast?: boolean } = {}) {
  const [rijen, setRijen] = useState<KaartOpdracht[]>([])
  const [klanten, setKlanten] = useState<Klant[]>([])
  const [namen, setNamen] = useState<string[]>([])
  const [contracten, setContracten] = useState<ContractOptie[]>([])
  const [facturen, setFacturen] = useState<FactuurOptie[]>([])
  const [ik, setIk] = useState<string | null>(null)
  const [hint, setHint] = useState<string | null>(null)
  const [laden, setLaden] = useState(true)
  const [mislukt, setMislukt] = useState(false)

  const [q, setQ] = useState('')
  // Wie: standaard enkel je eigen kaarten (Marco, Bram of Chiara); "Iedereen" toont meteen alles.
  // null = nog niet gekozen: het bord zet dan de ingelogde persoon zodra het binnenkomt.
  const [wieKeuze, setWie] = useState<string | null>(null)
  const [standaardWie, setStandaardWie] = useState<string | null>(null)
  const wie = wieKeuze ?? ''
  const [dienst, setDienst] = useState<DienstKey | 'geen' | ''>('')
  const [periodeSoort, setPeriodeSoort] = useState<Periode['soort']>('alles')
  const [jaar, setJaar] = useState(() => vandaagAlsDatum().getFullYear())
  const [maand, setMaand] = useState(() => vandaagAlsDatum().getMonth() + 1)
  const [kwartaal, setKwartaal] = useState<1 | 2 | 3 | 4>(() => (Math.floor(vandaagAlsDatum().getMonth() / 3) + 1) as 1 | 2 | 3 | 4)
  const [klantFilter, setKlantFilter] = useState('')
  const [bedrijf, setBedrijf] = useState<Bedrijf | ''>(startBedrijf)
  // Uitvoerder Solutions: de Pipeline zonder bedragen (2 dec 2026).
  const [zonderBedragen, setZonderBedragen] = useState(false)
  // Mijn voorstellen: kaarten waar ik het voorstel voor maak (2 dec 2026).
  const [ikVolledig, setIkVolledig] = useState<string | null>(null)
  const [mijnVoorstellen, setMijnVoorstellen] = useState(false)
  const [waardeSchijf, setWaardeSchijf] = useState('alle')
  const [archief, setArchief] = useState<{ op: string | null } | null>(null)
  const [instellingen, setInstellingen] = useState(false)
  const mag = useMagModule()
  // Leads uit Meta (Google-blad, 8 dec 2026): ?leads=1 of de terugkeer van Google opent het venster.
  const [metaLeads, setMetaLeads] = useState(false)
  const [weergave, setWeergave] = useState<'bord' | 'lijst'>('bord')

  const [venster, setVenster] = useState<{ id: string | null; kolom: KolomKey } | null>(null)
  const [vraag, setVraag] = useState<{ id: string; soort: VerplaatsSoort; doel: KolomKey } | null>(null)
  const [aanvullen, setAanvullen] = useState(false)
  const [bannerWeg, setBannerWeg] = useState(false)

  useEffect(() => {
    try { const w = localStorage.getItem(WEERGAVE_SLEUTEL); if (w === 'lijst' || w === 'bord') setWeergave(w) } catch { /* geen opslag: bord */ }
    try { if (sessionStorage.getItem('ngm-opdrachten-aanvullen-weg') === '1') setBannerWeg(true) } catch { /* niet erg */ }
  }, [])
  const kiesWeergave = (w: 'bord' | 'lijst') => { setWeergave(w); try { localStorage.setItem(WEERGAVE_SLEUTEL, w) } catch { /* niet erg */ } }

  // Elke keer dat er verse gegevens binnenkomen (niet als we toonden wat dit tabblad nog wist).
  const [versie, setVersie] = useState(0)
  // Enkel het antwoord op de laatste vraag telt: een ouder antwoord kent nog niet wat je intussen bewaarde.
  const vraagNr = useRef(0)
  const laad = useCallback(async (o?: { stil?: boolean }) => {
    const nr = ++vraagNr.current
    // Snel laden: meteen tonen wat dit tabblad de vorige keer zag, en daarna verversen.
    const eerder = o?.stil ? null : uitGeheugen<BordAntwoord>(BORD_URL)
    if (eerder) { toepassen(eerder); setLaden(false) } else if (!o?.stil) setLaden(true)
    try {
      const { ok, data: j } = await haalJson<BordAntwoord & { error?: string }>(BORD_URL)
      if (!ok) throw new Error(j.error)
      if (nr !== vraagNr.current) return
      toepassen(j)
      setMislukt(false)
      setVersie((v) => v + 1)
    } catch (e) { if (nr === vraagNr.current) setMislukt(true); toast.error(e instanceof Error ? e.message : 'Laden mislukt') } finally { if (nr === vraagNr.current) setLaden(false) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  function toepassen(j: BordAntwoord) {
    setRijen(j.opdrachten ?? [])
    setZonderBedragen(!!j.zonderBedragen)
    setIkVolledig(j.ikVolledig ?? null)
    setKlanten(j.klanten ?? [])
    setNamen(j.verantwoordelijken ?? [])
    setContracten(j.contracten ?? [])
    setFacturen(j.facturen ?? [])
    setIk(j.ik ?? null)
    setHint(j.hint ?? null)
    // Eerste keer: de ingelogde persoon als filter (enkel als die kaarten kan hebben).
    // In de weergave Media of Solutions (3 dec 2026): meteen alle kaarten van dat bedrijf (Iedereen).
    const allesVanBedrijf = !!startBedrijf && !bedrijfVast
    const begin = !allesVanBedrijf && j.ikNaam && (j.verantwoordelijken ?? []).includes(j.ikNaam) ? j.ikNaam : (j.opdrachten ? '' : null)
    setStandaardWie((w) => w ?? begin)
    setWie((w) => w ?? begin)
  }
  useEffect(() => { void laad() }, [laad])
  // Mail-opvolging per kaart (wat er na een meeting, offerte of contract nog moet gebeuren).
  const [opvolging, setOpvolging] = useState<Record<string, { dringend: boolean; tekst: string; telt: boolean }>>({})
  // Meteen bij het openen (tegelijk met het bord) en opnieuw na elke wijziging,
  // maar niet nog eens zodra het bord de eerste keer binnenkomt.
  useEffect(() => {
    if (versie === 1) return
    fetch('/api/admin/mail-opvolging?lijst=1', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j: { items?: { opdracht_id: string; dringend: boolean; tekst: string; telt: boolean }[] } | null) => {
      if (!j) return // even niet te lezen: wat er stond, blijft staan
      setOpvolging(Object.fromEntries((j.items ?? []).map((x) => [x.opdracht_id, { dringend: x.dringend, tekst: x.tekst, telt: x.telt }])))
    }).catch(() => { /* kaartjes zijn een extra */ })
  }, [versie])
  // Het archief van de oude pipeline (enkel zichtbaar voor admins).
  useEffect(() => {
    fetch('/api/admin/opdrachten/pipeline-archief?info=1', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null)).then((j) => setArchief(j?.archief ?? null)).catch(() => setArchief(null))
  }, [])

  useEffect(() => {
    try {
      const url = new URL(window.location.href)
      const l = url.searchParams.get('leads')
      if (!l) return
      if (l === 'gekoppeld') toast.success('Het blad is gekoppeld. De leads komen er nu om de 5 minuten in.')
      else if (l === 'mislukt') toast.error('Koppelen met Google lukte niet. Probeer het opnieuw.')
      else if (l === 'geweigerd') toast.error('Google gaf geen toestemming.')
      setMetaLeads(true)
      url.searchParams.delete('leads')
      window.history.replaceState(null, '', url.pathname + url.search)
    } catch { /* niets */ }
  }, [])

  // Deeplink: /admin/opdrachten?opdracht=<id> opent die kaart.
  useEffect(() => {
    if (laden) return
    try {
      const id = new URLSearchParams(window.location.search).get('opdracht')
      if (id && rijen.some((r) => r.id === id)) setVenster({ id, kolom: 'potentieel' })
    } catch { /* niets */ }
    // enkel bij de eerste keer laden
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [laden])

  const periode: Periode = periodeSoort === 'alles' ? { soort: 'alles' } : periodeSoort === 'jaar' ? { soort: 'jaar', jaar } : periodeSoort === 'maand' ? { soort: 'maand', jaar, maand } : { soort: 'kwartaal', jaar, kwartaal }
  const jaren = useMemo(() => {
    const nu = vandaagAlsDatum().getFullYear()
    const min = Math.min(nu, ...rijen.map((o) => Number(String(o.datum ?? o.created_at).slice(0, 4))).filter((j) => j > 2000))
    return Array.from({ length: nu - min + 2 }, (_, i) => nu + 1 - i)
  }, [rijen])
  const klantNamen = useMemo(() => [...new Set(rijen.map((o) => o.klant_naam).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b, 'nl')), [rijen])

  const zichtbaar = useMemo(() => {
    const naald = q.trim().toLowerCase()
    return rijen
      .filter((o) => inPeriode(o.datum ?? o.created_at, periode))
      .filter((o) => !klantFilter || o.klant_naam === klantFilter)
      // Eerst de kolom bedrijf (versie 3), dan het oude merk; Algemeen staat in beide weergaven.
      .filter((o) => { if (!bedrijf) return true; const b = (o as { bedrijf?: string | null }).bedrijf ?? o.merk ?? 'nextgenmedia'; return b === bedrijf || b === 'algemeen' })
      .filter((o) => inWaardeSchijf(o.waarde, waardeSchijf))
      // Een gezamenlijke lead hoort bij Marco én Bram (zoals bij het tegentekenen).
      .filter((o) => !wie || (wie === '-' ? !projectVerantwoordelijke(o.verantwoordelijke) : o.verantwoordelijke === wie || (o.verantwoordelijke === 'Gezamenlijke lead' && (wie === 'Marco' || wie === 'Bram'))))
      .filter((o) => !dienst || (dienst === 'geen' ? o.diensten.length === 0 : o.diensten.some((d) => dienstInfo(d).key === dienst)))
      .filter((o) => !mijnVoorstellen || (!!o.voorstel && !o.voorstel.klaar_op && voorstelVanMij(o.voorstel.door, ikVolledig)))
      .filter((o) => !naald || [o.titel, o.omschrijving, o.klant_naam, o.contract?.title, o.verantwoordelijke, o.laatste_notitie?.tekst, ...o.diensten.map((d) => dienstInfo(d).label)]
        .some((v) => (v ?? '').toLowerCase().includes(naald)))
      .sort(sorteerInKolom)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rijen, q, wie, dienst, periodeSoort, jaar, maand, kwartaal, klantFilter, bedrijf, waardeSchijf, mijnVoorstellen, ikVolledig])
  const aantalMijnVoorstellen = rijen.filter((o) => o.voorstel && !o.voorstel.klaar_op && voorstelVanMij(o.voorstel.door, ikVolledig)).length

  const open = useMemo(() => {
    const lopend = zichtbaar.filter((o) => !['afgerond', 'stopgezet'].includes(kolomVan(o.status)))
    const gewonnen = zichtbaar.filter((o) => kolomVan(o.status) === 'afgerond')
    return { aantal: lopend.length, waarde: lopend.reduce((t, o) => t + (o.waarde ?? 0), 0), gewonnen: gewonnen.reduce((t, o) => t + (o.waarde ?? 0), 0) }
  }, [zichtbaar])
  // Enkel de verantwoordelijke is verplicht (2 dec 2026); dienst en btw mogen leeg blijven.
  const onvolledig = rijen.filter((o) => kolomVan(o.status) !== 'stopgezet' && !projectVerantwoordelijke(o.verantwoordelijke)).length

  /** Status zetten: meteen tonen, bij een fout terugdraaien. Daarna stil herladen (tijdlijn, facturatie, automatische stappen). */
  const zetStatus = useCallback(async (o: KaartOpdracht, status: OpdrachtStatus, extra: VerplaatsExtra = {}): Promise<boolean> => {
    const vorige = rijen
    setRijen((p) => p.map((x) => (x.id === o.id ? {
      ...x, status, kolom: kolomVan(status), status_bron: 'handmatig', status_gewijzigd_op: new Date().toISOString(),
      ...(extra.offerte_via !== undefined ? { offerte_via: extra.offerte_via } : {}),
      ...(extra.offerte_op !== undefined ? { offerte_op: extra.offerte_op } : {}),
      ...(extra.stop_reden !== undefined ? { stop_reden: extra.stop_reden } : {}),
    } : x)))
    try {
      const body: Record<string, unknown> = { id: o.id, status }
      for (const [k, v] of Object.entries(extra)) if (v !== undefined) body[k] = v
      const res = await fetch('/api/admin/opdrachten', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await res.json()
      // De kaart staat er wel, enkel de notitie niet: het bord volgt, en het venster blijft open met wat je typte.
      if (!res.ok && j.bijgewerkt) void laad({ stil: true })
      if (!res.ok) throw new Error(j.error)
      void laad({ stil: true })
      return true
    } catch (e) {
      setRijen(vorige)
      toast.error(e instanceof Error ? e.message : 'Verplaatsen mislukt')
      return false
    }
  }, [rijen, laad])

  const verplaats = useCallback((o: KaartOpdracht, doel: KolomKey) => {
    if (kolomVan(o.status) === doel) return
    const soort = vraagBijVerplaatsen(o, doel)
    if (soort) setVraag({ id: o.id, soort, doel })
    else void zetStatus(o, statusVoorKolom(o.status, doel)).then((ok) => { if (ok) toast.success(`Naar ${kolomInfo(doel).label}`) })
  }, [zetStatus])

  const verwijder = async (o: KaartOpdracht) => {
    if (!(await zekerWeten(`Kaart "${o.titel}" verwijderen?\n\nDe notities van de kaart gaan mee weg. Bestanden en links van het voorstel en wie ons aanraadde ook, tenzij ze met het contract of de offerte mee verhuizen naar een andere kaart van deze klant. Taken in de agenda, mails, meetings, offertes en contracten blijven bestaan.\nGaat het project gewoon niet door? Zet de kaart dan op Verloren, zo blijft ze terugvindbaar.`))) return
    try {
      const res = await fetch(`/api/admin/opdrachten?id=${o.id}`, { method: 'DELETE' })
      const j = await res.json().catch(() => ({})); if (!res.ok) throw new Error(j.error || 'Verwijderen mislukt')
      setRijen((p) => p.filter((x) => x.id !== o.id))
      setVenster(null)
      toast.success(j.naar ? `Verwijderd. Wat eraan hing staat nu op "${j.naar.titel}".` : 'Kaart verwijderd.')
      // Een andere kaart kan het contract of de offerte overgenomen hebben.
      if (j.naar) void laad({ stil: true })
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Verwijderen mislukt', { duration: 9000 }) }
  }

  const vensterKaart = venster?.id ? rijen.find((r) => r.id === venster.id) ?? null : null
  const vraagKaart = vraag ? rijen.find((r) => r.id === vraag.id) ?? null : null
  const chip = (actief: boolean) => `text-xs font-medium px-2.5 py-1 rounded-lg border transition-colors whitespace-nowrap ${actief ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50'}`
  const kiezer = 'text-[13px] border border-gray-200 rounded-lg px-2.5 py-1.5 bg-white text-gray-700'
  const filtersActief = !!(q || dienst || klantFilter || (bedrijf && !bedrijfVast) || waardeSchijf !== 'alle' || periodeSoort !== 'alles')
  const personen = namen.filter((n) => n !== 'Gezamenlijke lead')
  const zonderWie = rijen.filter((o) => kolomVan(o.status) !== 'stopgezet' && !projectVerantwoordelijke(o.verantwoordelijke)).length
  // De minder gebruikte filters (periode, klant, bedrijf, waarde, dienst) zitten achter één knop.
  const extraActief = [dienst, klantFilter, bedrijfVast ? '' : bedrijf, waardeSchijf !== 'alle' ? 'w' : '', periodeSoort !== 'alles' ? 'p' : ''].filter(Boolean).length
  const [meerFilters, setMeerFilters] = useState(false)
  const toonMeer = meerFilters || extraActief > 0
  // Eigen weergaven: alle filters samen onder een naam. Maand, kwartaal en jaar tellen enkel als je ze koos.
  const nu = vandaagAlsDatum()
  const standaardFilters = { q: '', wie: standaardWie, dienst: '', periodeSoort: 'alles', jaar: nu.getFullYear(), maand: nu.getMonth() + 1, kwartaal: Math.floor(nu.getMonth() / 3) + 1, klantFilter: '', bedrijf: startBedrijf as string, mijnVoorstellen: false, waardeSchijf: 'alle' }
  const filtersNu: typeof standaardFilters = {
    q, wie: wieKeuze, dienst, periodeSoort, klantFilter, bedrijf: bedrijfVast ? startBedrijf : bedrijf, mijnVoorstellen, waardeSchijf,
    jaar: periodeSoort === 'alles' ? standaardFilters.jaar : jaar,
    maand: periodeSoort === 'maand' ? maand : standaardFilters.maand,
    kwartaal: periodeSoort === 'kwartaal' ? kwartaal : standaardFilters.kwartaal,
  }
  const zetFilters = (f: typeof standaardFilters) => {
    setQ(f.q); setWie(f.wie); setDienst(f.dienst as typeof dienst); setPeriodeSoort(f.periodeSoort as Periode['soort']); setJaar(f.jaar); setMaand(f.maand)
    setKwartaal(f.kwartaal as typeof kwartaal); setKlantFilter(f.klantFilter); setMijnVoorstellen(f.mijnVoorstellen); setWaardeSchijf(f.waardeSchijf)
    setBedrijf(bedrijfVast ? startBedrijf : (f.bedrijf as Bedrijf | ''))
  }
  useTerugFilters('pipeline', filtersNu, standaardFilters, zetFilters)
  const wisFilters = () => { setQ(''); setDienst(''); setKlantFilter(''); setBedrijf(bedrijfVast ? startBedrijf : ''); setWaardeSchijf('alle'); setPeriodeSoort('alles') }

  // Het bord kwam nog nooit binnen: dan staat dat er, geen leeg bord met € 0.
  const nietGeladen = mislukt && !laden && rijen.length === 0

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight flex items-center gap-2"><KanbanSquare className="h-5 w-5 text-gray-500" />Pipeline</h1>
          <p className="text-sm text-gray-500 mt-0.5">
            Leads en projecten in één overzicht.{!nietGeladen && <> {open.aantal} lopend{!zonderBedragen && <> · {formatEuro(open.waarde)} open{open.gewonnen ? ` · ${formatEuro(open.gewonnen)} afgerond` : ''} (excl. btw)</>}</>}
          </p>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          {/* Instellingen per bedrijf (lijsten, meldingen, herinneringsmail) horen bij de zaakvoerders en Verkoop, niet bij wie aan één bedrijf vastzit. */}
          {!bedrijfVast && mag('sales') && <button type="button" onClick={() => setInstellingen(true)} className="btn-secondary text-sm" title="Lijsten, meldingen en herinneringsmail per bedrijf"><Settings2 className="h-4 w-4" /><span className="hidden sm:inline">Instellingen</span></button>}
          <div className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5" role="group" aria-label="Weergave">
            <button type="button" onClick={() => kiesWeergave('bord')} aria-pressed={weergave === 'bord'} className={`text-xs font-medium px-2.5 py-1.5 rounded-md flex items-center gap-1 ${weergave === 'bord' ? 'm-pil' : 'text-gray-600'}`}><LayoutGrid className="h-3.5 w-3.5" />Bord</button>
            <button type="button" onClick={() => kiesWeergave('lijst')} aria-pressed={weergave === 'lijst'} className={`text-xs font-medium px-2.5 py-1.5 rounded-md flex items-center gap-1 ${weergave === 'lijst' ? 'm-pil' : 'text-gray-600'}`}><List className="h-3.5 w-3.5" />Lijst</button>
          </div>
          <button type="button" onClick={() => setVenster({ id: null, kolom: 'potentieel' })} className="btn-primary text-sm"><Plus className="h-4 w-4" />Nieuw project</button>
        </div>
      </div>

      {/* Potentiële nieuwe opdrachten uit de mail (zelfde blok als op het Command Center): bevestigen = een kaart in Afspraak. */}
      <MailProjecten opPipeline onKaart={() => laad({ stil: true })} />

      {hint && <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">{hint}</p>}

      {onvolledig > 0 && !laden && !bannerWeg && (
        <div className="flex items-center justify-between gap-3 flex-wrap rounded-lg border border-gray-200 bg-white px-3 py-2">
          <p className="text-[13px] text-gray-700"><b>{onvolledig}</b> kaart{onvolledig === 1 ? '' : 'en'} zonder verantwoordelijke.</p>
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => setAanvullen(true)} className="btn-secondary text-xs"><Sparkles className="h-3.5 w-3.5" />Aanvullen</button>
            <button type="button" onClick={() => { setBannerWeg(true); try { sessionStorage.setItem('ngm-opdrachten-aanvullen-weg', '1') } catch { /* niet erg */ } }}
              className="h-8 w-8 rounded-lg flex items-center justify-center text-gray-400 hover:bg-gray-100 hover:text-black" aria-label="Melding verbergen" title="Verbergen"><X className="h-4 w-4" /></button>
          </div>
        </div>
      )}

      {/* Filters: zoeken, periode, klant, bedrijf, waarde, verantwoordelijke en dienst. */}
      <div className="space-y-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="relative flex-1 min-w-[12rem] sm:flex-none">
            <Search className="h-4 w-4 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input {...zoekVeld()} className="input-base !py-1.5 pl-8 sm:w-64 text-[13px]" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Zoek op klant, project, notitie…" aria-label="Zoeken" />
          </div>
          <button type="button" onClick={() => setMeerFilters((x) => !x)} aria-expanded={toonMeer}
            className={`h-10 px-4 rounded-xl border text-sm font-semibold inline-flex items-center gap-2 transition-colors ${toonMeer ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-900 border-gray-300 hover:border-gray-900'}`}>
            <SlidersHorizontal className="h-4 w-4" />Filters{extraActief > 0 && <span className={`min-w-[20px] h-[20px] px-1 rounded-full text-[11px] font-bold inline-flex items-center justify-center ${toonMeer ? 'bg-white text-gray-900' : 'bg-gray-900 text-white'}`}>{extraActief}</span>}
          </button>
          {filtersActief && (
            <button type="button" onClick={() => { wisFilters(); setMeerFilters(false) }} className="text-xs text-gray-600 hover:text-black inline-flex items-center gap-1 px-1"><X className="h-3.5 w-3.5" />Wissen</button>
          )}
          {/* Weergave Media of Solutions: standaard enkel dat bedrijf, met één klik alle bedrijven (2 dec 2026). */}
          {startBedrijf && !bedrijfVast && (
            <span className="inline-flex items-center gap-2 rounded-full border border-gray-200 bg-white px-3 py-1 text-xs">
              <span className="text-gray-700">{bedrijf === startBedrijf ? `Enkel ${BEDRIJVEN.find((b) => b.key === startBedrijf)?.label ?? startBedrijf}` : 'Alle bedrijven'}</span>
              <button type="button" onClick={() => setBedrijf(bedrijf === startBedrijf ? '' : startBedrijf)} className="font-semibold underline underline-offset-2 text-gray-900">
                {bedrijf === startBedrijf ? 'Alle bedrijven tonen' : `Enkel ${BEDRIJVEN.find((b) => b.key === startBedrijf)?.label ?? startBedrijf}`}
              </button>
            </span>
          )}
          {!nietGeladen && <span className="text-xs text-gray-500 ml-auto">{zichtbaar.length} van {rijen.length}</span>}
        </div>
        {/* Wiens kaarten: standaard die van wie ingelogd is; Iedereen toont alles. */}
        <div className="flex items-center gap-1.5 flex-wrap" role="radiogroup" aria-label="Verantwoordelijke">
          <button type="button" role="radio" aria-checked={wie === ''} onClick={() => setWie('')}
            className={`inline-flex items-center gap-1.5 rounded-full border pl-2 pr-3 py-1 text-sm transition-colors ${wie === '' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-200 text-gray-700 hover:border-gray-400'}`}>
            <Users className="h-4 w-4" />Iedereen
          </button>
          {personen.map((n) => <PersoonKnop key={n} naam={n} aan={wie === n} onClick={() => setWie(wie === n ? '' : n)} />)}
          {(aantalMijnVoorstellen > 0 || mijnVoorstellen) && (
            <button type="button" aria-pressed={mijnVoorstellen} onClick={() => setMijnVoorstellen((m) => !m)}
              className={`rounded-full border px-3 py-1 text-sm transition-colors ${mijnVoorstellen ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-200 text-gray-700 hover:border-gray-400'}`}>
              Mijn voorstellen ({aantalMijnVoorstellen})
            </button>
          )}
          {zonderWie > 0 && (
            <button type="button" role="radio" aria-checked={wie === '-'} onClick={() => setWie(wie === '-' ? '' : '-')}
              className={`rounded-full border px-3 py-1 text-sm transition-colors ${wie === '-' ? 'bg-amber-600 text-white border-amber-600' : 'bg-white border-amber-200 text-amber-800 hover:border-amber-400'}`}>
              Zonder verantwoordelijke ({zonderWie})
            </button>
          )}
          <EigenWeergaven lijst="pipeline" stand={filtersNu} standaard={standaardFilters} zet={zetFilters} />
        </div>
        {toonMeer && (
        <div className="flex items-center gap-1.5 flex-wrap">
          <select className={kiezer} value={periodeSoort} onChange={(e) => setPeriodeSoort(e.target.value as Periode['soort'])} aria-label="Periode">
            <option value="alles">Alle periodes</option>
            <option value="maand">Maand</option>
            <option value="kwartaal">Kwartaal</option>
            <option value="jaar">Jaar</option>
          </select>
          {periodeSoort === 'maand' && (
            <select className={kiezer} value={maand} onChange={(e) => setMaand(Number(e.target.value))} aria-label="Maand">
              {MAANDEN.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </select>
          )}
          {periodeSoort === 'kwartaal' && (
            <select className={kiezer} value={kwartaal} onChange={(e) => setKwartaal(Number(e.target.value) as 1 | 2 | 3 | 4)} aria-label="Kwartaal">
              {[1, 2, 3, 4].map((k) => <option key={k} value={k}>Q{k}</option>)}
            </select>
          )}
          {periodeSoort !== 'alles' && (
            <select className={kiezer} value={jaar} onChange={(e) => setJaar(Number(e.target.value))} aria-label="Jaar">
              {jaren.map((j) => <option key={j} value={j}>{j}</option>)}
            </select>
          )}
          <select className={`${kiezer} max-w-[12rem]`} value={klantFilter} onChange={(e) => setKlantFilter(e.target.value)} aria-label="Klant">
            <option value="">Alle klanten</option>
            {klantNamen.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
          {!bedrijfVast && (
          <select className={kiezer} value={bedrijf} onChange={(e) => setBedrijf(e.target.value as Bedrijf | '')} aria-label="Bedrijf">
            <option value="">Alle bedrijven</option>
            {BEDRIJVEN.map((b) => <option key={b.key} value={b.key}>{b.label}</option>)}
          </select>
          )}
          <select className={kiezer} value={waardeSchijf} onChange={(e) => setWaardeSchijf(e.target.value)} aria-label="Waarde">
            {WAARDE_SCHIJVEN.map((w) => <option key={w.key} value={w.key}>{w.label}</option>)}
          </select>
        </div>
        )}
        {toonMeer && (
        <div className="flex items-center gap-1 overflow-x-auto pb-1 -mx-4 px-4 sm:mx-0 sm:px-0">
          <button type="button" onClick={() => setDienst('')} className={chip(!dienst)}>Alle diensten</button>
          {DIENSTEN.map((d) => (
            <button key={d.key} type="button" onClick={() => setDienst(dienst === d.key ? '' : (d.key as DienstKey))} className={`${chip(dienst === d.key)} inline-flex items-center gap-1.5`}>
              <span className="h-2 w-2 rounded-full ring-1 ring-black/10" style={{ background: d.rand }} />{d.label}
            </button>
          ))}
          <button type="button" onClick={() => setDienst(dienst === 'geen' ? '' : 'geen')} className={chip(dienst === 'geen')}>Zonder dienst</button>
        </div>
        )}
      </div>

      {laden && rijen.length === 0 ? (
        <div className="py-16 text-center text-gray-400"><Loader2 className="h-5 w-5 animate-spin mx-auto" /></div>
      ) : nietGeladen ? (
        <LaadFout opnieuw={() => laad()} />
      ) : weergave === 'bord' ? (
        <KanbanBord kaarten={zichtbaar} laden={laden} zonderBedragen={zonderBedragen} opvolging={opvolging} onVernieuw={() => laad({ stil: true })}
          onOpen={(o) => setVenster({ id: o.id, kolom: kolomVan(o.status) })}
          onVerplaats={verplaats}
          onVerwijder={verwijder}
          onNieuw={(k) => setVenster({ id: null, kolom: k })} />
      ) : (
        <Lijst kaarten={zichtbaar} zonderBedragen={zonderBedragen} onOpen={(o) => setVenster({ id: o.id, kolom: kolomVan(o.status) })} />
      )}

      {venster && (venster.id === null || vensterKaart) && (
        <OpdrachtVenster
          key={venster.id ?? `nieuw-${venster.kolom}`}
          o={vensterKaart}
          nieuwKolom={venster.kolom}
          standaardMerk={startBedrijf}
          klanten={klanten} contracten={contracten} facturen={facturen} namen={namen} ik={ik}
          onClose={() => setVenster(null)}
          onOpgeslagen={(id) => { setVenster((v) => (v ? { ...v, id } : v)); void laad({ stil: true }) }}
          onVerplaats={verplaats}
          onStap={(o, s) => void zetStatus(o, s)}
          onVerwijder={verwijder}
          onVernieuw={() => void laad({ stil: true })}
          onKlantNieuw={(k) => setKlanten((p) => [...p, k].sort((a, b) => a.naam.localeCompare(b.naam, 'nl')))}
        />
      )}

      {vraag && vraagKaart && (
        <VerplaatsDialoog o={vraagKaart} soort={vraag.soort} doel={vraag.doel} contracten={contracten}
          onClose={() => setVraag(null)}
          onBevestig={async (status, extra) => {
            const ok = await zetStatus(vraagKaart, status, extra)
            if (ok) toast.success(`Naar ${kolomInfo(kolomVan(status)).label}`)
            return ok
          }} />
      )}

      <div className="flex justify-end gap-4">
        <a href="/admin/opdrachten/verkoop" className="text-xs text-gray-500 hover:text-gray-900 underline">Verkoopcijfers</a>
      </div>

      {archief && (
        <div className="text-right">
          <a href="/api/admin/opdrachten/pipeline-archief" className="text-xs text-gray-400 hover:text-gray-700 inline-flex items-center gap-1" title={archief.op ? `Bewaard op ${new Date(archief.op).toLocaleDateString('nl-BE', { timeZone: 'Europe/Brussels' })}` : undefined}>
            <FileSpreadsheet className="h-3.5 w-3.5" />Oude pipeline (Excel)
          </a>
        </div>
      )}

      {instellingen && <ReminderSettings onClose={() => setInstellingen(false)} onMetaLeads={() => { setInstellingen(false); setMetaLeads(true) }} />}
      {metaLeads && <MetaLeadsVenster onClose={() => setMetaLeads(false)} />}
      {aanvullen && <AanvullenDialoog kaarten={rijen.filter((o) => kolomVan(o.status) !== 'stopgezet')} onClose={() => setAanvullen(false)} onKlaar={() => { setAanvullen(false); void laad({ stil: true }) }} />}
    </div>
  )
}

/** Compacte lijst, per fase gegroepeerd. Zelfde kaartvenster als het bord. */
function Lijst({ kaarten, onOpen, zonderBedragen = false }: { kaarten: KaartOpdracht[]; onOpen: (o: KaartOpdracht) => void; zonderBedragen?: boolean }) {
  if (!kaarten.length) return <div className="card-base text-center py-12 text-sm text-gray-500">Niets gevonden met deze filters.</div>
  return (
    <div className="space-y-5">
      {KOLOMMEN.map((kol) => {
        const lijst = kaarten.filter((o) => kolomVan(o.status) === kol.key)
        if (!lijst.length) return null
        return (
          <section key={kol.key}>
            <div className="flex items-center gap-2 mb-2">
              <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${kol.label_kleur}`}>{kol.label}</span>
              <span className="text-xs text-gray-500">{lijst.length}{!zonderBedragen && <> · {formatEuro(lijst.reduce((t, o) => t + (o.waarde ?? 0), 0))}</>}</span>
            </div>
            <ul className="space-y-1.5">
              {lijst.map((o) => {
                const kleur = kaartKleur(o.diensten)
                return (
                  <li key={o.id}>
                    <button type="button" data-kaart={o.id} onClick={(e) => { onthoudKaart(e.currentTarget); onOpen(o) }} className="w-full text-left card-base p-3 flex items-center gap-3 hover:shadow-md transition-shadow">
                      <span className="h-10 w-2 rounded-full shrink-0 border" style={{ background: kleur.achtergrond, borderColor: kleur.rand }} />
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold text-sm truncate">{projectNaam(o.klant_naam, o.diensten, o.titel)}</span>
                        {o.titel && o.klant_naam && o.diensten.length > 0 && <span className="block text-xs text-gray-600 truncate">{o.titel}</span>}
                      </span>
                      <span className="hidden md:block text-xs text-gray-500 shrink-0 w-28 truncate">{projectVerantwoordelijke(o.verantwoordelijke) ?? <span className="text-amber-700">Geen verantwoordelijke</span>}</span>
                      <span className="hidden sm:block text-xs text-gray-500 shrink-0">{stapLabel(o.status)}</span>
                      <span className="text-right shrink-0">
                        <span className="block text-sm font-semibold tabular-nums">{o.waarde !== null && o.waarde !== undefined ? formatEuro(o.waarde) : '—'}</span>
                        {!!o.facturatie?.gefactureerd && <span className="block text-[11px] text-gray-500 tabular-nums">gefactureerd {formatEuro(o.facturatie.gefactureerd)}</span>}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

/** Maak ik dit voorstel? Op volledige naam, anders op voornaam. */
function voorstelVanMij(door: string, ik: string | null): boolean {
  if (!ik) return false
  const a = door.trim().toLowerCase(), b = ik.trim().toLowerCase()
  return a === b || a.split(/\s+/)[0] === b.split(/\s+/)[0]
}
