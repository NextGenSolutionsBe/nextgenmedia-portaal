import { ProjectenBord } from '../projecten-bord'

export const dynamic = 'force-dynamic'

/** Projecten van NextGenMedia (30 nov 2026): het werk na de Pipeline, per dienst. */
export default function ProjectenMedia() {
  return <ProjectenBord bedrijf="nextgenmedia" />
}
