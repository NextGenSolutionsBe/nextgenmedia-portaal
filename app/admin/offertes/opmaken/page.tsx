import { FileSignature } from 'lucide-react'
import { OfferteOpmaken } from './opmaken-client'
import { leesInstellingen } from '@/lib/instellingen/laden'

export const dynamic = 'force-dynamic'

/**
 * Offerte opmaken: klant kiezen, algemene gegevens, enkel de fiches van de
 * diensten die je aanbiedt, het prijsblok. De server maakt er een nette pdf
 * van; versturen gaat daarna via de mail met voorbeeld, zoals elke offerte.
 * ?client=… en ?opdracht=… vullen klant en project in; ?id=… past een concept aan.
 */
export default async function OfferteOpmakenPagina({ searchParams }: { searchParams?: { client?: string; opdracht?: string; id?: string } }) {
  // Migratie naar een ander platform (Care, nieuwe werking fase 6): het vanaf-bedrag uit Instellingen → Werking.
  // Lukt het lezen niet, dan geen knoppen voor pakketten en presets: nooit de beginprijzen als onze prijzen tonen.
  const werking = await leesInstellingen(true).then((i) => i.werking).catch(() => null)
  const migratie = werking?.care.migratie_vanaf ?? null
  // Pakketten social media, Community management en losse foto en video (nieuwe werking fase 7).
  const media = werking?.media ?? null
  // Presets (websites, hosting, onderhoud, ads, strategie) en branding (werking versie 3, fase 6a).
  const presets = werking?.presets ?? null
  return (
    <div className="space-y-5 animate-fade-in">
      <div>
        <h1 className="text-xl sm:text-2xl font-semibold flex items-center gap-2"><FileSignature className="h-6 w-6" />{searchParams?.id ? 'Offerte aanpassen' : 'Offerte opmaken'}</h1>
        <p className="text-sm text-gray-500 mt-0.5">Je ziet eerst een voorbeeld. Er vertrekt niets tot je de mail verstuurt.</p>
      </div>
      <OfferteOpmaken beginKlant={searchParams?.client ?? null} opdrachtId={searchParams?.opdracht ?? null} offerteId={searchParams?.id ?? null} migratieVanaf={migratie} media={media} presets={presets} />
    </div>
  )
}
