'use client'

import { useState } from 'react'
import { ComposedChart, Bar, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine, ResponsiveContainer } from 'recharts'
import { Target, Table2, BarChart3 } from 'lucide-react'
import type { JaarPlan } from '@/lib/financieel/planning/model'
import { KLEUR, Kaart, MAANDEN, Tegel, e0, maandLabel, pct } from './gedeeld'

export function Overzicht({ plan }: { plan: JaarPlan }) {
  const d = plan.doel
  const naBelasting = plan.venb.naBelasting
  return (
    <div className="space-y-5">
      <DoelMeter plan={plan} />

      <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
        <Tegel titel="Omzet" periode={String(plan.jaar)} cijfer={e0(plan.omzet)} sub={`${e0(plan.omzetGefactureerd)} gefactureerd · ${e0(plan.omzetTeFactureren)} nog te factureren`} />
        <Tegel titel="Kosten" periode="excl. btw" cijfer={e0(plan.kosten)} sub={`${e0(plan.vasteKosten)} vast · ${e0(plan.interneKosten)} bij facturen`} />
        <Tegel titel="Lonen vennoten" periode="kost BV" cijfer={e0(plan.loonkost)} sub="bruto, wat het de BV kost" />
        <Tegel titel="Winst vóór belasting" periode={String(plan.jaar)} cijfer={e0(plan.winst)} toon={plan.winst >= 0 ? undefined : 'slecht'} sub={`doel ${e0(d.jaar)}`} />
        <Tegel titel="Vennootschapsbelasting" periode="raming" cijfer={e0(plan.venb.belasting)} sub={plan.venb.tariefTekst} />
        <Tegel titel="Winst na belasting" periode="in de BV" cijfer={e0(naBelasting)} toon={naBelasting >= 0 ? undefined : 'slecht'} sub="om te sparen of uit te keren" />
      </div>

      <WinstGrafiek plan={plan} />
      <Verdeling plan={plan} />
      <MaandTabel plan={plan} />
    </div>
  )
}

function DoelMeter({ plan }: { plan: JaarPlan }) {
  const d = plan.doel
  const voorbij = plan.maanden.filter((m) => m.voorbij)
  const gem = voorbij.length ? d.gemiddeldTotNu : plan.winst / 12
  const deel = d.perMaand > 0 ? Math.max(0, Math.min(1, gem / d.perMaand)) : 1
  const gehaald = gem >= d.perMaand
  const jaarDeel = d.jaar > 0 ? Math.max(0, Math.min(1, plan.winst / d.jaar)) : 1
  return (
    <section className="card-base">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="min-w-0">
          <div className="label-mono inline-flex items-center gap-1.5"><Target className="h-3.5 w-3.5" />Doel: {e0(d.perMaand)} winst per maand</div>
          <div className="mt-2 flex items-baseline gap-2 flex-wrap">
            <span className={`text-3xl sm:text-4xl font-bold tabular-nums ${gem < 0 ? 'text-red-600' : 'text-gray-900'}`}>{e0(gem)}</span>
            <span className="text-sm text-gray-500">{voorbij.length ? `gemiddeld per maand, ${voorbij.length === 1 ? 'deze maand' : `${voorbij.length} maanden`} tot nu` : `gemiddeld per maand in ${plan.jaar} (gepland)`}</span>
          </div>
          <p className="text-sm text-gray-600 mt-1">
            {gehaald
              ? 'Op schema: na kosten en lonen blijft er gemiddeld meer over dan het doel.'
              : `Nog ${e0(d.perMaand - gem)} per maand te kort.`}
            {d.nodigPerMaandRest !== null && voorbij.length > 0 && d.restMaanden > 0 && ` Voor het jaardoel is de komende ${d.restMaanden} maanden ${e0(Math.max(0, d.nodigPerMaandRest))} per maand nodig.`}
          </p>
        </div>
        <div className="text-right">
          <div className="text-[11px] text-gray-500">Maanden boven het doel</div>
          <div className="text-2xl font-bold tabular-nums">{d.maandenGehaald}<span className="text-gray-400 text-base font-semibold"> / 12</span></div>
        </div>
      </div>
      <div className="mt-4 space-y-2">
        <Balk label="Gemiddeld per maand" deel={deel} tekst={`${pct(deel)} van ${e0(d.perMaand)}`} goed={gehaald} />
        <Balk label={`Jaar ${plan.jaar}`} deel={jaarDeel} tekst={`${e0(plan.winst)} van ${e0(d.jaar)}`} goed={plan.winst >= d.jaar} />
      </div>
      <p className="text-[11px] text-gray-500 mt-3">Winst = omzet (gefactureerd en nog te factureren, excl. btw) min alle kosten en de lonen van de vennoten, vóór vennootschapsbelasting.</p>
    </section>
  )
}

function Balk({ label, deel, tekst, goed }: { label: string; deel: number; tekst: string; goed: boolean }) {
  return (
    <div>
      <div className="flex justify-between text-xs text-gray-600 mb-1"><span>{label}</span><span className="tabular-nums">{tekst}</span></div>
      <div className="h-2.5 rounded-full bg-gray-100 overflow-hidden" role="progressbar" aria-valuenow={Math.round(deel * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div className={`h-full rounded-full ${goed ? 'bg-green-600' : 'bg-gray-900'}`} style={{ width: `${deel * 100}%` }} />
      </div>
    </div>
  )
}

function WinstGrafiek({ plan }: { plan: JaarPlan }) {
  const [tabel, setTabel] = useState(false)
  const data = plan.maanden.map((m, i) => ({ label: MAANDEN[i], maand: m.maand, winst: Math.round(m.winst), omzet: m.omzet, kosten: m.kosten, lonen: m.loonkost, gehaald: m.doelGehaald, voorbij: m.voorbij }))
  return (
    <Kaart titel="Winst per maand tegenover het doel" sub="Donker: doel gehaald · grijs: eronder · rood: verlies"
      rechts={<button type="button" onClick={() => setTabel((x) => !x)} className="btn-secondary text-xs">{tabel ? <><BarChart3 className="h-3.5 w-3.5" />Grafiek</> : <><Table2 className="h-3.5 w-3.5" />Tabel</>}</button>}>
      {tabel ? (
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th className="table-th">Maand</th><th className="table-th text-right">Winst</th><th className="table-th text-right">Doel</th></tr></thead>
          <tbody>{data.map((r) => <tr key={r.maand} className="border-t border-gray-100"><td className="table-td">{maandLabel(r.maand)}</td><td className="table-td text-right tabular-nums">{e0(r.winst)}</td><td className="table-td text-right">{r.gehaald ? 'gehaald' : '—'}</td></tr>)}</tbody></table></div>
      ) : (
        <ResponsiveContainer width="100%" height={260}>
          <ComposedChart data={data} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke={KLEUR.lijn} />
            <XAxis dataKey="label" tick={{ fontSize: 11, fill: KLEUR.tekst }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fontSize: 11, fill: KLEUR.tekst }} axisLine={false} tickLine={false} width={48} tickFormatter={(v: number) => `€${Math.round(v / 1000)}k`} />
            <Tooltip cursor={{ fill: KLEUR.zacht, opacity: 0.4 }} content={({ active, payload }) => {
              if (!active || !payload?.length) return null
              const r = payload[0].payload as (typeof data)[number]
              return (
                <div className="rounded-xl border border-gray-200 bg-white px-3 py-2 shadow-lg text-xs space-y-0.5">
                  <div className="font-semibold text-gray-900">{maandLabel(r.maand)}</div>
                  <div className="flex justify-between gap-4"><span className="text-gray-500">Omzet</span><span className="tabular-nums">{e0(r.omzet)}</span></div>
                  <div className="flex justify-between gap-4"><span className="text-gray-500">Kosten</span><span className="tabular-nums">− {e0(r.kosten)}</span></div>
                  <div className="flex justify-between gap-4"><span className="text-gray-500">Lonen</span><span className="tabular-nums">− {e0(r.lonen)}</span></div>
                  <div className="flex justify-between gap-4 border-t border-gray-100 pt-0.5 font-semibold"><span>Winst</span><span className="tabular-nums">{e0(r.winst)}</span></div>
                </div>
              )
            }} />
            <ReferenceLine y={plan.doel.perMaand} stroke={KLEUR.ink} strokeDasharray="5 4" strokeWidth={1.5} label={{ value: `Doel ${e0(plan.doel.perMaand)}`, position: 'insideTopRight', fill: KLEUR.tekst, fontSize: 11 }} />
            <ReferenceLine y={0} stroke={KLEUR.grijs} />
            <Bar dataKey="winst" radius={[4, 4, 0, 0]} maxBarSize={34}>
              {data.map((r) => <Cell key={r.maand} fill={r.winst < 0 ? KLEUR.rood : r.gehaald ? KLEUR.ink : KLEUR.grijs} fillOpacity={r.voorbij ? 1 : 0.55} />)}
            </Bar>
          </ComposedChart>
        </ResponsiveContainer>
      )}
      <p className="text-[11px] text-gray-500 mt-2">Lichtere balken liggen nog in de toekomst: daar tellen de facturen die al klaarstaan bij Te factureren.</p>
    </Kaart>
  )
}

/** Waar de omzet van het jaar naartoe gaat, in één balk. */
function Verdeling({ plan }: { plan: JaarPlan }) {
  const stukken = [
    { label: 'Kosten bij facturen', v: plan.interneKosten, k: 'bg-gray-300' },
    { label: 'Vaste en eenmalige kosten', v: plan.vasteKosten + plan.eenmaligeKosten + plan.andereKosten, k: 'bg-gray-400' },
    { label: 'Lonen vennoten', v: plan.loonkost, k: 'bg-gray-600' },
    { label: 'Vennootschapsbelasting', v: Math.max(0, plan.venb.belasting), k: 'bg-gray-800' },
    { label: 'Over in de BV', v: Math.max(0, plan.venb.naBelasting), k: 'bg-green-600' },
  ]
  const totaal = stukken.reduce((t, s) => t + s.v, 0)
  if (!(totaal > 0)) return null
  return (
    <Kaart titel={`Waar de omzet van ${plan.jaar} naartoe gaat`} sub={`${e0(plan.omzet)} omzet, excl. btw`}>
      <div className="flex h-4 rounded-full overflow-hidden gap-[2px] bg-white">
        {stukken.filter((s) => s.v > 0).map((s) => <div key={s.label} className={s.k} style={{ width: `${(s.v / totaal) * 100}%` }} title={`${s.label}: ${e0(s.v)}`} />)}
      </div>
      <div className="mt-3 grid sm:grid-cols-2 lg:grid-cols-5 gap-2">
        {stukken.map((s) => (
          <div key={s.label} className="flex items-start gap-2 text-sm">
            <span className={`mt-1 h-2.5 w-2.5 rounded-sm shrink-0 ${s.k}`} />
            <span className="min-w-0"><span className="block text-gray-600 text-xs">{s.label}</span><span className="font-semibold tabular-nums">{e0(s.v)}</span> <span className="text-gray-400 text-xs">{pct(s.v / totaal)}</span></span>
          </div>
        ))}
      </div>
      {plan.winst < 0 && <p className="text-xs text-red-700 mt-2">De kosten en lonen zijn dit jaar hoger dan de omzet: {e0(-plan.winst)} verlies.</p>}
    </Kaart>
  )
}

function MaandTabel({ plan }: { plan: JaarPlan }) {
  return (
    <Kaart titel="Per maand" sub="Omzet volgt de facturen. In de pot = de winst opgeteld sinds januari, vóór vennootschapsbelasting.">
      <div className="overflow-x-auto -mx-1">
        <table className="w-full text-sm min-w-[760px]">
          <thead><tr>
            <th className="table-th">Maand</th><th className="table-th text-right">Gefactureerd</th><th className="table-th text-right">Nog te factureren</th>
            <th className="table-th text-right">Kosten bij facturen</th><th className="table-th text-right">Vaste kosten</th><th className="table-th text-right">Lonen</th>
            <th className="table-th text-right">Winst</th><th className="table-th text-right">In de pot</th>
          </tr></thead>
          <tbody>
            {plan.maanden.map((m) => (
              <tr key={m.maand} className={`border-t border-gray-100 ${m.voorbij ? '' : 'text-gray-500'}`}>
                <td className="table-td whitespace-nowrap">{maandLabel(m.maand)}</td>
                <td className="table-td text-right tabular-nums">{e0(m.omzetGefactureerd)}</td>
                <td className="table-td text-right tabular-nums">{m.omzetTeFactureren ? e0(m.omzetTeFactureren) : '—'}</td>
                <td className="table-td text-right tabular-nums">{m.interneKosten ? e0(m.interneKosten) : '—'}</td>
                <td className="table-td text-right tabular-nums">{e0(m.vasteKosten + m.eenmaligeKosten + m.andereKosten)}</td>
                <td className="table-td text-right tabular-nums">{e0(m.loonkost)}</td>
                <td className={`table-td text-right tabular-nums font-semibold ${m.winst < 0 ? 'text-red-600' : m.doelGehaald ? 'text-green-700' : ''}`}>{e0(m.winst)}</td>
                <td className="table-td text-right tabular-nums">{e0(m.cumulatief)}</td>
              </tr>
            ))}
            <tr className="border-t-2 border-gray-300 font-semibold">
              <td className="table-td">Totaal</td>
              <td className="table-td text-right tabular-nums">{e0(plan.omzetGefactureerd)}</td>
              <td className="table-td text-right tabular-nums">{e0(plan.omzetTeFactureren)}</td>
              <td className="table-td text-right tabular-nums">{e0(plan.interneKosten)}</td>
              <td className="table-td text-right tabular-nums">{e0(plan.vasteKosten + plan.eenmaligeKosten + plan.andereKosten)}</td>
              <td className="table-td text-right tabular-nums">{e0(plan.loonkost)}</td>
              <td className={`table-td text-right tabular-nums ${plan.winst < 0 ? 'text-red-600' : ''}`}>{e0(plan.winst)}</td>
              <td className="table-td text-right tabular-nums">—</td>
            </tr>
          </tbody>
        </table>
      </div>
    </Kaart>
  )
}
