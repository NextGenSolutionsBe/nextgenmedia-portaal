'use client'

import { useMemo, useState } from 'react'
import { Lightbulb, Sparkles, Calculator } from 'lucide-react'
import { GetalInvoer } from '@/components/ui/getal-invoer'
import { PersoonFoto } from '@/components/admin/persoon-foto'
import { ROUTE_LABEL, uitkeren, type UitkeerRoute } from '@/lib/financieel/planning/belgie'
import { VENNOTEN, simuleer, besteSimulatie, type Advies as AdviesData, type SimRoute, type SimUitkomst, type VennootKey } from '@/lib/financieel/planning/model'
import { Kaart, Rij, e0, pct } from './gedeeld'
import { vvprVanafLabel, type Ctx } from './opbouw'

const INP = 'w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/15'

export function Advies({ adv, c }: { adv: AdviesData; c: Ctx }) {
  const { plan, inst } = c
  const vanaf = vvprVanafLabel(c)
  const routes: UitkeerRoute[] = ['liquidatiereserve', 'vvpr_bis', 'dividend']
  const venbPct = plan.venb.kmo.kmo ? c.pVenb.venb.kmo_pct : c.pVenb.venb.normaal_pct
  const balken = [
    { label: 'Als extra loon', v: adv.perEuro.loon },
    ...routes.map((r) => ({ label: ROUTE_LABEL[r], v: adv.perEuro[r] })),
    ...(plan.uitkeren.vvpr_bis.later && inst.vvpr_bis !== false
      ? [{ label: `VVPR-bis vanaf boekjaar ${vanaf}`, v: uitkeren(1 - venbPct, 'vvpr_bis', c.p, { vvprNaInbreng: 99 }).netto }]
      : []),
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

      <Rekenmodule c={c} beginRoute={adv.besteRoute} />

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

      <Kaart titel="Scenario's: meer loon of meer dividend" sub={`Met de winst vóór lonen van boekjaar ${plan.jaar} (${e0(plan.winst + plan.loonkost)}): elk nettoloon voor de drie vennoten, de rest na belasting uitgekeerd`}>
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
        <p className="text-[11px] text-gray-500 mt-2">Privé = netto loon over het jaar plus een derde van de winst na belasting, uitgekeerd als {ROUTE_LABEL[adv.besteRoute].toLowerCase()} (tarief van dit boekjaar). Wie liever spaart in de BV, laat de winst staan: dan betaal je enkel de vennootschapsbelasting tot je uitkeert.</p>
      </Kaart>

      <p className="text-[11px] text-gray-500">Een berekening op de cijfers in de app en de Belgische regels, geen fiscaal advies. Leg een beslissing over loon en dividend altijd eerst voor aan de boekhouder.</p>
    </div>
  )
}

const ROUTES_SIM: { key: SimRoute; label: string }[] = [
  { key: 'dividend', label: 'Gewoon dividend' },
  { key: 'vvpr_bis', label: 'VVPR-bis' },
  { key: 'liquidatiereserve', label: 'Liquidatiereserve' },
  { key: 'sparen', label: 'In de BV laten' },
]

/**
 * Spelen met winst, loon en de manier van uitkeren. Bovenaan stelt de app voor
 * wat het meest privé oplevert; alles rekent meteen opnieuw, niets wordt bewaard.
 */
function Rekenmodule({ c, beginRoute }: { c: Ctx; beginRoute: UitkeerRoute }) {
  const { plan, inst, data } = c
  const [omzet, setOmzet] = useState(Math.round(plan.omzet))
  const [winst, setWinst] = useState(Math.round(Math.max(0, plan.winst + plan.loonkost)))
  const [netto, setNetto] = useState(plan.vennoten[0]?.nettoMaandNu || 1000)
  const [route, setRoute] = useState<SimRoute>(beginRoute)
  const [bjNr, setBjNr] = useState(data.boekjaarNr)
  const [metLoon, setMetLoon] = useState<VennootKey[]>(VENNOTEN.map((v) => v.key))

  const basis = { winstVoorLonen: winst, boekjaarNr: bjNr, vvprNaInbreng: Math.max(0, bjNr - 1), metLoon }
  const routesVoor: UitkeerRoute[] = inst.vvpr_bis === false ? ['dividend', 'liquidatiereserve'] : ['dividend', 'vvpr_bis', 'liquidatiereserve']
  const keuze = useMemo(() => simuleer({ ...basis, nettoMaand: netto, route }, inst, c.p, c.pVenb), [winst, bjNr, netto, route, metLoon, inst, c.p, c.pVenb]) // eslint-disable-line react-hooks/exhaustive-deps
  const beste = useMemo(() => besteSimulatie(basis, routesVoor, inst, c.p, c.pVenb), [winst, bjNr, metLoon, inst, c.p, c.pVenb]) // eslint-disable-line react-hooks/exhaustive-deps
  const vergelijk = useMemo(() => ROUTES_SIM.filter((r) => r.key !== 'vvpr_bis' || inst.vvpr_bis !== false).map((r) => ({ ...r, u: simuleer({ ...basis, nettoMaand: netto, route: r.key }, inst, c.p, c.pVenb) })), [winst, bjNr, netto, metLoon, inst, c.p, c.pVenb]) // eslint-disable-line react-hooks/exhaustive-deps

  const maxNetto = useMemo(() => {
    let hoogste = 0
    for (let n = 0; n <= 20_000; n += 100) { if (simuleer({ ...basis, nettoMaand: n, route: 'sparen' }, inst, c.p, c.pVenb).haalbaar) hoogste = n; else break }
    return Math.max(hoogste, 500)
  }, [winst, bjNr, metLoon, inst, c.p, c.pVenb]) // eslint-disable-line react-hooks/exhaustive-deps

  const bj = data.boekjaren.find((b) => b.nr === bjNr)
  const verschil = beste ? beste.prive - keuze.prive : 0
  const mensen = metLoon.length || 1
  return (
    <section className="card-base">
      <div className="flex items-start gap-2.5 mb-4">
        <span className="icoon-chip"><Calculator className="h-4 w-4" /></span>
        <div className="min-w-0">
          <h2 className="font-semibold">Rekenmodule: loon of winst uitkeren?</h2>
          <p className="text-xs text-gray-500 mt-0.5">Vul in wat jullie verwachten. Alles rekent meteen opnieuw; er wordt niets bewaard.</p>
        </div>
      </div>

      <div className="grid lg:grid-cols-[minmax(0,340px)_1fr] gap-5">
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <div><label className="block text-xs font-medium text-gray-600 mb-1">Omzet per jaar</label><GetalInvoer className={INP} waarde={omzet} min={0} onWaarde={(n) => { setOmzet(n) }} /></div>
            <div><label className="block text-xs font-medium text-gray-600 mb-1">Winst vóór lonen</label><GetalInvoer className={INP} waarde={winst} min={0} onWaarde={setWinst} /></div>
          </div>
          <p className="text-[11px] text-gray-500 -mt-1">Winst vóór lonen = omzet min alle kosten, zonder de lonen van de vennoten{omzet > 0 ? ` (dus ${e0(Math.max(0, omzet - winst))} kosten)` : ''}.</p>

          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Netto loon per maand, per vennoot</label>
            <GetalInvoer className={`${INP} text-lg font-semibold`} waarde={netto} min={0} onWaarde={setNetto} />
            <input type="range" min={0} max={maxNetto} step={50} value={Math.min(netto, maxNetto)} onChange={(e) => setNetto(Number(e.target.value))} className="w-full mt-2 accent-gray-900" aria-label="Netto loon per maand" />
            <div className="flex flex-wrap gap-1.5 mt-1">
              {[0, 1000, 1500, 2000, 2500, 3000].map((n) => (
                <button key={n} type="button" onClick={() => setNetto(n)} className={`rounded-full border px-2.5 py-1 text-xs font-medium ${netto === n ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-200 hover:border-gray-400'}`}>{e0(n)}</button>
              ))}
            </div>
          </div>

          <div>
            <span className="block text-xs font-medium text-gray-600 mb-1">Wie krijgt loon?</span>
            <div className="flex flex-wrap gap-1.5">
              {VENNOTEN.map((v) => {
                const aan = metLoon.includes(v.key)
                return (
                  <button key={v.key} type="button" aria-pressed={aan} onClick={() => setMetLoon((x) => (aan ? x.filter((k) => k !== v.key) : [...x, v.key]))}
                    className={`inline-flex items-center gap-1.5 rounded-full border pl-1 pr-3 py-1 text-xs font-medium ${aan ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-200 text-gray-500'}`}>
                    <PersoonFoto naam={v.naam} maat={20} />{v.naam}
                  </button>
                )
              })}
            </div>
          </div>

          <div>
            <span className="block text-xs font-medium text-gray-600 mb-1">De rest van de winst</span>
            <div className="flex flex-wrap gap-1.5">
              {ROUTES_SIM.filter((r) => r.key !== 'vvpr_bis' || inst.vvpr_bis !== false).map((r) => (
                <button key={r.key} type="button" aria-pressed={route === r.key} onClick={() => setRoute(r.key)}
                  className={`rounded-full border px-3 py-1.5 text-xs font-medium ${route === r.key ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-200 hover:border-gray-400'}`}>{r.label}</button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Rekenen voor boekjaar</label>
            <select className={INP} value={bjNr} onChange={(e) => setBjNr(Number(e.target.value))}>
              {Array.from({ length: Math.max(6, data.boekjaren.length) }, (_, i) => i + 1).map((nr) => {
                const b = data.boekjaren.find((x) => x.nr === nr)
                return <option key={nr} value={nr}>Boekjaar {b?.label ?? data.boekjaren[0].label + nr - 1} ({nr === 1 ? 'eerste' : `${nr}e`} van de BV)</option>
              })}
            </select>
            <p className="text-[11px] text-gray-500 mt-1">Bepaalt het tarief van VVPR-bis (18% vanaf het 3e boekjaar na de inbreng) en of het minimumloon voor 20% al geldt (vanaf boekjaar 5).</p>
          </div>
        </div>

        <div className="space-y-4 min-w-0">
          {beste && (
            <div className="rounded-xl border-2 border-green-600 bg-green-50/60 p-3">
              <div className="flex items-start gap-2">
                <Sparkles className="h-4 w-4 mt-0.5 text-green-700 shrink-0" />
                <div className="min-w-0 text-sm">
                  <div className="font-semibold text-gray-900">Voorstel: {e0(beste.invoer.nettoMaand)} netto per maand loon, de rest via {labelVan(beste.invoer.route).toLowerCase()}</div>
                  <div className="text-gray-700 mt-0.5">Dat geeft {e0(beste.prive / VENNOTEN.length)} privé per vennoot per jaar ({e0(beste.prive / VENNOTEN.length / 12)} per maand) en {e0(beste.belasting.totaal)} aan belastingen en bijdragen.</div>
                  {Math.abs(verschil) >= 10 ? (
                    <div className="text-gray-700 mt-0.5">Tegenover jouw keuze: {e0(verschil / VENNOTEN.length)} meer per vennoot per jaar.</div>
                  ) : <div className="text-green-800 mt-0.5 font-medium">Jouw keuze is (bijna) het voordeligst.</div>}
                  {Math.abs(verschil) >= 10 && (
                    <button type="button" onClick={() => { setNetto(beste.invoer.nettoMaand); setRoute(beste.invoer.route) }} className="btn-primary text-xs mt-2">Voorstel overnemen</button>
                  )}
                </div>
              </div>
            </div>
          )}

          <Uitkomst u={keuze} mensen={mensen} bj={bj?.label ?? data.jaar} />

          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[520px]">
              <thead><tr><th className="table-th">Met {e0(netto)} netto loon, de rest via</th><th className="table-th text-right">Privé per vennoot</th><th className="table-th text-right">Belastingen en bijdragen</th><th className="table-th text-right">In de BV</th></tr></thead>
              <tbody>
                {vergelijk.map((r) => (
                  <tr key={r.key} className={`border-t border-gray-100 ${r.key === route ? 'bg-gray-50 font-semibold' : ''}`}>
                    <td className="table-td"><button type="button" onClick={() => setRoute(r.key)} className="underline decoration-gray-300 underline-offset-2">{r.label}</button>{r.key === 'vvpr_bis' && r.u.uitkering ? <span className="text-gray-400 font-normal"> · {pct(r.u.uitkering.tarief)}</span> : null}</td>
                    <td className="table-td text-right tabular-nums">{r.u.haalbaar ? e0(r.u.prive / VENNOTEN.length) : '—'}</td>
                    <td className="table-td text-right tabular-nums">{r.u.haalbaar ? e0(r.u.belasting.totaal) : '—'}</td>
                    <td className="table-td text-right tabular-nums">{r.u.inBv ? e0(r.u.inBv) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  )
}

const labelVan = (r: SimRoute) => ROUTES_SIM.find((x) => x.key === r)?.label ?? r

function Uitkomst({ u, mensen, bj }: { u: SimUitkomst; mensen: number; bj: number }) {
  if (!u.haalbaar) {
    return <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">Niet haalbaar: de lonen kosten de BV {e0(u.loonkost)} per jaar, meer dan de winst vóór lonen. Kies een lager loon of minder mensen met loon.</div>
  }
  const n = VENNOTEN.length
  const winstVoorLonen = u.invoer.winstVoorLonen
  return (
    <div className="space-y-3">
      <div className="grid sm:grid-cols-3 gap-2">
        <Vak label="Privé per vennoot per jaar" waarde={e0(u.prive / n)} sub={`${e0(u.prive / n / 12)} per maand`} sterk />
        <Vak label="Belastingen en bijdragen" waarde={e0(u.belasting.totaal)} sub={winstVoorLonen > 0 ? `${pct(u.belasting.totaal / winstVoorLonen)} van de winst` : undefined} />
        <Vak label={u.inBv ? 'Blijft in de BV' : 'Privé samen'} waarde={e0(u.inBv || u.prive)} sub={u.inBv ? 'na vennootschapsbelasting' : `voor ${n} vennoten`} />
      </div>
      <div className="grid md:grid-cols-2 gap-4">
        <div>
          <Rij label="Winst vóór lonen" bedrag={e0(winstVoorLonen)} />
          <Rij label={`Lonen (${mensen} × ${e0(u.loon.brutoMaand)} bruto per maand)`} bedrag={e0(u.loonkost)} min />
          <Rij label="Winst vóór vennootschapsbelasting" bedrag={e0(u.winstVoorBelasting)} sterk />
          <Rij label="Vennootschapsbelasting" sub={u.venb.tariefTekst} bedrag={e0(u.belasting.venb)} min />
          <Rij label="Winst na belasting" bedrag={e0(u.naVenb)} sterk />
          {u.uitkering ? <Rij label={`Belasting bij uitkeren (${pct(u.uitkering.tarief, 1)})`} sub={u.uitkering.uitleg} bedrag={e0(u.uitkering.belasting)} min /> : <Rij label={`Blijft in de BV (boekjaar ${bj})`} bedrag={e0(u.inBv)} />}
        </div>
        <div>
          {u.perVennoot.map((v) => (
            <Rij key={v.key} label={v.naam} bedrag={e0(v.totaal)}
              sub={[v.loon ? `${e0(v.loon)} netto loon` : null, v.uitkering ? `${e0(v.uitkering)} uit de winst` : null, v.minSociaal ? `− ${e0(v.minSociaal)} minimumbijdrage (zonder loon)` : null].filter(Boolean).join(' · ') || 'niets'} />
          ))}
          <Rij label="Sociale bijdragen" bedrag={e0(u.belasting.sociaal)} sub="samen, op de lonen" />
          <Rij label="Personenbelasting" bedrag={e0(u.belasting.pb)} sub="samen, op de lonen" />
        </div>
      </div>
      <p className="text-[11px] text-gray-500">Zonder loon betaal je als zelfstandige toch de minimumbijdrage. Vanaf boekjaar 5 moet minstens één vennoot het minimumloon krijgen, anders 25% vennootschapsbelasting; dat zit in de berekening.</p>
    </div>
  )
}

function Vak({ label, waarde, sub, sterk }: { label: string; waarde: string; sub?: string; sterk?: boolean }) {
  return (
    <div className={`rounded-xl border px-3 py-2 ${sterk ? 'border-gray-900' : 'border-gray-200'}`}>
      <div className="text-[11px] text-gray-500">{label}</div>
      <div className="text-xl font-bold tabular-nums whitespace-nowrap">{waarde}</div>
      {sub && <div className="text-[11px] text-gray-500">{sub}</div>}
    </div>
  )
}
