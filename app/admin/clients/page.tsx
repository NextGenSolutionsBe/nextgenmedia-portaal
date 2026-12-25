export const dynamic = 'force-dynamic'

import { WachtOpKlant } from '@/components/admin/wacht-op-klant'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { SERVICE_LABELS } from '@/lib/utils'
import Link from 'next/link'
import { Plus, Building2, Globe } from 'lucide-react'
import { ClientsSearch } from './clients-search'
import { leesVerantwoordelijken } from '@/lib/verkoop/verantwoordelijken'
import { leesPersoon } from '@/lib/instellingen/laden'
import { leesBedrijfFilter } from '@/lib/bedrijven/weergave'
import { vastVoor, klantenVoor } from '@/lib/bedrijven/afscherming-server'
import { klantBedrijven, klantBedrijfLabel, MEDIA, SOLUTIONS } from '@/lib/bedrijven/model'
import { stopBijLeesfout } from '@/lib/leesfout'

/** Bij welk van onze bedrijven is elke klant klant? Uit de bedrijven van zijn projecten, contracten en facturen, en wat hij bij NextGenSolutions afneemt. */
async function klantBedrijvenMap(): Promise<Map<string, string[]>> {
  const admin = createAdminSupabaseClient()
  const lees = async (tabel: string) => {
    try {
      const { data } = await admin.from(tabel).select('client_id, bedrijf').not('client_id', 'is', null).not('bedrijf', 'is', null).limit(5000)
      return (data ?? []) as { client_id: string; bedrijf: string }[]
    } catch { return [] }
  }
  // Aangeduid als klant van NextGenSolutions (AI software op maat of Opleiding, 13 dec 2026).
  const ngs = async () => {
    try {
      const { data } = await admin.from('clients').select('id, ngs_diensten').limit(5000)
      return ((data ?? []) as { id: string; ngs_diensten: string[] | null }[]).filter((c) => (c.ngs_diensten ?? []).length > 0).map((c) => ({ client_id: c.id, bedrijf: 'nextgensolutions' }))
    } catch { return [] }
  }
  const rijen = (await Promise.all([lees('opdrachten'), lees('contracts'), lees('invoices'), ngs()])).flat()
  const per = new Map<string, string[]>()
  for (const r of rijen) per.set(r.client_id, [...(per.get(r.client_id) ?? []), r.bedrijf])
  return new Map([...per.entries()].map(([k, v]) => [k, klantBedrijven(v)]))
}

async function getClients() {
  const admin = createAdminSupabaseClient()

  const [klanten, diensten] = await Promise.all([
    admin.from('clients').select('*').order('created_at', { ascending: false }),
    admin.from('client_services').select('client_id, service_slug, active'),
  ])
  stopBijLeesfout(klanten, diensten)

  const services = diensten.data ?? []

  return (klanten.data ?? []).map((c) => ({
    ...c,
    client_services: services.filter((s) => s.client_id === c.id),
  }))
}

export default async function ClientsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; van?: string; bij?: string }>
}) {
  const { q, van, bij } = await searchParams
  const [clients, namen, bijMap, persoon] = await Promise.all([getClients(), leesVerantwoordelijken(), klantBedrijvenMap(), leesPersoon()])
  // Klant bij: Media, Solutions of beide (verbeterplan fase 1). Zonder eigen keuze volgt het de weergave in de zijbalk.
  const [weergave, vast] = await Promise.all([leesBedrijfFilter(persoon?.userId), persoon?.isAdmin ? null : vastVoor(persoon?.userId)])
  // Wie aan één bedrijf vastzit (2 dec 2026): enkel de klanten van dat bedrijf, zonder keuze.
  const mijnKlanten = vast && persoon ? await klantenVoor(persoon.userId, vast) : null
  const bijKeuze = bij === 'media' || bij === 'solutions' || bij === 'beide' || bij === 'alle'
    ? bij : weergave === MEDIA ? 'media' : weergave === SOLUTIONS ? 'solutions' : 'alle'
  // Een klant met lopende diensten in de app (social media, website …) is klant bij Media, ook zonder project of contract met een bedrijf.
  const metDiensten = new Set(clients.filter((c) => (c.client_services ?? []).some((s: { active?: boolean | null }) => s.active !== false)).map((c) => c.id as string))
  const bijVan = (id: string) => { const b = bijMap.get(id) ?? []; return b.length ? b : metDiensten.has(id) ? [MEDIA] : [] }
  // Weergave Media of Solutions in de zijbalk (30 nov 2026): enkel de klanten van dat bedrijf. Wie nog bij geen
  // bedrijf hoort, staat er dan niet; een linkje eronder toont ze (niets verdwijnt stil).
  const uitWeergave = !(bij === 'media' || bij === 'solutions' || bij === 'beide' || bij === 'alle')
  const pastBij = (id: string) => {
    const b = bijVan(id)
    if (bijKeuze === 'alle') return true
    if (b.length === 0) return !uitWeergave // nog niets geclassificeerd: bij een eigen keuze altijd tonen
    if (bijKeuze === 'beide') return b.length === 2
    return b.includes(bijKeuze === 'media' ? MEDIA : SOLUTIONS)
  }
  const zonderBedrijf = uitWeergave && bijKeuze !== 'alle' ? clients.filter((c) => bijVan(c.id).length === 0).length : 0

  const filtered = clients.filter((c) => {
    if (mijnKlanten ? !mijnKlanten.has(c.id) : !pastBij(c.id)) return false
    // "Klant van": een naam, of '-' voor klanten zonder verantwoordelijke.
    if (van === '-' && c.sales_verantwoordelijke) return false
    if (van && van !== '-' && c.sales_verantwoordelijke !== van) return false
    if (!q) return true
    const search = q.toLowerCase()
    return (
      c.company_name?.toLowerCase().includes(search) ||
      c.niche?.toLowerCase().includes(search)
    )
  })
  // De tellers: voor wie aan één bedrijf vastzit enkel de klanten die hij ook ziet.
  const geteld = mijnKlanten ? clients.filter((c) => mijnKlanten.has(c.id)) : clients
  const aantalVan = (n: string | null) => geteld.filter((c) => (n === null ? !c.sales_verantwoordelijke : c.sales_verantwoordelijke === n)).length
  const filterHref = (v: string | null, b: string | null = bij ?? null) => {
    const p = new URLSearchParams()
    if (q) p.set('q', q)
    if (v) p.set('van', v)
    if (b) p.set('bij', b)
    const qs = p.toString()
    return `/admin/clients${qs ? `?${qs}` : ''}`
  }
  const chip = (aan: boolean) => `text-xs font-semibold px-3 py-1.5 rounded-xl border transition-colors ${aan ? 'bg-black text-white border-black' : 'border-gray-200 bg-white hover:bg-gray-50'}`

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold">Klanten</h1>
          <p className="text-sm text-gray-500 mt-0.5">{geteld.length} klanten</p>
        </div>
        <Link href="/admin/clients/new" className="btn-primary">
          <Plus className="h-4 w-4" />
          Klant toevoegen
        </Link>
      </div>

      {/* Wat zit vast bij klanten (fase 6): pas geladen bij het openklappen. */}
      {!vast && <WachtOpKlant />}

      {/* Search */}
      <ClientsSearch defaultValue={q} />

      {/* Klant bij: Media, Solutions of beide (verbeterplan fase 1) */}
      {!vast && (
      <div className="flex items-center gap-1.5 flex-wrap -mt-2">
        <span className="text-xs text-gray-500 mr-1">Klant bij:</span>
        {([['alle', 'Alle'], ['media', 'Media'], ['solutions', 'Solutions'], ['beide', 'Beide']] as const).map(([k, l]) => (
          <Link key={k} href={filterHref(van ?? null, k)} className={chip(bijKeuze === k)}>{l}</Link>
        ))}
        {zonderBedrijf > 0 && (
          <Link href={filterHref(van ?? null, 'alle')} className="text-xs text-gray-500 underline ml-2">{zonderBedrijf} {zonderBedrijf === 1 ? 'klant hoort' : 'klanten horen'} nog bij geen bedrijf</Link>
        )}
      </div>
      )}

      {/* Klant van: wie is het aanspreekpunt / wiens klant is het */}
      <div className="flex items-center gap-1.5 flex-wrap -mt-2">
        <span className="text-xs text-gray-500 mr-1">Klant van:</span>
        <Link href={filterHref(null)} className={chip(!van)}>Iedereen ({geteld.length})</Link>
        {namen.map((n) => <Link key={n} href={filterHref(n)} className={chip(van === n)}>{n} ({aantalVan(n)})</Link>)}
        <Link href={filterHref('-')} className={chip(van === '-')}>Nog niet gekozen ({aantalVan(null)})</Link>
      </div>

      {/* Table */}
      <div className="bg-white border border-gray-200 rounded-xl shadow-sm overflow-hidden">
        {filtered.length === 0 ? (
          <div className="text-center py-16 text-gray-400">
            <Building2 className="h-8 w-8 mx-auto mb-3 opacity-40" />
            <p className="text-sm">
              {q ? 'Geen klanten gevonden' : 'Nog geen klanten aangemaakt'}
            </p>
            {!q && (
              <Link href="/admin/clients/new" className="btn-primary mt-4 inline-flex">
                <Plus className="h-4 w-4" />
                Eerste klant toevoegen
              </Link>
            )}
          </div>
        ) : (
          <>
          {/* Telefoon: kaarten i.p.v. een tabel om zijwaarts door te scrollen */}
          <ul className="md:hidden divide-y divide-gray-100">
            {filtered.map((client) => {
              const services = (client.client_services as Array<{ service_slug: string; active: boolean }> ?? []).filter((s) => s.active)
              return (
                <li key={client.id}>
                  <Link href={`/admin/clients/${client.id}`} className="flex items-start justify-between gap-3 px-4 py-3 active:bg-gray-50">
                    <div className="min-w-0">
                      <div className="font-medium text-gray-900 truncate">{client.company_name}{klantBedrijfLabel(bijVan(client.id)) && <span className="ml-1.5 text-[11px] font-normal text-gray-500">· {klantBedrijfLabel(bijVan(client.id))}</span>}</div>
                      {client.niche && <div className="text-xs text-gray-400 mt-0.5 truncate">{client.niche}</div>}
                      {(client.sales_verantwoordelijke || client.appointment_setter) && (
                        <div className="text-[11px] text-gray-500 mt-0.5">
                          {client.sales_verantwoordelijke ? `Klant van ${client.sales_verantwoordelijke}` : ''}
                          {client.sales_verantwoordelijke && client.appointment_setter ? ' · ' : ''}
                          {client.appointment_setter ? `appointment: ${client.appointment_setter}` : ''}
                        </div>
                      )}
                      {services.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1.5">
                          {services.map((sv) => <span key={sv.service_slug} className="inline-block px-2 py-0.5 bg-gray-100 text-gray-600 text-[11px] rounded-md">{SERVICE_LABELS[sv.service_slug] ?? sv.service_slug}</span>)}
                        </div>
                      )}
                    </div>
                    <span className="status-badge bg-green-100 text-green-700 shrink-0">Actief</span>
                  </Link>
                </li>
              )
            })}
          </ul>
          <div className="hidden md:block overflow-x-auto">
          <table className="w-full min-w-[500px]">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className="table-th">Bedrijf</th>
                <th className="table-th">Klant bij</th>
                <th className="table-th">Diensten</th>
                <th className="table-th">Klant van</th>
                <th className="table-th">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.map((client) => {
                const services = (client.client_services as Array<{ service_slug: string; active: boolean }> ?? [])
                  .filter((s) => s.active)

                return (
                  <tr key={client.id} className="hover:bg-gray-50 transition-colors">
                    <td className="table-td">
                      <Link href={`/admin/clients/${client.id}`} className="block group">
                        <div className="font-medium text-gray-900 group-hover:text-black">
                          {client.company_name}
                        </div>
                        {client.niche && (
                          <div className="text-xs text-gray-400 mt-0.5">{client.niche}</div>
                        )}
                        {client.website_url && (
                          <div className="text-xs text-gray-400 flex items-center gap-1 mt-0.5">
                            <Globe className="h-3 w-3" />
                            {client.website_url.replace(/^https?:\/\//, '')}
                          </div>
                        )}
                      </Link>
                    </td>
                    <td className="table-td">
                      {klantBedrijfLabel(bijVan(client.id))
                        ? <span className={`status-badge ${bijVan(client.id).length === 2 ? 'bg-gray-100 text-gray-800' : bijVan(client.id).includes(SOLUTIONS) ? 'bg-blue-50 text-blue-700' : 'bg-gray-900 text-white'}`}>{klantBedrijfLabel(bijVan(client.id))}</span>
                        : <span className="text-gray-400">—</span>}
                    </td>
                    <td className="table-td">
                      <div className="flex flex-wrap gap-1">
                        {services.map((s) => (
                          <span
                            key={s.service_slug}
                            className="inline-block px-2 py-0.5 bg-gray-100 text-gray-600 text-xs rounded-md"
                          >
                            {SERVICE_LABELS[s.service_slug] ?? s.service_slug}
                          </span>
                        ))}
                        {services.length === 0 && (
                          <span className="text-xs text-gray-400">—</span>
                        )}
                      </div>
                    </td>
                    <td className="table-td">
                      {client.sales_verantwoordelijke
                        ? <div className="text-sm font-medium text-gray-900">{client.sales_verantwoordelijke}</div>
                        : <span className="text-gray-400">—</span>}
                      {client.appointment_setter && <div className="text-[11px] text-gray-500">appointment: {client.appointment_setter}</div>}
                    </td>
                    <td className="table-td">
                      <span className="status-badge bg-green-100 text-green-700">Actief</span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          </div>
          </>
        )}
      </div>
    </div>
  )
}
