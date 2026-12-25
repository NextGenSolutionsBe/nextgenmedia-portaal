import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { WebsiteRequestClient } from './website-request-client'
import { requirePortalView, sessionCan } from '@/lib/portal-auth'
import { ExternalLink, Clock } from 'lucide-react'
import { standVoorKlant } from '@/lib/website-onderhoud-server'
import { klantUrenZin, urenTekst } from '@/lib/website-onderhoud'
import { leesInstellingen } from '@/lib/instellingen/laden'
import { stopBijLeesfout } from '@/lib/leesfout'

export default async function PortalWebsitePage() {
  const session = await requirePortalView('website')
  const canRequest = sessionCan(session, 'website', 'request_maintenance')
  const admin = createAdminSupabaseClient()

  // Dienst, aanvragen en klant tegelijk (niet na elkaar).
  // Beheerlink: alleen relevant als de site een eigen beheeromgeving heeft.
  // De klant ziet enkel de knop — nooit hoe of waarmee de site gebouwd is.
  const [dienst, vragen, klant, inst] = await Promise.all([
    admin.from('client_services').select('active, config').eq('client_id', session.clientId).eq('service_slug', 'webdesign').maybeSingle(),
    admin.from('webdesign_change_requests').select('id, title, description, kind, status, created_at').eq('client_id', session.clientId).order('created_at', { ascending: false }),
    admin.from('clients').select('*').eq('id', session.clientId).maybeSingle(),
    leesInstellingen(),
  ])
  stopBijLeesfout(dienst, vragen, klant)
  const service = dienst.data, requests = vragen.data
  const row = klant.data as { id: string; website_admin_url?: string | null; maintenance_included?: boolean | null; onderhoud_pakket?: string | null; maintenance_start_date?: string | null } | null
  const adminUrl = (row?.website_admin_url ?? '').trim()
  // Aanpassingen aanvragen is ONDERHOUDSWERK: zonder onderhoud tonen we dat niet.
  const hasMaintenance = !!row?.maintenance_included
  // Website-onderhoud met uren (werking versie 3, fase 6b): hoeveel uur er deze maand nog over is.
  const stand = hasMaintenance && row ? await standVoorKlant(admin, row).catch(() => null) : null

  if (!service?.active) {
    return (
      <div className="text-center py-20 text-gray-400">
        <p className="text-sm">Website-module is niet actief voor uw account.</p>
      </div>
    )
  }

  // Geen onderhoud én geen eigen beheeromgeving → hier valt niets te doen.
  // (De tab staat dan ook niet in het menu; dit vangt een directe link af.)
  if (!hasMaintenance && !adminUrl) {
    return (
      <div className="text-center py-20 text-gray-400">
        <p className="text-sm">Er is momenteel geen websitebeheer voor uw account.</p>
        <p className="text-xs mt-1">Vragen over uw website? Neem gerust contact op met NextGenMedia.</p>
      </div>
    )
  }

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h1 className="text-xl sm:text-2xl font-semibold">{hasMaintenance ? 'Website aanpassingen' : 'Website'}</h1>
        <p className="text-sm text-gray-500 mt-0.5">
          {hasMaintenance ? 'Kleine aanpassingen aan uw website aanvragen' : 'Beheer de inhoud van uw website'}
        </p>
      </div>

      {adminUrl && (
        <div className="card-base flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h2 className="font-semibold text-gray-900">Beheeromgeving van uw website</h2>
            <p className="text-sm text-gray-500">Hier past u zelf de inhoud van uw website aan.</p>
          </div>
          <a href={adminUrl} target="_blank" rel="noreferrer" className="btn-primary text-sm">
            Openen<ExternalLink className="h-4 w-4" />
          </a>
        </div>
      )}

      {stand && (
        <div className="card-base flex items-start gap-3">
          <Clock className="h-5 w-5 text-gray-400 shrink-0 mt-0.5" aria-hidden />
          <div className="flex-1 min-w-0 space-y-1.5">
            <h2 className="font-semibold text-gray-900">Onderhoudsuren deze maand</h2>
            <p className="text-sm text-gray-600">{klantUrenZin(stand, inst.werking.uitvoering.onderhoud.extra_uur_prijs)}</p>
            <div className="h-1.5 rounded-full bg-gray-100 overflow-hidden" aria-hidden><div className="h-full rounded-full bg-gray-900" style={{ width: `${Math.min(100, Math.max(2, stand.pct))}%` }} /></div>
            <p className="text-[11px] text-gray-500">Pakket {stand.pakketNaam}: {urenTekst(stand.inbegrepen)} per maand{stand.doorgeschoven ? `, plus ${urenTekst(stand.doorgeschoven)} van vorige maand` : ''}. Elke afgeronde aanpassing telt mee.</p>
          </div>
        </div>
      )}

      {hasMaintenance && (
        <WebsiteRequestClient
          clientId={session.clientId}
          canRequest={canRequest}
          initialRequests={(requests ?? []).map((r) => ({
            id: r.id,
            title: r.title,
            description: r.description,
            kind: r.kind,
            status: r.status,
            created_at: r.created_at,
          }))}
        />
      )}
    </div>
  )
}
