'use client'

import { ExternalLink, Info } from 'lucide-react'
import { ROUTE_LABEL, type FiscaleParams, type UitkeerRoute } from '@/lib/financieel/planning/belgie'
import { VENNOTEN, type JaarPlan, type PlanInstellingen } from '@/lib/financieel/planning/model'
import { Kaart, Rij, e0, e2, pct } from './gedeeld'

const ROUTES: UitkeerRoute[] = ['dividend', 'vvpr_bis', 'liquidatiereserve']

export function Belastingen({ plan, inst, p, boekjaarNr }: { plan: JaarPlan; inst: PlanInstellingen; p: FiscaleParams & { eigenJaar: boolean; gevraagd: number }; boekjaarNr: number }) {
  const v = plan.venb
  const staat = v.belasting + plan.vennoten.reduce((t, x) => t + x.loon.sociaal.totaal + x.loon.pb.totaal, 0) + p.vennootschapsbijdrage + Math.max(0, plan.kwartalen.reduce((t, k) => t + k.teBetalen, 0))
  return (
    <div className="space-y-5">
      <div className="grid lg:grid-cols-2 gap-4">
        <Kaart titel="Vennootschapsbelasting" sub={boekjaarNr > 0 ? `Boekjaar ${boekjaarNr} van de BV (${plan.jaar}), aanslagjaar ${p.aanslagjaar}` : `${plan.jaar}: de BV bestond nog niet`}>
          <Rij label="Winst vóór belasting" bedrag={e0(v.winst)} />
          <Rij label="Vennootschapsbelasting" sub={v.tariefTekst} bedrag={e0(v.belasting)} min />
          <Rij label="Winst na belasting" bedrag={e0(v.naBelasting)} sterk />
          <p className={`mt-3 text-xs rounded-lg px-3 py-2 ${v.kmo.kmo ? 'bg-gray-50 text-gray-700' : 'bg-amber-50 text-amber-900 border border-amber-200'}`}>{v.kmo.reden}</p>
        </Kaart>

        <Kaart titel="Sociale bijdragen en personenbelasting" sub="Per vennoot, op het loon van dit jaar">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr><th className="table-th">Vennoot</th><th className="table-th text-right">Per kwartaal</th><th className="table-th text-right">Sociaal per jaar</th><th className="table-th text-right">Personenbelasting</th></tr></thead>
              <tbody>
                {plan.vennoten.map((x) => (
                  <tr key={x.key} className="border-t border-gray-100">
                    <td className="table-td">{x.naam}</td>
                    <td className="table-td text-right tabular-nums">{x.brutoJaar ? e2(x.loon.sociaal.perKwartaal) : '—'}</td>
                    <td className="table-td text-right tabular-nums">{x.brutoJaar ? e0(x.loon.sociaal.totaal) : '—'}</td>
                    <td className="table-td text-right tabular-nums">{x.brutoJaar ? e0(x.loon.pb.totaal) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-gray-500 mt-2">
            Definitieve bijdragen op het inkomen van {plan.jaar}: {pct(p.sociaal.pct1, 1)} tot {e0(p.sociaal.grens1)}, {pct(p.sociaal.pct2, 2)} tot {e0(p.sociaal.plafond)}, minimum {e2(p.sociaal.min_kwartaal)} per kwartaal, plus {pct(inst.beheerskost_pct, 2)} beheerskost van het fonds.
            {p.sociaal.cijfers_van !== plan.jaar && ` De grenzen van ${p.sociaal.cijfers_van} (die van ${plan.jaar} zijn nog niet gepubliceerd).`}
            {' '}Daarbij komt de vennootschapsbijdrage aan het RSVZ: {e2(p.vennootschapsbijdrage)} per jaar.
          </p>
        </Kaart>
      </div>

      <Kaart titel="Btw per kwartaal" sub="Btw op de facturen min de btw op de kosten uit Kosten. De aangifte van de boekhouder is leidend.">
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[620px]">
            <thead><tr><th className="table-th">Kwartaal</th><th className="table-th text-right">Op gefactureerd</th><th className="table-th text-right">Op nog te factureren</th><th className="table-th text-right">Terug op kosten</th><th className="table-th text-right">Te betalen</th><th className="table-th">Uiterlijk</th></tr></thead>
            <tbody>
              {plan.kwartalen.map((k) => (
                <tr key={k.q} className="border-t border-gray-100">
                  <td className="table-td">Q{k.q} {plan.jaar}</td>
                  <td className="table-td text-right tabular-nums">{e0(k.verkoop)}</td>
                  <td className="table-td text-right tabular-nums">{k.verkoopTeFactureren ? e0(k.verkoopTeFactureren) : '—'}</td>
                  <td className="table-td text-right tabular-nums">{k.aftrekbaar ? `− ${e0(k.aftrekbaar)}` : '—'}</td>
                  <td className={`table-td text-right tabular-nums font-semibold ${k.teBetalen < 0 ? 'text-green-700' : ''}`}>{k.teBetalen < 0 ? `${e0(-k.teBetalen)} terug` : e0(k.teBetalen)}</td>
                  <td className="table-td whitespace-nowrap">{new Date(k.betalenOp).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-[11px] text-gray-500 mt-2">Kosten bij facturen (onderaanneming) hebben geen btw-bedrag in de app en tellen hier niet mee. Btw is nooit omzet of kost: ze gaat door naar de staat.</p>
      </Kaart>

      <Kaart titel="Winst uitkeren" sub={`Van de ${e0(Math.max(0, v.naBelasting))} winst na belasting: wat blijft privé over, per route`}>
        <div className="grid md:grid-cols-3 gap-3">
          {ROUTES.map((r) => {
            const u = plan.uitkeren[r]
            const uit = r === 'vvpr_bis' && inst.vvpr_bis === false
            return (
              <div key={r} className={`rounded-xl border p-3 ${uit ? 'border-gray-100 opacity-50' : 'border-gray-200'}`}>
                <div className="font-semibold text-sm">{ROUTE_LABEL[r]}</div>
                <div className="text-2xl font-bold tabular-nums mt-1">{e0(u.netto)}</div>
                <div className="text-xs text-gray-500">netto · {e0(u.belasting)} belasting ({pct(u.tarief, 1)})</div>
                <div className="mt-2 space-y-0.5">
                  {VENNOTEN.map((x) => <div key={x.key} className="flex justify-between text-xs"><span className="text-gray-500">{x.naam} ({pct(inst.vennoten[x.key].aandeel_pct)})</span><span className="tabular-nums">{e0(u.netto * inst.vennoten[x.key].aandeel_pct)}</span></div>)}
                </div>
                <p className="text-[11px] text-gray-500 mt-2">{uit ? 'Uitgezet in de instellingen: geen inbreng in geld.' : u.uitleg}</p>
              </div>
            )
          })}
        </div>
        <p className="text-[11px] text-gray-500 mt-3">
          Uitkeren mag pas na de uitkeringstest (genoeg eigen vermogen en liquiditeit) en een beslissing van de algemene vergadering. De eerste {e0(p.dividend.vrijstelling)} gewone dividenden per persoon zijn vrijgesteld via de aangifte.
        </p>
      </Kaart>

      <section className="card-base bg-gray-50/60">
        <div className="flex items-start gap-2 text-sm text-gray-700">
          <Info className="h-4 w-4 mt-0.5 shrink-0" />
          <div className="min-w-0 space-y-1">
            <p><b>Samen voor {plan.jaar}:</b> ongeveer {e0(staat)} aan vennootschapsbelasting, sociale bijdragen, personenbelasting, vennootschapsbijdrage en btw. Een raming, geen aangifte: de boekhouder en de aanslagen zijn leidend.</p>
            {!p.eigenJaar && <p className="text-amber-800">Voor {p.gevraagd} zijn er nog geen parameters: er wordt gerekend met die van {p.jaar}.</p>}
            {p.nog_te_bevestigen.map((t) => <p key={t} className="text-amber-800">{t}</p>)}
            <details className="text-xs text-gray-500"><summary className="cursor-pointer">Bronnen</summary>
              <ul className="mt-1 space-y-0.5">{p.bronnen.map((b) => <li key={b}><a href={b} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline break-all">{b.replace(/^https?:\/\//, '')}<ExternalLink className="h-3 w-3 shrink-0" /></a></li>)}</ul>
            </details>
          </div>
        </div>
      </section>
    </div>
  )
}
