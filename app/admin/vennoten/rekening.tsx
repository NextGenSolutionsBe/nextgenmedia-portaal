'use client'

import { useMemo, useState } from 'react'
import { Check, ChevronRight, PiggyBank, Plus, Receipt, Repeat } from 'lucide-react'
import {
  FREQ, VENNOTEN, akkoordStand, extraStand, isVerdeeld, maandLabel, namenLijst, terugkerendStand,
  type BudgetExtra, type RekeningPeriode, type RekeningRegel, type Terugkerend, type Uitgave, type Vennoot,
} from '@/lib/vennoot-uitgaven'
import type { VennotenData } from '@/lib/vennoot-uitgaven-server'
import { AkkoordChips, dag, eur, eurKort } from './gedeeld'
import { RolCijfer } from '@/components/ui/rol-cijfer'

/**
 * Het rekeningoverzicht van Uitgaven vennoten: zoals een bankafschrift, met
 * per regel wat erbij kwam (maandbudget, extra budget) of eraf ging (een
 * uitgave), waarom, en de stand daarna. De cijfers komen uit
 * rekeningOverzicht in lib/vennoot-uitgaven.ts (zelfde regels als het tegoed).
 */

/** "+ € 250,00" of "− € 45,00" (een echt minteken). */
export const metTeken = (n: number) => `${n < 0 ? '−' : '+'}\u00a0${eur(Math.abs(n))}`
/** Wat de lijst toont: alles door elkaar, enkel wat erbij kwam of enkel wat eraf ging. */
export type Richting = 'alles' | 'bij' | 'af'
export const RICHTINGEN: [Richting, string][] = [['alles', 'Alles'], ['bij', 'Bijgekomen'], ['af', 'Uitgegeven']]
export const inRichting = (r: RekeningRegel, richting: Richting) => richting === 'alles' || (richting === 'bij' ? r.bedrag > 0 : r.bedrag < 0)

/**
 * Bovenaan het overzicht, rustig: wat erbij kwam, wat eraf ging en de stand op
 * het einde (bij Alles: nu beschikbaar; een latere maand: verwacht). Extra
 * budget dat nog op een akkoord wacht staat er apart bij, want het telt nog niet.
 */
export function Samenvatting({ per, alles, tot, verwacht, wachtTotaal }: {
  per: RekeningPeriode; alles: boolean; tot: string; verwacht: boolean
  /** Al het extra budget dat tot het einde van de periode op een akkoord wacht (ook van eerdere maanden). */
  wachtTotaal: number
}) {
  const eindeLabel = alles ? 'Nu beschikbaar' : verwacht ? `Verwacht op ${dag(tot)}` : `Stand einde (${dag(tot)})`
  return (
    <div className="px-4 py-3 border-b border-gray-100 space-y-2">
      <div className="flex items-end gap-x-6 gap-y-2 flex-wrap">
        <div className="min-w-0">
          <div className="text-[11px] text-gray-500">Bijgekomen</div>
          <div className={`text-sm sm:text-base font-semibold tabular-nums whitespace-nowrap ${per.bij > 0 ? 'text-green-700' : 'text-gray-900'}`}>{metTeken(per.bij)}</div>
        </div>
        <div className="min-w-0">
          <div className="text-[11px] text-gray-500">Uitgegeven</div>
          <div className="text-sm sm:text-base font-semibold tabular-nums whitespace-nowrap text-gray-900">{metTeken(-per.af)}</div>
        </div>
        <div className="min-w-0 ml-auto text-right">
          <div className="text-[11px] text-gray-500">{eindeLabel}</div>
          <div className={`text-lg sm:text-2xl font-semibold tabular-nums whitespace-nowrap ${per.einde < 0 ? 'text-red-600' : 'text-gray-900'}`}><RolCijfer tekst={eur(per.einde)} /></div>
        </div>
      </div>
      {verwacht && <p className="text-[11px] text-gray-500">Als er niets anders uitgegeven wordt: het maandbudget, goedgekeurd extra budget en de vaste uitgaven die gepland staan.</p>}
      {wachtTotaal > 0 && (
        <p className="text-[11px] text-amber-800">
          {per.wacht > 0 ? `${metTeken(per.wacht)} extra budget in deze periode wacht nog op akkoord` : 'Er wacht nog extra budget op akkoord'} en telt pas mee als alle drie akkoord gaven.
          {' '}Met alles wat nog wacht: {eur(per.einde + wachtTotaal)}.
        </p>
      )}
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
    if (r.wacht) continue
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
export function RekeningLijst({ regels, wie, data, terugMap, vandaag, akkoordBezig, onAkkoord, onAkkoordExtra, onOpen, onMaand, koppen = true }: {
  regels: RekeningRegel[]; wie: Vennoot | null; data: VennotenData; terugMap: Map<string, Terugkerend>; vandaag: string
  akkoordBezig: string | null; onAkkoord: (u: Uitgave) => void; onAkkoordExtra: (e: BudgetExtra) => void
  onOpen: (r: RekeningRegel) => void; onMaand: ((maand: string) => void) | null
  /** Een kop per maand (niet als je al naar één maand kijkt). */
  koppen?: boolean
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
            {!koppen ? null : onMaand ? (
              <button type="button" onClick={() => onMaand(g.maand)} title={`Enkel ${maandLabel(g.maand)} tonen`} className="w-full px-4 py-2 bg-gray-50/80 border-b border-gray-100 flex items-baseline justify-between gap-2 text-xs hover:bg-gray-100/80">{kop}</button>
            ) : (
              <div className="px-4 py-2 bg-gray-50/80 border-b border-gray-100 flex items-baseline justify-between gap-2 text-xs">{kop}</div>
            )}
            <ul className="divide-y divide-gray-100 border-b border-gray-100 last:border-b-0">
              {g.regels.map((r) => (
                <RegelRij key={r.sleutel} r={r} wie={wie} data={data} vandaag={vandaag} t={r.uitgave?.terugkerend_id ? terugMap.get(r.uitgave.terugkerend_id) ?? null : null}
                  bezig={akkoordBezig === (r.uitgave?.id ?? r.extra?.id)} onAkkoord={onAkkoord} onAkkoordExtra={onAkkoordExtra} onOpen={onOpen} />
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

function RegelRij({ r, wie, data, vandaag, t, bezig, onAkkoord, onAkkoordExtra, onOpen }: {
  r: RekeningRegel; wie: Vennoot | null; data: VennotenData; vandaag: string; t: Terugkerend | null; bezig: boolean
  onAkkoord: (u: Uitgave) => void; onAkkoordExtra: (e: BudgetExtra) => void; onOpen: (r: RekeningRegel) => void
}) {
  const u = r.uitgave
  const plus = r.bedrag > 0 && !r.wacht
  const Icoon = r.soort === 'budget' ? Plus : r.soort === 'extra' ? PiggyBank : t ? Repeat : Receipt
  const stand = u && !t ? akkoordStand(u, data.akkoorden) : null
  const klikbaar = r.soort !== 'budget' || !!data.regels

  // Wat er onder de titel staat: waar het geld vandaan komt of waarvoor het was.
  const chips: React.ReactNode[] = []
  if (r.soort === 'budget') {
    chips.push(<span key="w">{wie ? (data.regels ? `volgens de regels, versie ${data.regels.versie}` : 'standaardbudget') : `${eurKort(r.bedrag / r.vennoten.length)} voor elk`}</span>)
  } else if (r.soort === 'extra' && r.extra) {
    chips.push(<span key="w">{r.extra.vennoten.length > 1 ? `${voorWie(r.extra.vennoten, data.namen)}, ${eurKort(r.extra.bedrag)} elk` : `voor ${voorWie(r.extra.vennoten, data.namen)}`}</span>)
    if (r.wacht) chips.push(<span key="x" className="inline-flex text-[11px] font-medium text-amber-800 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5">wacht op akkoord</span>)
  } else if (u) {
    if (!wie) r.vennoten.forEach((k) => chips.push(<span key={k} className="inline-flex text-[11px] font-semibold text-gray-800 rounded-full bg-gray-100 px-2 py-0.5">{data.namen[k]}</span>))
    if (wie && isVerdeeld(u)) chips.push(<span key="g" className="inline-flex text-[11px] text-gray-700 rounded-full border border-gray-200 px-2 py-0.5">gedeeld met {namenLijst(r.vennoten.filter((k) => k !== wie).map((k) => data.namen[k]))}</span>)
    if (t) chips.push(<span key="t" className="inline-flex items-center gap-1 text-[11px] font-medium text-gray-700 rounded-full border border-gray-200 px-2 py-0.5"><Repeat className="h-3 w-3" />{FREQ[t.frequentie].elke}</span>)
    if (t && u.datum > vandaag) chips.push(<span key="p" className="text-gray-500">{u.datum.slice(0, 7) === vandaag.slice(0, 7) ? 'gepland, al afgetrokken' : 'gepland'}</span>)
    else if (!u.bewijs_pad) chips.push(<span key="b" className="text-amber-700">geen bon</span>)
    if (stand?.allen) chips.push(<span key="a" className="inline-flex items-center gap-0.5 text-green-700" title="Akkoord van alle drie"><Check className="h-3 w-3" />akkoord</span>)
  }

  const inhoud = (
    <>
      <span className={`h-8 w-8 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${r.wacht ? 'bg-amber-50 text-amber-700' : plus ? 'bg-green-50 text-green-700' : 'bg-gray-100 text-gray-600'}`}><Icoon className="h-4 w-4" /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-gray-900 break-words">{r.titel}</span>
        <span className="text-xs text-gray-500 flex items-center gap-x-2 gap-y-1 flex-wrap mt-0.5">
          <span className="tabular-nums">{dag(r.datum)}</span>
          {chips}
        </span>
        {r.uitleg && <span className="block text-xs text-gray-500 mt-1 line-clamp-2">{r.uitleg}</span>}
      </span>
      <span className="text-right shrink-0">
        <span className={`block text-sm font-semibold tabular-nums whitespace-nowrap ${r.wacht ? 'text-gray-400' : plus ? 'text-green-700' : 'text-gray-900'}`}>{metTeken(r.bedrag)}</span>
        {u && isVerdeeld(u) && <span className="block text-[11px] text-gray-500 tabular-nums whitespace-nowrap">{wie ? `van ${eur(u.bedrag)}` : 'verdeeld'}</span>}
        {r.wacht
          ? <span className="block text-[11px] text-amber-800 whitespace-nowrap">telt nog niet mee</span>
          : <span className={`block text-[11px] tabular-nums whitespace-nowrap ${r.saldo < 0 ? 'text-red-600' : 'text-gray-500'}`}>stand {eur(r.saldo)}</span>}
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
      {r.wacht && r.extra && (
        <div className="mt-1.5 pl-11"><AkkoordChips stand={extraStand(r.extra, data.extraAkkoorden)} namen={data.namen} ik={data.ik} bezig={bezig} onAkkoord={() => onAkkoordExtra(r.extra!)} /></div>
      )}
      {t && !terugkerendStand(t, data.terugkerendAkkoorden).allen && <div className="text-[11px] text-amber-700 mt-1 pl-11">De afspraak wacht nog op een akkoord</div>}
    </li>
  )
}
