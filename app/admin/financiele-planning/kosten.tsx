'use client'

import { useState } from 'react'
import { CostForm } from '@/app/admin/revenue/cost-form'
import { CostTable, type Cost } from '@/app/admin/revenue/cost-table'
import { kostenPosten, perCategorie, lijktVennootLoon } from '@/lib/financieel/planning/detail'
import { VENNOTEN } from '@/lib/financieel/planning/model'
import { AlertTriangle } from 'lucide-react'
import { Info, Kaart, Legende, Spark, Tegel, e0, pct, maandKort } from './gedeeld'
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
  const eersteLoon = m.loonkost ? null : plan.maanden.find((x) => x.maand > m.maand && x.loonkost > 0)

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
    { label: 'Lonen vennoten (tabblad Lonen)', terugkerend: loonkost, eenmalig: 0 },
  ].filter((r) => r.terugkerend + r.eenmalig > 0).sort((a, b) => (b.terugkerend + b.eenmalig) - (a.terugkerend + a.eenmalig))
  const totaal = rijen.reduce((t, r) => t + r.terugkerend + r.eenmalig, 0)

  return (
    <div className="space-y-5">
      <DubbelLoon c={c} />
      <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
        <Tegel titel="Vaste kosten" periode={maandKort(lopend)} cijfer={e0(vastNu)} voet="per maand"
          info={<p>Wat elke maand terugkomt: abonnementen, huur, software, verzekering … Een kost per kwartaal of per jaar wordt over de maanden verdeeld.</p>}
          spark={<Spark waarden={plan.maanden.map((x) => x.vasteKosten + x.andereKosten)} later={plan.maanden.map((x) => !x.voorbij)} />} />
        <Tegel titel="Budget vennoten" periode={maandKort(lopend)} cijfer={e0(budgetNu)} voet={lopend < data.vandaag.slice(0, 7) ? 'uitgegeven' : 'hele budget'}
          info={<p>Uit Uitgaven vennoten. Een maand die voorbij is telt wat uitgegeven werd; deze maand en later telt het hele budget.</p>}
          spark={<Spark waarden={plan.maanden.map((x) => x.budgetVennoten ?? 0)} later={plan.maanden.map((x) => !x.voorbij)} />} />
        <Tegel titel="Lonen vennoten" periode={maandKort(lopend)} cijfer={e0(m.loonkost)} voet={eersteLoon ? `vanaf ${maandKort(eersteLoon.maand)}: ${e0(eersteLoon.loonkost)}` : 'per maand'}
          info={<p>Wat de nettolonen de BV kosten (bruto). Aanpassen bij Lonen.</p>}
          spark={<Spark waarden={plan.maanden.map((x) => x.loonkost)} later={plan.maanden.map((x) => !x.voorbij)} />} />
        <Tegel titel="Wat een maand kost" periode={maandKort(lopend)} cijfer={e0(maandTotaal)} voet="alles samen"
          info={<p>Vaste kosten + budget vennoten + lonen in {maandKort(lopend)}.</p>} />
        <Tegel titel={c.maand ? 'Kosten in de maand' : 'Kosten in het boekjaar'} periode={c.maand ? maandKort(c.maand) : String(plan.jaar)} cijfer={e0(totaal)} voet="met de lonen"
          info={<p>Alle kosten van {periodeNaam(c)}, met het budget en de lonen van de vennoten. Klik voor de opbouw.</p>}
          onClick={() => setOpen((x) => !x)} actief={open} />
      </div>
      {(open || c.maand) && <OpbouwPaneel soort="kosten" c={c} sluit={c.maand ? undefined : () => setOpen(false)} />}

      <Kaart titel="Kosten per soort" sub={periodeNaam(c)} info={<p>Terugkerend (donker) en eenmalig (grijs), excl. btw.</p>}>
        {rijen.length === 0 ? <p className="text-sm text-gray-500">Nog geen kosten in deze periode.</p> : (
          <div className="space-y-2.5">
            {rijen.map((r) => {
              const v = r.terugkerend + r.eenmalig
              return (
                <div key={r.label}>
                  <div className="flex justify-between gap-3 text-sm mb-1"><span className="min-w-0 truncate">{r.label}</span><span className="tabular-nums whitespace-nowrap"><b>{e0(v)}</b> <span className="text-gray-400 text-xs">{pct(v / totaal)}</span></span></div>
                  <div className="h-2.5 rounded-full bg-gray-100 overflow-hidden flex gap-[2px]">
                    <div className="h-full bg-gray-900" style={{ width: `${(r.terugkerend / totaal) * 100}%` }} title={`terugkerend ${e0(r.terugkerend)}`} />
                    <div className="h-full bg-gray-400" style={{ width: `${(r.eenmalig / totaal) * 100}%` }} title={`eenmalig ${e0(r.eenmalig)}`} />
                  </div>
                </div>
              )
            })}
            <div className="pt-1"><Legende items={[{ label: 'Terugkerend', klasse: 'bg-gray-900' }, { label: 'Eenmalig', klasse: 'bg-gray-400' }]} /></div>
          </div>
        )}
      </Kaart>

      <div id="jullie-kosten" className="scroll-mt-24" />
      <Kaart titel="Jullie kosten" info={<p>Jullie ramingen; dezelfde lijst als Financiën → Kosten. De lonen van de vennoten zet je bij Lonen, hun budget komt uit Uitgaven vennoten.</p>}
        rechts={<CostForm zonderVideo />}>
        <CostTable costs={data.costs as unknown as Cost[]} year={Number(lopend.slice(0, 4))} door={data.door} />
      </Kaart>
    </div>
  )
}

/**
 * Staat het loon van de vennoten ook als kost bij Kosten (bv. "Bezoldigingen")
 * terwijl het tabblad Lonen het al rekent? Dan telt het twee keer: dat zeggen we
 * luid. De app haalt zelf niets weg; jullie kiezen welke blijft.
 */
export function DubbelLoon({ c }: { c: Ctx }) {
  const namen = VENNOTEN.map((v) => v.naam)
  const posten = kostenPosten(c.data.costs.filter((x) => lijktVennootLoon(x as unknown as { name: string | null; category: string | null; notes?: string | null }, namen)), c.data.boekjaar.maanden)
  const loonMaand = Math.max(0, ...c.plan.maanden.map((m) => m.loonkost))
  if (!posten.length || !(loonMaand > 0)) return null
  const namenKost = posten.map((x) => `„${x.naam}”`).join(' en ')
  const perMaand = posten.reduce((t, x) => t + x.perMaand, 0)
  return (
    <section className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="font-semibold flex items-center gap-1.5 flex-wrap">Lonen tellen twee keer
            <Info titel="Lonen tellen twee keer">
              <p>{namenKost} bij Kosten ({e0(perMaand)} per maand) lijkt het loon van de vennoten. Dat rekent de planning ook al bij Lonen ({e0(loonMaand)} per maand voor de BV, met de sociale bijdragen en de belasting erbij).</p>
              <p>Hou er één: haal de kost weg in de lijst bij Kosten, of zet de lonen bij Lonen op € 0. Lonen van werknemers en studenten horen wel bij Kosten.</p>
            </Info>
          </div>
          <div className="mt-0.5">{namenKost} ({e0(perMaand)} per maand) en Lonen ({e0(loonMaand)} per maand). Hou er één.</div>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={() => { c.kiesTab('kosten'); setTimeout(() => document.getElementById('jullie-kosten')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50) }} className="rounded-full bg-amber-900 text-white px-3 py-1 text-xs font-semibold">Naar de kost</button>
            <button type="button" onClick={() => c.kiesTab('lonen')} className="rounded-full border border-amber-400 px-3 py-1 text-xs font-semibold">Naar Lonen</button>
          </div>
        </div>
      </div>
    </section>
  )
}
