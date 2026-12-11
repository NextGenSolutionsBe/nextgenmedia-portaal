'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'
import { ThemaSchakelaar } from '@/components/thema-schakelaar'
import { useRefresh } from '@/lib/use-refresh'
import { Logo } from '@/components/logo'
import { LayoutDashboard, FileText, Calendar, Globe, LogOut, RefreshCcw, Menu, X, ListChecks, Newspaper, BarChart3, Database, FolderUp, ShieldCheck, Video, Sparkles, Lightbulb, Megaphone, Clapperboard, Handshake, Ticket, PackageCheck, FileSignature, Workflow } from 'lucide-react'
import { MODULE_IMPLEMENTED, type PortalModule } from '@/lib/portal-permissions'
import { t, type Lang } from '@/lib/i18n'
import { LangToggle } from '@/components/lang-toggle'

type NavItem = {
  tKey: string
  href: string
  icon: React.ElementType
  exact?: boolean
  requiresService?: string
  requiresBlogs?: boolean
  requiresMetricool?: boolean
  requiresCms?: boolean
  requiresWebsitePage?: boolean
  requiresOpleveringen?: boolean
  requiresOffertes?: boolean
  requiresSolutions?: boolean
  module?: string
}

const NAV: NavItem[] = [
  { tKey: 'nav.dashboard',  href: '/portal',               icon: LayoutDashboard, exact: true },
  { tKey: 'nav.contracts',  href: '/portal/contracts',     icon: FileText,  module: 'contracts' },
  { tKey: 'nav.offertes',   href: '/portal/offertes',      icon: FileSignature, requiresOffertes: true, module: 'offertes' },
  { tKey: 'nav.solutions',  href: '/portal/solutions',     icon: Workflow, requiresSolutions: true, module: 'solutions' },
  { tKey: 'nav.tasks',      href: '/portal/tasks',         icon: ListChecks, module: 'tasks' },
  { tKey: 'nav.social',     href: '/portal/social-media',  icon: Calendar, requiresService: 'social-media', module: 'social_media' },
  { tKey: 'nav.metricool',  href: '/portal/metricool',     icon: BarChart3, requiresMetricool: true, module: 'metricool' },
  { tKey: 'nav.cms',        href: '/portal/cms',           icon: Database, requiresCms: true, module: 'cms' },
  { tKey: 'nav.website',    href: '/portal/website',       icon: Globe,    requiresService: 'webdesign', requiresWebsitePage: true, module: 'website' },
  { tKey: 'nav.blogs',      href: '/portal/blogs',         icon: Newspaper, requiresBlogs: true, module: 'blogs' },
  // Aanleveren van beeldmateriaal. Bewust GEEN requiresService: ook een klant
  // zonder lopend socialmediapakket moet ons foto's kunnen doorsturen.
  { tKey: 'nav.files',      href: '/portal/bestanden',     icon: FolderUp, module: 'files' },
  // Elke klant kan een gratis meeting met NextGenMedia boeken.
  { tKey: 'nav.meetings',   href: '/portal/meetings',      icon: Video, module: 'meetings' },
  { tKey: 'nav.diensten',   href: '/portal/diensten',      icon: Sparkles, module: 'diensten' },
  { tKey: 'nav.consultancy', href: '/portal/consultancy',  icon: Lightbulb, module: 'consultancy' },
  { tKey: 'nav.opleveringen', href: '/portal/opleveringen', icon: PackageCheck, requiresOpleveringen: true, module: 'opleveringen' },
  { tKey: 'nav.events',     href: '/portal/events',        icon: Ticket, module: 'events' },
  { tKey: 'nav.founders',   href: '/portal/founders',      icon: Clapperboard, module: 'founders' },
  { tKey: 'nav.nieuws',     href: '/portal/nieuws',        icon: Megaphone, module: 'nieuws' },
  { tKey: 'nav.partners',   href: '/portal/partners',      icon: Handshake, module: 'partners' },
]

export function PortalSidebar({
  companyName,
  activeServices = [],
  hasBlogs = false,
  hasMetricool = false,
  hasCms = false,
  hasWebsitePage = false,
  hasOpleveringen = false,
  hasOffertes = false,
  hasSolutions = false,
  allowedModules,
  lang = 'nl',
}: {
  companyName: string
  activeServices?: string[]
  hasBlogs?: boolean
  hasMetricool?: boolean
  hasCms?: boolean
  /** Website-tab enkel bij onderhoud of een eigen beheeromgeving. */
  hasWebsitePage?: boolean
  /** Opleveringen enkel als de klant er een heeft (gedeeld). */
  hasOpleveringen?: boolean
  hasOffertes?: boolean
  /** Software en automatisatie enkel als er een project of Care bij NextGenSolutions is. */
  hasSolutions?: boolean
  /** Modules met view-recht. Undefined = alles tonen (owner/backward compat). */
  allowedModules?: string[]
  lang?: Lang
}) {
  const pathname = usePathname()
  const router = useRouter()
  const { refresh, spinning } = useRefresh()
  const [mobileOpen, setMobileOpen] = useState(false)

  const handleLogout = async () => {
    // Eerst de 2FA-markering van deze sessie server-side wissen, dan afmelden.
    try { await fetch('/api/auth/2fa/logout', { method: 'POST' }) } catch { /* uitloggen mag nooit blokkeren */ }
    const supabase = createClient()
    await supabase.auth.signOut()
    router.replace('/login')
  }

  const closeMobile = () => setMobileOpen(false)

  const visibleNav = NAV.filter(
    (item) =>
      (!item.module || MODULE_IMPLEMENTED[item.module as PortalModule]) &&
      (!item.requiresService || activeServices.includes(item.requiresService)) &&
      (!item.requiresBlogs || hasBlogs) &&
      (!item.requiresMetricool || hasMetricool) &&
      (!item.requiresCms || hasCms) &&
      (!item.requiresWebsitePage || hasWebsitePage) &&
      (!item.requiresOpleveringen || hasOpleveringen) &&
      (!item.requiresOffertes || hasOffertes) &&
      (!item.requiresSolutions || hasSolutions) &&
      (!item.module || !allowedModules || allowedModules.includes(item.module))
  )

  return (
    <>
      {/* ── Gsm: vaste balk achter de menuknop, zodat die niet over de inhoud zweeft ── */}
      <div className="md:hidden fixed top-0 inset-x-0 z-30 h-16 glas border-x-0 border-t-0 flex items-center pl-16 pr-4">
        <span className="text-sm font-semibold text-gray-900 truncate">{companyName}</span>
      </div>

      {/* ── Mobile hamburger button ── */}
      <button
        className={cn('md:hidden fixed top-3 left-3 z-50 h-10 w-10 flex items-center justify-center rounded-full glas shadow-md text-gray-900', mobileOpen && 'hidden')}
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
        <div className="px-5 pt-5 pb-3">
          <div className="flex items-center gap-3">
            <Logo className="h-8 w-8 shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="text-[15px] font-medium text-gray-900 leading-tight tracking-tight truncate">{companyName}</div>
              <div className="font-mono text-[10px] uppercase tracking-[0.12em] text-gray-400">{t(lang, 'portal.subtitle')}</div>
            </div>
            {/* Refresh */}
            <button
              onClick={refresh}
              disabled={spinning}
              title={t(lang, 'common.refresh')}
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

        <nav className="flex-1 px-3 py-3 space-y-0.5 overflow-y-auto no-scrollbar">
          {visibleNav.map((item) => {
            const isActive = item.exact ? pathname === item.href : pathname.startsWith(item.href)
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={closeMobile}
                className={cn('sidebar-item', isActive && 'active')}
              >
                <item.icon className="h-4 w-4 shrink-0" />
                {t(lang, item.tKey)}
              </Link>
            )
          })}
        </nav>

        <div className="px-3 py-3 border-t border-black/[0.05] space-y-3">
          {/* Taalwissel NL / EN */}
          <div className="flex items-center justify-between px-1">
            <span className="text-[11px] text-gray-400">{t(lang, 'common.language')}</span>
            <LangToggle current={lang} />
          </div>
          {/* Dag of nacht (9 dec 2026), per browser onthouden. */}
          <ThemaSchakelaar />
          <Link href="/portal/beveiliging" onClick={closeMobile} className={cn('sidebar-item', pathname.startsWith('/portal/beveiliging') && 'active')}>
            <ShieldCheck className="h-4 w-4" />
            {t(lang, 'nav.security')}
          </Link>
          <button
            onClick={handleLogout}
            className="sidebar-item w-full text-red-600 hover:text-red-700 hover:bg-red-50"
          >
            <LogOut className="h-4 w-4" />
            {t(lang, 'common.logout')}
          </button>
        </div>
      </aside>
    </>
  )
}
