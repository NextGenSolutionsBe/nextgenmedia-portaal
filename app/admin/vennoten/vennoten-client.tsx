'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Archive, CalendarClock, Check, ChevronLeft, ChevronRight, PiggyBank, Plus, RotateCcw, X } from 'lucide-react'
import { RegelsKaart, RegelsKnop, RegelsVenster, type RegelsBegin } from '@/components/admin/regels-akkoord'
import type { RegelsData } from '@/lib/regels-akkoord'
import {
  FREQ, STANDAARD_REGELS, VENNOTEN, budgetVan, budgetVoor, eindeVanMaand, extraTekst, isVanaf, vanafStappen, maandLabel, namenLijst, wieBetrokken, openAkkoorden, openAkkoordenTekst, periodeOpties, periodeVan, rekeningIn, rekeningOverzicht,
  standPerVennoot, terugkerendeUitgaven, uitgaveTekst, uitgavenIn, vastInMaand, verschuif, volgendeStorting, wachtendExtra,
  type BudgetExtra, type Periode, type PeriodeSoort, type RekeningRegel, type Terugkerend, type Uitgave, type Vennoot,
} from '@/lib/vennoot-uitgaven'
import type { VennotenData } from '@/lib/vennoot-uitgaven-server'
import { SchrapVenster, dag, eur, eurKort, maand, post } from './gedeeld'
import { ExtraBudgetKaart, ExtraVenster, VastBudgetKaart, extraTeTonen, vastTeTonen } from './extra-budget'
import { TerugkerendKaart } from './terugkerend'
import { UitgaveVenster, type Soort } from './uitgave-venster'
import { RICHTINGEN, RekeningLijst, Samenvatting, inRichting, type Richting } from './rekening'
import { PersoonFoto } from '@/components/admin/persoon-foto'

type Open =
  | { soort: 'uitgave'; u: Uitgave | null; begin?: Soort }
  | { soort: 'terugkerend'; t: Terugkerend }
  | { soort: 'extra'; e: BudgetExtra | null; vanaf?: boolean }
  | { soort: 'archiveer'; u: Uitgave }
  | { soort: 'schrapExtra'; e: BudgetExtra }
  | { soort: 'schrapTerugkerend'; t: Terugkerend }

const SOORTEN = [['alles', 'Alles'], ['maand', 'Maand'], ['kwartaal', 'Kwartaal'], ['jaar', 'Jaar']] as const
const kortDag = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short' })

/**
 * Uitgaven vennoten, als een rekening. Bovenaan per vennoot wat er nu
 * beschikbaar is (de vaste uitgaven van deze maand al afgetrokken), wat er de
 * volgende 1e bijkomt en wat er dan vast afgaat. Daaronder per periode één
 * lijst met alles wat erbij kwam en eraf ging, door elkaar of gefilterd, met
 * bovenaan enkel bijgekomen, uitgegeven en de stand op het einde. Een latere
 * maand is een vooruitblik. Extra budget staat in zijn eigen maand; wat nog op
 * een akkoord wacht staat er ook, maar telt pas als alle drie akkoord gaven.
 */
export function VennotenClient({ data, vandaag, beginVennoot, regelsOpen, akkoordFilter = false }: { data: VennotenData; vandaag: string; beginVennoot: Vennoot | null; regelsOpen: boolean; akkoordFilter?: boolean }) {
  const router = useRouter()
  const huidigeMaand = vandaag.slice(0, 7)
  // De link "wacht op jouw akkoord": enkel die uitgaven. Wacht er enkel extra budget, dan opent de maand waar het staat (anders bleef de lijst leeg).
  const [begin] = useState(() => {
    const o = akkoordFilter && data.ik ? openAkkoorden(data, data.ik) : null
    return { wacht: !!o?.uitgaven.length, maand: o && !o.uitgaven.length ? o.extras.filter((e) => !isVanaf(e)).map((e) => e.maand).sort()[0] ?? null : null }
  })
  const [soort, setSoort] = useState<PeriodeSoort | 'alles'>(begin.maand ? 'maand' : 'alles')
  const [periode, setPeriode] = useState<Periode>(() => periodeVan('maand', begin.maand ?? huidigeMaand))
  // Standaard je eigen rekening (zoals je loonrekening); klik op een kaart voor een andere, of Alle vennoten.
  const [vennoot, setVennoot] = useState<Vennoot | null>(beginVennoot ?? (akkoordFilter ? null : data.ik))
  const [archief, setArchief] = useState(false)
  const [open, setOpen] = useState<Open | null>(null)
  const [regels, setRegels] = useState<RegelsBegin | null>(regelsOpen ? 'bekijk' : null)
  const [enkelWacht, setEnkelWacht] = useState(begin.wacht)
  const [akkoordBezig, setAkkoordBezig] = useState<string | null>(null)
  const [richting, setRichting] = useState<Richting>('alles')
  const klaar = (melding: string) => { setOpen(null); toast.success(melding); router.refresh() }

  // De betalingen van terugkerende uitgaven tellen als gewone uitgaven, die van
  // deze maand al vanaf de 1e (ook als ze later in de maand vallen): dat geld is al weg.
  const terugMap = useMemo(() => new Map(data.terugkerend.map((t) => [t.id, t])), [data.terugkerend])
  const alleUitgaven = useMemo(() => [...data.uitgaven, ...terugkerendeUitgaven(data.terugkerend, eindeVanMaand(huidigeMaand))], [data.uitgaven, data.terugkerend, huidigeMaand])
  const mijnOpen = useMemo(() => (data.ik ? openAkkoorden(data, data.ik) : null), [data])
  const mijnWacht = useMemo(() => new Set((mijnOpen?.uitgaven ?? []).map((u) => u.id)), [mijnOpen])

  const geefAkkoord = async (u: Uitgave) => {
    setAkkoordBezig(u.id)
    try { await post({ actie: 'akkoord', id: u.id, gezien: uitgaveTekst(u) }); klaar('Akkoord gegeven.') } catch (e) { toast.error(e instanceof Error ? e.message : 'Akkoord mislukt') } finally { setAkkoordBezig(null) }
  }
  const geefExtraAkkoord = async (e: BudgetExtra) => {
    setAkkoordBezig(e.id)
    try { await post({ actie: 'extra.akkoord', id: e.id, gezien: extraTekst(e) }); klaar('Akkoord gegeven.') } catch (x) { toast.error(x instanceof Error ? x.message : 'Akkoord mislukt') } finally { setAkkoordBezig(null) }
  }

  const budget = useMemo(() => budgetVan(data.regels, data.uitgaven, huidigeMaand), [data.regels, data.uitgaven, huidigeMaand])
  const alles = soort === 'alles'
  // Het tegoed van vandaag per vennoot (de periode doet hier niet ter zake).
  const stand = useMemo(() => standPerVennoot(alleUitgaven, budget, periodeVan('maand', huidigeMaand), huidigeMaand, data.extras, data.extraAkkoorden), [alleUitgaven, budget, huidigeMaand, data.extras, data.extraAkkoorden])
  const rekening = useMemo(() => rekeningOverzicht({ uitgaven: alleUitgaven, budget, huidigeMaand, extras: data.extras, extraAkkoorden: data.extraAkkoorden, metWachtend: true }, vennoot), [alleUitgaven, budget, huidigeMaand, data.extras, data.extraAkkoorden, vennoot])
  // Een latere periode = vooruitblik: maandbudget, goedgekeurd extra budget en de
  // betalingen van terugkerende uitgaven die gepland staan tot het einde ervan.
  const vooruit = !alles && periode.van > vandaag
  const rekeningVooruit = useMemo(() => {
    if (!vooruit) return null
    const uitgaven = [...data.uitgaven, ...terugkerendeUitgaven(data.terugkerend, periode.tot)]
    return rekeningOverzicht({ uitgaven, budget, huidigeMaand, totMaand: periode.maanden[periode.maanden.length - 1], extras: data.extras, extraAkkoorden: data.extraAkkoorden, metWachtend: true }, vennoot)
  }, [vooruit, data.uitgaven, data.terugkerend, periode, budget, huidigeMaand, data.extras, data.extraAkkoorden, vennoot])
  const per = useMemo(() => rekeningIn(rekeningVooruit ?? rekening, alles ? null : periode), [rekeningVooruit, rekening, alles, periode])
  const zichtbaar = useMemo(() => (enkelWacht ? per.regels.filter((r) => r.uitgave && mijnWacht.has(r.uitgave.id)) : per.regels.filter((r) => inRichting(r, richting))), [per.regels, enkelWacht, mijnWacht, richting])
  const archiefLijst = useMemo(() => uitgavenIn(data.uitgaven, alles ? null : periode, vennoot, true), [data.uitgaven, alles, periode, vennoot])
  const regelsData: RegelsData = { versie: data.regels, handtekeningen: data.handtekeningen, namen: data.namen, ik: data.ik }
  const label = alles ? 'alle periodes' : periode.label

  // De periodes om uit te kiezen: van de eerste uitgave (of de start van het budget) tot nu.
  const eersteMaand = useMemo(() => [budget.start_maand, ...alleUitgaven.map((u) => u.datum.slice(0, 7))].sort()[0] ?? null, [budget.start_maand, alleUitgaven])
  // En vooruit: twee jaar verder, of tot de laatste maand met extra budget als die later valt.
  const laatsteMaand = useMemo(() => {
    const jaarVerder = verschuif(periodeVan('maand', huidigeMaand), 24).ref
    return [jaarVerder, ...data.extras.filter((e) => !e.gearchiveerd_op).map((e) => e.maand)].sort().pop() ?? jaarVerder
  }, [huidigeMaand, data.extras])
  const opties = useMemo(() => {
    if (alles) return []
    const l = periodeOpties(soort as PeriodeSoort, eersteMaand, huidigeMaand, laatsteMaand)
    return l.some((p) => p.ref === periode.ref) ? l : [...l, periode].sort((a, b) => b.ref.localeCompare(a.ref))
  }, [alles, soort, eersteMaand, huidigeMaand, laatsteMaand, periode])
  const kiesSoort = (s: PeriodeSoort | 'alles') => { setSoort(s); if (s !== 'alles') setPeriode(periodeVan(s, periode.ref)) }
  const kiesMaand = (m: string) => { setSoort('maand'); setPeriode(periodeVan('maand', m)) }

  const openRegel = (r: RekeningRegel) => {
    if (r.soort === 'budget') { setRegels('bekijk'); return }
    if (r.extra) { setOpen({ soort: 'extra', e: r.extra }); return }
    const u = r.uitgave
    if (!u) return
    const t = u.terugkerend_id ? terugMap.get(u.terugkerend_id) : null
    if (t) setOpen({ soort: 'terugkerend', t })
    else setOpen({ soort: 'uitgave', u })
  }

  // De kaarten voor extra budget en terugkerende uitgaven verschijnen zodra er iets in staat.
  const toonExtra = extraTeTonen(data, vennoot, alles ? null : periode)
  const toonTerug = data.terugkerend.some((t) => !vennoot || t.vennoot === vennoot)
  const toonVast = vastTeTonen(data, vennoot)
  // Het maandbudget van nu (uit de regels of een budget vanaf een maand) en de volgende goedgekeurde wijziging.
  const stappen = useMemo(() => vanafStappen(data.extras, data.extraAkkoorden), [data.extras, data.extraAkkoorden])
  const nuPer = VENNOTEN.map((k) => budgetVoor(budget, stappen, k, huidigeMaand))
  const zelfde = nuPer.every((x) => x === nuPer[0])
  const later = stappen.find((x) => x.maand > huidigeMaand && x.vennoten.length === VENNOTEN.length)
  const wieNaam = vennoot ? data.namen[vennoot] : `${namenLijst(VENNOTEN.map((k) => data.namen[k]))} samen`

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-semibold">Uitgaven vennoten</h1>
          <p className="text-sm text-gray-500 mt-0.5 max-w-2xl">{zelfde ? <>Elke 1e van de maand komt er {eurKort(nuPer[0])} bij per vennoot</> : <>Elke 1e van de maand komt het maandbudget erbij</>}{later ? <>, vanaf {maandLabel(later.maand)} {eurKort(later.bedrag)}</> : null}; wat je niet gebruikt, blijft staan.</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <RegelsKnop set="vennoten" data={regelsData} onOpen={setRegels} />
          <button type="button" onClick={() => setOpen({ soort: 'extra', e: null, vanaf: true })} className="btn-secondary text-sm"><CalendarClock className="h-4 w-4" />Budget vanaf</button>
          <button type="button" onClick={() => setOpen({ soort: 'extra', e: null })} className="btn-secondary text-sm"><PiggyBank className="h-4 w-4" />Extra budget</button>
          <button type="button" onClick={() => setOpen({ soort: 'uitgave', u: null })} className="btn-primary text-sm"><Plus className="h-4 w-4" />Uitgave</button>
        </div>
      </div>

      {/* Wat wacht op jouw akkoord */}
      {mijnOpen && mijnOpen.totaal > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 flex items-center gap-3 flex-wrap">
          <span className="flex-1 min-w-[200px]"><b className="font-semibold">{openAkkoordenTekst(mijnOpen)} {mijnOpen.totaal === 1 ? 'wacht' : 'wachten'} op jouw akkoord.</b> Kijk na en druk op Akkoord, zo is er achteraf geen discussie.</span>
          {mijnWacht.size > 0 && (
            <button type="button" onClick={() => { const aan = !enkelWacht; setEnkelWacht(aan); setArchief(false); if (aan) { setSoort('alles'); setVennoot(null); setRichting('alles') } }} className="btn-secondary text-sm">
              {enkelWacht ? 'Alles tonen' : 'Toon enkel die uitgaven'}
            </button>
          )}
          {mijnOpen.extras.some((e) => !isVanaf(e)) && (() => {
            const m = mijnOpen.extras.filter((e) => !isVanaf(e)).sort((a, b) => a.maand.localeCompare(b.maand))[0].maand
            return <button type="button" onClick={() => { kiesMaand(m); setVennoot(null); setEnkelWacht(false); setArchief(false); setRichting('alles') }} className="btn-secondary text-sm">Extra budget van {maandLabel(m)} bekijken</button>
          })()}
          {mijnOpen.extras.some(isVanaf) && (() => {
            const e = mijnOpen.extras.filter(isVanaf).sort((a, b) => a.maand.localeCompare(b.maand))[0]
            return <button type="button" onClick={() => setOpen({ soort: 'extra', e })} className="btn-secondary text-sm">Budget vanaf {maandLabel(e.maand)} bekijken</button>
          })()}
        </div>
      )}

      {/* Nu: per vennoot wat er beschikbaar is en wat er de volgende 1e bijkomt */}
      <div className="grid gap-2 sm:gap-3 grid-cols-3">
        {stand.map((s) => {
          const aan = vennoot === s.vennoot
          const volgende = volgendeStorting(budget, huidigeMaand, data.extras, data.extraAkkoorden, s.vennoot)
          const erbij = volgende.budget + volgende.extra
          const vast = vastInMaand(data.terugkerend, volgende.maand, s.vennoot)
          const wacht = wachtendExtra(data.extras, data.extraAkkoorden, s.vennoot, huidigeMaand)
          return (
            <button key={s.vennoot} type="button" onClick={() => { setVennoot(aan ? null : s.vennoot); setEnkelWacht(false) }} aria-pressed={aan}
              className={`card-base !p-3 sm:!p-5 text-left space-y-1.5 sm:space-y-2 transition min-w-0 ${aan ? 'ring-2 ring-gray-900' : 'hover:border-gray-300'}`}>
              <div className="flex items-center justify-between gap-1">
                <span className="flex items-center gap-1.5 min-w-0"><PersoonFoto naam={data.namen[s.vennoot]} maat={24} /><span className="font-semibold text-gray-900 truncate">{data.namen[s.vennoot]}</span></span>
                {aan ? <Check className="h-4 w-4 shrink-0" /> : <span className="hidden sm:inline text-[11px] text-gray-500">klik om te kiezen</span>}
              </div>
              <div>
                <div className="text-[10px] sm:text-[11px] text-gray-500">Nu beschikbaar</div>
                <div className={`text-base min-[380px]:text-lg sm:text-2xl font-semibold tabular-nums whitespace-nowrap ${s.tegoed < 0 ? 'text-red-600' : 'text-green-700'}`}>{eur(s.tegoed)}</div>
              </div>
              {erbij > 0 && (
                <div className="text-[10px] sm:text-xs text-gray-600 truncate" title={volgende.extra > 0 ? `${eur(volgende.budget)} maandbudget en ${eur(volgende.extra)} extra budget` : undefined}>
                  <span className="xl:hidden">Op {kortDag(volgende.datum)} <b className="font-semibold text-gray-900">+{eurKort(erbij)}</b></span>
                  <span className="hidden xl:inline">Op {kortDag(volgende.datum)} komt er <b className="font-semibold text-gray-900">{eurKort(erbij)}</b> bij</span>
                </div>
              )}
              {volgende.extra > 0 && <div className="hidden sm:block text-[11px] text-green-700 truncate">waarvan {eurKort(volgende.extra)} extra budget</div>}
              {vast.totaal > 0 && (
                <div className="text-[10px] sm:text-[11px] text-gray-600 truncate" title={vast.namen.join(', ')}>
                  <span className="sm:hidden">−{eurKort(vast.totaal)} vast</span>
                  <span className="hidden sm:inline">In {maandLabel(volgende.maand).split(' ')[0]} gaat er {eurKort(vast.totaal)} vast af</span>
                </div>
              )}
              {wacht > 0 && <div className="hidden sm:block text-[11px] text-amber-800 truncate">+{eurKort(wacht)} extra wacht op akkoord</div>}
            </button>
          )
        })}
      </div>

      {/* Periode */}
      <div className="space-y-3">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex rounded-lg border border-gray-200 overflow-hidden bg-white" role="group" aria-label="Periode">
            {SOORTEN.map(([s, naam]) => (
              <button key={s} type="button" onClick={() => kiesSoort(s)} aria-pressed={soort === s} className={`text-xs px-3 py-1.5 border-l first:border-l-0 border-gray-200 ${soort === s ? 'bg-black text-white' : 'hover:bg-gray-50'}`}>{naam}</button>
            ))}
          </div>
          {!alles && (
            <div className="inline-flex items-center gap-1">
              <button type="button" onClick={() => setPeriode((p) => verschuif(p, -1))} className="h-8 w-8 rounded-lg flex items-center justify-center hover:bg-gray-100" aria-label="Vorige periode"><ChevronLeft className="h-4 w-4" /></button>
              <select aria-label="Kies de periode" value={periode.ref} onChange={(e) => setPeriode(periodeVan(soort as PeriodeSoort, e.target.value))}
                className="text-sm font-semibold capitalize bg-white border border-gray-200 rounded-lg pl-3 pr-8 py-1.5 min-w-[9.5rem]">
                {opties.map((p) => <option key={p.ref} value={p.ref}>{p.label}</option>)}
              </select>
              <button type="button" onClick={() => setPeriode((p) => verschuif(p, 1))} disabled={!opties.length || periode.ref >= opties[0].ref} className="h-8 w-8 rounded-lg flex items-center justify-center hover:bg-gray-100 disabled:opacity-30" aria-label="Volgende periode"><ChevronRight className="h-4 w-4" /></button>
              {!periode.maanden.includes(huidigeMaand) && <button type="button" onClick={() => setPeriode(periodeVan(soort as PeriodeSoort, huidigeMaand))} className="text-xs text-gray-500 underline ml-1">Nu</button>}
            </div>
          )}
        </div>
      </div>

      {/* Rekeningoverzicht */}
      <section className="card-base !p-0 overflow-hidden">
        <div className="flex items-center gap-2 flex-wrap px-4 py-3 border-b border-gray-100">
          <div className="w-full sm:w-auto sm:flex-1 min-w-0">
            <h2 className="font-semibold text-gray-900 first-letter:uppercase">{archief ? 'Gearchiveerd' : alles ? 'Alles' : label}</h2>
            <p className="text-xs text-gray-500 truncate">{wieNaam}{archief ? ` · ${label}` : ''}{enkelWacht && !archief ? ' · wacht op jouw akkoord' : ''}</p>
          </div>
          {vennoot && <button type="button" onClick={() => setVennoot(null)} className="text-xs px-2.5 py-1 rounded-full border border-gray-200 hover:bg-gray-50 inline-flex items-center gap-1"><X className="h-3 w-3" />Alle vennoten</button>}
          {enkelWacht && !archief && <button type="button" onClick={() => setEnkelWacht(false)} className="text-xs px-2.5 py-1 rounded-full border border-gray-200 hover:bg-gray-50 inline-flex items-center gap-1"><X className="h-3 w-3" />Enkel wachtend</button>}
          <button type="button" onClick={() => setArchief((a) => !a)} aria-pressed={archief} className={`text-xs px-2.5 py-1 rounded-full border inline-flex items-center gap-1 ${archief ? 'bg-black text-white border-black' : 'border-gray-200 hover:bg-gray-50'}`}><Archive className="h-3 w-3" />Archief ({archiefLijst.length})</button>
        </div>

        {!archief && <Samenvatting per={per} alles={alles} tot={alles ? vandaag : periode.tot} verwacht={vooruit}
          wachtTotaal={wachtendExtra(data.extras, data.extraAkkoorden, vennoot, alles ? huidigeMaand : periode.maanden[periode.maanden.length - 1])} />}
        {!archief && !enkelWacht && (
          <div className="px-4 py-2 border-b border-gray-100">
            <div className="tab-strook" role="tablist" aria-label="Wat tonen">
              {RICHTINGEN.map(([k, naam]) => (
                <button key={k} type="button" role="tab" aria-selected={richting === k} onClick={() => setRichting(k)} className={`tab-pil text-xs ${richting === k ? 'actief' : ''}`}>{naam}</button>
              ))}
            </div>
          </div>
        )}

        {archief ? (
          archiefLijst.length === 0 ? (
            <p className="px-4 py-8 text-sm text-gray-500 text-center">Niets gearchiveerd in {label}.</p>
          ) : (
            <ul className="divide-y divide-gray-100">
              {archiefLijst.map((u) => (
                <li key={u.id} className="px-4 py-3 flex items-start gap-2">
                  <div className="min-w-0 flex-1 text-sm">
                    <div className="text-xs text-gray-500">{dag(u.datum)} · {namenLijst(wieBetrokken(u).map((k) => data.namen[k]))}</div>
                    <div className="font-medium text-gray-900 mt-0.5 flex items-start justify-between gap-2"><span className="min-w-0">{u.omschrijving}</span><span className="tabular-nums whitespace-nowrap text-gray-500 line-through">{eur(u.bedrag)}</span></div>
                    <div className="text-xs text-amber-800 mt-1">Gearchiveerd{u.gearchiveerd_door ? ` door ${u.gearchiveerd_door}` : ''}: {u.archief_reden}</div>
                  </div>
                  <button type="button" onClick={async () => { try { await post({ actie: 'terugzetten', id: u.id }); klaar('Teruggezet.') } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') } }} className="h-9 w-9 rounded-lg flex items-center justify-center text-gray-500 hover:bg-gray-100 shrink-0" title="Terugzetten" aria-label="Terugzetten"><RotateCcw className="h-4 w-4" /></button>
                </li>
              ))}
            </ul>
          )
        ) : zichtbaar.length === 0 ? (
          <div className="px-4 py-8 text-sm text-gray-500 text-center space-y-2">
            <p>{enkelWacht ? 'Niets meer dat op jouw akkoord wacht.' : richting === 'bij' ? `Niets bijgekomen in ${label}.` : richting === 'af' ? `Niets uitgegeven in ${label}.` : `Geen bewegingen in ${label}.`}</p>
            {!alles && soort !== 'jaar' && !enkelWacht && richting === 'alles' && <button type="button" onClick={() => kiesSoort('jaar')} className="btn-secondary text-xs">Toon het hele jaar</button>}
          </div>
        ) : (
          <RekeningLijst key={`${vennoot}|${soort}|${periode.ref}|${enkelWacht}|${richting}`} regels={zichtbaar} wie={vennoot} data={data} terugMap={terugMap} vandaag={vandaag}
            akkoordBezig={akkoordBezig} onAkkoord={geefAkkoord} onAkkoordExtra={geefExtraAkkoord} onOpen={openRegel} onMaand={soort === 'maand' ? null : kiesMaand} koppen={soort !== 'maand'} />
        )}
      </section>

      {/* Extra budget en terugkerende uitgaven */}
      {(toonExtra || toonTerug || toonVast) && (
        <div className={`grid gap-3 sm:gap-4 items-start ${[toonExtra, toonTerug, toonVast].filter(Boolean).length > 1 ? 'lg:grid-cols-2' : ''}`}>
          {toonVast && <VastBudgetKaart data={data} huidigeMaand={huidigeMaand} vennoot={vennoot}
            onNieuw={() => setOpen({ soort: 'extra', e: null, vanaf: true })} onBewerk={(e) => setOpen({ soort: 'extra', e })} onKlaar={klaar} />}
          {toonExtra && <ExtraBudgetKaart data={data} huidigeMaand={huidigeMaand} periode={alles ? null : periode} label={label} vennoot={vennoot}
            onNieuw={() => setOpen({ soort: 'extra', e: null })} onBewerk={(e) => setOpen({ soort: 'extra', e })} onKlaar={klaar} />}
          {toonTerug && <TerugkerendKaart data={data} vandaag={vandaag} vennoot={vennoot}
            onNieuw={() => setOpen({ soort: 'uitgave', u: null, begin: 'terugkerend' })} onBewerk={(t) => setOpen({ soort: 'terugkerend', t })} onKlaar={klaar} />}
        </div>
      )}

      <RegelsKaart set="vennoten" data={regelsData} onOpen={setRegels} />

      {open?.soort === 'uitgave' && (
        <UitgaveVenster u={open.u} begin={open.begin} beginVennoot={vennoot ?? data.ik} data={data} vandaag={vandaag}
          onArchiveer={open.u ? () => setOpen({ soort: 'archiveer', u: open.u! }) : undefined}
          onSluit={() => setOpen(null)} onKlaar={klaar} />
      )}
      {open?.soort === 'terugkerend' && (
        <UitgaveVenster t={open.t} beginVennoot={vennoot ?? data.ik} data={data} vandaag={vandaag}
          onSchrap={open.t.gearchiveerd_op ? undefined : () => setOpen({ soort: 'schrapTerugkerend', t: open.t })}
          onSluit={() => setOpen(null)} onKlaar={klaar} />
      )}
      {open?.soort === 'extra' && (
        <ExtraVenster e={open.e} data={data} huidigeMaand={huidigeMaand} beginVennoot={vennoot} beginSoort={open.vanaf ? 'vanaf' : undefined}
          onSchrap={open.e && !open.e.gearchiveerd_op ? () => setOpen({ soort: 'schrapExtra', e: open.e! }) : undefined}
          onSluit={() => setOpen(null)} onKlaar={klaar} />
      )}
      {open?.soort === 'archiveer' && (
        <SchrapVenster titel="Uitgave archiveren" actie="archiveer" id={open.u.id} knop="Archiveren"
          regel={<><b className="font-semibold">{namenLijst(wieBetrokken(open.u).map((k) => data.namen[k]))}</b> · {open.u.omschrijving} · {eur(open.u.bedrag)}</>}
          uitleg="Een gearchiveerde uitgave telt niet meer mee voor het tegoed. Ze blijft zichtbaar in het archief, met de reden erbij."
          onSluit={() => setOpen(null)} onKlaar={() => klaar('Gearchiveerd. Telt niet meer mee.')} />
      )}
      {open?.soort === 'schrapExtra' && (
        <SchrapVenster titel={isVanaf(open.e) ? 'Budget vanaf schrappen' : 'Extra budget schrappen'} actie="extra.archiveer" id={open.e.id} knop="Schrappen" voorstel="Niet doorgegaan."
          regel={isVanaf(open.e)
            ? <>Vanaf <b className="font-semibold">{maand(open.e.maand)}</b> · {eurKort(open.e.bedrag)} per maand{open.e.vennoten.length > 1 ? ' per vennoot' : ''}</>
            : <><b className="font-semibold capitalize">{maand(open.e.maand)}</b> · +{eurKort(open.e.bedrag)}{open.e.vennoten.length > 1 ? ' per vennoot' : ''}</>}
          uitleg={isVanaf(open.e) ? 'Geschrapt telt niet mee: dan geldt weer het budget van daarvoor. Het blijft zichtbaar onder Geschrapt en kan teruggezet worden.' : 'Geschrapt extra budget telt niet mee. Het blijft zichtbaar onder Geschrapt, met de reden erbij, en kan teruggezet worden.'}
          onSluit={() => setOpen(null)} onKlaar={() => klaar('Geschrapt. Telt niet meer mee.')} />
      )}
      {open?.soort === 'schrapTerugkerend' && (
        <SchrapVenster titel="Terugkerende uitgave schrappen" actie="terugkerend.archiveer" id={open.t.id} knop="Schrappen" voorstel="Per vergissing ingegeven."
          regel={<><b className="font-semibold">{data.namen[open.t.vennoot]}</b> · {open.t.omschrijving} · {eur(open.t.bedrag)} {FREQ[open.t.frequentie].per}</>}
          uitleg="Schrappen = geen enkele betaling telt nog mee, ook de vorige niet. Loopt het gewoon af? Gebruik dan Stoppen."
          onSluit={() => setOpen(null)} onKlaar={() => klaar('Geschrapt. De betalingen tellen niet meer mee.')} />
      )}
      {regels && <RegelsVenster set="vennoten" data={regelsData} huidigeMaand={huidigeMaand} standaardRegels={STANDAARD_REGELS} begin={regels} onSluit={() => setRegels(null)} onKlaar={(m) => klaar(m)} />}
    </div>
  )
}
