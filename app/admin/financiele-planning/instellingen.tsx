'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import { GetalInvoer } from '@/components/ui/getal-invoer'
import { VENNOTEN, type PlanInstellingen } from '@/lib/financieel/planning/model'
import type { PlanBasis } from '@/lib/financieel/planning/server'
import { Info, Kaart, datumLang } from './gedeeld'

const INP = 'w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/15'
const LBL = 'block text-xs font-medium text-gray-600 mb-1'

export function Instellingen({ inst, setInst, data }: { inst: PlanInstellingen; setInst: (i: PlanInstellingen) => void; data: PlanBasis }) {
  const vZet = (k: (typeof VENNOTEN)[number]['key'], veld: 'gemeente_pct' | 'aandeel_pct', v: number) =>
    setInst({ ...inst, vennoten: { ...inst.vennoten, [k]: { ...inst.vennoten[k], [veld]: v } } })
  const aandelen = VENNOTEN.reduce((t, v) => t + inst.vennoten[v.key].aandeel_pct, 0)
  return (
    <div className="grid lg:grid-cols-2 gap-4">
      <Boekjaar key={`${data.boekjaren[0]?.start}|${data.boekjaren[0]?.einde}`} data={data} />

      <Kaart titel="Doelen">
        <div className="grid sm:grid-cols-2 gap-3">
          <div><label className={LBL}>Winst in boekjaar {data.jaar} (vóór vennootschapsbelasting)</label><GetalInvoer className={INP} waarde={inst.doel_winst_jaar[String(data.jaar)] ?? null} min={0} onWaarde={(n) => setInst({ ...inst, doel_winst_jaar: { ...inst.doel_winst_jaar, [String(data.jaar)]: n } })} />
            <p className="text-[11px] text-gray-500 mt-1">{(inst.doel_winst_jaar[String(data.jaar)] ?? 0) > 0 ? `= € ${Math.round((inst.doel_winst_jaar[String(data.jaar)] ?? 0) / Math.max(1, data.boekjaar.maanden.length)).toLocaleString('nl-BE')} per maand.` : 'Leeg: het doel per maand hieronder × het aantal maanden.'}</p></div>
          <div><label className={LBL}>Winst per maand (boekjaar zonder eigen doel)</label><GetalInvoer className={INP} waarde={inst.doel_winst_maand} min={0} onWaarde={(n) => setInst({ ...inst, doel_winst_maand: n })} /></div>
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
            <p className="text-[11px] text-gray-500 mt-1">VVPR-bis kan enkel dan.</p></div>
          <div className="sm:col-span-2"><label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" checked={inst.vbijdrage_vrij} onChange={(e) => setInst({ ...inst, vbijdrage_vrij: e.target.checked })} />
            <span className="inline-flex items-center gap-1.5 flex-wrap">Vrijstelling vennootschapsbijdrage (eerste drie jaar) bevestigd door het fonds<Info><p>Zolang dit uit staat, telt de vennootschapsbijdrage als kost.</p></Info></span>
          </label></div>
        </div>
      </Kaart>

      <Kaart titel="Per vennoot" info={<p>Gemeentebelasting van de woonplaats (Hasselt 7%) en het deel van de aandelen voor het dividend.</p>}>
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

/**
 * Het boekjaar staat in Boekhouding & Fiscaal (één plek): wat je hier bewaart,
 * zet daar het boekjaar en de fiscale deadlines volgen mee.
 */
function Boekjaar({ data }: { data: PlanBasis }) {
  const router = useRouter()
  const eerste = data.boekjaren[0]
  const [start, setStart] = useState(eerste?.start ?? '')
  const [einde, setEinde] = useState(eerste?.einde ?? '')
  const [bezig, setBezig] = useState(false)
  const gewijzigd = start !== eerste?.start || einde !== eerste?.einde
  const bewaar = async () => {
    if (!start || !einde || start >= einde) { toast.error('Kies een begin vóór het einde.'); return }
    setBezig(true)
    try {
      const r = await fetch('/api/admin/financiele-planning', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actie: 'boekjaar', eerste_start: start, eerste_einde: einde, einde: einde.slice(5), gezien: { eerste_start: eerste?.start, eerste_einde: eerste?.einde } }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Bewaren mislukt')
      toast.success('Boekjaar bewaard. Ook de fiscale taken volgen het nieuwe boekjaar.')
      router.push(`/admin/financiele-planning?tab=instellingen`); router.refresh()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren mislukt') } finally { setBezig(false) }
  }
  return (
    <Kaart titel="Boekjaar" info={<>
      <p>Het boekjaar heet naar het jaar waarin het afsluit. Alles telt vanaf de eerste dag van het boekjaar. Elk volgend boekjaar loopt twaalf maanden verder.</p>
      <p>Zelfde instelling als in <Link href="/admin/fiscaal?tab=instellingen">Boekhouding & Fiscaal</Link>: de fiscale taken volgen mee.</p>
    </>}>
      <div className="grid sm:grid-cols-2 gap-3">
        <div><label className={LBL}>Eerste boekjaar begint op</label><input type="date" className={INP} value={start} onChange={(e) => setStart(e.target.value)} /></div>
        <div><label className={LBL}>Eerste boekjaar sluit af op</label><input type="date" className={INP} value={einde} onChange={(e) => setEinde(e.target.value)} /></div>
      </div>
      <ul className="mt-3 space-y-1 text-sm">
        {data.boekjaren.slice(0, 4).map((b) => (
          <li key={b.label} className="flex justify-between gap-3"><span className="font-medium">Boekjaar {b.label}{b.nr === 1 ? ' (eerste)' : ''}</span><span className="text-gray-600 tabular-nums">{datumLang(b.start)} tot {datumLang(b.einde)}</span></li>
        ))}
      </ul>
      <div className="mt-3 flex items-center gap-3 flex-wrap">
        <button type="button" onClick={bewaar} disabled={!gewijzigd || bezig} className="btn-primary text-sm disabled:opacity-40">{bezig && <Loader2 className="h-4 w-4 animate-spin" />}Boekjaar bewaren</button>
      </div>
    </Kaart>
  )
}
