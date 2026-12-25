import Link from 'next/link'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { formatEuro } from '@/lib/utils'
import { FileText, Newspaper, TrendingUp, Receipt, Users, Globe, Calendar, ListChecks, Inbox } from 'lucide-react'
import { canonicalStatus } from '@/lib/contract-status'
import { FEATURES } from '@/lib/features'
import { magIk } from '@/lib/instellingen/laden'
import { maandIsGefactureerd, normalizeInvoiceStatus } from '@/lib/invoices'
import { stopBijLeesfout } from '@/lib/leesfout'
import { zonderWachtend } from '@/lib/facturen/wacht-op-contract'

/** De omzet van een klant ziet enkel wie Facturen of Financiën mag bekijken (zoals Klantwaarde lager op de fiche). */
export async function magOmzetZien(): Promise<boolean> {
  return !!(await magIk('invoices', 'bekijken')) || !!(await magIk('finance', 'bekijken'))
}

type ReeksMaand = { status: string | null; amount_excl: number | null; invoice_id: string | null; verwijderd_op: string | null }

/** De bewaarde maanden van de terugkerende facturatie van deze klant. */
async function maandenVan(admin: ReturnType<typeof createAdminSupabaseClient>, clientId: string): Promise<ReeksMaand[]> {
  const reeksen = await admin.from('recurring_invoices').select('id').eq('client_id', clientId)
  stopBijLeesfout(reeksen)
  if (!reeksen.data?.length) return []
  const maanden = await admin.from('recurring_invoice_months').select('status, amount_excl, invoice_id, verwijderd_op').in('recurring_id', reeksen.data.map((r) => r.id))
  stopBijLeesfout(maanden)
  return (maanden.data ?? []) as ReeksMaand[]
}

type Factuur = { status: string; amount_excl: number | null; kind: string | null; contract_id: string | null; voorstel_sleutel: string | null }
/** Wat nog moet vertrekken voor een contract dat niet getekend is, telt niet mee (zoals in Facturen). */
async function facturenVan(admin: ReturnType<typeof createAdminSupabaseClient>, clientId: string): Promise<Factuur[]> {
  const r = await admin.from('invoices').select('status, amount_excl, kind, contract_id, voorstel_sleutel').eq('client_id', clientId)
  stopBijLeesfout(r)
  const isOpen = (f: Factuur) => normalizeInvoiceStatus(f.status) === 'te_versturen'
  const alle = (r.data ?? []) as Factuur[]
  return [...alle.filter((f) => !isOpen(f)), ...await zonderWachtend(admin, alle.filter(isOpen))]
}

// Klant als centrale hub: één klikbaar overzicht van alles wat aan deze klant hangt.
// Alles afgeleid uit bestaande data (geen nieuwe tabellen), met deep-links.
export async function ClientHub({ clientId, btw }: { clientId: string; btw?: string | null }) {
  const admin = createAdminSupabaseClient()
  const metOmzet = await magOmzetZien()

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const safe = async <T,>(p: PromiseLike<T>, fallback: T): Promise<T> => { try { return await p } catch { return fallback } }
  const countOf = async (table: string, build: (q: any) => any): Promise<number> => { // eslint-disable-line @typescript-eslint/no-explicit-any
    try { const { count } = await build(admin.from(table).select('id', { count: 'exact', head: true })); return count ?? 0 } catch { return 0 }
  }

  const [
    contractRows, blogAccounts, invoiceRows, reeksMaanden, subaccounts, services, openTasks, openAanvragen,
  ] = await Promise.all([
    safe(admin.from('contracts').select('status').eq('client_id', clientId).then((r) => r.data ?? []), [] as { status: string }[]),
    safe(admin.from('blog_accounts').select('id').eq('client_id', clientId).then((r) => r.data ?? []), [] as { id: string }[]),
    // Niet te lezen = geen bedrag tonen, want een te laag bedrag lijkt gewoon juist.
    metOmzet ? safe<Factuur[] | null>(facturenVan(admin, clientId), null) : [],
    metOmzet ? safe<ReeksMaand[] | null>(maandenVan(admin, clientId), null) : [],
    countOf('client_users', (q) => q.eq('client_id', clientId)),
    safe(admin.from('client_services').select('service_slug, active').eq('client_id', clientId).then((r) => r.data ?? []), [] as { service_slug: string; active: boolean }[]),
    countOf('client_tasks', (q) => q.eq('client_id', clientId).neq('status', 'done')),
    countOf('klant_aanvragen', (q) => q.eq('client_id', clientId).in('status', ['ontvangen', 'in_behandeling', 'offerte', 'aanvaard', 'ingepland'])),
  ])

  const blogCount = blogAccounts.length === 0 ? 0
    : await countOf('blogs', (q) => q.in('account_id', blogAccounts.map((a) => a.id)))

  const contractCount = contractRows.length
  // Omzet van deze klant = som van zijn facturen en de gefactureerde maanden van zijn reeksen (excl. btw, geannuleerde en
  // gecrediteerde niet mee; geen WAM of setter, zoals bij Klantwaarde).
  const facturen = invoiceRows?.filter((i) => i.kind !== 'wam' && !String(i.kind ?? '').startsWith('setter')) ?? null
  const omzetTotal = facturen && reeksMaanden ? [...facturen.filter((i) => !['geannuleerd', 'gecrediteerd'].includes(i.status)), ...reeksMaanden.filter(maandIsGefactureerd)]
    .reduce((s, i) => s + Number(i.amount_excl ?? 0), 0) : null
  const invoicesToSend = facturen?.filter((i) => normalizeInvoiceStatus(i.status) === 'te_versturen').length ?? null
  const signedContracts = contractRows.filter((c) => canonicalStatus(c.status) === 'getekend').length
  const hasWebsite = services.some((s) => s.service_slug === 'webdesign' && s.active)
  const hasSocial = services.some((s) => s.service_slug === 'social-media' && s.active)

  const tiles: { icon: React.ElementType; value: string; label: string; href: string; accent?: string }[] = [
    { icon: FileText, value: String(contractCount), label: signedContracts ? `contracten · ${signedContracts} getekend` : 'contracten', href: '/admin/contracts' },
    ...(FEATURES.blogs ? [{ icon: Newspaper, value: String(blogCount), label: 'blogs', href: '/admin/blogs' }] : []),
    ...(metOmzet ? [
      { icon: TrendingUp, value: omzetTotal === null ? '–' : formatEuro(Math.round(omzetTotal)), label: 'omzet', href: '/admin/invoices' },
      { icon: Receipt, value: invoicesToSend === null ? '–' : String(invoicesToSend), label: 'te versturen', href: '/admin/invoices', accent: invoicesToSend ? 'text-amber-600' : undefined },
    ] : []),
    { icon: Users, value: String(subaccounts), label: 'gebruikers', href: `/admin/clients/${clientId}#gebruikers` },
    { icon: Globe, value: hasWebsite ? '1' : '0', label: 'website', href: '/admin/services/website' },
    { icon: Calendar, value: hasSocial ? '1' : '0', label: 'social media', href: `/admin/services/social-media?client=${clientId}` },
    { icon: ListChecks, value: String(openTasks), label: 'open taken', href: `/admin/clients/${clientId}#taken`, accent: openTasks > 0 ? 'text-amber-600' : undefined },
    { icon: Inbox, value: String(openAanvragen), label: 'open aanvragen', href: `/admin/aanvragen?klant=${clientId}`, accent: openAanvragen > 0 ? 'text-amber-600' : undefined },
  ]

  return (
    <div className="space-y-2">
      {btw && (
        <div className="text-xs text-gray-500">BTW: <span className="font-mono font-medium text-gray-700">{btw}</span></div>
      )}
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-9 gap-2">
      {tiles.map((t, i) => (
        <Link key={i} href={t.href} className="card-base !px-2 !py-3 hover:ring-2 hover:ring-gray-200 transition-shadow text-center">
          <t.icon className="h-4 w-4 mx-auto text-gray-400 mb-1" />
          <div className={`text-lg xl:text-base 2xl:text-lg font-bold leading-tight truncate ${t.accent ?? ''}`}>{t.value}</div>
          <div className="text-[11px] text-gray-400 leading-tight">{t.label}</div>
        </Link>
      ))}
      </div>
    </div>
  )
}
