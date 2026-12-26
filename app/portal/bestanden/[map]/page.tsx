export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronLeft, Files, Folder } from 'lucide-react'
import { createAdminSupabaseClient, signedUrlMap } from '@/lib/supabase/server'
import { requirePortalView, sessionCan } from '@/lib/portal-auth'
import { BUCKET, LOSSE_BESTANDEN } from '@/lib/client-uploads'
import { metVanTeam, vanOnsTeam } from '@/lib/client-uploads-server'
import { Uploader, type Bestaand } from '../uploader'
import { laadMapKeuzes } from '../data'
import { rijOfFout } from '@/lib/leesfout'

/**
 * Eén map — of de verzamelplek voor bestanden zonder map ("los").
 *
 * Bewust hetzelfde scherm voor beide: losse bestanden gedragen zich verder
 * precies als een map, en een tweede variant zou alleen maar uit elkaar lopen.
 */
export default async function PortalMapPage({ params }: { params: Promise<{ map: string }> }) {
  const { map } = await params
  const session = await requirePortalView('files')
  const magUploaden = sessionCan(session, 'files', 'upload')
  const admin = createAdminSupabaseClient()

  const isLos = map === 'los'
  let naam = LOSSE_BESTANDEN
  let beschrijving: string | null = null

  if (!isLos) {
    // De filter op client_id is de beveiliging: zonder dat opent een gegokt id
    // de map van een andere klant.
    const data = rijOfFout(await admin
      .from('client_upload_folders')
      .select('id, naam, beschrijving')
      .eq('id', map).eq('client_id', session.clientId)
      .maybeSingle())
    if (!data) notFound()
    naam = data.naam
    beschrijving = data.beschrijving
  }

  const { data, error } = await metVanTeam((extra) => {
    const vraag = admin
      .from('client_uploads')
      .select(`id, titel, beschrijving, bestandspad, bestandsnaam, mimetype, grootte, status, auth_user_id, created_at, map_id${extra}`)
      .eq('client_id', session.clientId)
      .order('created_at', { ascending: false })
      .limit(500)
    return isLos ? vraag.is('map_id', null) : vraag.eq('map_id', map)
  })
  if (error && !/map_id|does not exist|could not find/i.test(error.message)) throw new Error(error.message)

  const rijen = (data ?? []) as unknown as Record<string, unknown>[]
  // Eén oproep voor alle links; per foto tekenen betekende één HTTP-verzoek per
  // foto, en een map met honderden foto's is precies waar dit voor bedoeld is.
  const [urls, mappen, vanOns] = await Promise.all([
    signedUrlMap(admin, BUCKET, rijen.map((r) => String(r.bestandspad)), 60 * 60),
    laadMapKeuzes(session.clientId),
    vanOnsTeam(admin, rijen),
  ])

  const uploads: Bestaand[] = rijen.map((rij) => {
    const { bestandspad: _weg, auth_user_id: _door, van_team: _team, ...rest } = rij
    void _weg; void _door; void _team
    return { ...rest, van_ons: vanOns(rij), url: urls.get(String(rij.bestandspad)) ?? null } as Bestaand
  })

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <Link
          href="/portal/bestanden"
          className="inline-flex items-center gap-1 text-xs font-medium text-gray-500 hover:text-black mb-2"
        >
          <ChevronLeft className="h-3.5 w-3.5" />Alle mappen
        </Link>
        <h1 className="text-xl sm:text-2xl font-semibold flex items-center gap-2">
          {isLos ? <Files className="h-6 w-6" /> : <Folder className="h-6 w-6" />}
          {naam}
        </h1>
        {beschrijving && <p className="text-sm text-gray-500 mt-0.5">{beschrijving}</p>}
        {isLos && (
          <p className="text-sm text-gray-500 mt-0.5">
            Bestanden die (nog) in geen enkele map staan. Verplaatsen kan met het mapicoontje.
          </p>
        )}
      </div>

      <Uploader
        mapId={isLos ? null : map}
        initieel={uploads}
        magUploaden={magUploaden}
        mappen={mappen}
      />
    </div>
  )
}
