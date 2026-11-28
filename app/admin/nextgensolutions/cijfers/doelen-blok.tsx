'use client'

import { useState } from 'react'
import Link from 'next/link'
import type { SolutionsDoelen } from '@/lib/ritme/doelen-server'
import type { Bron } from '@/lib/ritme/doelen'

const eur = (n: number) => n.toLocaleString('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
const getal = (n: number) => n.toLocaleString('nl-BE', { maximumFractionDigits: 1 })
const BRON: Record<Bron, string> = { gegevens: 'uit de cijfers', doel: 'doel, nog te weinig cijfers', aanname: 'aanname' }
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

            {c.nodig ? (
              <>
                <div className={`rounded-lg p-3 text-sm ${c.volstaat === false ? 'bg-red-50 border border-red-200 text-red-800' : c.volstaat ? 'bg-green-50 border border-green-200 text-[#166534]' : 'border border-gray-200'}`}>
                  {c.doelBelletjes
                    ? c.volstaat
                      ? <><strong>{getal(c.doelBelletjes)} belletjes per week volstaan</strong> voor {eur(c.jaardoel)} in {c.jaar}. Nodig: {c.nodig.belletjes} per week.</>
                      : <><strong>{getal(c.doelBelletjes)} belletjes per week volstaan niet</strong> voor {eur(c.jaardoel)} in {c.jaar}. Nodig: {c.nodig.belletjes} per week.</>
                    : <>Nodig voor {eur(c.jaardoel)} in {c.jaar}: {c.nodig.belletjes} belletjes per week.</>}
                </div>
                <div className="text-xs text-gray-500">Per week nodig</div>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 text-center">
                  {[['Belletjes', c.nodig.belletjes], ['Afspraken', c.nodig.afspraken], ['Voorstellen', c.nodig.voorstellen], ['Audits', c.nodig.audits], ['Klanten', c.nodig.klanten], ['Workflows bouwen', c.nodig.workflows]].map(([l, n]) => (
                    <div key={l as string} className="rounded-lg border border-gray-200 px-1 py-2"><div className="font-semibold tabular-nums">{getal(n as number)}</div><div className="text-[10px] text-gray-500 leading-tight">{l}</div></div>
                  ))}
                </div>
                <p className="text-sm">Met het ritme van nu ({getal(c.ritme.belletjesPerWeek)} belletjes per week) verwachten we {c.ritme.verwacht === null ? '—' : eur(c.ritme.verwacht)} in {c.jaar}, terugkerend inbegrepen.</p>
              </>
            ) : (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                Nog niet te zeggen of {c.doelBelletjes ? `${getal(c.doelBelletjes)} belletjes per week` : 'het ritme'} volstaat. Er zijn te weinig cijfers voor: {c.ontbreekt.join(', ')}. Vul een aanname in bij <Link href="/admin/instellingen?tab=werking" className="underline">Instellingen → Werking → Doelen</Link>, of wacht tot er genoeg deals door de trechter gingen.
              </div>
            )}
            <ul className="text-[11px] text-gray-500 space-y-0.5">
              {([['belletje_afspraak', 'Belletje → afspraak'], ['afspraak_voorstel', 'Afspraak → voorstel'], ['voorstel_audit', 'Voorstel → audit'], ['audit_implementatie', 'Audit → implementatie']] as const).map(([k, l]) => {
                const g = c.conversies[k]
                return <li key={k}>{l}: {g ? `${getal(g.waarde)}% (${BRON[g.bron]})` : 'ontbreekt'}</li>
              })}
              <li>Workflows per klant: {c.workflowsPerKlant ? `${getal(c.workflowsPerKlant.waarde)} (${BRON[c.workflowsPerKlant.bron]})` : 'ontbreekt'}</li>
              <li>Prijs per workflow: {c.prijsPerWorkflow ? `${eur(c.prijsPerWorkflow.waarde)} (${BRON[c.prijsPerWorkflow.bron]})` : 'ontbreekt'}</li>
            </ul>
          </>
        )}
      </section>
    </div>
  )
}
