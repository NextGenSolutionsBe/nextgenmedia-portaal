'use client'

import { useCallback, useEffect, useState } from 'react'
import { LaadFout } from '@/components/ui/laad-fout'
import { BAND_TEKST } from '@/lib/ritme/model'
import { weekdagenTekst } from '@/lib/werk/capaciteit-v3'

type Rij = { bedrijf: string; teFactureren: number; gefactureerd13: number; weken: number | null; band: 'kort' | 'goed' | 'lang' | null }
type Bouw = { naam: string; inBouw: number; wachtrij: number; tegelijk: number | null; dagen: number | null; weekdagen: number[]; rood: boolean }
type MediaWeek = { week: string; gepland: number; beschikbaar: number; vol: number | null; rood: boolean }
const NAAM: Record<string, string> = { nextgenmedia: 'NextGenMedia', nextgensolutions: 'NextGenSolutions' }
const KLEUR = { kort: 'text-red-700', goed: 'text-gray-900', lang: 'text-[#166534]' } as const
const EUR = (n: number) => n.toLocaleString('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
const uren = (min: number) => `${Math.round(min / 60)} u`
const weekKort = (ma: string) => new Date(`${ma}T12:00:00Z`).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', timeZone: 'Europe/Brussels' })

/**
 * Werkvoorraad per bedrijf (verbeterplan fase 7, punt 97) met de capaciteit
 * (versie 3, fase 9): bij Solutions de bouw (in bouw, wachtrij, tegelijk), bij
 * Media de teamagenda deze week (gepland tegenover beschikbaar). Enkel voor de zaakvoerders.
 */
export function WerkvoorraadBlok() {
  const [rijen, setRijen] = useState<Rij[] | null>(null)
  const [bouw, setBouw] = useState<Bouw[]>([])
  const [media, setMedia] = useState<MediaWeek[]>([])
  const [mislukt, setMislukt] = useState(false)
  const laad = useCallback(async () => {
    setMislukt(false)
    try {
      const r = await fetch('/api/admin/ritme?deel=werkvoorraad', { cache: 'no-store' })
      if (!r.ok) throw new Error('Laden mislukt')
      const j = await r.json()
      setRijen(j.werkvoorraad ?? []); setBouw(j.bouw ?? []); setMedia(j.media ?? [])
    } catch { setMislukt(true) }
  }, [])
  useEffect(() => { void laad() }, [laad])
  const bouwZichtbaar = bouw.filter((c) => c.inBouw > 0 || c.wachtrij > 0 || c.tegelijk !== null)
  const rood = { nextgensolutions: bouwZichtbaar.some((c) => c.rood), nextgenmedia: !!media[0]?.rood }
  const zichtbaar = (rijen ?? []).filter((r) => r.weken !== null || r.teFactureren > 0 || (r.bedrijf === 'nextgensolutions' && bouwZichtbaar.length > 0) || (r.bedrijf === 'nextgenmedia' && (media[0]?.beschikbaar ?? 0) > 0))
  if (mislukt) return <section className="card-base"><h2 className="font-semibold text-sm">Werkvoorraad</h2><LaadFout opnieuw={laad} klein /></section>
  if (!zichtbaar.length) return null
  return (
    <section className="card-base">
      <div className="flex items-baseline gap-2 flex-wrap mb-2"><h2 className="font-semibold text-sm">Werkvoorraad</h2><span className="text-xs text-gray-500">Getekend en nog te factureren, in weken aan het tempo van de laatste 13 weken.</span></div>
      <div className="grid gap-2 sm:grid-cols-2">
        {zichtbaar.map((r) => (
          <div key={r.bedrijf} className={`rounded-xl border p-3 ${rood[r.bedrijf as keyof typeof rood] ? 'border-red-300 bg-red-50' : 'border-gray-200'}`}>
            <div className="text-xs text-gray-500">{NAAM[r.bedrijf] ?? r.bedrijf}</div>
            <div className={`text-lg sm:text-2xl font-semibold tabular-nums ${r.band ? KLEUR[r.band] : ''}`}>{r.weken === null ? '—' : `${r.weken.toLocaleString('nl-BE')} weken`}</div>
            <div className="text-[11px] text-gray-500 tabular-nums">{EUR(r.teFactureren)} nog te factureren · {EUR(r.gefactureerd13 / 13)} per week{r.band ? ` · ${BAND_TEKST[r.band]}` : ''}</div>
            {r.bedrijf === 'nextgensolutions' && bouwZichtbaar.map((c) => (
              <div key={c.naam} className={`text-[11px] tabular-nums mt-1 ${c.rood ? 'text-red-700 font-semibold' : 'text-gray-600'}`}>
                Bouw {c.naam}: {c.inBouw} in bouw, {c.wachtrij} in de wachtrij
                {c.tegelijk !== null ? ` · ${c.tegelijk} tegelijk${c.weekdagen.length ? ` op ${weekdagenTekst(c.weekdagen)}` : c.dagen ? `, ${c.dagen} dagen per week` : ''}` : ' · capaciteit nog niet ingesteld'}
              </div>
            ))}
            {r.bedrijf === 'nextgenmedia' && media.length > 0 && (
              <div className="mt-1 space-y-0.5">
                {media[0].beschikbaar > 0 ? (
                  <div className={`text-[11px] tabular-nums ${media[0].rood ? 'text-red-700 font-semibold' : 'text-gray-600'}`}>
                    Deze week: {uren(media[0].gepland)} gepland van {uren(media[0].beschikbaar)} beschikbaar{media[0].vol !== null ? ` (${media[0].vol}%)` : ''}
                  </div>
                ) : <div className="text-[11px] text-gray-500">Beschikbaarheid van Media nog niet ingesteld (Agenda → Instellingen).</div>}
                {media.slice(1).some((w) => w.beschikbaar > 0) && (
                  <div className="flex gap-1.5 flex-wrap">
                    {media.slice(1).reverse().map((w) => (
                      <span key={w.week} title={`Week van ${weekKort(w.week)}: ${uren(w.gepland)} van ${uren(w.beschikbaar)}`} className={`rounded px-1.5 py-0.5 text-[10px] tabular-nums ${w.rood ? 'bg-red-100 text-red-700' : 'bg-gray-100 text-gray-500'}`}>{weekKort(w.week)}</span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}
