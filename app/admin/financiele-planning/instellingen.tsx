'use client'

import { GetalInvoer } from '@/components/ui/getal-invoer'
import { VENNOTEN, type PlanInstellingen } from '@/lib/financieel/planning/model'
import { Kaart } from './gedeeld'

const INP = 'w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/15'
const LBL = 'block text-xs font-medium text-gray-600 mb-1'

export function Instellingen({ inst, setInst }: { inst: PlanInstellingen; setInst: (i: PlanInstellingen) => void }) {
  const vZet = (k: (typeof VENNOTEN)[number]['key'], veld: 'gemeente_pct' | 'aandeel_pct', v: number) =>
    setInst({ ...inst, vennoten: { ...inst.vennoten, [k]: { ...inst.vennoten[k], [veld]: v } } })
  const aandelen = VENNOTEN.reduce((t, v) => t + inst.vennoten[v.key].aandeel_pct, 0)
  return (
    <div className="grid lg:grid-cols-2 gap-4">
      <Kaart titel="Doelen">
        <div className="grid sm:grid-cols-2 gap-3">
          <div><label className={LBL}>Winst per maand na kosten en lonen</label><GetalInvoer className={INP} waarde={inst.doel_winst_maand} min={0} onWaarde={(n) => setInst({ ...inst, doel_winst_maand: n })} /></div>
          <div><label className={LBL}>Netto per vennoot per maand (doel)</label><GetalInvoer className={INP} waarde={inst.doel_netto_vennoot} min={0} onWaarde={(n) => setInst({ ...inst, doel_netto_vennoot: n })} /></div>
        </div>
      </Kaart>

      <Kaart titel="Sociaal verzekeringsfonds en VVPR-bis">
        <div className="grid sm:grid-cols-2 gap-3">
          <div><label className={LBL}>Beheerskost van het fonds (%)</label><GetalInvoer className={INP} waarde={Math.round(inst.beheerskost_pct * 10000) / 100} min={0} max={10} onWaarde={(n) => setInst({ ...inst, beheerskost_pct: n / 100 })} />
            <p className="text-[11px] text-gray-500 mt-1">Xerius 3,05%, Liantis 3,95%.</p></div>
          <div><span className={LBL}>Aandelen tegen inbreng in geld?</span>
            <div className="flex gap-1.5 flex-wrap">
              {([[true, 'Ja'], [false, 'Nee'], [null, 'Weet niet']] as const).map(([w, l]) => (
                <button key={l} type="button" onClick={() => setInst({ ...inst, vvpr_bis: w })} aria-pressed={inst.vvpr_bis === w}
                  className={`rounded-full border px-3 py-1.5 text-xs font-medium ${inst.vvpr_bis === w ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-200 hover:border-gray-400'}`}>{l}</button>
              ))}
            </div>
            <p className="text-[11px] text-gray-500 mt-1">VVPR-bis kan enkel dan. Vraag het na bij de boekhouder.</p></div>
        </div>
      </Kaart>

      <Kaart titel="Per vennoot" sub="Gemeentebelasting van de woonplaats (Hasselt 7%) en het deel van de aandelen voor het dividend">
        <div className="space-y-2">
          {VENNOTEN.map((v) => (
            <div key={v.key} className="grid grid-cols-[80px_1fr_1fr] gap-2 items-end">
              <div className="text-sm font-medium pb-2">{v.naam}</div>
              <div><label className="block text-[11px] text-gray-500 mb-0.5">Gemeentebelasting (%)</label><GetalInvoer className={INP} waarde={Math.round(inst.vennoten[v.key].gemeente_pct * 1000) / 10} min={0} max={12} onWaarde={(n) => vZet(v.key, 'gemeente_pct', n / 100)} /></div>
              <div><label className="block text-[11px] text-gray-500 mb-0.5">Aandelen (%)</label><GetalInvoer className={INP} waarde={Math.round(inst.vennoten[v.key].aandeel_pct * 10000) / 100} min={0} max={100} onWaarde={(n) => vZet(v.key, 'aandeel_pct', n / 100)} /></div>
            </div>
          ))}
          {Math.abs(aandelen - 1) > 0.005 && <p className="text-xs text-amber-800">De aandelen tellen op tot {Math.round(aandelen * 1000) / 10}%, niet 100%.</p>}
        </div>
      </Kaart>
    </div>
  )
}
