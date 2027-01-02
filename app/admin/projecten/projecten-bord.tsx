'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  Archive, ArrowRight, Briefcase, CalendarClock, ChevronDown, ChevronUp, ExternalLink, FileText, Loader2, MessageSquare,
  ListChecks, Plus, RotateCcw, Search, Settings2, Timer, Trash2, X,
} from 'lucide-react'
import { zoekVeld } from '@/lib/zoekveld'
import { EigenWeergaven, useTerugFilters } from '@/components/admin/eigen-weergaven'
import { PersoonFoto } from '@/components/admin/persoon-foto'
import { Kop, Venster, Chip, tijdstip } from '@/app/admin/nextgensolutions/ui'
import {
  KIEZEN, WACHTRIJ_LABEL, NGS_SOORTEN, BEDRIJF_NAAM, PAD_VAN_BEDRIJF, STANDAARD_FASES, faseVanKaart, volgendeFase, deadlineLabel, soortLabel,
  type Fase, type UitvoeringBedrijf, type NgsSoort,
} from '@/lib/uitvoering/model'
import type { BordData, UitvoeringKaart, UitvoeringNotitie } from '@/lib/uitvoering/server'
import { Briefing } from '@/components/werkopdrachten/briefing'
import { KlantKiezer, type KlantOptie } from '@/components/admin/klant-kiezer'
import { WerkBijlagen, WerkTaken, type Bijlage, type Taak } from './werk-blok'
import { TijdBlok, RendabiliteitOverzicht } from './tijd-blok'
import { duurTekst, isFacturatieSoort, type FacturatieSoort } from '@/lib/uitvoering/tijd'
import { UrenExcel } from '@/components/admin/uren-excel'
import { DatumInvoer } from '@/components/ui/datum-invoer'
import { haalKlanten } from '@/lib/klanten-lijst'
import { useLaatsteVraag, useNieuwste } from '@/lib/laatste-vraag'
import { LaadFout } from '@/components/ui/laad-fout'
import { PaginaLink } from '@/components/admin/mijn-modules'
import { useConcept } from '@/lib/concept-tekst'
import { onthoudKaart, vloei } from '@/lib/beweging'

/**
 * Projecten (30 nov 2026): het werk na de Pipeline, per bedrijf. Bovenaan "Alles"
 * (een lijst met wat het eerst moet, op deadline) en per soort een bord met de
 * eigen fases. Een kaart komt er vanzelf bij als het project in de Pipeline naar
 * In uitvoering gaat; lopende projecten zet je er met één klik bij.
 */

type Bord = Omit<BordData, 'kaarten'> & { kaarten: (BordData['kaarten'][number] & { taken?: number; minuten?: number; facturatie?: FacturatieSoort; uurtarief?: number | null })[]; zaakvoerder?: boolean; ik?: string | null }
type Kaart = Bord['kaarten'][number]

const STANDAARD_FILTERS = { tab: 'alles', zoek: '', wie: null as string | null, archief: false }
const vandaag = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
const dagenSinds = (iso: string) => Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 86_400_000))

async function post(body: Record<string, unknown>) {
  const r = await fetch('/api/admin/projecten', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(j.error || 'Bewaren mislukt'), { status: r.status })
  return j as Record<string, unknown>
}

export function ProjectenBord({ bedrijf, tabs }: { bedrijf: UitvoeringBedrijf; tabs?: ('projecten' | 'levering' | 'cijfers')[] }) {
  const pad = PAD_VAN_BEDRIJF[bedrijf]
  const [data, setData] = useState<Bord | null>(null)
  const [fout, setFout] = useState<string | null>(null)
  const [archief, setArchief] = useState(false)
  const [tab, setTab] = useState<string>('alles')
  const [zoek, setZoek] = useState('')
  const [wie, setWie] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [toevoegen, setToevoegen] = useState(false)
  const [fasesVan, setFasesVan] = useState<string | null>(null)
  const [sleept, setSleept] = useState<string | null>(null)
  const [nieuw, setNieuw] = useState(false)
  const [rendabel, setRendabel] = useState(false)

  const weergaven = bedrijf === 'nextgensolutions' ? 'projecten-solutions' as const : 'projecten-media' as const
  const filtersNu = { tab, zoek, wie, archief }
  const zetFilters = (f: typeof STANDAARD_FILTERS) => { setTab(f.tab); setZoek(f.zoek); setWie(f.wie); setArchief(f.archief) }
  useTerugFilters(weergaven, filtersNu, STANDAARD_FILTERS, zetFilters)
  // Welk bord er geladen is: het gewone bord mag nooit als Archief (of omgekeerd) in beeld blijven als het laden mislukt.
  const bord = `${pad}|${archief ? 'archief' : ''}`
  const [dataVan, setDataVan] = useState('')
  const vraag = useLaatsteVraag()
  const laadKeuze = useCallback(async () => {
    const geldt = vraag()
    try {
      const r = await fetch(`/api/admin/projecten?bedrijf=${pad}${archief ? '&archief=1' : ''}`, { cache: 'no-store' })
      const j = await r.json().catch(() => ({}))
      if (!geldt()) return
      if (!r.ok) throw new Error(j.error || 'Laden mislukt')
      setData(j as Bord); setDataVan(`${pad}|${archief ? 'archief' : ''}`); setFout(null)
    } catch (e) { if (geldt()) setFout(e instanceof Error ? e.message : 'Laden mislukt') }
  }, [pad, archief, vraag])
  const laad = useNieuwste(laadKeuze)
  useEffect(() => { void laadKeuze() }, [laadKeuze])
  // Iedereen die het bord mag zien, ziet alle projecten (2 dec 2026); niemand hoeft aangeduid te zijn.
  // ?kaart=<id> opent meteen die kaart (vanuit de Pipeline of een melding).
  useEffect(() => { try { const k = new URLSearchParams(window.location.search).get('kaart'); if (k) setOpen(k) } catch { /* geen adres */ } }, [])

  const fasesPer = useMemo(() => new Map((data?.soorten ?? []).map((s) => [s.key, s.fases])), [data])
  const zichtbaar = useMemo(() => {
    const z = zoek.trim().toLowerCase()
    return (data?.kaarten ?? []).filter((k) => (!z || `${k.klant_naam ?? ''} ${k.titel}`.toLowerCase().includes(z)) && (!wie || (k.wie ?? []).includes(wie)))
  }, [data, zoek, wie])
  const kiezen = zichtbaar.filter((k) => k.soort === KIEZEN)
  const perSoort = useMemo(() => {
    const m = new Map<string, Kaart[]>()
    for (const k of zichtbaar) if (k.soort !== KIEZEN) m.set(k.soort, [...(m.get(k.soort) ?? []), k])
    return m
  }, [zichtbaar])
  const mensen = useMemo(() => [...new Set((data?.kaarten ?? []).flatMap((k) => k.wie ?? []))].sort(), [data])

  const naarSoort = async (k: Kaart, soort: 'audit' | 'implementatie') => {
    try { await post({ actie: 'kies', id: k.id, soort }); toast.success(`${k.klant_naam || k.titel} staat bij ${soortLabel(soort)}.`); void laad() }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Verplaatsen mislukt') }
  }
  const verplaats = async (k: Kaart, fase: string) => {
    if (k.fase === fase) return
    setData((d) => d && { ...d, kaarten: d.kaarten.map((x) => x.id === k.id ? { ...x, fase, fase_sinds: new Date().toISOString() } : x) })
    try { await post({ actie: 'wijzig', id: k.id, fase }) } catch (e) { toast.error(e instanceof Error ? e.message : 'Verplaatsen mislukt'); void laad() }
  }

  const kop = bedrijf === 'nextgensolutions'
    ? <Kop actief="projecten" titel="Projecten" sub="Het werk na de Pipeline: audits en implementaties." tabs={tabs}
        rechts={<>
          <PaginaLink knop href="/admin/nextgensolutions/levering?tab=audits" className="btn-secondary !py-1.5 text-sm">Auditrapporten</PaginaLink>
          <PaginaLink knop href="/admin/nextgensolutions/levering?tab=care" className="btn-secondary !py-1.5 text-sm">Care</PaginaLink>
          {data?.zaakvoerder && <button type="button" onClick={() => setRendabel(true)} className="btn-secondary !py-1.5 text-sm"><Timer className="h-4 w-4" />Uren en winst</button>}
          {/* Uren als Excel: dag, week of maand (eigen uren; zaakvoerders ook iedereen). */}
          {data && <UrenExcel zaakvoerder={!!data.zaakvoerder} standaard="maand" />}
        </>} />
    : (
      <div className="flex items-end justify-between gap-3 flex-wrap">
        <div>
          <p className="label-mono text-[11px] uppercase text-gray-500">NextGenMedia</p>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight flex items-center gap-2"><Briefcase className="h-5 w-5 text-gray-500" />Projecten</h1>
          <p className="text-sm text-gray-500 mt-0.5">Het werk na de Pipeline, per dienst.</p>
        </div>
      </div>
    )

  if (fout && !data) return <div className="space-y-5">{kop}<LaadFout opnieuw={laad} tekst={fout} /></div>
  if (!data) return <div className="space-y-5">{kop}<div className="py-16 text-center text-gray-400"><Loader2 className="h-5 w-5 animate-spin mx-auto" /></div></div>

  const soortTab = data.soorten.find((s) => s.key === tab)
  return (
    <div className="space-y-5 animate-fade-in">
      {kop}
      {!data.klaar && <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">De databank is nog niet klaar voor Projecten (migratie ontbreekt).</div>}

      {/* Solutions: de wachtrij. Elk project dat In uitvoering gaat, staat hier eerst; van hier naar audit of meteen naar implementatie. */}
      {!archief && dataVan === bord && kiezen.length > 0 && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 space-y-2">
          <p className="text-sm font-semibold text-blue-950">Wachtrij <span className="font-normal text-blue-900">· {kiezen.length} {kiezen.length === 1 ? 'project' : 'projecten'}, kies audit of meteen implementatie</span></p>
          {kiezen.map((k) => <KiesRij key={k.id} kaart={k} onOpen={() => setOpen(k.id)} onKies={(s) => naarSoort(k, s)} />)}
        </div>
      )}

      {/* Tabbladen en filters */}
      <div className="flex items-center gap-2 flex-wrap">
        <div className="inline-flex p-1 rounded-full bg-gray-100 flex-wrap">
          {[{ key: 'alles', label: 'Alles', n: zichtbaar.length }, ...data.soorten.map((s) => ({ key: s.key, label: s.label, n: perSoort.get(s.key)?.length ?? 0 }))]
            .filter((t) => t.key === 'alles' || t.n > 0 || t.key === tab || bedrijf === 'nextgensolutions')
            .map((t) => (
              <button key={t.key} type="button" onClick={() => setTab(t.key)} aria-pressed={tab === t.key}
                className={`px-3 py-1.5 rounded-full text-sm transition ${tab === t.key ? 'bg-white shadow-sm text-gray-900 font-semibold' : 'text-gray-600 hover:text-gray-900'}`}>
                {t.label}{t.n ? <span className="ml-1 text-xs text-gray-400 tabular-nums">{t.n}</span> : null}
              </button>
            ))}
        </div>
        <div className="ml-auto flex items-center gap-2 flex-wrap">
          {!archief && bedrijf === 'nextgenmedia' && data.lopend.length > 0 && (
            <button type="button" onClick={() => setToevoegen(true)} className="btn-secondary !py-1.5 text-sm"><Plus className="h-4 w-4" />Lopende projecten ({data.lopend.length})</button>
          )}
          {data.zaakvoerder && soortTab && (
            <button type="button" onClick={() => setFasesVan(soortTab.key)} className="btn-secondary !py-1.5 text-sm"><Settings2 className="h-4 w-4" />Fases aanpassen</button>
          )}
          <button type="button" onClick={() => setArchief((a) => !a)} aria-pressed={archief} className={`btn-secondary !py-1.5 text-sm ${archief ? '!bg-gray-900 !text-white' : ''}`}><Archive className="h-4 w-4" />Archief</button>
          {!archief && <button type="button" onClick={() => setNieuw(true)} className="btn-primary !py-1.5 text-sm"><Plus className="h-4 w-4" />Nieuw project</button>}
        </div>
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="h-4 w-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input {...zoekVeld()} className="input-base text-sm pl-9" placeholder="Zoek klant of project" value={zoek} onChange={(e) => setZoek(e.target.value)} aria-label="Zoek een project" />
        </div>
        {mensen.length > 0 && (
          <div className="flex gap-1.5 flex-wrap">
            <Chip aan={wie === null} onClick={() => setWie(null)}>Iedereen</Chip>
            {mensen.map((m) => <Chip key={m} aan={wie === m} onClick={() => setWie(wie === m ? null : m)}><span className="inline-flex items-center gap-1"><PersoonFoto naam={m} maat={16} />{m === data.ik || m.split(' ')[0] === data.ik ? 'Mijn projecten' : m.split(' ')[0]}</span></Chip>)}
          </div>
        )}
        <EigenWeergaven lijst={weergaven} stand={filtersNu} standaard={STANDAARD_FILTERS} zet={zetFilters} rustig={['tab', 'archief']} />
      </div>

      {fout && dataVan === bord && <LaadFout klein opnieuw={laad} tekst="Het bord kon niet ververst worden." />}
      {dataVan !== bord ? (
        fout ? <LaadFout opnieuw={laad} tekst={fout} /> : <div className="py-16 text-center text-gray-400"><Loader2 className="h-5 w-5 animate-spin mx-auto" /></div>
      ) : tab === 'alles' || !soortTab ? (
        <AllesLijst kaarten={zichtbaar} fasesPer={fasesPer} onOpen={setOpen} archief={archief} />
      ) : (
        <div className="flex gap-3 overflow-x-auto pb-3 -mx-1 px-1 snap-x">
          {soortTab.fases.map((f) => {
            const kaarten = (perSoort.get(soortTab.key) ?? []).filter((k) => faseVanKaart(soortTab.fases, k.fase).key === f.key)
              .sort((a, b) => (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999'))
            return (
              <section key={f.key} className="w-[270px] shrink-0 snap-start rounded-xl bg-gray-50/80 border border-black/[0.04] p-2"
                onDragOver={(e) => { if (sleept) e.preventDefault() }}
                onDrop={(e) => { e.preventDefault(); const k = data.kaarten.find((x) => x.id === sleept); setSleept(null); if (k && !archief) void verplaats(k, f.key) }}>
                <h2 className="px-1.5 pb-2 flex items-center justify-between text-[12px] font-semibold text-gray-700">
                  <span className="truncate">{f.label}</span><span className="text-gray-400 tabular-nums">{kaarten.length}</span>
                </h2>
                <div ref={vloei} className="space-y-2 min-h-[40px]">
                  {kaarten.map((k) => (
                    <KaartBlok key={k.id} k={k} fases={soortTab.fases} sleept={sleept === k.id} archief={archief}
                      onOpen={() => setOpen(k.id)} onDrag={(aan) => setSleept(aan ? k.id : null)}
                      onVolgende={(fase) => void verplaats(k, fase)}
                      onImplementatie={k.soort === 'audit' ? () => void naarSoort(k, 'implementatie') : undefined} />
                  ))}
                </div>
              </section>
            )
          })}
        </div>
      )}

      {rendabel && <Venster breed titel="Uren en winst per project" sub="Wat elk project kost, opbrengt en of het rendabel is. Enkel voor de zaakvoerders." onSluit={() => setRendabel(false)}>
        <RendabiliteitOverzicht bedrijf={pad === 'solutions' ? 'solutions' : 'media'} onOpen={(id) => { setRendabel(false); setOpen(id) }} />
      </Venster>}
      {open && <KaartVenster key={open} id={open} fasesPer={fasesPer} team={data.team} onSluit={() => setOpen(null)} onGewijzigd={laad} />}
      {nieuw && <NieuwProjectVenster bedrijf={bedrijf} team={data.team} ik={data.ik ?? null} standaardSoort={soortTab?.key ?? null} zaakvoerder={!!data.zaakvoerder}
        soorten={bedrijf === 'nextgensolutions' ? [{ key: KIEZEN, label: WACHTRIJ_LABEL }, ...data.soorten] : data.soorten}
        onSluit={() => setNieuw(false)} onKlaar={(id) => { setNieuw(false); void laad(); setOpen(id) }} />}
      {toevoegen && <ToevoegenVenster bedrijf={bedrijf} lopend={data.lopend} onSluit={() => setToevoegen(false)} onKlaar={() => { setToevoegen(false); void laad() }} />}
      {fasesVan && <FasesVenster soort={fasesVan} label={soortLabel(fasesVan)} fases={fasesPer.get(fasesVan) ?? []} onSluit={() => setFasesVan(null)} onKlaar={() => { setFasesVan(null); void laad() }} />}
    </div>
  )
}

// ── Kaart op het bord ────────────────────────────────────────────────────────

function DeadlineChip({ deadline }: { deadline: string | null }) {
  const d = deadlineLabel(deadline, vandaag())
  if (!d) return null
  return <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${d.telaat ? 'bg-red-50 text-red-800 ring-1 ring-red-200' : d.vandaag ? 'bg-amber-50 text-amber-900 ring-1 ring-amber-200' : 'bg-gray-100 text-gray-700'}`}><CalendarClock className="h-3 w-3" />{d.tekst}</span>
}

function Wie({ namen }: { namen: string[] }) {
  if (!namen.length) return null
  return <span className="flex items-center gap-1 min-w-0">{namen.slice(0, 3).map((n) => <PersoonFoto key={n} naam={n} maat={18} />)}<span className="text-[11px] text-gray-600 truncate">{namen.map((n) => n.split(' ')[0]).join(', ')}</span></span>
}

function KaartBlok({ k, fases, sleept, archief, onOpen, onDrag, onVolgende, onImplementatie }: { k: Kaart; fases: Fase[]; sleept: boolean; archief: boolean; onOpen: () => void; onDrag: (aan: boolean) => void; onVolgende: (fase: string) => void; onImplementatie?: () => void }) {
  const volgende = volgendeFase(fases, k.fase)
  return (
    <article data-kaart={k.id} draggable={!archief} onDragStart={() => onDrag(true)} onDragEnd={() => onDrag(false)} onClick={(e) => { onthoudKaart(e.currentTarget); onOpen() }} tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter') { onthoudKaart(e.currentTarget); onOpen() } }}
      className={`group relative rounded-lg border border-gray-200 bg-white px-2.5 py-2 cursor-pointer hover:border-gray-300 hover:shadow-sm transition ${sleept ? 'opacity-40 m-sleept' : ''}`}>
      <p className="text-[13px] font-medium text-gray-900 leading-snug truncate pr-6">{k.klant_naam || k.titel}</p>
      {k.klant_naam && k.titel && k.titel !== k.klant_naam && <p className="text-xs text-gray-500 leading-snug line-clamp-2">{k.titel}</p>}
      {(k.deadline || k.facturatie) && (
        <p className="mt-1 flex items-center gap-1.5 flex-wrap">
          {k.deadline && <DeadlineChip deadline={k.deadline} />}
          {k.facturatie && <FacturatieChip soort={k.facturatie} uurtarief={k.uurtarief ?? null} />}
        </p>
      )}
      <div className="mt-1.5 flex items-center gap-2 min-w-0">
        <Wie namen={k.wie ?? []} />
        <span className="ml-auto flex items-center gap-2 shrink-0 text-[11px] text-gray-400">
          {(k.minuten ?? 0) > 0 && <span className="flex items-center gap-0.5" title="Gewerkt op dit project"><Timer className="h-3 w-3" />{duurTekst(k.minuten ?? 0)}</span>}
          {(k.taken ?? 0) > 0 && <span className="flex items-center gap-0.5" title="Open taken"><ListChecks className="h-3 w-3" />{k.taken}</span>}
          {k.notities > 0 && <span className="flex items-center gap-0.5"><MessageSquare className="h-3 w-3" />{k.notities}</span>}
          <span title="Zo lang in deze fase">{dagenSinds(k.fase_sinds) === 0 ? 'vandaag' : `${dagenSinds(k.fase_sinds)} d`}</span>
        </span>
      </div>
      {volgende && !archief && (
        <button type="button" onClick={(e) => { e.stopPropagation(); onVolgende(volgende.key) }} title={`Naar ${volgende.label}`} aria-label={`Naar ${volgende.label}`}
          className="absolute right-1 top-1 h-6 w-6 rounded-md flex items-center justify-center text-gray-400 hover:bg-gray-100 hover:text-gray-900 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100">
          <ArrowRight className="h-4 w-4" />
        </button>
      )}
      {/* Audit klaar (rapport opgeleverd): in één klik naar de implementatie, dezelfde kaart gaat mee. */}
      {!volgende && onImplementatie && !archief && (
        <button type="button" onClick={(e) => { e.stopPropagation(); onImplementatie() }}
          className="mt-2 w-full inline-flex items-center justify-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-900 hover:bg-blue-100">
          Naar implementatie <ArrowRight className="h-3 w-3" />
        </button>
      )}
    </article>
  )
}

/** Per uur of vaste prijs (Solutions 13 dec 2026, Media 21 dec 2026); het uurtarief zien enkel de zaakvoerders. */
function FacturatieChip({ soort, uurtarief }: { soort: FacturatieSoort; uurtarief: number | null }) {
  return soort === 'uren'
    ? <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 text-blue-900 ring-1 ring-blue-200 px-1.5 py-0.5 text-[10.5px] font-semibold"><Timer className="h-3 w-3" />Per uur{uurtarief ? ` · € ${uurtarief.toLocaleString('nl-BE')}` : ''}</span>
    : <span className="inline-flex items-center rounded-full bg-gray-100 text-gray-700 px-1.5 py-0.5 text-[10.5px] font-medium">Vaste prijs</span>
}

/** Alles: één lijst, te laat en eerstvolgende deadlines bovenaan. */
function AllesLijst({ kaarten, fasesPer, onOpen, archief }: { kaarten: Kaart[]; fasesPer: Map<string, Fase[]>; onOpen: (id: string) => void; archief: boolean }) {
  const rijen = [...kaarten].sort((a, b) => (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999') || b.updated_at.localeCompare(a.updated_at))
  if (!rijen.length) return <div className="rounded-xl border border-dashed border-gray-200 py-12 text-center text-sm text-gray-500">{archief ? 'Niets in het archief.' : 'Nog geen projecten. Ze komen hier zodra een kaart in de Pipeline naar In uitvoering gaat.'}</div>
  return (
    <div className="card-base divide-y divide-gray-100 overflow-hidden">
      {rijen.map((k) => {
        const fases = fasesPer.get(k.soort) ?? []
        const fase = fases.length ? faseVanKaart(fases, k.fase) : null
        const stap = fase ? fases.findIndex((f) => f.key === fase.key) + 1 : 0
        return (
          <button key={k.id} type="button" data-kaart={k.id} onClick={(e) => { onthoudKaart(e.currentTarget); onOpen(k.id) }} className="w-full text-left px-4 py-3 hover:bg-gray-50 flex items-center gap-3 flex-wrap sm:flex-nowrap">
            <div className="min-w-0 flex-1 basis-full sm:basis-auto">
              <p className="text-sm font-medium text-gray-900 truncate">{k.klant_naam || k.titel}{k.klant_naam && k.titel !== k.klant_naam ? <span className="font-normal text-gray-500"> · {k.titel}</span> : null}</p>
              <p className="text-xs text-gray-500 flex items-center gap-1.5 flex-wrap">
                <span className="status-badge bg-gray-100 text-gray-700">{soortLabel(k.soort)}</span>
                {fase && <span>{fase.label} <span className="text-gray-400">({stap}/{fases.length})</span></span>}
              </p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <DeadlineChip deadline={k.deadline} />
              <span className="w-36 hidden md:block"><Wie namen={k.wie ?? []} /></span>
            </div>
          </button>
        )
      })}
    </div>
  )
}

function KiesRij({ kaart, onOpen, onKies }: { kaart: Kaart; onOpen: () => void; onKies: (soort: 'audit' | 'implementatie') => Promise<void> }) {
  const [bezig, setBezig] = useState(false)
  const kies = async (soort: 'audit' | 'implementatie') => { setBezig(true); try { await onKies(soort) } finally { setBezig(false) } }
  return (
    <div className="flex items-center gap-2 flex-wrap rounded-lg bg-white px-3 py-2">
      <button type="button" onClick={onOpen} className="text-left text-sm text-gray-900 flex-1 min-w-[160px] truncate hover:underline">
        {kaart.klant_naam || kaart.titel}{kaart.klant_naam && kaart.titel !== kaart.klant_naam ? <span className="text-gray-500"> · {kaart.titel}</span> : null}
      </button>
      {kaart.deadline && <DeadlineChip deadline={kaart.deadline} />}
      <button type="button" disabled={bezig} onClick={() => kies('audit')} className="btn-secondary !py-1 text-sm">Audit</button>
      <button type="button" disabled={bezig} onClick={() => kies('implementatie')} className="btn-secondary !py-1 text-sm">Implementatie</button>
    </div>
  )
}

// ── Kaartvenster ─────────────────────────────────────────────────────────────

function KaartVenster({ id, fasesPer, team, onSluit, onGewijzigd }: { id: string; fasesPer: Map<string, Fase[]>; team: string[]; onSluit: () => void; onGewijzigd: () => void }) {
  const [d, setD] = useState<{ kaart: UitvoeringKaart; notities: UitvoeringNotitie[]; contract: { id: string; titel: string } | null; levering?: { id: string } | null; bijlagen?: Bijlage[]; taken?: Taak[]; briefing?: string | null; briefing_json?: unknown } | null>(null)
  const [bezig, setBezig] = useState(false)
  const [tekst, setTekst] = useConcept(`project:${id}`)
  const [omschrijving, setOmschrijving] = useState('')
  const [titel, setTitel] = useState('')

  // onSluit verandert bij elke weergave van het bord; via een ref haalt het venster enkel opnieuw op als de kaart verandert.
  const sluit = useRef(onSluit)
  sluit.current = onSluit
  /** Titel en omschrijving zoals de server ze laatst had. Na elke bewaring laadt de kaart opnieuw: wat je intussen typte, blijft staan. */
  const vorige = useRef<{ titel: string; omschrijving: string } | null>(null)
  const laad = useCallback(async () => {
    try {
      const r = await fetch(`/api/admin/projecten?kaart=${id}`, { cache: 'no-store' })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Laden mislukt')
      const oud = vorige.current, nu = { titel: String(j.kaart.titel ?? ''), omschrijving: String(j.kaart.omschrijving ?? '') }
      vorige.current = nu
      // De server maakt van dubbele spaties in een titel één spatie; in de omschrijving telt elke nieuwe regel.
      const net = (k: 'titel' | 'omschrijving', x: string) => (k === 'titel' ? x.replace(/\s+/g, ' ') : x).trim()
      const neem = (k: 'titel' | 'omschrijving') => (x: string) => (!oud || net(k, x) === net(k, oud[k]) || net(k, x) === net(k, nu[k]) ? nu[k] : x)
      setD(j); setOmschrijving(neem('omschrijving')); setTitel(neem('titel'))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Laden mislukt')
      // Stond de kaart er al, dan blijft ze open: een notitie die je typte is anders weg.
      if (!vorige.current) sluit.current()
    }
  }, [id])
  useEffect(() => { void laad() }, [laad])

  const wijzig = async (velden: Record<string, unknown>) => {
    setBezig(true)
    try { await post({ actie: 'wijzig', id, ...velden }); await laad(); onGewijzigd() }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren mislukt') } finally { setBezig(false) }
  }
  // Wachtrij → audit of implementatie, audit → implementatie: dezelfde kaart, in de eerste fase van het nieuwe traject.
  const soortWissel = async (soort: 'audit' | 'implementatie') => {
    setBezig(true)
    try { await post({ actie: 'kies', id, soort }); toast.success(`Staat bij ${soortLabel(soort)}.`); await laad(); onGewijzigd() }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren mislukt') } finally { setBezig(false) }
  }

  if (!d) return <Venster titel="Project" onSluit={onSluit}><div className="py-8 text-center text-gray-400"><Loader2 className="h-5 w-5 animate-spin mx-auto" /></div></Venster>
  const k = d.kaart
  const fases = fasesPer.get(k.soort) ?? STANDAARD_FASES.algemeen
  const huidig = k.soort === KIEZEN ? null : faseVanKaart(fases, k.fase)
  const wie = k.wie ?? []
  // "Marco" op de kaart en "Marco Castermans" in het team is dezelfde persoon: één knop (4 dec 2026).
  const voornaam = (n: string) => n.trim().split(/\s+/)[0]?.toLowerCase() ?? ''
  const volNaam = (n: string) => {
    if (team.includes(n) || /\s/.test(n.trim())) return n
    const zelfde = team.filter((t) => voornaam(t) === voornaam(n))
    return zelfde.length === 1 ? zelfde[0] : n
  }
  const wieVol = [...new Set(wie.map(volNaam))]
  const kandidaten = [...new Set([...team, ...wieVol])]

  return (
    <Venster breed titel={k.klant_naam || k.titel} sub={<span>{BEDRIJF_NAAM[k.bedrijf]} · {soortLabel(k.soort)}{k.gearchiveerd_op ? ' · in het archief' : ''}</span>} onSluit={onSluit}>
      <div className="flex flex-wrap gap-2">
        {k.opdracht_id && <PaginaLink knop href={`/admin/opdrachten?opdracht=${k.opdracht_id}`} className="btn-secondary !py-1.5 text-sm"><ExternalLink className="h-4 w-4" />Kaart in de Pipeline</PaginaLink>}
        {d.contract && <PaginaLink knop href={`/admin/contracts/${d.contract.id}`} className="btn-secondary !py-1.5 text-sm"><FileText className="h-4 w-4" />Contract</PaginaLink>}
        {d.levering && <PaginaLink knop href={`/admin/nextgensolutions/levering?project=${d.levering.id}`} className="btn-secondary !py-1.5 text-sm"><ExternalLink className="h-4 w-4" />Workflows en user stories</PaginaLink>}
      </div>

      <label className="block">
        <span className="block text-xs font-medium text-gray-600 mb-1">Titel</span>
        <input className="input-base text-sm" value={titel} onChange={(e) => setTitel(e.target.value)} onBlur={() => { if (titel.trim() && titel.trim() !== k.titel) void wijzig({ titel }) }} />
      </label>

      {k.soort === KIEZEN && !k.gearchiveerd_op && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-2.5 flex items-center gap-2 flex-wrap">
          <span className="text-sm text-blue-950 flex-1 min-w-[180px]">In de wachtrij. Waar gaat het naartoe?</span>
          <button type="button" disabled={bezig} onClick={() => soortWissel('audit')} className="btn-secondary !py-1 text-sm">Audit</button>
          <button type="button" disabled={bezig} onClick={() => soortWissel('implementatie')} className="btn-secondary !py-1 text-sm">Implementatie</button>
        </div>
      )}
      {huidig && (
        <div>
          <span className="block text-xs font-medium text-gray-600 mb-1">Fase</span>
          <div className="flex flex-wrap gap-1.5">
            {fases.map((f, i) => (
              <button key={f.key} type="button" disabled={bezig || !!k.gearchiveerd_op} onClick={() => wijzig({ fase: f.key })} aria-pressed={huidig.key === f.key}
                className={`px-2.5 py-1 rounded-full text-xs border transition ${huidig.key === f.key ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white border-gray-200 text-gray-700 hover:border-gray-400'}`}>
                {i + 1}. {f.label}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-gray-500 mt-1">In deze fase sinds {tijdstip(k.fase_sinds)}.</p>
          {k.soort === 'audit' && !k.gearchiveerd_op && (
            <button type="button" disabled={bezig} onClick={() => soortWissel('implementatie')} className="mt-2 btn-secondary !py-1 text-sm">
              Naar implementatie <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      <div className="grid sm:grid-cols-2 gap-4">
        <div>
          <span className="block text-xs font-medium text-gray-600 mb-1">Wie werkt eraan</span>
          <div className="flex flex-wrap gap-1.5">
            {kandidaten.length ? kandidaten.map((n) => {
              const aan = wieVol.includes(n)
              return (
                <button key={n} type="button" disabled={bezig} onClick={() => wijzig({ wie: aan ? wie.filter((x) => volNaam(x) !== n) : [...wie, n], wie_gezien: wie })} aria-pressed={aan}
                  className={`inline-flex items-center gap-1.5 pl-1 pr-2.5 py-1 rounded-full text-xs border ${aan ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white border-gray-200 text-gray-700 hover:border-gray-400'}`}>
                  <PersoonFoto naam={n} maat={18} />{n.split(' ')[0]}
                </button>
              )
            }) : <span className="text-xs text-gray-400">Nog niemand in Personeel.</span>}
          </div>
        </div>
        <div>
          <span className="block text-xs font-medium text-gray-600 mb-1">Deadline</span>
          <div className="flex items-center gap-2">
            <DatumInvoer className="input-base text-sm" waarde={k.deadline ?? ''} leegMag onKies={(v) => wijzig({ deadline: v || null })} />
            {k.deadline && <button type="button" onClick={() => wijzig({ deadline: null })} className="h-9 w-9 shrink-0 rounded-lg flex items-center justify-center text-gray-400 hover:bg-gray-100 hover:text-gray-900" aria-label="Deadline weghalen"><X className="h-4 w-4" /></button>}
          </div>
          {k.deadline && <p className="mt-1"><DeadlineChip deadline={k.deadline} /></p>}
        </div>
      </div>

      {/* Tijd en rendabiliteit (4 dec 2026, meteen onder wie en deadline): timer en uren voor wie erop staat; geld enkel voor de zaakvoerders.
          Sinds 21 dec 2026 ook op de projecten van Media (uren loggen met wat je deed, per uur factureren zoals bij Solutions). */}
      <TijdBlok kaartId={k.id} bedrijf={k.bedrijf} post={post} onGewijzigd={onGewijzigd} />
      <label className="block">
        <span className="block text-xs font-medium text-gray-600 mb-1">Wat moet er gebeuren (kort)</span>
        <textarea className="input-base text-sm min-h-[60px]" value={omschrijving} onChange={(e) => setOmschrijving(e.target.value)} placeholder="In een paar zinnen: het doel en de volgende stap."
          onBlur={() => { if (omschrijving !== (k.omschrijving ?? '')) void wijzig({ omschrijving }) }} />
      </label>

      {/* Werk geven (2 dec 2026): briefing, bestanden en links, taken. Alles optioneel. */}
      <div>
        <span className="block text-xs font-medium text-gray-600 mb-1">Briefing</span>
        <div className="rounded-xl border border-gray-200 px-3 py-2">
          <Briefing woId={`project-${k.id}`} json={d.briefing_json ?? null} tekst={d.briefing ?? null} mag
            onBewaar={(json, tekst, gezien) => post({ actie: 'briefing', id, json, tekst, gezien })} />
        </div>
      </div>
      <WerkBijlagen bijlagen={d.bijlagen ?? []} post={(b) => post({ ...b, id })} open={(bid) => `/api/admin/projecten?bijlage=${bid}`} onVernieuw={laad} />
      <WerkTaken taken={d.taken ?? []} team={kandidaten} standaardWie={wieVol} post={(b) => post({ ...b, id })} onVernieuw={() => { void laad(); onGewijzigd() }} />

      <div>
        <span className="block text-xs font-medium text-gray-600 mb-1">Notities</span>
        <div className="flex gap-2">
          <textarea className="input-base text-sm min-h-[44px] flex-1" value={tekst} onChange={(e) => setTekst(e.target.value)} placeholder="Wat gebeurde er, wat is de volgende stap?" />
          <button type="button" disabled={bezig || !tekst.trim()} className="btn-primary !py-1.5 text-sm self-start"
            onClick={async () => { setBezig(true); try { await post({ actie: 'notitie', id, tekst }); setTekst(''); await laad(); onGewijzigd() } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren mislukt') } finally { setBezig(false) } }}>Plaatsen</button>
        </div>
        <ul className="mt-3 space-y-2">
          {d.notities.map((n) => (
            <li key={n.id} className={`text-sm rounded-lg px-3 py-2 ${n.soort === 'systeem' ? 'bg-gray-50 text-gray-600' : 'bg-white border border-gray-200 text-gray-900'}`}>
              <p className="whitespace-pre-wrap">{n.tekst}</p>
              <p className="text-[11px] text-gray-400 mt-0.5">{tijdstip(n.created_at)}{n.auteur_naam ? ` · ${n.auteur_naam}` : ''}</p>
            </li>
          ))}
        </ul>
      </div>

      <div className="pt-2 border-t border-gray-100 flex justify-end">
        <button type="button" disabled={bezig} className="btn-secondary !py-1.5 text-sm"
          onClick={async () => { setBezig(true); try { await post({ actie: 'archiveer', id, terug: !!k.gearchiveerd_op }); toast.success(k.gearchiveerd_op ? 'Terug op het bord.' : 'Gearchiveerd.'); onGewijzigd(); onSluit() } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren mislukt') } finally { setBezig(false) } }}>
          {k.gearchiveerd_op ? <><RotateCcw className="h-4 w-4" />Terugzetten</> : <><Archive className="h-4 w-4" />Archiveren</>}
        </button>
      </div>
    </Venster>
  )
}

// ── Lopende projecten toevoegen ──────────────────────────────────────────────

function ToevoegenVenster({ bedrijf, lopend, onSluit, onKlaar }: { bedrijf: UitvoeringBedrijf; lopend: Bord['lopend']; onSluit: () => void; onKlaar: () => void }) {
  const solutions = bedrijf === 'nextgensolutions'
  const [keuze, setKeuze] = useState<Record<string, string>>({})
  const [bezig, setBezig] = useState(false)
  const gekozen = Object.entries(keuze).filter(([, v]) => v)
  const voegToe = async () => {
    setBezig(true)
    try {
      let n = 0
      const groepen = new Map<string, string[]>()
      for (const [id, v] of gekozen) groepen.set(v, [...(groepen.get(v) ?? []), id])
      for (const [v, ids] of groepen) {
        const j = await post({ actie: 'toevoegen', bedrijf: PAD_VAN_BEDRIJF[bedrijf], ids, soort: solutions && v !== 'ja' && v !== 'later' ? v : null })
        n += Number(j.nieuw ?? 0)
      }
      toast.success(n === 1 ? '1 kaart op het bord.' : `${n} kaarten op het bord.`)
      onKlaar()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Toevoegen mislukt') } finally { setBezig(false) }
  }
  return (
    <Venster breed titel="Lopende projecten toevoegen" sub="Projecten die in de Pipeline al In uitvoering staan, maar nog niet op dit bord." onSluit={onSluit}>
      <ul className="divide-y divide-gray-100 -my-2">
        {lopend.map((p) => (
          <li key={p.id} className="py-2 flex items-center gap-3 flex-wrap">
            <span className="flex-1 min-w-[180px]">
              <span className="block text-sm text-gray-900">{p.naam}</span>
              {p.titel && p.titel !== p.naam && <span className="block text-xs text-gray-500 truncate">{p.titel}</span>}
            </span>
            {solutions ? (
              <select className="input-base text-sm !w-auto" value={keuze[p.id] ?? ''} onChange={(e) => setKeuze((k) => ({ ...k, [p.id]: e.target.value }))} aria-label={`Soort voor ${p.naam}`}>
                <option value="">Niet toevoegen</option>
                {NGS_SOORTEN.map((s) => <option key={s.key} value={s.key}>{s.label}{p.contractSoort === s.key ? ' (contract)' : ''}</option>)}
                <option value="later">Later kiezen</option>
              </select>
            ) : (
              <label className="inline-flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" className="accent-gray-900" checked={!!keuze[p.id]} onChange={(e) => setKeuze((k) => ({ ...k, [p.id]: e.target.checked ? 'ja' : '' }))} />Toevoegen
              </label>
            )}
          </li>
        ))}
      </ul>
      <p className="text-xs text-gray-500">{solutions ? 'Elk project komt in de eerste fase van zijn soort. Anders = geen apart traject.' : 'Eén kaart per dienst van het project, in de eerste fase.'}</p>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onSluit} className="btn-secondary text-sm">Annuleren</button>
        <button type="button" onClick={voegToe} disabled={bezig || !gekozen.length} className="btn-primary text-sm">{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}Toevoegen ({gekozen.length})</button>
      </div>
    </Venster>
  )
}

// ── Fases aanpassen (zaakvoerders) ───────────────────────────────────────────

function FasesVenster({ soort, label, fases, onSluit, onKlaar }: { soort: string; label: string; fases: Fase[]; onSluit: () => void; onKlaar: () => void }) {
  const [lijst, setLijst] = useState<Fase[]>(fases)
  const begin = useRef(fases)
  const [bezig, setBezig] = useState(false)
  const zet = (i: number, v: Partial<Fase>) => setLijst((l) => l.map((x, j) => j === i ? { ...x, ...v } : x))
  const schuif = (i: number, r: -1 | 1) => setLijst((l) => { const n = [...l]; const j = i + r; if (j < 0 || j >= n.length) return l; [n[i], n[j]] = [n[j], n[i]]; return n })
  const bewaar = async () => {
    setBezig(true)
    try { await post({ actie: 'fases', soort, fases: lijst, gezien: begin.current }); toast.success('Fases bewaard.'); onKlaar() }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren mislukt') } finally { setBezig(false) }
  }
  return (
    <Venster titel={`Fases: ${label}`} sub="Kaarten in een fase die je weghaalt, staan daarna in de eerste fase." onSluit={onSluit}>
      <ol className="space-y-1.5">
        {lijst.map((f, i) => (
          <li key={`${f.key}-${i}`} className="flex items-center gap-1.5">
            <span className="w-5 text-xs text-gray-400 tabular-nums">{i + 1}.</span>
            <input className="input-base text-sm flex-1" value={f.label} maxLength={40} onChange={(e) => zet(i, { label: e.target.value })} aria-label={`Fase ${i + 1}`} />
            <button type="button" onClick={() => schuif(i, -1)} disabled={i === 0} className="h-8 w-8 rounded-lg flex items-center justify-center text-gray-500 hover:bg-gray-100 disabled:opacity-30" aria-label="Hoger"><ChevronUp className="h-4 w-4" /></button>
            <button type="button" onClick={() => schuif(i, 1)} disabled={i === lijst.length - 1} className="h-8 w-8 rounded-lg flex items-center justify-center text-gray-500 hover:bg-gray-100 disabled:opacity-30" aria-label="Lager"><ChevronDown className="h-4 w-4" /></button>
            <button type="button" onClick={() => setLijst((l) => l.filter((_, j) => j !== i))} disabled={lijst.length <= 1} className="h-8 w-8 rounded-lg flex items-center justify-center text-gray-400 hover:bg-red-50 hover:text-red-700 disabled:opacity-30" aria-label="Weghalen"><Trash2 className="h-4 w-4" /></button>
          </li>
        ))}
      </ol>
      <div className="flex items-center gap-2 flex-wrap">
        <button type="button" onClick={() => setLijst((l) => [...l, { key: '', label: 'Nieuwe fase' }])} disabled={lijst.length >= 12} className="btn-secondary !py-1.5 text-sm"><Plus className="h-4 w-4" />Fase</button>
        <button type="button" onClick={() => setLijst(STANDAARD_FASES[soort] ?? STANDAARD_FASES.algemeen)} className="text-xs text-gray-500 hover:underline">Beginwaarden terugzetten</button>
        <div className="ml-auto flex gap-2">
          <button type="button" onClick={onSluit} className="btn-secondary text-sm">Annuleren</button>
          <button type="button" onClick={bewaar} disabled={bezig} className="btn-primary text-sm">{bezig && <Loader2 className="h-4 w-4 animate-spin" />}Bewaren</button>
        </div>
      </div>
    </Venster>
  )
}

// ── Nieuw project zonder Pipeline ────────────────────────────────────────────

/**
 * Werk geven zonder dat het eerst door de Pipeline gaat (2 dec 2026): titel,
 * soort, eventueel een klant, wie eraan werkt en een deadline. De briefing,
 * bestanden en taken voeg je daarna toe in de kaart die meteen opengaat.
 */
function NieuwProjectVenster({ bedrijf, soorten, team, ik, standaardSoort, zaakvoerder, onSluit, onKlaar }: {
  bedrijf: UitvoeringBedrijf; soorten: { key: string; label: string }[]; team: string[]; ik: string | null; standaardSoort: string | null; zaakvoerder: boolean
  onSluit: () => void; onKlaar: (id: string) => void
}) {
  // Per uur of vaste prijs: meteen kiezen (enkel de zaakvoerders; Solutions 13 dec 2026, Media 21 dec 2026).
  // Solutions start op Per uur, Media op Vaste prijs (zoals de meeste projecten van Media).
  const metFacturatie = zaakvoerder
  const [facturatie, setFacturatie] = useState<FacturatieSoort>(bedrijf === 'nextgensolutions' ? 'uren' : 'vast')
  const [bedrag, setBedrag] = useState('')
  const [titel, setTitel] = useState('')
  const [soort, setSoort] = useState(standaardSoort ?? soorten[0]?.key ?? '')
  const [klanten, setKlanten] = useState<KlantOptie[] | null>(null)
  const [klant, setKlant] = useState<KlantOptie | null>(null)
  const [wie, setWie] = useState<string[]>([])
  const [deadline, setDeadline] = useState('')
  const [omschrijving, setOmschrijving] = useState('')
  const [bezig, setBezig] = useState(false)
  useEffect(() => { void haalKlanten().then(setKlanten) }, [])
  // ik = de voornaam, het team = volledige namen: niet twee keer dezelfde persoon in de keuze (3 dec 2026).
  const kandidaten = [...new Set([...team, ...(ik && !team.some((t) => t === ik || t.split(' ')[0] === ik) ? [ik] : [])])]

  const maak = async () => {
    setBezig(true)
    try {
      const j = await post({ actie: 'nieuw', bedrijf, soort, titel, client_id: klant?.id ?? null, wie, deadline: deadline || null, omschrijving,
        ...(metFacturatie && isFacturatieSoort(facturatie) ? { facturatie_soort: facturatie, ...(facturatie === 'uren' ? { uurtarief: bedrag } : { projectwaarde: bedrag }) } : {}) })
      toast.success('Project gemaakt. Voeg de briefing, bestanden en taken toe.')
      if (j.waarschuwing) toast.error(String(j.waarschuwing), { duration: 15000 })
      onKlaar(String(j.id))
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') } finally { setBezig(false) }
  }

  return (
    <Venster breed titel="Nieuw project" sub={`${BEDRIJF_NAAM[bedrijf]} · zonder Pipeline. De briefing, bestanden en taken voeg je daarna toe.`} onSluit={onSluit}>
      <div className="space-y-4">
        <label className="block">
          <span className="block text-xs font-medium text-gray-600 mb-1">Titel</span>
          <input autoFocus className="input-base text-sm" value={titel} onChange={(e) => setTitel(e.target.value)} placeholder="Bv. Chatbot voor de website" />
        </label>
        <div>
          <span className="block text-xs font-medium text-gray-600 mb-1">Soort</span>
          <div className="flex flex-wrap gap-1.5">
            {soorten.map((s) => (
              <button key={s.key} type="button" onClick={() => setSoort(s.key)} aria-pressed={soort === s.key}
                className={`px-2.5 py-1 rounded-full text-xs border ${soort === s.key ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white border-gray-200 text-gray-700 hover:border-gray-400'}`}>{s.label}</button>
            ))}
          </div>
        </div>
        {metFacturatie && (
          <div>
            <span className="block text-xs font-medium text-gray-600 mb-1">Hoe factureren we?</span>
            <div className="flex items-center gap-2 flex-wrap">
              <div className="inline-flex p-1 rounded-full bg-gray-100">
                {([['uren', 'Per uur'], ['vast', 'Vaste prijs']] as const).map(([key, label]) => (
                  <button key={key} type="button" onClick={() => { setFacturatie(key); setBedrag('') }} aria-pressed={facturatie === key}
                    className={`px-3 py-1 rounded-full text-sm transition ${facturatie === key ? 'bg-white shadow-sm text-gray-900 font-semibold' : 'text-gray-600 hover:text-gray-900'}`}>{label}</button>
                ))}
              </div>
              <label className="flex items-center gap-2 text-sm">
                <span className="text-gray-600">{facturatie === 'uren' ? 'Uurtarief' : 'Projectwaarde'}</span>
                <input className="input-base !py-1 text-sm w-28" inputMode="decimal" value={bedrag} onChange={(e) => setBedrag(e.target.value)} placeholder={facturatie === 'uren' ? '€ per uur' : 'mag leeg'} />
                <span className="text-xs text-gray-500">excl. btw</span>
              </label>
            </div>
            {facturatie === 'uren' && <p className="mt-1 text-xs text-gray-500">De uren van een maand komen bij Te factureren en worden op de laatste dag van die maand gefactureerd.</p>}
          </div>
        )}
        <div>
          <span className="block text-xs font-medium text-gray-600 mb-1">Klant (mag leeg)</span>
          <KlantKiezer klanten={klanten} waarde={klant?.id ?? ''} onKies={setKlant} onNieuw={(k) => setKlanten((l) => [...(l ?? []), k])} leegLabel="Geen klant (intern)" bron="project" id="project-klant" />
        </div>
        <div>
          <span className="block text-xs font-medium text-gray-600 mb-1">Wie werkt eraan</span>
          <div className="flex flex-wrap gap-1.5">
            {kandidaten.map((n) => {
              const aan = wie.includes(n)
              return (
                <button key={n} type="button" onClick={() => setWie(aan ? wie.filter((x) => x !== n) : [...wie, n])} aria-pressed={aan}
                  className={`inline-flex items-center gap-1.5 pl-1 pr-2.5 py-1 rounded-full text-xs border ${aan ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white border-gray-200 text-gray-700 hover:border-gray-400'}`}>
                  <PersoonFoto naam={n} maat={18} />{n.split(' ')[0]}
                </button>
              )
            })}
          </div>
        </div>
        <label className="block">
          <span className="block text-xs font-medium text-gray-600 mb-1">Deadline (mag leeg)</span>
          <input type="date" className="input-base text-sm w-auto" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
        </label>
        <label className="block">
          <span className="block text-xs font-medium text-gray-600 mb-1">Wat moet er gebeuren (kort, mag leeg)</span>
          <textarea className="input-base text-sm min-h-[60px]" value={omschrijving} onChange={(e) => setOmschrijving(e.target.value)} />
        </label>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onSluit} className="btn-secondary">Annuleren</button>
          <button type="button" disabled={bezig || !titel.trim() || !soort} onClick={maak} className="btn-primary">{bezig && <Loader2 className="h-4 w-4 animate-spin" />}Project maken</button>
        </div>
      </div>
    </Venster>
  )
}
