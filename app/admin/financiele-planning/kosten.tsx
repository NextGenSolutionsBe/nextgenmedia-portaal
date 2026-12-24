'use client'

import { useState } from 'react'
import { CostForm } from '@/app/admin/revenue/cost-form'
import { CostTable, type Cost } from '@/app/admin/revenue/cost-table'
import { kostenPosten, perCategorie } from '@/lib/financieel/planning/detail'
import { Kaart, Tegel, e0, pct, maandKort } from './gedeeld'
import { OpbouwPaneel, periodeMaanden, periodeNaam, type Ctx } from './opbouw'

/**
 * Kosten: dezelfde kosten als Financiën → Kosten (cost_entries), hier om de
 * vaste maandkosten bij te houden. Met de lonen van de vennoten erbij, zodat je
 * ziet wat een maand echt kost. Met een maand gekozen: enkel die maand.
 */
export function Kosten({ c }: { c: Ctx }) {
  const { plan, data } = c
  const ms = periodeMaanden(c)
  const lopend = c.maand ?? (data.boekjaar.maanden.includes(data.vandaag.slice(0, 7)) ? data.vandaag.slice(0, 7) : data.boekjaar.maanden[0])
  const m = plan.maanden.find((x) => x.maand === lopend) ?? plan.maanden[0]
  const vastNu = m.vasteKosten + m.andereKosten
  const budgetNu = m.budgetVennoten ?? 0
  const maandTotaal = vastNu + budgetNu + m.loonkost
  const [open, setOpen] = useState(false)

  const posten = kostenPosten(data.costs, ms.map((x) => x.maand))
  const set = new Set(ms.map((x) => x.maand))
  const bijFacturen = data.factuurKosten.filter((r) => set.has(r.maand)).reduce((t, r) => t + r.bedrag, 0)
  const kantoor = ms.reduce((t, x) => t + (data.kantoorKost[x.maand] ?? 0), 0)
  const setters = ms.reduce((t, x) => t + (data.setters[x.maand] ?? 0), 0)
  const vbijdrage = ms.reduce((t, x) => t + x.vbijdrage, 0)
  const loonkost = ms.reduce((t, x) => t + x.loonkost, 0)
  const budgetVennoten = ms.reduce((t, x) => t + (x.budgetVennoten ?? 0), 0)
  const rijen = [
    ...perCategorie(posten).map((k) => ({ label: k.categorie, terugkerend: k.terugkerend, eenmalig: k.eenmalig })),
    { label: 'Interne kosten bij facturen', terugkerend: 0, eenmalig: bijFacturen },
    { label: 'Kantoor', terugkerend: kantoor, eenmalig: 0 },
    { label: 'Appointment setters', terugkerend: 0, eenmalig: setters },
    { label: 'Vennootschapsbijdrage', terugkerend: 0, eenmalig: vbijdrage },
    { label: 'Budget vennoten', terugkerend: budgetVennoten, eenmalig: 0 },
    { label: 'Lonen vennoten (kost BV)', terugkerend: loonkost, eenmalig: 0 },
  ].filter((r) => r.terugkerend + r.eenmalig > 0).sort((a, b) => (b.terugkerend + b.eenmalig) - (a.terugkerend + a.eenmalig))
  const totaal = rijen.reduce((t, r) => t + r.terugkerend + r.eenmalig, 0)

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Tegel titel="Vaste kosten per maand" periode={maandKort(lopend)} cijfer={e0(vastNu)} sub="abonnementen, huur, software, verzekering …" />
        <Tegel titel="Budget vennoten" periode={maandKort(lopend)} cijfer={e0(budgetNu)} sub={lopend < data.vandaag.slice(0, 7) ? 'wat uitgegeven werd' : 'het hele budget van de maand'} />
        <Tegel titel="Lonen vennoten per maand" periode={maandKort(lopend)} cijfer={e0(m.loonkost)} sub="wat de nettolonen de BV kosten" />
        <Tegel titel="Wat een maand kost" periode={maandKort(lopend)} cijfer={e0(maandTotaal)} sub="vaste kosten + budget vennoten + lonen" />
        <Tegel titel={c.maand ? 'Kosten in de maand' : 'Kosten in het boekjaar'} periode={c.maand ? maandKort(c.maand) : String(plan.jaar)} cijfer={e0(totaal)} sub="met de lonen, klik voor de opbouw" onClick={() => setOpen((x) => !x)} actief={open} />
      </div>
      {(open || c.maand) && <OpbouwPaneel soort="kosten" c={c} sluit={c.maand ? undefined : () => setOpen(false)} />}

      <Kaart titel={`Kosten per soort, ${periodeNaam(c)}`} sub="Terugkerend en eenmalig, excl. btw">
        {rijen.length === 0 ? <p className="text-sm text-gray-500">Nog geen kosten in deze periode.</p> : (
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

      <Kaart titel="Vaste en eenmalige kosten" sub="De kosten uit het grootboek en wat je zelf toevoegt; dezelfde lijst als Financiën → Kosten. De lonen van de vennoten zet je bij Lonen, hun budget komt uit Uitgaven vennoten."
        rechts={<CostForm />}>
        <CostTable costs={data.costs as unknown as Cost[]} year={Number(lopend.slice(0, 4))} door={data.door} />
      </Kaart>
    </div>
  )
}
