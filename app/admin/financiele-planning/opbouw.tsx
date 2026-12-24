'use client'

import { useState } from 'react'
import { ChevronDown, ChevronRight, X } from 'lucide-react'
import type { FiscaleParams } from '@/lib/financieel/planning/belgie'
import { VENNOTEN, type JaarPlan, type PlanInstellingen, type PlanMaand } from '@/lib/financieel/planning/model'
import type { PlanBasis } from '@/lib/financieel/planning/server'
import { kostenPosten, sorteerFacturen, FREQUENTIE_LABEL } from '@/lib/financieel/planning/detail'
import { FactuurRegel } from './facturen'
import type { PlanTab } from './page'
import { Rij, e0, e2, pct, maandLabel, maandKort, datumKort } from './gedeeld'

/**
 * De opbouw achter elk blokje: per factuur, per kost, per loon. Telt altijd op
 * tot het bedrag op het blokje (zelfde bron: de maanden van het plan).
 */

export type Ctx = {
  data: PlanBasis
  plan: JaarPlan
  inst: PlanInstellingen
  p: FiscaleParams & { eigenJaar: boolean; gevraagd: number }
  pVenb: FiscaleParams
  /** De gekozen maand (JJJJ-MM), of null = het hele boekjaar. */
  maand: string | null
  kiesMaand: (m: string | null) => void
  kiesTab: (t: PlanTab) => void
}

export type Soort = 'omzet' | 'kosten' | 'lonen' | 'winst' | 'venb' | 'na' | 'btw' | 'pot'

export const periodeMaanden = (c: Ctx): PlanMaand[] => c.plan.maanden.filter((m) => !c.maand || m.maand === c.maand)
export const periodeNaam = (c: Ctx) => (c.maand ? maandLabel(c.maand) : `boekjaar ${c.data.jaar}`)
const som = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((t, x) => t + f(x), 0)

/** Vanaf welk boekjaar VVPR-bis het verlaagde tarief krijgt (het boekjaar van de inbreng = het eerste). */
export function vvprVanafLabel(c: Ctx): number | null {
  const later = c.plan.uitkeren.vvpr_bis.later
  if (!later) return null
  const nr = later.naInbreng + 1
  return c.data.boekjaren.find((b) => b.nr === nr)?.label ?? c.data.jaar + (nr - c.data.boekjaarNr)
}

const TITEL: Record<Soort, string> = {
  omzet: 'Zo kom je aan de omzet', kosten: 'Zo kom je aan de kosten', lonen: 'Zo kom je aan de lonen', winst: 'Zo kom je aan de winst',
  venb: 'Zo kom je aan de vennootschapsbelasting', na: 'Wat er na belasting overblijft', btw: 'Zo kom je aan de btw', pot: 'Wat er in de pot zit',
}

/** Paneel onder de blokjes, met de opbouw van één blokje. */
export function OpbouwPaneel({ soort, c, sluit, id }: { soort: Soort; c: Ctx; sluit?: () => void; id?: string }) {
  return (
    <section id={id} className="card-base scroll-mt-24">
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="min-w-0">
          <h2 className="font-semibold text-gray-900">{TITEL[soort]}</h2>
          <div className="text-xs text-gray-500 mt-0.5 first-letter:uppercase">{periodeNaam(c)}</div>
        </div>
        {sluit && <button type="button" onClick={sluit} className="h-8 w-8 inline-flex items-center justify-center rounded-full hover:bg-gray-100" aria-label="Sluiten"><X className="h-4 w-4" /></button>}
      </div>
      {soort === 'omzet' && <OmzetOpbouw c={c} />}
      {soort === 'kosten' && <KostenOpbouw c={c} />}
      {soort === 'lonen' && <LonenOpbouw c={c} />}
      {soort === 'winst' && <WinstOpbouw c={c} />}
      {soort === 'venb' && <VenbOpbouw c={c} />}
      {soort === 'na' && <NaBelastingOpbouw c={c} />}
      {soort === 'btw' && <BtwOpbouw c={c} />}
      {soort === 'pot' && <PotOpbouw c={c} />}
    </section>
  )
}

/** Een groep per maand: in het boekjaar ingeklapt (klik = openen), bij één maand meteen open. */
function PerMaand<T>({ c, rijen, maandVan, bedragVan, render, leeg }: {
  c: Ctx; rijen: T[]; maandVan: (r: T) => string; bedragVan: (r: T) => number; render: (r: T, i: number) => React.ReactNode; leeg: string
}) {
  const [open, setOpen] = useState<Set<string>>(new Set())
  if (!rijen.length) return <p className="text-sm text-gray-500">{leeg}</p>
  if (c.maand) return <div className="divide-y divide-gray-100">{rijen.map(render)}</div>
  const maanden = c.data.boekjaar.maanden.filter((m) => rijen.some((r) => maandVan(r) === m))
  return (
    <div className="divide-y divide-gray-100 rounded-xl border border-gray-100">
      {maanden.map((m) => {
        const van = rijen.filter((r) => maandVan(r) === m)
        const isOpen = open.has(m)
        return (
          <div key={m}>
            <div className="flex items-center gap-2 px-2 py-2">
              <button type="button" onClick={() => setOpen((s) => { const n = new Set(s); if (n.has(m)) n.delete(m); else n.add(m); return n })}
                className="flex-1 min-w-0 flex items-center gap-2 text-left text-sm" aria-expanded={isOpen}>
                {isOpen ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
                <span className="font-medium capitalize">{maandLabel(m)}</span>
                <span className="text-xs text-gray-400">{van.length}</span>
              </button>
              <span className="text-sm font-semibold tabular-nums">{e0(som(van, bedragVan))}</span>
              <button type="button" onClick={() => c.kiesMaand(m)} className="text-[11px] text-gray-500 underline whitespace-nowrap">enkel deze maand</button>
            </div>
            {isOpen && <div className="divide-y divide-gray-100 border-t border-gray-100 bg-gray-50/40 px-2">{van.map(render)}</div>}
          </div>
        )
      })}
    </div>
  )
}

function Totaal({ label, bedrag }: { label: string; bedrag: number }) {
  return <div className="flex justify-between gap-3 border-t-2 border-gray-300 mt-2 pt-2 text-sm font-semibold"><span>{label}</span><span className="tabular-nums">{e0(bedrag)}</span></div>
}

function Kop({ children }: { children: React.ReactNode }) {
  return <h3 className="label-mono mt-4 mb-1.5 first:mt-0">{children}</h3>
}

// ── Omzet ────────────────────────────────────────────────────────────────────

function OmzetOpbouw({ c }: { c: Ctx }) {
  const ms = periodeMaanden(c)
  const set = new Set(ms.map((m) => m.maand))
  const alle = sorteerFacturen(c.data.facturen.filter((r) => set.has(r.maand)))
  // Een voorbije maand telt enkel wat gefactureerd is: verwacht is deze maand en later.
  const lopend = c.data.vandaag.slice(0, 7)
  const gefactureerd = alle.filter((r) => r.gefactureerd), verwacht = alle.filter((r) => !r.gefactureerd && r.maand >= lopend)
  const kantoor = ms.filter((m) => (c.data.kantoorOmzet[m.maand] ?? 0) > 0)
  const gef = som(ms, (m) => m.omzetGefactureerd), open = som(ms, (m) => m.omzetTeFactureren)
  // Eén maand of nog niets gefactureerd: de verwachte omzet staat meteen open.
  const [toonVerwacht, setToonVerwacht] = useState(!!c.maand || gefactureerd.length === 0)
  return (
    <div>
      <div className="flex items-end justify-between gap-3 flex-wrap mb-3">
        <div>
          <div className="text-[11px] text-gray-500">Omzet, gefactureerd</div>
          <div className={`text-2xl sm:text-3xl font-bold tabular-nums ${gef > 0 ? 'text-green-700' : ''}`}>{e0(gef)}</div>
        </div>
        {open > 0 && <div className="text-right text-xs text-gray-500">Verwachte omzet<br /><span className="tabular-nums text-gray-700">+ {e0(open)} nog te factureren</span></div>}
      </div>
      {c.data.uitgesloten.aantal > 0 && (
        <p className="text-xs text-gray-500 mb-2">
          Facturen uit de oude boekhouding (vóór de eerste factuur via Peppol) tellen enkel als je ze zelf invoert.{' '}
          <button type="button" onClick={() => c.kiesTab('facturen')} className="underline text-gray-900">Naar Facturen</button>
        </p>
      )}
      <PerMaand c={c} rijen={gefactureerd} maandVan={(r) => r.maand} bedragVan={(r) => r.bedrag} leeg="Nog niets gefactureerd in deze periode."
        render={(r, i) => <FactuurRegel key={`${r.bron}-${r.id}-${r.maand}-${i}`} c={c} f={r} />} />
      {kantoor.length > 0 && (
        <>
          <Kop>Kantoor</Kop>
          {kantoor.map((m) => <Rij key={m.maand} label={`Samenwerkingen in het Kantoor, ${maandLabel(m.maand)}`} bedrag={e0(c.data.kantoorOmzet[m.maand])} />)}
        </>
      )}
      <div className="flex justify-between gap-3 border-t border-gray-200 mt-2 pt-2 text-sm font-semibold text-green-700"><span>Gefactureerd</span><span className="tabular-nums">{e0(gef)}</span></div>
      {verwacht.length > 0 && (
        <div className="mt-3">
          <button type="button" onClick={() => setToonVerwacht((x) => !x)} className="text-xs text-gray-500 hover:text-gray-900 inline-flex items-center gap-1">
            {toonVerwacht ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            Verwachte omzet: {verwacht.length} {verwacht.length === 1 ? 'factuur' : 'facturen'} nog te factureren ({e0(open)})
          </button>
          {toonVerwacht && (
            <div className="mt-1 opacity-75">
              <PerMaand c={c} rijen={verwacht} maandVan={(r) => r.maand} bedragVan={(r) => r.bedrag} leeg=""
                render={(r, i) => <FactuurRegel key={`v-${r.bron}-${r.id}-${r.maand}-${i}`} c={c} f={r} />} />
            </div>
          )}
        </div>
      )}
      <Totaal label={open > 0 ? 'Omzet met de verwachte omzet, excl. btw' : 'Omzet, excl. btw'} bedrag={gef + open} />
    </div>
  )
}

// ── Kosten ───────────────────────────────────────────────────────────────────

function KostenOpbouw({ c }: { c: Ctx }) {
  const ms = periodeMaanden(c)
  const maanden = ms.map((m) => m.maand)
  const set = new Set(maanden)
  const posten = kostenPosten(c.data.costs, maanden)
  const vast = posten.filter((p) => p.soort === 'vast'), eenmalig = posten.filter((p) => p.soort === 'eenmalig')
  const bijFacturen = c.data.factuurKosten.filter((r) => set.has(r.maand)).sort((a, b) => a.maand.localeCompare(b.maand))
  const kantoor = ms.filter((m) => (c.data.kantoorKost[m.maand] ?? 0) > 0)
  const setters = ms.filter((m) => (c.data.setters[m.maand] ?? 0) > 0)
  const vb = c.plan.vbijdragen.filter((v) => set.has(v.dag.slice(0, 7)))
  const budget = c.data.vennootBudget.filter((r) => set.has(r.maand) && (r.kost > 0 || r.besteed > 0))
  const totaal = som(ms, (m) => m.kosten)
  const leeg = !posten.length && !bijFacturen.length && !kantoor.length && !setters.length && !vb.some((v) => v.telt) && !budget.length
  return (
    <div>
      {leeg && (
        <p className="text-sm text-gray-500 mb-2">Nog geen kosten in deze periode. <button type="button" onClick={() => c.kiesTab('kosten')} className="underline text-gray-900">Kosten toevoegen</button></p>
      )}
      {vast.length > 0 && <><Kop>Vaste kosten</Kop>
        {vast.map((p) => (
          <Rij key={p.id} label={<>{p.naam} <span className="text-gray-400">· {p.categorie}</span></>} bedrag={e0(p.totaal)}
            sub={p.frequentie && p.frequentie !== 'monthly'
              ? `${e2(p.bedrag)} ${FREQUENTIE_LABEL[p.frequentie] ?? ''} = ${e2(p.perMaand)} per maand${p.maanden.length > 1 ? ` × ${p.maanden.length} maanden` : ''}`
              : `${e2(p.perMaand)} per maand${p.maanden.length > 1 ? ` × ${p.maanden.length} maanden` : ''}`} />
        ))}</>}
      {eenmalig.length > 0 && <><Kop>Eenmalige kosten</Kop>
        {eenmalig.map((p) => <Rij key={p.id} label={<>{p.naam} <span className="text-gray-400">· {p.categorie}</span></>} sub={p.datum ? datumKort(p.datum) : undefined} bedrag={e0(p.totaal)} />)}</>}
      {bijFacturen.length > 0 && <><Kop>Kosten bij facturen</Kop>
        <PerMaand c={c} rijen={bijFacturen} maandVan={(r) => r.maand} bedragVan={(r) => r.bedrag} leeg=""
          render={(r, i) => (
            <div key={`${r.invoice_id ?? r.recurring_id}-${i}`} className="flex items-start gap-3 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <div className="font-medium truncate">{r.omschrijving}{r.leverancier ? <span className="text-gray-400 font-normal"> · {r.leverancier}</span> : null}</div>
                <div className="text-xs text-gray-500 truncate">{c.data.klanten[r.client_id ?? ''] || 'Zonder klant'}{r.factuur ? ` · ${r.factuur}` : ''}</div>
              </div>
              <span className="tabular-nums font-semibold shrink-0">{e2(r.bedrag)}</span>
            </div>
          )} /></>}
      {budget.length > 0 && <><Kop>Budget vennoten</Kop>
        <PerMaand c={c} rijen={budget} maandVan={(r) => r.maand} bedragVan={(r) => r.kost} leeg=""
          render={(r, i) => (
            <div key={`${r.maand}-${r.vennoot}-${i}`} className="flex items-start gap-3 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <div className="font-medium">{c.data.vennootNamen[r.vennoot] || r.vennoot}</div>
                <div className="text-xs text-gray-500">
                  {r.soort === 'besteed'
                    ? `${e2(r.besteed)} uitgegeven van ${e2(r.over + r.budget + r.extra)}${r.over + r.budget + r.extra - r.besteed > 0.005 ? `, ${e2(r.over + r.budget + r.extra - r.besteed)} schuift door` : r.over + r.budget + r.extra - r.besteed < -0.005 ? `, ${e2(r.besteed - r.over - r.budget - r.extra)} te veel` : ''}`
                    : `heel het budget: ${e2(r.budget)}${r.over ? ` ${r.over > 0 ? '+' : '−'} ${e2(Math.abs(r.over))} van vorige maanden` : ''}${r.extra ? ` + ${e2(r.extra)} extra` : ''}${r.besteed ? ` · al ${e2(r.besteed)} uitgegeven` : ''}`}
                  {r.inKosten > 0 && ` · ${e2(r.inKosten)} staat al bij de kosten`}
                </div>
              </div>
              <span className="tabular-nums font-semibold shrink-0">{e2(r.kost)}</span>
            </div>
          )} /></>}
      {kantoor.length > 0 && <><Kop>Kantoor</Kop>{kantoor.map((m) => <Rij key={m.maand} label={maandLabel(m.maand)} bedrag={e0(c.data.kantoorKost[m.maand])} />)}</>}
      {setters.length > 0 && <><Kop>Appointment setters</Kop>{setters.map((m) => <Rij key={m.maand} label={maandLabel(m.maand)} bedrag={e0(c.data.setters[m.maand])} />)}</>}
      {vb.length > 0 && <><Kop>Vennootschapsbijdrage</Kop>
        {vb.map((v) => <Rij key={v.jaar} label={`Bijdragejaar ${v.jaar}`} sub={v.viaKosten ? `uiterlijk ${datumKort(v.dag)}; telt niet apart, betaald staat ze bij de kosten` : v.telt ? `uiterlijk ${datumKort(v.dag)} aan het sociaal verzekeringsfonds` : 'vrijstelling bevestigd (Instellingen): telt niet mee'} bedrag={v.telt ? e2(v.bedrag) : '—'} />)}</>}
      <Totaal label="Kosten, excl. btw" bedrag={totaal} />
      <p className="text-[11px] text-gray-500 mt-2">De lonen van de vennoten staan apart (blokje Lonen). Budget vennoten: een maand die voorbij is telt wat uitgegeven werd en wat overblijft schuift door; deze maand en later telt het hele budget. Vaste kosten tellen in elke maand waarin ze lopen; een kost per kwartaal of per jaar wordt over de maanden verdeeld.</p>
    </div>
  )
}

// ── Lonen ────────────────────────────────────────────────────────────────────

function LonenOpbouw({ c }: { c: Ctx }) {
  const ms = periodeMaanden(c)
  const totaal = som(ms, (m) => m.loonkost)
  return (
    <div>
      {VENNOTEN.map((v) => {
        // Opeenvolgende maanden met hetzelfde nettoloon samen.
        const stukken: { van: string; tot: string; netto: number; kost: number; n: number }[] = []
        for (const m of ms) {
          const l = m.lonen.find((x) => x.key === v.key)!
          const vorige = stukken[stukken.length - 1]
          if (vorige && vorige.netto === l.netto) { vorige.tot = m.maand; vorige.n++ } else stukken.push({ van: m.maand, tot: m.maand, netto: l.netto, kost: l.kost, n: 1 })
        }
        const kost = som(stukken, (s) => s.kost * s.n)
        const jaar = c.plan.vennoten.find((x) => x.key === v.key)!
        return (
          <div key={v.key} className="mb-3">
            <Kop>{v.naam}</Kop>
            {stukken.map((s) => (
              <Rij key={s.van} label={s.netto ? `${s.van === s.tot ? maandKort(s.van) : `${maandKort(s.van)} tot ${maandKort(s.tot)}`}: ${e0(s.netto)} netto per maand` : `${s.van === s.tot ? maandKort(s.van) : `${maandKort(s.van)} tot ${maandKort(s.tot)}`}: geen loon`}
                sub={s.netto ? `kost de BV ${e2(s.kost)} bruto per maand${s.n > 1 ? ` × ${s.n} maanden` : ''}` : undefined} bedrag={e0(s.kost * s.n)} />
            ))}
            {!c.maand && kost > 0 && (
              <div className="text-[11px] text-gray-500 pl-1">Van {e0(jaar.brutoJaar)} bruto: {e0(jaar.loon.sociaal.totaal)} sociale bijdragen en {e0(jaar.loon.pb.totaal)} personenbelasting, {e0(jaar.loon.netto)} netto privé.</div>
            )}
          </div>
        )
      })}
      <Totaal label="Lonen vennoten, kost voor de BV" bedrag={totaal} />
      <p className="text-[11px] text-gray-500 mt-2">Bruto = wat het nettoloon de BV kost: een vennoot is bedrijfsleider (geen werkgeversbijdrage). Uit dat bruto betaal je zelf de sociale bijdragen en de personenbelasting. Lonen aanpassen: <button type="button" onClick={() => c.kiesTab('lonen')} className="underline">Lonen</button>.</p>
    </div>
  )
}

// ── Winst ────────────────────────────────────────────────────────────────────

function WinstOpbouw({ c }: { c: Ctx }) {
  const ms = periodeMaanden(c)
  const gef = som(ms, (m) => m.omzetGefactureerd), open = som(ms, (m) => m.omzetTeFactureren), winst = som(ms, (m) => m.winst)
  const doel = c.plan.doel.perMaand * ms.length
  return (
    <div className="max-w-xl">
      <Rij label={<span className="text-green-700">Gefactureerd</span>} bedrag={e0(gef)} />
      {open > 0 && <Rij label="Verwachte omzet (nog te factureren)" bedrag={e0(open)} />}
      {som(ms, (m) => m.interneKosten) > 0 && <Rij label="Kosten bij facturen" bedrag={e0(som(ms, (m) => m.interneKosten))} min />}
      <Rij label="Vaste kosten" bedrag={e0(som(ms, (m) => m.vasteKosten))} min />
      <Rij label="Eenmalige kosten" bedrag={e0(som(ms, (m) => m.eenmaligeKosten))} min />
      {som(ms, (m) => m.andereKosten) > 0 && <Rij label="Kantoor en appointment setters" bedrag={e0(som(ms, (m) => m.andereKosten))} min />}
      {som(ms, (m) => m.vbijdrage) > 0 && <Rij label="Vennootschapsbijdrage" bedrag={e0(som(ms, (m) => m.vbijdrage))} min />}
      {som(ms, (m) => m.budgetVennoten ?? 0) > 0 && <Rij label="Budget vennoten" bedrag={e0(som(ms, (m) => m.budgetVennoten ?? 0))} min />}
      <Rij label="Lonen vennoten (kost BV)" bedrag={e0(som(ms, (m) => m.loonkost))} min />
      <Rij label="Winst vóór vennootschapsbelasting" bedrag={e0(winst)} sterk />
      <div className={`mt-3 rounded-lg px-3 py-2 text-sm ${winst >= doel ? 'bg-green-50 text-green-800' : 'bg-gray-50 text-gray-700'}`}>
        Doel: {e0(c.plan.doel.perMaand)} per maand{ms.length > 1 ? ` × ${ms.length} maanden = ${e0(doel)}` : ''}. {winst >= doel ? `Gehaald, ${e0(winst - doel)} erboven.` : `Nog ${e0(doel - winst)} te kort.`}
        {!c.maand && ` ${c.plan.doel.maandenGehaald} van de ${ms.length} maanden halen het doel.`}
      </div>
    </div>
  )
}

// ── Vennootschapsbelasting ──────────────────────────────────────────────────

function VenbOpbouw({ c }: { c: Ctx }) {
  const v = c.plan.venb
  const pv = c.pVenb.venb
  const w = Math.max(0, v.winst)
  const laag = v.kmo.kmo ? Math.min(w, pv.kmo_grens) : 0
  const hoog = w - laag
  return (
    <div className="max-w-xl">
      <Rij label={`Winst vóór belasting, boekjaar ${c.data.jaar}`} bedrag={e0(v.winst)} />
      {v.winst <= 0 ? <p className="text-sm text-gray-600 mt-2">Geen winst: geen vennootschapsbelasting.</p> : (
        <>
          {laag > 0 && <Rij label={`${pct(pv.kmo_pct)} op de eerste ${e0(laag)}`} bedrag={e0(laag * pv.kmo_pct)} />}
          {hoog > 0 && <Rij label={`${pct(pv.normaal_pct)} op ${laag > 0 ? 'de rest, ' : ''}${e0(hoog)}`} bedrag={e0(hoog * pv.normaal_pct)} />}
          <Rij label="Vennootschapsbelasting" bedrag={e0(v.belasting)} sterk />
        </>
      )}
      <p className={`mt-3 text-xs rounded-lg px-3 py-2 ${v.kmo.kmo ? 'bg-gray-50 text-gray-700' : 'bg-amber-50 text-amber-900 border border-amber-200'}`}>{v.kmo.reden} Aanslagjaar {c.data.aanslagjaar}. De voorwaarden voor {pct(pv.kmo_pct)} staan bij <button type="button" onClick={() => c.kiesTab('belastingen')} className="underline">Belastingen</button>.</p>
    </div>
  )
}

function NaBelastingOpbouw({ c }: { c: Ctx }) {
  const v = c.plan.venb
  const u = c.plan.uitkeren
  const vanaf = vvprVanafLabel(c)
  return (
    <div className="max-w-xl">
      <Rij label="Winst vóór belasting" bedrag={e0(v.winst)} />
      <Rij label="Vennootschapsbelasting" bedrag={e0(v.belasting)} min />
      <Rij label="Winst na belasting" bedrag={e0(v.naBelasting)} sterk />
      {v.naBelasting > 0 && (
        <>
          <Kop>Wat je er privé van overhoudt als je ze uitkeert</Kop>
          <Rij label="Gewoon dividend" sub={`${pct(u.dividend.tarief)} roerende voorheffing`} bedrag={e0(u.dividend.netto)} />
          {c.inst.vvpr_bis !== false && <Rij label="Dividend met VVPR-bis" sub={u.vvpr_bis.later ? `${pct(u.vvpr_bis.later.tarief)} vanaf de winstverdeling van boekjaar ${vanaf ?? ''}; nu nog ${pct(u.vvpr_bis.tarief)}` : `${pct(u.vvpr_bis.tarief)}`} bedrag={e0(u.vvpr_bis.later ? u.vvpr_bis.later.netto : u.vvpr_bis.netto)} />}
          <Rij label="Liquidatiereserve" sub={`10% nu, 9,8% bij uitkeren na 3 jaar (samen ${pct(u.liquidatiereserve.tarief, 1)})`} bedrag={e0(u.liquidatiereserve.netto)} />
          <p className="text-[11px] text-gray-500 mt-2">Laat je de winst in de BV staan, dan betaal je enkel de vennootschapsbelasting tot je uitkeert. Meer bij <button type="button" onClick={() => c.kiesTab('belastingen')} className="underline">Belastingen</button> en <button type="button" onClick={() => c.kiesTab('advies')} className="underline">Advies</button>.</p>
        </>
      )}
    </div>
  )
}

// ── Btw ──────────────────────────────────────────────────────────────────────

function BtwOpbouw({ c }: { c: Ctx }) {
  const ms = periodeMaanden(c)
  const posten = kostenPosten(c.data.costs, ms.map((m) => m.maand)).filter((p) => p.btw > 0)
  const gef = som(ms, (m) => m.btwGefactureerd), open = som(ms, (m) => m.btwTeFactureren), terug = som(ms, (m) => m.btwAftrekbaar)
  const kw = c.maand ? c.plan.kwartalen.find((k) => k.jaar === Number(c.maand!.slice(0, 4)) && k.q === Math.ceil(Number(c.maand!.slice(5, 7)) / 3)) : null
  return (
    <div className="max-w-xl">
      <Rij label="Btw op gefactureerde facturen" bedrag={e0(gef)} />
      <Rij label="Btw op nog te factureren" bedrag={e0(open)} />
      <Rij label="Btw terug op kosten" bedrag={e0(terug)} min />
      {posten.map((p) => <Rij key={p.id} label={<span className="text-gray-500 pl-3">{p.naam}</span>} sub={<span className="pl-3">{p.btwPct}% op {e0(p.totaal)}</span>} bedrag={e0(p.btw)} />)}
      <Rij label={gef + open - terug < 0 ? 'Terug te krijgen' : 'Te betalen'} bedrag={e0(Math.abs(gef + open - terug))} sterk />
      {kw && <p className="text-xs text-gray-600 mt-2">Telt mee in de aangifte van Q{kw.q} {kw.jaar}: te betalen tegen {datumKort(kw.betalenOp)} (heel het kwartaal: {e0(kw.teBetalen)}).</p>}
      <p className="text-[11px] text-gray-500 mt-2">Btw is nooit omzet of kost: ze gaat door naar de staat. Kosten bij facturen hebben geen btw-bedrag in de app en tellen hier niet mee.</p>
    </div>
  )
}

function PotOpbouw({ c }: { c: Ctx }) {
  const tot = c.maand ?? c.plan.maanden[c.plan.maanden.length - 1]?.maand
  const ms = c.plan.maanden.filter((m) => !tot || m.maand <= tot)
  return (
    <div className="max-w-xl">
      {ms.map((m) => <Rij key={m.maand} label={maandLabel(m.maand)} sub={`in de pot: ${e0(m.cumulatief)}`} bedrag={`${m.winst < 0 ? '− ' : ''}${e0(Math.abs(m.winst))}`} />)}
      <Totaal label={`In de pot sinds ${datumKort(c.data.boekjaar.start)}`} bedrag={ms[ms.length - 1]?.cumulatief ?? 0} />
      <p className="text-[11px] text-gray-500 mt-2">De winst van elke maand opgeteld vanaf het begin van het boekjaar, vóór vennootschapsbelasting.</p>
    </div>
  )
}
