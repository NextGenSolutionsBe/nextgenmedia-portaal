'use client'

import { useState } from 'react'
import { ChevronDown, ChevronRight, X } from 'lucide-react'
import type { FiscaleParams } from '@/lib/financieel/planning/belgie'
import { VENNOTEN, type JaarPlan, type PlanInstellingen, type PlanMaand } from '@/lib/financieel/planning/model'
import type { PlanBasis } from '@/lib/financieel/planning/server'
import { kostenPosten, factuurSleutel, sorteerFacturen, FREQUENTIE_LABEL, type PlanFactuur } from '@/lib/financieel/planning/detail'
import { FactuurRegel } from './facturen'
import type { PlanTab } from './page'
import { Info, Rij, e0, e2, pct, maandLabel, maandKort, datumKort } from './gedeeld'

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
  /** Enkel de maanden tot en met deze maand (de stand van vandaag op het Overzicht). */
  tot?: string | null
  kiesMaand: (m: string | null) => void
  kiesTab: (t: PlanTab) => void
}

export type Soort = 'omzet' | 'kosten' | 'lonen' | 'winst' | 'venb' | 'na' | 'btw'

export const periodeMaanden = (c: Ctx): PlanMaand[] => c.plan.maanden.filter((m) => (!c.maand || m.maand === c.maand) && (!c.tot || m.maand <= c.tot))
export const periodeNaam = (c: Ctx) => (c.maand ? maandLabel(c.maand) : c.tot ? `tot en met ${maandLabel(c.tot)}` : `boekjaar ${c.data.jaar}`)
/** De vennootschapsbelasting van de periode: tot nu, of heel het boekjaar. */
const venbVan = (c: Ctx) => (c.tot && !c.maand ? c.plan.nu.venb : c.plan.venb)
const som = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((t, x) => t + f(x), 0)

/** Vanaf welk boekjaar VVPR-bis het verlaagde tarief krijgt (het boekjaar van de inbreng = het eerste). */
export function vvprVanafLabel(c: Ctx): number | null {
  const later = c.plan.uitkeren.vvpr_bis.later
  if (!later) return null
  const nr = later.naInbreng + 1
  return c.data.boekjaren.find((b) => b.nr === nr)?.label ?? c.data.jaar + (nr - c.data.boekjaarNr)
}

const TITEL: Record<Soort, string> = {
  omzet: 'Omzet', kosten: 'Kosten', lonen: 'Lonen vennoten', winst: 'Winst',
  venb: 'Vennootschapsbelasting', na: 'Na belasting', btw: 'Btw',
}

/** De uitleg achter het i-bolletje van elk paneel. */
function uitleg(soort: Soort, c: Ctx): React.ReactNode {
  const naar = (t: PlanTab, label: string) => <button type="button" onClick={() => c.kiesTab(t)}>{label}</button>
  switch (soort) {
    case 'omzet': return <>
      <p>Gefactureerd = wat via Peppol of uit de app vertrok, plus wat je zelf invoerde bij Facturen (van vóór de eerste factuur via Peppol).</p>
      <p>Nog te factureren = wat nog bij Te factureren staat, deze maand en later. Een maand die voorbij is telt enkel wat gefactureerd is: dan valt dit weg.</p>
      {c.data.uitgesloten.aantal > 0 && <p>Facturen uit de oude boekhouding tellen enkel als je ze zelf invoert. {naar('facturen', 'Naar Facturen')}</p>}
    </>
    case 'kosten': return <>
      <p>Vaste kosten tellen in elke maand waarin ze lopen; een kost per kwartaal of per jaar wordt over de maanden verdeeld.</p>
      <p>Budget vennoten: een maand die voorbij is telt wat uitgegeven werd, wat overblijft schuift door. Deze maand en later telt het hele budget.</p>
      <p>Onderaan de lonen van de vennoten: samen is dat alles wat de BV kost.</p>
    </>
    case 'lonen': return <>
      <p>Bruto = wat het nettoloon de BV kost. Een vennoot is bedrijfsleider: geen werkgeversbijdrage. Uit dat bruto betaal je zelf de sociale bijdragen en de personenbelasting.</p>
      <p>Aanpassen bij {naar('lonen', 'Lonen')}.</p>
    </>
    case 'winst': return <p>Omzet (gefactureerd en verwacht) min kosten, budget vennoten en lonen, vóór vennootschapsbelasting.</p>
    case 'venb': case 'na': return <>
      <p>{venbVan(c).kmo.reden} Aanslagjaar {c.data.aanslagjaar}.</p>
      {c.tot && <p>Gerekend op de winst tot en met {maandLabel(c.tot)}, alsof het boekjaar dan sluit. Wat privé overblijft per manier van uitkeren staat bij heel het boekjaar.</p>}
      <p>Laat je de winst in de BV staan, dan betaal je enkel de vennootschapsbelasting tot je uitkeert. Meer bij {naar('belastingen', 'Belastingen')} en {naar('advies', 'Advies')}.</p>
    </>
    case 'btw': return <p>Btw is nooit omzet of kost: ze gaat door naar de staat. Kosten bij facturen hebben geen btw-bedrag in de app en tellen hier niet mee.</p>
  }
}

/** Paneel onder de blokjes, met de opbouw van één blokje. */
export function OpbouwPaneel({ soort, c, sluit, id }: { soort: Soort; c: Ctx; sluit?: () => void; id?: string }) {
  return (
    <section id={id} className="card-base scroll-mt-24">
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="min-w-0 flex items-center gap-2 flex-wrap">
          <h2 className="font-semibold text-gray-900">{TITEL[soort]}</h2>
          <Info titel={TITEL[soort]}>{uitleg(soort, c)}</Info>
          <span className="label-mono">{periodeNaam(c)}</span>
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

function Kop({ children, info }: { children: React.ReactNode; info?: React.ReactNode }) {
  return <h3 className="label-mono mt-4 mb-1.5 first:mt-0 flex items-center gap-1.5">{children}{info && <Info>{info}</Info>}</h3>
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
          <div className="label-mono">Gefactureerd</div>
          <div className={`text-2xl sm:text-3xl font-bold tabular-nums mt-1 ${gef > 0 ? 'text-green-700' : ''}`}>{e0(gef)}</div>
        </div>
        {open > 0 && <div className="text-right"><div className="label-mono">Nog te factureren</div><div className="text-lg font-semibold tabular-nums text-gray-500 mt-1">+ {e0(open)}</div></div>}
      </div>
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
            Nog te factureren: {verwacht.length} {verwacht.length === 1 ? 'factuur' : 'facturen'} ({e0(open)})
          </button>
          {toonVerwacht && (
            <div className="mt-1 opacity-75">
              <PerMaand c={c} rijen={verwacht} maandVan={(r) => r.maand} bedragVan={(r) => r.bedrag} leeg=""
                render={(r, i) => <FactuurRegel key={`v-${r.bron}-${r.id}-${r.maand}-${i}`} c={c} f={r} />} />
            </div>
          )}
        </div>
      )}
      <Totaal label={open > 0 ? 'Omzet met wat nog te factureren is, excl. btw' : 'Omzet, excl. btw'} bedrag={gef + open} />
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
  const loonkost = som(ms, (m) => m.loonkost)
  const leeg = !posten.length && !bijFacturen.length && !kantoor.length && !setters.length && !vb.some((v) => v.telt) && !budget.length
  return (
    <div>
      {leeg && (
        <p className="text-sm text-gray-500 mb-2">Nog geen kosten in deze periode. <button type="button" onClick={() => c.kiesTab('kosten')} className="underline text-gray-900">Kosten toevoegen</button></p>
      )}
      {vast.length > 0 && <><Kop>Vaste kosten</Kop>
        {vast.map((p) => (
          <Rij key={p.id} label={<>{p.naam} <span className="text-gray-400">· {p.categorie}</span></>} bedrag={e0(p.totaal)}
            uitleg={p.frequentie && p.frequentie !== 'monthly'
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
                <div className="font-medium inline-flex items-center gap-1.5">{c.data.vennootNamen[r.vennoot] || r.vennoot}<Info><span className="block first-letter:uppercase">
                  {r.soort === 'besteed'
                    ? `${e2(r.besteed)} uitgegeven van ${e2(r.over + r.budget + r.extra)}${r.over + r.budget + r.extra - r.besteed > 0.005 ? `, ${e2(r.over + r.budget + r.extra - r.besteed)} schuift door` : r.over + r.budget + r.extra - r.besteed < -0.005 ? `, ${e2(r.besteed - r.over - r.budget - r.extra)} te veel` : ''}`
                    : `heel het budget: ${e2(r.budget)}${r.over ? ` ${r.over > 0 ? '+' : '−'} ${e2(Math.abs(r.over))} van vorige maanden` : ''}${r.extra ? ` + ${e2(r.extra)} extra` : ''}${r.besteed ? ` · al ${e2(r.besteed)} uitgegeven` : ''}`}
                  {r.inKosten > 0 && ` · ${e2(r.inKosten)} staat al bij de kosten`}
                </span></Info></div>
                <div className="text-xs text-gray-500">{r.soort === 'besteed' ? 'wat uitgegeven werd' : 'het hele budget'}</div>
              </div>
              <span className="tabular-nums font-semibold shrink-0">{e2(r.kost)}</span>
            </div>
          )} /></>}
      {kantoor.length > 0 && <><Kop>Kantoor</Kop>{kantoor.map((m) => <Rij key={m.maand} label={maandLabel(m.maand)} bedrag={e0(c.data.kantoorKost[m.maand])} />)}</>}
      {setters.length > 0 && <><Kop>Appointment setters</Kop>{setters.map((m) => <Rij key={m.maand} label={maandLabel(m.maand)} bedrag={e0(c.data.setters[m.maand])} />)}</>}
      {vb.length > 0 && <><Kop>Vennootschapsbijdrage</Kop>
        {vb.map((v) => <Rij key={v.jaar} label={`Bijdragejaar ${v.jaar}`} uitleg={v.viaKosten ? `uiterlijk ${datumKort(v.dag)}; telt niet apart, betaald staat ze bij de kosten` : v.telt ? `uiterlijk ${datumKort(v.dag)} aan het sociaal verzekeringsfonds` : 'vrijstelling bevestigd (Instellingen): telt niet mee'} bedrag={v.telt ? e2(v.bedrag) : '—'} />)}</>}
      {loonkost > 0 && <><Kop>Lonen vennoten</Kop>
        {VENNOTEN.map((v) => {
          const k = som(ms, (m) => m.lonen.find((l) => l.key === v.key)?.kost ?? 0)
          return k > 0 ? <Rij key={v.key} label={v.naam} bedrag={e0(k)} uitleg="Wat het nettoloon de BV kost (bruto). Aanpassen bij Lonen." /> : null
        })}</>}
      <Totaal label={loonkost > 0 ? 'Kosten met de lonen, excl. btw' : 'Kosten, excl. btw'} bedrag={totaal + loonkost} />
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
            <Kop info={!c.maand && kost > 0 ? `Van ${e0(jaar.brutoJaar)} bruto: ${e0(jaar.loon.sociaal.totaal)} sociale bijdragen en ${e0(jaar.loon.pb.totaal)} personenbelasting, ${e0(jaar.loon.netto)} netto privé.` : undefined}>{v.naam}</Kop>
            {stukken.map((s) => (
              <Rij key={s.van} label={s.netto ? `${s.van === s.tot ? maandKort(s.van) : `${maandKort(s.van)} tot ${maandKort(s.tot)}`}: ${e0(s.netto)} netto per maand` : `${s.van === s.tot ? maandKort(s.van) : `${maandKort(s.van)} tot ${maandKort(s.tot)}`}: geen loon`}
                uitleg={s.netto ? `Kost de BV ${e2(s.kost)} bruto per maand${s.n > 1 ? ` × ${s.n} maanden` : ''}.` : undefined} bedrag={e0(s.kost * s.n)} />
            ))}
          </div>
        )
      })}
      <Totaal label="Lonen vennoten, kost voor de BV" bedrag={totaal} />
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
      {open > 0 && <Rij label="Nog te factureren" bedrag={e0(open)} />}
      {som(ms, (m) => m.interneKosten) > 0 && <Rij label="Kosten bij facturen" bedrag={e0(som(ms, (m) => m.interneKosten))} min />}
      <Rij label="Vaste kosten" bedrag={e0(som(ms, (m) => m.vasteKosten))} min />
      <Rij label="Eenmalige kosten" bedrag={e0(som(ms, (m) => m.eenmaligeKosten))} min />
      {som(ms, (m) => m.andereKosten) > 0 && <Rij label="Kantoor en appointment setters" bedrag={e0(som(ms, (m) => m.andereKosten))} min />}
      {som(ms, (m) => m.vbijdrage) > 0 && <Rij label="Vennootschapsbijdrage" bedrag={e0(som(ms, (m) => m.vbijdrage))} min />}
      {som(ms, (m) => m.budgetVennoten ?? 0) > 0 && <Rij label="Budget vennoten" bedrag={e0(som(ms, (m) => m.budgetVennoten ?? 0))} min />}
      <Rij label="Lonen vennoten (kost BV)" bedrag={e0(som(ms, (m) => m.loonkost))} min />
      <div className={`flex items-baseline justify-between gap-3 border-t border-gray-200 mt-1 pt-2 font-bold ${winst < 0 ? 'text-red-600' : 'text-green-700'}`}>
        <span className="text-sm">{winst < 0 ? 'Verlies' : 'Winst'} vóór vennootschapsbelasting</span><span className="text-lg tabular-nums">{e0(winst)}</span>
      </div>
      <Rij label="Doel" bedrag={e0(doel)} uitleg={`${e0(c.plan.doel.perMaand)} per maand${ms.length > 1 ? ` × ${ms.length} maanden` : ''}.`} />
      <div className="mt-2 flex flex-wrap gap-2">
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${winst >= doel ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-700'}`}>{winst >= doel ? `Gehaald, + ${e0(winst - doel)}` : `Nog ${e0(doel - winst)} te kort`}</span>
        {!c.maand && <span className="rounded-full px-2.5 py-0.5 text-xs font-medium bg-gray-100 text-gray-700">{ms.filter((m) => m.doelGehaald).length} van {ms.length} maanden gehaald</span>}
      </div>
    </div>
  )
}

// ── Vennootschapsbelasting ──────────────────────────────────────────────────

function VenbOpbouw({ c }: { c: Ctx }) {
  const v = venbVan(c)
  const pv = c.pVenb.venb
  const w = Math.max(0, v.winst)
  const laag = v.kmo.kmo ? Math.min(w, pv.kmo_grens) : 0
  const hoog = w - laag
  return (
    <div className="max-w-xl">
      <Rij label="Winst vóór belasting" bedrag={e0(v.winst)} />
      {v.winst <= 0 ? <p className="text-sm text-gray-600 mt-2">Geen winst: geen vennootschapsbelasting.</p> : (
        <>
          {laag > 0 && <Rij label={`${pct(pv.kmo_pct)} op de eerste ${e0(laag)}`} bedrag={e0(laag * pv.kmo_pct)} />}
          {hoog > 0 && <Rij label={`${pct(pv.normaal_pct)} op ${laag > 0 ? 'de rest, ' : ''}${e0(hoog)}`} bedrag={e0(hoog * pv.normaal_pct)} />}
          <Rij label="Vennootschapsbelasting" bedrag={e0(v.belasting)} sterk />
        </>
      )}
      {!v.kmo.kmo && <p className="mt-3 text-xs rounded-lg px-3 py-2 bg-amber-50 text-amber-900 border border-amber-200">{v.kmo.reden} De voorwaarden voor {pct(pv.kmo_pct)} staan bij <button type="button" onClick={() => c.kiesTab('belastingen')} className="underline">Belastingen</button>.</p>}
    </div>
  )
}

function NaBelastingOpbouw({ c }: { c: Ctx }) {
  const v = venbVan(c)
  const u = c.plan.uitkeren
  const vanaf = vvprVanafLabel(c)
  const pv = c.pVenb.venb
  const w = Math.max(0, v.winst)
  const laag = v.kmo.kmo ? Math.min(w, pv.kmo_grens) : 0
  const hoog = w - laag
  const split = [laag > 0 ? `${pct(pv.kmo_pct)} op de eerste ${e0(laag)} = ${e0(laag * pv.kmo_pct)}` : '', hoog > 0 ? `${pct(pv.normaal_pct)} op ${laag > 0 ? 'de rest, ' : ''}${e0(hoog)} = ${e0(hoog * pv.normaal_pct)}` : ''].filter(Boolean).join('; ')
  return (
    <div className="max-w-xl">
      <Rij label="Winst vóór belasting" bedrag={e0(v.winst)} />
      <Rij label="Vennootschapsbelasting" bedrag={e0(v.belasting)} min uitleg={split ? `${split}. ${v.kmo.reden}` : 'Geen winst: geen vennootschapsbelasting.'} />
      <Rij label="Winst na belasting" bedrag={e0(v.naBelasting)} sterk />
      {!v.kmo.kmo && <p className="mt-2 text-xs rounded-lg px-3 py-2 bg-amber-50 text-amber-900 border border-amber-200">{v.kmo.reden}</p>}
      {v.naBelasting > 0 && !c.tot && (
        <>
          <Kop>Privé als je uitkeert</Kop>
          <Rij label="Gewoon dividend" uitleg={`${pct(u.dividend.tarief)} roerende voorheffing.`} bedrag={e0(u.dividend.netto)} />
          {c.inst.vvpr_bis !== false && <Rij label="Dividend met VVPR-bis" uitleg={u.vvpr_bis.later ? `${pct(u.vvpr_bis.later.tarief)} vanaf de winstverdeling van boekjaar ${vanaf ?? ''}; nu nog ${pct(u.vvpr_bis.tarief)}.` : `${pct(u.vvpr_bis.tarief)}.`} bedrag={e0(u.vvpr_bis.later ? u.vvpr_bis.later.netto : u.vvpr_bis.netto)} />}
          <Rij label="Liquidatiereserve" uitleg={`10% nu, 9,8% bij uitkeren na 3 jaar (samen ${pct(u.liquidatiereserve.tarief, 1)}).`} bedrag={e0(u.liquidatiereserve.netto)} />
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
  // Vertrok een factuur in een andere maand dan die van haar omzet, dan staat ze hier met naam.
  const elders = [...c.data.facturen, ...c.data.btwVanVroeger].filter((f) => f.gefactureerd && f.btw && f.btwMaand && f.btwMaand !== f.maand)
  const inPeriode = (m: string | undefined) => ms.some((x) => x.maand === m)
  const wie = (f: PlanFactuur) => [f.nummer, f.klant || c.data.klanten[f.client_id ?? '']].filter(Boolean).join(' · ') || 'Factuur'
  const erbij = elders.filter((f) => inPeriode(f.btwMaand) && !inPeriode(f.maand)), later = elders.filter((f) => inPeriode(f.maand) && !inPeriode(f.btwMaand))
  const kw = c.maand ? c.plan.kwartalen.find((k) => k.jaar === Number(c.maand!.slice(0, 4)) && k.q === Math.ceil(Number(c.maand!.slice(5, 7)) / 3)) : null
  return (
    <div className="max-w-xl">
      <Rij label="Btw op gefactureerde facturen" bedrag={e0(gef)} uitleg="De btw hoort in de maand waarin de factuur vertrok." />
      {erbij.map((f) => <Rij key={factuurSleutel(f)} label={<span className="text-gray-500 pl-3">{wie(f)}</span>} sub={<span className="pl-3">omzet van {maandLabel(f.maand)}</span>} bedrag={e0(f.btw)} />)}
      {later.map((f) => <Rij key={factuurSleutel(f)} label={<span className="text-gray-500 pl-3">{wie(f)}</span>} sub={<span className="pl-3">btw telt in {maandLabel(f.btwMaand!)}</span>} bedrag="–" />)}
      <Rij label="Btw op nog te factureren" bedrag={e0(open)} />
      <Rij label="Btw terug op kosten" bedrag={e0(terug)} min />
      {posten.map((p) => <Rij key={p.id} label={<span className="text-gray-500 pl-3">{p.naam}</span>} uitleg={`${p.btwPct}% op ${e0(p.totaal)}.`} bedrag={e0(p.btw)} />)}
      <Rij label={gef + open - terug < 0 ? 'Terug te krijgen' : 'Te betalen'} bedrag={e0(Math.abs(gef + open - terug))} sterk />
      {kw && <Rij label={`Aangifte Q${kw.q} ${kw.jaar}, uiterlijk ${datumKort(kw.betalenOp)}`} bedrag={kw.teBetalen < 0 ? `${e0(-kw.teBetalen)} terug` : e0(kw.teBetalen)} uitleg="Heel het kwartaal samen." />}
    </div>
  )
}
