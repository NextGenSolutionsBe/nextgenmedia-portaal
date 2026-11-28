export const dynamic = 'force-dynamic'

import { BlogAccountsManager } from './blog-accounts-manager'
import { bedrijfBlok } from '@/lib/bedrijven/pagina-blok'

export default async function BlogAccountsPage() {
  // Hoort enkel bij NextGenMedia: in de weergave van het andere bedrijf niet tonen.
  const blok = await bedrijfBlok('nextgenmedia')
  if (blok) return blok
  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h1 className="text-xl sm:text-2xl font-semibold">Blogprojecten</h1>
        <p className="text-sm text-gray-500 mt-0.5">Framer-projecten koppelen, planning instellen en blogs genereren.</p>
      </div>
      <BlogAccountsManager />
    </div>
  )
}
