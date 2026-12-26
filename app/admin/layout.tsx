import { Fragment } from 'react'
import { redirect } from 'next/navigation'
import { leesAdminIdentiteit } from '@/lib/admin-identiteit'
import { AdminSidebar } from '@/components/admin/sidebar'
import { AdminTopBar } from '@/components/admin/admin-topbar'
import { MijnModules } from '@/components/admin/mijn-modules'
import { Toaster } from 'sonner'
import { SnelLaden } from '@/components/snel-laden'
import { leesInstellingen, leesPersoon, leesVoorkeuren } from '@/lib/instellingen/laden'
import { moduleBeschikbaar, magActie, MODULE_INSTELLINGEN_KEY } from '@/lib/instellingen/model'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { leesBedrijfFilter, vastBedrijfVan } from '@/lib/bedrijven/weergave'

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  // Rol + modulerechten komen bij voorkeur uit de middleware, die ze net al
  // opzocht; anders leest dit ze alsnog uit de database. Zie
  // lib/admin-identiteit.ts — daar staat ook waarom die header veilig is.
  // Werknemer = enkel toegestane modules in de sidebar (admin = alles → undefined).
  const ik = await leesAdminIdentiteit()
  if (!ik) redirect('/login')

  const role = ik.role
  const allowedModules = ik.modules

  if (role !== 'admin' && role !== 'employee') redirect('/login?reden=geen_toegang')

  // Centrale instellingen voor de zijbalk (zichtbaarheid per tabblad, rol,
  // persoonlijke voorkeuren). Faalt dit, dan toont de zijbalk alles zoals vroeger.
  // Alles tegelijk: elke lezing apart wachten kostte vier rondes na elkaar.
  // Wie ook een personeelsdossier heeft (bv. een student met modules), krijgt
  // "Mijn werk": inklokken, planning en beschikbaarheid op dezelfde login.
  const dossierLezing = (async () => {
    try {
      const { data } = await createAdminSupabaseClient().from('personeel').select('id, actief').eq('auth_user_id', ik.userId).maybeSingle()
      return data as { id: string; actief: boolean | null } | null
    } catch { return null }
  })()
  const [instellingen, persoon, voorkeuren, dossier, bedrijfFilter, bedrijfVast] = await Promise.all([
    leesInstellingen(), leesPersoon(), leesVoorkeuren(ik.userId), dossierLezing, leesBedrijfFilter(ik.userId), vastBedrijfVan(ik.userId),
  ])
  const verborgenPersoonlijk = persoon ? voorkeuren : []
  const rol = persoon?.rol ?? (role === 'admin' ? 'hoofdbeheerder' : 'medewerker')
  const mijnWerk = !!dossier && dossier.actief !== false
  const toonInstellingen = role === 'admin' || (!!persoon && moduleBeschikbaar(instellingen, persoon, MODULE_INSTELLINGEN_KEY) && magActie(instellingen, persoon, MODULE_INSTELLINGEN_KEY, 'instellingen'))

  // Wat echt open staat, zoals in de middleware en de zijbalk: een module die verborgen is of dicht voor je rol, geeft nergens een knop.
  const mijnModules = role === 'admin' ? null : (allowedModules ?? []).filter((m) => moduleBeschikbaar(instellingen, { rol, modules: allowedModules ?? null }, m))

  return (
    <div className="flex min-h-screen">
      {/* Eerst: zo vangt het de eerste vragen van de pagina op (zie lib/snel-laden.ts). */}
      <SnelLaden wie={ik.userId} />
      <Toaster richColors position="top-right" />
      <AdminSidebar
        allowedModules={allowedModules}
        isEmployee={role === 'employee'}
        naam={ik.naam}
        email={ik.email}
        fotoVersie={ik.fotoVersie}
        /* Enkel wat de zijbalk leest: bedragen, doelen en bankgegevens horen niet in elke browser. */
        instellingen={{ modules: instellingen.modules, rechten: instellingen.rechten }}
        rol={rol}
        verborgenPersoonlijk={verborgenPersoonlijk}
        toonInstellingen={toonInstellingen}
        mijnWerk={mijnWerk}
        bedrijfFilter={bedrijfFilter}
        bedrijfVast={!!bedrijfVast}
      />
      <main className="flex-1 min-w-0 md:ml-[var(--sidebar-width)] min-h-screen overflow-x-clip">
        <div className="max-w-[1400px] mx-auto px-4 pb-8 pt-0 md:pt-6 md:px-6 lg:px-8">
          {/* Zoeken (Cmd/Ctrl+K) en het belletje voor iedereen van het team (3 dec 2026): de API's tonen
              een medewerker enkel wat hij mag zien (meldingen per module en per bedrijf). De snelknoppen
              (nieuwe klant, contract, factuur) blijven voor zaakvoerders. */}
          <AdminTopBar snelknoppen={role === 'admin'} timer={role === 'admin' || ['projecten', 'ngs_levering', 'nextgensolutions'].some((m) => (allowedModules ?? []).includes(m))} />
          {/* De inhoud hangt aan de weergave (2 dec 2026): wisselen tussen Agency, Media en Solutions laat
              elk scherm opnieuw beginnen met de nieuwe keuze, in plaats van de oude vast te houden. */}
          <MijnModules modules={mijnModules}><Fragment key={bedrijfFilter}>{children}</Fragment></MijnModules>
        </div>
      </main>
    </div>
  )
}
