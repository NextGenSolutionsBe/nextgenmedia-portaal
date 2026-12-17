'use client'

import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import type { BedrijfFilter } from '@/lib/bedrijven/model'

const NAAM: Record<string, string> = { nextgenmedia: 'NextGenMedia', nextgensolutions: 'NextGenSolutions' }

/**
 * In de weergave Media of Solutions staat een lijst standaard op dat bedrijf;
 * met één klik zie je alle bedrijven (`?bedrijf=alle`) en terug (2 dec 2026).
 * Niets in Agency of voor wie aan één bedrijf vastzit.
 */
export function BedrijfFilterChip({ weergave, alle, vast }: { weergave: BedrijfFilter; alle: boolean; vast: boolean }) {
  const pad = usePathname()
  const sp = useSearchParams()
  if (vast || weergave === 'alles') return null
  const q = new URLSearchParams(sp?.toString() ?? '')
  if (alle) q.delete('bedrijf'); else q.set('bedrijf', 'alle')
  const href = `${pad}${q.toString() ? `?${q}` : ''}`
  return (
    <div className="inline-flex items-center gap-2 rounded-full border border-gray-200 bg-white px-3 py-1 text-xs">
      <span className="text-gray-700">{alle ? 'Alle bedrijven' : `Enkel ${NAAM[weergave] ?? weergave}`}</span>
      <Link href={href} prefetch={false} className="font-semibold underline underline-offset-2 text-gray-900">
        {alle ? `Enkel ${NAAM[weergave] ?? weergave}` : 'Alle bedrijven tonen'}
      </Link>
    </div>
  )
}
