'use client'

import { useState } from 'react'
import { Check, Minus, TriangleAlert } from 'lucide-react'
import type { JaarPlan, PlanMaand } from '@/lib/financieel/planning/model'
import { doelStaaf, telStanden, type DoelStaaf, type MaandStand } from '@/lib/financieel/planning/staaf'
import { Legende, MAANDEN, e0, eAs, eKort, maandLabel, stap } from './gedeeld'

/**
 * Het doel per maand als grafiek (25 dec 2026): elk vak is wat een maand nodig heeft, de kosten plus de winst die we
 * willen overhouden. Wat binnenkomt vult het van onder naar boven: eerst de kosten (donker), daarna de winst (groen).
 * Rood gestreept is wat ontbreekt om de kosten te dekken. Lichter is wat nog bij Te factureren staat.
 */
const BLOK = { backgroundImage: 'repeating-linear-gradient(var(--richting), currentColor 0 5px, transparent 5px 7px)' }
const STREEP = { backgroundImage: 'repeating-linear-gradient(-45deg, currentColor 0 3px, transparent 3px 7px)' }

const STAND: Record<MaandStand, { tekst: (n: number) => string; Icoon: typeof Check; klasse: string }> = {
  doel: { tekst: (n) => `${n} ${n === 1 ? 'maand haalt' : 'maanden halen'} het doel`, Icoon: Check, klasse: 'bg-green-100 text-green-800' },
  gedekt: { tekst: (n) => `${n} ${n === 1 ? 'maand dekt' : 'maanden dekken'} de kosten, nog onder het doel`, Icoon: Minus, klasse: 'bg-gray-100 text-gray-700' },
  tekort: { tekst: (n) => `${n} ${n === 1 ? 'maand komt' : 'maanden komen'} tekort`, Icoon: TriangleAlert, klasse: 'bg-red-50 text-red-700' },
}

type Vak = { van: number; tot: number; klasse: string }
/** De gevulde stukken van onder naar boven (of van links naar rechts), in euro. */
function vakken(s: DoelStaaf): Vak[] {
  let v = 0
  return [[s.dekt.zeker, 'text-gray-900'], [s.dekt.verwacht, 'text-gray-400'], [s.winst.zeker, 'text-green-600'], [s.winst.verwacht, 'text-green-300']]
    .map(([n, klasse]) => { const van = v; v += n as number; return { van, tot: v, klasse: klasse as string } }).filter((x) => x.tot > x.van)
}
/** Vanaf hoe breed er een kolom per maand past: een verlengd eerste boekjaar (meer dan 12 maanden) heeft meer plaats nodig. */
const BREED = {
  gewoon: { kolommen: 'hidden [@container(min-width:760px)]:block', rijen: '[@container(min-width:760px)]:hidden', inspringen: '[@container(min-width:760px)]:pl-16' },
  lang: { kolommen: 'hidden [@container(min-width:1400px)]:block', rijen: '[@container(min-width:1400px)]:hidden', inspringen: '[@container(min-width:1400px)]:pl-16' },
}
const over = (s: DoelStaaf) => `${s.over < 0 ? '−' : '+'} ${eKort(Math.abs(s.over))}`
const kleurOver = (s: DoelStaaf) => (s.over < 0 ? 'text-red-600' : 'text-green-700')

export function DoelGrafiek({ plan, kiesMaand, lopend }: { plan: JaarPlan; kiesMaand: (m: string) => void; lopend: string | null }) {
  const [actief, setActief] = useState<number | null>(null)
  const rijen = plan.maanden.map((m) => ({ m, s: doelStaaf(m, plan.doel.perMaand) }))
  const standen = telStanden(rijen.map((r) => r.s)), breed = rijen.length > 12 ? BREED.lang : BREED.gewoon
  const hoogste = Math.max(1, ...rijen.flatMap(({ s }) => [s.nodig, s.binnen]))
  const st = stap(hoogste)
  const top = Math.max(st, Math.ceil((hoogste * 1.08) / st) * st)
  const y = (v: number) => (v / top) * 100
  const lijnen: number[] = []
  for (let v = 0; v <= top + st / 2; v += st) lijnen.push(v)
  const beschrijving = ({ m, s }: { m: PlanMaand; s: DoelStaaf }) =>
    `${maandLabel(m.maand)}: ${e0(s.binnen)} binnen, ${e0(s.kosten)} kosten, ${s.over < 0 ? `${e0(-s.over)} tekort` : `${e0(s.over)} winst`}`

  return (
    <div className="[container-type:inline-size]">
      <div className="flex flex-wrap gap-1.5 mb-4">
        {(['doel', 'gedekt', 'tekort'] as MaandStand[]).filter((k) => standen[k] > 0).map((k) => {
          const { tekst, Icoon, klasse } = STAND[k]
          return <span key={k} className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${klasse}`}><Icoon className="h-3.5 w-3.5" aria-hidden />{tekst(standen[k])}</span>
        })}
      </div>

      {/* Genoeg plaats: een kolom per maand. */}
      <div className={breed.kolommen} onMouseLeave={() => setActief(null)}>
        <div className="flex">
          <div className="relative w-16 shrink-0 h-64" aria-hidden>
            {lijnen.map((v) => <span key={v} className="absolute right-2.5 translate-y-1/2 whitespace-nowrap font-mono text-[10px] text-gray-400 tabular-nums" style={{ bottom: `${y(v)}%` }}>{eAs(v)}</span>)}
          </div>
          <div className="relative flex-1 min-w-0 h-64">
            {lijnen.map((v) => <div key={v} aria-hidden className={`absolute inset-x-0 border-t ${v === 0 ? 'border-gray-300' : 'border-gray-100'}`} style={{ bottom: `${y(v)}%` }} />)}
            <div className="absolute inset-0 flex gap-2">
              {rijen.map(({ m, s }, i) => (
                <button key={m.maand} type="button" onMouseEnter={() => setActief(i)} onFocus={() => setActief(i)} onBlur={() => setActief(null)} onClick={() => kiesMaand(m.maand)} aria-label={beschrijving({ m, s })}
                  className="relative flex-1 min-w-0 h-full rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-gray-900" style={{ zIndex: actief === i ? 5 : undefined }}>
                  {actief === i && <span aria-hidden className="absolute inset-0 rounded-lg bg-gray-100/80" />}
                  <span aria-hidden className="absolute inset-x-[14%] bottom-0 h-full" style={{ ['--richting' as string]: 'to top' }}>
                    {/* Wat deze maand nodig heeft: de kosten plus de winst die we willen overhouden. */}
                    {s.nodig > 0 && <span className="absolute inset-x-0 bottom-0 rounded-md border border-dashed border-gray-400 bg-gray-50" style={{ height: `${y(s.nodig)}%` }} />}
                    {vakken(s).map((v) => <span key={v.klasse} className={`absolute inset-x-[3px] ${v.klasse}`} style={{ bottom: `${y(v.van)}%`, height: `${y(v.tot - v.van)}%`, ...BLOK }} />)}
                    {s.tekort > 0 && <span className="absolute inset-x-[3px] rounded-sm bg-red-50 text-red-400" style={{ bottom: `${y(s.kosten - s.tekort)}%`, height: `${y(s.tekort)}%`, ...STREEP }} />}
                    {s.kosten > 0 && <span className="absolute -inset-x-1 border-t-2 border-gray-900" style={{ bottom: `${y(s.kosten)}%` }} />}
                  </span>
                  <span aria-hidden className={`absolute inset-x-0 text-center font-mono text-[11px] font-semibold tabular-nums leading-none whitespace-nowrap ${kleurOver(s)}`} style={{ bottom: `calc(${y(Math.max(s.nodig, s.binnen))}% + 6px)` }}>{over(s)}</span>
                  {actief === i && <Uitleg m={m} s={s} plek={i <= 1 ? 'left-0' : i >= rijen.length - 2 ? 'right-0' : 'left-1/2 -translate-x-1/2'} />}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="mt-2 text-[11px] tabular-nums" aria-hidden>
          <Rij kop="">{rijen.map(({ m }) => <span key={m.maand} className={m.maand === lopend ? 'font-semibold text-gray-900' : 'text-gray-500'}>{MAANDEN[Number(m.maand.slice(5, 7)) - 1]}</span>)}</Rij>
          <Rij kop="Binnen">{rijen.map(({ m, s }) => <span key={m.maand} className="font-semibold text-gray-900">{eKort(s.binnen)}</span>)}</Rij>
          <Rij kop="Kosten">{rijen.map(({ m, s }) => <span key={m.maand} className="text-gray-500">{eKort(s.kosten)}</span>)}</Rij>
        </div>
      </div>

      {/* Smal (gsm, tablet): een rij per maand, dezelfde vakken maar liggend. */}
      <ul className={`${breed.rijen} space-y-1`}>
        {rijen.map(({ m, s }) => (
          <li key={m.maand}>
            <button type="button" onClick={() => kiesMaand(m.maand)} aria-label={beschrijving({ m, s })} className="w-full text-left rounded-lg px-1 py-1.5 active:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-gray-900">
              <span className="flex items-baseline justify-between gap-2 text-xs">
                <span className={`w-8 shrink-0 ${m.maand === lopend ? 'font-semibold text-gray-900' : 'text-gray-700'}`}>{MAANDEN[Number(m.maand.slice(5, 7)) - 1]}</span>
                <span className="flex-1 min-w-0 truncate text-gray-500 tabular-nums">{eKort(s.binnen)} binnen · {eKort(s.kosten)} kosten</span>
                <span className={`font-mono font-semibold tabular-nums whitespace-nowrap ${kleurOver(s)}`}>{over(s)}</span>
              </span>
              <span aria-hidden className="relative block h-4 mt-1" style={{ ['--richting' as string]: 'to right' }}>
                {s.nodig > 0 && <span className="absolute inset-y-0 left-0 rounded border border-dashed border-gray-400 bg-gray-50" style={{ width: `${y(s.nodig)}%` }} />}
                {vakken(s).map((v) => <span key={v.klasse} className={`absolute inset-y-[3px] ${v.klasse}`} style={{ left: `${y(v.van)}%`, width: `${y(v.tot - v.van)}%`, ...BLOK }} />)}
                {s.tekort > 0 && <span className="absolute inset-y-[3px] bg-red-50 text-red-400" style={{ left: `${y(s.kosten - s.tekort)}%`, width: `${y(s.tekort)}%`, ...STREEP }} />}
                {s.kosten > 0 && <span className="absolute -inset-y-0.5 border-l-2 border-gray-900" style={{ left: `${y(s.kosten)}%` }} />}
              </span>
            </button>
          </li>
        ))}
      </ul>

      <div className={`mt-4 ${breed.inspringen}`}>
        <Legende items={[
          { label: 'Dekt de kosten', klasse: 'bg-gray-900' }, { label: 'Winst', klasse: 'bg-green-600' }, { label: 'Nog te factureren', klasse: 'bg-gradient-to-r from-gray-400 from-50% to-green-300 to-50%' },
          { label: 'Tekort', klasse: 'bg-red-400' }, ...(plan.doel.perMaand > 0 ? [{ label: `Doel: kosten + ${e0(plan.doel.perMaand)}`, klasse: 'border-gray-400', streep: true }] : []),
        ]} />
      </div>
    </div>
  )
}

function Rij({ kop, children }: { kop: string; children: React.ReactNode[] }) {
  return (
    <div className="flex">
      <span className="w-16 shrink-0 pr-2.5 text-right text-gray-400">{kop}</span>
      <div className="flex-1 min-w-0 flex gap-2">{children.map((c, i) => <span key={i} className="flex-1 min-w-0 text-center whitespace-nowrap leading-5">{c}</span>)}</div>
    </div>
  )
}

/** Het venstertje bij een kolom: de rekensom van die maand. */
function Uitleg({ m, s, plek }: { m: PlanMaand; s: DoelStaaf; plek: string }) {
  const regel = (label: string, bedrag: string, klasse = 'text-gray-700') => <span className="flex justify-between gap-3 text-gray-500"><span>{label}</span><span className={`tabular-nums ${klasse}`}>{bedrag}</span></span>
  return (
    <span className={`absolute z-10 top-1 w-48 rounded-xl border border-gray-200 bg-white px-3 py-2 text-left text-xs shadow-lg pointer-events-none ${plek}`}>
      <span className="block font-semibold text-gray-900 mb-1 capitalize">{maandLabel(m.maand)}</span>
      {regel('Gefactureerd', e0(m.omzetGefactureerd), 'text-green-700')}
      {m.omzetTeFactureren > 0 && regel('Nog te factureren', e0(m.omzetTeFactureren))}
      {regel('Kosten', `− ${e0(s.kosten)}`)}
      <span className={`flex justify-between gap-3 border-t border-gray-100 mt-1 pt-1 font-semibold ${kleurOver(s)}`}><span>{s.over < 0 ? 'Tekort' : 'Winst'}</span><span className="tabular-nums">{e0(Math.abs(s.over))}</span></span>
      {s.stand !== 'doel' && s.totDoel > 0 && regel('Nog tot het doel', e0(s.nodig - s.binnen))}
    </span>
  )
}
