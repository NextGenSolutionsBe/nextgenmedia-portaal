'use client'

import { useState } from 'react'
import Link from 'next/link'
import type { SolutionsDoelen } from '@/lib/ritme/doelen-server'
import { SCENARIO_LABEL, type Bron, type Calculator } from '@/lib/ritme/doelen'

const eur = (n: number) => n.toLocaleString('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
const getal = (n: number) => n.toLocaleString('nl-BE', { maximumFractionDigits: 1 })
const BRON: Record<Bron, string> = { gegevens: 'uit de cijfers', doel: 'doel, nog te weinig cijfers', aanname: 'schatting' }
const datum = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', timeZone: 'UTC' })

/**
 * Cijfers van Solutions (nieuwe werking fase 8): de trechter van de laatste 13
 * weken en de doelcalculator per jaardoel. Wat er ontbreekt, staat erbij; er
 * wordt nooit een getal verzonnen.
 */
export function DoelenBlok({ d }: { d: SolutionsDoelen }) {
  const [jaar, setJaar] = useState<number | null>(d.standaard)
  const c = d.calculators.find((x) => x.jaar === jaar) ?? d.calculators[0] ?? null
  const t = d.trechter
  return (
    <div className="grid lg:grid-cols-2 gap-3 sm:gap-4 items-start">
      <section className="card-base space-y-3">
        <div className="flex items-baseline justify-between gap-2 flex-wrap">
          <h2 className="font-semibold">Trechter</h2>
          <span className="text-xs text-gray-500">{datum(d.periode.van)} – {datum(d.periode.tot)}</span>
        </div>
        <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5 text-center">
          {[['Belletjes', t.belletjes], ['Afspraken', t.afspraken], ['Voorstellen', t.voorstellen], ['Audits', t.audits], ['Implementatie', t.implementaties]].map(([l, n]) => (
            <div key={l as string} className="rounded-lg border border-gray-200 px-1 py-2">
              <div className="text-base sm:text-lg font-semibold tabular-nums">{n as number}</div>
              <div className="text-[11px] text-gray-500">{l}</div>
            </div>
          ))}
        </div>
        <ul className="divide-y divide-gray-100 text-sm">
          {t.stappen.map((s) => {
            const onder = s.doel !== null && s.pct !== null && s.pct < s.doel
            return (
              <li key={s.key} className="flex items-center gap-2 py-1.5">
                <span className="flex-1">{s.label}</span>
                <span className={`tabular-nums font-semibold ${onder ? 'text-red-700' : s.doel !== null && s.pct !== null ? 'text-[#166534]' : ''}`}>{s.pct === null ? '—' : `${getal(s.pct)}%`}</span>
                <span className="w-20 text-right text-xs text-gray-500">{s.doel !== null ? `doel ${getal(s.doel)}%` : ''}</span>
              </li>
            )
          })}
          <li className="flex items-center gap-2 py-1.5"><span className="flex-1">Workflows per klant</span><span className="tabular-nums font-semibold">{t.workflowsPerKlant === null ? '—' : getal(t.workflowsPerKlant)}</span><span className="w-20" /></li>
          <li className="flex items-center gap-2 py-1.5"><span className="flex-1">Prijs per workflow</span><span className="tabular-nums font-semibold">{t.prijsPerWorkflow === null ? '—' : eur(t.prijsPerWorkflow)}</span><span className="w-20" /></li>
        </ul>
        <p className="text-[11px] text-gray-500">Belletjes = belnotities met een uitkomst bij ABM-bedrijven voor NextGenSolutions. Een deal telt mee in elke stap die hij haalde, ook als hij later verloren ging.</p>
      </section>

      <section className="card-base space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="font-semibold">Doelcalculator</h2>
          {d.calculators.length > 1 && (
            <div className="inline-flex rounded-full p-1 bg-gray-100" role="group" aria-label="Jaardoel">
              {d.calculators.map((x) => (
                <button key={x.jaar} type="button" onClick={() => setJaar(x.jaar)} aria-pressed={c?.jaar === x.jaar} className={`text-xs px-3 py-1.5 rounded-full ${c?.jaar === x.jaar ? 'bg-white shadow-sm font-semibold text-gray-900' : 'text-gray-600'}`}>{x.jaar}</button>
              ))}
            </div>
          )}
        </div>
        {!c ? (
          <p className="text-sm text-gray-600">Er staat nog geen jaardoel in Instellingen → Werking → Doelen.</p>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-lg border border-gray-200 p-2"><div className="text-[11px] text-gray-500">Jaardoel {c.jaar}</div><div className="text-base sm:text-lg font-semibold tabular-nums">{eur(c.jaardoel)}</div></div>
              <div className="rounded-lg border border-gray-200 p-2"><div className="text-[11px] text-gray-500">Terugkerend</div><div className="text-base sm:text-lg font-semibold tabular-nums">{eur(c.terugkerend)}</div><div className="text-[10px] text-gray-500">Media {eur(c.media)} · Care {eur(c.care)}</div></div>
              <div className="rounded-lg border border-gray-200 p-2"><div className="text-[11px] text-gray-500">Nieuw nodig</div><div className="text-base sm:text-lg font-semibold tabular-nums">{eur(c.nieuwNodig)}</div></div>
            </div>

            <div className="grid sm:grid-cols-2 gap-2">
              <ScenarioKaart c={c} />
              <ScenarioKaart c={c.goed} />
            </div>
            <ul className="text-[11px] text-gray-500 space-y-0.5">
              {([['belletje_afspraak', 'Belletje → afspraak'], ['afspraak_voorstel', 'Afspraak → voorstel'], ['audit_implementatie', 'Audit → bouw']] as const).map(([k, l]) => {
                const g = c.conversies[k]
                return <li key={k}>{l}: {g ? `${getal(g.waarde)}% (${BRON[g.bron]})` : 'ontbreekt'}</li>
              })}
              <li>Voorstel → audit: {c.conversies.voorstel_audit ? `${getal(c.conversies.voorstel_audit.waarde)}%` : 'ontbreekt'} voorzichtig, {c.goed.conversies.voorstel_audit ? `${getal(c.goed.conversies.voorstel_audit.waarde)}%` : 'ontbreekt'} goed{c.conversies.voorstel_audit ? ` (${BRON[c.conversies.voorstel_audit.bron]})` : ''}</li>
              <li>Workflows per klant: {c.workflowsPerKlant ? `${getal(c.workflowsPerKlant.waarde)} (${BRON[c.workflowsPerKlant.bron]})` : 'nog geen'}</li>
              <li>Prijs per workflow: {c.prijsPerWorkflow ? `${eur(c.prijsPerWorkflow.waarde)} (${BRON[c.prijsPerWorkflow.bron]})` : 'nog geen'}</li>
              <li>Omzet per klant: {c.omzetPerKlant ? `${eur(c.omzetPerKlant.waarde)} (${c.workflowsPerKlant && c.prijsPerWorkflow ? 'workflows × prijs' : BRON[c.omzetPerKlant.bron]})` : 'ontbreekt'}</li>
            </ul>
            {(Object.values(c.conversies).some((g) => g?.bron === 'aanname') || c.omzetPerKlant?.bron === 'aanname') && (
              <p className="text-[11px] text-amber-800">Een schatting telt tot er genoeg echte cijfers zijn. Aanpassen in <Link href="/admin/instellingen?tab=werking" className="underline">Instellingen → Werking → Doelen</Link>.</p>
            )}
          </>
        )}
      </section>
    </div>
  )
}

/** Eén scenario van de calculator (voorzichtig of goed): wat er per week nodig is en of het doel van de belletjes volstaat. */
function ScenarioKaart({ c }: { c: Calculator }) {
  const va = c.conversies.voorstel_audit
  return (
    <div className="rounded-lg border border-gray-200 p-3 space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-semibold">{SCENARIO_LABEL[c.scenario]}</span>
        <span className="text-[11px] text-gray-500">voorstel → audit {va ? `${getal(va.waarde)}%` : '—'}</span>
      </div>
      {c.nodig ? (
        <>
          <div className={`rounded-md px-2.5 py-2 text-xs ${c.volstaat === false ? 'bg-red-50 border border-red-200 text-red-800' : c.volstaat ? 'bg-green-50 border border-green-200 text-[#166534]' : 'border border-gray-200'}`}>
            {c.doelBelletjes
              ? <><strong>{getal(c.doelBelletjes)} belletjes per week {c.volstaat ? 'volstaan' : 'volstaan niet'}</strong>. Nodig: {c.nodig.belletjes}.</>
              : <>Nodig: {c.nodig.belletjes} belletjes per week.</>}
          </div>
          <div className="grid grid-cols-3 gap-1.5 text-center">
            {([['Afspraken', c.nodig.afspraken], ['Voorstellen', c.nodig.voorstellen], ['Audits', c.nodig.audits], ['Klanten', c.nodig.klanten], ['Workflows', c.nodig.workflows]] as [string, number | null][]).filter(([, n]) => n !== null).map(([l, n]) => (
              <div key={l} className="rounded-md border border-gray-100 px-1 py-1.5"><div className="text-sm font-semibold tabular-nums">{getal(n as number)}</div><div className="text-[10px] text-gray-500 leading-tight">{l} / week</div></div>
            ))}
          </div>
          <p className="text-xs text-gray-600">Met het ritme van nu ({getal(c.ritme.belletjesPerWeek)} belletjes per week): {c.ritme.verwacht === null ? '—' : eur(c.ritme.verwacht)} in {c.jaar}.</p>
        </>
      ) : (
        <p className="text-xs text-amber-900">Te weinig cijfers voor: {c.ontbreekt.join(', ')}.</p>
      )}
    </div>
  )
}
