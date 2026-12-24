'use client'

import { useState } from 'react'
import { Plus, Check } from 'lucide-react'
import { CostForm, CostDialog, type KostVoorstel } from '@/app/admin/revenue/cost-form'
import { KOST_SUGGESTIES, alToegevoegd, type KostSuggestie } from '@/lib/financieel/planning/kost-suggesties'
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

      <Suggesties c={c} />

      <Kaart titel="Vaste en eenmalige kosten" sub="Jullie ramingen; dezelfde lijst als Financiën → Kosten. De lonen van de vennoten zet je bij Lonen, hun budget komt uit Uitgaven vennoten."
        rechts={<CostForm zonderVideo />}>
        <CostTable costs={data.costs as unknown as Cost[]} year={Number(lopend.slice(0, 4))} door={data.door} />
      </Kaart>
    </div>
  )
}

const FREQ_TEKST: Record<KostSuggestie['freq'], string> = { monthly: 'per maand', quarterly: 'per kwartaal', annual: 'per jaar' }

/** Kosten die een BV meestal heeft, met een raming. Toevoegen opent het gewone formulier, ingevuld. */
function Suggesties({ c }: { c: Ctx }) {
  const [voorstel, setVoorstel] = useState<KostVoorstel | null>(null)
  const kosten = c.data.costs as unknown as { name?: string | null; category?: string | null }[]
  const start = c.data.boekjaar.start
  const open = (s: KostSuggestie) => setVoorstel({
    name: s.naam, category: s.categorie, type: s.type, amount_excl: s.bedrag, vat_pct: s.btw, billing_frequency: s.freq,
    start_date: start, cost_date: c.data.vandaag, notes: s.uitleg,
  })
  const nogNiet = KOST_SUGGESTIES.filter((s) => !alToegevoegd(s, kosten)).length
  return (
    <Kaart titel="Kosten van een BV" sub={`Wat een vennootschap meestal heeft, met een raming aan de ruime kant (excl. btw). Toevoegen opent het formulier al ingevuld, vanaf het begin van het boekjaar; pas aan wat niet klopt.${nogNiet ? ` Nog ${nogNiet} niet toegevoegd.` : ''}`}>
      <div className="divide-y divide-gray-100">
        {KOST_SUGGESTIES.map((s) => {
          const er = alToegevoegd(s, kosten)
          return (
            <div key={s.key} className="py-2.5 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-medium">{s.naam}</div>
                <div className="text-xs text-gray-500 mt-0.5">{s.uitleg}</div>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <span className="text-sm tabular-nums text-right whitespace-nowrap">{s.bedrag !== null ? <><b>{e0(s.bedrag)}</b> <span className="text-xs text-gray-500">{s.type === 'one_time' ? 'eenmalig' : FREQ_TEKST[s.freq]}</span></> : <span className="text-xs text-gray-500">zelf invullen</span>}</span>
                {er
                  ? <span className="inline-flex items-center gap-1 text-xs text-green-700 w-24 justify-end"><Check className="h-3.5 w-3.5" />Staat erbij</span>
                  : <button type="button" onClick={() => open(s)} className="btn-secondary !py-1.5 !px-3 text-xs w-24 justify-center"><Plus className="h-3.5 w-3.5" />Toevoegen</button>}
              </div>
            </div>
          )
        })}
      </div>
      <p className="text-[11px] text-gray-500 mt-3">De vennootschapsbelasting is geen kost die je toevoegt: de planning rekent ze zelf (zie Belastingen en de winst na belasting op het Overzicht). Bronnen voor de ramingen: Bobex en Billy (boekhouder), tarieven 2026 van de Nationale Bank (neerlegging), Bobex en HelloSafe (verzekering).</p>
      {voorstel && <CostDialog voorstel={voorstel} zonderVideo onClose={() => setVoorstel(null)} />}
    </Kaart>
  )
}
