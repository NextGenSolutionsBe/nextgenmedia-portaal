import { ProjectenBord } from '../projecten-bord'
import { vastBlok } from '@/lib/bedrijven/pagina-blok'

export const dynamic = 'force-dynamic'

/** Projecten van NextGenMedia (30 nov 2026): het werk na de Pipeline, per dienst. */
export default async function ProjectenMedia() {
  // Wie aan Solutions vastzit, ziet dit bord niet (de API weigert ook).
  const blok = await vastBlok('nextgenmedia')
  if (blok) return blok
  return <ProjectenBord bedrijf="nextgenmedia" />
}
