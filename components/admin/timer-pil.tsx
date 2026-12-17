'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { PictureInPicture2, Square } from 'lucide-react'
import { NaarBody } from './naar-body'
import { TimerWidget, openLosVenster, type LopendeTimer } from './timer-widget'
import { TIMER_NAKIJKEN_MIN, duurTekst, klokTekst, lopendeMinuten, type TimerGeld } from '@/lib/uitvoering/tijd'
import { leesDuur } from '@/lib/duur'
import { UrenExcel } from './uren-excel'

/**
 * De lopende timer bovenaan elke pagina (4 dec 2026): zo zie je altijd dat hij
 * loopt en stop je hem overal met één klik. Enkel voor wie Projecten ziet.
 */
type Lopend = LopendeTimer

/** Vraag om de timer los te maken, vanop een andere plek dan de pil (de projectkaart). */
export const LOS_EVENT = 'ngm-timer-los'
export type LosVraag = { lopend: LopendeTimer; metGeld: boolean; opgevangen?: boolean }

/** Maakt de timer los; vangt niemand het op, dan het kleine gewone venster. */
export function vraagLosmaken(vraag: LosVraag) {
  const d: LosVraag = { ...vraag }
  try { window.dispatchEvent(new CustomEvent<LosVraag>(LOS_EVENT, { detail: d })) } catch { /* */ }
  if (!d.opgevangen) window.open('/timer', 'ngm-timer', `popup=yes,width=360,height=${vraag.metGeld ? 240 : 190}`)
}

export function TimerPil() {
  const router = useRouter()
  const [lopend, setLopend] = useState<Lopend | null>(null)
  const [geld, setGeld] = useState<TimerGeld | null>(null)
  const [zaakvoerder, setZaakvoerder] = useState(false)
  const [nakijken, setNakijken] = useState<string | null>(null)
  const [bezig, setBezig] = useState(false)
  // Het losse venster (Picture-in-Picture), zolang het openstaat.
  const [los, setLos] = useState<Window | null>(null)
  const [, tik] = useState(0)

  const laad = useCallback(async () => {
    try {
      const r = await fetch('/api/admin/projecten?lopend=1', { cache: 'no-store' })
      if (!r.ok) return
      const j = await r.json().catch(() => ({}))
      setLopend((j.lopend as Lopend | null) ?? null)
      setGeld((j.geld as TimerGeld | null) ?? null)
      setZaakvoerder(!!j.zaakvoerder)
    } catch { /* geen verbinding: niets tonen */ }
  }, [])
  useEffect(() => {
    void laad()
    const opnieuw = () => { void laad() }
    const zichtbaar = () => { if (document.visibilityState === 'visible') void laad() }
    window.addEventListener('ngm-timer', opnieuw)
    document.addEventListener('visibilitychange', zichtbaar)
    return () => { window.removeEventListener('ngm-timer', opnieuw); document.removeEventListener('visibilitychange', zichtbaar) }
  }, [laad])
  useEffect(() => {
    if (!lopend) return
    const i = window.setInterval(() => tik((n) => n + 1), 1000)
    return () => window.clearInterval(i)
  }, [lopend])

  // Gestopt (hier, in het losse venster of elders): het losse venster gaat dicht.
  useEffect(() => { if (!lopend && los) { try { los.close() } catch { /* al dicht */ } } }, [lopend, los])

  const losmaken = async (metGeld = !!geld) => {
    if (los) { try { los.focus() } catch { /* */ } return }
    const w = await openLosVenster(metGeld)
    if (!w) return
    w.addEventListener('pagehide', () => setLos(null))
    setLos(w)
  }

  // "Losmaken" vanuit de timer op een projectkaart (dat venster ligt over deze pil).
  // Meteen in de klik openen: de browser laat het losse venster enkel toe na een klik.
  const losRef = useRef(losmaken)
  losRef.current = losmaken
  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent<LosVraag>).detail
      if (!d) return
      d.opgevangen = true
      setLopend((l) => l ?? d.lopend)
      void losRef.current(d.metGeld || !!geld)
    }
    window.addEventListener(LOS_EVENT, h)
    return () => window.removeEventListener(LOS_EVENT, h)
  }, [geld])

  if (!lopend) return null
  const stop = async (minuten?: number) => {
    setBezig(true)
    try {
      const r = await fetch('/api/admin/projecten', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actie: 'tijd.stop', ...(minuten ? { minuten } : {}) }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Stoppen mislukt')
      const m = (j.gestopt as { minuten?: number } | null)?.minuten
      toast.success(m ? `${duurTekst(m)} bewaard op ${lopend.titel}.` : 'Timer gestopt.', { description: 'Schrijf erbij wat je deed: op het project of bij Dag afsluiten.' })
      setLopend(null); setGeld(null); setNakijken(null)
      try { window.dispatchEvent(new Event('ngm-timer')) } catch { /* */ }
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Stoppen mislukt') } finally { setBezig(false) }
  }
  const minuten = lopendeMinuten(lopend.start_op)
  const pad = `/admin/projecten/${lopend.bedrijf === 'nextgenmedia' ? 'media' : 'solutions'}?kaart=${lopend.kaart_id}`
  return (
    <>
      <span className="flex items-center gap-1 rounded-full bg-gray-900 text-white pl-3 pr-1 py-1">
        <span className="relative flex h-2 w-2 shrink-0"><span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60 animate-ping" /><span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" /></span>
        <Link href={pad} className="ml-1.5 flex items-center gap-1.5 min-w-0" title={`Timer op ${lopend.titel}`}>
          <span className="font-mono text-sm tabular-nums">{klokTekst(lopend.start_op)}</span>
          <span className="hidden sm:inline text-xs text-white/70 max-w-[140px] truncate">{lopend.titel}</span>
        </Link>
        <button type="button" disabled={bezig} aria-label="Timer stoppen" title="Timer stoppen"
          onClick={() => { if (minuten >= TIMER_NAKIJKEN_MIN) setNakijken(duurTekst(minuten).replace(' ', '')); else void stop() }}
          className="ml-1 h-7 w-7 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center"><Square className="h-3 w-3 fill-current" /></button>
        <button type="button" aria-label="Timer losmaken" title="Losmaken: de timer als klein venster boven al je vensters"
          onClick={() => void losmaken()}
          className="h-7 w-7 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center"><PictureInPicture2 className="h-3.5 w-3.5" /></button>
        <UrenExcel knop="donker" zaakvoerder={zaakvoerder} />
      </span>
      {los && createPortal(
        <TimerWidget lopend={lopend} geld={geld} win={los} bezig={bezig}
          onStop={(m) => void stop(m)}
          onOpen={() => { try { window.focus() } catch { /* */ } router.push(pad) }} />,
        los.document.body,
      )}
      {nakijken !== null && (
        <NaarBody>
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/30 p-4" onClick={() => setNakijken(null)}>
            <form className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-4 space-y-3" onClick={(e) => e.stopPropagation()}
              onSubmit={(e) => { e.preventDefault(); const m = leesDuur(nakijken); if (m) void stop(m) }}>
              <p className="text-sm font-semibold text-gray-900">De timer liep {duurTekst(minuten)}</p>
              <p className="text-sm text-gray-600">Vergeten te stoppen? Zeg hoe lang je echt aan {lopend.titel} werkte.</p>
              <input className="input-base text-sm" value={nakijken} onChange={(e) => setNakijken(e.target.value)} autoFocus aria-label="Hoe lang" />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setNakijken(null)} className="btn-secondary !py-1.5 text-sm">Annuleren</button>
                <button type="submit" disabled={bezig || !leesDuur(nakijken)} className="btn-primary !py-1.5 text-sm">Bewaren</button>
              </div>
            </form>
          </div>
        </NaarBody>
      )}
    </>
  )
}
