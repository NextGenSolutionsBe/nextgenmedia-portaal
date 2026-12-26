export const dynamic = 'force-dynamic'

import { PasBijOpenen } from '@/components/admin/pas-bij-openen'
import { notFound, redirect } from 'next/navigation'
import { statusInfo } from '@/lib/contract-status'
import { createAdminSupabaseClient, getSessionUser, requireAdmin } from '@/lib/supabase/server'
import { vastVoor, magKlantZien } from '@/lib/bedrijven/afscherming-server'
import { magIk } from '@/lib/instellingen/laden'
import { formatDate, formatEuro, SERVICE_LABELS, daysUntil } from '@/lib/utils'
import Link from 'next/link'
import { ChevronDown, ChevronLeft, Globe, Calendar, FileText } from 'lucide-react'
import { OpenBijAnker } from '@/components/admin/open-bij-anker'
import { ClientEditForm } from './client-edit-form'
import { leesVerantwoordelijken } from '@/lib/verkoop/verantwoordelijken'
import { DeleteClientButton } from './delete-client-button'
import { PortalAccessCard } from './portal-access-card'
import { CredentialsCard } from '@/components/credentials-card'
import { KlantAccountKaart } from '@/components/admin/klant-account-kaart'
import { ClientUsers } from './client-users'
import { KalenderRolInstelling } from './kalender-rol'
import { KlantTweestap } from './klant-tweestap'
import { ClientHub, magOmzetZien } from './client-hub'
import { ClientLifecycleBlock } from './client-lifecycle'
import { ClientMonths } from './client-months'
import { ClientTasks } from './client-tasks'
import { ClientBlogs } from './client-blogs'
import { FEATURES } from '@/lib/features'
import { ClientCms } from './client-cms'
import { ClientFormulieren } from './client-formulieren'
import { OffertesBij } from '@/components/admin/offertes-bij'
import { SolutionsBlok } from '@/components/admin/solutions-blok'
import { KlantSolutionsKaart } from '@/components/admin/klant-solutions-kaart'
import { DoorgevenKnop } from '@/components/admin/doorgeven-knop'
import { KlantWaarde } from '@/components/admin/klant-waarde'
import { UrenFacturen } from '@/components/admin/uren-verslag'
import { KlantTakKaart } from '@/components/admin/klant-tak-kaart'
import { MediaKlantKaart } from '@/components/admin/media-klant-kaart'
import { SparrapportenKaart } from '@/components/admin/sparrapport'
import { KlantcallKaart } from '@/components/admin/klantcall-kaart'
import { ClientContracten, type BibliotheekRij, type KlantContractRij } from './client-contracten'
import { formulierKlant } from '@/lib/klanten/formulier'
import { contractenVanKlant } from '@/lib/algemene-contracten/server'
import { STATUS_INFO, statusLabel, statusVan } from '@/lib/algemene-contracten/model'
import { rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { PaginaLink } from '@/components/admin/mijn-modules'

async function getClient(id: string) {
  const admin = createAdminSupabaseClient()

  // Fetch the client first — this alone decides 404 vs render.
  // select('*') so a missing column can never turn into a silent null result.
  const client = rijOfFout(await admin
    .from('clients')
    .select('*')
    .eq('id', id)
    .maybeSingle())

  if (!client) {
    return { client: null, services: [], contracts: [], scontracts: [] }
  }

  // Een tabel of kolom die nog niet bestaat: leeg, de fiche blijft werken. Lukt het lezen niet, dan een fout:
  // met "Geen diensten" en een leeg formulier zou iemand een dienst opnieuw aanvinken en zo haar looptijd overschrijven.
  const [services, contracts, scontracts] = await Promise.all([
    admin.from('client_services').select('*').eq('client_id', id),
    admin.from('contracts').select('*').eq('client_id', id).order('created_at', { ascending: false }),
    admin.from('service_contracts').select('*').eq('client_id', id),
  ])
  stopBijLeesfout(services, contracts, scontracts)

  return {
    client,
    services: services.data ?? [],
    contracts: contracts.data ?? [],
    scontracts: scontracts.data ?? [],
  }
}

export default async function ClientDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [{ client, services: allServices, contracts: alleContracten, scontracts }, ik, zaakvoerder, metOmzet, magContract, magPipeline] = await Promise.all([
    getClient(id),
    getSessionUser(),
    requireAdmin().then((u) => !!u).catch(() => false),
    magOmzetZien(),
    magIk('contracts', 'toevoegen'),
    magIk('opdrachten', 'toevoegen'),
  ])

  if (!client) notFound()
  const vast = await vastVoor(ik?.id)
  // Wie aan één bedrijf vastzit (2 dec 2026): enkel klanten van dat bedrijf, en op de fiche enkel wat van dat
  // bedrijf is (contactgegevens, klantapp, contracten van dat bedrijf, het blok van Solutions). De rest niet.
  if (vast && !(await magKlantZien(ik?.id, id))) notFound()
  const volledig = !vast
  const contracts = vast ? alleContracten.filter((c: { bedrijf?: string | null }) => c.bedrijf === vast) : alleContracten
  // De contractbibliotheek (algemene contracten) is enkel voor de zaakvoerders. Niet te lezen is een fout, geen "nog geen contracten".
  const bibliotheek = zaakvoerder && !vast ? await contractenVanKlant(createAdminSupabaseClient(), id) : []
  const klantRijen: KlantContractRij[] = contracts.map((c: { id: string; title: string; status: string; service_slug: string | null; sent_at: string | null; signed_at: string | null; created_at: string }) => ({
    id: c.id, titel: c.title, created_at: c.created_at, status: statusInfo(c.status),
    dienst: c.service_slug ? SERVICE_LABELS[c.service_slug] ?? c.service_slug : null,
    datumTekst: c.signed_at ? `Getekend op ${formatDate(c.signed_at)}` : c.sent_at ? `Verstuurd op ${formatDate(c.sent_at)}` : `Aangemaakt op ${formatDate(c.created_at)}`,
  }))
  const bibRijen: BibliotheekRij[] = bibliotheek.map((b) => ({
    id: b.id, titel: b.titel, tegenpartij: b.tegenpartij, map: b.map_pad, created_at: b.created_at, gearchiveerd: !!b.gearchiveerd_op, eind_datum: b.eind_datum,
    status: { label: statusLabel(b), cls: STATUS_INFO[statusVan(b)].cls },
  }))

  // Diensten die in het bewerkformulier werden uitgevinkt blijven bewaard
  // (inactief, config.removed) voor de historiek, maar tellen niet meer mee.
  const services = allServices.filter((s: any) => !s?.config?.removed)
  const serviceSlugs: string[] = services.map((s: any) => s.service_slug)

  // Start maand + contractduur per dienst (hoofdcontract uit service_contracts).
  const serviceContractCfg: Record<string, { start_month: string; contract_months: number }> = {}
  for (const slug of serviceSlugs) {
    const rows = scontracts.filter((r: any) => r.service_slug === slug)
    const main: any = slug === 'webdesign'
      ? rows.find((r: any) => r.model === 'webdesign_project') ?? rows.find((r: any) => r.model !== 'webdesign_maintenance')
      : rows[0]
    if (!main?.start_date) continue
    let months = Number(main.config?.contract_months) || 0
    if (!months && main.end_date) {
      const a = new Date(String(main.start_date).slice(0, 10)), b = new Date(String(main.end_date).slice(0, 10))
      months = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth())
    }
    serviceContractCfg[slug] = { start_month: String(main.start_date).slice(0, 7), contract_months: months >= 1 ? months : 12 }
  }

  const activeServices = services.filter((s: { active: boolean }) => s.active)
  const hasSocial = activeServices.some((s: { service_slug: string }) => s.service_slug === 'social-media')
  const hasWebdesign = activeServices.some((s: { service_slug: string }) => s.service_slug === 'webdesign')


  // Build portal access data — all services that have a client_services record
  const portalAccessServices = services.map((svc: any) => {
    const signedContract = contracts.find((c: any) =>
      c.service_slug === svc.service_slug && c.status === 'signed'
    )
    return {
      service_slug: svc.service_slug as string,
      active: svc.active as boolean,
      signed_contract_id: signedContract?.id ?? null,
    }
  }).filter((s: any) =>
    // Only show services that matter for portal access
    ['social-media', 'webdesign'].includes(s.service_slug)
  )
  const socialService = scontracts.find((s: any) => s.service_slug === 'social-media')
  // Aantal posts, reels en stories staan bij de dienst zelf zolang service_contracts geen config heeft.
  const socialConfig = (socialService as any)?.config ?? services.find((s: any) => s.service_slug === 'social-media')?.config ?? {}
  const adsService = services.find((s: any) => s.service_slug === 'ads')
  const adsConfig = (adsService as any)?.config ?? {}
  const webdesignService = services.find((s: any) => s.service_slug === 'webdesign')
  const webdesignConfig = (webdesignService as any)?.config ?? {}

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div className="flex items-center gap-3 flex-wrap">
        <Link href="/admin/clients" className="btn-secondary px-2">
          <ChevronLeft className="h-4 w-4" />
        </Link>
        <div className="flex-1 min-w-[12rem]">
          <h1 className="text-xl sm:text-2xl font-semibold truncate">{client.company_name}</h1>
          {client.niche && <p className="text-sm text-gray-500">{client.niche}</p>}
          {(client.sales_verantwoordelijke || client.appointment_setter) && (
            <div className="flex items-center gap-1.5 flex-wrap mt-1 text-xs">
              {client.sales_verantwoordelijke && <span className="status-badge bg-gray-200 text-gray-900">Klant van {client.sales_verantwoordelijke}</span>}
              {client.appointment_setter && <span className="status-badge bg-gray-100 text-gray-700">Appointment: {client.appointment_setter}</span>}
            </div>
          )}
        </div>
        <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
          {volledig && hasSocial && (
            <PaginaLink knop href={`/admin/services/social-media?client=${id}`} className="btn-secondary">
              <Calendar className="h-4 w-4" />
              Kalender
            </PaginaLink>
          )}
          {/* Enkel de knoppen die je ook mag gebruiken: de rest gaf "Geen toegang" of bracht je naar het Command Center. */}
          {volledig && (<>
          {magContract && (
          <Link href={`/admin/contracts/new?client=${id}`} className="btn-primary">
            <FileText className="h-4 w-4" />
            Nieuw contract
          </Link>
          )}
          {magPipeline && <DoorgevenKnop clientId={id} van={null} />}
          {zaakvoerder && <DeleteClientButton clientId={id} companyName={client.company_name} />}
          </>)}
        </div>
      </div>

      {/* Centrale hub: klikbaar overzicht van alles wat aan deze klant hangt */}
      {volledig && <ClientHub clientId={id} btw={client.btw_nummer ?? null} metGebruikers={zaakvoerder} />}

      <div className="grid lg:grid-cols-3 gap-6">
        {/* Left: Info */}
        <div className="space-y-4">
          {/* Contact info */}
          <div className="card-base space-y-3">
            <h2 className="font-semibold text-sm text-gray-900">Contactgegevens</h2>
            {client.contact_name && (
              <div className="text-sm">
                <span className="text-gray-500">Contactpersoon:</span>{' '}
                <span className="font-medium">{client.contact_name}</span>
              </div>
            )}
            {client.website_url && (
              <a href={client.website_url} target="_blank" rel="noreferrer"
                className="flex items-center gap-2 text-sm text-gray-700 hover:text-black">
                <Globe className="h-4 w-4 text-gray-400" />
                {client.website_url.replace(/^https?:\/\//, '')}
              </a>
            )}
            {client.btw_nummer && (
              <div className="text-sm">
                <span className="text-gray-500">BTW:</span>{' '}
                <span className="font-medium font-mono">{client.btw_nummer}</span>
              </div>
            )}
          </div>

          {/* Klantapp en toegang: account, login, gebruikers, rechten en tweestap. Ingeklapt: niet dagelijks nodig.
              Enkel de zaakvoerders, zoals op de server. */}
          {volledig && zaakvoerder && (<>
          <OpenBijAnker id="gebruikers" />
          <details id="gebruikers" className="group scroll-mt-20">
            <summary className="card-base !py-3 cursor-pointer list-none flex items-center gap-2">
              <span className="flex-1 font-semibold text-sm text-gray-900">Klantapp en toegang</span>
              <span className="text-xs text-gray-500">account, gebruikers, rechten</span>
              <ChevronDown className="h-4 w-4 text-gray-400 transition-transform group-open:rotate-180" />
            </summary>
            {/* Pas bij het openklappen laden: anders haalden deze vijf kaarten bij elk bezoek hun gegevens op. */}
            <PasBijOpenen className="space-y-4 mt-4">
              {/* Klantaccount: aanmaken en de login doorsturen (activatielink, zelf wachtwoord kiezen, 2FA). */}
              <KlantAccountKaart clientId={id} clientName={client.company_name} emailVoorstel={client.email ?? null} />
              {/* Login credentials */}
              <CredentialsCard
                endpoint={`/api/admin/clients/${id}/credentials`}
                email={client.email ?? null}
              />
              <ClientUsers clientId={id} clientName={client.company_name} ownerEmail={client.email ?? null} />
              <KalenderRolInstelling clientId={id} />
              <KlantTweestap clientId={id} />
            </PasBijOpenen>
          </details>
          </>)}

          {vast === 'nextgensolutions' && <><KlantSolutionsKaart clientId={id} /><SolutionsBlok clientId={id} /></>}

          {volledig && (<>
          {/* Klant Lifecycle (batch, contract, reviews) */}
          <ClientLifecycleBlock clientId={id} companyName={client.company_name} />

          {/* Gepland in maanden */}
          <ClientMonths clientId={id} />

          {/* NextGenSolutions: deals, levering en Care (enkel als er iets is) */}
          {/* Social media: pakket, start van de kwartaalcyclus en stil akkoord (enkel bij social media) */}
          {/* Maandelijkse klantcall (versie 3): enkel bij klanten met een lopend contract */}
          <KlantcallKaart clientId={id} />
          <MediaKlantKaart clientId={id} />
          {/* Sparsessies: na elke sessie Rapport opmaken (enkel als er sparsessies zijn) */}
          <SparrapportenKaart clientId={id} />
          {/* Klant van NextGenSolutions: AI software op maat en/of Opleiding (13 dec 2026) */}
          <KlantSolutionsKaart clientId={id} />
          <SolutionsBlok clientId={id} />
          <KlantWaarde clientId={id} />
          <UrenFacturen clientId={id} titel="Uren per maand (projecten per uur)" />
          <KlantTakKaart clientId={id} />

          {/* Klanttaken */}
          <div id="taken" className="scroll-mt-20">
            <ClientTasks clientId={id} />
          </div>

          {/* Formulieren: inzendingen van deze klant + formulier versturen */}
          <ClientFormulieren clientId={id} />

          {/* Blogs — tijdelijk verborgen via lib/features.ts */}
          {FEATURES.blogs && <ClientBlogs clientId={id} />}

          {/* Website-CMS (Framer) */}
          <ClientCms clientId={id} />

          {/* Revenue */}
          {metOmzet && (
          <div className="card-base space-y-3">
            <h2 className="font-semibold text-sm text-gray-900">Omzet</h2>
            <div className="text-2xl font-bold">
              {client.revenue_value ? formatEuro(client.revenue_value) : '—'}
            </div>
            {client.revenue_type && (
              <span className={`status-badge ${client.revenue_type === 'recurring' ? 'bg-green-100 text-green-700' : 'bg-blue-100 text-blue-700'}`}>
                {client.revenue_type === 'recurring' ? 'Recurring' : 'Eenmalig'}
              </span>
            )}
          </div>
          )}

          {/* Contract period — from service_contracts */}
          {scontracts.length > 0 && (() => {
            const sc = (scontracts.find((s: { service_slug: string }) => s.service_slug === 'social-media') ?? scontracts[0]) as {
              start_date: string | null
              end_date: string | null
              duration_months: number | null
            }
            const daysLeft = daysUntil(sc.end_date)
            return (
              <div className="card-base space-y-3">
                <h2 className="font-semibold text-sm text-gray-900">Contractperiode</h2>
                <div className="space-y-1 text-sm">
                  <div className="flex justify-between">
                    <span className="text-gray-500">Start:</span>
                    <span>{formatDate(sc.start_date)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-500">Einde:</span>
                    <span>{formatDate(sc.end_date)}</span>
                  </div>
                  {sc.duration_months && (
                    <div className="flex justify-between">
                      <span className="text-gray-500">Duur:</span>
                      <span>{sc.duration_months} maanden</span>
                    </div>
                  )}
                </div>
                {daysLeft !== null && (
                  <div className={`text-sm font-medium ${daysLeft < 0 ? 'text-red-600' : daysLeft <= 14 ? 'text-amber-600' : 'text-green-600'}`}>
                    {daysLeft < 0
                      ? `${Math.abs(daysLeft)} dagen verlopen`
                      : `${daysLeft} dagen resterend`}
                  </div>
                )}
              </div>
            )
          })()}

          {/* Diensten — ALL services (active + inactive) with contract status */}
          <div className="card-base space-y-3">
            <h2 className="font-semibold text-sm text-gray-900">Diensten</h2>
            <div className="space-y-1.5">
              {services.length === 0 ? (
                <p className="text-sm text-gray-400">Geen diensten</p>
              ) : (
                services.map((s: { id: string; service_slug: string; active: boolean }) => {
                  const slugContract = contracts.find((c: any) => c.service_slug === s.service_slug)
                  return (
                    <div key={s.id} className="flex items-start justify-between gap-2 py-1.5 px-2 rounded-lg bg-gray-50">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-gray-900">
                          {SERVICE_LABELS[s.service_slug] ?? s.service_slug}
                        </div>
                        <div className="text-xs text-gray-500 mt-0.5">
                          {slugContract
                            ? `Contract: ${statusInfo(slugContract.status).label}`
                            : 'Geen contract'}
                        </div>
                      </div>
                      <span className={`status-badge shrink-0 ${s.active ? 'bg-green-100 text-green-700' : 'bg-gray-200 text-gray-700'}`}>
                        {s.active ? 'Actief' : 'Inactief'}
                      </span>
                    </div>
                  )
                })
              )}
            </div>
          </div>

          {/* Portal access management */}
          {zaakvoerder && portalAccessServices.length > 0 && (
            <PortalAccessCard clientId={id} services={portalAccessServices} />
          )}
          </>)}
        </div>

        {/* Right: Contracts + edit */}
        <div className="lg:col-span-2 space-y-6">
          {/* Contracten: klantovereenkomsten en (zaakvoerders) de contractbibliotheek, samen of apart. */}
          <ClientContracten clientId={id} klant={klantRijen} bibliotheek={bibRijen} toonBibliotheek={zaakvoerder && !vast} nieuwContract={volledig && !!magContract} />

          {volledig && (<>
          {/* Offertes: versturen vanuit de klant, met wanneer de klant opende of accepteerde. */}
          <div className="card-base" id="offertes">
            <h2 className="font-semibold text-gray-900 mb-3">Offertes</h2>
            <OffertesBij clientId={id} />
          </div>

          {/* Social Media config */}
          {hasSocial && (() => {
            const cfg = socialConfig as { posts?: number; reels?: number; stories?: number; channels?: string[] }
            return (
              <div className="card-base">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="font-semibold text-gray-900">Social Media</h2>
                  <PaginaLink knop href={`/admin/services/social-media?client=${id}`} className="btn-secondary text-xs">
                    <Calendar className="h-3.5 w-3.5" />
                    Kalender openen
                  </PaginaLink>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="text-center p-3 bg-gray-50 rounded-lg">
                    <div className="text-2xl font-bold">{cfg.posts ?? 0}</div>
                    <div className="text-xs text-gray-500 mt-1">Posts/maand</div>
                  </div>
                  <div className="text-center p-3 bg-gray-50 rounded-lg">
                    <div className="text-2xl font-bold">{cfg.reels ?? 0}</div>
                    <div className="text-xs text-gray-500 mt-1">Reels/maand</div>
                  </div>
                  <div className="text-center p-3 bg-gray-50 rounded-lg">
                    <div className="text-2xl font-bold">{cfg.stories ?? 0}</div>
                    <div className="text-xs text-gray-500 mt-1">Stories/maand</div>
                  </div>
                </div>
                {cfg.channels && cfg.channels.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {cfg.channels.map((p: string) => (
                      <span key={p} className="px-2 py-0.5 bg-gray-100 text-gray-600 text-xs rounded-full">
                        {p}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )
          })()}

          {/* Edit form */}
          <ClientEditForm
            client={formulierKlant(client)}
            verantwoordelijken={await leesVerantwoordelijken()}
            services={serviceSlugs}
            serviceContracts={serviceContractCfg}
            socialConfig={socialConfig}
            adsConfig={adsConfig}
            webdesignConfig={webdesignConfig}
          />
          </>)}
        </div>
      </div>
    </div>
  )
}
