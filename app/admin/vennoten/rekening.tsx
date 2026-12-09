'use client'

import { useMemo, useState } from 'react'
import { Check, ChevronRight, PiggyBank, Plus, Receipt, Repeat } from 'lucide-react'
import {
  FREQ, VENNOTEN, akkoordStand, isVerdeeld, maandLabel, namenLijst, terugkerendStand,
  type RekeningPeriode, type RekeningRegel, type Terugkerend, type Uitgave, type Vennoot,
} from '@/lib/vennoot-uitgaven'
import type { VennotenData } from '@/lib/vennoot-uitgaven-server'
import { AkkoordChips, dag, eur, eurKort } from './gedeeld'

/**
 * Het rekeningoverzicht van Uitgaven vennoten: zoals een bankafschrift, met
 * per regel wat erbij kwam (maandbudget, extra budget) of eraf ging (een
 * uitgave), waarom, en de stand daarna. De cijfers komen uit
 * rekeningOverzicht in lib/vennoot-uitgaven.ts (zelfde regels als het tegoed).
 */

/** "+ € 250,00" of "− € 45,00" (een echt minteken). */
export const metTeken = (n: number) => `${n < 0 ? '−' : '+'}\u00a0${eur(Math.abs(n))}`
const dagVoor = (d: string) => new Date(Date.parse(`${d}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10)

/** De tegels boven het overzicht: stand begin, bijgekomen, uitgegeven, stand einde (bij Alles: bijgekomen, uitgegeven, nu). */
export function PeriodeTegels({ per, alles, van, tot, loopt, verwacht = false }: { per: RekeningPeriode; alles: boolean; van: string; tot: string; loopt: boolean; verwacht?: boolean }) {
  const uitgaven = per.regels.filter((r) => r.soort === 'uitgave').length
  const tegels: { label: string; bedrag: string; sub: string; kleur?: string; breed?: boolean }[] = [
    ...(alles ? [] : [{ label: verwacht ? 'Verwacht begin' : 'Stand begin', bedrag: eur(per.begin), sub: `op ${dag(dagVoor(van))}`, kleur: per.begin < 0 ? 'text-red-600' : undefined }]),
    { label: 'Bijgekomen', bedrag: metTeken(per.bij), sub: 'budget en extra', kleur: per.bij > 0 ? 'text-green-700' : undefined },
    { label: 'Uitgegeven', bedrag: metTeken(-per.af), sub: `${uitgaven} ${uitgaven === 1 ? 'uitgave' : 'uitgaven'}` },
    alles
      ? { label: 'Nu beschikbaar', bedrag: eur(per.einde), sub: 'vandaag', kleur: per.einde < 0 ? 'text-red-600' : 'text-green-700', breed: true }
      : { label: verwacht ? 'Verwacht einde' : 'Stand einde', bedrag: eur(per.einde), sub: loopt ? 'vandaag' : `op ${dag(tot)}`, kleur: per.einde < 0 ? 'text-red-600' : undefined },
  ]
  return (
    <div className={`grid gap-2 sm:gap-3 grid-cols-2 ${alles ? 'sm:grid-cols-3' : 'sm:grid-cols-4'}`}>
      {tegels.map((t) => (
        <div key={t.label} className={`stat-card !p-3 sm:!p-4 min-w-0 ${t.breed ? 'col-span-2 sm:col-span-1' : ''}`}>
          <div className="label-mono truncate">{t.label}</div>
          <div className={`text-lg sm:text-2xl font-semibold tabular-nums whitespace-nowrap mt-1 ${t.kleur ?? 'text-gray-900'}`}>{t.bedrag}</div>
          <div className="text-[11px] text-gray-500 truncate">{t.sub}</div>
        </div>
      ))}
    </div>
  )
}

type Groep = { maand: string; regels: RekeningRegel[]; bij: number; af: number }

function perMaandGroep(regels: RekeningRegel[]): Groep[] {
  const uit: Groep[] = []
  for (const r of regels) {
    const m = r.datum.slice(0, 7)
    let g = uit[uit.length - 1]
    if (!g || g.maand !== m) { g = { maand: m, regels: [], bij: 0, af: 0 }; uit.push(g) }
    g.regels.push(r)
    if (r.bedrag > 0) g.bij = Math.round((g.bij + r.bedrag) * 100) / 100
    else g.af = Math.round((g.af - r.bedrag) * 100) / 100
  }
  return uit
}

const STAP = 60

/**
 * De regels, nieuwste eerst, per maand met wat erbij kwam en eraf ging. Een
 * maandkop opent die maand (behalve als je al per maand kijkt).
 */
export function RekeningLijst({ regels, wie, data, terugMap, akkoordBezig, onAkkoord, onOpen, onMaand }: {
  regels: RekeningRegel[]; wie: Vennoot | null; data: VennotenData; terugMap: Map<string, Terugkerend>
  akkoordBezig: string | null; onAkkoord: (u: Uitgave) => void; onOpen: (r: RekeningRegel) => void; onMaand: ((maand: string) => void) | null
}) {
  const [aantal, setAantal] = useState(STAP)
  const groepen = useMemo(() => perMaandGroep(regels.slice(0, aantal)), [regels, aantal])
  return (
    <div>
      {groepen.map((g) => {
        const kop = (
          <>
            <span className="font-semibold text-gray-700 capitalize inline-flex items-center gap-1">{maandLabel(g.maand)}{onMaand && <ChevronRight className="h-3.5 w-3.5 text-gray-400" />}</span>
            <span className="text-gray-500 tabular-nums whitespace-nowrap">
              {g.bij > 0 && <span className="text-green-700">{metTeken(g.bij)}</span>}
              {g.bij > 0 && g.af > 0 && <span> · </span>}
              {g.af > 0 && <span>{metTeken(-g.af)}</span>}
            </span>
          </>
        )
        return (
          <div key={g.maand}>
            {onMaand ? (
              <button type="button" onClick={() => onMaand(g.maand)} title={`Enkel ${maandLabel(g.maand)} tonen`} className="w-full px-4 py-2 bg-gray-50/80 border-b border-gray-100 flex items-baseline justify-between gap-2 text-xs hover:bg-gray-100/80">{kop}</button>
            ) : (
              <div className="px-4 py-2 bg-gray-50/80 border-b border-gray-100 flex items-baseline justify-between gap-2 text-xs">{kop}</div>
            )}
            <ul className="divide-y divide-gray-100 border-b border-gray-100 last:border-b-0">
              {g.regels.map((r) => (
                <RegelRij key={r.sleutel} r={r} wie={wie} data={data} t={r.uitgave?.terugkerend_id ? terugMap.get(r.uitgave.terugkerend_id) ?? null : null}
                  bezig={!!r.uitgave && akkoordBezig === r.uitgave.id} onAkkoord={onAkkoord} onOpen={onOpen} />
              ))}
            </ul>
          </div>
        )
      })}
      {regels.length > aantal && (
        <div className="px-4 py-3 border-t border-gray-100 text-center">
          <button type="button" onClick={() => setAantal((x) => x + 100)} className="btn-secondary text-xs">Toon oudere regels ({regels.length - aantal})</button>
        </div>
      )}
    </div>
  )
}

const voorWie = (l: Vennoot[], namen: Record<Vennoot, string>) =>
  l.length === VENNOTEN.length ? 'alle drie' : namenLijst(VENNOTEN.filter((k) => l.includes(k)).map((k) => namen[k]))

function RegelRij({ r, wie, data, t, bezig, onAkkoord, onOpen }: {
  r: RekeningRegel; wie: Vennoot | null; data: VennotenData; t: Terugkerend | null; bezig: boolean
  onAkkoord: (u: Uitgave) => void; onOpen: (r: RekeningRegel) => void
}) {
  const u = r.uitgave
  const plus = r.bedrag > 0
  const Icoon = r.soort === 'budget' ? Plus : r.soort === 'extra' ? PiggyBank : t ? Repeat : Receipt
  const stand = u && !t ? akkoordStand(u, data.akkoorden) : null
  const klikbaar = r.soort !== 'budget' || !!data.regels

  // Wat er onder de titel staat: waar het geld vandaan komt of waarvoor het was.
  const chips: React.ReactNode[] = []
  if (r.soort === 'budget') {
    chips.push(<span key="w">{wie ? (data.regels ? `volgens de regels, versie ${data.regels.versie}` : 'standaardbudget') : `${eurKort(r.bedrag / r.vennoten.length)} voor elk`}</span>)
  } else if (r.soort === 'extra' && r.extra) {
    chips.push(<span key="w">{r.extra.vennoten.length > 1 ? `${voorWie(r.extra.vennoten, data.namen)}, ${eurKort(r.extra.bedrag)} elk` : `voor ${voorWie(r.extra.vennoten, data.namen)}`}</span>)
  } else if (u) {
    if (!wie) r.vennoten.forEach((k) => chips.push(<span key={k} className="inline-flex text-[11px] font-semibold text-gray-800 rounded-full bg-gray-100 px-2 py-0.5">{data.namen[k]}</span>))
    if (wie && isVerdeeld(u)) chips.push(<span key="g" className="inline-flex text-[11px] text-gray-700 rounded-full border border-gray-200 px-2 py-0.5">gedeeld met {namenLijst(r.vennoten.filter((k) => k !== wie).map((k) => data.namen[k]))}</span>)
    if (t) chips.push(<span key="t" className="inline-flex items-center gap-1 text-[11px] font-medium text-gray-700 rounded-full border border-gray-200 px-2 py-0.5"><Repeat className="h-3 w-3" />{FREQ[t.frequentie].elke}</span>)
    else if (!u.bewijs_pad) chips.push(<span key="b" className="text-amber-700">geen bon</span>)
    if (stand?.allen) chips.push(<span key="a" className="inline-flex items-center gap-0.5 text-green-700" title="Akkoord van alle drie"><Check className="h-3 w-3" />akkoord</span>)
  }

  const inhoud = (
    <>
      <span className={`h-8 w-8 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${plus ? 'bg-green-50 text-green-700' : 'bg-gray-100 text-gray-600'}`}><Icoon className="h-4 w-4" /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-gray-900 break-words">{r.titel}</span>
        <span className="text-xs text-gray-500 flex items-center gap-x-2 gap-y-1 flex-wrap mt-0.5">
          <span className="tabular-nums">{dag(r.datum)}</span>
          {chips}
        </span>
        {r.uitleg && <span className="block text-xs text-gray-500 mt-1 line-clamp-2">{r.uitleg}</span>}
      </span>
      <span className="text-right shrink-0">
        <span className={`block text-sm font-semibold tabular-nums whitespace-nowrap ${plus ? 'text-green-700' : 'text-gray-900'}`}>{metTeken(r.bedrag)}</span>
        {u && isVerdeeld(u) && <span className="block text-[11px] text-gray-500 tabular-nums whitespace-nowrap">{wie ? `van ${eur(u.bedrag)}` : 'verdeeld'}</span>}
        <span className={`block text-[11px] tabular-nums whitespace-nowrap ${r.saldo < 0 ? 'text-red-600' : 'text-gray-500'}`}>stand {eur(r.saldo)}</span>
      </span>
    </>
  )

  return (
    <li className="px-4 py-3">
      {klikbaar ? (
        <button type="button" onClick={() => onOpen(r)} className="w-full text-left flex items-start gap-3 rounded-lg -m-1 p-1 hover:bg-gray-50">{inhoud}</button>
      ) : (
        <div className="flex items-start gap-3">{inhoud}</div>
      )}
      {stand && !stand.allen && (
        <div className="mt-1.5 pl-11"><AkkoordChips stand={stand} namen={data.namen} ik={data.ik} bezig={bezig} onAkkoord={() => onAkkoord(u!)} /></div>
      )}
      {t && !terugkerendStand(t, data.terugkerendAkkoorden).allen && <div className="text-[11px] text-amber-700 mt-1 pl-11">De afspraak wacht nog op een akkoord</div>}
    </li>
  )
}
