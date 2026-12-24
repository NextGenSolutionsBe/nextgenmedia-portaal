'use client'

import { useState } from 'react'
import { ComposedChart, Bar, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine, ResponsiveContainer } from 'recharts'
import { Target, Table2, BarChart3 } from 'lucide-react'
import type { JaarPlan } from '@/lib/financieel/planning/model'
import { KLEUR, Kaart, MAANDEN, Tegel, e0, maandLabel, maandKort, datumKort, pct } from './gedeeld'
import { OpbouwPaneel, type Ctx, type Soort } from './opbouw'

export function Overzicht({ c }: { c: Ctx }) {
  return c.maand ? <MaandOverzicht c={c} /> : <JaarOverzicht c={c} />
}

function JaarOverzicht({ c }: { c: Ctx }) {
  const { plan } = c
  const [open, setOpen] = useState<Soort | null>(null)
  const kies = (s: Soort) => setOpen((x) => (x === s ? null : s))
  return (
    <div className="space-y-5">
      <DoelMeter plan={plan} />
      <Stand c={c} open={open} kies={kies} />
      {open && <OpbouwPaneel soort={open} c={c} sluit={() => setOpen(null)} />}

      <WinstGrafiek plan={plan} kiesMaand={c.kiesMaand} />
      <Verdeling plan={plan} titel={`Waar de omzet van boekjaar ${plan.jaar} naartoe gaat`} />
      <MaandTabel plan={plan} kiesMaand={c.kiesMaand} />
    </div>
  )
}

/**
 * De stand van het boekjaar: als het vandaag zou sluiten (de maanden tot en met
 * deze maand) en de raming voor heel het boekjaar. Klik op een rij = de opbouw.
 */
function Stand({ c, open, kies }: { c: Ctx; open: Soort | null; kies: (s: Soort) => void }) {
  const { plan } = c
  const nu = plan.nu
  const tot = nu.tot ? maandLabel(nu.tot) : null
  const rijen: { label: string; soort: Soort; nu: number; jaar: number; teken?: '−'; groen?: boolean; vet?: boolean }[] = [
    { label: 'Gefactureerd', soort: 'omzet', nu: nu.omzetGefactureerd, jaar: plan.omzetGefactureerd, groen: true },
    { label: 'Verwachte omzet (nog te factureren)', soort: 'omzet', nu: nu.omzetTeFactureren, jaar: plan.omzetTeFactureren },
    { label: 'Kosten (met budget vennoten)', soort: 'kosten', nu: nu.kosten, jaar: plan.kosten, teken: '−' },
    { label: 'Lonen vennoten (kost BV)', soort: 'lonen', nu: nu.loonkost, jaar: plan.loonkost, teken: '−' },
    { label: 'Winst vóór belasting', soort: 'winst', nu: nu.winst, jaar: plan.winst, vet: true },
    { label: 'Vennootschapsbelasting (raming)', soort: 'venb', nu: nu.venb.belasting, jaar: plan.venb.belasting, teken: '−' },
    { label: 'Winst na belasting', soort: 'na', nu: nu.venb.naBelasting, jaar: plan.venb.naBelasting, vet: true },
  ]
  const bedrag = (v: number, r: (typeof rijen)[number]) => (r.teken && v ? `− ${e0(v)}` : e0(v))
  return (
    <Kaart titel={`Boekjaar ${plan.jaar}: waar staan we?`} sub="Als het boekjaar vandaag zou sluiten, en de raming voor heel het boekjaar met wat nog gepland staat. Klik op een rij voor de opbouw.">
      <div className="overflow-x-auto -mx-1">
        <table className="w-full text-sm min-w-[520px]">
          <thead><tr>
            <th className="table-th"> </th>
            <th className="table-th text-right">{tot ? <>Vandaag<span className="block font-normal normal-case tracking-normal text-gray-400">t.e.m. {tot}</span></> : 'Vandaag'}</th>
            <th className="table-th text-right">Heel het boekjaar<span className="block font-normal normal-case tracking-normal text-gray-400">raming</span></th>
          </tr></thead>
          <tbody>
            {rijen.map((r) => (
              <tr key={r.label} className={`border-t border-gray-100 ${r.vet ? 'font-semibold' : ''}`}>
                <td className="table-td">
                  <button type="button" onClick={() => kies(r.soort)} aria-expanded={open === r.soort}
                    className={`text-left underline decoration-gray-300 underline-offset-2 hover:decoration-gray-900 ${r.groen ? 'text-green-700' : ''}`}>{r.label}</button>
                </td>
                <td className={`table-td text-right tabular-nums ${r.groen && r.nu ? 'text-green-700' : ''} ${r.vet && r.nu < 0 ? 'text-red-600' : ''}`}>{bedrag(r.nu, r)}</td>
                <td className={`table-td text-right tabular-nums ${r.groen && r.jaar ? 'text-green-700' : ''} ${r.vet && r.jaar < 0 ? 'text-red-600' : ''}`}>{bedrag(r.jaar, r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-gray-500 mt-2">
        Een maand die voorbij is, telt enkel wat gefactureerd is. Verwacht is wat deze maand en later nog gefactureerd wordt. {plan.venb.tariefTekst}.
      </p>
    </Kaart>
  )
}

/** Eén maand: alles van die maand meteen open onder de blokjes. */
function MaandOverzicht({ c }: { c: Ctx }) {
  const m = c.plan.maanden.find((x) => x.maand === c.maand)!
  const doel = c.plan.doel.perMaand
  const deel = doel > 0 ? Math.max(0, Math.min(1, m.winst / doel)) : 1
  const btw = m.btwGefactureerd + m.btwTeFactureren - m.btwAftrekbaar
  const naar = (s: Soort) => document.getElementById(`opbouw-${s}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  return (
    <div className="space-y-5">
      <section className="card-base">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="min-w-0">
            <div className="label-mono inline-flex items-center gap-1.5"><Target className="h-3.5 w-3.5" />Doel: {e0(doel)} winst{c.plan.doel.eigen ? ` (${e0(c.plan.doel.jaar)} ÷ ${c.plan.maanden.length} maanden)` : ''}</div>
            <div className="mt-2 flex items-baseline gap-2 flex-wrap">
              <span className={`text-3xl sm:text-4xl font-bold tabular-nums ${m.winst < 0 ? 'text-red-600' : 'text-gray-900'}`}>{e0(m.winst)}</span>
              <span className="text-sm text-gray-500">winst in {maandLabel(m.maand)}</span>
            </div>
            <p className="text-sm text-gray-600 mt-1">{m.doelGehaald ? `Doel gehaald, ${e0(m.winst - doel)} erboven.` : `Nog ${e0(doel - m.winst)} te kort voor het doel.`}</p>
            {m.omzetTeFactureren > 0 && <p className="text-xs text-gray-500 mt-0.5">Met {e0(m.omzetTeFactureren)} verwachte omzet die nog te factureren is.</p>}
          </div>
          <div className="text-right">
            <div className="text-[11px] text-gray-500">In de pot sinds {datumKort(c.data.boekjaar.start)}</div>
            <div className="text-2xl font-bold tabular-nums">{e0(m.cumulatief)}</div>
            <div className="text-[11px] text-gray-500">van {e0(c.plan.doel.jaar)} voor het boekjaar</div>
          </div>
        </div>
        <div className="mt-4 space-y-2">
          <Balk label={maandLabel(m.maand)} deel={deel} tekst={`${pct(deel)} van ${e0(doel)}`} goed={m.doelGehaald} />
          <Balk label={`Boekjaar ${c.plan.jaar}, tot en met ${maandLabel(m.maand)}`} deel={c.plan.doel.jaar > 0 ? Math.max(0, Math.min(1, m.cumulatief / c.plan.doel.jaar)) : 1} tekst={`${e0(m.cumulatief)} van ${e0(c.plan.doel.jaar)}`} goed={m.cumulatief >= c.plan.doel.jaar} />
        </div>
      </section>

      <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
        <Tegel titel="Omzet" periode="gefactureerd" cijfer={e0(m.omzetGefactureerd)} toon={m.omzetGefactureerd > 0 ? 'goed' : undefined} sub={m.omzetTeFactureren ? `+ ${e0(m.omzetTeFactureren)} verwacht · samen ${e0(m.omzet)}` : maandKort(m.maand)} onClick={() => naar('omzet')} />
        <Tegel titel="Kosten" periode="excl. btw" cijfer={e0(m.kosten)} sub={`${e0(m.vasteKosten + m.eenmaligeKosten)} kosten · ${e0(m.budgetVennoten ?? 0)} budget vennoten`} onClick={() => naar('kosten')} />
        <Tegel titel="Lonen vennoten" periode="kost BV" cijfer={e0(m.loonkost)} sub={`${e0(m.lonen.reduce((t, l) => t + l.netto, 0))} netto samen`} onClick={() => naar('lonen')} />
        <Tegel titel="Winst" periode="vóór belasting" cijfer={e0(m.winst)} toon={m.winst < 0 ? 'slecht' : m.doelGehaald ? 'goed' : undefined} sub={`doel ${e0(doel)}`} onClick={() => naar('winst')} />
        <Tegel titel="Btw" periode={`Q${Math.ceil(Number(m.maand.slice(5, 7)) / 3)}`} cijfer={e0(Math.abs(btw))} sub={btw < 0 ? 'terug te krijgen' : 'door te storten'} onClick={() => naar('btw')} />
        <Tegel titel="In de pot" periode="sinds de start" cijfer={e0(m.cumulatief)} toon={m.cumulatief < 0 ? 'slecht' : undefined} sub={`boekjaar ${c.data.jaar}`} onClick={() => naar('pot')} />
      </div>

      <Verdeling plan={{ ...c.plan, interneKosten: m.interneKosten, vasteKosten: m.vasteKosten + m.vbijdrage, eenmaligeKosten: m.eenmaligeKosten, andereKosten: m.andereKosten, budgetVennoten: m.budgetVennoten ?? 0, loonkost: m.loonkost, omzet: m.omzet, winst: m.winst, venb: { ...c.plan.venb, belasting: 0, naBelasting: m.winst } }} titel={`Waar de omzet van ${maandLabel(m.maand)} naartoe gaat`} zonderVenb />

      {(['winst', 'omzet', 'kosten', 'lonen', 'btw'] as Soort[]).map((s) => <OpbouwPaneel key={s} id={`opbouw-${s}`} soort={s} c={c} />)}
    </div>
  )
}

/** Het winstdoel van het boekjaar: de winst van de maanden tot nu opgeteld, tegenover het doel. */
function DoelMeter({ plan }: { plan: JaarPlan }) {
  const d = plan.doel
  const nu = plan.nu
  const deel = d.jaar > 0 ? Math.max(0, Math.min(1, d.totNu / d.jaar)) : 1
  const raming = d.jaar > 0 ? Math.max(0, Math.min(1, plan.winst / d.jaar)) : 1
  const gehaald = d.totNu >= d.jaar
  return (
    <section className="card-base">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="min-w-0">
          <div className="label-mono inline-flex items-center gap-1.5"><Target className="h-3.5 w-3.5" />Doel boekjaar {plan.jaar}: {e0(d.jaar)} winst</div>
          <div className="mt-2 flex items-baseline gap-2 flex-wrap">
            <span className={`text-3xl sm:text-4xl font-bold tabular-nums ${d.totNu < 0 ? 'text-red-600' : gehaald ? 'text-green-700' : 'text-gray-900'}`}>{e0(d.totNu)}</span>
            <span className="text-sm text-gray-500">{nu.tot ? `winst tot en met ${maandLabel(nu.tot)}` : 'het boekjaar is nog niet begonnen'}</span>
          </div>
          <p className="text-sm text-gray-600 mt-1">
            {gehaald
              ? `Doel gehaald, ${e0(d.totNu - d.jaar)} erboven.`
              : `Nog ${e0(d.jaar - d.totNu)} te gaan${d.restMaanden > 0 && d.nodigPerMaandRest !== null ? `: ${e0(Math.max(0, d.nodigPerMaandRest))} per maand de komende ${d.restMaanden} ${d.restMaanden === 1 ? 'maand' : 'maanden'}` : ''}.`}
            {' '}Met wat nu gepland staat, eindigt het boekjaar op {e0(plan.winst)} ({pct(raming)} van het doel).
          </p>
        </div>
        <div className="text-right">
          <div className="text-[11px] text-gray-500">Na vennootschapsbelasting</div>
          <div className="text-2xl font-bold tabular-nums">{e0(nu.venb.naBelasting)}</div>
          <div className="text-[11px] text-gray-500">tot nu · {e0(plan.venb.naBelasting)} voor heel het boekjaar</div>
        </div>
      </div>
      <div className="mt-4">
        <div className="flex justify-between text-xs text-gray-600 mb-1"><span>Tot nu</span><span className="tabular-nums">{e0(d.totNu)} van {e0(d.jaar)} · {pct(deel)}</span></div>
        <div className="relative h-3 rounded-full bg-gray-100 overflow-hidden" role="progressbar" aria-valuenow={Math.round(deel * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Winst tot nu tegenover het doel">
          <div className="absolute inset-y-0 left-0 rounded-full bg-gray-300" style={{ width: `${raming * 100}%` }} title={`Raming heel het boekjaar: ${e0(plan.winst)}`} />
          <div className={`absolute inset-y-0 left-0 rounded-full ${gehaald ? 'bg-green-600' : 'bg-gray-900'}`} style={{ width: `${deel * 100}%` }} />
        </div>
        <div className="flex gap-4 text-[11px] text-gray-500 mt-1.5">
          <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-gray-900" />tot nu</span>
          <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-gray-300" />raming heel het boekjaar</span>
        </div>
      </div>
      <p className="text-[11px] text-gray-500 mt-3">Winst = omzet (excl. btw) min alle kosten, het budget van de vennoten en hun lonen, vóór vennootschapsbelasting. Een maand die voorbij is, telt enkel wat gefactureerd is.</p>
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

function WinstGrafiek({ plan, kiesMaand }: { plan: JaarPlan; kiesMaand: (m: string) => void }) {
  const [tabel, setTabel] = useState(false)
  const data = plan.maanden.map((m) => ({ label: MAANDEN[Number(m.maand.slice(5, 7)) - 1], maand: m.maand, winst: Math.round(m.winst), gef: m.omzetGefactureerd, open: m.omzetTeFactureren, kosten: m.kosten, lonen: m.loonkost, gehaald: m.doelGehaald, voorbij: m.voorbij }))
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
                  <div className="flex justify-between gap-4"><span className="text-gray-500">Gefactureerd</span><span className="tabular-nums text-green-700">{e0(r.gef)}</span></div>
                  {r.open > 0 && <div className="flex justify-between gap-4"><span className="text-gray-500">Verwacht</span><span className="tabular-nums">{e0(r.open)}</span></div>}
                  <div className="flex justify-between gap-4"><span className="text-gray-500">Kosten</span><span className="tabular-nums">− {e0(r.kosten)}</span></div>
                  <div className="flex justify-between gap-4"><span className="text-gray-500">Lonen</span><span className="tabular-nums">− {e0(r.lonen)}</span></div>
                  <div className="flex justify-between gap-4 border-t border-gray-100 pt-0.5 font-semibold"><span>Winst</span><span className="tabular-nums">{e0(r.winst)}</span></div>
                </div>
              )
            }} />
            <ReferenceLine y={plan.doel.perMaand} stroke={KLEUR.ink} strokeDasharray="5 4" strokeWidth={1.5} label={{ value: `Doel ${e0(plan.doel.perMaand)}`, position: 'insideTopRight', fill: KLEUR.tekst, fontSize: 11 }} />
            <ReferenceLine y={0} stroke={KLEUR.grijs} />
            <Bar dataKey="winst" radius={[4, 4, 0, 0]} maxBarSize={34} cursor="pointer" onClick={(x: { payload?: { maand?: string } }) => { if (x?.payload?.maand) kiesMaand(x.payload.maand) }}>
              {data.map((r) => <Cell key={r.maand} fill={r.winst < 0 ? KLEUR.rood : r.gehaald ? KLEUR.ink : KLEUR.grijs} fillOpacity={r.voorbij ? 1 : 0.55} />)}
            </Bar>
          </ComposedChart>
        </ResponsiveContainer>
      )}
      <p className="text-[11px] text-gray-500 mt-2">Lichtere balken liggen nog in de toekomst: daar telt de verwachte omzet (wat nog te factureren is). Klik op een maand voor alles van die maand.</p>
    </Kaart>
  )
}

/** Waar de omzet van het jaar naartoe gaat, in één balk. */
function Verdeling({ plan, titel, zonderVenb }: { plan: JaarPlan; titel: string; zonderVenb?: boolean }) {
  const stukken = [
    { label: 'Kosten', v: plan.interneKosten + plan.vasteKosten + plan.eenmaligeKosten + plan.andereKosten, k: 'bg-gray-300' },
    { label: 'Budget vennoten', v: plan.budgetVennoten, k: 'bg-gray-400' },
    { label: 'Lonen vennoten', v: plan.loonkost, k: 'bg-gray-600' },
    ...(zonderVenb ? [] : [{ label: 'Vennootschapsbelasting', v: Math.max(0, plan.venb.belasting), k: 'bg-gray-800' }]),
    { label: zonderVenb ? 'Winst (vóór belasting)' : 'Over in de BV', v: Math.max(0, plan.venb.naBelasting), k: 'bg-green-600' },
  ]
  const totaal = stukken.reduce((t, s) => t + s.v, 0)
  if (!(totaal > 0)) return null
  return (
    <Kaart titel={titel} sub={`${e0(plan.omzet)} omzet (gefactureerd en verwacht), excl. btw`}>
      <div className="flex h-4 rounded-full overflow-hidden gap-[2px] bg-white">
        {stukken.filter((s) => s.v > 0).map((s) => <div key={s.label} className={s.k} style={{ width: `${(s.v / totaal) * 100}%` }} title={`${s.label}: ${e0(s.v)}`} />)}
      </div>
      <div className={`mt-3 grid sm:grid-cols-2 ${zonderVenb ? 'lg:grid-cols-4' : 'lg:grid-cols-5'} gap-2`}>
        {stukken.map((s) => (
          <div key={s.label} className="flex items-start gap-2 text-sm">
            <span className={`mt-1 h-2.5 w-2.5 rounded-sm shrink-0 ${s.k}`} />
            <span className="min-w-0"><span className="block text-gray-600 text-xs">{s.label}</span><span className="font-semibold tabular-nums">{e0(s.v)}</span> <span className="text-gray-400 text-xs">{pct(s.v / totaal)}</span></span>
          </div>
        ))}
      </div>
      {plan.winst < 0 && <p className="text-xs text-red-700 mt-2">De kosten en lonen zijn hoger dan de omzet: {e0(-plan.winst)} verlies.</p>}
    </Kaart>
  )
}

function MaandTabel({ plan, kiesMaand }: { plan: JaarPlan; kiesMaand: (m: string) => void }) {
  return (
    <Kaart titel="Per maand" sub="Gefactureerd in het groen, verwacht = nog te factureren; de winst rekent met beide. In de pot = de winst opgeteld sinds het begin van het boekjaar, vóór vennootschapsbelasting. Klik op een maand voor alles van die maand.">
      <div className="overflow-x-auto -mx-1">
        <table className="w-full text-sm min-w-[760px]">
          <thead><tr>
            <th className="table-th">Maand</th><th className="table-th text-right">Gefactureerd</th><th className="table-th text-right">Verwacht</th>
            <th className="table-th text-right">Kosten</th><th className="table-th text-right">Budget vennoten</th><th className="table-th text-right">Lonen</th>
            <th className="table-th text-right">Winst</th><th className="table-th text-right">In de pot</th>
          </tr></thead>
          <tbody>
            {plan.maanden.map((m) => (
              <tr key={m.maand} className={`border-t border-gray-100 ${m.voorbij ? '' : 'text-gray-500'}`}>
                <td className="table-td whitespace-nowrap"><button type="button" onClick={() => kiesMaand(m.maand)} className="underline decoration-gray-300 underline-offset-2 hover:decoration-gray-900">{maandLabel(m.maand)}</button></td>
                <td className="table-td text-right tabular-nums font-semibold text-green-700">{m.omzetGefactureerd ? e0(m.omzetGefactureerd) : '—'}</td>
                <td className="table-td text-right tabular-nums">{m.omzetTeFactureren ? e0(m.omzetTeFactureren) : '—'}</td>
                <td className="table-td text-right tabular-nums">{e0(m.interneKosten + m.vasteKosten + m.eenmaligeKosten + m.andereKosten + m.vbijdrage)}</td>
                <td className="table-td text-right tabular-nums">{m.budgetVennoten ? e0(m.budgetVennoten) : '—'}</td>
                <td className="table-td text-right tabular-nums">{e0(m.loonkost)}</td>
                <td className={`table-td text-right tabular-nums font-semibold ${m.winst < 0 ? 'text-red-600' : m.doelGehaald ? 'text-green-700' : ''}`}>{e0(m.winst)}</td>
                <td className="table-td text-right tabular-nums">{e0(m.cumulatief)}</td>
              </tr>
            ))}
            <tr className="border-t-2 border-gray-300 font-semibold">
              <td className="table-td">Totaal</td>
              <td className="table-td text-right tabular-nums text-green-700">{e0(plan.omzetGefactureerd)}</td>
              <td className="table-td text-right tabular-nums">{e0(plan.omzetTeFactureren)}</td>
              <td className="table-td text-right tabular-nums">{e0(plan.interneKosten + plan.vasteKosten + plan.eenmaligeKosten + plan.andereKosten + plan.vbijdrage)}</td>
              <td className="table-td text-right tabular-nums">{e0(plan.budgetVennoten)}</td>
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
