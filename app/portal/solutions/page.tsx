export const dynamic = 'force-dynamic'

import { Workflow } from 'lucide-react'
import { requirePortalView, sessionCan } from '@/lib/portal-auth'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { portaalSolutions } from '@/lib/ngs/levering-server'
import { SolutionsKlant } from './solutions-klant'
import { leesInstellingen } from '@/lib/instellingen/laden'
import { juridischIngevuld } from '@/lib/werking/instellingen'
import { ngsDienstenVan, klantUrenVoorApp } from '@/lib/klanten/solutions-server'
import { heeftAiSoftware } from '@/lib/klanten/solutions'
import { UrenKlant } from './uren-klant'

/**
 * Klantapp — Software en automatisatie (verbeterplan K88): het project bij NextGen
 * Solutions (per workflow de fase, de uitleg en de video; werking versie 3: geen
 * user stories of prijs meer) en wat in Care zit.
 * Altijd gekeyd op de geresolveerde klant. Bij AI software op maat (13 dec 2026) ook de
 * uren van de projecten per uur: per dag wat we deden en wat de klant verschuldigd is.
 */
export default async function PortalSolutionsPage() {
  const session = await requirePortalView('solutions')
  const admin = createAdminSupabaseClient()
  // Lukt het lezen niet, dan zegt de pagina dat (error.tsx): nooit "er loopt nog geen project" of uren die stil wegvallen.
  const [data, inst, diensten] = await Promise.all([
    portaalSolutions(admin, session.clientId),
    leesInstellingen().catch(() => null),
    ngsDienstenVan(admin, session.clientId),
  ])
  // AI software op maat (13 dec 2026): de uren van deze maand, wat we deden en wat je verschuldigd bent.
  const uren = heeftAiSoftware(diensten) ? await klantUrenVoorApp(admin, session.clientId) : null
  if (!uren && heeftAiSoftware(diensten)) throw new Error('De uren zijn even niet te lezen.')
  // Voorwaarden van Care (Instellingen → Werking → Juridische teksten): enkel zodra ze ingevuld zijn.
  const careVoorwaarden = inst && juridischIngevuld(inst.werking.juridisch.care_voorwaarden) ? inst.werking.juridisch.care_voorwaarden : null
  return (
    <div className="space-y-5 animate-fade-in">
      <div>
        <h1 className="text-2xl font-semibold flex items-center gap-2"><Workflow className="h-6 w-6" />Software en automatisatie</h1>
        <p className="text-sm text-gray-600 mt-1">Je project bij NextGenSolutions: per onderdeel waar we staan.</p>
      </div>
      {uren && <UrenKlant start={uren} />}
      {(!uren || data.projecten.length > 0 || data.care.length > 0) && <SolutionsKlant data={data} magGoedkeuren={sessionCan(session, 'solutions', 'goedkeuren')} careVoorwaarden={careVoorwaarden} />}
    </div>
  )
}
