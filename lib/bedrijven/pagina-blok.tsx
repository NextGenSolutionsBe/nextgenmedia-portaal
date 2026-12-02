import 'server-only'
import Link from 'next/link'
import { getSessionUser } from '@/lib/supabase/server'
import { leesBedrijfFilter, vastBedrijfVan } from './weergave'

/**
 * Een pagina die enkel bij één bedrijf hoort (versie 3, 28 nov 2026). Staat de
 * weergave op het andere bedrijf, dan toont de pagina dat in plaats van de
 * inhoud: wie kan wisselen, krijgt de knop; wie maar bij één bedrijf hoort, ziet
 * dat dit niet voor hem is. `null` = de pagina mag gewoon tonen.
 */
export async function bedrijfBlok(bedrijf: 'nextgenmedia' | 'nextgensolutions'): Promise<JSX.Element | null> {
  const ik = await getSessionUser().catch(() => null)
  const weergave = await leesBedrijfFilter(ik?.id)
  if (weergave === 'alles' || weergave === bedrijf) return null
  const naam = bedrijf === 'nextgensolutions' ? 'NextGenSolutions' : 'NextGenMedia'
  const vast = await vastBedrijfVan(ik?.id)
  return (
    <div className="max-w-xl mx-auto mt-10 card-base text-center space-y-2">
      <h1 className="text-lg font-semibold text-gray-900">Dit hoort bij {naam}</h1>
      {vast
        ? <p className="text-sm text-gray-600">Je werkt voor het andere bedrijf, dus dit staat niet in jouw app.</p>
        : <p className="text-sm text-gray-600">Je weergave staat op het andere bedrijf. Kies Alles of {bedrijf === 'nextgensolutions' ? 'Solutions' : 'Media'} in de zijbalk om dit te zien.</p>}
      <Link href="/admin" className="btn-secondary text-sm inline-flex">Naar het Command Center</Link>
    </div>
  )
}

/**
 * Enkel voor wie aan het andere bedrijf vastzit (2 dec 2026): de pagina hoort
 * niet bij hem. Voor iedereen anders verandert er niets (ook niet in de
 * weergave van het andere bedrijf).
 */
export async function vastBlok(bedrijf: 'nextgenmedia' | 'nextgensolutions'): Promise<JSX.Element | null> {
  const ik = await getSessionUser().catch(() => null)
  const vast = await vastBedrijfVan(ik?.id)
  if (!vast || vast === 'alles' || vast === bedrijf) return null
  const naam = bedrijf === 'nextgensolutions' ? 'NextGenSolutions' : 'NextGenMedia'
  return (
    <div className="max-w-xl mx-auto mt-10 card-base text-center space-y-2">
      <h1 className="text-lg font-semibold text-gray-900">Dit hoort bij {naam}</h1>
      <p className="text-sm text-gray-600">Je werkt voor het andere bedrijf, dus dit staat niet in jouw app.</p>
      <Link href="/admin" className="btn-secondary text-sm inline-flex">Naar het Command Center</Link>
    </div>
  )
}
