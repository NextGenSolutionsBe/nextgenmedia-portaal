import { MateriaalClient } from './materiaal-client'
import { bedrijfBlok } from '@/lib/bedrijven/pagina-blok'

export const dynamic = 'force-dynamic'

export default async function MateriaalPage() {
  // Hoort enkel bij NextGenMedia: in de weergave van het andere bedrijf niet tonen.
  const blok = await bedrijfBlok('nextgenmedia')
  if (blok) return blok
  return <MateriaalClient />
}
