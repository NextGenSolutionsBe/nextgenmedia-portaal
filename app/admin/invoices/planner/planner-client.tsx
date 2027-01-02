'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ChevronLeft, ChevronRight, CalendarDays, CalendarRange, CalendarClock, List, Loader2, X, ArrowUpDown, Eye, AlertTriangle, Filter, Search, StickyNote, Plus, Play, ChevronDown, Wallet, Send, CheckCircle2, Repeat, Trash2, Target, Car, Clock } from 'lucide-react'
import {
  vandaagBrussel, isDatum, ymVan, plusDagen, maandStart, maandEind, maandRooster, roosterBereik, weekBereik, shiftYM,
  maandNaam, datumKort, datumLang, DAGEN_KORT, euro, euro2, kort, pasFiltersToe, dagTotalen, sorteer, filtersActief,
  LEEG_FILTERS, PLANNER_STATUSSEN, STATUS_INFO, isMaandloos, FASEN, FASE_INFO, faseKpi, resultaat, maandKpi,
  TABS, tabVan, inTab, sorteerWerklijst, tabTellingen, rondeItems, maandOverzicht, omzetMeter, maandPerBedrijf, urenTekst, teltNiet,
  type Moment, type Filters, type Sortering, type Tab,
} from '@/lib/facturatie/planner-model'
import { PlannerDetail, DagPaneel, StatusBadge, type Actie } from './planner-detail'
import { FactuurEditor } from '../factuur-editor'
import { FacturatieItemWizard } from '../item-wizard'
import { ItemDetail } from '../item-detail'
import { Facturatieronde } from '../facturatieronde'
import { VerwijderDialoog, type VerwijderBereik } from '../verwijder-dialoog'
import { KilometerVenster } from '../kilometer-venster'
import { ExportKnop } from '@/components/admin/export-knop'
import { facturenWerkmap, type FactuurExportRij } from '@/lib/excel/rapporten/facturen'
import { zoekVeld } from '@/lib/zoekveld'
import { EigenWeergaven, useTerugFilters } from '@/components/admin/eigen-weergaven'
import { MaanddoelPerBedrijf, useMaanddoelen } from './maanddoel-bedrijf'
import { pastBijFilter, BEDRIJF_FILTERS, type BedrijfFilter } from '@/lib/bedrijven/model'
import { haalJson, uitGeheugen } from '@/lib/snel-laden'
import { naVerplaatsen } from '@/lib/facturatie/verplaatsen'
import { vindDubbels, kandidaatVan } from '@/lib/facturatie/dubbels'
import { useGeenDubbel, DubbelBadge, type DubbelRegel } from '../dubbel'
import { DatumMenu } from '../datum-snel'
import { SamenvoegBalk, SamenvoegVenster } from './samenvoegen'
import { PeppolTellerKaart } from './peppol-teller'
import { DatumInvoer } from '@/components/ui/datum-invoer'
import { vloei } from '@/lib/beweging'
import { DoelBalk } from '@/components/ui/streepjes'
import { RolCijfer } from '@/components/ui/rol-cijfer'

/**
 * Facturen = interne facturatieplanner en communicatietool. Het team geeft aan
 * wat er gefactureerd moet worden; Bram neemt het ’s avonds factuur per factuur
 * over in het externe systeem en markeert het als gefactureerd.
 *
 * Daarom opent dit scherm op “Te factureren” (achterstallig bovenaan), met
 * bovenaan enkel aantal + totaal. Kosten, winst en marges staan in
 * een secundair blok; de kalender blijft beschikbaar als tweede weergave.
 */

type Data = { momenten: Moment[]; klanten: { id: string; company_name: string }[]; vandaag: string; verantwoordelijke: string }
type Weergave = 'maand' | 'week' | 'lijst'
const MAX_DAGEN = 1200
const sel = 'rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-xs'
type WizardStaat = { invoiceId: string } | { recurringMaand: { recurring_id: string; maand: string; momentId: string } } | { datum: string } | null

const CreditLabel = ({ tekst }: { tekst: string }) => <span className="ml-1.5 inline-flex rounded-full bg-gray-100 text-gray-700 px-1.5 py-0.5 text-[10.5px] font-semibold align-middle">{tekst}</span>

export function PlannerClient({ startWeergave, startDatum, startFactuur = null, startBedrijf = 'alles' }: { startCategorie?: string | null; startWeergave: string | null; startDatum: string | null; startFactuur?: string | null; startBedrijf?: BedrijfFilter }) {
  // Weergave Alles / Media / Solutions uit de zijbalk; hier even op Alles te zetten.
  const [bedrijf, setBedrijf] = useState<BedrijfFilter>(startBedrijf)
  const [vandaag] = useState(() => vandaagBrussel())
  const [weergave, setWeergave] = useState<Weergave>(startWeergave === 'maand' || startWeergave === 'week' ? startWeergave : 'lijst')
  const [tab, setTab] = useState<Tab>(isDatum(startDatum) || startFactuur ? 'alles' : 'te_factureren')
  const [anker, setAnker] = useState<string>(isDatum(startDatum) ? startDatum : vandaag)
  const [filters, setFilters] = useState<Filters>(LEEG_FILTERS)
  const [sortering, setSortering] = useState<Sortering | null>(null)
  // Eigen weergaven: alle filters samen onder een naam; de maand hoort er niet bij, die kies je zelf.
  const standaardFilters = { bedrijf: startBedrijf as string, weergave: 'lijst' as string, tab: 'te_factureren' as string, ...LEEG_FILTERS }
  const filtersNu: typeof standaardFilters = { bedrijf, weergave, tab, ...filters }
  const zetFilters = ({ bedrijf: b, weergave: w, tab: t, ...f }: typeof standaardFilters) => { setBedrijf(b as BedrijfFilter); setWeergave(w as Weergave); setTab(t as Tab); setSortering(null); setFilters(f) }
  useTerugFilters('facturen', filtersNu, standaardFilters, zetFilters)
  const [data, setData] = useState<Data | null>(null)
  const [laden, setLaden] = useState(false)
  const [fout, setFout] = useState<string | null>(null)
  const [geselecteerd, setGeselecteerd] = useState<string | null>(null)
  const [dag, setDag] = useState<string | null>(null)
  const [bezig, setBezig] = useState(false)
  const [toonFilters, setToonFilters] = useState(false)
  const [toonDetails, setToonDetails] = useState(false)
  const [wizard, setWizard] = useState<WizardStaat>(null)
  const [geavanceerd, setGeavanceerd] = useState<string | null>(null)
  const [ronde, setRonde] = useState<Moment[] | null>(null)
  const [teVerwijderen, setTeVerwijderen] = useState<Moment | null>(null)
  // Kilometervergoeding op een factuur in Te factureren (autootje per regel).
  const [kmVoor, setKmVoor] = useState<Moment | null>(null)
  const kanKm = (m: Moment) => (m.bron === 'invoice' || m.bron === 'recurring') && tabVan(m) === 'te_factureren' && !m.creditVan
  // Datum snel aanpassen in de lijst: enkel wat nog te factureren is (een verkeerde datum van een gefactureerd item zet je recht in het item zelf).
  const kanDatum = (m: Moment) => (m.bron === 'invoice' || m.bron === 'recurring') && m.acties.kanVerplaatsen && tabVan(m) === 'te_factureren' && !m.creditVan
  // Samenvoegen: facturen in Te factureren aanvinken en samen op één factuur zetten (ook over contracten heen).
  const kanKiezen = (m: Moment) => m.bron === 'invoice' && !!m.invoice_id && tabVan(m) === 'te_factureren' && !m.creditVan
  const [gekozenIds, setGekozenIds] = useState<string[]>([])
  const [samenvoegen, setSamenvoegen] = useState(false)
  const kies = (m: Moment, aan: boolean) => setGekozenIds((l) => (aan ? (l.includes(m.id) ? l : [...l, m.id]) : l.filter((x) => x !== m.id)))
  const cache = useRef(new Map<string, Data>())
  const [versie, setVersie] = useState(0)
  // Mogelijke dubbels: "Geen dubbel" onthouden, en de lijst desgewenst enkel daarop.
  const geenDubbel = useGeenDubbel()
  const [enkelDubbels, setEnkelDubbels] = useState(false)
  const startGeopend = useRef(false)

  // ── Welke periode laden? Ruim genoeg dat achterstallige items uit vorige
  //    maanden en wat later gepland is altijd in “Te factureren” staan. ──
  const ym = ymVan(anker)
  const zicht = weergave === 'week' ? weekBereik(anker) : roosterBereik(ym)
  const bereik = useMemo(() => {
    // Ruim: een jaar terug en twee jaar vooruit, zodat een factuur die ver vooruit gepland is nooit "verdwijnt".
    const van = [zicht.van, plusDagen(vandaag, -400), filters.van || zicht.van].sort()[0]
    let tot = [zicht.tot, plusDagen(vandaag, 760), filters.tot || zicht.tot].sort().slice(-1)[0]
    if ((Date.parse(tot) - Date.parse(van)) / 86_400_000 > MAX_DAGEN) tot = plusDagen(van, MAX_DAGEN)
    return { van, tot }
  }, [zicht.van, zicht.tot, vandaag, filters.van, filters.tot])
  const sleutel = `${bereik.van}|${bereik.tot}`
  const sleutelRef = useRef(sleutel)
  sleutelRef.current = sleutel

  const laad = useCallback(async (key: string, van: string, tot: string) => {
    const bekend = cache.current.get(key)
    if (bekend) { setData(bekend); return }
    const url = `/api/admin/invoices/planner?van=${van}&tot=${tot}`
    // Snel laden: meteen tonen wat dit tabblad de vorige keer zag (nooit iets van vóór een wijziging), dan verversen.
    const eerder = uitGeheugen<Data>(url)
    if (eerder) setData(eerder); else setLaden(true)
    setFout(null)
    try {
      const { ok, data: j } = await haalJson<Data & { error?: string }>(url)
      if (!ok) throw new Error(j.error || 'Laden mislukt')
      cache.current.set(key, j as Data); setData(j as Data)
    } catch (e) { setFout(e instanceof Error ? e.message : 'Laden mislukt') } finally { setLaden(false) }
  }, [])
  useEffect(() => { laad(sleutel, bereik.van, bereik.tot) }, [sleutel, bereik.van, bereik.tot, laad, versie])
  const ververs = useCallback(() => { cache.current.clear(); setVersie((v) => v + 1) }, [])

  // ── Afgeleide gegevens ──
  // De omzetmeter en het doel per bedrijf rekenen altijd met alles; lijsten en cijfers volgen de weergave.
  const alleBedrijven = useMemo(() => data?.momenten ?? [], [data])
  const alle = useMemo(() => alleBedrijven.filter((m) => pastBijFilter(bedrijf, m.bedrijf)), [alleBedrijven, bedrijf])
  const gefilterd = useMemo(() => pasFiltersToe(alle, { ...filters, toonGeannuleerd: true, fase: '', categorie: null }, vandaag), [alle, filters, vandaag])
  const open = useMemo(() => gefilterd.filter((m) => tabVan(m) === 'te_factureren'), [gefilterd])
  // Achterstallig blijft in zijn eigen geplande maand; hier enkel een wegwijzer naar eerdere maanden.
  const eerderAchterstallig = open.filter((m) => m.status === 'achterstallig' && ymVan(m.datum) < ym).sort((a, b) => a.datum.localeCompare(b.datum))
  const vandaagTe = rondeItems(gefilterd, vandaag)
  // Alle tabbladen tonen de geselecteerde maand, op geplande facturatiedatum.
  const maandBereik = weergave === 'week' ? zicht : { van: maandStart(ym), tot: maandEind(ym) }
  const maandBasis = useMemo(() => gefilterd.filter((m) => m.datum >= maandBereik.van && m.datum <= maandBereik.tot), [gefilterd, maandBereik.van, maandBereik.tot])
  // "Alle nog te versturen" kijkt over alle maanden heen.
  const tabBasis = isMaandloos(tab) ? gefilterd : maandBasis
  const tellingen = useMemo(() => ({ ...tabTellingen(maandBasis), open_alle: gefilterd.filter((m) => tabVan(m) === 'te_factureren').length }), [maandBasis, gefilterd])
  // Mogelijke dubbels over alles wat geladen is (alle bedrijven), enkel een waarschuwing.
  const perId = useMemo(() => new Map(alleBedrijven.map((m) => [m.id, m])), [alleBedrijven])
  const kandidaten = useMemo(() => alleBedrijven.filter((m) => m.bron === 'invoice' || m.bron === 'recurring').map(kandidaatVan), [alleBedrijven])
  const dubbels = useMemo(() => vindDubbels(kandidaten, geenDubbel.paren), [kandidaten, geenDubbel.paren])
  const dubbelRegels = useCallback((id: string): DubbelRegel[] => (dubbels.get(id) ?? []).flatMap((match) => {
    const a = perId.get(match.met)
    return a ? [{ match, ander: { klant: a.klant, datum: a.datum, bedrag_excl: a.bedrag_excl, titel: a.project, omschrijving: a.omschrijving, invoice_id: a.invoice_id } }] : []
  }), [dubbels, perId])
  const inTabLijst = useMemo(() => {
    let l = tabBasis.filter((m) => inTab(m, tab))
    if (!filters.toonGeannuleerd && tab !== 'alles') l = l.filter((m) => m.status !== 'geannuleerd' && m.status !== 'gecrediteerd')
    return l
  }, [tabBasis, tab, filters.toonGeannuleerd])
  const aantalDubbel = useMemo(() => inTabLijst.filter((m) => dubbels.has(m.id)).length, [inTabLijst, dubbels])
  const lijst = useMemo(() => {
    const l = enkelDubbels ? inTabLijst.filter((m) => dubbels.has(m.id)) : inTabLijst
    return sortering ? sorteer(l, sortering) : tab === 'te_factureren' ? sorteerWerklijst(l) : sorteer(l, { veld: 'datum', richting: 'asc' })
  }, [inTabLijst, enkelDubbels, dubbels, tab, sortering])
  const gekozen = useMemo(() => gekozenIds.map((id) => perId.get(id)).filter((m): m is Moment => !!m && kanKiezen(m)), [gekozenIds, perId]) // eslint-disable-line react-hooks/exhaustive-deps
  const vanKlant = useMemo(() => (gekozen.length ? lijst.filter((m) => kanKiezen(m) && m.client_id === gekozen[0].client_id && (m.bedrijf ?? null) === (gekozen[0].bedrijf ?? null) && !gekozenIds.includes(m.id)) : []), [gekozen, lijst, gekozenIds]) // eslint-disable-line react-hooks/exhaustive-deps
  // Uren van projecten per uur die deze maand nog oplopen: het item staat op de laatste dag van die maand,
  // maar hier zie je het bedrag groeien tijdens de maand zelf (13 dec 2026).
  const lopendeUren = useMemo(() => alle.filter((m) => m.uren?.loopt && m.uren.maand === ym && tabVan(m) === 'te_factureren').sort((a, b) => b.bedrag_excl - a.bedrag_excl), [alle, ym])
  // Totaalbalk: exact de zichtbare lijst (met zoeken en filters).
  const zichtbaarOpen = lijst.filter((m) => tabVan(m) === 'te_factureren')
  const zichtbaarOpenTotaal = Math.round(zichtbaarOpen.reduce((s, m) => s + m.bedrag_excl, 0) * 100) / 100
  // Maandoverzicht en omzetmeter: altijd de VOLLEDIGE maand, los van zoeken/filters/tab.
  const overzicht = useMemo(() => maandOverzicht(alle, ym), [alle, ym])
  const doelen = useMaanddoelen()
  const MAAND_DOEL = doelen.doelen.totaal
  const meter = useMemo(() => omzetMeter(alleBedrijven, ym, MAAND_DOEL), [alleBedrijven, ym, MAAND_DOEL])
  const perBedrijf = useMemo(() => maandPerBedrijf(alleBedrijven, ym), [alleBedrijven, ym])
  const lijstTotaal = lijst.filter((m) => m.status !== 'geannuleerd' && m.status !== 'gecrediteerd').reduce((s, m) => s + m.bedrag_excl, 0)
  const perDag = useMemo(() => { const m = new Map<string, Moment[]>(); for (const x of gefilterd.filter((y) => filters.toonGeannuleerd || (y.status !== 'geannuleerd' && y.status !== 'gecrediteerd'))) { const l = m.get(x.datum) ?? []; l.push(x); m.set(x.datum, l) } return m }, [gefilterd, filters.toonGeannuleerd])
  const totalen = useMemo(() => dagTotalen(gefilterd), [gefilterd])
  // Ook buiten de weergave (bv. de dubbel bij het andere bedrijf) blijft een gekozen item open.
  const geselecteerdMoment = geselecteerd ? perId.get(geselecteerd) ?? null : null
  const typen = useMemo(() => [...new Set(alle.map((m) => m.type))].sort(), [alle])
  const verantwoordelijken = useMemo(() => [...new Set(alle.map((m) => m.verantwoordelijke).filter((v): v is string => !!v))].sort(), [alle])
  // Secundair: kosten en winst van de gekozen maand.
  const maandMomenten = useMemo(() => gefilterd.filter((m) => m.datum >= maandBereik.van && m.datum <= maandBereik.tot), [gefilterd, maandBereik.van, maandBereik.tot])
  const fk = useMemo(() => faseKpi(maandMomenten), [maandMomenten])
  const res = useMemo(() => resultaat(maandMomenten), [maandMomenten])
  const kpi = useMemo(() => maandKpi(maandMomenten, ym), [maandMomenten, ym])

  // Na het opslaan: het nieuwe item opzoeken. Valt het buiten de gekozen maand of
  // het tabblad, dan een melding met "Factuur bekijken" (maand + status erbij).
  const naOpslaan = useRef<{ id: string; datum: string | null } | null>(null)
  const opgeslagen = useCallback((id: string | null, datum?: string | null) => {
    if (id) naOpslaan.current = { id, datum: datum ?? null }
    ververs()
  }, [ververs])
  useEffect(() => {
    const p = naOpslaan.current
    if (!p || !data || laden) return
    const m = data.momenten.find((x) => x.invoice_id === p.id)
    if (!m) {
      // Buiten het geladen venster: naar de maand van de factuur springen (laadt die maand).
      if (p.datum && ymVan(p.datum) !== ym) { setAnker(p.datum); return }
      naOpslaan.current = null
      return
    }
    naOpslaan.current = null
    const zichtbaar = (isMaandloos(tab) || ymVan(m.datum) === ym) && inTab(m, tab)
    const label = STATUS_INFO[m.status]?.label ?? m.status
    if (zichtbaar) { setGeselecteerd(null); return }
    toast.success(`Opgeslagen: ${m.klant ?? 'factuur'} staat in ${maandNaam(ymVan(m.datum))} · ${label}.`, {
      duration: 10000,
      action: { label: 'Factuur bekijken', onClick: () => { setAnker(m.datum); setTab(tabVan(m) === 'te_factureren' ? 'te_factureren' : 'alles'); setWeergave('lijst'); setGeselecteerd(m.id) } },
    })
  }, [data, laden, tab, ym])

  // Link vanuit elders (?factuur=…): dat item meteen openen.
  useEffect(() => {
    if (!startFactuur || startGeopend.current || !data) return
    const m = data.momenten.find((x) => x.invoice_id === startFactuur)
    startGeopend.current = true
    if (m) setGeselecteerd(m.id); else setGeavanceerd(startFactuur)
  }, [data, startFactuur])

  // ── Datum aanpassen: meteen in de lijst (zonder alles opnieuw te laden), dan bewaren ──
  // Lukt het bewaren niet, dan komt de oude datum terug. Enkel de datum en wat
  // ervan afhangt verandert (lib/facturatie/verplaatsen.ts).
  const pasMoment = useCallback((id: string, f: (x: Moment) => Moment) => {
    setData((d) => {
      if (!d) return d
      const nd = { ...d, momenten: d.momenten.map((x) => (x.id === id ? f(x) : x)) }
      // Andere periodes in het geheugen kennen de nieuwe datum niet: die laden opnieuw.
      cache.current.clear(); cache.current.set(sleutelRef.current, nd)
      return nd
    })
  }, [])
  const verplaatsSnel = useCallback(async function verplaatsSnel(m: Moment, datum: string, ongedaan = false): Promise<boolean> {
    if (!isDatum(datum) || datum === m.datum) return true
    const terug = { datum: m.datum, maand: m.maand, status: m.status, verwacht_op: m.verwacht_op, acties: m.acties }
    const na = naVerplaatsen(m, datum, vandaag)
    pasMoment(m.id, (x) => naVerplaatsen(x, datum, vandaag))
    try {
      const r = await fetch('/api/admin/invoices/planner', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actie: 'verplaats', id: m.id, datum }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error((j as { error?: string }).error || 'Datum aanpassen mislukt')
      // Onderhoud: de volgende facturen schoven mee. Dan laadt de lijst opnieuw, en het item kan een ander id hebben (zijn maand).
      if ((j as { herladen?: boolean }).herladen) {
        const nu = { ...na, id: String((j as { id?: string }).id ?? na.id) }
        cache.current.clear(); setVersie((v) => v + 1)
        setGeselecteerd((g) => (g === m.id ? nu.id : g))
        toast.success(String((j as { melding?: string }).melding ?? 'Datum aangepast.'), ongedaan ? undefined : { duration: 10000, action: { label: 'Ongedaan maken', onClick: () => { void verplaatsSnel(nu, terug.datum, true) } } })
        return true
      }
      if (ongedaan) toast.success('Datum teruggezet.')
      else toast.success(`${m.klant}: gepland op ${datumLang(datum)}.`, { action: { label: 'Ongedaan maken', onClick: () => { void verplaatsSnel(na, terug.datum, true) } } })
      return true
    } catch (e) {
      pasMoment(m.id, (x) => ({ ...x, ...terug }))
      toast.error(e instanceof Error ? e.message : 'Datum aanpassen mislukt')
      return false
    }
  }, [pasMoment, vandaag])

  // ── Acties vanuit kalender/oude detail (verplaatsen, annuleren …) ──
  const voerUit = useCallback(async (actie: Actie, m: Moment, extra?: { datum?: string }): Promise<boolean> => {
    if (actie === 'verplaats' && extra?.datum && (m.bron === 'invoice' || m.bron === 'recurring')) return verplaatsSnel(m, extra.datum)
    setBezig(true)
    try {
      const r = await fetch('/api/admin/invoices/planner', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actie, id: m.id, datum: extra?.datum }) })
      const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Actie mislukt')
      toast.success(j.melding ?? 'Bijgewerkt.'); ververs(); return true
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Actie mislukt'); return false } finally { setBezig(false) }
  }, [ververs, verplaatsSnel])

  // ── Verwijderen: meteen weg uit lijst, totalen en meter; daarna bewaard ──
  const verwijder = useCallback(async (m: Moment, bereik: VerwijderBereik) => {
    const weg = (x: Moment) => x.id === m.id || (bereik === 'toekomst' && !!m.recurring_id && x.recurring_id === m.recurring_id && x.maand > m.maand && tabVan(x) !== 'gefactureerd')
    setData((d) => (d ? { ...d, momenten: d.momenten.filter((x) => !weg(x)) } : d))
    setTeVerwijderen(null)
    try {
      const r = await fetch('/api/admin/invoices/planner', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actie: 'verwijder', id: m.id, bereik, gezien: m.status }) })
      const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Verwijderen mislukt')
      toast.success(bereik === 'toekomst' ? 'Item en toekomstige herhalingen verwijderd.' : 'Facturatie-item verwijderd.')
      for (const w of (j.waarschuwingen ?? []) as string[]) toast.info(w)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Verwijderen mislukt') }
    finally { cache.current.clear(); setVersie((v) => v + 1) }
  }, [])

  // ── Slepen in de kalender ──
  const [sleepDoel, setSleepDoel] = useState<string | null>(null)
  const sleepbaar = (m: Moment) => m.acties.kanVerplaatsen && m.status !== 'geannuleerd'
  const sleepStart = (e: React.DragEvent, m: Moment) => { if (!sleepbaar(m)) { e.preventDefault(); return } e.dataTransfer.setData('text/plain', m.id); e.dataTransfer.effectAllowed = 'move' }
  const sleepOver = (e: React.DragEvent, d: string) => { e.preventDefault(); if (sleepDoel !== d) setSleepDoel(d) }
  const laatVallen = async (e: React.DragEvent, d: string) => {
    e.preventDefault(); setSleepDoel(null)
    const m = alle.find((x) => x.id === e.dataTransfer.getData('text/plain'))
    if (m && sleepbaar(m) && m.datum !== d) await voerUit('verplaats', m, { datum: d })   // factuur of reeksmaand: meteen, zonder herladen
  }

  const ga = (richting: -1 | 1) => setAnker((a) => (weergave === 'week' ? plusDagen(a, 7 * richting) : `${shiftYM(ymVan(a), richting)}-01`))
  const zet = <K extends keyof Filters>(k: K, v: Filters[K]) => setFilters((f) => ({ ...f, [k]: v }))
  const sorteerOp = (veld: Sortering['veld']) => setSortering((s) => ({ veld, richting: s?.veld === veld && s.richting === 'asc' ? 'desc' : 'asc' }))
  const bekijk = (m: Moment) => setGeselecteerd(m.id)

  const naarExport = (m: Moment): FactuurExportRij => ({
    kind: m.bron === 'recurring' ? 'recurring' : 'eenmalig', sourceId: m.bronId, client_id: m.client_id, service_slug: null,
    description: [m.project ?? m.dienst, m.omschrijving].filter(Boolean).join(' — ') || null,
    amount_excl: m.bedrag_excl, vat_pct: m.btw_pct, amount_incl: m.bedrag_incl,
    status: m.status === 'verstuurd' || m.status === 'betaald' ? 'verstuurd' : m.status === 'geannuleerd' || m.status === 'gecrediteerd' ? 'geannuleerd' : teltNiet(m.status) ? m.status : 'te_versturen',
    billing_date: m.datum, contract_title: m.contract_titel,
  })
  const exportWerkmap = () => {
    const klantNamen = new Map((data?.klanten ?? []).map((k) => [k.id, k.company_name]))
    return facturenWerkmap({
      month: ym, rijen: lijst.map(naarExport), alleRijen: maandMomenten.map(naarExport),
      klantNaam: (id) => (id ? klantNamen.get(id) ?? '—' : '—'),
      filters: filtersActief(filters) ? [{ label: 'Filters', waarde: 'actief' }] : [],
      summary: { omzetExcl: kpi.gepland, openExcl: kpi.teFactureren, doneExcl: kpi.verstuurd, pct: kpi.gepland > 0 ? Math.round((kpi.verstuurd / kpi.gepland) * 100) : 0 },
    })
  }

  const maandNav = (
    <div className="flex items-center gap-1.5">
      <button type="button" onClick={() => ga(-1)} className="rounded-lg border border-gray-200 p-1.5 hover:bg-gray-50" aria-label="Vorige periode"><ChevronLeft className="h-4 w-4" /></button>
      <span className="text-sm font-semibold capitalize min-w-[120px] text-center">{weergave === 'week' ? `week van ${datumKort(zicht.van)}` : maandNaam(ym)}</span>
      <button type="button" onClick={() => ga(1)} className="rounded-lg border border-gray-200 p-1.5 hover:bg-gray-50" aria-label="Volgende periode"><ChevronRight className="h-4 w-4" /></button>
      <button type="button" onClick={() => setAnker(vandaag)} disabled={ym === ymVan(vandaag) && weergave !== 'week'} className="text-xs px-2.5 py-1 rounded-lg border border-gray-200 hover:bg-gray-50 disabled:opacity-40">Nu</button>
    </div>
  )

  // Nog niets gelezen en het lukt niet: geen € 0,00 en geen lege lijst, dat zou niet kloppen.
  if (fout && !data) return (
    <div role="alert" className="card-base text-sm text-red-700 bg-red-50 border-red-100 flex items-center justify-between gap-3 flex-wrap">
      <span>Laden mislukt: {fout}</span>
      <button type="button" onClick={ververs} className="btn-secondary text-xs">Opnieuw proberen</button>
    </div>
  )

  // Nog niets geladen: een laadscherm in dezelfde vorm, nooit € 0 of "geen items" terwijl we het nog niet weten.
  if (!data) return (
    <div className="skelet space-y-4" aria-busy="true" aria-label="Facturen laden">
      <div className="flex gap-3 flex-wrap">
        <div className="card-base flex-1 min-w-[280px] h-[300px] space-y-4"><div className="h-4 w-48 rounded bg-gray-200" /><div className="h-12 w-64 max-w-full rounded-lg bg-gray-200" /><div className="h-7 w-full rounded-md bg-gray-200" /><div className="h-4 w-72 max-w-full rounded bg-gray-100" /></div>
        <div className="flex flex-col gap-2 w-full sm:w-[230px]">{[0, 1, 2].map((k) => <div key={k} className="card-base flex-1 min-h-[72px]"><div className="h-4 w-32 rounded bg-gray-200" /></div>)}</div>
      </div>
      <div className="card-base h-[150px]"><div className="h-9 w-80 max-w-full rounded-xl bg-gray-100" /></div>
      <div className="card-base space-y-4">{[0, 1, 2, 3, 4, 5].map((k) => <div key={k} className="h-9 rounded-lg bg-gray-100" />)}</div>
    </div>
  )

  return (
    <div className="space-y-4">
      {/* ── Bovenaan: het maandelijkse omzetdoel van de geselecteerde maand + acties ── */}
      <div className="flex items-stretch gap-3 flex-wrap">
        <section className="card-base p-4 flex-1 min-w-[280px]" aria-label="Maandelijks omzetdoel">
          {/* Wat telt is wat effectief gefactureerd is: het doel is pas bereikt als die facturen vertrokken zijn. */}
          <div className="flex items-start justify-between gap-2 flex-wrap">
            <h2 className="text-sm font-semibold text-gray-900 inline-flex items-center gap-1.5"><Target className="h-4 w-4" />Omzetdoel <span className="capitalize">{maandNaam(ym)}</span> <span className="text-xs font-normal text-gray-500">excl. btw</span></h2>
            {meter.gefactureerd >= MAAND_DOEL && MAAND_DOEL > 0 && <span className="inline-flex items-center gap-1 rounded-full bg-[#166534] text-white px-2.5 py-0.5 text-[11px] font-semibold"><CheckCircle2 className="h-3 w-3" />Doel bereikt</span>}
          </div>
          <div className="flex items-baseline gap-2 flex-wrap mt-1">
            <span className="groot-cijfer tabular-nums"><RolCijfer tekst={euro2(meter.gefactureerd)} /></span>
            <span className="text-sm text-gray-500 tabular-nums">gefactureerd van {euro(MAAND_DOEL)}</span>
            {MAAND_DOEL > 0 && <span className="text-sm font-semibold tabular-nums">· {Math.round((meter.gefactureerd / MAAND_DOEL) * 100)}%</span>}
          </div>
          <DoelBalk gefactureerd={meter.gefactureerd} open={meter.open} doel={MAAND_DOEL} label={`${euro2(meter.gefactureerd)} gefactureerd en ${euro2(meter.open)} nog te factureren van ${euro(MAAND_DOEL)}`} />
          <p className="mt-2.5 text-[13px] text-gray-600 tabular-nums">
            <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-orange-500" />Nog te factureren deze maand: <b className="text-gray-900"><RolCijfer tekst={euro2(meter.open)} /></b></span>
            {meter.gefactureerd < MAAND_DOEL && (
              <span className="text-gray-500"> · {meter.verwacht >= MAAND_DOEL ? 'als alles vertrokken is, is het doel bereikt' : `ook dan nog ${euro2(MAAND_DOEL - meter.verwacht)} te kort`}</span>
            )}
          </p>
          <MaanddoelPerBedrijf rijen={perBedrijf} doelen={doelen.doelen} kanAanpassen={doelen.kanAanpassen} onDoelen={doelen.zet} />
          {eerderAchterstallig.length > 0 && (
            <button type="button" onClick={() => { setAnker(eerderAchterstallig[0].datum); setTab('te_factureren') }} className="mt-2 inline-flex items-center gap-1 rounded-full bg-orange-700 text-white px-2.5 py-0.5 text-[11px] font-medium hover:bg-orange-600">
              <AlertTriangle className="h-3 w-3" />{eerderAchterstallig.length} achterstallig in eerdere maanden — bekijken
            </button>
          )}
        </section>
        <div className="flex flex-col gap-2 w-full sm:w-auto sm:min-w-[230px]">
          <PeppolTellerKaart maand={ym} versie={versie} />
          <button type="button" onClick={() => setRonde(vandaagTe)} className="btn-secondary !rounded-2xl text-sm justify-start px-4 py-3 flex-1" title="Alle items t.e.m. vandaag, achterstallige inbegrepen, één voor één afwerken">
            <Play className="h-4 w-4" />Facturatieronde starten{vandaagTe.length ? ` (${vandaagTe.length})` : ''}
          </button>
          <button type="button" onClick={() => setWizard({ datum: ym === ymVan(vandaag) ? vandaag : `${ym}-01` })} className="btn-primary !rounded-2xl text-sm justify-start px-4 py-3 flex-1"><Plus className="h-4 w-4" />Nieuw facturatie-item</button>
        </div>
      </div>

      {/* ── Werkbalk ── */}
      <div className="card-base p-3 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div role="tablist" aria-label="Facturen" className="inline-flex max-w-full overflow-x-auto no-scrollbar rounded-xl border border-gray-200 bg-gray-50 p-1">
            {TABS.map((t) => (
              <button key={t.key} role="tab" aria-selected={tab === t.key} type="button" onClick={() => { setTab(t.key); setSortering(null); if (weergave !== 'lijst') setWeergave('lijst') }}
                className={`shrink-0 whitespace-nowrap px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${tab === t.key && weergave === 'lijst' ? 'm-pil' : 'text-gray-700 hover:bg-white'}`}>
                {t.label} <span className={`ml-1 tabular-nums text-xs text-gray-500`}>{tellingen[t.key]}</span>
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative"><Search className="h-3.5 w-3.5 text-gray-400 absolute left-2 top-1/2 -translate-y-1/2" /><input {...zoekVeld()} className={`${sel} pl-7 w-44 sm:w-52`} placeholder="Zoek klant, project…" value={filters.project} onChange={(e) => zet('project', e.target.value)} aria-label="Zoeken" /></div>
            <div className="inline-flex rounded-lg border border-gray-200 p-0.5 bg-gray-50">
              {([['lijst', List, 'Lijst'], ['maand', CalendarDays, 'Kalender'], ['week', CalendarRange, 'Week']] as const).map(([w, Icon, label]) => (
                <button key={w} type="button" onClick={() => setWeergave(w)} className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium ${weergave === w ? 'm-pil' : 'text-gray-600 hover:bg-white'}`}><Icon className="h-3.5 w-3.5" />{label}</button>
              ))}
            </div>
            <button type="button" onClick={() => setToonFilters((v) => !v)} className={`btn-secondary text-xs ${filtersActief(filters) ? 'ring-1 ring-black' : ''}`}><Filter className="h-3.5 w-3.5" />Filters{filtersActief(filters) ? ' •' : ''}</button>
            {startBedrijf !== 'alles' && (
              <select value={bedrijf} onChange={(e) => setBedrijf(e.target.value as BedrijfFilter)} className={`${sel} ${bedrijf !== 'alles' ? '!border-gray-900 font-semibold' : ''}`} aria-label="Bedrijf" title="Weergave uit de zijbalk; hier even op Alles te zetten">
                {BEDRIJF_FILTERS.map((b) => <option key={b.key} value={b.key}>{b.key === 'alles' ? 'Alle bedrijven' : `Enkel ${b.label}`}</option>)}
              </select>
            )}
            {filtersActief(filters) && <button type="button" onClick={() => setFilters(LEEG_FILTERS)} className="btn-secondary text-xs"><X className="h-3.5 w-3.5" />Wissen</button>}
            <ExportKnop werkmap={exportWerkmap} label="Excel" className="btn-secondary text-xs" title="Exporteer de lijst naar Excel" />
            {laden && <Loader2 className="h-4 w-4 animate-spin text-gray-400" />}
          </div>
        </div>
        {weergave === 'lijst' && (
          <div className="flex items-center justify-between gap-2 flex-wrap">
            {maandNav}
            <span className="text-xs text-gray-500">Op geplande facturatiedatum{filtersActief(filters) ? ' · met je zoekopdracht/filters' : ''}</span>
          </div>
        )}
        <EigenWeergaven lijst="facturen" stand={filtersNu} standaard={standaardFilters} zet={zetFilters} rustig={['tab', 'weergave']} />
        {weergave !== 'lijst' && <div className="flex items-center gap-2 flex-wrap">{maandNav}<DatumInvoer type="month" waarde={ym} onKies={(m) => setAnker(`${m}-01`)} className={sel} aria-label="Maand kiezen" /></div>}

        {toonFilters && (
          <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-5 gap-2 pt-2 border-t border-gray-100">
            <div className="flex items-center gap-1 col-span-2"><input type="date" className={`${sel} flex-1`} value={filters.van} onChange={(e) => zet('van', e.target.value)} aria-label="Periode van" /><span className="text-xs text-gray-400">–</span><input type="date" className={`${sel} flex-1`} value={filters.tot} onChange={(e) => zet('tot', e.target.value)} aria-label="Periode tot" /></div>
            <select className={sel} value={filters.klant} onChange={(e) => zet('klant', e.target.value)}><option value="">Alle klanten</option>{(data?.klanten ?? []).map((k) => <option key={k.id} value={k.id}>{k.company_name}</option>)}</select>
            <select className={sel} value={filters.status} onChange={(e) => zet('status', e.target.value as Filters['status'])}><option value="">Alle statussen</option>{PLANNER_STATUSSEN.filter((s) => s.key !== 'betaald').map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select>
            <select className={sel} value={filters.type} onChange={(e) => zet('type', e.target.value)}><option value="">Alle types</option>{typen.map((t) => <option key={t} value={t}>{t}</option>)}</select>
            <select className={sel} value={filters.terugkerend} onChange={(e) => zet('terugkerend', e.target.value as Filters['terugkerend'])}><option value="">Eenmalig en terugkerend</option><option value="eenmalig">Eenmalig</option><option value="terugkerend">Terugkerend</option></select>
            <select className={sel} value={filters.verantwoordelijke} onChange={(e) => zet('verantwoordelijke', e.target.value)}><option value="">Alle verantwoordelijken</option>{verantwoordelijken.map((v) => <option key={v} value={v}>{v}</option>)}</select>
            <label className="flex items-center gap-1.5 text-xs text-gray-600"><input type="checkbox" checked={filters.toonGeannuleerd} onChange={(e) => zet('toonGeannuleerd', e.target.checked)} />Toon geannuleerd</label>
          </div>
        )}
      </div>

      {fout && (
        <div role="alert" className="card-base text-sm text-red-700 bg-red-50 border-red-100 flex items-center justify-between gap-3 flex-wrap">
          <span>Laden mislukt: {fout}</span>
          <button type="button" onClick={ververs} className="btn-secondary text-xs">Opnieuw proberen</button>
        </div>
      )}

      {/* ── Mogelijke dubbels: enkel een waarschuwing, nooit iets weg ── */}
      {weergave === 'lijst' && (aantalDubbel > 0 || enkelDubbels) && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 flex items-center gap-2 flex-wrap" role="status">
          <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
          <span className="flex-1 min-w-[200px]">{aantalDubbel === 0 ? 'Geen mogelijke dubbels meer in deze lijst.' : aantalDubbel === 1 ? '1 item lijkt een dubbel van een ander item.' : `${aantalDubbel} items lijken een dubbel van een ander item.`} Open een item om te vergelijken.</span>
          <button type="button" onClick={() => setEnkelDubbels((x) => !x)} className="btn-secondary text-xs !py-1">{enkelDubbels ? 'Toon alles' : 'Toon enkel die'}</button>
        </div>
      )}

      {/* ── Uren per uur die deze maand nog oplopen (factureren op de laatste dag van die maand) ── */}
      {weergave === 'lijst' && (tab === 'te_factureren' || tab === 'alles') && lopendeUren.length > 0 && (
        <section className="card-base p-0 overflow-hidden" aria-label="Uren die deze maand oplopen">
          <div className="px-3 py-2 bg-blue-50 border-b border-blue-100 flex items-center gap-2 flex-wrap">
            <Clock className="h-4 w-4 text-blue-800" />
            <span className="text-sm font-semibold text-blue-950">Uren die nu oplopen</span>
            <span className="text-xs text-blue-900">Elke timer telt mee tot de laatste dag van de maand. Die laatste dag factureren we ze.</span>
          </div>
          <ul className="divide-y divide-gray-100">
            {lopendeUren.map((m) => (
              <li key={m.id}>
                <button type="button" onClick={() => bekijk(m)} className="w-full text-left px-3 py-2.5 flex items-center gap-3 flex-wrap hover:bg-gray-50">
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium truncate"><BedrijfStip bedrijf={m.bedrijf} />{m.klant}</span>
                    <span className="block text-xs text-gray-600 truncate">{m.omschrijving ?? m.project ?? ''}</span>
                  </span>
                  <span className="text-xs font-semibold text-blue-900">{urenTekst(m.uren!, m.datum)}</span>
                  <span className="text-sm font-bold tabular-nums w-28 text-right">{euro2(m.bedrag_excl)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ── Lijst ── */}
      {weergave === 'lijst' && (
        <div className="card-base p-0 overflow-hidden">
          {/* Telefoon en tablet: kaarten */}
          <div className="xl:hidden divide-y divide-gray-100">
            {lijst.length === 0 && <LeegLijst tab={tab} onNieuw={() => setWizard({ datum: vandaag })} />}
            {/* Tablet: sorteren zoals in de koppen van de tabel. */}
            {lijst.length > 1 && (
              <div className="hidden md:flex items-center gap-4 px-3 py-2 bg-gray-50 text-[11px] text-gray-500">
                {([['datum', 'Gepland'], ['klant', 'Klant'], ['bedrag', 'Excl. btw'], ['status', 'Status']] as const).map(([veld, label]) => <SorteerKnop key={veld} veld={veld} sortering={sortering} onClick={sorteerOp}>{label}</SorteerKnop>)}
              </div>
            )}
            {lijst.map((m) => { const gef = tabVan(m) === 'gefactureerd'; const grijs = !tabVan(m); return (
              <div key={m.id} className={`flex items-stretch ${gef ? 'bg-[#f1f7f3] dark:bg-green-50 text-gray-900 shadow-[inset_3px_0_0_#166534]' : grijs ? 'bg-gray-50 text-gray-500' : gekozenIds.includes(m.id) ? 'bg-gray-100' : 'bg-white'}`}>
                {kanKiezen(m) && <label className="pl-3 flex items-center cursor-pointer"><input type="checkbox" className="h-4 w-4" checked={gekozenIds.includes(m.id)} onChange={(e) => kies(m, e.target.checked)} aria-label={`${m.klant} aanduiden om samen te voegen`} /></label>}
                <button type="button" onClick={() => bekijk(m)} className="flex-1 min-w-0 text-left px-3 py-3 space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0"><div className="font-semibold text-sm truncate"><BedrijfStip bedrijf={m.bedrijf} />{m.klant}<DubbelBadge matches={dubbels.get(m.id)} />{m.creditVan && <CreditLabel tekst={`Creditnota op ${m.creditVan}`} />}{!!m.gecrediteerd && <CreditLabel tekst={`Gecrediteerd ${euro2(m.gecrediteerd)}`} />}</div><div className="text-xs truncate text-gray-600">{m.project ?? m.dienst ?? m.omschrijving ?? '—'}{m.extern_nr && <span className="hidden md:inline text-gray-500"> · nr {m.extern_nr}</span>}</div>{(m.project ?? m.dienst) && m.omschrijving && <div className="hidden md:block text-xs truncate text-gray-600">{m.omschrijving}</div>}{m.uren && <div className="text-[10.5px] font-semibold text-blue-900">{urenTekst(m.uren, m.datum)}</div>}{m.klant_referentie && <div className="text-[10.5px] font-semibold text-amber-800">Bestelbon {m.klant_referentie}</div>}</div>
                    <div className="font-bold tabular-nums text-sm shrink-0">{euro2(m.bedrag_excl)}</div>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap text-[11px]"><StatusBadge status={m.status} klein /><span>{datumNlKort(m.datum)}</span>{m.terugkerend && <Repeat className="h-3 w-3" aria-label="terugkerend" />}{!m.volledig && !gef && <span className="text-amber-700">gegevens ontbreken</span>}</div>
                </button>
                {kanDatum(m) && <DatumMenu datum={m.datum} vandaag={vandaag} onKies={(d) => { void verplaatsSnel(m, d) }} label={`Datum aanpassen voor ${m.klant}`} className="px-3 text-gray-700 hover:bg-gray-100"><CalendarClock className="h-4 w-4" /></DatumMenu>}
                {kanKm(m) && <button type="button" onClick={() => setKmVoor(m)} className="px-3 text-gray-700 hover:bg-gray-100" aria-label={`Kilometers toevoegen voor ${m.klant}`} title="Kilometers toevoegen"><AutoPlus /></button>}
                {(m.bron === 'invoice' || m.bron === 'recurring') && <button type="button" onClick={() => setTeVerwijderen(m)} className="px-3 text-red-600 hover:bg-red-50" aria-label={`${m.klant} verwijderen`}><Trash2 className="h-4 w-4" /></button>}
              </div>
            ) })}
          </div>
          {/* Desktop: compacte tabel, geen horizontaal scrollen */}
          <table className="hidden xl:table w-full text-sm table-fixed">
            <colgroup><col className="w-[36px]" /><col className="w-[112px]" /><col className="w-[17%] 2xl:w-[20%]" /><col className="w-[15%] 2xl:w-[18%]" /><col /><col className="w-[112px] 2xl:w-[118px]" /><col className="w-[172px] 2xl:w-[178px]" /><col className="w-[118px] 2xl:w-[176px]" /></colgroup>
            <thead>
              <tr className="text-left text-[11px] text-gray-500 bg-gray-50 border-b border-gray-100">
                <th className="pl-3 py-2 font-medium"><span className="sr-only">Aanduiden om samen te voegen</span></th>
                <Kop veld="datum" sortering={sortering} onClick={sorteerOp}>Gepland</Kop>
                <Kop veld="klant" sortering={sortering} onClick={sorteerOp}>Klant</Kop>
                <th className="px-3 py-2 font-medium">Project / dienst</th>
                <th className="px-3 py-2 font-medium">Omschrijving</th>
                <Kop veld="bedrag" sortering={sortering} onClick={sorteerOp} rechts>Excl. btw</Kop>
                <Kop veld="status" sortering={sortering} onClick={sorteerOp}>Status</Kop>
                <th className="px-3 py-2 font-medium text-right sr-only">Actie</th>
              </tr>
            </thead>
            <tbody ref={vloei}>
              {lijst.length === 0 && <tr><td colSpan={8}><LeegLijst tab={tab} onNieuw={() => setWizard({ datum: vandaag })} /></td></tr>}
              {lijst.map((m) => { const gef = tabVan(m) === 'gefactureerd'; const grijs = !tabVan(m); return (
                <tr key={m.id} onClick={() => bekijk(m)} className={`cursor-pointer border-b ${gef ? 'bg-[#f1f7f3] dark:bg-green-50 text-gray-900 border-gray-100 shadow-[inset_3px_0_0_#166534] hover:bg-[#e7f1ea] dark:hover:bg-green-100' : grijs ? 'bg-gray-50 text-gray-500 border-gray-100 hover:bg-gray-100' : gekozenIds.includes(m.id) ? 'bg-gray-100 border-gray-100 hover:bg-gray-100' : 'bg-white border-gray-100 hover:bg-gray-100'}`}>
                  <td className="pl-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                    {kanKiezen(m) && <input type="checkbox" className="h-4 w-4 cursor-pointer align-middle" checked={gekozenIds.includes(m.id)} onChange={(e) => kies(m, e.target.checked)} aria-label={`${m.klant} aanduiden om samen te voegen`} title="Aanduiden om samen te voegen" />}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">
                    {kanDatum(m)
                      ? <DatumMenu datum={m.datum} vandaag={vandaag} onKies={(d) => { void verplaatsSnel(m, d) }} label={`Datum aanpassen voor ${m.klant}`}
                          className="group inline-flex items-center gap-1 rounded-md -mx-1 px-1 py-0.5 hover:bg-white hover:ring-1 hover:ring-gray-300">{datumNlKort(m.datum)}<CalendarClock className="h-3 w-3 text-gray-400 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" /></DatumMenu>
                      : datumNlKort(m.datum)}
                  </td>
                  <td className="px-3 py-2.5 font-medium truncate" title={m.klant}><BedrijfStip bedrijf={m.bedrijf} />{m.klant}<DubbelBadge matches={dubbels.get(m.id)} />{m.creditVan && <CreditLabel tekst={`Creditnota op ${m.creditVan}`} />}{!!m.gecrediteerd && <CreditLabel tekst={`Gecrediteerd ${euro2(m.gecrediteerd)}`} />}</td>
                  <td className="px-3 py-2.5 truncate" title={m.project ?? m.dienst ?? ''}><span className="text-gray-600">{m.project ?? m.dienst ?? '—'}</span>{m.terugkerend && <Repeat className={`h-3 w-3 inline ml-1 -mt-0.5 ${gef ? 'text-gray-500' : 'text-purple-700'}`} aria-label="terugkerend" />}</td>
                  <td className="px-3 py-2.5 truncate" title={m.omschrijving ?? ''}>{m.uren && <span className="block truncate text-[10.5px] font-semibold text-blue-900">{urenTekst(m.uren, m.datum)}</span>}<span className="text-gray-600">{m.omschrijving ?? '—'}</span>{m.opmerking && <StickyNote className="h-3 w-3 inline ml-1 -mt-0.5 text-amber-500" aria-label="interne notitie" />}{m.extern_nr && <span className="ml-1 text-[11px] text-gray-500">· nr {m.extern_nr}</span>}{m.klant_referentie && <span className="ml-1.5 inline-flex rounded-full bg-amber-100 text-amber-900 px-1.5 py-0.5 text-[10.5px] font-semibold" title="Bestelbonnummer">Bestelbon {m.klant_referentie}</span>}</td>
                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{euro2(m.bedrag_excl)}</td>
                  <td className="px-3 py-2.5"><StatusBadge status={m.status} /></td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap">
                    <span className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium border-gray-200 text-gray-700 bg-white" title="Bekijken"><Eye className="h-3.5 w-3.5" /><span className="hidden 2xl:inline">Bekijken</span></span>
                    {kanKm(m) && (
                      <button type="button" onClick={(e) => { e.stopPropagation(); setKmVoor(m) }} title="Kilometers toevoegen" aria-label={`Kilometers toevoegen voor ${m.klant}`}
                        className="ml-1 inline-flex items-center justify-center h-7 w-8 rounded-md border align-middle border-gray-200 bg-white text-gray-800 hover:border-gray-900 hover:bg-gray-50"><AutoPlus /></button>
                    )}
                    {(m.bron === 'invoice' || m.bron === 'recurring') && (
                      <button type="button" onClick={(e) => { e.stopPropagation(); setTeVerwijderen(m) }} title="Verwijderen" aria-label={`${m.klant} verwijderen`}
                        className="ml-1 inline-flex items-center justify-center h-7 w-7 rounded-md border align-middle border-gray-200 bg-white text-red-600 hover:bg-red-50 hover:border-red-300"><Trash2 className="h-3.5 w-3.5" /></button>
                    )}
                  </td>
                </tr>
              ) })}
            </tbody>
          </table>
          {/* Totaalbalk: de zichtbare lijst + het volledige maandoverzicht */}
          <div className="border-t border-gray-200 bg-gray-50 px-4 py-3 flex flex-col lg:flex-row lg:items-center gap-3 lg:gap-6">
            <div className="flex items-baseline gap-4 flex-wrap">
              <div><div className="text-[11px] text-gray-500">Te factureren items</div><div className="text-xl font-bold tabular-nums">{zichtbaarOpen.length}</div></div>
              <div><div className="text-[11px] text-gray-500">Totaal nog te factureren — excl. btw</div><div className="text-xl font-bold tabular-nums">{euro2(zichtbaarOpenTotaal)}</div></div>
              {filtersActief(filters) && <span className="text-[11px] text-gray-500">volgens je zoekopdracht/filters</span>}
            </div>
            <div className="lg:ml-auto grid grid-cols-3 gap-2 text-xs rounded-xl border border-gray-200 bg-white p-2.5 min-w-0" aria-label="Volledige maand">
              <div><div className="text-gray-500">Al gefactureerd</div><div className="font-semibold tabular-nums text-green-800">{euro2(overzicht.gefactureerd)}</div></div>
              <div><div className="text-gray-500">Nog te factureren</div><div className="font-semibold tabular-nums">{euro2(overzicht.open)}</div></div>
              <div><div className="text-gray-500">Verwacht maandtotaal</div><div className="font-bold tabular-nums">{euro2(overzicht.totaal)}</div></div>
              <div className="col-span-3 text-[10px] text-gray-400 capitalize">{maandNaam(ym)} · volledige maand · excl. btw</div>
            </div>
          </div>
        </div>
      )}

      {/* ── Kalender (tweede weergave) ── */}
      {weergave === 'maand' && (
        <div className="card-base p-0 overflow-hidden">
          <div className="grid grid-cols-7 border-b border-gray-100 bg-gray-50 text-[11px] font-medium text-gray-500">{DAGEN_KORT.map((d) => <div key={d} className="px-2 py-1.5 text-center">{d}</div>)}</div>
          <div className="grid grid-cols-7 grid-rows-6">
            {maandRooster(ym).flat().map((d) => {
              const items = perDag.get(d) ?? []
              const t = totalen.get(d)
              const inMaand = ymVan(d) === ym
              const isVandaag = d === vandaag
              const toon = items.slice(0, 3), meer = items.length - toon.length
              return (
                <div key={d} onDragOver={(e) => sleepOver(e, d)} onDragLeave={() => setSleepDoel((x) => (x === d ? null : x))} onDrop={(e) => laatVallen(e, d)}
                  className={`min-h-[64px] sm:min-h-[112px] border-b border-r border-gray-100 p-1 sm:p-1.5 flex flex-col ${inMaand ? 'bg-white' : 'bg-gray-50/60'} ${isVandaag ? 'ring-2 ring-inset ring-gray-900' : ''} ${sleepDoel === d ? 'bg-gray-200 ring-2 ring-inset ring-black' : ''}`}>
                  <button type="button" onClick={() => setDag(d)} className="flex items-start justify-between gap-1 text-left w-full">
                    <span className={`text-xs font-medium h-5 min-w-5 px-1 inline-flex items-center justify-center rounded-full ${isVandaag ? 'bg-gray-900 text-white' : inMaand ? 'text-gray-800' : 'text-gray-400'}`}>{Number(d.slice(8, 10))}</span>
                    {t && <span className="text-[10px] text-gray-500 text-right leading-tight"><b className="text-gray-800">{t.aantal}</b><span className="hidden sm:inline"> · {euro(t.bedrag)}</span></span>}
                  </button>
                  <div className="hidden sm:flex flex-col gap-0.5 mt-1">
                    {toon.map((m) => (
                      <button key={m.id} type="button" onClick={() => bekijk(m)} title={`${kort(m)} · ${STATUS_INFO[m.status].label}${dubbels.has(m.id) ? ' · lijkt een dubbel' : ''}`} draggable={sleepbaar(m)} onDragStart={(e) => sleepStart(e, m)}
                        className={`text-left text-[10.5px] leading-tight px-1.5 py-0.5 rounded border truncate ${STATUS_INFO[m.status].cls} ${sleepbaar(m) ? 'cursor-grab' : ''} ${dubbels.has(m.id) ? 'ring-1 ring-amber-400' : ''}`}>{dubbels.has(m.id) && <AlertTriangle className="h-2.5 w-2.5 inline -mt-0.5 mr-0.5 text-amber-600" aria-label="lijkt een dubbel" />}{kort(m)}</button>
                    ))}
                    {meer > 0 && <button type="button" onClick={() => setDag(d)} className="text-[10.5px] text-gray-500 hover:text-black text-left px-1.5">+{meer} meer</button>}
                  </div>
                  {items.length > 0 && <button type="button" onClick={() => setDag(d)} className="sm:hidden mt-auto flex gap-0.5 flex-wrap">{items.slice(0, 6).map((m) => <span key={m.id} className={`h-1.5 w-1.5 rounded-full ${STATUS_INFO[m.status].stip}`} />)}</button>}
                </div>
              )
            })}
          </div>
          <p className="px-3 py-2 text-[11px] text-gray-500 hidden sm:block">Sleep een item naar een andere dag om de geplande facturatiedatum te verplaatsen.{dubbels.size > 0 ? ' Een oranje rand = lijkt een dubbel.' : ''}</p>
        </div>
      )}
      {weergave === 'week' && (
        <div className="card-base p-0 overflow-hidden">
          <div className="grid grid-cols-1 sm:grid-cols-7 divide-y sm:divide-y-0 sm:divide-x divide-gray-100">
            {Array.from({ length: 7 }, (_, i) => plusDagen(zicht.van, i)).map((d, i) => {
              const items = perDag.get(d) ?? []
              const t = totalen.get(d)
              return (
                <div key={d} onDragOver={(e) => sleepOver(e, d)} onDragLeave={() => setSleepDoel((x) => (x === d ? null : x))} onDrop={(e) => laatVallen(e, d)}
                  className={`min-h-[120px] sm:min-h-[260px] p-2 ${d === vandaag ? 'bg-gray-100' : ''} ${sleepDoel === d ? 'bg-gray-200 ring-2 ring-inset ring-black' : ''}`}>
                  <button type="button" onClick={() => setDag(d)} className="w-full text-left flex items-center justify-between gap-2 mb-2">
                    <span className="text-xs font-semibold text-gray-700">{DAGEN_KORT[i]} {Number(d.slice(8, 10))}</span>{t && <span className="text-[10px] text-gray-500">{t.aantal} · {euro(t.bedrag)}</span>}
                  </button>
                  <div ref={vloei} className="space-y-1">
                    {items.map((m) => (
                      <button key={m.id} type="button" onClick={() => bekijk(m)} draggable={sleepbaar(m)} onDragStart={(e) => sleepStart(e, m)} className={`w-full text-left rounded-lg border px-2 py-1.5 ${STATUS_INFO[m.status].cls} ${dubbels.has(m.id) ? 'ring-1 ring-amber-400' : ''}`}>
                        <div className="text-xs font-medium truncate">{dubbels.has(m.id) && <AlertTriangle className="h-3 w-3 inline -mt-0.5 mr-0.5 text-amber-600" aria-label="lijkt een dubbel" />}{m.klant}</div><div className="text-[10.5px] truncate">{euro(m.bedrag_excl)} · {m.project ?? m.dienst ?? m.type}</div>
                      </button>
                    ))}
                    {items.length === 0 && <div className="text-[11px] text-gray-300">—</div>}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* ── Secundair: kosten en winst ── */}
      <div className="card-base p-0 overflow-hidden">
        <button type="button" onClick={() => setToonDetails((x) => !x)} className="w-full flex items-center justify-between gap-2 px-4 py-3 text-sm font-medium text-gray-700 hover:bg-gray-50">
          <span className="inline-flex items-center gap-2"><ChevronDown className={`h-4 w-4 transition-transform ${toonDetails ? '' : '-rotate-90'}`} />Details · kosten en winst — <span className="capitalize">{maandNaam(ym)}</span></span>
          <span className="text-xs text-gray-500 font-normal">secundair</span>
        </button>
        {toonDetails && (
          <div className="px-4 pb-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {FASEN.map((f) => (
                <div key={f} className={`rounded-xl border border-l-4 p-3 ${FASE_INFO[f].kaart} ${FASE_INFO[f].rand}`}>
                  <div className="flex items-center justify-between text-[11px] font-medium text-gray-600"><span>{FASE_INFO[f].label}</span>{f === 'te_factureren' ? <Wallet className="h-3.5 w-3.5" /> : <Send className="h-3.5 w-3.5" />}</div>
                  <div className={`text-xl font-bold mt-1 tabular-nums ${FASE_INFO[f].tekst}`}>{euro2(fk[f].bedrag)}</div>
                  <div className="text-[11px] text-gray-500">{fk[f].aantal} item{fk[f].aantal === 1 ? '' : 's'}</div>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
              <span>Omzet <b className="tabular-nums">{euro2(res.omzet)}</b></span>
              <span>Kosten bij facturen <b className="tabular-nums text-red-600">{euro2(res.kosten)}</b></span>
              <span>Winst <b className={`tabular-nums ${res.winst < 0 ? 'text-red-600' : 'text-green-700'}`}>{euro2(res.winst)}</b>{res.marge !== null && <span className="text-xs text-gray-500"> · marge {res.marge}%</span>}</span>
            </div>
            <p className="text-[11px] text-gray-500">Kosten log je per item via “Kosten en winst”.</p>
          </div>
        )}
      </div>

      {/* ── Vensters ── */}
      {kmVoor && <KilometerVenster momentId={kmVoor.id} titel={kmVoor.omschrijving ?? kmVoor.project} onSluit={() => setKmVoor(null)} onKlaar={() => { setKmVoor(null); ververs() }} />}
      {dag && <DagPaneel datum={dag} momenten={perDag.get(dag) ?? []} onSluit={() => setDag(null)} onKies={(m) => { setDag(null); bekijk(m) }} onNieuw={(d) => { setDag(null); setWizard({ datum: d }) }} />}
      {geselecteerdMoment && (geselecteerdMoment.bron === 'invoice' || geselecteerdMoment.bron === 'recurring'
        ? <ItemDetail key={geselecteerdMoment.id} moment={geselecteerdMoment} onSluit={() => setGeselecteerd(null)} onGewijzigd={ververs}
            vandaag={vandaag} onDatum={(d) => verplaatsSnel(geselecteerdMoment, d)}
            dubbels={dubbelRegels(geselecteerdMoment.id)} onBekijkDubbel={(id) => { if (perId.has(id)) setGeselecteerd(id); else toast.info('Die staat in een andere periode.') }} onGeenDubbel={(paar) => { void geenDubbel.zet(paar) }}
            onBewerk={(id) => { setGeselecteerd(null); setWizard({ invoiceId: id }) }}
            onEigenArtikelen={(m) => { setGeselecteerd(null); setWizard({ recurringMaand: { recurring_id: m.bronId, maand: m.maand, momentId: m.id } }) }}
            onGeavanceerd={(id) => { setGeselecteerd(null); setGeavanceerd(id) }}
            onVerwijder={(m) => { setGeselecteerd(null); setTeVerwijderen(m) }} />
        : <PlannerDetail moment={geselecteerdMoment} onSluit={() => setGeselecteerd(null)} onActie={voerUit} bezig={bezig} onGewijzigd={ververs} />)}
      {wizard && (
        <FacturatieItemWizard
          invoiceId={'invoiceId' in wizard ? wizard.invoiceId : null}
          recurringMaand={'recurringMaand' in wizard ? wizard.recurringMaand : null}
          standaardDatum={'datum' in wizard ? wizard.datum : undefined}
          bestaande={kandidaten} genegeerd={geenDubbel.paren}
          onClose={() => setWizard(null)} onSaved={(id, datum) => opgeslagen(id, datum)} />
      )}
      {geavanceerd && <FactuurEditor invoiceId={geavanceerd} onClose={() => setGeavanceerd(null)} onSaved={() => ververs()} />}
      {teVerwijderen && <VerwijderDialoog m={teVerwijderen} onAnnuleer={() => setTeVerwijderen(null)} onBevestig={(bereik) => verwijder(teVerwijderen, bereik)} />}
      {ronde && <Facturatieronde items={ronde} onSluit={() => { setRonde(null); ververs() }} onGewijzigd={ververs} dubbels={dubbelRegels} />}
      {weergave === 'lijst' && !samenvoegen && (
        <SamenvoegBalk gekozen={gekozen} vanKlant={vanKlant} onAlleVanKlant={() => setGekozenIds((l) => [...l, ...vanKlant.map((m) => m.id)])} onWis={() => setGekozenIds([])} onSamenvoegen={() => setSamenvoegen(true)} />
      )}
      {samenvoegen && gekozen.length >= 2 && (
        <SamenvoegVenster gekozen={gekozen} onSluit={() => setSamenvoegen(false)}
          onKlaar={(hoofd) => { setSamenvoegen(false); setGekozenIds([]); ververs(); setGeselecteerd(`inv:${hoofd}`) }} />
      )}
    </div>
  )
}

const datumNlKort = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`

function LeegLijst({ tab, onNieuw }: { tab: Tab; onNieuw: () => void }) {
  return (
    <div className="px-4 py-10 text-center text-sm text-gray-500 space-y-2">
      <div>{tab === 'open_alle' ? 'Niets meer te versturen.' : tab === 'te_factureren' ? 'Geen items te factureren deze maand.' : tab === 'gefactureerd' ? 'Nog niets gefactureerd deze maand.' : 'Geen items deze maand.'}</div>
      <button type="button" onClick={onNieuw} className="btn-primary text-sm"><Plus className="h-4 w-4" />Nieuw facturatie-item</button>
    </div>
  )
}

function Kop({ veld, sortering, onClick, children, rechts }: { veld: Sortering['veld']; sortering: Sortering | null; onClick: (v: Sortering['veld']) => void; children: React.ReactNode; rechts?: boolean }) {
  return <th className={`px-3 py-2 font-medium ${rechts ? 'text-right' : ''}`}><SorteerKnop veld={veld} sortering={sortering} onClick={onClick}>{children}</SorteerKnop></th>
}

function SorteerKnop({ veld, sortering, onClick, children }: { veld: Sortering['veld']; sortering: Sortering | null; onClick: (v: Sortering['veld']) => void; children: React.ReactNode }) {
  const actief = sortering?.veld === veld
  return <button type="button" onClick={() => onClick(veld)} className={`inline-flex items-center gap-1 ${actief ? 'text-black' : ''}`}>{children}<ArrowUpDown className={`h-3 w-3 ${actief ? '' : 'opacity-40'}`} /></button>
}

/** Een autootje met een plusteken: kilometers toevoegen aan de factuur. */
/** Welk bedrijf (30 nov 2026): een klein bolletje in dezelfde kleuren als de randjes in de Pipeline. */
function BedrijfStip({ bedrijf }: { bedrijf?: string | null }) {
  if (bedrijf !== 'nextgensolutions' && bedrijf !== 'nextgenmedia') return null
  const solutions = bedrijf === 'nextgensolutions'
  return <span className="inline-block h-2 w-2 rounded-full mr-1.5 align-middle -mt-0.5" style={{ background: solutions ? '#7FA8EE' : '#E8CB62' }} title={solutions ? 'NextGenSolutions' : 'NextGenMedia'} aria-label={solutions ? 'NextGenSolutions' : 'NextGenMedia'} />
}

function AutoPlus() {
  return (
    <span className="relative inline-flex" aria-hidden>
      <Car className="h-4 w-4" />
      <span className="absolute -top-1.5 -right-2 h-3 w-3 rounded-full bg-gray-900 text-white flex items-center justify-center"><Plus className="h-2.5 w-2.5" strokeWidth={3.5} /></span>
    </span>
  )
}
