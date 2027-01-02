export const dynamic = 'force-dynamic'

import { FormulierenLijst } from './formulieren-lijst'
import { bedrijfBlok } from '@/lib/bedrijven/pagina-blok'

/**
 * Formulieren — intake- en algemene formulieren die klanten via een link
 * invullen. Toegang (module 'formulieren') regelt de middleware centraal.
 * `?klant=<id>` komt uit de klant-hub ("Formulier versturen").
 */
export default async function FormulierenPagina({ searchParams }: { searchParams: { klant?: string } }) {
  // Hoort enkel bij NextGenMedia: in de weergave van het andere bedrijf niet tonen.
  const blok = await bedrijfBlok('nextgenmedia')
  if (blok) return blok
  const klant = typeof searchParams?.klant === 'string' && /^[0-9a-f-]{36}$/i.test(searchParams.klant) ? searchParams.klant : null
  return <FormulierenLijst klantId={klant} />
}
