import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { formatEuro } from '@/lib/utils'
import { FileText, Newspaper, TrendingUp, Receipt, Users, Globe, Calendar, ListChecks, Inbox } from 'lucide-react'
import { canonicalStatus } from '@/lib/contract-status'
import { FEATURES } from '@/lib/features'
import { magIk } from '@/lib/instellingen/laden'
import { maandIsGefactureerd, normalizeInvoiceStatus } from '@/lib/invoices'
import { lijstOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { metReeksContract, zonderWachtend } from '@/lib/facturen/wacht-op-contract'
import { PaginaLink } from '@/components/admin/mijn-modules'

/** De omzet van een klant ziet enkel wie Facturen of Financiën mag bekijken (zoals Klantwaarde lager op de fiche). */
export async function magOmzetZien(): Promise<boolean> {
  return !!(await magIk('invoices', 'bekijken')) || !!(await magIk('finance', 'bekijken'))
}

type ReeksMaand = { recurring_id: string; status: string | null; amount_excl: number | null; invoice_id: string | null; verwijderd_op: string | null }
type Reeksen = { reeksen: { id: string; contract_id: string | null; amount_excl: number | null }[]; maanden: ReeksMaand[] }

/** De terugkerende facturatie van deze klant met haar bewaarde maanden. */
async function reeksenVan(admin: ReturnType<typeof createAdminSupabaseClient>, clientId: string): Promise<Reeksen> {
  const reeksen = await admin.from('recurring_invoices').select('id, contract_id, amount_excl').eq('client_id', clientId)
  stopBijLeesfout(reeksen)
  if (!reeksen.data?.length) return { reeksen: [], maanden: [] }
  const maanden = await admin.from('recurring_invoice_months').select('recurring_id, status, amount_excl, invoice_id, verwijderd_op').in('recurring_id', reeksen.data.map((r) => r.id))
  stopBijLeesfout(maanden)
  // Een maand zonder eigen bedrag kost wat de reeks kost.
  const vanReeks = new Map((reeksen.data as Reeksen['reeksen']).map((r) => [r.id, r.amount_excl]))
  return { reeksen: reeksen.data as Reeksen['reeksen'], maanden: ((maanden.data ?? []) as ReeksMaand[]).map((m) => ({ ...m, amount_excl: m.amount_excl ?? vanReeks.get(m.recurring_id) ?? null })) }
}

type Factuur = { id: string; status: string; amount_excl: number | null; kind: string | null; contract_id: string | null; voorstel_sleutel: string | null }
/** Wat nog moet vertrekken voor een contract dat niet getekend is, telt niet mee (zoals in Facturen). */
async function omzetVan(admin: ReturnType<typeof createAdminSupabaseClient>, clientId: string): Promise<{ facturen: Factuur[]; maanden: ReeksMaand[] }> {
  const [r, { reeksen, maanden }] = await Promise.all([
    admin.from('invoices').select('id, status, amount_excl, kind, contract_id, voorstel_sleutel').eq('client_id', clientId),
    reeksenVan(admin, clientId),
  ])
  stopBijLeesfout(r)
  const isOpen = (f: Factuur) => normalizeInvoiceStatus(f.status) === 'te_versturen'
  const alle = metReeksContract((r.data ?? []) as Factuur[], reeksen, maanden)
  return { facturen: [...alle.filter((f) => !isOpen(f)), ...await zonderWachtend(admin, alle.filter(isOpen))], maanden }
}

// Klant als centrale hub: één klikbaar overzicht van alles wat aan deze klant hangt.
// Alles afgeleid uit bestaande data (geen nieuwe tabellen), met deep-links.
export async function ClientHub({ clientId, btw, metGebruikers = true }: { clientId: string; btw?: string | null; metGebruikers?: boolean }) {
  const admin = createAdminSupabaseClient()
  const metOmzet = await magOmzetZien()

  // Niet te lezen = een streepje, want 0 (of een te laag bedrag) lijkt gewoon juist.
  const safe = async <T,>(p: PromiseLike<T>): Promise<T | null> => { try { return await p } catch { return null } }
  const countOf = async (table: string, build: (q: any) => any): Promise<number | null> => { // eslint-disable-line @typescript-eslint/no-explicit-any
    try { const r = await build(admin.from(table).select('id', { count: 'exact', head: true })); stopBijLeesfout(r); return r.count ?? 0 } catch { return null }
  }

  const [
    contractRows, blogAccounts, omzet, subaccounts, services, openTasks, openAanvragen,
  ] = await Promise.all([
    safe(lijstOfFout<{ status: string }>(admin.from('contracts').select('status').eq('client_id', clientId))),
    safe(lijstOfFout<{ id: string }>(admin.from('blog_accounts').select('id').eq('client_id', clientId))),
    metOmzet ? safe(omzetVan(admin, clientId)) : null,
    metGebruikers ? countOf('client_users', (q) => q.eq('client_id', clientId)) : null,
    safe(lijstOfFout<{ service_slug: string; active: boolean }>(admin.from('client_services').select('service_slug, active').eq('client_id', clientId))),
    countOf('client_tasks', (q) => q.eq('client_id', clientId).neq('status', 'done')),
    countOf('klant_aanvragen', (q) => q.eq('client_id', clientId).in('status', ['ontvangen', 'in_behandeling', 'offerte', 'aanvaard', 'ingepland'])),
  ])

  const blogCount = !blogAccounts ? null : blogAccounts.length === 0 ? 0
    : await countOf('blogs', (q) => q.in('account_id', blogAccounts.map((a) => a.id)))

  // Omzet van deze klant = som van zijn facturen en de gefactureerde maanden van zijn reeksen (excl. btw, geannuleerde en
  // gecrediteerde niet mee; geen WAM of setter, zoals bij Klantwaarde).
  const facturen = omzet?.facturen.filter((i) => i.kind !== 'wam' && !String(i.kind ?? '').startsWith('setter')) ?? null
  const omzetTotal = omzet && facturen ? [...facturen.filter((i) => !['geannuleerd', 'gecrediteerd'].includes(i.status)), ...omzet.maanden.filter(maandIsGefactureerd)]
    .reduce((s, i) => s + Number(i.amount_excl ?? 0), 0) : null
  const invoicesToSend = facturen?.filter((i) => normalizeInvoiceStatus(i.status) === 'te_versturen').length ?? null
  const signedContracts = contractRows?.filter((c) => canonicalStatus(c.status) === 'getekend').length
  const heeft = (dienst: string) => (services ? String(Number(services.some((s) => s.service_slug === dienst && s.active))) : '–')

  const tiles: { icon: React.ElementType; value: string; label: string; href: string; accent?: string }[] = [
    { icon: FileText, value: String(contractRows?.length ?? '–'), label: signedContracts ? `contracten · ${signedContracts} getekend` : 'contracten', href: '/admin/contracts' },
    ...(FEATURES.blogs ? [{ icon: Newspaper, value: String(blogCount ?? '–'), label: 'blogs', href: '/admin/blogs' }] : []),
    ...(metOmzet ? [
      { icon: TrendingUp, value: omzetTotal === null ? '–' : formatEuro(Math.round(omzetTotal)), label: 'omzet', href: '/admin/invoices' },
      { icon: Receipt, value: invoicesToSend === null ? '–' : String(invoicesToSend), label: 'te versturen', href: '/admin/invoices', accent: invoicesToSend ? 'text-amber-600' : undefined },
    ] : []),
    // Het blok met de gebruikers staat enkel op de fiche van een zaakvoerder.
    ...(metGebruikers ? [{ icon: Users, value: String(subaccounts ?? '–'), label: 'gebruikers', href: `/admin/clients/${clientId}#gebruikers` }] : []),
    { icon: Globe, value: heeft('webdesign'), label: 'website', href: '/admin/services/website' },
    { icon: Calendar, value: heeft('social-media'), label: 'social media', href: `/admin/services/social-media?client=${clientId}` },
    { icon: ListChecks, value: String(openTasks ?? '–'), label: 'open taken', href: `/admin/clients/${clientId}#taken`, accent: openTasks ? 'text-amber-600' : undefined },
    { icon: Inbox, value: String(openAanvragen ?? '–'), label: 'open aanvragen', href: `/admin/aanvragen?klant=${clientId}`, accent: openAanvragen ? 'text-amber-600' : undefined },
  ]

  return (
    <div className="space-y-2">
      {btw && (
        <div className="text-xs text-gray-500">BTW: <span className="font-mono font-medium text-gray-700">{btw}</span></div>
      )}
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-flow-col xl:auto-cols-fr xl:grid-cols-none gap-2">
      {tiles.map((t, i) => (
        <PaginaLink key={i} href={t.href} className="card-base !px-2 !py-3 transition-shadow text-center" klik="hover:ring-2 hover:ring-gray-200">
          <t.icon className="h-4 w-4 mx-auto text-gray-400 mb-1" />
          <div className={`text-2xl xl:text-xl 2xl:text-2xl font-medium tracking-[-0.03em] tabular-nums leading-tight truncate ${t.accent ?? ''}`}>{t.value}</div>
          <div className="text-[11px] text-gray-500 leading-tight">{t.label}</div>
        </PaginaLink>
      ))}
      </div>
    </div>
  )
}
