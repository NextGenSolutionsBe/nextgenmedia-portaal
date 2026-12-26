import { ProjectenBord } from '../projecten-bord'
import { vastBlok } from '@/lib/bedrijven/pagina-blok'

export const dynamic = 'force-dynamic'

/** Projecten van NextGenSolutions (30 nov 2026): audits en implementaties na de Pipeline. */
export default async function ProjectenSolutions() {
  // Wie aan Media vastzit, ziet dit bord niet (de API weigert ook).
  const blok = await vastBlok('nextgensolutions')
  if (blok) return blok
  return <ProjectenBord bedrijf="nextgensolutions" />
}
