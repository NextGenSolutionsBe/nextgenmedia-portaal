export const dynamic = 'force-dynamic'

import { Suspense } from 'react'
import Link from 'next/link'
import lazy from 'next/dynamic'
import { overlegLoopt } from '@/lib/werking/instellingen'
import { WerkvoorraadBlok } from './ritme/werkvoorraad'
import { getActor, actorCanSee } from '@/lib/actor-modules'
import { TodayPanel } from './today-panel'
import { RecentActivity } from './recent-activity'
import { OpvolgingPanel } from './opvolging-panel'
import { TakenBlok } from '@/components/admin/taken-blok'
import { MailProjecten } from '@/components/admin/mail-projecten'
import { magIk, leesInstellingen } from '@/lib/instellingen/laden'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { mijnDeadlines, deadlinesAf } from '@/lib/agenda/deadlines-server'
import { leesAdminIdentiteit } from '@/lib/admin-identiteit'
import { leesBedrijfFilter } from '@/lib/bedrijven/weergave'
import { Lichtblad } from '@/components/ui/lichtblad'
import { CijferTegels, MaandKaart } from './cijfers-vandaag'
import { DeadlinesBlok } from './agenda/deadlines-blok'
import { MijnTakenBlok } from './agenda/mijn-taken-blok'
import { mijnTaken } from '@/lib/agenda/mijn-taken-server'
import { SnelleAgendaKnoppen } from './agenda/inspreken'
import { TeClassificeren } from '@/components/admin/te-classificeren'
import { aantalTeClassificeren } from '@/lib/bedrijven/server'

// Ritme is een apart tabblad (enkel zaakvoerders): pas laden als het opengaat, niet bij elke start van het Command Center.
const RitmeClient = lazy(() => import('./ritme/ritme-client').then((m) => m.RitmeClient), { loading: () => <div className="card-base text-sm text-gray-400">Ritme laden…</div> })

/** Te classificeren (verbeterplan fase 1): enkel een telling hier; de lijst laadt pas bij het openklappen. */
async function TeClassificerenBlok() {
  const aantal = await aantalTeClassificeren()
  return aantal > 0 ? <TeClassificeren aantal={aantal} /> : null
}

/** Jouw deadlines van vandaag (en wat de voorbije week niet af raakte), met hoeveel er al af is. */
async function AgendaDeadlines({ userId }: { userId: string }) {
  const [lijst, af, aanpassen] = await Promise.all([
    mijnDeadlines(createAdminSupabaseClient(), userId).catch(() => null),
    deadlinesAf(createAdminSupabaseClient(), userId).catch(() => 0),
    magIk('agenda', 'aanpassen'),
  ])
  return <DeadlinesBlok begin={lijst} af={af} magAanpassen={!!aanpassen} />
}

/** Medewerkers (2 dec 2026): al hun open taken op één plek, met afvinken en "nog nodig". */
async function MijnTaken({ userId }: { userId: string }) {
  const lijst = await mijnTaken(createAdminSupabaseClient(), userId).catch(() => null)
  return <MijnTakenBlok begin={lijst} />
}

// Compact Command Center: wat beslist moet worden (nieuwe projecten), taken,
// Op te volgen (enkel blokken waar iets in staat, dringendste eerst) en wat
// daar niet al in staat. Recente activiteit ingeklapt onderaan. Het vroegere
// contractenblok met tellers staat niet meer hier: de opvolging zit in
// "Op te volgen", de cijfers in Klantcontracten. Notificaties leven in het globale belletje. De zware module-
// widgets (finance/lifecycle/blogs/framer/scripts) zijn verplaatst naar hun
// eigen modules — niet verwijderd, enkel niet meer op het dashboard.
//
// BELANGRIJK: dit scherm is niet per module afgeschermd door de middleware
// (iedereen mag /admin), dus filteren we hier zelf. Een appointment setter met
// enkel de Verkoop-module hoort hier geen klanten, contracten of facturen te
// zien — die ziet enkel zijn eigen pipeline.
export default async function CommandCenter({ searchParams }: { searchParams?: { tab?: string; deel?: string } }) {
  const today = new Date()
  const actor = await getActor()
  const can = (key: string) => !!actor && actorCanSee(actor, key)
  const isAdmin = !!actor?.isAdmin
  const ritme = isAdmin && searchParams?.tab === 'ritme'
  const [agendaToevoegen, meetingsPlannen, inst, ik, weergave] = await Promise.all([
    can('agenda') ? magIk('agenda', 'toevoegen') : null,
    can('meetings') ? magIk('meetings', 'toevoegen') : null,
    isAdmin ? leesInstellingen() : null,
    leesAdminIdentiteit(),
    leesBedrijfFilter(actor?.userId),
  ])
  // Tijdens het vaste weekoverleg: één regel bovenaan die het overleg opent.
  const brussel = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Brussels', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(today)
  const dagNr = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(brussel.find((p) => p.type === 'weekday')?.value ?? '') + 1
  const uurNu = `${brussel.find((p) => p.type === 'hour')?.value ?? '00'}:${brussel.find((p) => p.type === 'minute')?.value ?? '00'}`
  const uurGetal = Number(uurNu.slice(0, 2)), groet = uurGetal < 6 ? 'Goeienacht' : uurGetal < 12 ? 'Goeiemorgen' : uurGetal < 18 ? 'Goeiemiddag' : 'Goeienavond'
  const voornaam = ik?.naam?.trim().split(/\s+/)[0] ?? null
  const overlegNu = !!inst && overlegLoopt(inst.werking, dagNr, uurNu)

  return (
    <div className="space-y-5 animate-fade-in">
      <Lichtblad />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="groot-cijfer !text-[clamp(2rem,1.4rem+2.2vw,3rem)]">{groet}{voornaam ? `, ${voornaam}` : ''}</h1>
          <p className="text-sm text-gray-600 mt-1.5">
            Command Center · {today.toLocaleDateString('nl-BE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Brussels' })}
          </p>
        </div>
        {/* Snel: een taak inspreken (komt in de agenda) of een meeting inplannen. */}
        <SnelleAgendaKnoppen magToevoegen={!!agendaToevoegen} magMeetings={!!meetingsPlannen} />
      </div>

      {/* Ritme (fase 7): scorecard, weekoverleg, doelen, beslissingen en beloftes als tabblad, enkel voor de zaakvoerders. */}
      {isAdmin && (
        <div className="tab-strook">
          {([['', 'Vandaag'], ['ritme', 'Ritme']] as const).map(([k, l]) => (
            <Link key={k} href={k ? `/admin?tab=${k}` : '/admin'} prefetch={false} className={`tab-pil ${ritme === !!k ? 'actief' : ''}`}>{l}</Link>
          ))}
        </div>
      )}
      {overlegNu && !(ritme && searchParams?.deel === 'overleg') && (
        <Link href="/admin?tab=ritme&deel=overleg" prefetch={false} className="card-base flex items-center gap-2 text-sm font-medium hover:bg-gray-50">
          <span className="h-2 w-2 rounded-full bg-black" aria-hidden />Het weekoverleg loopt nu<span className="flex-1" /><span className="text-gray-500">Openen →</span>
        </Link>
      )}
      {ritme ? <RitmeClient start={searchParams?.deel} /> : <>

      {/* Zaakvoerders: links je deadlines, rechts de maand tegenover het doel (het licht erachter blijft zichtbaar), daaronder vier cijfers. */}
      {actor && isAdmin && (
        <>
          <div className="grid gap-4 lg:grid-cols-12">
            {can('agenda') && <div className="lg:col-span-5"><Suspense fallback={<div className="card-base h-[300px] skelet" />}><AgendaDeadlines userId={actor.userId} /></Suspense></div>}
            <div className="lg:col-span-7 lg:flex lg:flex-col lg:justify-end"><Suspense fallback={<div className="card-base h-[230px] skelet" />}><MaandKaart filter={weergave} /></Suspense></div>
          </div>
          <Suspense fallback={<div className="grid gap-4 grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="tegel h-[190px]" />)}</div>}><CijferTegels filter={weergave} /></Suspense>
        </>
      )}
      {actor && !isAdmin && can('agenda') && <Suspense fallback={null}><MijnTaken userId={actor.userId} /></Suspense>}

      {/* Nieuwe projecten uit de mail: Ja (projectkaart) of Nee. Enkel als er iets te beslissen is. */}
      {can('opdrachten') && <MailProjecten />}

      {/* Taken aan elkaar toewijzen, gesynchroniseerd met ClickUp. */}
      {/* Zaakvoerders: taken aan elkaar toewijzen. Medewerkers zien hun taken in Mijn taken hierboven (niet dubbel). */}
      {actor && isAdmin && <TakenBlok />}

      {/* Te classificeren: records zonder zeker bedrijf of dienst (zaakvoerders). */}
      {isAdmin && (
        <Suspense fallback={null}>
          <TeClassificerenBlok />
        </Suspense>
      )}

      {/* Op te volgen — bovenaan: concreet wie en wat, per module afgeschermd. */}
      <Suspense fallback={<div className="card-base text-sm text-gray-400">Opvolging laden…</div>}>
        <OpvolgingPanel modules={actor?.modules ?? null} userId={actor?.userId ?? null} />
      </Suspense>

      {/* Vandaag — enkel wat niet al bij "Op te volgen" staat (blogs, websitefeedback, klanttaken). */}
      <Suspense fallback={null}>
        <TodayPanel modules={actor?.modules ?? null} userId={actor?.userId ?? null} />
      </Suspense>

      {/* Werkvoorraad per bedrijf (fase 7): weken getekend werk. */}
      {isAdmin && <WerkvoorraadBlok />}

      {/* Recente activiteit — ingeklapt onderaan: nuttig om iets terug te vinden, geen dagelijkse actie. Admin-only (audit-log). */}
      {isAdmin && (
        <details className="card-base group">
          <summary className="cursor-pointer list-none text-sm font-semibold text-gray-700 flex items-center gap-2">
            <span className="text-gray-400 group-open:rotate-90 transition-transform">›</span>Recente activiteit
          </summary>
          <div className="mt-3">
            <Suspense fallback={<div className="text-sm text-gray-400">Laden…</div>}>
              <RecentActivity kaal />
            </Suspense>
          </div>
        </details>
      )}
      </>}
    </div>
  )
}
