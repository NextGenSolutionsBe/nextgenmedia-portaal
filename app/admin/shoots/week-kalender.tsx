'use client'

import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ROOSTER, banen, blokVan, minOpHoogte, selectie } from '@/lib/shoots/week'
import { shootNaam, tijdBereik, type ShootKort } from '@/lib/shoots/model'

const PX = 48            // pixels per uur
const HOUD_MS = 450      // op de gsm: zo lang inhouden voor je sleept
const BEWEEG_PX = 8      // meer bewegen voor het inhouden klaar is = scrollen
const DAGNAMEN = ['ma', 'di', 'wo', 'do', 'vr', 'za', 'zo']
const HOOGTE = (ROOSTER.totUur - ROOSTER.vanUur) * PX
const UREN = Array.from({ length: ROOSTER.totUur - ROOSTER.vanUur }, (_, i) => ROOSTER.vanUur + i)

type Sleep = { dag: string; a: number; b: number }

const kleur = (s: ShootKort) =>
  s.status === 'geannuleerd' ? 'border-red-400 bg-red-50/70 text-gray-400 line-through'
    : s.status === 'concept' ? 'border-gray-300 bg-gray-50'
      : s.status === 'afgerond' ? 'border-green-500 bg-green-50'
        : 'border-gray-900 bg-white'

/** Het uur in Brussel als minuten sinds middernacht (voor de lijn "nu"). */
function nuMinuut(): number {
  const d = new Intl.DateTimeFormat('nl-BE', { timeZone: 'Europe/Brussels', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date())
  const h = Number(d.find((p) => p.type === 'hour')?.value ?? 0), m = Number(d.find((p) => p.type === 'minute')?.value ?? 0)
  return h * 60 + m
}

/**
 * De week als uurrooster (07:00 tot 21:00). Met de muis: op een leeg moment
 * drukken en naar beneden slepen = een nieuwe shoot op dat tijdsvak. Op de
 * gsm: even inhouden, dan slepen (gewoon vegen blijft scrollen). Een shoot
 * aanklikken opent hem.
 */
export function WeekKalender({ dagen, shoots, vandaag, magToevoegen }: { dagen: string[]; shoots: ShootKort[]; vandaag: string; magToevoegen: boolean }) {
  const router = useRouter()
  const rooster = useRef<HTMLDivElement>(null)
  const sleepRef = useRef<(Sleep & { kolom: HTMLElement }) | null>(null)
  const [sleep, setSleep] = useState<Sleep | null>(null)
  const [nu, setNu] = useState<number | null>(null)

  useEffect(() => {
    setNu(nuMinuut())
    const t = setInterval(() => setNu(nuMinuut()), 60_000)
    return () => clearInterval(t)
  }, [])

  const perDag = useMemo(() => {
    const m = new Map<string, { metUur: (ShootKort & { top: number; duur: number })[]; heleDag: ShootKort[] }>()
    for (const d of dagen) m.set(d, { metUur: [], heleDag: [] })
    for (const s of shoots) {
      const dag = m.get(s.datum)
      if (!dag) continue
      const b = blokVan(s)
      if (b) dag.metUur.push({ ...s, ...b })
      else dag.heleDag.push(s)
    }
    return m
  }, [dagen, shoots])
  const metHeleDag = useMemo(() => [...perDag.values()].some((d) => d.heleDag.length > 0), [perDag])

  const minuutIn = (kolom: HTMLElement, clientY: number) => minOpHoogte(clientY - kolom.getBoundingClientRect().top, PX)

  const start = (kolom: HTMLElement, clientY: number) => {
    const dag = kolom.dataset.dag
    if (!dag) return
    const m = minuutIn(kolom, clientY)
    sleepRef.current = { dag, a: m, b: m, kolom }
    setSleep({ dag, a: m, b: m })
  }
  const beweeg = (clientY: number) => {
    const s = sleepRef.current
    if (!s) return
    s.b = minuutIn(s.kolom, clientY)
    setSleep({ dag: s.dag, a: s.a, b: s.b })
  }
  const stop = (plannen: boolean) => {
    const s = sleepRef.current
    sleepRef.current = null
    setSleep(null)
    if (!s || !plannen) return
    const v = selectie(s.a, s.b)
    router.push(`/admin/shoots/nieuw?datum=${s.dag}&van=${v.van}&tot=${v.tot}`)
  }

  // Muis en pen: meteen slepen.
  const opDruk = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!magToevoegen || e.pointerType === 'touch' || e.button !== 0) return
    if ((e.target as HTMLElement).closest('[data-shoot]')) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    start(e.currentTarget, e.clientY)
  }
  const opBeweeg = (e: ReactPointerEvent<HTMLDivElement>) => { if (e.pointerType !== 'touch' && sleepRef.current) beweeg(e.clientY) }
  const opLos = (e: ReactPointerEvent<HTMLDivElement>) => { if (e.pointerType !== 'touch' && sleepRef.current) stop(true) }

  // Gsm: inhouden, dan slepen. Eigen touch-luisteraars (niet passief), zodat
  // we het scrollen pas tegenhouden als het inhouden klaar is.
  useEffect(() => {
    const el = rooster.current
    if (!el || !magToevoegen) return
    let timer: ReturnType<typeof setTimeout> | null = null
    let begin: { x: number; y: number; kolom: HTMLElement } | null = null
    let actief = false
    const wis = () => { if (timer) clearTimeout(timer); timer = null; begin = null }

    const opStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) { wis(); return }
      const doel = e.target as HTMLElement
      if (doel.closest('[data-shoot]')) return
      const kolom = doel.closest<HTMLElement>('[data-dag]')
      if (!kolom) return
      const t = e.touches[0]
      begin = { x: t.clientX, y: t.clientY, kolom }
      timer = setTimeout(() => {
        if (!begin) return
        actief = true
        try { navigator.vibrate?.(10) } catch { /* niet elk toestel trilt */ }
        start(begin.kolom, begin.y)
      }, HOUD_MS)
    }
    const opBeweegT = (e: TouchEvent) => {
      const t = e.touches[0]
      if (!t) return
      if (actief) { e.preventDefault(); beweeg(t.clientY); return }
      if (begin && Math.hypot(t.clientX - begin.x, t.clientY - begin.y) > BEWEEG_PX) wis()
    }
    const opEinde = (e: TouchEvent) => {
      if (actief) { e.preventDefault(); actief = false; wis(); stop(e.type === 'touchend'); return }
      wis()
    }

    el.addEventListener('touchstart', opStart, { passive: true })
    el.addEventListener('touchmove', opBeweegT, { passive: false })
    el.addEventListener('touchend', opEinde, { passive: false })
    el.addEventListener('touchcancel', opEinde, { passive: false })
    return () => {
      wis()
      el.removeEventListener('touchstart', opStart)
      el.removeEventListener('touchmove', opBeweegT)
      el.removeEventListener('touchend', opEinde)
      el.removeEventListener('touchcancel', opEinde)
    }
    // start/beweeg/stop gebruiken enkel refs en setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [magToevoegen])

  const voorbeeld = sleep ? selectie(sleep.a, sleep.b) : null
  const vanMin = ROOSTER.vanUur * 60

  return (
    <div className="overflow-x-auto">
      <div className="min-w-[720px] select-none" style={{ WebkitTouchCallout: 'none' }}>
        {/* Kop met de dagen */}
        <div className="grid grid-cols-[3rem_repeat(7,minmax(0,1fr))] border-b border-gray-100">
          <div />
          {dagen.map((d, i) => (
            <div key={d} className="px-2 py-1.5 border-l border-gray-100 flex items-center gap-1.5">
              <span className="text-[11px] font-medium text-gray-500">{DAGNAMEN[i]}</span>
              <span className={`text-xs h-6 min-w-6 px-1.5 rounded-full inline-flex items-center justify-center ${d === vandaag ? 'bg-gray-900 text-white font-semibold' : 'text-gray-700'}`}>{Number(d.slice(8))}</span>
            </div>
          ))}
        </div>

        {/* Shoots zonder uur */}
        {metHeleDag && (
          <div className="grid grid-cols-[3rem_repeat(7,minmax(0,1fr))] border-b border-gray-100">
            <div className="text-[10px] text-gray-400 px-1 py-1.5 text-right">hele dag</div>
            {dagen.map((d) => (
              <div key={d} className="border-l border-gray-100 p-1 space-y-1 min-h-[2rem]">
                {perDag.get(d)?.heleDag.map((s) => (
                  <Link key={s.id} href={`/admin/shoots/${s.id}`} prefetch={false} data-shoot
                    className={`block rounded-md border-l-[3px] shadow-sm px-1.5 py-0.5 text-[11px] leading-tight truncate hover:shadow ${kleur(s)}`}>
                    {s.klant ?? shootNaam(s)}
                  </Link>
                ))}
              </div>
            ))}
          </div>
        )}

        {/* Uurrooster */}
        <div ref={rooster} className="grid grid-cols-[3rem_repeat(7,minmax(0,1fr))]">
          <div className="relative" style={{ height: HOOGTE }}>
            {UREN.map((u) => (
              <div key={u} className="absolute right-1.5 -translate-y-1/2 text-[10px] text-gray-400 tabular-nums" style={{ top: (u - ROOSTER.vanUur) * PX }}>
                {u === ROOSTER.vanUur ? '' : `${String(u).padStart(2, '0')}:00`}
              </div>
            ))}
          </div>
          {dagen.map((d) => {
            const dag = perDag.get(d)
            const lanen = banen((dag?.metUur ?? []).map((s) => ({ id: s.id, top: s.top, duur: s.duur })))
            return (
              <div key={d} data-dag={d}
                onPointerDown={opDruk} onPointerMove={opBeweeg} onPointerUp={opLos} onPointerCancel={(e) => { if (e.pointerType !== 'touch' && sleepRef.current) stop(false) }}
                onContextMenu={(e) => { if (sleepRef.current) e.preventDefault() }}
                className={`relative border-l border-gray-100 ${d === vandaag ? 'bg-gray-50/70' : ''} ${magToevoegen ? 'cursor-crosshair' : ''}`}
                style={{ height: HOOGTE }}>
                {UREN.map((u) => (
                  <div key={u} className="absolute inset-x-0 border-t border-gray-100" style={{ top: (u - ROOSTER.vanUur) * PX }}>
                    <div className="border-t border-dashed border-gray-50" style={{ marginTop: PX / 2 - 1 }} />
                  </div>
                ))}

                {d === vandaag && nu !== null && nu >= vanMin && nu <= ROOSTER.totUur * 60 && (
                  <div className="absolute inset-x-0 z-20 pointer-events-none" style={{ top: ((nu - vanMin) / 60) * PX }}>
                    <div className="h-px bg-red-500" /><div className="absolute -left-1 -top-1 h-2 w-2 rounded-full bg-red-500" />
                  </div>
                )}

                {dag?.metUur.map((s) => {
                  const l = lanen.get(s.id) ?? { baan: 0, banen: 1 }
                  const hoog = (s.duur / 60) * PX
                  return (
                    <Link key={s.id} href={`/admin/shoots/${s.id}`} prefetch={false} data-shoot
                      onPointerDown={(e) => e.stopPropagation()}
                      title={[shootNaam(s), tijdBereik(s.start, s.einde), (s.nogTeVersturen ?? 0) > 0 ? 'Shootplan nog niet verstuurd' : null].filter(Boolean).join(' · ')}
                      className={`absolute z-10 rounded-md border-l-[3px] shadow-sm overflow-hidden px-1.5 py-1 text-[11px] leading-tight hover:shadow-md hover:z-30 cursor-pointer ${kleur(s)}`}
                      style={{ top: (s.top / 60) * PX + 1, height: Math.max(hoog - 2, 18), left: `calc(${(l.baan / l.banen) * 100}% + 2px)`, width: `calc(${100 / l.banen}% - 4px)` }}>
                      <div className="font-semibold tabular-nums truncate flex items-center gap-1">
                        {(s.nogTeVersturen ?? 0) > 0 && <span className="h-2 w-2 rounded-full bg-amber-500 shrink-0" aria-label="Shootplan nog niet verstuurd" />}
                        {tijdBereik(s.start, s.einde)}
                      </div>
                      {hoog >= 34 && <div className="truncate">{s.klant ?? shootNaam(s)}</div>}
                      {hoog >= 50 && s.titel && <div className="truncate text-gray-500">{s.titel}</div>}
                    </Link>
                  )
                })}

                {voorbeeld && sleep?.dag === d && (
                  <div className="absolute inset-x-1 z-40 rounded-md bg-gray-900/85 text-white text-[11px] font-semibold px-1.5 py-1 pointer-events-none shadow-lg"
                    style={{ top: ((voorbeeld.vanMin - vanMin) / 60) * PX, height: Math.max(((voorbeeld.totMin - voorbeeld.vanMin) / 60) * PX, 14) }}>
                    {voorbeeld.van} – {voorbeeld.tot}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
      {magToevoegen && <p className="px-4 py-2 text-[11px] text-gray-500 border-t border-gray-100">Sleep over de uren om een shoot te plannen. Op de gsm: eerst even inhouden.</p>}
    </div>
  )
}
