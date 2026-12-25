'use client'

import { useState } from 'react'
import type { JaarPlan, PlanMaand } from '@/lib/financieel/planning/model'
import { Info, Legende, MAANDEN, Schakelaar, Spark, Tegel, Kaart, e0, eKort, maandLabel, maandKort, datumKort, pct } from './gedeeld'
import { OpbouwPaneel, type Ctx, type Soort } from './opbouw'
import { DubbelLoon } from './kosten'
import { DoelGrafiek } from './doel-grafiek'

export function Overzicht({ c }: { c: Ctx }) {
  return c.maand ? <MaandOverzicht c={c} /> : <JaarOverzicht c={c} />
}

const som = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((t, x) => t + f(x), 0)

function JaarOverzicht({ c }: { c: Ctx }) {
  const { plan } = c
  const nu = plan.nu
  const [open, setOpen] = useState<Soort | null>(null)
  const [stand, setStand] = useState<'nu' | 'jaar'>('nu')
  const kies = (s: Soort) => setOpen((x) => (x === s ? null : s))
  const ms = plan.maanden
  const tot = nu.tot
  // Een boekjaar dat nog moet beginnen, heeft geen "tot nu".
  const isNu = stand === 'nu' && !!tot
  const reeks = isNu ? ms.filter((m) => !!tot && m.maand <= tot) : ms
  const later = ms.map((m) => !tot || m.maand > tot)
  const budget = som(reeks, (m) => m.budgetVennoten ?? 0)
  const netto = som(reeks, (m) => som(m.lonen, (l) => l.netto))
  const s = isNu
    ? { gef: nu.omzetGefactureerd, verwacht: nu.omzetTeFactureren, omzet: nu.omzet, kosten: nu.kosten, lonen: nu.loonkost, venb: nu.venb }
    : { gef: plan.omzetGefactureerd, verwacht: plan.omzetTeFactureren, omzet: plan.omzet, kosten: plan.kosten, lonen: plan.loonkost, venb: plan.venb }
  // De opbouw onder de blokjes volgt de gekozen periode: tot nu of heel het boekjaar.
  const cPeriode: Ctx = { ...c, tot: isNu ? tot : null }

  return (
    <div className="space-y-5">
      <DubbelLoon c={c} />
      <DoelMeter plan={plan} kiesMaand={c.kiesMaand} openNa={() => { setStand('nu'); setOpen((x) => (x === 'na' && isNu ? null : 'na')) }} naOpen={open === 'na' && isNu} />

      <section>
        <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="font-semibold text-gray-900">{isNu ? 'Als het boekjaar vandaag sluit' : 'Heel het boekjaar'}</h2>
            <Info titel={isNu ? 'Tot nu' : 'Heel het boekjaar'}>
              {isNu
                ? <p>De maanden van {datumKort(c.data.boekjaar.start)} tot en met {tot ? maandLabel(tot) : 'nu'}. Een maand die voorbij is telt enkel wat gefactureerd is; deze maand telt ook wat nog te factureren is.</p>
                : <p>De raming tot {datumKort(c.data.boekjaar.einde)}: wat gefactureerd is, plus wat nog bij Te factureren staat voor deze maand en later.</p>}
              <p>Gefactureerd + nog te factureren − kosten = winst of verlies, vóór vennootschapsbelasting. Klik op een blokje voor de opbouw.</p>
            </Info>
          </div>
          {tot && <Schakelaar label="Periode" waarde={stand} onKies={(k) => { setStand(k); setOpen(null) }} opties={[{ key: 'nu', label: `Tot ${maandKort(tot)}` }, { key: 'jaar', label: 'Heel het boekjaar' }]} />}
        </div>
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
          <Tegel titel="Gefactureerd" cijfer={e0(s.gef)} toon={s.gef > 0 ? 'goed' : undefined} voet="excl. btw"
            info={<p>Wat effectief gefactureerd is, excl. btw: via Peppol, uit de app of zelf ingevoerd bij Facturen.</p>}
            spark={<Spark waarden={ms.map((m) => m.omzetGefactureerd)} kleur="groen" />}
            onClick={() => kies('omzet')} actief={open === 'omzet'} />
          <Tegel titel="Nog te factureren" teken="+" cijfer={e0(s.verwacht)} voet={isNu ? (tot ? `in ${maandKort(tot)}` : 'deze maand') : 'deze maand en later'}
            info={<p>Wat nog bij Te factureren staat, excl. btw. Een maand die voorbij is telt enkel wat gefactureerd is: daar valt dit weg. Zodra alles gefactureerd is, staat hier € 0.</p>}
            spark={<Spark waarden={ms.map((m) => m.omzetTeFactureren)} later={later} />}
            onClick={() => kies('omzet')} actief={open === 'omzet'} />
          <Tegel titel="Kosten" teken="−" cijfer={e0(s.kosten + s.lonen)} voet={`${e0(s.lonen)} lonen · ${e0(budget)} budget vennoten`}
            info={<p>Alles wat de BV kost, excl. btw: jullie kosten uit Kosten ({e0(s.kosten - budget)}), het budget van de vennoten ({e0(budget)}) en de lonen van de vennoten ({e0(s.lonen)}, {e0(netto)} netto).</p>}
            spark={<Spark waarden={ms.map((m) => m.kosten + m.loonkost)} later={later} />}
            onClick={() => kies('kosten')} actief={open === 'kosten'} />
          <Tegel titel={s.venb.winst < 0 ? 'Verlies' : 'Winst'} teken="=" resultaat cijfer={e0(s.venb.winst)} toon={s.venb.winst < 0 ? 'slecht' : 'goed'}
            voet={s.venb.winst < 0 ? 'vóór belasting' : `${e0(s.venb.naBelasting)} na belasting`}
            info={<p>{e0(s.gef)} gefactureerd + {e0(s.verwacht)} nog te factureren − {e0(s.kosten + s.lonen)} kosten = {e0(s.venb.winst)}, vóór vennootschapsbelasting. {s.venb.winst > 0 ? `Na ${e0(s.venb.belasting)} belasting blijft ${e0(s.venb.naBelasting)}. ${s.venb.tariefTekst}.` : ''}</p>}
            spark={<Spark waarden={ms.map((m) => m.winst)} later={later} kleur="groen" />}
            onClick={() => kies('winst')} actief={open === 'winst'} />
        </div>
      </section>
      {open && <OpbouwPaneel soort={open} c={cPeriode} sluit={() => setOpen(null)} />}

      <MaandGrafiek plan={plan} kiesMaand={c.kiesMaand} lopend={tot} />
      <Verdeling titel="Waar de omzet naartoe gaat" omzet={plan.omzet} kosten={plan.kosten - plan.budgetVennoten} budget={plan.budgetVennoten} lonen={plan.loonkost} venb={plan.venb.belasting} rest={plan.venb.naBelasting} winst={plan.winst} />
      <MaandTabel plan={plan} kiesMaand={c.kiesMaand} lopend={tot} />
    </div>
  )
}

/** Het winstdoel van het boekjaar: elke maand de kosten dekken en het doel overhouden, en de winst tot nu opgeteld. */
function DoelMeter({ plan, kiesMaand, openNa, naOpen }: { plan: JaarPlan; kiesMaand: (m: string) => void; openNa: () => void; naOpen: boolean }) {
  const d = plan.doel
  const nu = plan.nu
  const deel = d.jaar > 0 ? Math.max(0, Math.min(1, d.totNu / d.jaar)) : 1
  const raming = d.jaar > 0 ? Math.max(0, Math.min(1, plan.winst / d.jaar)) : 1
  const gehaald = d.totNu >= d.jaar
  const nodig = d.restMaanden > 0 && d.nodigPerMaandRest !== null ? Math.max(0, d.nodigPerMaandRest) : null
  return (
    <section className="card-base">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="label-mono">Doel boekjaar {plan.jaar}</span>
            <Info titel="Winstdoel">
              <p>Winst = omzet (excl. btw) min kosten, budget vennoten en lonen, vóór vennootschapsbelasting.</p>
              <p>Elk vak in de grafiek is wat die maand nodig heeft: de kosten plus {e0(d.perMaand)} winst. Wat binnenkomt dekt eerst de kosten (tot aan de zwarte lijn), al wat erboven komt is winst. Lichter is wat nog bij Te factureren staat. Klik op een maand voor alles van die maand.</p>
              <p>Tot nu = de maanden tot en met {nu.tot ? maandLabel(nu.tot) : 'nu'} opgeteld. Een maand die voorbij is telt enkel wat gefactureerd is; deze maand telt ook wat nog te factureren is.</p>
              <p>De lichte balk is de raming voor heel het boekjaar, met wat nog gepland staat. Het doel pas je aan bij Instellingen.</p>
            </Info>
          </div>
          <div className="mt-2 flex items-baseline gap-2 flex-wrap">
            <span className={`text-3xl sm:text-[40px] leading-none font-bold tracking-tight tabular-nums ${d.totNu < 0 ? 'text-red-600' : gehaald ? 'text-green-700' : 'text-gray-900'}`}>{e0(d.totNu)}</span>
            <span className="text-base sm:text-lg text-gray-400 tabular-nums">/ {e0(d.jaar)}</span>
          </div>
          <div className="text-xs text-gray-500 mt-1.5">winst {nu.tot ? `t.e.m. ${maandKort(nu.tot)}` : 'tot nu'}</div>
        </div>
        {/* Onderaan uitgelijnd: op de gsm breekt een label soms in twee, dan staan de cijfers toch op één lijn. */}
        <div className="flex items-end gap-5 sm:gap-8">
          <Stat label="Raming" waarde={e0(plan.winst)} sub={d.jaar > 0 ? `${pct(Math.max(0, plan.winst / d.jaar))} van het doel` : undefined} />
          {gehaald ? <Stat label="Erboven" waarde={e0(d.totNu - d.jaar)} goed /> : <Stat label="Nodig per maand" waarde={nodig !== null ? e0(nodig) : '—'} sub={nodig !== null ? `nog ${d.restMaanden} mnd` : undefined} />}
          <Stat label="Na belasting" waarde={e0(nu.venb.naBelasting)} sub="tot nu" onClick={openNa} actief={naOpen} />
        </div>
      </div>
      <div className="mt-6"><DoelGrafiek plan={plan} kiesMaand={kiesMaand} lopend={nu.tot} /></div>
      <div className="mt-6 border-t border-gray-100 pt-5">
        <div className="flex items-baseline justify-between gap-3 mb-2 text-sm">
          <span className="font-medium text-gray-900">Heel het boekjaar</span>
          <span className="tabular-nums text-gray-500">{e0(d.totNu)} van {e0(d.jaar)}</span>
        </div>
        <div className="relative h-3 rounded-full bg-gray-100 overflow-hidden" role="progressbar" aria-valuenow={Math.round(deel * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Winst tot nu tegenover het doel">
          <div className="absolute inset-y-0 left-0 rounded-full bg-gray-300" style={{ width: `${raming * 100}%` }} />
          <div className={`absolute inset-y-0 left-0 rounded-full ${gehaald ? 'bg-green-600' : 'bg-gray-900'}`} style={{ width: `${deel * 100}%` }} />
        </div>
        <div className="mt-2">
          <Legende items={[{ label: `Tot nu ${pct(deel)}`, klasse: gehaald ? 'bg-green-600' : 'bg-gray-900' }, { label: 'Raming', klasse: 'bg-gray-300' }]} />
        </div>
      </div>
    </section>
  )
}

function Stat({ label, waarde, sub, goed, onClick, actief }: { label: string; waarde: string; sub?: string; goed?: boolean; onClick?: () => void; actief?: boolean }) {
  const inhoud = (
    <>
      <div className="label-mono">{label}</div>
      <div className={`text-lg sm:text-xl font-bold tabular-nums mt-1 ${goed ? 'text-green-700' : 'text-gray-900'} ${onClick ? 'underline decoration-dotted decoration-gray-300 underline-offset-4' : ''}`}>{waarde}</div>
      <div className="text-[11px] text-gray-500 tabular-nums">{sub ?? '\u00a0'}</div>
    </>
  )
  if (!onClick) return <div className="text-right">{inhoud}</div>
  return <button type="button" onClick={onClick} aria-expanded={actief} className={`text-right rounded-xl -m-1.5 p-1.5 hover:bg-gray-50 ${actief ? 'bg-gray-100' : ''}`}>{inhoud}</button>
}

/** Eén maand: alles van die maand meteen open onder de blokjes. */
function MaandOverzicht({ c }: { c: Ctx }) {
  const m = c.plan.maanden.find((x) => x.maand === c.maand)!
  const doel = c.plan.doel.perMaand
  const deel = doel > 0 ? Math.max(0, Math.min(1, m.winst / doel)) : 1
  const deelJaar = c.plan.doel.jaar > 0 ? Math.max(0, Math.min(1, m.cumulatief / c.plan.doel.jaar)) : 1
  const btw = m.btwGefactureerd + m.btwTeFactureren - m.btwAftrekbaar
  // Een maand die voorbij is telt enkel wat gefactureerd is, maar er kan nog iets openstaan.
  const nogOpen = c.data.facturen.filter((f) => !f.gefactureerd && f.maand === m.maand).length
  const naar = (s: Soort) => document.getElementById(`opbouw-${s}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  const q = Math.ceil(Number(m.maand.slice(5, 7)) / 3)
  return (
    <div className="space-y-5">
      <section className="card-base">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="label-mono">{m.winst < 0 ? 'Verlies' : 'Winst'} {maandLabel(m.maand)}</span>
              <Info titel="Winst of verlies van de maand">
                <p>{e0(m.omzetGefactureerd)} gefactureerd + {e0(m.omzetTeFactureren)} nog te factureren − {e0(m.kosten + m.loonkost)} kosten (met budget vennoten en lonen) = {e0(m.winst)}, vóór vennootschapsbelasting.</p>
                <p>Doel per maand: {e0(doel)}{c.plan.doel.eigen ? ` (${e0(c.plan.doel.jaar)} ÷ ${c.plan.maanden.length} maanden)` : ''}.</p>
              </Info>
            </div>
            <div className="mt-2 flex items-baseline gap-2 flex-wrap">
              <span className={`text-3xl sm:text-[40px] leading-none font-bold tracking-tight tabular-nums ${m.winst < 0 ? 'text-red-600' : 'text-green-700'}`}>{e0(m.winst)}</span>
              <span className="text-base sm:text-lg text-gray-400 tabular-nums">/ {e0(doel)}</span>
            </div>
            <span className={`inline-block mt-2 rounded-full px-2.5 py-0.5 text-xs font-medium ${m.doelGehaald ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-700'}`}>
              {m.doelGehaald ? `Doel gehaald, + ${e0(m.winst - doel)}` : `Nog ${e0(doel - m.winst)} te kort`}
            </span>
          </div>
          <Stat label={`Boekjaar t.e.m. ${maandKort(m.maand)}`} waarde={e0(m.cumulatief)} sub={`${pct(deelJaar)} van ${e0(c.plan.doel.jaar)}`} />
        </div>
        <div className="mt-5 space-y-3">
          <Balk label={maandKort(m.maand)} deel={deel} goed={m.doelGehaald} />
          <Balk label={`Boekjaar t.e.m. ${maandKort(m.maand)}`} deel={deelJaar} goed={m.cumulatief >= c.plan.doel.jaar} />
        </div>
      </section>

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <Tegel titel="Gefactureerd" cijfer={e0(m.omzetGefactureerd)} toon={m.omzetGefactureerd > 0 ? 'goed' : undefined} voet="excl. btw" onClick={() => naar('omzet')}
          info={<p>Wat effectief gefactureerd is, excl. btw.</p>} />
        <Tegel titel="Nog te factureren" teken="+" cijfer={e0(m.omzetTeFactureren)} voet={m.omzetTeFactureren ? 'excl. btw' : nogOpen ? `${nogOpen} nog open, telt niet mee` : 'alles gefactureerd'} onClick={() => naar('omzet')}
          info={<p>Wat deze maand nog bij Te factureren staat. Een maand die voorbij is telt enkel wat gefactureerd is: daar staat hier € 0.</p>} />
        <Tegel titel="Kosten" teken="−" cijfer={e0(m.kosten + m.loonkost)} voet={`${e0(m.loonkost)} lonen · ${e0(m.budgetVennoten ?? 0)} budget vennoten`} onClick={() => naar('kosten')}
          info={<p>Alles wat de BV deze maand kost, excl. btw: {e0(m.vasteKosten + m.eenmaligeKosten + m.andereKosten)} kosten{m.vbijdrage ? `, ${e0(m.vbijdrage)} vennootschapsbijdrage` : ''}, {e0(m.budgetVennoten ?? 0)} budget vennoten en {e0(m.loonkost)} lonen ({e0(m.lonen.reduce((t, l) => t + l.netto, 0))} netto).</p>} />
        <Tegel titel="Btw" periode={`Q${q}`} cijfer={e0(Math.abs(btw))} voet={btw < 0 ? 'terug te krijgen' : 'door te storten'} onClick={() => naar('btw')}
          info={<p>Btw op de facturen die deze maand vertrokken en op wat nog te factureren is, min de btw op de kosten. Telt mee in de aangifte van Q{q}.</p>} />
      </div>

      <Verdeling titel={`Waar de omzet van ${MAANDEN[Number(m.maand.slice(5, 7)) - 1]} naartoe gaat`} omzet={m.omzet} kosten={m.kosten - (m.budgetVennoten ?? 0)} budget={m.budgetVennoten ?? 0} lonen={m.loonkost} rest={m.winst} winst={m.winst} />

      {(['winst', 'omzet', 'kosten', 'btw'] as Soort[]).map((s) => <OpbouwPaneel key={s} id={`opbouw-${s}`} soort={s} c={c} />)}
    </div>
  )
}

function Balk({ label, deel, goed }: { label: string; deel: number; goed: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-32 shrink-0 text-xs text-gray-500 truncate">{label}</span>
      <div className="flex-1 h-2.5 rounded-full bg-gray-100 overflow-hidden" role="progressbar" aria-valuenow={Math.round(deel * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div className={`h-full rounded-full ${goed ? 'bg-green-600' : 'bg-gray-900'}`} style={{ width: `${deel * 100}%` }} />
      </div>
      <span className="w-10 shrink-0 text-right text-xs tabular-nums text-gray-700">{pct(deel)}</span>
    </div>
  )
}

// ── Grafiek per maand ───────────────────────────────────────────────────────

type Modus = 'winst' | 'omzet' | 'kosten'
type Stuk = { v: number; klasse: string }

/** Een mooi rond getal voor de stappen op de as. */
function stap(bereik: number) {
  if (!(bereik > 0)) return 1
  const ruw = bereik / 4
  const macht = 10 ** Math.floor(Math.log10(ruw))
  const f = ruw / macht
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * macht
}

const PIXEL = { backgroundImage: 'repeating-linear-gradient(to top, currentColor 0 5px, transparent 5px 7px)' }

function stukken(m: PlanMaand, modus: Modus): Stuk[] {
  if (modus === 'omzet') return [{ v: m.omzetGefactureerd, klasse: 'text-green-600' }, { v: m.omzetTeFactureren, klasse: 'text-green-300' }]
  if (modus === 'kosten') return [{ v: m.kosten + m.loonkost, klasse: 'text-gray-900' }]
  return [{ v: m.winst, klasse: m.winst < 0 ? 'text-red-500' : 'text-green-600' }]
}

/** "46k", "−9,5k", "800": kort genoeg om boven een staaf te passen. */
function kortBedrag(v: number, heel = false): string {
  const a = Math.abs(v)
  const s = a >= 1000 ? `${(a / 1000).toLocaleString('nl-BE', { maximumFractionDigits: a >= 10_000 || heel ? 0 : 1 })}k` : `${Math.round(a)}`
  return v < 0 ? `−${s}` : s
}

function MaandGrafiek({ plan, kiesMaand, lopend }: { plan: JaarPlan; kiesMaand: (m: string) => void; lopend: string | null }) {
  const [modus, setModus] = useState<Modus>('winst')
  const [actief, setActief] = useState<number | null>(null)
  const ms = plan.maanden
  const winstModus = modus === 'winst'
  const data = ms.map((m) => stukken(m, modus))
  // In Winst staat naast de winst ook wat binnenkomt (gefactureerd en nog te factureren).
  const omzetVan = (m: PlanMaand) => m.omzetGefactureerd + m.omzetTeFactureren
  const hoogRuw = Math.max(1, ...data.map((s) => som(s.filter((x) => x.v > 0), (x) => x.v)), ...(winstModus ? [plan.doel.perMaand, ...ms.map(omzetVan)] : []))
  // Wat ruimte bovenaan voor de bedragen boven de staven.
  const hoog = winstModus ? hoogRuw * 1.12 : hoogRuw
  const laag = winstModus ? Math.min(0, ...ms.map((m) => m.winst)) : 0
  const st = stap(hoog - laag)
  const top = Math.ceil(hoog / st) * st
  const bodem = laag < 0 ? Math.floor(laag / st) * st : 0
  const bereik = top - bodem || 1
  const y = (v: number) => ((v - bodem) / bereik) * 100
  const nul = y(0)
  const lijnen: number[] = []
  for (let v = bodem; v <= top + st / 2; v += st) lijnen.push(v)
  const later = (m: PlanMaand) => !lopend || m.maand > lopend

  return (
    <Kaart titel="Per maand"
      info={<>
        <p>{winstModus
          ? `Per maand wat binnenkomt (gefactureerd en nog te factureren, excl. btw) en de winst die overblijft na kosten, budget vennoten en lonen, vóór vennootschapsbelasting. Het bedrag boven de staven is de winst (verlies in het rood). De stippellijn is het doel: ${e0(plan.doel.perMaand)} winst per maand.`
          : modus === 'omzet' ? 'Gefactureerd (groen) en wat nog te factureren is (lichtgroen), excl. btw.' : 'Alles wat de BV kost: kosten, budget vennoten en lonen.'}</p>
        <p>Klik op een maand voor alles van die maand.</p>
      </>}
      rechts={<Schakelaar label="Wat tonen" waarde={modus} onKies={(k) => { setModus(k); setActief(null) }} opties={[{ key: 'winst', label: 'Winst' }, { key: 'omzet', label: 'Omzet' }, { key: 'kosten', label: 'Kosten' }]} />}>
      <div className="flex" onMouseLeave={() => setActief(null)}>
        <div className="relative w-14 shrink-0 h-60 sm:h-72" aria-hidden>
          {lijnen.map((v) => (
             <span key={v} className="absolute right-2 translate-y-1/2 whitespace-nowrap font-mono text-[10px] text-gray-400 tabular-nums" style={{ bottom: `${y(v)}%` }}>{eKort(v)}</span>
          ))}
        </div>
        <div className="relative flex-1 min-w-0">
          <div className="relative h-60 sm:h-72">
            {lijnen.map((v) => <div key={v} aria-hidden className={`absolute inset-x-0 border-t ${v === 0 ? 'border-gray-300' : 'border-gray-100'}`} style={{ bottom: `${y(v)}%` }} />)}
            {winstModus && plan.doel.perMaand > 0 && (
              <div aria-hidden className="absolute inset-x-0 border-t-2 border-dashed border-gray-900/50 z-[1] pointer-events-none" style={{ bottom: `${y(plan.doel.perMaand)}%` }}>
                <span className="absolute right-0 -top-5 font-mono text-[10px] uppercase tracking-wide text-gray-500 bg-white/80 px-1 rounded">Doel {eKort(plan.doel.perMaand)}</span>
              </div>
            )}
            <div className="absolute inset-0 flex gap-1 sm:gap-2">
              {ms.map((m, i) => {
                const s = data[i]
                const plus = s.filter((x) => x.v > 0)
                const totPlus = som(plus, (x) => x.v)
                const min = s.find((x) => x.v < 0)
                const omzet = omzetVan(m)
                const barTop = Math.max(totPlus > 0 ? y(totPlus) : nul, winstModus && omzet > 0 ? y(omzet) : nul)
                const isActief = actief === i
                // In Winst: links wat binnenkomt, rechts de winst. Anders één staaf in het midden.
                const plek = winstModus ? 'left-[52%] w-[38%]' : 'left-1/2 -translate-x-1/2 w-[64%] max-w-[30px]'
                return (
                  <button key={m.maand} type="button"
                    onMouseEnter={() => setActief(i)} onFocus={() => setActief(i)}
                    onClick={() => (actief === i ? kiesMaand(m.maand) : setActief(i))}
                    aria-label={`${maandLabel(m.maand)}: winst ${e0(m.winst)}, gefactureerd ${e0(m.omzetGefactureerd)}, nog te factureren ${e0(m.omzetTeFactureren)}`}
                    className="relative flex-1 h-full min-w-0 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-gray-900" style={{ zIndex: isActief ? 5 : undefined }}>
                    {isActief && <span aria-hidden className="absolute inset-0 rounded-lg bg-gray-100/80" />}
                    {winstModus && omzet > 0 && (
                      <span aria-hidden className="absolute left-[10%] w-[38%] flex flex-col-reverse overflow-hidden rounded-[5px]"
                        style={{ bottom: `${nul}%`, height: `${(omzet / bereik) * 100}%` }}>
                        {m.omzetGefactureerd > 0 && <span className="block w-full shrink-0 text-gray-500" style={{ height: `${(m.omzetGefactureerd / omzet) * 100}%`, ...PIXEL }} />}
                        {m.omzetTeFactureren > 0 && <span className="block w-full shrink-0 text-gray-300" style={{ height: `${(m.omzetTeFactureren / omzet) * 100}%`, ...PIXEL }} />}
                      </span>
                    )}
                    {totPlus > 0 && (
                      <span aria-hidden className={`absolute ${plek} flex flex-col-reverse overflow-hidden rounded-[5px]`}
                        style={{ bottom: `${nul}%`, height: `${((totPlus) / bereik) * 100}%` }}>
                        {plus.map((x, j) => <span key={j} className={`block w-full shrink-0 ${x.klasse}`} style={{ height: `${(x.v / totPlus) * 100}%`, ...PIXEL }} />)}
                      </span>
                    )}
                    {min && (
                      <span aria-hidden className={`absolute ${plek} overflow-hidden rounded-[5px] ${min.klasse}`}
                        style={{ bottom: `${y(min.v)}%`, height: `${(-min.v / bereik) * 100}%`, ...PIXEL }} />
                    )}
                    {winstModus && (m.winst !== 0 || omzet > 0) && (
                      <span aria-hidden className={`absolute inset-x-0 text-center font-mono text-[9px] sm:text-[11px] font-semibold tabular-nums leading-none whitespace-nowrap ${m.winst < 0 ? 'text-red-600' : 'text-green-700'} ${later(m) ? 'opacity-80' : ''}`}
                        style={{ bottom: `calc(${barTop}% + 5px)` }}>
                        <span className="sm:hidden">{kortBedrag(m.winst, true)}</span>
                        <span className="hidden sm:inline">{m.winst < 0 ? '− ' : ''}€ {kortBedrag(Math.abs(m.winst))}</span>
                      </span>
                    )}
                    {isActief && (
                      <span className={`absolute z-10 w-44 rounded-xl border border-gray-200 bg-white px-3 py-2 text-left text-xs shadow-lg pointer-events-none ${barTop > 58 ? 'bottom-1' : 'top-1'} ${i <= 1 ? 'left-0' : i >= ms.length - 2 ? 'right-0' : 'left-1/2 -translate-x-1/2'}`}>
                        <span className="block font-semibold text-gray-900 mb-1 capitalize">{maandLabel(m.maand)}</span>
                        <Regel label="Gefactureerd" v={m.omzetGefactureerd} klasse="text-green-700" />
                        {m.omzetTeFactureren > 0 && <Regel label="Nog te factureren" v={m.omzetTeFactureren} />}
                        <Regel label="Kosten" v={-(m.kosten + m.loonkost)} />
                        <span className={`flex justify-between gap-3 border-t border-gray-100 mt-1 pt-1 font-semibold ${m.winst < 0 ? 'text-red-600' : 'text-green-700'}`}><span>{m.winst < 0 ? 'Verlies' : 'Winst'}</span><span className="tabular-nums">{e0(m.winst)}</span></span>
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="flex gap-1 sm:gap-2 mt-2" aria-hidden>
            {ms.map((m) => (
              <span key={m.maand} className={`flex-1 min-w-0 text-center text-[11px] ${m.maand === lopend ? 'font-semibold text-gray-900' : 'text-gray-500'}`}>{MAANDEN[Number(m.maand.slice(5, 7)) - 1]}</span>
            ))}
          </div>
        </div>
      </div>
      <div className="mt-3 pl-14">
        <Legende items={winstModus
          ? [{ label: 'Gefactureerd', klasse: 'bg-gray-500' }, { label: 'Nog te factureren', klasse: 'bg-gray-300' }, { label: 'Winst', klasse: 'bg-green-600' }, { label: 'Verlies', klasse: 'bg-red-500' }, { label: 'Doel', klasse: 'border-gray-900/50', streep: true }]
          : modus === 'omzet'
            ? [{ label: 'Gefactureerd', klasse: 'bg-green-600' }, { label: 'Nog te factureren', klasse: 'bg-green-300' }]
            : [{ label: 'Kosten, budget vennoten en lonen', klasse: 'bg-gray-900' }]} />
      </div>
    </Kaart>
  )
}

function Regel({ label, v, klasse }: { label: string; v: number; klasse?: string }) {
  return (
    <span className="flex justify-between gap-3 text-gray-500">
      <span>{label}</span>
      <span className={`tabular-nums ${klasse ?? 'text-gray-700'}`}>{v < 0 ? `− ${e0(-v)}` : e0(v)}</span>
    </span>
  )
}

/** Waar de omzet naartoe gaat: een balk per post, tegenover de omzet. */
function Verdeling({ titel, omzet, kosten, budget, lonen, venb, rest, winst }: { titel: string; omzet: number; kosten: number; budget: number; lonen: number; venb?: number; rest: number; winst: number }) {
  const rijen = [
    { label: 'Kosten', v: kosten, k: 'bg-gray-300' },
    { label: 'Budget vennoten', v: budget, k: 'bg-gray-400' },
    { label: 'Lonen vennoten', v: lonen, k: 'bg-gray-600' },
    ...(venb !== undefined ? [{ label: 'Vennootschapsbelasting', v: Math.max(0, venb), k: 'bg-gray-800' }] : []),
    { label: venb !== undefined ? 'Over in de BV' : 'Winst', v: Math.max(0, rest), k: 'bg-green-600' },
  ]
  const totaal = rijen.reduce((t, s) => t + s.v, 0)
  if (!(totaal > 0)) return null
  return (
    <Kaart titel={titel} sub={`${e0(omzet)} omzet`}
      info={<p>Omzet = gefactureerd en verwacht, excl. btw. {venb !== undefined ? 'Over in de BV = de winst na vennootschapsbelasting.' : 'Winst vóór vennootschapsbelasting.'}{winst < 0 ? ` De kosten en lonen zijn hoger dan de omzet: ${e0(-winst)} verlies.` : ''}</p>}>
      <div className="space-y-3">
        {rijen.map((s) => (
          <div key={s.label} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] sm:grid-cols-[12rem_1fr_7rem] items-center gap-3">
            <span className="text-sm text-gray-700 truncate">{s.label}</span>
            <div className="h-2.5 rounded-full bg-gray-100 overflow-hidden">
              <div className={`h-full rounded-full ${s.k}`} style={{ width: `${(s.v / totaal) * 100}%` }} />
            </div>
            <span className="text-sm tabular-nums text-right whitespace-nowrap"><b>{e0(s.v)}</b> <span className="text-xs text-gray-400">{pct(s.v / totaal)}</span></span>
          </div>
        ))}
      </div>
      {winst < 0 && <p className="text-xs text-red-700 mt-3">{e0(-winst)} verlies</p>}
    </Kaart>
  )
}

function MaandTabel({ plan, kiesMaand, lopend }: { plan: JaarPlan; kiesMaand: (m: string) => void; lopend: string | null }) {
  return (
    <Kaart titel="Per maand, in cijfers"
      info={<>
        <p>Gefactureerd + nog te factureren − kosten = winst of verlies, vóór vennootschapsbelasting.</p>
        <p>Nog te factureren telt enkel deze maand en later: is een maand voorbij of alles gefactureerd, dan staat er niets.</p>
        <p>Kosten = jullie kosten, de vennootschapsbijdrage, het budget van de vennoten en hun lonen samen. Klik op een maand voor alles van die maand.</p>
      </>}>
      <div className="overflow-x-auto -mx-4 md:-mx-5">
        <table className="w-full text-sm min-w-[560px]">
          <thead><tr className="border-b border-gray-100">
            <th className="table-th">Maand</th><th className="table-th text-right">Gefactureerd</th><th className="table-th text-right">Nog te factureren</th>
            <th className="table-th text-right">Kosten</th><th className="table-th text-right">Winst / verlies</th>
          </tr></thead>
          <tbody>
            {plan.maanden.map((m) => (
              <tr key={m.maand} onClick={() => kiesMaand(m.maand)} className={`border-t border-gray-100 cursor-pointer hover:bg-gray-50 ${m.voorbij ? '' : 'text-gray-500'}`}>
                <td className="table-td whitespace-nowrap">
                  <button type="button" onClick={(e) => { e.stopPropagation(); kiesMaand(m.maand) }} className="inline-flex items-center gap-2 capitalize font-medium text-gray-900">
                    {m.maand === lopend && <span className="h-1.5 w-1.5 rounded-full bg-gray-900" aria-label="deze maand" />}{maandLabel(m.maand)}
                  </button>
                </td>
                <td className="table-td text-right tabular-nums font-semibold text-green-700">{m.omzetGefactureerd ? e0(m.omzetGefactureerd) : <span className="text-gray-300 font-normal">—</span>}</td>
                <td className="table-td text-right tabular-nums">{m.omzetTeFactureren ? e0(m.omzetTeFactureren) : <span className="text-gray-300">—</span>}</td>
                <td className="table-td text-right tabular-nums">− {e0(m.kosten + m.loonkost)}</td>
                <td className="table-td text-right"><WinstVerlies v={m.winst} /></td>
              </tr>
            ))}
            <tr className="border-t-2 border-gray-200 font-semibold">
              <td className="table-td">Boekjaar</td>
              <td className="table-td text-right tabular-nums text-green-700">{e0(plan.omzetGefactureerd)}</td>
              <td className="table-td text-right tabular-nums">{e0(plan.omzetTeFactureren)}</td>
              <td className="table-td text-right tabular-nums">− {e0(plan.kosten + plan.loonkost)}</td>
              <td className="table-td text-right"><WinstVerlies v={plan.winst} /></td>
            </tr>
          </tbody>
        </table>
      </div>
    </Kaart>
  )
}

/** Winst in het groen, verlies in het rood, als een duidelijk label. */
function WinstVerlies({ v }: { v: number }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-sm font-bold tabular-nums ${v < 0 ? 'bg-red-50 text-red-600' : 'bg-green-50 text-green-700'}`}>
      {v < 0 ? `− ${e0(-v)}` : `+ ${e0(v)}`}
    </span>
  )
}
