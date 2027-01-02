'use client'

import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Bookmark, BookmarkPlus, Pencil, X } from 'lucide-react'
import { vraagTekst } from '@/lib/bevestig'
import { useEenTegelijk } from '@/lib/een-tegelijk'
import { haalJson, uitGeheugen } from '@/lib/snel-laden'
import { NAAM_MAX, opStandaard, verschil, zelfde, type LijstSleutel, type Stand, type Weergave } from '@/lib/weergaven'

async function vraag(method: string, url: string, body?: unknown): Promise<{ weergave?: Weergave }> {
  const r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || 'Bewaren mislukt')
  return j
}
const URL_VAN = '/api/admin/weergaven'
const tekstVan = (e: unknown, anders: string) => (e instanceof Error ? e.message : anders)

/**
 * Eigen weergaven boven een lijst (2 jan 2027): filters die je vaak gebruikt met één klik, bv. "Mijn open offertes".
 * Zonder bewaarde weergave en zonder gekozen filters staat hier niets, dus een scherm blijft zo rustig als het was.
 * `stand` = de filters van nu, `standaard` = zoals het scherm opent, `zet` = alle filters tegelijk zetten.
 */
export function EigenWeergaven<S extends Stand>({ lijst, stand, standaard, zet, rustig = [], className = '' }: {
  lijst: LijstSleutel; stand: S; standaard: S; zet: (s: S) => void; className?: string
  /** Velden die op zichzelf geen filter zijn (een tabblad): enkel daarvoor bieden we geen weergave aan. */
  rustig?: (keyof S & string)[]
}) {
  const url = `${URL_VAN}?lijst=${lijst}`
  const [rijen, setRijen] = useState<Weergave[] | null>(null)
  const geldt = useRef(lijst); geldt.current = lijst
  useEffect(() => {
    let weg = false
    setRijen(uitGeheugen<{ weergaven: Weergave[] }>(url)?.weergaven ?? null)
    // Niet te laden: dan staat hier niets en blijven de gewone filters gewoon werken.
    haalJson<{ weergaven?: Weergave[] }>(url).then((r) => { if (!weg && r.ok) setRijen(r.data.weergaven ?? []) }, () => undefined)
    return () => { weg = true }
  }, [url])

  const actief = rijen?.find((w) => zelfde(opStandaard(w.stand, standaard), stand, standaard)) ?? null
  const gekozen = Object.keys(verschil(stand, standaard)).some((k) => !rustig.includes(k))

  const bewaar = useEenTegelijk(async () => {
    const naam = (await vraagTekst(`Hoe heet deze weergave?\n\nDe filters van nu staan daarna met één klik klaar. Enkel jij ziet ze.`, '', { knop: 'Bewaren' }))?.trim()
    if (!naam) return
    if (naam.length > NAAM_MAX) { toast.error(`Hoogstens ${NAAM_MAX} tekens.`); return }
    try {
      const { weergave } = await vraag('POST', URL_VAN, { lijst, naam, stand: verschil(stand, standaard) })
      if (weergave && geldt.current === lijst) setRijen((l) => [...(l ?? []), weergave])
      toast.success(`"${naam}" is bewaard.`)
    } catch (e) { toast.error(tekstVan(e, 'Bewaren mislukt')) }
  })
  const hernoem = useEenTegelijk(async (w: Weergave) => {
    const naam = (await vraagTekst('Nieuwe naam voor deze weergave?', w.naam, { knop: 'Bewaren' }))?.trim()
    if (!naam || naam === w.naam) return
    try { await vraag('POST', URL_VAN, { actie: 'hernoem', id: w.id, naam }); setRijen((l) => (l ?? []).map((x) => (x.id === w.id ? { ...x, naam } : x))) } catch (e) { toast.error(tekstVan(e, 'Bewaren mislukt')) }
  })
  const weg = useEenTegelijk(async (w: Weergave) => {
    try { await vraag('DELETE', `${URL_VAN}?id=${w.id}`) } catch (e) { toast.error(tekstVan(e, 'Weghalen mislukt')); return }
    setRijen((l) => (l ?? []).filter((x) => x.id !== w.id))
    toast.success(`Weergave "${w.naam}" is weg.`, { action: { label: 'Ongedaan maken', onClick: () => {
      vraag('POST', URL_VAN, { lijst, naam: w.naam, stand: w.stand }).then(({ weergave }) => { if (weergave && geldt.current === lijst) setRijen((l) => [...(l ?? []), weergave]) }, (e) => toast.error(tekstVan(e, 'Terugzetten mislukt')))
    } } })
  })

  const nieuw = rijen !== null && gekozen && !actief
  if (!rijen?.length && !nieuw) return null
  return (
    <div className={`flex items-center gap-1.5 flex-wrap ${className}`} role="group" aria-label="Eigen weergaven">
      {rijen!.map((w) => {
        const aan = actief?.id === w.id
        return (
          <span key={w.id} className={`inline-flex items-center rounded-full border text-xs font-medium transition-colors ${aan ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-200 text-gray-700 hover:border-gray-400'}`}>
            <button type="button" aria-pressed={aan} onClick={() => zet(aan ? standaard : opStandaard(w.stand, standaard))} className="inline-flex items-center gap-1.5 pl-2.5 pr-3 py-1.5 rounded-full">
              <Bookmark className="h-3.5 w-3.5" fill={aan ? 'currentColor' : 'none'} /><span>{w.naam}</span>
            </button>
            {aan && <>
              <button type="button" onClick={() => void hernoem(w)} title="Naam aanpassen" aria-label={`Naam van ${w.naam} aanpassen`} className="h-6 w-6 rounded-full inline-flex items-center justify-center hover:bg-white/20"><Pencil className="h-3 w-3" /></button>
              <button type="button" onClick={() => void weg(w)} title="Deze weergave weghalen" aria-label={`Weergave ${w.naam} weghalen`} className="h-6 w-6 mr-1 rounded-full inline-flex items-center justify-center hover:bg-white/20"><X className="h-3.5 w-3.5" /></button>
            </>}
          </span>
        )
      })}
      {nieuw && (
        <button type="button" onClick={() => void bewaar()} className="m-op inline-flex items-center gap-1.5 rounded-full border border-dashed border-gray-300 px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:text-gray-900 hover:border-gray-500">
          <BookmarkPlus className="h-3.5 w-3.5" />Bewaar als weergave
        </button>
      )}
    </div>
  )
}

/**
 * Terug met de pijl van de browser (of herladen) = dezelfde filters als toen je wegging. Via de zijbalk begint het scherm
 * zoals altijd. Het staat in de geschiedenis van dit tabblad, niet in het adres: er komt dus geen klantnaam in een link.
 */
export function useTerugFilters<S extends Stand>(lijst: LijstSleutel, stand: S, standaard: S, zet: (s: S) => void) {
  const begonnen = useRef(false)
  const tekst = JSON.stringify(verschil(stand, standaard))
  useEffect(() => {
    const sleutel = `ngmFilters_${lijst}`
    try {
      const nu = (window.history.state ?? {}) as Record<string, unknown>
      if (!begonnen.current) {
        begonnen.current = true
        const toen = typeof nu[sleutel] === 'string' ? (JSON.parse(nu[sleutel] as string) as Stand) : {}
        if (Object.keys(toen).length) zet(opStandaard(toen, standaard))
        return
      }
      if ((nu[sleutel] ?? '{}') !== tekst) window.history.replaceState({ ...nu, [sleutel]: tekst }, '')
    } catch { /* geen geschiedenis: dan begint het scherm zoals altijd */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lijst, tekst])
}
