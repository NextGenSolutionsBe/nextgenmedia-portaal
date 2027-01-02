'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CalendarDays, ChevronLeft, ChevronRight, Landmark, Loader2, Plus, Settings, ListChecks, LayoutGrid } from 'lucide-react'
import {
  CATEGORIEEN, ONDERNEMINGEN, STATUSSEN, OPVOLG_STATUSSEN, dashboard, isAfgewerkt, kleurVan, anker, datumKort, datumLang, ondernemingLabel,
  rodeWaarschuwing, resterend, statusLabel, type FiscaleTaak,
} from '@/lib/fiscaal/model'
import { KLEUR, Legende, StatusChip, Resterend, bedragVan, geld, ondKort, vandaag, type Data } from './gedeeld'
import { TaakVenster } from './taak-venster'
import { GebeurtenisVenster } from './gebeurtenis'
import { InstellingenScherm } from './instellingen'
import { vloei } from '@/lib/beweging'

type Tab = 'overzicht' | 'lijst' | 'kalender' | 'instellingen'
type Tegel = 'aangiften' | 'betalingen' | 'teruggaven' | 'achterstallig' | 'boekhouder' | 'bevestiging' | 'waarschuwing'
const TEGEL_NAAM: Record<Tegel, string> = {
  aangiften: 'Openstaande aangiften', betalingen: 'Openstaande betalingen', teruggaven: 'Verwachte btw-teruggaven', achterstallig: 'Achterstallige taken',
  boekhouder: 'Taken bij de boekhouder', bevestiging: 'Taken die bevestiging nodig hebben', waarschuwing: 'Wettelijke deadline binnen zeven dagen',
}

type Filters = { onderneming: string; categorie: string; status: string; wie: string }
const LEEG: Filters = { onderneming: 'alle', categorie: 'alle', status: 'alle', wie: 'alle' }

export function FiscaalClient({ openTaak, beginTab }: { openTaak: string | null; beginTab: Tab }) {
  const [data, setData] = useState<Data | null>(null)
  const [fout, setFout] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>(beginTab)
  const [open, setOpen] = useState<string | null>(openTaak)
  const [gebeurtenis, setGebeurtenis] = useState(false)
  const [filters, setFilters] = useState<Filters>(LEEG)
  const [weergave, setWeergave] = useState<'open' | 'af' | 'inactief' | 'alles'>('open')
  const [tegel, setTegel] = useState<Tegel | null>(null)

  const laad = useCallback(async () => {
    try {
      const r = await fetch('/api/admin/fiscaal', { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error ?? 'Laden mislukt')
      setData(j as Data); setFout(null)
    } catch (e) { setFout(e instanceof Error ? e.message : 'Laden mislukt') }
  }, [])
  useEffect(() => { void laad() }, [laad])

  // De adresbalk volgt de open taak en het tabblad (terugkeren of delen).
  useEffect(() => {
    const u = new URL(window.location.href)
    if (open) u.searchParams.set('taak', open); else u.searchParams.delete('taak')
    if (tab !== 'overzicht') u.searchParams.set('tab', tab); else u.searchParams.delete('tab')
    window.history.replaceState(null, '', u.toString())
  }, [open, tab])

  const vandaagDag = vandaag()
  // Plaatshouders waarvan de instelling intussen aan staat, tonen we niet meer.
  const taken = useMemo(() => (data ? data.taken.filter((t) => !t.sleutel.startsWith('plh:') || data.actueel.includes(t.sleutel)) : []), [data])
  const dash = useMemo(() => dashboard(taken, vandaagDag), [taken, vandaagDag])
  const tegelIds = useMemo(() => {
    if (!tegel) return null
    const lijst = { aangiften: dash.openAangiften, betalingen: dash.openBetalingen, teruggaven: dash.verwachteTeruggaven.taken, achterstallig: dash.achterstallig, boekhouder: dash.bijBoekhouder, bevestiging: dash.bevestiging, waarschuwing: dash.waarschuwing }[tegel]
    return new Set(lijst.map((t) => t.id))
  }, [tegel, dash])

  const gefilterd = useMemo(() => taken.filter((t) => (filters.onderneming === 'alle' || t.onderneming === filters.onderneming)
    && (filters.categorie === 'alle' || t.categorie === filters.categorie)
    && (filters.status === 'alle' || t.status === filters.status)
    && (filters.wie === 'alle' || (filters.wie === 'niemand' ? !t.verantwoordelijke : t.verantwoordelijke === filters.wie))), [taken, filters])

  const naarLijst = (k: Tegel) => { setTegel(k); setWeergave('alles'); setFilters(LEEG); setTab('lijst') }
  const taak = data?.taken.find((t) => t.id === open) ?? null
  const bijgewerkt = (t: FiscaleTaak) => setData((d) => (d ? { ...d, taken: d.taken.map((x) => (x.id === t.id ? t : x)) } : d))

  if (!data) return (
    <div className="space-y-4">
      <Kop onGebeurtenis={() => null} />
      {fout ? <div className="card-base text-sm text-red-700">{fout} <button type="button" className="underline ml-2" onClick={() => void laad()}>Opnieuw</button></div>
        : <div className="card-base flex items-center gap-2 text-sm text-gray-600"><Loader2 className="h-4 w-4 animate-spin" />De fiscale taken laden. De eerste keer worden ze klaargezet, dat duurt even.</div>}
    </div>
  )

  return (
    <div className="space-y-5 animate-fade-in pb-16">
      <Kop onGebeurtenis={() => setGebeurtenis(true)} />

      <div className="tab-strook max-w-full overflow-x-auto" role="tablist" aria-label="Weergave">
        {([['overzicht', 'Overzicht', LayoutGrid], ['lijst', 'Lijst', ListChecks], ['kalender', 'Kalender', CalendarDays], ['instellingen', 'Instellingen', Settings]] as const).map(([k, l, I]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className="tab-pil"><I className="h-4 w-4" />{l}</button>
        ))}
      </div>

      {dash.waarschuwing.length > 0 && tab !== 'instellingen' && (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-red-800">{dash.waarschuwing.length === 1 ? 'Eén wettelijke deadline' : `${dash.waarschuwing.length} wettelijke deadlines`} binnen zeven dagen, nog niet ingediend of betaald</div>
              <ul className="mt-2 space-y-1">
                {dash.waarschuwing.slice(0, 6).map((t) => (
                  <li key={t.id}>
                    <button type="button" onClick={() => setOpen(t.id)} className="text-sm text-red-800 hover:underline text-left">
                      {t.titel} · {ondKort(t.onderneming)} · {datumKort(t.wettelijke_deadline!)} ({resterend(t.wettelijke_deadline, vandaagDag).toLowerCase()})
                    </button>
                  </li>
                ))}
              </ul>
              {dash.waarschuwing.length > 6 && <button type="button" onClick={() => naarLijst('waarschuwing')} className="mt-1 text-xs font-semibold text-red-800 underline">Alle {dash.waarschuwing.length} bekijken</button>}
            </div>
          </div>
        </div>
      )}

      {tab === 'overzicht' && <Overzicht dash={dash} onTegel={naarLijst} onOpen={setOpen} />}

      {(tab === 'lijst' || tab === 'kalender') && (
        <FilterBalk data={data} filters={filters} setFilters={(f) => { setFilters(f); setTegel(null) }} tegel={tegel} wisTegel={() => setTegel(null)}
          weergave={tab === 'lijst' ? weergave : null} setWeergave={setWeergave} />
      )}
      {tab === 'lijst' && <Lijst taken={gefilterd.filter((t) => !tegelIds || tegelIds.has(t.id))} weergave={tegelIds ? 'alles' : weergave} onOpen={setOpen} />}
      {tab === 'kalender' && <Kalender taken={gefilterd} onOpen={setOpen} />}
      {tab === 'instellingen' && <InstellingenScherm data={data} onBewaard={() => void laad()} />}

      {taak && <TaakVenster key={taak.id} taak={taak} data={data} onSluit={() => setOpen(null)} onBewaard={bijgewerkt} onHerlaad={() => void laad()} />}
      {open && !taak && <OnbekendeTaak onSluit={() => setOpen(null)} />}
      {gebeurtenis && <GebeurtenisVenster onSluit={() => setGebeurtenis(false)} onKlaar={() => { setGebeurtenis(false); void laad() }} />}
    </div>
  )
}

function Kop({ onGebeurtenis }: { onGebeurtenis: () => void }) {
  return (
    <div className="flex items-start justify-between gap-3 flex-wrap">
      <div className="min-w-0">
        <h1 className="text-xl sm:text-2xl font-semibold flex items-center gap-2"><Landmark className="h-6 w-6" />Boekhouding & Fiscaal</h1>
        <p className="text-sm text-gray-500 mt-0.5">Fiscale deadlines en taken van de eenmanszaak en NextGen Agency BV.</p>
      </div>
      <button type="button" onClick={onGebeurtenis} className="btn-secondary text-sm"><Plus className="h-4 w-4" />Gebeurtenis registreren</button>
    </div>
  )
}

function OnbekendeTaak({ onSluit }: { onSluit: () => void }) {
  return (
    <div className="card-base text-sm flex items-center justify-between gap-3">
      Deze taak bestaat niet (meer).
      <button type="button" onClick={onSluit} className="btn-secondary text-sm">Sluiten</button>
    </div>
  )
}

function Overzicht({ dash, onTegel, onOpen }: { dash: ReturnType<typeof dashboard>; onTegel: (k: Tegel) => void; onOpen: (id: string) => void }) {
  const e = dash.eerstvolgende
  const vandaagDag = vandaag()
  const tegels: { k: Tegel; waarde: string; sub?: string }[] = [
    { k: 'aangiften', waarde: String(dash.openAangiften.length) },
    { k: 'betalingen', waarde: String(dash.openBetalingen.length) },
    { k: 'teruggaven', waarde: geld(dash.verwachteTeruggaven.totaal), sub: `${dash.verwachteTeruggaven.taken.length} ${dash.verwachteTeruggaven.taken.length === 1 ? 'aangifte' : 'aangiften'}` },
    { k: 'achterstallig', waarde: String(dash.achterstallig.length) },
    { k: 'boekhouder', waarde: String(dash.bijBoekhouder.length), sub: 'Klaar voor controle' },
    { k: 'bevestiging', waarde: String(dash.bevestiging.length), sub: 'Deadline nog te bevestigen' },
  ]
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <button type="button" onClick={() => e && onOpen(e.id)} className="tegel text-left sm:col-span-2 hover:border-gray-400">
          <div className="tegel-kop"><span className="icoon-chip"><CalendarDays className="h-4 w-4" /></span><span className="tegel-titel">Eerstvolgende fiscale deadline</span></div>
          {e ? <>
            <div className="tegel-cijfer !text-lg sm:!text-2xl">{datumLang(e.wettelijke_deadline!)}</div>
            <div className="text-sm text-gray-600 min-w-0 truncate">{e.titel} · {ondernemingLabel(e.onderneming)} · <span className="font-semibold">{resterend(e.wettelijke_deadline, vandaagDag)}</span></div>
          </> : <div className="text-sm text-gray-500">Geen open deadlines.</div>}
        </button>
        <div className="tegel">
          <div className="tegel-kop"><span className="tegel-titel">Verwachte belastingbetalingen</span></div>
          <div className="tegel-cijfer !text-lg sm:!text-2xl whitespace-nowrap">{geld(dash.verwachteBetalingen)}</div>
          <div className="text-xs text-gray-500">Bedragen te betalen bij de open betalingen</div>
        </div>
        {tegels.map((t) => (
          <button key={t.k} type="button" onClick={() => onTegel(t.k)} className="tegel text-left hover:border-gray-400">
            <div className="tegel-kop"><span className="tegel-titel">{TEGEL_NAAM[t.k]}</span></div>
            <div className={`tegel-cijfer !text-lg sm:!text-2xl whitespace-nowrap ${t.k === 'achterstallig' && dash.achterstallig.length ? '!text-red-700' : ''}`}>{t.waarde}</div>
            {t.sub && <div className="text-xs text-gray-500">{t.sub}</div>}
          </button>
        ))}
      </div>
      <Legende />
    </div>
  )
}

function FilterBalk({ data, filters, setFilters, tegel, wisTegel, weergave, setWeergave }: {
  data: Data; filters: Filters; setFilters: (f: Filters) => void; tegel: Tegel | null; wisTegel: () => void
  weergave: 'open' | 'af' | 'inactief' | 'alles' | null; setWeergave: (w: 'open' | 'af' | 'inactief' | 'alles') => void
}) {
  const wie = [...new Set([...data.personen, ...data.taken.map((t) => t.verantwoordelijke).filter((x): x is string => !!x)])].sort()
  const sel = (k: keyof Filters, label: string, opties: [string, string][]) => (
    <select aria-label={label} value={filters[k]} onChange={(e) => setFilters({ ...filters, [k]: e.target.value })} className={`input-base w-auto text-sm ${filters[k] === 'alle' ? '' : 'border-gray-900'}`}>
      {opties.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  )
  return (
    <div className="flex flex-wrap items-center gap-2">
      {weergave && (
        <div className="tab-strook" role="tablist" aria-label="Toon">
          {([['open', 'Open'], ['af', 'Afgewerkt'], ['inactief', 'Niet actief'], ['alles', 'Alles']] as const).map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={!tegel && weergave === k} onClick={() => { wisTegel(); setWeergave(k) }} className="tab-pil !px-3 !py-1">{l}</button>
          ))}
        </div>
      )}
      {sel('onderneming', 'Onderneming', [['alle', 'Alle ondernemingen'], ...ONDERNEMINGEN.map((o) => [o.key, o.label] as [string, string])])}
      {sel('categorie', 'Categorie', [['alle', 'Alle categorieën'], ...CATEGORIEEN.map((c) => [c, c] as [string, string])])}
      {sel('status', 'Status', [['alle', 'Alle statussen'], ...[...STATUSSEN, ...OPVOLG_STATUSSEN.filter((s) => s.key !== 'betaald')].map((s) => [s.key, s.label] as [string, string])])}
      {sel('wie', 'Verantwoordelijke', [['alle', 'Iedereen'], ...wie.map((w) => [w, w] as [string, string]), ['niemand', 'Zonder verantwoordelijke']])}
      {tegel && (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-gray-900 text-white px-3 py-1 text-xs font-semibold">
          {TEGEL_NAAM[tegel]}<button type="button" onClick={wisTegel} aria-label="Filter weghalen" className="opacity-80 hover:opacity-100">×</button>
        </span>
      )}
    </div>
  )
}

function Lijst({ taken, weergave, onOpen }: { taken: FiscaleTaak[]; weergave: 'open' | 'af' | 'inactief' | 'alles'; onOpen: (id: string) => void }) {
  const lijst = taken.filter((t) => weergave === 'alles' ? true
    : weergave === 'inactief' ? !t.actief
      : weergave === 'af' ? t.actief && isAfgewerkt(t)
        : t.actief && !isAfgewerkt(t))
    .sort((a, b) => (anker(a) ?? '9999').localeCompare(anker(b) ?? '9999') || a.titel.localeCompare(b.titel))
  if (!lijst.length) return <div className="card-base text-sm text-gray-500">Geen taken met deze filters.</div>
  // Per maand van de datum in de kalender.
  const groepen = new Map<string, FiscaleTaak[]>()
  for (const t of lijst) { const a = anker(t); const k = a ? a.slice(0, 7) : 'zonder'; groepen.set(k, [...(groepen.get(k) ?? []), t]) }
  const naam = (k: string) => (k === 'zonder' ? 'Zonder datum' : new Date(`${k}-15T12:00:00Z`).toLocaleDateString('nl-BE', { month: 'long', year: 'numeric', timeZone: 'UTC' }))
  return (
    <div className="space-y-4">
      {[...groepen].map(([k, rijen]) => (
        <div key={k} className="card-base !p-0 overflow-hidden">
          <div className="px-4 py-2 label-mono text-[10.5px] uppercase text-gray-500 border-b border-gray-100 capitalize">{naam(k)} · {rijen.length}</div>
          <ul ref={vloei} className="divide-y divide-gray-100">
            {rijen.map((t) => <Rij key={t.id} t={t} onOpen={onOpen} />)}
          </ul>
        </div>
      ))}
      <Legende />
    </div>
  )
}

function Rij({ t, onOpen }: { t: FiscaleTaak; onOpen: (id: string) => void }) {
  const k = kleurVan(t, vandaag())
  return (
    <li>
      <button type="button" onClick={() => onOpen(t.id)} className="w-full text-left flex items-stretch gap-3 px-4 py-2.5 hover:bg-gray-50">
        <span className={`w-1 rounded-full shrink-0 ${KLEUR[k].streep}`} />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-sm font-semibold truncate">{t.titel}</span>
            {rodeWaarschuwing(t, vandaag()) && <AlertTriangle className="h-3.5 w-3.5 text-red-600" aria-label="Binnen zeven dagen" />}
          </span>
          <span className="block text-xs text-gray-500 truncate">
            {ondernemingLabel(t.onderneming)} · {t.categorie}{t.aangifteperiode ? ` · ${t.aangifteperiode}` : ''}{t.verantwoordelijke ? ` · ${t.verantwoordelijke}` : ''}
          </span>
        </span>
        <span className="hidden sm:flex flex-col items-end justify-center gap-0.5 shrink-0 text-right">
          <span className="text-xs text-gray-600 whitespace-nowrap">
            {t.wettelijke_deadline ? `Wettelijk ${datumKort(t.wettelijke_deadline)}${t.deadline_te_bevestigen ? ' (nog te bevestigen)' : ''}` : t.deadline_te_bevestigen ? 'Deadline nog te bevestigen' : t.soort === 'opvolging' ? `Vervallen ${t.startdatum ? datumKort(t.startdatum) : ''}` : ''}
          </span>
          {t.interne_deadline && <span className="text-[11px] text-gray-400 whitespace-nowrap">{t.soort === 'opvolging' ? 'Volgende opvolging' : 'Intern'} {datumKort(t.interne_deadline)}</span>}
        </span>
        <span className="flex flex-col items-end justify-center gap-1 shrink-0">
          <StatusChip t={t} />
          <span className="flex items-center gap-2">{bedragVan(t) && <span className="text-xs font-semibold tabular-nums whitespace-nowrap">{bedragVan(t)}</span>}<Resterend t={t} /></span>
        </span>
      </button>
    </li>
  )
}

// ── Kalender ──

function Kalender({ taken, onOpen }: { taken: FiscaleTaak[]; onOpen: (id: string) => void }) {
  const [maand, setMaand] = useState(() => vandaag().slice(0, 7))
  const [modus, setModus] = useState<'wettelijk' | 'intern'>('wettelijk')
  const dagVan = (t: FiscaleTaak) => (modus === 'intern' ? t.interne_deadline ?? t.wettelijke_deadline ?? t.startdatum : t.wettelijke_deadline ?? t.interne_deadline ?? t.startdatum)
  const perDag = useMemo(() => {
    const m = new Map<string, FiscaleTaak[]>()
    for (const t of taken) { if (!t.actief) continue; const d = dagVan(t); if (d) m.set(d, [...(m.get(d) ?? []), t]) }
    return m
  }, [taken, modus]) // eslint-disable-line react-hooks/exhaustive-deps
  const [j, mm] = maand.split('-').map(Number)
  const eerste = new Date(Date.UTC(j, mm - 1, 1))
  const verschuiving = (eerste.getUTCDay() + 6) % 7
  const dagen = Array.from({ length: 42 }, (_, i) => new Date(Date.UTC(j, mm - 1, 1 - verschuiving + i)).toISOString().slice(0, 10))
  const zichtbaar = dagen.slice(35).every((d) => d.slice(0, 7) !== maand) ? dagen.slice(0, 35) : dagen
  const wissel = (n: number) => { const d = new Date(Date.UTC(j, mm - 1 + n, 1)); setMaand(d.toISOString().slice(0, 7)) }
  const titel = eerste.toLocaleDateString('nl-BE', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const vandaagDag = vandaag()
  const inMaand = [...perDag].filter(([d]) => d.slice(0, 7) === maand).sort(([a], [b]) => a.localeCompare(b))
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => wissel(-1)} className="btn-secondary !px-2.5" aria-label="Vorige maand"><ChevronLeft className="h-4 w-4" /></button>
        <div className="text-base font-semibold capitalize min-w-[150px] text-center">{titel}</div>
        <button type="button" onClick={() => wissel(1)} className="btn-secondary !px-2.5" aria-label="Volgende maand"><ChevronRight className="h-4 w-4" /></button>
        <button type="button" onClick={() => setMaand(vandaag().slice(0, 7))} className="btn-secondary text-sm">Vandaag</button>
        <div className="tab-strook ml-auto" role="tablist" aria-label="Datum">
          <button type="button" role="tab" aria-selected={modus === 'wettelijk'} onClick={() => setModus('wettelijk')} className="tab-pil !px-3 !py-1">Wettelijke deadline</button>
          <button type="button" role="tab" aria-selected={modus === 'intern'} onClick={() => setModus('intern')} className="tab-pil !px-3 !py-1">Interne deadline</button>
        </div>
      </div>

      {/* Computer: een maandrooster. */}
      <div className="hidden md:block card-base !p-0 overflow-hidden">
        <div className="grid grid-cols-7 border-b border-gray-100">
          {['ma', 'di', 'wo', 'do', 'vr', 'za', 'zo'].map((d) => <div key={d} className="px-2 py-1.5 label-mono text-[10px] uppercase text-gray-500">{d}</div>)}
        </div>
        <div className="grid grid-cols-7">
          {zichtbaar.map((d) => {
            const rijen = perDag.get(d) ?? []
            const ander = d.slice(0, 7) !== maand
            return (
              <div key={d} className={`min-h-[110px] border-b border-r border-gray-100 p-1.5 space-y-1 ${ander ? 'bg-gray-50/60' : ''}`}>
                <div className={`text-[11px] font-semibold ${d === vandaagDag ? 'inline-flex h-5 w-5 items-center justify-center rounded-full bg-gray-900 text-white' : ander ? 'text-gray-300' : 'text-gray-500'}`}>{Number(d.slice(8))}</div>
                {rijen.map((t) => <KalenderItem key={t.id} t={t} onOpen={onOpen} />)}
              </div>
            )
          })}
        </div>
      </div>

      {/* Gsm: per dag een lijst. */}
      <div className="md:hidden space-y-3">
        {inMaand.length === 0 && <div className="card-base text-sm text-gray-500">Niets deze maand.</div>}
        {inMaand.map(([d, rijen]) => (
          <div key={d} className="card-base !p-3 space-y-2">
            <div className="text-xs font-semibold text-gray-500 capitalize">{new Date(`${d}T12:00:00Z`).toLocaleDateString('nl-BE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })}</div>
            {rijen.map((t) => <KalenderItem key={t.id} t={t} onOpen={onOpen} />)}
          </div>
        ))}
      </div>
      <Legende />
    </div>
  )
}

function KalenderItem({ t, onOpen }: { t: FiscaleTaak; onOpen: (id: string) => void }) {
  const k = kleurVan(t, vandaag())
  const bedrag = bedragVan(t)
  return (
    <button type="button" onClick={() => onOpen(t.id)} title={t.titel}
      className={`w-full text-left rounded-lg px-1.5 py-1 text-[11px] leading-tight border-l-[3px] bg-white shadow-sm ring-1 ring-gray-100 hover:ring-gray-300 ${KLEUR[k].rand}`}>
      <span className="block font-semibold text-gray-900 line-clamp-2">{t.titel}</span>
      <span className="block text-gray-500 truncate">{ondKort(t.onderneming)}{bedrag ? ` · ${bedrag}` : ''} · {t.actief ? statusLabel(t.status) : 'Niet actief'}</span>
      <span className="block text-gray-500 truncate">
        {t.wettelijke_deadline ? `Wettelijk ${datumKort(t.wettelijke_deadline)}` : t.deadline_te_bevestigen ? 'Nog te bevestigen' : t.soort === 'opvolging' ? 'Opvolging' : 'Geen wettelijke deadline'}
        {(t.wettelijke_deadline || t.interne_deadline) && !isAfgewerkt(t) ? ` · ${resterend(t.wettelijke_deadline ?? t.interne_deadline, vandaag())}` : ''}
      </span>
    </button>
  )
}
