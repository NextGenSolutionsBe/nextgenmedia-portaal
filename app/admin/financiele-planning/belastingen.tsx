'use client'

import { ExternalLink, Info, CheckCircle2, AlertTriangle, XCircle } from 'lucide-react'
import { ROUTE_LABEL, uitkeren, type UitkeerRoute } from '@/lib/financieel/planning/belgie'
import { VENNOTEN, voorwaardenKmo, type Voorwaarde } from '@/lib/financieel/planning/model'
import { Kaart, Rij, e0, e2, pct, datumKort, datumLang } from './gedeeld'
import { OpbouwPaneel, vvprVanafLabel, type Ctx } from './opbouw'

const ROUTES: UitkeerRoute[] = ['dividend', 'vvpr_bis', 'liquidatiereserve']

export function Belastingen({ c }: { c: Ctx }) {
  const { plan, inst, p, pVenb, data } = c
  const boekjaarNr = data.boekjaarNr
  const v = plan.venb
  const staat = v.belasting + plan.vennoten.reduce((t, x) => t + x.loon.sociaal.totaal + x.loon.pb.totaal, 0) + plan.vbijdrage + Math.max(0, plan.kwartalen.reduce((t, k) => t + k.teBetalen, 0))
  const vanaf = vvprVanafLabel(c)
  const kwVanMaand = c.maand ? `${c.maand.slice(0, 4)}-${Math.ceil(Number(c.maand.slice(5, 7)) / 3)}` : null
  return (
    <div className="space-y-5">
      {c.maand && <OpbouwPaneel soort="btw" c={c} />}

      <Voorwaarden lijst={voorwaardenKmo(plan, inst, pVenb, boekjaarNr)} pct20={pVenb.venb.kmo_pct} aj={data.aanslagjaar} />

      <div className="grid lg:grid-cols-2 gap-4">
        <Kaart titel="Vennootschapsbelasting" sub={`Boekjaar ${plan.jaar} (${datumKort(data.boekjaar.start)} tot ${datumKort(data.boekjaar.einde)}), boekjaar ${boekjaarNr} van de BV, aanslagjaar ${data.aanslagjaar}`}>
          <Rij label="Winst vóór belasting" bedrag={e0(v.winst)} />
          <Rij label="Vennootschapsbelasting" sub={v.tariefTekst} bedrag={e0(v.belasting)} min />
          <Rij label="Winst na belasting" bedrag={e0(v.naBelasting)} sterk />
          <p className={`mt-3 text-xs rounded-lg px-3 py-2 ${v.kmo.kmo ? 'bg-gray-50 text-gray-700' : 'bg-amber-50 text-amber-900 border border-amber-200'}`}>{v.kmo.reden}</p>
        </Kaart>

        <Kaart titel="Sociale bijdragen en personenbelasting" sub="Per vennoot, op het loon van dit boekjaar (de aanslag gaat per kalenderjaar)">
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
            {' '}Daarbij komt de vennootschapsbijdrage van de BV: {e2(p.vennootschapsbijdrage)} per jaar.
          </p>
        </Kaart>
      </div>

      <Kaart titel="Btw per kwartaal" sub="Btw op de facturen min de btw op de kosten uit Kosten. De aangifte van de boekhouder is leidend.">
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[620px]">
            <thead><tr><th className="table-th">Kwartaal</th><th className="table-th text-right">Op gefactureerd</th><th className="table-th text-right">Op nog te factureren</th><th className="table-th text-right">Terug op kosten</th><th className="table-th text-right">Te betalen</th><th className="table-th">Uiterlijk</th></tr></thead>
            <tbody>
              {plan.kwartalen.map((k) => (
                <tr key={`${k.jaar}-${k.q}`} className={`border-t border-gray-100 ${kwVanMaand === `${k.jaar}-${k.q}` ? 'bg-gray-50 font-semibold' : ''}`}>
                  <td className="table-td">Q{k.q} {k.jaar}</td>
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

      <Kaart titel="Vennootschapsbijdrage" sub="Jaarlijks aan het sociaal verzekeringsfonds, telt als kost in de maand waarin ze betaald moet zijn">
        {plan.vbijdragen.length === 0 ? <p className="text-sm text-gray-500">Geen vervaldag in dit boekjaar.</p> : plan.vbijdragen.map((x) => (
          <Rij key={x.jaar} label={`Bijdragejaar ${x.jaar}`} sub={`uiterlijk ${datumLang(x.dag)}${x.viaKosten ? ' · telt niet apart: betaald staat ze bij de kosten' : !x.telt ? ' · vrijstelling bevestigd, telt niet mee' : x.vrijAangevraagd ? ' · vrijstelling aangevraagd, telt mee tot ze bevestigd is (Instellingen)' : ''}`} bedrag={x.telt ? e2(x.bedrag) : '—'} />
        ))}
        <p className="text-[11px] text-gray-500 mt-2">{e2(p.vennootschapsbijdrage)} voor een kleine vennootschap. De datum volgt Boekhouding & Fiscaal; kijk hem na op het vervaldagbericht van het fonds.</p>
      </Kaart>

      <Kaart titel="Winst uitkeren" sub={`Van de ${e0(Math.max(0, v.naBelasting))} winst na belasting: wat blijft privé over, per route`}>
        <div className="grid md:grid-cols-3 gap-3">
          {ROUTES.map((r) => {
            const u0 = plan.uitkeren[r]
            // VVPR-bis: het verlaagde tarief zodra het geldt (ook voor winst die je tot dan spaart).
            const u = r === 'vvpr_bis' && u0.later ? { ...u0, ...u0.later } : u0
            const uit = r === 'vvpr_bis' && inst.vvpr_bis === false
            return (
              <div key={r} className={`rounded-xl border p-3 ${uit ? 'border-gray-100 opacity-50' : 'border-gray-200'}`}>
                <div className="font-semibold text-sm">{ROUTE_LABEL[r]}</div>
                <div className="text-2xl font-bold tabular-nums mt-1">{e0(u.netto)}</div>
                <div className="text-xs text-gray-500">netto · {e0(u.belasting)} belasting ({pct(u.tarief, 1)})</div>
                {r === 'vvpr_bis' && u0.later && <div className="text-xs mt-1 rounded-md bg-gray-50 px-2 py-1 text-gray-700">Vanaf de winstverdeling van boekjaar {vanaf}. Keer je nu uit, dan nog {pct(u0.tarief)}: {e0(u0.netto)}.</div>}
                <div className="mt-2 space-y-0.5">
                  {VENNOTEN.map((x) => <div key={x.key} className="flex justify-between text-xs"><span className="text-gray-500">{x.naam} ({pct(inst.vennoten[x.key].aandeel_pct)})</span><span className="tabular-nums">{e0(u.netto * inst.vennoten[x.key].aandeel_pct)}</span></div>)}
                </div>
                <p className="text-[11px] text-gray-500 mt-2">{uit ? 'Uitgezet in de instellingen: geen inbreng in geld.' : u0.uitleg}</p>
              </div>
            )
          })}
        </div>
        <p className="text-[11px] text-gray-500 mt-3">
          Uitkeren mag pas na de uitkeringstest (genoeg eigen vermogen en liquiditeit) en een beslissing van de algemene vergadering. De eerste {e0(p.dividend.vrijstelling)} gewone dividenden per persoon zijn vrijgesteld via de aangifte.
        </p>
      </Kaart>

      <Voorbeeld c={c} />

      <section className="card-base bg-gray-50/60">
        <div className="flex items-start gap-2 text-sm text-gray-700">
          <Info className="h-4 w-4 mt-0.5 shrink-0" />
          <div className="min-w-0 space-y-1">
            <p><b>Samen voor boekjaar {plan.jaar}:</b> ongeveer {e0(staat)} aan vennootschapsbelasting, sociale bijdragen, personenbelasting, vennootschapsbijdrage en btw. Een raming, geen aangifte: de boekhouder en de aanslagen zijn leidend.</p>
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

const STAND = {
  ok: { icoon: CheckCircle2, kleur: 'text-green-700', label: 'In orde' },
  let_op: { icoon: AlertTriangle, kleur: 'text-amber-700', label: 'Let op' },
  niet: { icoon: XCircle, kleur: 'text-red-600', label: 'Niet in orde' },
} as const

function Voorwaarden({ lijst, pct20, aj }: { lijst: Voorwaarde[]; pct20: number; aj: number }) {
  const niet = lijst.filter((x) => x.stand === 'niet').length
  const letOp = lijst.filter((x) => x.stand === 'let_op').length
  return (
    <Kaart titel={`Voorwaarden voor ${pct(pct20)} vennootschapsbelasting`} sub={`Op de eerste € 100.000 winst, aanslagjaar ${aj}. Voldoe je niet aan alle voorwaarden, dan 25% op alles.`}>
      <p className={`text-sm font-medium mb-3 ${niet ? 'text-red-700' : letOp ? 'text-amber-800' : 'text-green-700'}`}>
        {niet ? `${niet} ${niet === 1 ? 'voorwaarde is' : 'voorwaarden zijn'} niet in orde: dan geldt 25%.` : letOp ? `In orde volgens de cijfers in de app, met ${letOp} ${letOp === 1 ? 'punt' : 'punten'} om na te kijken.` : 'Jullie voldoen aan de voorwaarden volgens de cijfers in de app.'}
      </p>
      <ul className="space-y-2.5">
        {lijst.map((x) => {
          const s = STAND[x.stand]
          return (
            <li key={x.key} className="flex gap-2.5">
              <s.icoon className={`h-4 w-4 mt-0.5 shrink-0 ${s.kleur}`} aria-label={s.label} />
              <div className="min-w-0"><div className="text-sm font-medium">{x.titel}</div><div className="text-xs text-gray-600">{x.uitleg}</div></div>
            </li>
          )
        })}
      </ul>
    </Kaart>
  )
}

/** € 100.000 winst: wat blijft privé over per route, aan het verlaagde tarief. */
function Voorbeeld({ c }: { c: Ctx }) {
  const pv = c.pVenb.venb
  const winst = 100_000
  const naVenb = winst * (1 - pv.kmo_pct)
  const vvpr = uitkeren(naVenb, 'vvpr_bis', c.p, { vvprNaInbreng: 99 })
  const rijen = [
    { label: 'Gewoon dividend', u: uitkeren(naVenb, 'dividend', c.p) },
    { label: 'VVPR-bis (zodra het geldt)', u: vvpr },
    { label: 'Liquidatiereserve (na 3 jaar)', u: uitkeren(naVenb, 'liquidatiereserve', c.p) },
  ]
  const basis = rijen[0].u.netto
  return (
    <Kaart titel="Voorbeeld: € 100.000 winst" sub={`Na ${pct(pv.kmo_pct)} vennootschapsbelasting blijft ${e0(naVenb)} over in de BV. Zo veel houden jullie privé over:`}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr><th className="table-th">Route</th><th className="table-th text-right">Belasting bij uitkeren</th><th className="table-th text-right">Netto privé</th><th className="table-th text-right">Tegenover gewoon dividend</th></tr></thead>
          <tbody>
            {rijen.map((r) => (
              <tr key={r.label} className="border-t border-gray-100">
                <td className="table-td">{r.label}</td>
                <td className="table-td text-right tabular-nums">{pct(r.u.tarief, 1)}</td>
                <td className="table-td text-right tabular-nums font-semibold">{e0(r.u.netto)}</td>
                <td className="table-td text-right tabular-nums">{r.u.netto > basis ? `+ ${e0(r.u.netto - basis)}` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-gray-500 mt-2">VVPR-bis: {pct(vvpr.tarief)} vanaf de winstverdeling van het 3e boekjaar na dat van de inbreng (voor jullie boekjaar {vvprVanafLabel(c) ?? '—'}), ook voor winst die je tot dan spaart; daarvoor 30%. Liquidatiereserve: 10% bij het aanleggen en 9,8% bij uitkeren na 3 jaar, per reserve.</p>
    </Kaart>
  )
}
