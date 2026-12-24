'use client'

import { useMemo, useState } from 'react'
import { Plus, Trash2, Calculator } from 'lucide-react'
import { GetalInvoer } from '@/components/ui/getal-invoer'
import { PersoonFoto } from '@/components/admin/persoon-foto'
import { brutoVoorNetto, type FiscaleParams, type LoonUitkomst } from '@/lib/financieel/planning/belgie'
import { VENNOTEN, nettoIn, type PlanInstellingen, type VennootKey } from '@/lib/financieel/planning/model'
import { Kaart, Rij, e0, e2, maandLabel, maandKort } from './gedeeld'
import { OpbouwPaneel, type Ctx } from './opbouw'

const INP = 'w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/15'

export function Lonen({ c, setInst }: { c: Ctx; setInst: (i: PlanInstellingen) => void }) {
  const { inst, p } = c
  return (
    <div className="space-y-5">
      <Rekenmachine p={p} gemeente={inst.vennoten.bram.gemeente_pct} beheer={inst.beheerskost_pct} standaard={inst.doel_netto_vennoot} />
      <div className="grid lg:grid-cols-3 gap-4">
        {VENNOTEN.map((v) => (
          <VennootKaart key={v.key} k={v.key} naam={v.naam} c={c} setInst={setInst} />
        ))}
      </div>
      <OpbouwPaneel soort="lonen" c={c} />
      <p className="text-[11px] text-gray-500">
        Vennoten zijn bedrijfsleider: geen werkgeversbijdrage, wel sociale bijdragen als zelfstandige en personenbelasting.
        Netto = wat op je privérekening overblijft na beide. Werknemers en studenten zet je bij Kosten (categorie Lonen).
      </p>
    </div>
  )
}

/** Typ een netto per maand en zie meteen wat het de BV kost. */
function Rekenmachine({ p, gemeente, beheer, standaard }: { p: FiscaleParams; gemeente: number; beheer: number; standaard: number }) {
  const [netto, setNetto] = useState<number>(standaard || 1000)
  const l = useMemo(() => brutoVoorNetto(netto * 12, p, { gemeentePct: gemeente, beheerskostPct: beheer }), [netto, p, gemeente, beheer])
  return (
    <Kaart titel="Netto naar bruto" sub={`Wat kost een nettoloon de BV? Inkomstenjaar ${p.jaar}, gemeentebelasting ${Math.round(gemeente * 1000) / 10}%.`}>
      <div className="grid md:grid-cols-[260px_1fr] gap-5 items-start">
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1 inline-flex items-center gap-1"><Calculator className="h-3.5 w-3.5" />Netto per maand</label>
          <GetalInvoer className={`${INP} text-lg font-semibold`} waarde={netto} min={0} onWaarde={setNetto} />
          <div className="flex flex-wrap gap-1.5 mt-2">
            {[1000, 1500, 2000, 2500, 3000].map((n) => (
              <button key={n} type="button" onClick={() => setNetto(n)} className={`rounded-full border px-2.5 py-1 text-xs font-medium ${netto === n ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-200 hover:border-gray-400'}`}>{e0(n)}</button>
            ))}
          </div>
        </div>
        <Opbouw l={l} />
      </div>
    </Kaart>
  )
}

export function Opbouw({ l }: { l: LoonUitkomst }) {
  return (
    <div>
      <div className="flex items-baseline gap-2 flex-wrap">
        <span className="text-3xl font-bold tabular-nums">{e0(l.brutoMaand)}</span>
        <span className="text-sm text-gray-500">bruto per maand = de kost voor de BV</span>
      </div>
      <div className="mt-3 max-w-md">
        <Rij label="Bruto bezoldiging per jaar" bedrag={e2(l.bruto)} />
        <Rij label="Sociale bijdragen" sub={`${e2(l.sociaal.perKwartaal)} per kwartaal, beheerskost fonds inbegrepen${l.sociaal.minimum ? ' (minimumbijdrage)' : ''}`} bedrag={e2(l.sociaal.totaal)} min />
        <Rij label="Personenbelasting" sub={`federaal ${e2(l.pb.federaal)} + gemeente ${e2(l.pb.gemeente)}; forfaitaire beroepskosten ${e2(l.beroepskosten)}`} bedrag={e2(l.pb.totaal)} min />
        <Rij label="Netto per jaar" bedrag={e2(l.netto)} sterk />
        <Rij label="Netto per maand" bedrag={e2(l.nettoMaand)} />
      </div>
    </div>
  )
}

function VennootKaart({ k, naam, c, setInst }: { k: VennootKey; naam: string; c: Ctx; setInst: (i: PlanInstellingen) => void }) {
  const { plan, inst } = c
  const v = inst.vennoten[k]
  const jaar = plan.vennoten.find((x) => x.key === k)!
  const zet = (lonen: typeof v.lonen) => setInst({ ...inst, vennoten: { ...inst.vennoten, [k]: { ...v, lonen } } })
  const laatste = plan.maanden[plan.maanden.length - 1]?.maand ?? `${plan.jaar}-12`
  const huidig = nettoIn(v.lonen, laatste)
  const inMaand = c.maand ? plan.maanden.find((m) => m.maand === c.maand)?.lonen.find((l) => l.key === k) : null
  return (
    <section className="card-base">
      <div className="flex items-center gap-2.5 mb-3">
        <PersoonFoto naam={naam} maat={36} />
        <div className="min-w-0">
          <div className="font-semibold">{naam}</div>
          <div className="text-xs text-gray-500">{huidig ? `${e0(huidig)} netto per maand in ${maandKort(laatste)}` : 'Nog geen loon'}</div>
        </div>
      </div>
      <div className="space-y-2">
        {v.lonen.map((l, i) => (
          <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2 items-end">
            <div><label className="block text-[11px] text-gray-500 mb-0.5">Vanaf</label>
              <input type="month" className={INP} value={l.vanaf} onChange={(e) => zet(v.lonen.map((x, j) => (j === i ? { ...x, vanaf: e.target.value } : x)))} /></div>
            <div><label className="block text-[11px] text-gray-500 mb-0.5">Netto per maand</label>
              <GetalInvoer className={INP} waarde={l.netto} min={0} onWaarde={(n) => zet(v.lonen.map((x, j) => (j === i ? { ...x, netto: n } : x)))} /></div>
            <button type="button" onClick={() => zet(v.lonen.filter((_, j) => j !== i))} className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-red-600 hover:bg-red-50" aria-label="Weghalen"><Trash2 className="h-4 w-4" /></button>
          </div>
        ))}
        <button type="button" onClick={() => {
          const laatste = v.lonen[v.lonen.length - 1]
          const vanaf = laatste ? volgendeMaand(laatste.vanaf) : plan.maanden[0]?.maand ?? `${plan.jaar}-01`
          zet([...v.lonen, { vanaf, netto: laatste?.netto ?? 1000 }])
        }} className="btn-secondary text-xs"><Plus className="h-3.5 w-3.5" />Ander loon vanaf een maand</button>
      </div>
      {inMaand && (
        <div className="mt-4 border-t border-gray-100 pt-3">
          <div className="text-[11px] font-medium text-gray-500 mb-1">In {maandLabel(c.maand!)}</div>
          <Rij label="Netto" bedrag={e0(inMaand.netto)} />
          <Rij label="Kost voor de BV (bruto)" bedrag={e0(inMaand.kost)} sterk />
        </div>
      )}
      <div className="mt-4 border-t border-gray-100 pt-3">
        <div className="text-[11px] font-medium text-gray-500 mb-1">In boekjaar {plan.jaar}</div>
        <Rij label="Kost voor de BV" bedrag={e0(jaar.brutoJaar)} />
        <Rij label="Sociale bijdragen" sub={`${e0(jaar.loon.sociaal.perKwartaal)} per kwartaal`} bedrag={e0(jaar.loon.sociaal.totaal)} min />
        <Rij label="Personenbelasting" bedrag={e0(jaar.loon.pb.totaal)} min />
        <Rij label="Netto privé" bedrag={e0(jaar.loon.netto)} sterk />
      </div>
      {v.lonen.length > 0 && <p className="text-[11px] text-gray-400 mt-2">{v.lonen.map((l) => `${maandLabel(l.vanaf)}: ${e0(l.netto)}`).join(' · ')}</p>}
    </section>
  )
}

const volgendeMaand = (m: string) => {
  let [j, mm] = m.split('-').map(Number)
  mm += 1; if (mm > 12) { mm = 1; j += 1 }
  return `${j}-${String(mm).padStart(2, '0')}`
}
