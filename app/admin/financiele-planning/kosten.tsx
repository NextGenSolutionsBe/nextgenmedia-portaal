'use client'

import { CostForm } from '@/app/admin/revenue/cost-form'
import { CostTable, type Cost } from '@/app/admin/revenue/cost-table'
import type { CostEntry } from '@/lib/finance'
import type { JaarPlan } from '@/lib/financieel/planning/model'
import type { KostCategorie } from '@/lib/financieel/planning/server'
import { Kaart, Tegel, e0, pct } from './gedeeld'

/**
 * Kosten: dezelfde kosten als Financiën → Kosten (cost_entries), hier om de
 * vaste maandkosten bij te houden. Met de lonen van de vennoten erbij, zodat je
 * ziet wat een maand echt kost.
 */
export function Kosten({ plan, costs, door, perCategorie, lopend }: {
  plan: JaarPlan; costs: CostEntry[]; door: Record<string, string>; perCategorie: KostCategorie[]
  /** De maand waarin we nu zitten (of de laatste/eerste van het jaar). */
  lopend: string
}) {
  const m = plan.maanden.find((x) => x.maand === lopend) ?? plan.maanden[0]
  const vastNu = m.vasteKosten + m.andereKosten
  const maandTotaal = vastNu + m.loonkost
  const rijen = [
    ...perCategorie.map((c) => ({ label: c.categorie, terugkerend: c.terugkerend, eenmalig: c.eenmalig })),
    { label: 'Lonen vennoten (kost BV)', terugkerend: plan.loonkost, eenmalig: 0 },
  ].filter((r) => r.terugkerend + r.eenmalig > 0).sort((a, b) => (b.terugkerend + b.eenmalig) - (a.terugkerend + a.eenmalig))
  const totaal = rijen.reduce((t, r) => t + r.terugkerend + r.eenmalig, 0)

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Tegel titel="Vaste kosten per maand" periode={lopend} cijfer={e0(vastNu)} sub="abonnementen, huur, software, verzekering …" />
        <Tegel titel="Lonen vennoten per maand" periode={lopend} cijfer={e0(m.loonkost)} sub="wat de nettolonen de BV kosten" />
        <Tegel titel="Wat een maand kost" periode={lopend} cijfer={e0(maandTotaal)} sub="vaste kosten + lonen, zonder kosten per factuur" />
        <Tegel titel="Kosten in het jaar" periode={String(plan.jaar)} cijfer={e0(plan.kosten + plan.loonkost)} sub={`${e0(plan.interneKosten)} daarvan bij facturen`} />
      </div>

      <Kaart titel={`Kosten per soort in ${plan.jaar}`} sub="Terugkerend en eenmalig, excl. btw">
        {rijen.length === 0 ? <p className="text-sm text-gray-500">Nog geen kosten voor dit jaar.</p> : (
          <div className="space-y-2.5">
            {rijen.map((r) => {
              const v = r.terugkerend + r.eenmalig
              return (
                <div key={r.label}>
                  <div className="flex justify-between gap-3 text-sm mb-1"><span className="min-w-0 truncate">{r.label}</span><span className="tabular-nums whitespace-nowrap"><b>{e0(v)}</b> <span className="text-gray-400 text-xs">{pct(v / totaal)}</span></span></div>
                  <div className="h-2 rounded-full bg-gray-100 overflow-hidden flex">
                    <div className="h-full bg-gray-900" style={{ width: `${(r.terugkerend / totaal) * 100}%` }} title={`terugkerend ${e0(r.terugkerend)}`} />
                    <div className="h-full bg-gray-400" style={{ width: `${(r.eenmalig / totaal) * 100}%` }} title={`eenmalig ${e0(r.eenmalig)}`} />
                  </div>
                </div>
              )
            })}
            <div className="flex gap-4 text-[11px] text-gray-500 pt-1"><span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-gray-900" />terugkerend</span><span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-gray-400" />eenmalig</span></div>
          </div>
        )}
      </Kaart>

      <Kaart titel="Vaste en eenmalige kosten" sub="Werknemers, software en licenties, boekhouder, verzekeringen, kantoor, brandstof … Dezelfde lijst als Financiën → Kosten. De lonen van de vennoten zet je bij Lonen."
        rechts={<CostForm />}>
        <CostTable costs={costs as unknown as Cost[]} year={plan.jaar} door={door} />
      </Kaart>
    </div>
  )
}
