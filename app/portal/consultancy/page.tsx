export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { Lightbulb } from 'lucide-react'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { requirePortalView } from '@/lib/portal-auth'
import { MODULE_IMPLEMENTED } from '@/lib/portal-permissions'
import { AanvraagModule } from '@/components/portal/aanvragen/aanvraag-module'
import { Sparrapporten } from '@/components/portal/sparrapporten'
import { portaalRapporten } from '@/lib/sparrapport/server'

/**
 * Klantapp — Consultancy: aanvragen (gesprekken, workshops en scans) en, sinds
 * werking versie 3 (fase 6b), de tab Sparrapporten met de rapporten van de
 * maandelijkse sparsessies. Enkel wat verstuurd is, altijd op de geresolveerde
 * klant. Wij bepalen duur, eventuele offerte en planning; er staat bewust geen
 * uurtarief in de app.
 */
export default async function PortalConsultancyPage({ searchParams }: { searchParams?: { tab?: string; rapport?: string } }) {
  const tab = searchParams?.tab === 'sparrapporten' ? 'sparrapporten' : 'aanvragen'
  // Aanvragen staat uit, maar de link uit de mail met een sparrapport moet blijven werken.
  const session = await requirePortalView('consultancy', { ookVerborgen: tab === 'sparrapporten' })
  // Op de tab zelf is niet te lezen een fout (error.tsx), geen "nog geen rapport"; bij Aanvragen valt enkel de tab even weg.
  const rapporten = await portaalRapporten(createAdminSupabaseClient(), session.clientId).catch((e) => { if (tab === 'sparrapporten') throw e; return [] })
  // De tab verschijnt zodra er een rapport is (of als de link uit de mail ernaar wijst).
  const metTabs = MODULE_IMPLEMENTED.consultancy && (rapporten.length > 0 || tab === 'sparrapporten')
  const tabs: [typeof tab, string, string][] = [['aanvragen', 'Aanvragen', '/portal/consultancy'], ['sparrapporten', 'Sparrapporten', '/portal/consultancy?tab=sparrapporten']]
  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold flex items-center gap-2"><Lightbulb className="h-6 w-6" />{tab === 'sparrapporten' ? 'Sparrapporten' : 'Consultancy aanvragen'}</h1>
          <p className="text-sm text-gray-500 mt-0.5 max-w-2xl">
            {tab === 'sparrapporten'
              ? 'De bevindingen en volgende stappen van onze sparsessies.'
              : 'Beschrijf je vraag en wanneer het je past. Wij bepalen de duur en sturen indien nodig eerst een offerte. Je boekt hier geen afspraak.'}
          </p>
        </div>
      </div>
      {metTabs && (
        <div className="flex gap-1 border-b border-gray-200">
          {tabs.map(([k, label, href]) => (
            <Link key={k} href={href} prefetch={false}
              className={`px-3 py-2 text-sm -mb-px border-b-2 ${tab === k ? 'border-gray-900 text-gray-900 font-medium' : 'border-transparent text-gray-500 hover:text-gray-800'}`}>
              <span>{label}</span>{k === 'sparrapporten' && rapporten.length > 0 ? <span className="ml-1.5 text-xs text-gray-400">{rapporten.length}</span> : null}
            </Link>
          ))}
        </div>
      )}
      {tab === 'sparrapporten'
        ? <Sparrapporten rapporten={rapporten} open={searchParams?.rapport ?? null} />
        : <AanvraagModule soort="consultancy" />}
    </div>
  )
}
