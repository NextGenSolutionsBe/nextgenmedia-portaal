import { ProjectenBord } from '../projecten-bord'
import { leesAdminIdentiteit } from '@/lib/admin-identiteit'

export const dynamic = 'force-dynamic'

/** Projecten van NextGenSolutions (30 nov 2026): audits en implementaties na de Pipeline. */
export default async function ProjectenSolutions() {
  const ident = await leesAdminIdentiteit().catch(() => null)
  // Wie enkel de levering mag (zonder de module NextGenSolutions), ziet het tabblad Cijfers niet.
  const verkoop = !ident?.modules || ident.modules.includes('nextgensolutions')
  return <ProjectenBord bedrijf="nextgensolutions" tabs={verkoop ? undefined : ['projecten', 'levering']} />
}
