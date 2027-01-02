'use client'

import { zetPaginas, type Pagina } from '@/lib/paginas-register'
import { BedrijfSchakelaar } from './bedrijf-schakelaar'
import type { BedrijfFilter } from '@/lib/bedrijven/model'
import { sectieInWeergave, itemInWeergave, zonderDubbeleLinks } from '@/lib/bedrijven/zijbalk-weergave'
import { PersoonFoto } from '@/components/admin/persoon-foto'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { uitloggen } from '@/lib/uitloggen'
import { cn } from '@/lib/utils'
import {
  LayoutDashboard, Users, FileText, UserSquare2, ArrowLeftRight, TrendingUp,
  LogOut, ChevronDown, Globe, Calendar, Briefcase, RefreshCcw, Menu, X,
  Info, Camera, ClipboardList, BookOpen, CalendarDays, ShoppingCart, FileInput, Landmark, Mail, Receipt, Newspaper, Rocket, CalendarClock, BarChart3, KanbanSquare,
  FolderUp, Settings, ClipboardPen, Contact, Timer, Video, Building2, FileSignature, ScrollText, Wallet, PackageCheck,
  CalendarRange, MonitorSmartphone,
  PhoneCall,
  Target,
} from 'lucide-react'
import { canSeeModule } from '@/lib/staff'
import { DISABLED_MODULE_KEYS } from '@/lib/features'
import { OpslagMeter } from './opslag-meter'
import { moduleBeschikbaar, MODULE_DASHBOARD_KEY, type AlleInstellingen, type Rol } from '@/lib/instellingen/model'
import { useEffect, useState } from 'react'
import { useRefresh } from '@/lib/use-refresh'
import { Woordmerk } from '@/components/logo'
import { ThemaSchakelaar } from '@/components/thema-schakelaar'

type NavChild = { label: string; href: string; icon: React.ElementType; exact?: boolean; nietIn?: 'nextgenmedia' | 'nextgensolutions' }
type NavEntry = {
  label: string
  href: string
  icon: React.ElementType
  exact?: boolean
  module?: string
  /** Tweede module die het item ook zichtbaar maakt (gedeelde pagina, zie lib/staff.ts). */
  ookModule?: string
  /** Nog meer modules die het item zichtbaar maken (één volstaat). */
  ookModules?: string[]
  adminOnly?: boolean
  children?: NavChild[]
  /** Sleutel uit /api/admin/badges: toont een rood telbolletje. */
  badge?: string
  /** Enkel in de weergave Agency (30 nov 2026): niet bij Media of Solutions, tenzij je aan één bedrijf vastzit. */
  alleenAgency?: boolean
  /** Niet in de weergave van dit bedrijf (bv. Werkopdrachten zijn van Media). */
  nietIn?: 'nextgenmedia' | 'nextgensolutions'
  /** Ook in de weergave Media of Solutions, gefilterd op dat bedrijf (2 dec 2026). */
  ookPerBedrijf?: boolean
}
/** `open`: standaard opengeklapt (de dagelijkse secties). De andere klap je open met een klik; de keuze wordt onthouden. */
/** `bedrijf`: de sectie hoort enkel bij dat bedrijf en staat enkel in de weergave van dat bedrijf (30 nov 2026: niet in Agency). */
type NavSection = { title?: string; items: NavEntry[]; open?: boolean; bedrijf?: 'nextgenmedia' | 'nextgensolutions' }

// Gegroepeerd per thema zodat de zijbalk overzichtelijk blijft. Volgorde binnen
// een sectie = werkvolgorde. Gating (module/adminOnly) blijft per item behouden.
const SECTIONS: NavSection[] = [
  {
    // Elke dag: het overzicht, de agenda en de meetings samen.
    items: [
      { label: 'Command Center', href: '/admin', icon: LayoutDashboard, exact: true },
      { label: 'Agenda', href: '/admin/agenda', icon: CalendarRange, module: 'agenda' },
      { label: 'Meeting Inplanner', href: '/admin/meetings', icon: Video, module: 'meetings', ookModule: 'sales' },
    ],
  },
  {
    // Algemeen, voor beide bedrijven (Agency): klanten, de pipeline en alles wat getekend wordt.
    title: 'Klanten & legal',
    open: true,
    items: [
      { label: 'Klanten',     href: '/admin/clients',    icon: Users, module: 'clients', ookPerBedrijf: true },
      // Eén pipeline voor leads en projecten van beide bedrijven, tot het werk start (heette tot 30 nov 2026 Projecten).
      // Aanvragen staat niet meer in de zijbalk (30 nov 2026): aanvragen komen via de websites in de pipeline.
      { label: 'Pipeline',    href: '/admin/opdrachten', icon: KanbanSquare, module: 'opdrachten', ookPerBedrijf: true },
      { label: 'Offertes',    href: '/admin/offertes',   icon: FileSignature, module: 'offertes', ookPerBedrijf: true },
      { label: 'Klantovereenkomsten',  href: '/admin/contracts',  icon: FileText, module: 'contracts', ookPerBedrijf: true },
      // Eigen contracten van NextGenMedia (huur, verzekeringen, NDA's …) met e-sign; enkel zaakvoerders.
      { label: 'Contractbibliotheek', href: '/admin/algemene-contracten', icon: ScrollText, module: 'algemene_contracten', adminOnly: true },
    ],
  },
  {
    // Verkoop (15 dec 2026): cold calling vanuit bellijsten en de cijfers ervan.
    title: 'Verkoop',
    open: true,
    items: [
      { label: 'Bellijsten', href: '/admin/bellijsten', icon: PhoneCall, module: 'sales' },
      { label: 'Statistieken', href: '/admin/verkoopstatistieken', icon: BarChart3, module: 'verkoop_statistieken' },
    ],
  },
  {
    // Het werk van NextGenMedia: plannen, maken en opleveren.
    title: 'NextGenMedia',
    bedrijf: 'nextgenmedia',
    open: true,
    items: [
      // De pipeline van Media (3 dec 2026): dezelfde Pipeline, in deze weergave gefilterd op NextGenMedia.
      { label: 'Pipeline', href: '/admin/opdrachten', icon: KanbanSquare, module: 'opdrachten' },
      // Het werk na de pipeline: elk project in uitvoering, per dienst met eigen fases (30 nov 2026).
      { label: 'Projecten', href: '/admin/projecten/media', icon: Briefcase, module: 'projecten' },
      { label: 'Planning Media', href: '/admin/contentplanning', icon: CalendarDays, module: 'info' },
      // De contentkalenders per klant (ingeplande posts, feedback van de klant).
      { label: 'Social media', href: '/admin/services/social-media', icon: Calendar, module: 'content' },
      // De Shoot planner staat niet meer in de zijbalk (30 nov 2026): shoots plan je in de agenda. De pagina blijft bestaan.
      { label: 'Opleveringen', href: '/admin/opleveringen', icon: PackageCheck, module: 'opleveringen' },
      { label: 'Metricool', href: '/admin/metricool', icon: CalendarClock, module: 'metricool', exact: true },
      // Enkel nog onderhoud: wanneer start en loopt elk onderhoudscontract af.
      { label: 'Website-onderhoud', href: '/admin/services/website', icon: Globe, module: 'content' },
      {
        label: 'Blogs', href: '/admin/blog-calendar', icon: Newspaper, module: 'blogs',
        children: [
          { label: 'Projecten', href: '/admin/blogaccounts',  icon: Newspaper },
          { label: 'Kalender',  href: '/admin/blog-calendar', icon: CalendarDays },
        ],
      },
      { label: 'Klantuploads', href: '/admin/uploads', icon: FolderUp, module: 'uploads' },
      { label: 'Formulieren', href: '/admin/formulieren', icon: ClipboardPen, module: 'formulieren' },
      { label: 'Materiaalbeheer', href: '/admin/materiaal', icon: Camera, module: 'materiaal' },
    ],
  },
  {
    // Het werk van NextGenSolutions. De verkoop loopt in de gewone Pipeline; de oude
    // pipeline van Solutions (/admin/nextgensolutions) staat niet meer in de zijbalk (30 nov 2026).
    title: 'NextGenSolutions',
    bedrijf: 'nextgensolutions',
    open: true,
    items: [
      // Levering en Cijfers staan niet meer in de zijbalk (30 nov 2026): Projecten is het werk, Facturen (gefilterd op
      // Solutions) de cijfers. Care en auditrapporten open je vanaf het bord; de pagina's blijven bestaan.
      // De pipeline van Solutions (3 dec 2026): dezelfde Pipeline, in deze weergave gefilterd op NextGenSolutions.
      { label: 'Pipeline', href: '/admin/opdrachten', icon: KanbanSquare, module: 'opdrachten' },
      { label: 'Projecten', href: '/admin/projecten/solutions', icon: Briefcase, module: 'projecten', ookModules: ['ngs_levering', 'nextgensolutions'] },
    ],
  },
  {
    // Facturatie en geld: facturen, cijfers, aankopen, vesting en de vennoten.
    title: 'Financieel',
    items: [
      { label: 'Facturen', href: '/admin/invoices',      icon: Receipt, module: 'invoices', ookPerBedrijf: true },
      { label: 'Financiën', href: '/admin/revenue/omzet', icon: TrendingUp, module: 'finance' },
      { label: 'Omzetrapportage', href: '/admin/revenue/rapportage', icon: BarChart3, module: 'finance' },
      // Financiële planning (24 dec 2026): cashflow, winst, lonen, belastingen en advies, enkel zaakvoerders.
      { label: 'Financiële planning', href: '/admin/financiele-planning', icon: Target, module: 'financiele_planning', adminOnly: true, alleenAgency: true },
      // Aankopen, Vesting en Uitgaven vennoten horen bij Agency: niet in de weergave Media of Solutions (30 nov 2026).
      { label: 'Aankopen', href: '/admin/purchases',     icon: ShoppingCart, module: 'purchases', alleenAgency: true },
      { label: 'Aankoopfacturen', href: '/admin/aankoopfacturen', icon: FileInput, module: 'aankoopfacturen', adminOnly: true, alleenAgency: true },
      // Boekhouding & Fiscaal (20 dec 2026): fiscale deadlines van de eenmanszaak en de BV, enkel zaakvoerders.
      { label: 'Boekhouding & Fiscaal', href: '/admin/fiscaal', icon: Landmark, module: 'fiscaal', adminOnly: true, alleenAgency: true },
      { label: 'Vesting',  href: '/admin/vesting',       icon: Rocket, module: 'vesting', alleenAgency: true },
      { label: 'Uitgaven vennoten', href: '/admin/vennoten', icon: Wallet, module: 'vennoten', adminOnly: true, alleenAgency: true },
    ],
  },
  // Founders of Flanders en Onze partners staan niet meer in de zijbalk (30 nov 2026). Onze partners blijft
  // zichtbaar in de klantapp; de pagina's en gegevens blijven bestaan.
  {
    title: 'Team & partners',
    items: [
      // Personeel = iedereen die voor ons werkt: dossiers, planning, uren, kosten
      // en (voor hoofdbeheerders) de logins met rollen en modules.
      { label: 'Personeel', href: '/admin/personeel', icon: Contact, module: 'personeel', adminOnly: true },
      // Werkopdrachten voor medewerkers: briefing, taken, deadlines, uren. Zij werken erin via Mijn werk.
      { label: 'Werkopdrachten', href: '/admin/werkopdrachten', icon: ClipboardList, module: 'werkopdrachten', nietIn: 'nextgensolutions' },
      { label: 'Kantoor', href: '/admin/kantoor', icon: Building2, module: 'kantoor' },
      { label: 'Partners',    href: '/admin/partners',    icon: UserSquare2, module: 'partners' },
      { label: 'Opdrachten partners', href: '/admin/assignments', icon: Briefcase, module: 'assignments' },
      { label: 'Settlements', href: '/admin/settlements', icon: ArrowLeftRight, module: 'settlements' },
    ],
  },
  {
    title: 'Overig',
    items: [
      { label: 'E-mailcenter', href: '/admin/email', icon: Mail, module: 'email' },
      // Remote control (13 dec 2026): je eigen laptop overnemen vanaf je gsm.
      { label: 'Remote control', href: '/admin/remote', icon: MonitorSmartphone, module: 'remote' },
      {
        label: 'Informatief', href: '/admin/informatief', icon: Info, module: 'info',
        children: [
          { label: 'Werkinstructies', href: '/admin/informatief', icon: BookOpen },
          { label: 'Onboarding Info', href: '/admin/onboarding',   icon: ClipboardList, nietIn: 'nextgensolutions' },
        ],
      },
    ],
  },
]

function NavItem({
  item,
  onNavigate,
  badge = 0,
}: {
  item: NavEntry
  onNavigate: () => void
  /** Aantal voor het rode bolletje; 0 = niets tonen. */
  badge?: number
}) {
  const pathname = usePathname()
  const [open, setOpen] = useState(() =>
    item.children?.some((c) => pathname.startsWith(c.href)) || pathname.startsWith(item.href)
  )
  const isActive = item.exact ? pathname === item.href : pathname.startsWith(item.href)
  const Icon = item.icon

  if (item.children) {
    return (
      <div>
        <button
          onClick={() => setOpen(!open)}
          className={cn('sidebar-item w-full justify-between', isActive && 'active')}
        >
          <span className="flex items-center gap-3">
            <Icon className="h-4 w-4 shrink-0" />
            {item.label}
          </span>
          <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')} />
        </button>
        {open && (
          <div className="ml-5 mt-1 space-y-0.5 border-l border-black/[0.06] pl-2">
            {item.children.map((child) => (
              <Link
                key={child.href}
                href={child.href}
                prefetch={false}
                onClick={onNavigate}
                className={cn('sidebar-item text-xs', (child.exact ? pathname === child.href : pathname.startsWith(child.href)) && 'active')}
              >
                <child.icon className="h-3.5 w-3.5 shrink-0" />
                {child.label}
              </Link>
            ))}
          </div>
        )}
      </div>
    )
  }

  return (
    // prefetch={false} — ZONDER dit haalde de browser bij elke adminpagina
    // ALLE 34 menu-items vooruit op. Elke adminpagina is force-dynamic en er is
    // geen loading.tsx, dus zo'n vooruitgehaalde pagina wordt VOLLEDIG op de
    // server gerenderd, mét al zijn databasequery's. Eén keer inloggen zette
    // daardoor ~25 volledige paginarenders tegelijk in gang — genoeg om op het
    // gratis Supabase-plan de middleware te laten vastlopen (MIDDLEWARE_-
    // INVOCATION_TIMEOUT, en dan is de hele app onbereikbaar).
    <Link
      href={item.href}
      prefetch={false}
      onClick={onNavigate}
      className={cn('sidebar-item', isActive && 'active')}
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span className="flex-1">{item.label}</span>
      {/* Rood telbolletje: iets is te laat en vraagt aandacht. */}
      {badge > 0 && (
        <span key={badge}
          title={`${badge} ${badge === 1 ? 'opdracht is' : 'opdrachten zijn'} te laat`}
          className="m-plof ml-auto min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center">
          {badge > 99 ? '99+' : badge}
        </span>
      )}
    </Link>
  )
}

export function AdminSidebar({ allowedModules, isEmployee = false, naam, email, fotoVersie = null, instellingen, rol = 'hoofdbeheerder', verborgenPersoonlijk = [], toonInstellingen = false, mijnWerk = false, bedrijfFilter = 'alles', bedrijfVast = false }: {
  allowedModules?: string[]
  isEmployee?: boolean
  /** Voornaam van wie er ingelogd is — voor de begroeting bovenaan. */
  naam?: string
  /** Het e-mailadres eronder: het harde antwoord op "welk account is dit?". */
  email?: string
  /** Eigen profielfoto (Mijn account); null = initiaal. */
  fotoVersie?: string | null
  /** Centrale instellingen (globale zichtbaarheid + toegang per rol). Zonder = alles zoals vroeger. */
  instellingen?: Pick<AlleInstellingen, 'modules' | 'rechten'>
  rol?: Rol
  /** Tabbladen die deze gebruiker enkel voor zichzelf verborg. */
  verborgenPersoonlijk?: string[]
  /** Knop "Instellingen" onderaan tonen (hoofdbeheerder, of beheerder met dat recht). */
  toonInstellingen?: boolean
  /** Heeft deze login een personeelsdossier? Dan staat "Mijn werk" (inklokken, planning) bovenaan. */
  mijnWerk?: boolean
  /** Eigen weergave Alles / Media / Solutions (verbeterplan fase 1). */
  bedrijfFilter?: BedrijfFilter
  /** Fase 4: enkel toegang tot één bedrijf, dan staat de weergave vast. */
  bedrijfVast?: boolean
} = {}) {
  const { refresh, spinning } = useRefresh()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [fotoKapot, setFotoKapot] = useState(false)
  useEffect(() => { setFotoKapot(false) }, [fotoVersie])
  // Telbolletjes. Los van de rest opgehaald: haperen ze, dan staat het menu er
  // gewoon zonder — een bolletje is nooit de reden om navigatie op te houden.
  const [badges, setBadges] = useState<Record<string, number>>({})
  // Enkel opvragen als een menu-item een bolletje kan hebben (nu geen enkel).
  const heeftBolletjes = SECTIONS.some((sectie) => sectie.items.some((it) => !!it.badge))
  useEffect(() => {
    if (!heeftBolletjes) return
    let levend = true
    fetch('/api/admin/badges')
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (levend && j) setBadges(j) })
      .catch(() => { /* stil */ })
    return () => { levend = false }
  }, [heeftBolletjes])

  // Werknemer ziet enkel toegestane modules; admin (allowedModules undefined) ziet alles.
  const padNu = usePathname() ?? ''
  const canSee = (item: NavEntry): boolean => {
    if (item.ookModules?.length) return [item.module, ...item.ookModules].some((m) => canSee({ ...item, module: m, ookModules: undefined }))
    if (item.ookModule) return canSee({ ...item, ookModule: undefined }) || canSee({ ...item, module: item.ookModule, ookModule: undefined })
    // Uitgeschakelde features (lib/features.ts) tonen we voor niemand — ook niet
    // voor admin; de middleware blokkeert die paden sowieso.
    if (item.module && DISABLED_MODULE_KEYS.includes(item.module)) return false
    if (item.adminOnly && isEmployee) return false
    // Centrale instellingen: globaal verborgen wint van alles; daarna toegang
    // per rol; daarna de persoonlijke keuze van de gebruiker zelf.
    const sleutel = item.module ?? (item.href === '/admin' ? MODULE_DASHBOARD_KEY : item.href === '/admin/werknemers' ? 'werknemers' : null)
    if (instellingen && sleutel && !moduleBeschikbaar(instellingen, { rol, modules: allowedModules ?? null }, sleutel)) return false
    if (sleutel && verborgenPersoonlijk.includes(sleutel)) return false
    if (!item.module || !allowedModules) return true
    return canSeeModule(allowedModules, item.module)
  }
  // Volgorde uit Instellingen → Tabbladen (standaard = de volgorde hieronder).
  const volgordeVan = (item: NavEntry): number => {
    const k = item.module ?? (item.href === '/admin' ? MODULE_DASHBOARD_KEY : item.href === '/admin/werknemers' ? 'werknemers' : null)
    const v = k ? instellingen?.modules[k]?.volgorde : undefined
    return typeof v === 'number' ? v : Number.MAX_SAFE_INTEGER
  }
  // Hoort een item in deze weergave? Wie aan één bedrijf vastzit, houdt zijn items zoals ze waren.

  // Weergave Agency: alles behalve de secties van NextGenMedia en NextGenSolutions (30 nov 2026).
  // Weergave Media of Solutions (2 dec 2026): enkel Command Center, Agenda, Meeting Inplanner en de
  // sectie van dat bedrijf, met Pipeline (gefilterd op dat bedrijf, 3 dec 2026). Wie aan één bedrijf vastzit, houdt alles.
  const sectiesVoor = (filter: BedrijfFilter) => zonderDubbeleLinks(SECTIONS
    .filter((s) => sectieInWeergave(s, filter, bedrijfVast))
    .map((s) => ({
      title: s.title,
      bedrijf: s.bedrijf,
      open: s.open ?? false,
      items: s.items.filter(canSee).filter((it) => itemInWeergave(s, it, filter, bedrijfVast))
        // Een onderdeel van een ander bedrijf (bv. Onboarding Info = Media) niet in de weergave of bij wie vastzit aan het andere.
        .map((it) => (it.children ? { ...it, children: it.children.filter((c) => !c.nietIn || c.nietIn !== filter) } : it))
        .map((it, i) => [it, i] as const).sort((a, b) => (volgordeVan(a[0]) - volgordeVan(b[0])) || (a[1] - b[1])).map(([it]) => it),
    })))
    .filter((s) => s.items.length > 0)
  // De weergave verandert meteen bij een klik (2 dec 2026): niet wachten op de server om de zijbalk om te zetten.
  const [weergave, setWeergave] = useState<BedrijfFilter>(bedrijfFilter)
  useEffect(() => { setWeergave(bedrijfFilter) }, [bedrijfFilter])
  const visibleSections = sectiesVoor(weergave)
  // Per weergave de links in de zijbalk: de schakelaar weet zo of de huidige pagina in de nieuwe weergave staat.
  const linksPerWeergave = Object.fromEntries(
    (['alles', 'nextgenmedia', 'nextgensolutions'] as BedrijfFilter[]).map((f) => [f, sectiesVoor(f).flatMap((s) => s.items.flatMap((it) => [it.href, ...(it.children ?? []).map((c) => c.href)]))]),
  ) as Record<BedrijfFilter, string[]>

  // Cmd/Ctrl+K kent dezelfde pagina's: alles wat deze gebruiker in een van de weergaven mag openen.
  const alleSecties = (bedrijfVast ? [weergave] : (['alles', 'nextgenmedia', 'nextgensolutions'] as BedrijfFilter[])).flatMap(sectiesVoor)
  useEffect(() => {
    const per = new Map<string, Pagina>()
    for (const s of alleSecties) for (const it of s.items) for (const x of [it, ...(it.children ?? [])]) if (!per.has(x.href)) per.set(x.href, { href: x.href, label: x.label, sectie: s.title })
    if (toonInstellingen) per.set('/admin/instellingen', { href: '/admin/instellingen', label: 'Instellingen' })
    per.set('/admin/account', { href: '/admin/account', label: 'Mijn account' })
    zetPaginas([...per.values()])
  })

  const closeMobile = () => setMobileOpen(false)

  // In- en uitgeklapte secties: standaard enkel de dagelijkse; de sectie van de huidige pagina staat altijd open.
  const [sectieKeuze, setSectieKeuze] = useState<Record<string, boolean>>({})
  useEffect(() => {
    try { const v = JSON.parse(localStorage.getItem('ngm-zijbalk-secties') ?? '{}'); if (v && typeof v === 'object') setSectieKeuze(v) } catch { /* geen opslag */ }
  }, [])
  const isHier = (item: NavEntry) => (item.exact ? padNu === item.href : padNu.startsWith(item.href)) || !!item.children?.some((c) => padNu.startsWith(c.href))
  const sectieOpen = (sec: { title?: string; open: boolean; items: NavEntry[] }) =>
    !sec.title || sec.items.some(isHier) || (sectieKeuze[sec.title] ?? sec.open)
  const wisselSectie = (titel: string, nu: boolean) => {
    const v = { ...sectieKeuze, [titel]: !nu }
    setSectieKeuze(v)
    try { localStorage.setItem('ngm-zijbalk-secties', JSON.stringify(v)) } catch { /* geen opslag */ }
  }

  return (
    <>
      {/* ── Gsm, werknemers (zonder bovenbalk): vaste balk achter de menuknop ── */}
      {isEmployee && <div className="md:hidden fixed top-0 inset-x-0 z-30 h-[60px] glas border-x-0 border-t-0" />}

      {/* ── Mobile hamburger button ── */}
      <button
        className={cn('md:hidden fixed top-2.5 left-3 z-50 h-10 w-10 flex items-center justify-center rounded-full glas shadow-md text-gray-900', mobileOpen && 'hidden')}
        onClick={() => setMobileOpen(true)}
        aria-label="Menu openen"
      >
        <Menu className="h-5 w-5" />
      </button>

      {/* ── Backdrop ── */}
      {mobileOpen && (
        <div
          className="md:hidden fixed inset-0 bg-black/40 z-40"
          onClick={closeMobile}
        />
      )}

      {/* ── Sidebar panel ── */}
      <aside
        className={cn(
          'fixed left-3 top-3 bottom-3 w-[240px] max-w-[calc(100vw-24px)] glas rounded-[18px] shadow-xl text-gray-700 flex flex-col z-40 overflow-hidden',
          'transition-transform duration-300 ease-in-out',
          'md:translate-x-0',
          mobileOpen ? 'translate-x-0' : '-translate-x-[110%]',
        )}
      >
        {/* Logo + close */}
        <div className="px-5 pt-5 pb-3">
          <div className="flex items-center gap-3">
            <div className="flex-1 min-w-0">
              <Woordmerk className="h-[30px]" />
            </div>
            {/* Refresh */}
            <button
              onClick={refresh}
              disabled={spinning}
              title="Pagina vernieuwen"
              className="h-8 w-8 flex items-center justify-center rounded-full text-gray-500 hover:bg-white hover:text-gray-900 hover:shadow-sm transition-colors"
            >
              <RefreshCcw className={cn('h-3.5 w-3.5', spinning && 'animate-spin')} />
            </button>
            {/* Close (mobile) */}
            <button
              onClick={closeMobile}
              className="md:hidden h-8 w-8 flex items-center justify-center rounded-full text-gray-500 hover:bg-white hover:text-gray-900"
              aria-label="Menu sluiten"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* WIE ZIT HIER?
            Op een gedeelde laptop, of met twee accounts naast elkaar, wil je in
            één oogopslag zien namens wie je werkt — zeker bij het bellen, waar
            een lead aan de verkeerde setter toegewezen raakt als je het
            misgokt. Daarom de voornaam groot en het e-mailadres eronder: de
            naam voor het gemak, het adres als het harde antwoord. */}
        {(naam || email) && (
          <Link href="/admin/account" prefetch={false} onClick={closeMobile} title="Mijn account"
            className={cn('mx-3 mb-1 px-3 py-2.5 rounded-2xl bg-white/60 border border-white/80 flex items-center gap-2.5 hover:bg-white transition-colors', padNu.startsWith('/admin/account') && 'bg-white')}>
            <span className="h-8 w-8 shrink-0 rounded-full bg-white text-gray-900 shadow-sm flex items-center justify-center text-sm font-semibold overflow-hidden">
              {fotoVersie && !fotoKapot
                ? <img src={`/api/admin/account/foto?v=${encodeURIComponent(fotoVersie)}`} alt="" className="h-full w-full object-cover" onError={() => setFotoKapot(true)} />
                // Geen eigen foto (Mijn account): die uit Personeel (zelfde voornaam), anders de initiaal.
                : naam ? <PersoonFoto naam={naam} maat={32} /> : (email || '?').charAt(0).toUpperCase()}
            </span>
            <div className="min-w-0">
              <div className="text-sm font-medium text-gray-900 leading-tight truncate">
                {naam || 'Mijn account'}
              </div>
              {email && <div className="text-[10px] text-gray-500 truncate" title={email}>{email}</div>}
            </div>
          </Link>
        )}

        <BedrijfSchakelaar huidig={bedrijfFilter} vast={bedrijfVast} links={linksPerWeergave} onKies={setWeergave} />

        {/* Navigation */}
        <nav className="glij-nav flex-1 px-3 py-3 overflow-y-auto no-scrollbar">
          {/* Wie ook een personeelsdossier heeft: inklokken, planning en
              beschikbaarheid, met dezelfde login als het portaal. */}
          {mijnWerk && (
            <Link href="/team" prefetch={false} onClick={closeMobile} className="sidebar-item mb-3 text-gray-900 bg-geel-zacht hover:bg-geel-zacht">
              <Timer className="h-4 w-4 shrink-0" />
              Mijn werk · inklokken
            </Link>
          )}
          {visibleSections.map((section, si) => {
            const open = sectieOpen(section)
            const telling = section.items.reduce((n, it) => n + (it.badge ? (badges[it.badge] ?? 0) : 0), 0)
            return (
              <div key={section.title ?? `sec-${si}`} className={si > 0 ? 'mt-3' : ''}>
                {section.title && (
                  <button type="button" onClick={() => wisselSectie(section.title!, open)} aria-expanded={open}
                    className="w-full px-3.5 py-1 mb-0.5 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em] font-normal text-gray-500 hover:text-gray-700 rounded-lg">
                    <span className="flex-1 text-left">{section.title}</span>
                    {!open && telling > 0 && <span className="min-w-[16px] h-[16px] px-1 rounded-full bg-red-600 text-white text-[9px] font-bold flex items-center justify-center">{telling > 99 ? '99+' : telling}</span>}
                    <ChevronDown className={cn('h-3 w-3 transition-transform', !open && '-rotate-90')} />
                  </button>
                )}
                {open && (
                  <div className="space-y-0.5">
                    {section.items.map((item) => (
                      <NavItem key={item.href} item={item} onNavigate={closeMobile}
                        badge={item.badge ? (badges[item.badge] ?? 0) : 0} />
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </nav>

        {/* Instellingen (centraal beheer) + eigen account + uitloggen */}
        <div className="px-3 py-3 border-t border-black/[0.05] space-y-0.5">
          {/* Dag of nacht (9 dec 2026), per browser onthouden. */}
          <ThemaSchakelaar className="mb-2" />
          {toonInstellingen && <OpslagMeter onNavigate={closeMobile} />}
          {toonInstellingen && (
            <Link href="/admin/instellingen" prefetch={false} onClick={closeMobile}
              className={cn('sidebar-item', padNu.startsWith('/admin/instellingen') && 'active')}>
              <Settings className="h-4 w-4 shrink-0" />
              Instellingen
            </Link>
          )}
          <button
            onClick={() => { void uitloggen() }}
            className="sidebar-item w-full text-red-600 hover:text-red-700 hover:bg-red-50"
          >
            <LogOut className="h-4 w-4 shrink-0" />
            Uitloggen
          </button>
        </div>
      </aside>
    </>
  )
}
