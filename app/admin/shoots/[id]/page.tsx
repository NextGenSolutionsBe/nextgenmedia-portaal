import { redirect } from 'next/navigation'
import { magIk } from '@/lib/instellingen/laden'
import { isDatum } from '@/lib/shoots/model'
import { ShootEditor } from './shoot-editor'
import { vastBlok } from '@/lib/bedrijven/pagina-blok'

export const dynamic = 'force-dynamic'
const uur = (v: string | undefined) => (v && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null)

/**
 * Eén shoot in de shoot planner (id = "nieuw" voor een nieuwe, met ?datum=, ?klant=, ?van= en ?tot=; ?terug=agenda vanuit de agenda).
 * Vanuit de agenda ook ?lijst= (de lijst in de agenda) en ?wie= (e-mailadressen van wie erbij is, gescheiden door komma's).
 * ?versturen=1 (8 dec 2026): het venster om het shootplan te versturen gaat meteen open (na het aanmaken, vanuit Op te volgen of het belletje).
 */
export default async function ShootPagina({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ datum?: string; klant?: string; van?: string; tot?: string; terug?: string; lijst?: string; wie?: string; versturen?: string; omzet?: string; titel?: string }> }) {
  // Shoots horen bij NextGenMedia. Enkel wie aan Solutions vastzit, komt er niet in.
  const blok = await vastBlok('nextgenmedia')
  if (blok) return blok
  const { id } = await params
  const sp = await searchParams
  const nieuw = id === 'nieuw'
  if (!nieuw && !/^[0-9a-f-]{36}$/i.test(id)) redirect('/admin/shoots')
  if (!(await magIk('shoots', nieuw ? 'toevoegen' : 'bekijken'))) redirect('/admin/shoots')
  const [aanpassen, verwijderen] = await Promise.all([magIk('shoots', nieuw ? 'toevoegen' : 'aanpassen'), magIk('shoots', 'verwijderen')])
  return (
    <div className="animate-fade-in">
      <ShootEditor id={id} startDatum={isDatum(sp.datum) ? sp.datum : null} startKlant={sp.klant && /^[0-9a-f-]{36}$/i.test(sp.klant) ? sp.klant : null}
        startVan={uur(sp.van)} startTot={uur(sp.tot)} terug={sp.terug === 'agenda' ? 'agenda' : null}
        startLijst={nieuw && sp.lijst && /^[0-9a-f-]{36}$/i.test(sp.lijst) ? sp.lijst : null}
        startWie={nieuw && sp.wie ? sp.wie.split(',').map((e) => e.trim().toLowerCase()).filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)).slice(0, 20) : []}
        versturen={!nieuw && sp.versturen === '1'}
        omzetItem={nieuw && sp.omzet && /^[0-9a-f-]{36}$/i.test(sp.omzet) ? sp.omzet : null}
        startTitel={nieuw && sp.titel ? sp.titel.slice(0, 200) : null}
        magAanpassen={!!aanpassen} magVerwijderen={!!verwijderen && !nieuw} />
    </div>
  )
}
