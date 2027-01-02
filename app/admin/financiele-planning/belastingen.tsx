'use client'

import { ExternalLink, CheckCircle2, AlertTriangle, XCircle } from 'lucide-react'
import { ROUTE_LABEL, uitkeren, type UitkeerRoute } from '@/lib/financieel/planning/belgie'
import { VENNOTEN, voorwaardenKmo, type Voorwaarde } from '@/lib/financieel/planning/model'
import { Info, Kaart, Rij, Tegel, e0, e2, pct, datumKort, datumLang } from './gedeeld'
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
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <Tegel titel="Vennootschapsbelasting" cijfer={e0(v.belasting)} voet={v.kmo.kmo ? `${pct(pVenb.venb.kmo_pct)} op de eerste ${e0(pVenb.venb.kmo_grens)}` : `${pct(pVenb.venb.normaal_pct)} op alles`}
          info={<p>{v.tariefTekst}. {v.kmo.reden}</p>} />
        <Tegel titel="Sociale bijdragen" cijfer={e0(plan.vennoten.reduce((t, x) => t + x.loon.sociaal.totaal, 0))} voet="drie vennoten samen"
          info={<p>Op het loon van dit boekjaar, beheerskost van het fonds inbegrepen.</p>} />
        <Tegel titel="Personenbelasting" cijfer={e0(plan.vennoten.reduce((t, x) => t + x.loon.pb.totaal, 0))} voet="drie vennoten samen"
          info={<p>Op het loon van dit boekjaar, met de gemeentebelasting. De aanslag gaat per kalenderjaar.</p>} />
        <Tegel titel="Samen naar de staat" cijfer={e0(staat)} voet={`boekjaar ${plan.jaar}`}
          info={<p>Vennootschapsbelasting, sociale bijdragen, personenbelasting, vennootschapsbijdrage en de btw die te betalen is. Een raming, geen aangifte: de boekhouder en de aanslagen zijn leidend.</p>} />
      </div>

      {c.maand && <OpbouwPaneel soort="btw" c={c} />}

      <Voorwaarden lijst={voorwaardenKmo(plan, inst, pVenb, boekjaarNr)} pct20={pVenb.venb.kmo_pct} aj={data.aanslagjaar} />

      <div className="grid lg:grid-cols-2 gap-4">
        <Kaart titel="Vennootschapsbelasting" sub={`aanslagjaar ${data.aanslagjaar}`}
          info={<p>Boekjaar {plan.jaar} ({datumKort(data.boekjaar.start)} tot {datumKort(data.boekjaar.einde)}), boekjaar {boekjaarNr} van de BV. {v.kmo.reden}</p>}>
          <Rij label="Winst vóór belasting" bedrag={e0(v.winst)} />
          <Rij label="Vennootschapsbelasting" uitleg={`${v.tariefTekst}.`} bedrag={e0(v.belasting)} min />
          <Rij label="Winst na belasting" bedrag={e0(v.naBelasting)} sterk />
          {!v.kmo.kmo && <p className="mt-3 text-xs rounded-lg px-3 py-2 bg-amber-50 text-amber-900 border border-amber-200">{v.kmo.reden}</p>}
        </Kaart>

        <Kaart titel="Per vennoot"
          info={<>
            <p>Sociale bijdragen en personenbelasting op het loon van dit boekjaar; de aanslag gaat per kalenderjaar.</p>
            <p>Definitieve bijdragen op het inkomen van {plan.jaar}: {pct(p.sociaal.pct1, 1)} tot {e0(p.sociaal.grens1)}, {pct(p.sociaal.pct2, 2)} tot {e0(p.sociaal.plafond)}, minimum {e2(p.sociaal.min_kwartaal)} per kwartaal, plus {pct(inst.beheerskost_pct, 2)} beheerskost van het fonds.{p.sociaal.cijfers_van !== plan.jaar && ` De grenzen van ${p.sociaal.cijfers_van} (die van ${plan.jaar} zijn nog niet gepubliceerd).`}</p>
            <p>Daarbij komt de vennootschapsbijdrage van de BV: {e2(p.vennootschapsbijdrage)} per jaar.</p>
          </>}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr><th className="table-th !pl-0">Vennoot</th><th className="table-th text-right">Per kwartaal</th><th className="table-th text-right">Sociaal</th><th className="table-th text-right !pr-0">Personenbel.</th></tr></thead>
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
        </Kaart>
      </div>

      <Kaart titel="Btw per kwartaal" info={<>
        <p>Btw op de facturen min de btw op de kosten uit Kosten. De aangifte van de boekhouder is leidend.</p>
        <p>Kosten bij facturen (onderaanneming) hebben geen btw-bedrag in de app en tellen hier niet mee. Btw is nooit omzet of kost: ze gaat door naar de staat.</p>
      </>}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[620px]">
            <thead><tr><th className="table-th">Kwartaal</th><th className="table-th text-right">Gefactureerd</th><th className="table-th text-right">Verwacht</th><th className="table-th text-right">Terug op kosten</th><th className="table-th text-right">Te betalen</th><th className="table-th">Uiterlijk</th></tr></thead>
            <tbody>
              {plan.kwartalen.map((k) => (
                <tr key={`${k.jaar}-${k.q}`} className={`border-t border-gray-100 ${kwVanMaand === `${k.jaar}-${k.q}` ? 'bg-gray-50 font-semibold' : ''}`}>
                  <td className="table-td">Q{k.q} {k.jaar}</td>
                  <td className="table-td text-right tabular-nums">{e0(k.verkoop)}</td>
                  <td className="table-td text-right tabular-nums">{k.verkoopTeFactureren ? e0(k.verkoopTeFactureren) : '—'}</td>
                  <td className="table-td text-right tabular-nums">{k.aftrekbaar ? `− ${e0(k.aftrekbaar)}` : '—'}</td>
                  <td className={`table-td text-right tabular-nums font-semibold ${k.teBetalen < 0 ? 'text-green-700' : ''}`}>{k.teBetalen < 0 ? `${e0(-k.teBetalen)} terug` : e0(k.teBetalen)}</td>
                  <td className="table-td whitespace-nowrap">{new Date(k.betalenOp).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Brussels' })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Kaart>

      <Kaart titel="Vennootschapsbijdrage" info={<>
        <p>Jaarlijks aan het sociaal verzekeringsfonds: {e2(p.vennootschapsbijdrage)} voor een kleine vennootschap.</p>
        <p>De datum volgt Boekhouding & Fiscaal; kijk hem na op het vervaldagbericht van het fonds.</p>
      </>}>
        {plan.vbijdragen.length === 0 ? <p className="text-sm text-gray-500">Geen vervaldag in dit boekjaar.</p> : plan.vbijdragen.map((x) => (
          <Rij key={x.jaar} label={`Bijdragejaar ${x.jaar}`} sub={`uiterlijk ${datumLang(x.dag)}`}
            uitleg={x.viaKosten ? 'Telt niet apart: betaald staat ze bij de kosten.' : !x.telt ? 'Vrijstelling bevestigd: telt niet mee.' : x.vrijAangevraagd ? 'Vrijstelling aangevraagd: telt mee tot ze bevestigd is (Instellingen).' : 'Telt als kost in de maand waarin ze betaald moet zijn.'}
            bedrag={x.telt ? e2(x.bedrag) : '—'} />
        ))}
      </Kaart>

      <Kaart titel="Winst uitkeren" sub={`${e0(Math.max(0, v.naBelasting))} na belasting`}
        info={<>
          <p>Wat privé overblijft van de winst na belasting, per manier van uitkeren, verdeeld volgens de aandelen.</p>
          <p>Uitkeren mag pas na de uitkeringstest (genoeg eigen vermogen en liquiditeit) en een beslissing van de algemene vergadering. De eerste {e0(p.dividend.vrijstelling)} gewone dividenden per persoon zijn vrijgesteld via de aangifte.</p>
        </>}>
        <div className="grid md:grid-cols-3 gap-3">
          {ROUTES.map((r) => {
            const u0 = plan.uitkeren[r]
            // VVPR-bis: het verlaagde tarief zodra het geldt (ook voor winst die je tot dan spaart).
            const u = r === 'vvpr_bis' && u0.later ? { ...u0, ...u0.later } : u0
            const uit = r === 'vvpr_bis' && inst.vvpr_bis === false
            const l = p.liquidatiereserve
            const b = u0.bedrag
            const reserve = b / (1 + l.aanslag_pct)
            const aanslag = b - reserve
            const momenten: { wanneer: string; tarief: number; netto: number; groot?: boolean }[] =
              r === 'dividend' ? [{ wanneer: 'Nu', tarief: u0.tarief, netto: u0.netto, groot: true }]
              : r === 'vvpr_bis' ? (u0.later
                ? [{ wanneer: `Nu, tot boekjaar ${(vanaf ?? data.jaar) - 1}`, tarief: u0.tarief, netto: u0.netto }, { wanneer: `Vanaf boekjaar ${vanaf}`, tarief: u0.later.tarief, netto: u0.later.netto, groot: true }]
                : [{ wanneer: 'Nu', tarief: u0.tarief, netto: u0.netto, groot: true }])
              : [
                  { wanneer: `Uitkeren na ${l.wachttijd_jaren} jaar`, tarief: u0.tarief, netto: u0.netto, groot: true },
                  { wanneer: `Uitkeren binnen ${l.wachttijd_jaren} jaar`, tarief: b ? (aanslag + reserve * l.rv_voor_wachttijd) / b : 0, netto: b - aanslag - reserve * l.rv_voor_wachttijd },
                  { wanneer: 'Bij vereffening', tarief: b ? (aanslag + reserve * l.rv_bij_vereffening) / b : 0, netto: b - aanslag - reserve * l.rv_bij_vereffening },
                ]
            const groot = momenten.find((x) => x.groot) ?? momenten[0]
            return (
              <div key={r} className={`rounded-xl border p-3 flex flex-col ${uit ? 'border-gray-100 opacity-50' : 'border-gray-200'}`}>
                <div className="flex items-center gap-1.5 font-semibold text-sm">{ROUTE_LABEL[r]}
                  <Info titel={ROUTE_LABEL[r]}>
                    <p>{uit ? 'Uitgezet in de instellingen: geen inbreng in geld.' : u0.uitleg}</p>
                    {r === 'vvpr_bis' && <p>De programmawet van 30 mei 2026 trok het verlaagde tarief op van 15% naar 18%, voor dividenden vanaf 1 juli 2026.</p>}
                    {r === 'liquidatiereserve' && <>
                      <p>Je betaalt nu {pct(l.aanslag_pct)} op het bedrag dat je in de reserve zet. Keer je ze na {l.wachttijd_jaren} jaar uit, dan komt er {pct(l.rv_na_wachttijd, 1)} roerende voorheffing bij: samen ongeveer {pct(u0.tarief)}, even veel als VVPR-bis. Zo wilde de wetgever het.</p>
                      <p>De wachttijd is {l.wachttijd_jaren} jaar sinds de wet van 18 juli 2025; 5 jaar geldt enkel nog voor reserves die tot 30 december 2025 aangelegd werden. De BV is van 2026, dus {l.wachttijd_jaren} jaar.</p>
                      <p>Bij vereffening {pct(l.rv_bij_vereffening)} roerende voorheffing, tenzij de nieuwe antimisbruikregel geldt (bv. binnen 3 jaar opnieuw bedrijfsleider met dezelfde activiteit).</p>
                    </>}
                  </Info>
                </div>
                <div className="label-mono mt-2">{groot.wanneer}</div>
                <div className="text-2xl font-bold tabular-nums mt-1">{e0(groot.netto)}</div>
                <div className="text-xs text-gray-500">netto · {pct(groot.tarief, 1)} belasting{r === 'liquidatiereserve' ? ` (${pct(l.aanslag_pct)} nu + ${pct(l.rv_na_wachttijd, 1)} later)` : ''}</div>
                {momenten.length > 1 && (
                  <div className="mt-2.5 space-y-1">
                    {momenten.filter((x) => x !== groot).map((x) => (
                      <div key={x.wanneer} className="flex justify-between gap-2 rounded-lg bg-gray-50 px-2 py-1 text-xs">
                        <span className="text-gray-600">{x.wanneer} · {pct(x.tarief, 1)}</span><span className="tabular-nums font-medium">{e0(x.netto)}</span>
                      </div>
                    ))}
                  </div>
                )}
                <div className="mt-auto pt-2.5 space-y-0.5">
                  {VENNOTEN.map((x) => <div key={x.key} className="flex justify-between text-xs"><span className="text-gray-500">{x.naam} ({pct(inst.vennoten[x.key].aandeel_pct)})</span><span className="tabular-nums">{e0(u.netto * inst.vennoten[x.key].aandeel_pct)}</span></div>)}
                </div>
              </div>
            )
          })}
        </div>
      </Kaart>

      <Voorbeeld c={c} />

      {(!p.eigenJaar || p.nog_te_bevestigen.length > 0) && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 space-y-1">
          {!p.eigenJaar && <p>Voor {p.gevraagd} zijn er nog geen parameters: er wordt gerekend met die van {p.jaar}.</p>}
          {p.nog_te_bevestigen.map((t) => <p key={t}>{t}</p>)}
        </section>
      )}
      <details className="text-xs text-gray-500 px-1"><summary className="cursor-pointer">Bronnen</summary>
        <ul className="mt-1 space-y-0.5">{p.bronnen.map((b) => <li key={b}><a href={b} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline break-all">{b.replace(/^https?:\/\//, '')}<ExternalLink className="h-3 w-3 shrink-0" /></a></li>)}</ul>
      </details>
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
    <Kaart titel={`Voorwaarden voor ${pct(pct20)}`} sub={`aanslagjaar ${aj}`}
      info={<p>{pct(pct20)} vennootschapsbelasting op de eerste € 100.000 winst. Voldoe je niet aan alle voorwaarden, dan 25% op alles. Volgens de cijfers in de app.</p>}
      rechts={<span className={`rounded-full px-2.5 py-1 text-xs font-medium ${niet ? 'bg-red-100 text-red-800' : letOp ? 'bg-amber-100 text-amber-900' : 'bg-green-100 text-green-800'}`}>
        {niet ? `${niet} niet in orde: 25%` : letOp ? `In orde, ${letOp} na te kijken` : 'In orde'}
      </span>}>
      <ul className="grid sm:grid-cols-2 gap-x-6 gap-y-2.5">
        {[...lijst].sort((a, b) => Number(a.stand === 'ok') - Number(b.stand === 'ok')).map((x) => {
          const s = STAND[x.stand]
          return (
            <li key={x.key} className={`flex gap-2.5 ${x.stand !== 'ok' ? 'sm:col-span-2 rounded-xl bg-gray-50 px-3 py-2' : ''}`}>
              <s.icoon className={`h-4 w-4 mt-0.5 shrink-0 ${s.kleur}`} aria-label={s.label} />
              <div className="min-w-0">
                <div className="text-sm font-medium inline-flex items-center gap-1.5">{x.titel}{x.stand === 'ok' && <Info titel={x.titel}><p>{x.uitleg}</p></Info>}</div>
                {x.stand !== 'ok' && <div className="text-xs text-gray-600">{x.uitleg}</div>}
              </div>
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
    { label: 'Liquidatiereserve (uitkeren na 3 jaar)', u: uitkeren(naVenb, 'liquidatiereserve', c.p) },
  ]
  const basis = rijen[0].u.netto
  return (
    <Kaart titel="Voorbeeld: € 100.000 winst" sub={`${e0(naVenb)} na belasting`}
      info={<>
        <p>Na {pct(pv.kmo_pct)} vennootschapsbelasting blijft {e0(naVenb)} over in de BV. Zo veel houden jullie privé over, per route.</p>
        <p>VVPR-bis: {pct(vvpr.tarief)} vanaf de winstverdeling van het 3e boekjaar na dat van de inbreng (voor jullie boekjaar {vvprVanafLabel(c) ?? '—'}), ook voor winst die je tot dan spaart; daarvoor 30%.</p>
        <p>Liquidatiereserve: 10% bij het aanleggen en 9,8% bij uitkeren na 3 jaar, per reserve (sinds de programmawet van 30 mei 2026; de 5 jaar geldt enkel voor reserves van vóór 31 december 2025).</p>
      </>}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr><th className="table-th">Route</th><th className="table-th text-right">Belasting</th><th className="table-th text-right">Netto privé</th><th className="table-th text-right">Meer dan dividend</th></tr></thead>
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
    </Kaart>
  )
}
