import { redirect } from 'next/navigation'
import { PackageCheck } from 'lucide-react'
import { magIk, leesInstellingen } from '@/lib/instellingen/laden'
import { OpleveringenAdmin } from './opleveringen-admin'
import { bedrijfBlok } from '@/lib/bedrijven/pagina-blok'

export const dynamic = 'force-dynamic'

/** Opleveringen: video's, ontwerpen, foto's en documenten laten bekijken, downloaden en feedback geven. */
export default async function OpleveringenPage() {
  // Hoort enkel bij NextGenMedia: in de weergave van het andere bedrijf niet tonen.
  const blok = await bedrijfBlok('nextgenmedia')
  if (blok) return blok
  if (!(await magIk('opleveringen', 'bekijken'))) redirect('/admin')
  const [toevoegen, aanpassen, verwijderen, inst] = await Promise.all([magIk('opleveringen', 'toevoegen'), magIk('opleveringen', 'aanpassen'), magIk('opleveringen', 'verwijderen'), leesInstellingen()])
  const dagen = inst.werking.opleveringen.bewaar_dagen
  // Branding (werking versie 3, fase 6a): de prijs van een extra revisieronde.
  const extra = inst.werking.presets.branding
  return (
    <div className="space-y-5 animate-fade-in">
      <div>
        <h1 className="text-xl sm:text-2xl font-semibold flex items-center gap-2"><PackageCheck className="h-6 w-6" />Opleveringen</h1>
        <p className="text-sm text-gray-500 mt-0.5">Video, ontwerp, foto&apos;s en documenten voor klanten. Bestanden blijven {dagen} {dagen === 1 ? 'dag' : 'dagen'} beschikbaar: bewaar altijd een backup.</p>
      </div>
      <OpleveringenAdmin magToevoegen={!!toevoegen} magAanpassen={!!aanpassen} magVerwijderen={!!verwijderen} bewaarDagen={dagen} extraRonde={{ prijs: extra.extra_ronde, bevestigd: extra.bevestigd }} />
    </div>
  )
}
