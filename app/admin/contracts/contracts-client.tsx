'use client'

import { zekerWeten } from '@/lib/bevestig'
import { BedrijfLabel } from '@/components/admin/bedrijf-kiezer'
import { KaartTabel } from '@/components/ui/kaart-tabel'

import { useMemo, useState, useEffect, useCallback, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import {
  Plus, FileText, Filter as FilterIcon, X, Search, Bell, Folder, FolderOpen, ChevronRight,
  Download, Trash2, Loader2, Mail, PenLine,
} from 'lucide-react'
import { formatDate, formatEuro, SERVICE_LABELS } from '@/lib/utils'
import { statusInfo, canonicalStatus, STATUS_FILTER_OPTIONS, DURATION_TYPES } from '@/lib/contract-status'
import { geopendTekst } from '@/lib/klant-geopend'
import { typeVanContract, isNietToegewezen } from '@/lib/contracten/types'
import {
  bouwKlantmappen, typeOpties, totalen, ZONDER_KLANT,
  type OverzichtContract, type Sortering,
} from '@/lib/contracten/overzicht'
import { ContractTabs } from './contract-tabs'
import { AflBadgeChip } from '@/components/contracten/afl-badge'
import { type AflBadge } from '@/lib/contracten/aflettering'
import { MAIL_STATUS, type MailStatus } from '@/lib/contracten/mailstatus'
import { ArchiefKnop } from './archief-knop'
import { LooptijdKiezer, MapVerdeling, type LooptijdWaarde } from './looptijd'
import {
  CATEGORIEEN, LOOPTIJD_INFO, inCategorie, telCategorieen, verdeling, opvolgRedenen, isCategorie,
  type Categorie, type Looptijd,
} from '@/lib/contracten/looptijd'
import { bewaarNavigatie, bewaarContext, leesContext } from '@/lib/contract-navigatie'
import { zoekVeld } from '@/lib/zoekveld'
import { EigenWeergaven } from '@/components/admin/eigen-weergaven'
import { isTegentekenaar } from '@/lib/contracten/verantwoordelijke'

export type Contract = OverzichtContract & {
  service_slug: string | null
  expires_at: string | null
  access_token: string
  template_id: string | null
  duration_type: string | null
  signer_name: string | null
  signer_email: string | null
  /** Wie het contract aanmaakte (Bram, Marco, Chiara…). */
  door?: string | null
  /** Verantwoordelijke (= die van de projectkaart): volgt op en tekent namens ons tegen. */
  verantwoordelijke?: string | null
  /** Voor welk bedrijf (verbeterplan fase 1): nextgenmedia, nextgensolutions of algemeen. */
  bedrijf?: string | null
  /** Eerste keer dat de klant de tekenlink opende (niet als het team kijkt). */
  klant_geopend_op?: string | null
  /** NextGenMedia tekende na de klant. Getekend zonder dit = wacht op onze handtekening. */
  tegengetekend_op?: string | null
  /** De klant tekende zelf in de app (tekenlink). Enkel dan wacht het op onze handtekening; handmatig getekend niet. */
  klant_tekende_in_app?: boolean
  invoice_count: number
  invoice_sent: number
  expected_invoice_count: number | null
  invoice_state: 'none' | 'partial' | 'full'
  /** Aflettering contractwaarde ↔ facturen (actueel berekend op de server). */
  afl?: { hoofd: AflBadge; afwijking: boolean; waarde: number | null; gefactureerd: number; ingepland: number; effectief?: number | null } | null
  /** Mailstatus — los van de ondertekenstatus. */
  mail_status?: MailStatus
  /** Looptijd: lopend / afgerond / stopgezet / verlopen — los van de ondertekening. */
  looptijd_status: string
  stop_datum: string | null
  stop_reden: string | null
  heeftPdf: boolean
}

type Client = { id: string; company_name: string }
type Template = { id: string; name: string }

const ALL_SERVICES = ['social-media', 'webdesign', 'foto-video', 'grafisch-ontwerp', 'marketing-consultancy', 'ads']
const MAPPEN_SLEUTEL = 'ngm.contractMappen'

const STANDAARD_FILTERS = {
  categorie: 'alle', filterClient: 'all', filterService: 'all', filterStatus: 'all', filterTemplate: 'all', filterType: 'all', filterDuration: 'all', filterLinked: 'all',
  filterOns: 'all', filterInvoice: 'all', filterMail: 'all', dateFrom: '', dateTo: '', sorteer: 'klant', query: '',
}

export function ContractsClient({
  initialContracts, clients, templates = [], contracttypes = [], initialStatus = 'all', initialTegentekenen = false, bedrijfChip,
}: {
  initialContracts: Contract[]
  clients: Client[]
  templates?: Template[]
  contracttypes?: string[]
  initialStatus?: string
  /** Vanuit het Command Center: enkel wat nog op onze handtekening wacht. */
  initialTegentekenen?: boolean
  /** Enkel Media/Solutions of alle bedrijven (2 dec 2026). */
  bedrijfChip?: ReactNode
}) {
  const router = useRouter()
  // Lokale kopie: een statuswijziging werkt meteen door in mappen, cijfers en
  // filters, zonder de pagina te herladen. Na een router.refresh volgt ze de server.
  const [contracten, setContracten] = useState<Contract[]>(initialContracts)
  useEffect(() => { setContracten(initialContracts) }, [initialContracts])
  const [categorie, setCategorie] = useState<Categorie>(isCategorie(initialStatus) ? initialStatus : 'alle')
  const [filterClient, setFilterClient] = useState<string>('all')
  const [filterService, setFilterService] = useState<string>('all')
  const [filterStatus, setFilterStatus] = useState<string>(isCategorie(initialStatus) ? 'all' : initialStatus)
  const [filterTemplate, setFilterTemplate] = useState<string>('all')
  const [filterType, setFilterType] = useState<string>('all')        // contracttype
  const [filterDuration, setFilterDuration] = useState<string>('all') // contractduur-type
  const [filterLinked, setFilterLinked] = useState<string>('all') // all | yes | no
  const [filterOns, setFilterOns] = useState<string>(initialTegentekenen ? 'wacht' : 'all') // all | wacht | beide
  const [filterInvoice, setFilterInvoice] = useState<string>('all') // all | aandacht | <AflBadge>
  const [filterMail, setFilterMail] = useState<string>('all') // all | <MailStatus>
  const [dateFrom, setDateFrom] = useState<string>('')
  const [dateTo, setDateTo] = useState<string>('')
  const [sorteer, setSorteer] = useState<Sortering>('klant')
  const [query, setQuery] = useState('')
  const [dq, setDq] = useState('') // debounced query
  const [openMappen, setOpenMappen] = useState<string[]>([])
  const [verwijderBezig, setVerwijderBezig] = useState<string | null>(null)

  const templateName = useMemo(() => new Map(templates.map((t) => [t.id, t.name])), [templates])

  // Laatst gebruikte filters bewaren/herstellen — enkel binnen dit tabblad
  // (sessionStorage). Vroeger bleven ze voorgoed bewaard (localStorage), waardoor
  // een vergeten filter nieuwe contracten "liet verdwijnen" bij een volgend bezoek.
  useEffect(() => {
    try {
      localStorage.removeItem('ngm.contractFilters')
      const raw = sessionStorage.getItem('ngm.contractFilters')
      if (raw) {
        const s = JSON.parse(raw)
        if (s.filterClient) setFilterClient(s.filterClient)
        if (s.filterService) setFilterService(s.filterService)
        if (s.filterStatus && initialStatus === 'all') setFilterStatus(s.filterStatus)
        if (s.filterTemplate) setFilterTemplate(s.filterTemplate)
        if (s.filterType) setFilterType(s.filterType)
        if (s.filterDuration) setFilterDuration(s.filterDuration)
        if (s.filterLinked) setFilterLinked(s.filterLinked)
        if (s.filterInvoice && !['none', 'partial', 'full'].includes(s.filterInvoice)) setFilterInvoice(s.filterInvoice)
        if (s.filterMail) setFilterMail(s.filterMail)
        if (s.dateFrom) setDateFrom(s.dateFrom)
        if (s.dateTo) setDateTo(s.dateTo)
        if (s.sorteer) setSorteer(s.sorteer)
        if (s.categorie && isCategorie(s.categorie) && initialStatus === 'all') setCategorie(s.categorie)
      }
    } catch { /* negeer */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    try {
      sessionStorage.setItem('ngm.contractFilters', JSON.stringify({ filterClient, filterService, filterStatus, filterTemplate, filterType, filterDuration, filterLinked, filterInvoice, filterMail, dateFrom, dateTo, sorteer, categorie }))
    } catch { /* negeer */ }
  }, [filterClient, filterService, filterStatus, filterTemplate, filterType, filterDuration, filterLinked, filterInvoice, filterMail, dateFrom, dateTo, sorteer, categorie])
  // Debounce de zoekterm (vlot bij grote lijsten).
  useEffect(() => { const t = setTimeout(() => setDq(query), 200); return () => clearTimeout(t) }, [query])

  // Open/dicht per klantmap overleeft de sessie van dit tabblad.
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(MAPPEN_SLEUTEL)
      if (raw) { const s = JSON.parse(raw); if (Array.isArray(s)) setOpenMappen(s.filter((x) => typeof x === 'string')) }
    } catch { /* negeer */ }
  }, [])
  useEffect(() => {
    try { sessionStorage.setItem(MAPPEN_SLEUTEL, JSON.stringify(openMappen)) } catch { /* negeer */ }
  }, [openMappen])

  // Terugkeer vanuit een contract: zoekterm en scrollpositie van daarnet herstellen.
  const [hersteld, setHersteld] = useState(false)
  useEffect(() => {
    const ctx = leesContext()
    if (ctx?.query) { setQuery(ctx.query); setDq(ctx.query) }
    setHersteld(true)
  }, [])
  useEffect(() => {
    if (!hersteld) return
    const ctx = leesContext()
    // Next zet de pagina na een navigatie zelf bovenaan; daarom herstellen we
    // de positie pas daarna (twee pogingen), en pas dan luisteren we naar scrollen.
    const doel = ctx && ctx.scrollY > 0 ? ctx.scrollY : 0
    let klok: ReturnType<typeof setTimeout> | undefined
    const opScroll = () => { if (klok) return; klok = setTimeout(() => { klok = undefined; bewaarContext({ scrollY: window.scrollY }) }, 150) }
    const t1 = setTimeout(() => { if (doel) window.scrollTo({ top: doel }) }, 80)
    const t2 = setTimeout(() => { if (doel && Math.abs(window.scrollY - doel) > 20) window.scrollTo({ top: doel }); window.addEventListener('scroll', opScroll, { passive: true }) }, 450)
    // Zeker weten: bij het aanklikken van een contract de positie van dát moment bewaren.
    const opKlik = (e: MouseEvent) => { if ((e.target as Element | null)?.closest?.('a[href^="/admin/contracts/"]')) bewaarContext({ scrollY: window.scrollY }) }
    document.addEventListener('click', opKlik, true)
    return () => { clearTimeout(t1); clearTimeout(t2); window.removeEventListener('scroll', opScroll); document.removeEventListener('click', opKlik, true); if (klok) clearTimeout(klok) }
  }, [hersteld])
  useEffect(() => { if (hersteld) bewaarContext({ query }) }, [query, hersteld])

  // Filters die niets met de mappen te maken hebben (klant, dienst, template,
  // duur, koppeling, facturatie, datums). Zoeken + type + status doet de
  // mappen-module zelf, zodat treffers gemarkeerd kunnen worden.
  const voorgefilterd = useMemo(() => {
    return contracten.filter((c) => {
      if (filterClient !== 'all' && c.client_id !== filterClient) return false
      if (filterService !== 'all' && (c.service_slug ?? '') !== filterService) return false
      if (filterTemplate !== 'all') {
        if (filterTemplate === 'none' ? !!c.template_id : c.template_id !== filterTemplate) return false
      }
      if (filterDuration !== 'all' && (c.duration_type ?? '') !== filterDuration) return false
      if (filterLinked === 'yes' && !c.client_id) return false
      if (filterLinked === 'no' && !!c.client_id) return false
      if (filterOns !== 'all') {
        if (canonicalStatus(c.status) !== 'getekend') return false
        if (filterOns === 'wacht' && (c.tegengetekend_op || !c.klant_tekende_in_app)) return false
        if (filterOns === 'beide' && !c.tegengetekend_op) return false
      }
      if (filterInvoice !== 'all') {
        const a = (c as Contract).afl
        // "Aandacht": getekende contracten met ontbrekende gegevens of resterende acties.
        if (filterInvoice === 'aandacht') { if (!c.signed_at || !a || (a.hoofd === 'volledig_gefactureerd' && !a.afwijking)) return false }
        else if (filterInvoice === 'afwijking') { if (!a?.afwijking) return false }
        else if (a?.hoofd !== filterInvoice) return false
      }
      if (filterMail !== 'all' && (c as Contract).mail_status !== filterMail) return false
      if (dateFrom && (c.created_at ?? '').slice(0, 10) < dateFrom) return false
      if (dateTo && (c.created_at ?? '').slice(0, 10) > dateTo) return false
      return true
    }).map((c) => ({
      ...c,
      zoekExtra: [c.signer_name, c.signer_email, (c as Contract).door ?? '', c.service_slug ? SERVICE_LABELS[c.service_slug] ?? c.service_slug : '', c.template_id ? templateName.get(c.template_id) : '']
        .filter(Boolean).join(' '),
    }))
  }, [contracten, filterClient, filterService, filterTemplate, filterDuration, filterLinked, filterOns, filterInvoice, filterMail, dateFrom, dateTo, templateName])

  // Alles behalve de categorie: daarop tellen we de aantallen per categorie,
  // zodat elke kaart toont hoeveel contracten je krijgt als je erop klikt.
  const basis = useMemo(
    () => bouwKlantmappen(voorgefilterd, { type: filterType, status: filterStatus }).flatMap((m) => m.contracten) as Contract[],
    [voorgefilterd, filterType, filterStatus],
  )
  const perCategorie = useMemo(() => telCategorieen(basis), [basis])
  const mappen = useMemo(
    () => bouwKlantmappen(basis.filter((c) => inCategorie(c, categorie)), { zoek: dq, sorteer }),
    [basis, categorie, dq, sorteer],
  )
  const cijfers = useMemo(() => totalen(mappen), [mappen])
  const zichtbareContracten = useMemo(() => mappen.flatMap((m) => m.contracten), [mappen])
  // Hoeveel contracten heeft elke klant in totaal (zonder filters)?
  const totaalPerKlant = useMemo(() => {
    const m = new Map<string, number>()
    for (const c of contracten) if (c.client_id) m.set(c.client_id, (m.get(c.client_id) ?? 0) + 1)
    return m
  }, [contracten])

  const typeKeuzes = useMemo(() => typeOpties(contracten, contracttypes), [contracten, contracttypes])

  // De zichtbare volgorde (mappen + filters) is wat "vorig/volgend" op de
  // detailpagina volgt. Enkel id's, in de sessie van dit tabblad.
  useEffect(() => {
    bewaarNavigatie(zichtbareContracten.map((c) => c.id), `${zichtbareContracten.length} contracten`)
  }, [zichtbareContracten])

  // Opvolging: enkel lopende contracten (stopgezet/afgerond/verlopen nooit).
  const followUps = useMemo(
    () => contracten.map((c) => ({ c, redenen: opvolgRedenen(c) })).filter((x) => x.redenen.length > 0)
      .sort((a, b) => b.redenen.length - a.redenen.length),
    [contracten],
  )

  /** Na een klik op de status: de lokale kopie bijwerken, zonder te herladen. */
  const looptijdGewijzigd = useCallback((id: string, w: LooptijdWaarde) => {
    setContracten((lijst) => lijst.map((c) => (c.id === id ? { ...c, ...w } : c)))
  }, [])

  const hasActiveFilters = categorie !== 'alle' || filterClient !== 'all' || filterService !== 'all' || filterStatus !== 'all' || filterTemplate !== 'all' || filterType !== 'all' || filterDuration !== 'all' || filterLinked !== 'all' || filterOns !== 'all' || filterInvoice !== 'all' || filterMail !== 'all' || dateFrom !== '' || dateTo !== '' || query.trim() !== ''

  // Eigen weergaven: alle filters samen onder een naam.
  const filtersNu = { categorie: categorie as string, filterClient, filterService, filterStatus, filterTemplate, filterType, filterDuration, filterLinked, filterOns, filterInvoice, filterMail, dateFrom, dateTo, sorteer: sorteer as string, query: query.trim() }
  const zetFilters = (f: typeof filtersNu) => {
    setCategorie(isCategorie(f.categorie) ? f.categorie : 'alle'); setFilterClient(f.filterClient); setFilterService(f.filterService); setFilterStatus(f.filterStatus); setFilterTemplate(f.filterTemplate)
    setFilterType(f.filterType); setFilterDuration(f.filterDuration); setFilterLinked(f.filterLinked); setFilterOns(f.filterOns); setFilterInvoice(f.filterInvoice); setFilterMail(f.filterMail)
    setDateFrom(f.dateFrom); setDateTo(f.dateTo); setSorteer(f.sorteer as Sortering); setQuery(f.query)
  }
  const clearFilters = () => {
    setCategorie('alle')
    setFilterClient('all')
    setFilterService('all')
    setFilterStatus('all')
    setFilterTemplate('all')
    setFilterOns('all')
    setFilterType('all')
    setFilterDuration('all')
    setFilterLinked('all')
    setFilterInvoice('all')
    setFilterMail('all')
    setDateFrom('')
    setDateTo('')
    setQuery('')
  }


  const wissel = useCallback((sleutel: string) => {
    setOpenMappen((p) => (p.includes(sleutel) ? p.filter((x) => x !== sleutel) : [...p, sleutel]))
  }, [])

  const verwijder = async (c: Contract) => {
    const getekend = canonicalStatus(c.status) === 'getekend'
    const vraag = getekend
      ? `"${c.title}" is ONDERTEKEND. Verwijderen? De getekende versie en het certificaat blijven in het contractarchief.`
      : `"${c.title}" definitief verwijderen?`
    if (!(await zekerWeten(vraag))) return
    setVerwijderBezig(c.id)
    try {
      const res = await fetch(`/api/admin/contracts/${c.id}`, {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ force: getekend }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(j.error || 'Verwijderen mislukt')
      toast.success(`Contract "${c.title}" verwijderd.`)
      router.refresh()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Verwijderen mislukt')
    } finally { setVerwijderBezig(null) }
  }

  const sel = 'px-3 py-1.5 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/15 focus:border-gray-900'

  return (
    <div className="space-y-6 animate-fade-in">
      <ContractTabs />
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold">Klantovereenkomsten</h1>
          <p className="text-sm text-gray-500 mt-0.5">
            {cijfers.mappen} klantmap{cijfers.mappen === 1 ? '' : 'pen'} · {cijfers.contracten} van {contracten.length} contracten
          </p>
          {bedrijfChip && <div className="mt-2">{bedrijfChip}</div>}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Link href="/admin/contracts/legal-verzending" className="btn-secondary shrink-0" title="Elk contract apart naar het archiefadres mailen, met pdf en certificaat">
            <Mail className="h-4 w-4" />
            Naar archiefadres
          </Link>
          <ArchiefKnop />
          <Link href="/admin/contracts/new?enkel_ons=1" className="btn-secondary shrink-0" title="Contract van de klant of een andere partij opladen en zelf ondertekenen, zonder tekenlink">
            <PenLine className="h-4 w-4" />
            Zelf ondertekenen
          </Link>
          <Link href="/admin/contracts/new" className="btn-primary shrink-0">
            <Plus className="h-4 w-4" />
            Nieuw contract
          </Link>
        </div>
      </div>

      {/* Categorieën — klikbaar; de aantallen volgen elke statuswijziging meteen */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
        {CATEGORIEEN.map((cat) => {
          const actief = categorie === cat.key
          const kleur = cat.key === 'alle' ? 'text-gray-900'
            : cat.key === 'te_ondertekenen' ? 'text-amber-600'
            : cat.key === 'opvolging' ? 'text-orange-600'
            : LOOPTIJD_INFO[cat.key as Looptijd].tekst
          const stip = cat.key === 'alle' ? 'bg-gray-900'
            : cat.key === 'te_ondertekenen' ? 'bg-amber-500'
            : cat.key === 'opvolging' ? 'bg-orange-500'
            : LOOPTIJD_INFO[cat.key as Looptijd].stip
          return (
            <button
              key={cat.key}
              type="button"
              onClick={() => setCategorie(actief && cat.key !== 'alle' ? 'alle' : cat.key)}
              aria-pressed={actief}
              className={`stat-card text-left transition-shadow ${actief ? 'ring-2 ring-gray-900 bg-gray-50' : 'hover:ring-2 hover:ring-gray-200'}`}
            >
              <div className={`text-2xl font-bold ${kleur}`}>{perCategorie[cat.key]}</div>
              <div className="text-xs text-gray-500 mt-1 flex items-center gap-1.5"><span className={`h-1.5 w-1.5 rounded-full ${stip}`} />{cat.label}</div>
            </button>
          )
        })}
      </div>

      {/* Reminders — opvolging vereist (geen automail) */}
      {followUps.length > 0 && (
        <div className="card-base border-amber-200 bg-amber-50/40">
          <div className="flex items-center gap-2 mb-2">
            <Bell className="h-4 w-4 text-amber-600" />
            <h2 className="text-sm font-semibold text-amber-800">Contracten vereisen opvolging ({followUps.length})</h2>
            {categorie !== 'opvolging' && (
              <button type="button" onClick={() => setCategorie('opvolging')} className="ml-auto text-xs text-amber-800 underline hover:text-black">Toon allemaal</button>
            )}
          </div>
          <div className="space-y-1.5">
            {followUps.slice(0, 6).map(({ c, redenen }) => (
              <Link key={c.id} href={`/admin/contracts/${c.id}`} className="flex items-center justify-between gap-2 py-1.5 px-2 rounded-lg hover:bg-white/70">
                <div className="min-w-0">
                  <div className="text-sm font-medium truncate">{c.title}</div>
                  <div className="text-xs text-gray-500">{c.client?.company_name ?? c.signer_name ?? '—'}</div>
                </div>
                <span className="status-badge shrink-0 bg-amber-100 text-amber-800" title={redenen.join(' · ')}>{redenen[0]}{redenen.length > 1 ? ` +${redenen.length - 1}` : ''}</span>
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* Werkbalk + filters */}
      <div className="card-base">
        <div className="flex items-center gap-2 mb-3 min-h-[30px] flex-wrap">
          <FilterIcon className="h-4 w-4 text-gray-400" />
          <h2 className="text-sm font-semibold text-gray-700">Zoeken & filteren</h2>
          <EigenWeergaven lijst="contracten" stand={filtersNu} standaard={STANDAARD_FILTERS} zet={zetFilters} rustig={['categorie', 'sorteer']} />
          {hasActiveFilters && (
            <button onClick={clearFilters} className="ml-auto text-xs text-gray-500 hover:text-black flex items-center gap-1">
              <X className="h-3 w-3" />
              Reset
            </button>
          )}
        </div>
        {/* Zoeken + de drie hoofdkeuzes van het mappenoverzicht */}
        <div className="grid gap-3 lg:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))] mb-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
            <input {...zoekVeld()}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Zoek op klantnaam, contractnaam of contracttype…"
              className="w-full pl-9 pr-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-gray-900/15 focus:border-gray-900"
            />
          </div>
          <select className={`${sel} w-full`} value={filterType} onChange={(e) => setFilterType(e.target.value)} aria-label="Contracttype">
            <option value="all">Alle contracttypes</option>
            {typeKeuzes.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <select className={`${sel} w-full`} value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} aria-label="Ondertekening">
            <option value="all">Alle ondertekeningsstatussen</option>
            {STATUS_FILTER_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          <select className={`${sel} w-full`} value={sorteer} onChange={(e) => setSorteer(e.target.value as Sortering)} aria-label="Sorteren">
            <option value="klant">Sorteer: klantnaam A→Z</option>
            <option value="aantal">Sorteer: aantal contracten</option>
            <option value="recent">Sorteer: meest recente contract</option>
          </select>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs text-gray-500 mb-1">Klant</label>
            <select className={`${sel} w-full`} value={filterClient} onChange={(e) => setFilterClient(e.target.value)}>
              <option value="all">Alle klanten</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>{c.company_name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Dienst</label>
            <select className={`${sel} w-full`} value={filterService} onChange={(e) => setFilterService(e.target.value)}>
              <option value="all">Alle diensten</option>
              {ALL_SERVICES.map((s) => (
                <option key={s} value={s}>{SERVICE_LABELS[s] ?? s}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Template</label>
            <select className={`${sel} w-full`} value={filterTemplate} onChange={(e) => setFilterTemplate(e.target.value)}>
              <option value="all">Alle templates</option>
              <option value="none">Zonder template</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Contractduur</label>
            <select className={`${sel} w-full`} value={filterDuration} onChange={(e) => setFilterDuration(e.target.value)}>
              <option value="all">Alle duurtypes</option>
              {DURATION_TYPES.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Onze handtekening</label>
            <select className={`${sel} w-full`} value={filterOns} onChange={(e) => setFilterOns(e.target.value)}>
              <option value="all">Alle</option>
              <option value="wacht">Wacht op onze handtekening</option>
              <option value="beide">Door beide partijen getekend</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Gekoppeld aan klant</label>
            <select className={`${sel} w-full`} value={filterLinked} onChange={(e) => setFilterLinked(e.target.value)}>
              <option value="all">Alle</option>
              <option value="yes">Wel gekoppeld</option>
              <option value="no">Los / intern</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Facturatie &amp; aflettering</label>
            <select className={`${sel} w-full`} value={filterInvoice} onChange={(e) => setFilterInvoice(e.target.value)}>
              <option value="all">Alle</option>
              <option value="aandacht">Getekend — nog actie nodig</option>
              <option value="waarde_ontbreekt">Contractwaarde ontbreekt</option>
              <option value="geen_facturen">Geen facturen gekoppeld</option>
              <option value="onvolledig">Facturatie onvolledig ingepland</option>
              <option value="volledig_ingepland">Volledig ingepland</option>
              <option value="volledig_gefactureerd">Volledig gefactureerd</option>
              <option value="afwijking">Afwijking controleren</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Contractmail</label>
            <select className={`${sel} w-full`} value={filterMail} onChange={(e) => setFilterMail(e.target.value)}>
              <option value="all">Alle</option>
              {(Object.keys(MAIL_STATUS) as MailStatus[]).map((k) => <option key={k} value={k}>{MAIL_STATUS[k].label}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Aangemaakt vanaf</label>
            <input type="date" className={`${sel} w-full`} value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Aangemaakt tot</label>
            <input type="date" className={`${sel} w-full`} value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
          </div>
        </div>
      </div>

      {/* Filters actief? Dan altijd zeggen hoeveel er verborgen is — anders lijkt een
          contract "verdwenen" terwijl het enkel weggefilterd is. */}
      {hasActiveFilters && zichtbareContracten.length < contracten.length && (
        <div className="flex items-center gap-2 flex-wrap rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
          <FilterIcon className="h-4 w-4 shrink-0" />
          <span>Filters actief: je ziet <b>{zichtbareContracten.length}</b> van de <b>{contracten.length}</b> contracten.</span>
          <button type="button" onClick={clearFilters} className="ml-auto btn-secondary text-xs"><X className="h-3.5 w-3.5" />Alles tonen</button>
        </div>
      )}

      {/* Klantmappen */}
      {mappen.length === 0 ? (
        <div className="bg-white border border-gray-200 rounded-xl shadow-sm text-center py-16 text-gray-400">
          <FileText className="h-8 w-8 mx-auto mb-3 opacity-30" />
          <p className="text-sm">
            {contracten.length === 0 ? 'Nog geen contracten — maak het eerste contract aan.' : 'Geen resultaten voor deze zoekopdracht of filters.'}
          </p>
          {contracten.length === 0 ? (
            <Link href="/admin/contracts/new" className="btn-primary mt-4 inline-flex">
              <Plus className="h-4 w-4" />
              Eerste contract aanmaken
            </Link>
          ) : (
            <button onClick={clearFilters} className="btn-secondary mt-4 inline-flex">
              <X className="h-4 w-4" />
              Filters wissen
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {mappen.map((map) => {
            const geopend = openMappen.includes(map.sleutel) || (dq.trim() !== '' && map.treffers.length > 0) || (categorie !== 'alle' && !openMappen.includes(`dicht:${map.sleutel}`))
            const treffers = new Set(map.treffers)
            return (
              <div key={map.sleutel} className="bg-white border border-gray-200 rounded-xl shadow-sm overflow-hidden">
                {/* Mapkop */}
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => (categorie !== 'alle' ? wissel(`dicht:${map.sleutel}`) : wissel(map.sleutel))}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (categorie !== 'alle') wissel(`dicht:${map.sleutel}`); else wissel(map.sleutel) } }}
                  aria-expanded={geopend}
                  className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-gray-50 transition-colors"
                >
                  <ChevronRight className={`h-4 w-4 text-gray-400 shrink-0 transition-transform ${geopend ? 'rotate-90' : ''}`} />
                  {geopend
                    ? <FolderOpen className="h-5 w-5 text-gray-500 shrink-0" />
                    : <Folder className="h-5 w-5 text-gray-400 shrink-0" />}
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold truncate">
                      {map.klantId
                        ? map.klantNaam
                        : <span className="text-gray-600 italic">{map.klantNaam}</span>}
                    </div>
                    <div className="text-xs text-gray-500 mt-0.5 flex items-center gap-x-3 gap-y-0.5 flex-wrap">
                      <span className="px-1.5 py-0.5 rounded bg-gray-100 text-gray-700 font-medium">{map.aantal} contract{map.aantal === 1 ? '' : 'en'}</span>
                      <MapVerdeling verdeling={verdeling(map.contracten as Contract[])} />
                      <span>Laatste: {map.laatsteDatum ? formatDate(map.laatsteDatum) : '—'}</span>
                      {map.klantId && (totaalPerKlant.get(map.klantId) ?? 0) > map.aantal && (
                        <button type="button" onClick={(e) => { e.stopPropagation(); clearFilters() }} className="text-amber-700 underline hover:text-black" title="Er zijn contracten van deze klant verborgen door de filters">
                          +{(totaalPerKlant.get(map.klantId) ?? 0) - map.aantal} verborgen door filters
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Mapinhoud */}
                {geopend && (
                  <div className="border-t border-gray-100">
                    <div className="overflow-x-auto">
                      <KaartTabel><table className="w-full min-w-[960px]">
                        <thead className="bg-gray-50 border-b border-gray-200">
                          <tr>
                            <th className="table-th">Contract</th>
                            <th className="table-th">Contracttype</th>
                            <th className="table-th">Status</th>
                            <th className="table-th">Ondertekening</th>
                            <th className="table-th">Facturen</th>
                            <th className="table-th">Start</th>
                            <th className="table-th">Einde</th>
                            <th className="table-th">Ondertekend</th>
                            <th className="table-th">Acties</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                          {map.contracten.map((raw) => {
                            const c = raw as Contract
                            const style = statusInfo(c.status)
                            const type = typeVanContract(c.contract_type)
                            const treffer = treffers.has(c.id)
                            return (
                              <tr key={c.id} className={`transition-colors ${treffer ? 'bg-gray-100 hover:bg-gray-200' : 'hover:bg-gray-50'}`}>
                                <td className="table-td">
                                  <Link href={`/admin/contracts/${c.id}`} className="font-medium hover:text-black">
                                    {c.title}
                                  </Link>
                                  <span className="ml-1.5 align-middle"><BedrijfLabel bedrijf={c.bedrijf} /></span>
                                  <div className="text-xs text-gray-400 mt-0.5">
                                    {[c.service_slug ? SERVICE_LABELS[c.service_slug] ?? c.service_slug : null, c.verantwoordelijke ? `verantwoordelijke ${c.verantwoordelijke}` : null, c.door ? `door ${c.door}` : null].filter(Boolean).join(' · ')}
                                  </div>
                                  {categorie === 'opvolging' && (
                                    <div className="text-[11px] text-orange-700 mt-0.5">{opvolgRedenen(c).join(' · ')}</div>
                                  )}
                                </td>
                                <td className="table-td">
                                  <span className={`status-badge ${isNietToegewezen(type) ? 'bg-amber-100 text-amber-700' : 'bg-gray-100 text-gray-600'}`}>{type}</span>
                                </td>
                                <td className="table-td">
                                  <LooptijdKiezer contractId={c.id} waarde={c} onGewijzigd={(w) => looptijdGewijzigd(c.id, w)} />
                                </td>
                                <td className="table-td">
                                  <span className={`status-badge ${style.cls}`}>{style.label}</span>
                                  {c.klant_geopend_op && <div className="text-[10px] text-gray-500 mt-1 whitespace-nowrap">{geopendTekst(c.klant_geopend_op)}</div>}
                                  {canonicalStatus(c.status) === 'getekend' && (c.tegengetekend_op
                                    ? <div className="text-[10px] text-green-700 mt-1 whitespace-nowrap">Door beide partijen</div>
                                    : c.klant_tekende_in_app && <a href={`/admin/contracts/${c.id}/tegentekenen`} onClick={(e) => e.stopPropagation()} className="mt-1 inline-flex whitespace-nowrap rounded-full border border-amber-300 bg-amber-50 px-1.5 text-[10px] font-medium text-amber-900 hover:bg-amber-100">Wacht op onze handtekening{isTegentekenaar(c.verantwoordelijke) ? ` (${c.verantwoordelijke})` : ''}</a>)}
                                  {c.mail_status && c.mail_status !== 'niet' && <div className="mt-1"><span title={MAIL_STATUS[c.mail_status].uitleg} className={`inline-flex rounded-full border px-1.5 text-[10px] font-medium ${MAIL_STATUS[c.mail_status].cls}`}>{MAIL_STATUS[c.mail_status].label}</span></div>}
                                </td>
                                <td className="table-td">
                                  {c.afl ? (
                                    <div className="space-y-0.5">
                                      <div className="flex flex-wrap gap-1"><AflBadgeChip badge={c.afl.hoofd} klein />{c.afl.afwijking && <AflBadgeChip badge="afwijking" klein />}</div>
                                      {c.afl.waarde !== null && <div className="text-[10px] text-gray-500 tabular-nums" title={c.afl.effectief !== undefined && c.afl.effectief !== null && c.afl.effectief !== c.afl.waarde ? `Al gefactureerd / effectief uit te voeren (contractwaarde ${formatEuro(c.afl.waarde)}, excl. btw)` : 'Al gefactureerd / contractwaarde (excl. btw)'}>{formatEuro(c.afl.gefactureerd)} / {formatEuro(c.afl.effectief ?? c.afl.waarde)}{c.afl.effectief !== undefined && c.afl.effectief !== null && c.afl.effectief !== c.afl.waarde ? ' *' : ''}</div>}
                                    </div>
                                  ) : <span className="text-xs text-gray-300">—</span>}
                                </td>
                                <td className="table-td text-gray-500">{c.start_date ? formatDate(c.start_date) : '—'}</td>
                                <td className="table-td text-gray-500">{c.end_date ? formatDate(c.end_date) : '—'}</td>
                                <td className="table-td text-gray-500">{c.signed_at ? formatDate(c.signed_at) : '—'}</td>
                                <td className="table-td">
                                  <div className="flex items-center gap-2 whitespace-nowrap">
                                    <Link href={`/admin/contracts/${c.id}`} className="text-xs text-gray-500 hover:text-black underline">
                                      Bekijken
                                    </Link>
                                    {['verzonden', 'geopend'].includes(canonicalStatus(c.status)) && (
                                      <a href={`/sign/${c.access_token}`} target="_blank" rel="noreferrer" className="text-xs text-blue-600 hover:underline">
                                        Signelink
                                      </a>
                                    )}
                                    <a
                                      href={`/api/admin/contracts/${c.id}/download?type=${canonicalStatus(c.status) === 'getekend' ? 'signed' : 'original'}`}
                                      className="text-gray-400 hover:text-black"
                                      title="PDF downloaden"
                                    >
                                      <Download className="h-3.5 w-3.5" />
                                    </a>
                                    <button
                                      type="button"
                                      onClick={() => void verwijder(c)}
                                      disabled={verwijderBezig === c.id}
                                      className="text-gray-400 hover:text-red-600 disabled:opacity-50"
                                      title="Contract verwijderen"
                                    >
                                      {verwijderBezig === c.id
                                        ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                        : <Trash2 className="h-3.5 w-3.5" />}
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table></KaartTabel>
                    </div>
                    <div className="px-4 py-3 border-t border-gray-100 bg-gray-50/60">
                      <Link
                        href={map.sleutel === ZONDER_KLANT ? '/admin/contracts/new' : `/admin/contracts/new?client=${map.klantId}`}
                        className="btn-secondary text-xs"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Nieuw contract{map.sleutel === ZONDER_KLANT ? '' : ' voor deze klant'}
                      </Link>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
