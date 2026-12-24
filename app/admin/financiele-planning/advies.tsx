'use client'

import { Lightbulb } from 'lucide-react'
import { ROUTE_LABEL, type UitkeerRoute } from '@/lib/financieel/planning/belgie'
import type { Advies as AdviesData, JaarPlan } from '@/lib/financieel/planning/model'
import { Kaart, e0 } from './gedeeld'

export function Advies({ adv, plan }: { adv: AdviesData; plan: JaarPlan }) {
  const routes: UitkeerRoute[] = ['liquidatiereserve', 'vvpr_bis', 'dividend']
  const balken = [
    { label: 'Als extra loon', v: adv.perEuro.loon },
    ...routes.map((r) => ({ label: ROUTE_LABEL[r], v: adv.perEuro[r] })),
  ]
  const max = Math.max(...balken.map((b) => b.v), 0.01)
  return (
    <div className="space-y-5">
      <section className="card-base border-2 border-gray-900">
        <div className="flex items-start gap-2.5">
          <span className="icoon-chip"><Lightbulb className="h-4 w-4" /></span>
          <div className="min-w-0 space-y-2">
            <h2 className="font-semibold">Wat levert het meest op?</h2>
            <ul className="space-y-2 text-sm text-gray-800">{adv.zinnen.map((z) => <li key={z} className="flex gap-2"><span className="mt-2 h-1.5 w-1.5 rounded-full bg-gray-900 shrink-0" />{z}</li>)}</ul>
          </div>
        </div>
      </section>

      <Kaart titel="Van € 100 winst blijft privé over" sub={`Rond het loon dat jullie nu krijgen, ${plan.venb.kmo.kmo ? 'met het verlaagd tarief' : 'met het normale tarief'} in de vennootschapsbelasting`}>
        <div className="space-y-2.5">
          {balken.map((b) => (
            <div key={b.label}>
              <div className="flex justify-between text-sm mb-1"><span>{b.label}</span><span className="font-semibold tabular-nums">{e0(b.v * 100)}</span></div>
              <div className="h-2.5 rounded-full bg-gray-100 overflow-hidden"><div className="h-full rounded-full bg-gray-900" style={{ width: `${(b.v / max) * 100}%` }} /></div>
            </div>
          ))}
        </div>
        <p className="text-[11px] text-gray-500 mt-3">Loon: wat een extra euro bruto oplevert na sociale bijdragen en personenbelasting. Dividend: na vennootschapsbelasting en de belasting bij het uitkeren. Een liquidatiereserve keer je pas na 3 jaar voordelig uit.</p>
      </Kaart>

      <Kaart titel="Scenario's: meer loon of meer dividend" sub={`Met de winst vóór lonen van ${plan.jaar} (${e0(plan.winst + plan.loonkost)}): elk nettoloon voor de drie vennoten, de rest na belasting uitgekeerd`}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[720px]">
            <thead><tr>
              <th className="table-th">Netto per maand</th><th className="table-th text-right">Kost BV per jaar</th><th className="table-th text-right">Winst vóór belasting</th><th className="table-th text-right">Vennootschapsbelasting</th>
              <th className="table-th text-right">Privé per vennoot per jaar</th><th className="table-th text-right">Naar de staat</th>
            </tr></thead>
            <tbody>
              {adv.scenarios.map((s, i) => {
                const beste = i === adv.besteScenario
                return (
                  <tr key={s.nettoMaand} className={`border-t border-gray-100 ${beste ? 'bg-green-50' : ''} ${s.haalbaar ? '' : 'text-gray-400'}`}>
                    <td className="table-td font-semibold whitespace-nowrap">{e0(s.nettoMaand)}{beste && <span className="ml-2 rounded-full bg-green-600 text-white text-[10px] px-1.5 py-0.5 align-middle">meeste privé</span>}</td>
                    <td className="table-td text-right tabular-nums">{e0(s.loonkost)}</td>
                    <td className="table-td text-right tabular-nums">{e0(s.winstVoorBelasting)}</td>
                    <td className="table-td text-right tabular-nums">{s.haalbaar ? e0(s.venb.belasting) : '—'}</td>
                    <td className="table-td text-right tabular-nums font-semibold">{s.haalbaar ? e0(s.perVennoot[adv.besteRoute]) : 'verlies'}</td>
                    <td className="table-td text-right tabular-nums">{s.haalbaar ? e0(s.staat[adv.besteRoute]) : '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p className="text-[11px] text-gray-500 mt-2">Privé = netto loon over het jaar plus een derde van de winst na belasting, uitgekeerd als {ROUTE_LABEL[adv.besteRoute].toLowerCase()}. Wie liever spaart in de BV, laat de winst staan: dan betaal je enkel de vennootschapsbelasting tot je uitkeert.</p>
      </Kaart>

      <p className="text-[11px] text-gray-500">Een berekening op de cijfers in de app en de Belgische regels van {plan.jaar}, geen fiscaal advies. Leg een beslissing over loon en dividend altijd eerst voor aan de boekhouder.</p>
    </div>
  )
}
