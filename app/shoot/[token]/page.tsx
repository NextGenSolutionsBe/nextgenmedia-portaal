export const dynamic = 'force-dynamic'

import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { Aperture } from 'lucide-react'
import { NgmKop, NgmSchil, NgmVoet } from '@/components/ngm-merk'
import { createAdminSupabaseClient, getSessionUser, getUserRole, isActiveStaff } from '@/lib/supabase/server'
import { isAutomatischeBezoeker } from '@/lib/klant-geopend'
import { baseUrl } from '@/lib/email'
import { vandaagBrussel } from '@/lib/content/deadline-model'
import { markeerGeopend, vindLink } from '@/lib/shoots/server'
import { bevestigStand, googleAgendaLink, magBevestigen, momentTekst } from '@/lib/shoots/agenda'
import { ShootplanWeergave } from './weergave'
import { BevestigBlok } from './bevestigen'

export const metadata: Metadata = { title: 'Shootplan', robots: { index: false, follow: false } }

/**
 * Het shootplan voor wie de mail kreeg: bevestigen en in de agenda zetten,
 * programma per uur, adressen (Google Maps en Waze), wie er is (tikken om te
 * bellen), shotlist, paklijst en de pdf. Enkel met de persoonlijke link; toont
 * altijd de laatste versie.
 */
export default async function ShootPagina({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const admin = createAdminSupabaseClient()
  const l = await vindLink(admin, token)

  // In de huisstijl van NextGenMedia (components/ngm-merk.tsx).
  const kop = <NgmKop label="Shootplan" breedte="2xl" />

  if (!l) {
    return (
      <NgmSchil>
        {kop}
        <div className="flex-1 flex items-center justify-center p-4">
          <div className="bg-white border border-gray-200 rounded-2xl p-8 text-center max-w-md">
            <div className="h-12 w-12 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-3"><Aperture className="h-6 w-6 text-gray-500" /></div>
            <h1 className="font-semibold text-lg mb-1">Deze link werkt niet meer.</h1>
            <p className="text-sm text-gray-500">Ze is verlopen of de shoot is niet meer beschikbaar. Vraag NextGenMedia om een nieuwe link.</p>
          </div>
        </div>
      </NgmSchil>
    )
  }

  // Geopend: enkel als de ontvanger kijkt (niet het team, geen linkvoorbeeld of virusscanner).
  const ua = (await headers()).get('user-agent')
  let team = false
  try {
    const ik = await getSessionUser()
    team = !!ik && ((await getUserRole(ik.id)) === 'admin' || (await isActiveStaff(ik.id)))
  } catch { team = false }
  if (!team && !isAutomatischeBezoeker(ua)) await markeerGeopend(admin, l.linkId).catch(() => null)

  const s = l.shoot
  const geannuleerd = s.status === 'geannuleerd'
  const link = `${baseUrl().replace(/\/$/, '')}/shoot/${token}`
  const metDatum = !!s.datum && !geannuleerd

  return (
    <NgmSchil>
      {kop}
      <ShootplanWeergave
        s={s}
        pdf={`/api/shoot/${token}/pdf`}
        kanVinken={team && !geannuleerd}
        bovenaan={geannuleerd ? null : (
          <BevestigBlok
            token={token}
            stand={bevestigStand(l, s)}
            bevestigdOp={l.bevestigd_op}
            kan={magBevestigen(s, vandaagBrussel())}
            team={team}
            agenda={metDatum ? `/api/shoot/${token}/agenda` : null}
            google={metDatum ? googleAgendaLink(s, link) : null}
            wanneer={momentTekst(s)}
          />
        )}
      />
      <NgmVoet />
    </NgmSchil>
  )
}
