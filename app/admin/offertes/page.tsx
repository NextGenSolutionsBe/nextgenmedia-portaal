import { FileSignature } from 'lucide-react'
import { OffertesClient } from './offertes-client'
import { leesPersoon } from '@/lib/instellingen/laden'
import { lijstWeergave } from '@/lib/bedrijven/weergave'
import { BedrijfFilterChip } from '@/components/admin/bedrijf-filter-chip'

export const dynamic = 'force-dynamic'

/**
 * Offertes: alles wat verstuurd is (met wanneer de klant het opende en of het
 * geaccepteerd is) en de sjablonen (achterliggende pdf's). Toegang: module
 * Offertes (middleware op /admin/offertes).
 */
export default async function OffertesPagina({ searchParams }: { searchParams?: { offerte?: string; tab?: string; bedrijf?: string } }) {
  // Weergave Media of Solutions: standaard enkel dat bedrijf, af te zetten met ?bedrijf=alle (2 dec 2026).
  const w = await lijstWeergave((await leesPersoon())?.userId, searchParams?.bedrijf)
  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h1 className="text-xl sm:text-2xl font-semibold flex items-center gap-2"><FileSignature className="h-6 w-6" />Offertes</h1>
        <p className="text-sm text-gray-500 mt-0.5">Opmaken of een pdf versturen, en zien wanneer de klant opent en aanvaardt.</p>
        <div className="mt-2"><BedrijfFilterChip weergave={w.weergave} alle={w.alle} vast={w.vast} /></div>
      </div>
      <OffertesClient tabStart={searchParams?.tab === 'sjablonen' ? 'sjablonen' : searchParams?.tab === 'instellingen' ? 'instellingen' : 'offertes'} focus={searchParams?.offerte ?? null} alleBedrijven={w.alle} />
    </div>
  )
}
