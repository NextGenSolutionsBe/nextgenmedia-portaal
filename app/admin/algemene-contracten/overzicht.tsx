'use client'

import { zekerWeten } from '@/lib/bevestig'
import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Archive, ArchiveRestore, Building2, ChevronRight, FileText, Folder, FolderInput, FolderOpen, FolderPlus, Loader2, Pencil, Plus, Search, Sparkles, Trash2, Undo2, Upload, X } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { zoekVeld } from '@/lib/zoekveld'
import { stapelBeeld } from '@/lib/beweging'
import { EigenWeergaven } from '@/components/admin/eigen-weergaven'
import {
  PERSONEN, STATUS_INFO, aantalIn, boom, filter, kinderen, klantVoorPartij, klantenInGebruik, labelsInGebruik, looptAf, magIn, nakomelingen, padNaam, padVan, redenNietVerplaatsen, statusLabel, statusVan,
  type AcKlant, type AcStatus, type AlgemeenContract, type Map,
  type AcVoorstel,
} from '@/lib/algemene-contracten/model'
import { PersoonKnop } from '@/components/admin/persoon-foto'
import { KlantKiezer, type KlantOptie, type KlantUitDocument } from '@/components/admin/klant-kiezer'
import { haalKlanten } from '@/lib/klanten-lijst'
import { dagBrussel } from '@/lib/personeel/tijd'
import { enkelGewijzigd } from '@/lib/enkel-gewijzigd'

const dag = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Brussels' })
const vandaag = () => dagBrussel(new Date())

const STATUS_FILTERS: { key: AcStatus | 'loopt_af' | null; label: string }[] = [
  { key: null, label: 'Alle' },
  { key: 'wacht_op_ons', label: 'Wacht op ons' },
  { key: 'wacht_op_partij', label: 'Wacht op de andere partij' },
  { key: 'getekend', label: 'Getekend' },
  { key: 'loopt_af', label: 'Loopt binnenkort af' },
]

/** Een contract in of uit het archief halen; geeft true als het lukte. */
async function archiveer(id: string, aan: boolean): Promise<boolean> {
  try {
    const r = await fetch(`/api/admin/algemene-contracten/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ archief: aan }) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(j.error || 'Bewaren mislukt')
    return true
  } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren mislukt'); return false }
}

/** Een contract in een andere map zetten (null = zonder map); geeft true als het lukte. */
async function zetInMap(id: string, mapId: string | null): Promise<boolean> {
  try {
    const r = await fetch(`/api/admin/algemene-contracten/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ map_id: mapId }) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(j.error || 'Verplaatsen mislukt')
    return true
  } catch (e) { toast.error(e instanceof Error ? e.message : 'Verplaatsen mislukt'); return false }
}

/** De klantenlijst voor de klantkiezer: pas geladen als een venster ze nodig heeft. */
export function useKlantenLijst(): [KlantOptie[] | null, (k: KlantOptie) => void] {
  const [lijst, setLijst] = useState<KlantOptie[] | null>(null)
  useEffect(() => {
    let weg = false
    void haalKlanten().then((k) => { if (!weg) setLijst(k) })
    return () => { weg = true }
  }, [])
  return [lijst, (k) => setLijst((l) => [...(l ?? []), k])]
}

/**
 * De klant van een algemeen contract kiezen (of een nieuwe toevoegen). Heet de andere
 * partij precies zoals een klant, dan staat er een voorstel om te koppelen.
 */
export function KlantVeld({ klanten, waarde, onKies, onNieuw, tegenpartij, tegenpartijEmail = '', docKlant = null, docBezig = false, onDocLezen, id }: {
  klanten: KlantOptie[] | null; waarde: string; onKies: (k: KlantOptie | null) => void; onNieuw: (k: KlantOptie) => void; tegenpartij: string; id: string
  tegenpartijEmail?: string
  /** De andere partij zoals ze in de pdf staat (naam, btw, adres, contact): kaart "Voorgestelde klant". */
  docKlant?: KlantUitDocument | null
  docBezig?: boolean
  /** Een bewaard contract: de klantgegevens op vraag uit de pdf halen. */
  onDocLezen?: () => void
}) {
  const voorstel = !waarde && !docKlant ? klantVoorPartij(tegenpartij, klanten ?? []) : null
  const k = voorstel ? klanten?.find((x) => x.id === voorstel) ?? null : null
  return (
    <div className="space-y-1">
      <KlantKiezer klanten={klanten} waarde={waarde} onKies={onKies} onNieuw={onNieuw} leegLabel="Geen klant" bron="algemeen_contract" id={id}
        voorstel={docKlant} voorstelBron="de pdf" voorstelBezig={docBezig} onVoorstelLezen={onDocLezen}
        vooraf={tegenpartij.trim() ? { company_name: tegenpartij.trim(), email: tegenpartijEmail.trim() || null } : null} />
      {k && (
        <button type="button" onClick={() => onKies(k)} className="inline-flex items-center gap-1 text-xs text-gray-700 hover:text-black underline underline-offset-2">
          <Building2 className="h-3 w-3" />Hoort bij klant {k.company_name}? Koppelen
        </button>
      )}
    </div>
  )
}

const STANDAARD_FILTERS = { status: null as string | null, label: null as string | null, zoek: '', archief: false, klant: null as string | null }

/** Wat er gesleept wordt: een contract of een map. */
type Sleep = { soort: 'contract' | 'map'; id: string }
/** Een plek om op te laten vallen: een map, of null = bovenaan (contracten: zonder map). */
export type Dnd = {
  doel: (naar: string | null, sleutel: string) => React.HTMLAttributes<HTMLElement>
  over: string | null
  start: (s: Sleep) => (e: React.DragEvent) => void
  eind: () => void
  sleept: Sleep | null
  /** Aangevinkte contracten: sleep je er één van, dan gaan ze allemaal mee. */
  gekozen: Set<string>
}

/**
 * Overzicht van de algemene contracten als verkenner: links de mappenboom,
 * bovenaan het pad en de submappen als tegels, daaronder de contracten in die
 * map. Zoeken of filteren zoekt in de map en alle submappen. Archiveren kan
 * vanuit de lijst; het archief staat altijd bovenaan.
 * Contracten sleep je naar een map in de boom, een tegel of het pad (op de gsm:
 * het mapje op de rij); mappen sleep je net zo in een andere map.
 */
export function AcOverzicht({ mappen, contracten, klanten = [], fout, beginMap = null, beginKlant = null, beginOpladen = false }: {
  mappen: Map[]; contracten: AlgemeenContract[]; klanten?: AcKlant[]; fout: string | null; beginMap?: string | null
  /** Klant-id uit de adresbalk (?klant=): meteen gefilterd, en een nieuw contract hoort bij die klant. */
  beginKlant?: string | null
  /** ?opladen=1: meteen het venster om een PDF op te laden. */
  beginOpladen?: boolean
}) {
  const router = useRouter()
  const [map, setMapState] = useState<string | null>(beginMap && mappen.some((m) => m.id === beginMap) ? beginMap : null)
  const [status, setStatus] = useState<AcStatus | 'loopt_af' | null>(null)
  const [label, setLabel] = useState<string | null>(null)
  const [klant, setKlant] = useState<string | null>(beginKlant)
  const [zoek, setZoek] = useState('')
  const [archief, setArchief] = useState(false)
  const [opladen, setOpladen] = useState(beginOpladen)
  const [mapVenster, setMapVenster] = useState<{ modus: 'maak' } | { modus: 'bewerk'; map: Map } | null>(null)
  const [verplaatsVan, setVerplaatsVan] = useState<AlgemeenContract[] | null>(null)
  const [gekozen, setGekozen] = useState<Set<string>>(new Set())
  // De contracten zoals het scherm ze toont: een verplaatsing staat er meteen, de server volgt.
  const [lijst, setLijst] = useState(contracten)
  useEffect(() => { setLijst(contracten) }, [contracten])

  // De gekozen map in de adresbalk: terug vanuit een contract kom je in dezelfde map.
  const setMap = (id: string | null) => {
    setMapState(id)
    try { window.history.replaceState(null, '', id ? `?map=${id}` : window.location.pathname) } catch { /* geen geschiedenis */ }
  }
  // Map verwijderd (of niet meer te vinden): terug naar bovenaan.
  useEffect(() => { if (map && !mappen.some((m) => m.id === map)) setMap(null) }, [mappen]) // eslint-disable-line react-hooks/exhaustive-deps

  const zoekModus = !!zoek.trim() || !!status || !!label || !!klant || archief
  const pad = padVan(mappen, map)
  const huidig = pad[pad.length - 1] ?? null
  const submappen = kinderen(mappen, map)
  const naamPad = (id: string | null) => padNaam(mappen, id)
  const klantNaam = (id: string | null | undefined) => (id ? klanten.find((k) => k.id === id)?.naam ?? null : null)
  const labels = useMemo(() => labelsInGebruik(lijst), [lijst])
  const klantKeuzes = useMemo(() => klantenInGebruik(lijst, klanten, archief), [lijst, klanten, archief])
  const zonderKlant = lijst.filter((c) => !c.client_id && !!c.gearchiveerd_op === archief).length
  const actief = lijst.filter((c) => !c.gearchiveerd_op)
  const wachtOpOns = actief.filter((c) => statusVan(c) === 'wacht_op_ons').length
  const aantalArchief = lijst.length - actief.length

  // Zoeken en filteren: in deze map en alle submappen (bovenaan: overal).
  const bereik = useMemo(() => (map ? new Set([map, ...Array.from(nakomelingen(mappen, map))]) : null), [map, mappen])
  // Het archief toont altijd alles, ongeacht de map.
  const resultaten = useMemo(() => filter(lijst, { status, label, zoek, archief, klant }, vandaag(), naamPad, klantNaam).filter((c) => archief || !bereik || (c.map_id && bereik.has(c.map_id))), [lijst, status, label, zoek, archief, klant, bereik]) // eslint-disable-line react-hooks/exhaustive-deps
  const hier = actief.filter((c) => (c.map_id ?? null) === map)

  const wisFilters = () => { setStatus(null); setLabel(null); setZoek(''); setArchief(false); setKlant(null) }
  const filtersNu = { status: status as string | null, label, zoek, archief, klant }
  const zetFilters = (f: typeof filtersNu) => { setStatus(f.status as typeof status); setLabel(f.label); setZoek(f.zoek); setArchief(f.archief); setKlant(f.klant) }
  // Aangevinkt telt enkel zolang het contract in beeld staat: nooit iets verplaatsen dat je niet ziet.
  const inBeeld = zoekModus ? resultaten : hier
  const aangeduid = inBeeld.filter((c) => gekozen.has(c.id) && !c.gearchiveerd_op)
  const kies = (id: string) => setGekozen((g) => { const n = new Set(inBeeld.filter((c) => g.has(c.id)).map((c) => c.id)); if (!n.delete(id)) n.add(id); return n })
  const erIsKeuze = aangeduid.length > 0
  useEffect(() => {
    if (!erIsKeuze) return
    const toets = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector("[aria-modal='true']")) setGekozen(new Set()) }
    window.addEventListener('keydown', toets)
    return () => window.removeEventListener('keydown', toets)
  }, [erIsKeuze])
  const openMap = (id: string | null) => { wisFilters(); setMap(id) }
  const archiveerRij = async (c: AlgemeenContract) => {
    const aan = !c.gearchiveerd_op
    if (!(await archiveer(c.id, aan))) return
    router.refresh()
    toast.success(aan ? `“${c.titel}” staat in het archief.` : `“${c.titel}” is terug uit het archief.`, {
      action: { label: 'Ongedaan maken', onClick: async () => { if (await archiveer(c.id, !aan)) router.refresh() } },
    })
  }

  /** Een contract naar een map (null = zonder map): meteen op het scherm, met Ongedaan maken. */
  const verplaats = async (c: AlgemeenContract, naar: string | null, stil = false) => {
    const reden = redenNietVerplaatsen(c, naar, mappen)
    if (reden) { if (!/al in die map/.test(reden)) toast.error(reden); return }
    const van = c.map_id ?? null
    setLijst((l) => l.map((x) => (x.id === c.id ? { ...x, map_id: naar } : x)))
    if (!(await zetInMap(c.id, naar))) { setLijst((l) => l.map((x) => (x.id === c.id ? { ...x, map_id: van } : x))); return }
    router.refresh()
    if (!stil) toast.success(`“${c.titel}” staat nu in ${naamPad(naar) ?? 'Zonder map'}.`, {
      action: { label: 'Ongedaan maken', onClick: () => { void verplaats({ ...c, map_id: naar }, van, true) } },
    })
  }
  /** Meerdere contracten tegelijk, elk met dezelfde regels als één contract. Ongedaan maken zet elk terug waar het stond. */
  const verplaatsSamen = async (lijstje: AlgemeenContract[], naar: string | null) => {
    if (lijstje.length === 1) { await verplaats(lijstje[0], naar); setGekozen(new Set()); return }
    const mee = lijstje.filter((c) => !redenNietVerplaatsen(c, naar, mappen))
    if (!mee.length) { toast('Ze zitten al in die map.'); return }
    const zet = async (groep: { id: string; naar: string | null; van: string | null }[]) => {
      const doel = new globalThis.Map(groep.map((g) => [g.id, g]))
      setLijst((l) => l.map((x) => (doel.has(x.id) ? { ...x, map_id: doel.get(x.id)!.naar } : x)))
      const gelukt: typeof groep = []
      for (const g of groep) {
        if (await zetInMap(g.id, g.naar)) gelukt.push(g)
        else setLijst((l) => l.map((x) => (x.id === g.id ? { ...x, map_id: g.van } : x)))
      }
      router.refresh()
      return gelukt
    }
    setGekozen(new Set())
    const gelukt = await zet(mee.map((c) => ({ id: c.id, naar, van: c.map_id ?? null })))
    if (gelukt.length) toast.success(`${gelukt.length === 1 ? '1 contract staat' : `${gelukt.length} contracten staan`} nu in ${naamPad(naar) ?? 'Zonder map'}.`, {
      action: { label: 'Ongedaan maken', onClick: () => { void zet(gelukt.map((g) => ({ id: g.id, naar: g.van, van: g.naar }))) } },
    })
  }
  /** Een map in een andere map (null = bovenaan). */
  const verplaatsMap = async (id: string, naar: string | null) => {
    const m = mappen.find((x) => x.id === id)
    if (!m || (m.parent_id ?? null) === naar) return
    if (!magIn(mappen, id, naar)) { toast.error('Een map kan niet in zichzelf of in een eigen submap, en niet zo diep.'); return }
    try {
      const r = await fetch('/api/admin/algemene-contracten/mappen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actie: 'hernoem', id, parent_id: naar }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Verplaatsen mislukt')
      router.refresh()
      const terug = m.parent_id ?? null
      toast.success(`Map “${m.naam}” staat nu in ${naamPad(naar) ?? 'Alle mappen'}.`, {
        action: { label: 'Ongedaan maken', onClick: () => { void fetch('/api/admin/algemene-contracten/mappen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actie: 'hernoem', id, parent_id: terug }) }).then(() => router.refresh()) } },
      })
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Verplaatsen mislukt') }
  }

  // Slepen: wat er gesleept wordt (voor dragover, waar de gegevens nog niet te lezen zijn) en waar het boven hangt.
  const sleepRef = useRef<Sleep | null>(null)
  const [sleept, setSleept] = useState<Sleep | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const eind = () => { sleepRef.current = null; setSleept(null); setOver(null) }
  const dnd: Dnd = {
    over, sleept, eind, gekozen: new Set(aangeduid.map((c) => c.id)),
    start: (s) => (e) => {
      if (s.soort === 'contract' && gekozen.has(s.id)) stapelBeeld(e, [lijst.find((c) => c.id === s.id)!, ...aangeduid.filter((c) => c.id !== s.id)].map((c) => c.titel))
      sleepRef.current = s; setSleept(s)
      try { e.dataTransfer.setData('text/plain', s.id); e.dataTransfer.effectAllowed = 'move' } catch { /* oude browser */ }
    },
    doel: (naar, sleutel) => ({
      onDragOver: (e) => {
        const s = sleepRef.current
        if (!s || (s.soort === 'map' && (s.id === naar || (naar && !magIn(mappen, s.id, naar))))) return
        e.preventDefault(); e.dataTransfer.dropEffect = 'move'
        if (over !== sleutel) setOver(sleutel)
      },
      onDragLeave: (e) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) setOver((o) => (o === sleutel ? null : o)) },
      onDrop: (e) => {
        e.preventDefault()
        const s = sleepRef.current
        eind()
        if (!s) return
        if (s.soort === 'contract') { const c = lijst.find((x) => x.id === s.id); if (c) void (aangeduid.length > 1 && aangeduid.some((x) => x.id === c.id) ? verplaatsSamen(aangeduid, naar) : verplaats(c, naar)) }
        else void verplaatsMap(s.id, naar)
      },
    }),
  }
  const doelKlasse = (sleutel: string) => (over === sleutel ? 'ring-2 ring-gray-900 bg-gray-100' : '')

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold">Contractbibliotheek</h1>
          <p className="text-sm text-gray-500 mt-0.5">Algemene contracten, sjablonen en interne documenten die we hergebruiken.</p>
        </div>
        <button type="button" onClick={() => setOpladen(true)} className="btn-primary"><Upload className="h-4 w-4" />PDF opladen</button>
      </div>

      {fout && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{fout}</div>}

      {wachtOpOns > 0 && (
        <button type="button" onClick={() => { setMap(null); setLabel(null); setZoek(''); setArchief(false); setKlant(null); setStatus('wacht_op_ons') }} className="w-full text-left rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <b className="font-semibold">{wachtOpOns === 1 ? '1 contract wacht' : `${wachtOpOns} contracten wachten`} op onze handtekening.</b> Klik om ze te tonen.
        </button>
      )}

      <div className="grid lg:grid-cols-[250px_minmax(0,1fr)] gap-5 items-start">
        <MappenBoom mappen={mappen} contracten={lijst} gekozen={archief ? null : map} onKies={openMap} onNieuw={() => setMapVenster({ modus: 'maak' })} dnd={dnd} />

        <section className="space-y-4 min-w-0">
          <div className="card-base space-y-3">
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1 min-w-0">
                <Search className="h-4 w-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input {...zoekVeld('algemene-contracten')} className="input-base pl-9" value={zoek} onChange={(e) => setZoek(e.target.value)} placeholder={huidig ? `Zoek in ${huidig.naam} en de submappen` : 'Zoek op titel, partij, klant, label of notitie'} aria-label="Zoeken" />
              </div>
              <div className="relative sm:w-60 shrink-0">
                <Building2 className="h-4 w-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <select className={`input-base pl-9 ${klant ? 'border-gray-900 font-medium' : ''}`} value={klant ?? ''} onChange={(e) => setKlant(e.target.value || null)} aria-label="Filter op klant">
                  <option value="">Alle klanten</option>
                  {klantKeuzes.map((k) => <option key={k.id} value={k.id}>{k.naam} ({k.aantal})</option>)}
                  {klant && klant !== 'zonder' && !klantKeuzes.some((k) => k.id === klant) && <option value={klant}>{klantNaam(klant) ?? 'Deze klant'} (0)</option>}
                  <option value="zonder">Zonder klant ({zonderKlant})</option>
                </select>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {STATUS_FILTERS.map((f) => (
                <button key={f.label} type="button" onClick={() => { setStatus(f.key); setArchief(false) }} aria-pressed={!archief && status === f.key}
                  className={`text-xs px-3 py-1 rounded-full border ${!archief && status === f.key ? 'bg-gray-900 text-white border-gray-900' : 'border-gray-200 text-gray-700 hover:bg-gray-50'}`}>{f.label}</button>
              ))}
              <button type="button" onClick={() => { setArchief((a) => !a); setStatus(null) }} aria-pressed={archief}
                className={`text-xs px-3 py-1 rounded-full border inline-flex items-center gap-1 ${archief ? 'bg-gray-900 text-white border-gray-900' : 'border-gray-200 text-gray-700 hover:bg-gray-50'}`}><Archive className="h-3 w-3" />Archief ({aantalArchief})</button>
              <EigenWeergaven lijst="contractbibliotheek" stand={filtersNu} standaard={STANDAARD_FILTERS} zet={zetFilters} />
            </div>
            {labels.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-gray-500 mr-0.5">Labels</span>
                {labels.map((l) => (
                  <button key={l.label} type="button" onClick={() => setLabel((x) => (x?.toLowerCase() === l.label.toLowerCase() ? null : l.label))} aria-pressed={label?.toLowerCase() === l.label.toLowerCase()}
                    className={`text-[11px] px-2 py-0.5 rounded-full border ${label?.toLowerCase() === l.label.toLowerCase() ? 'bg-gray-900 text-white border-gray-900' : 'border-gray-200 text-gray-700 hover:bg-gray-50'}`}>{l.label} <span className="opacity-60">{l.aantal}</span></button>
                ))}
              </div>
            )}
          </div>

          {/* Pad: waar je nu bent, met de acties voor deze map. Elk stuk is ook een plek om naartoe te slepen. */}
          <div className="flex items-center gap-2 flex-wrap">
            <nav className="flex items-center gap-1 text-sm min-w-0 flex-wrap" aria-label="Map">
              <button type="button" onClick={() => openMap(null)} {...dnd.doel(null, 'pad:root')} className={`px-1.5 py-0.5 rounded-md hover:bg-white ${doelKlasse('pad:root')} ${!map && !archief ? 'font-semibold text-gray-900' : 'text-gray-500'}`}>Alle mappen</button>
              {archief && <span className="inline-flex items-center gap-1"><ChevronRight className="h-3.5 w-3.5 text-gray-400" /><span className="px-1.5 font-semibold text-gray-900">Archief</span></span>}
              {!archief && pad.map((m, i) => (
                <span key={m.id} className="inline-flex items-center gap-1 min-w-0">
                  <ChevronRight className="h-3.5 w-3.5 text-gray-400 shrink-0" />
                  <button type="button" onClick={() => openMap(m.id)} {...dnd.doel(m.id, `pad:${m.id}`)} className={`px-1.5 py-0.5 rounded-md hover:bg-white truncate ${doelKlasse(`pad:${m.id}`)} ${i === pad.length - 1 ? 'font-semibold text-gray-900' : 'text-gray-500'}`}>{m.naam}</button>
                </span>
              ))}
              {zoekModus && <span className="text-gray-400 ml-1">· {resultaten.length} {resultaten.length === 1 ? 'resultaat' : 'resultaten'}</span>}
            </nav>
            <div className="ml-auto flex gap-1.5">
              {huidig && !zoekModus && <button type="button" onClick={() => setMapVenster({ modus: 'bewerk', map: huidig })} className="btn-secondary text-xs h-8"><Pencil className="h-3.5 w-3.5" />Map aanpassen</button>}
              {!zoekModus && <button type="button" onClick={() => setMapVenster({ modus: 'maak' })} className="btn-secondary text-xs h-8"><FolderPlus className="h-3.5 w-3.5" />{huidig ? 'Submap' : 'Nieuwe map'}</button>}
              {zoekModus && <button type="button" onClick={wisFilters} className="btn-secondary text-xs h-8"><X className="h-3.5 w-3.5" />Wis zoeken en filters</button>}
            </div>
          </div>

          {sleept?.soort === 'contract' && <p className="text-xs text-gray-500 -mt-2">Laat {dnd.gekozen.size > 1 && dnd.gekozen.has(sleept.id) ? `de ${dnd.gekozen.size} contracten` : 'het contract'} los op een map: links in de boom, op een tegel of bovenaan in het pad.</p>}

          {!zoekModus && submappen.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3">
              {submappen.map((m) => {
                const n = aantalIn(lijst, mappen, m.id)
                const sub = kinderen(mappen, m.id).length
                return (
                  <button key={m.id} type="button" onClick={() => openMap(m.id)} draggable onDragStart={dnd.start({ soort: 'map', id: m.id })} onDragEnd={dnd.eind} {...dnd.doel(m.id, `tegel:${m.id}`)}
                    className={`card-base text-left p-4 hover:shadow-md transition-shadow group ${doelKlasse(`tegel:${m.id}`)} ${sleept?.soort === 'map' && sleept.id === m.id ? 'opacity-50' : ''}`}>
                    <Folder className="h-7 w-7 text-amber-500 fill-amber-100 group-hover:fill-amber-200" />
                    <div className="mt-2 font-medium text-gray-900 truncate">{m.naam}</div>
                    <div className="text-xs text-gray-500">{n === 1 ? '1 contract' : `${n} contracten`}{sub ? ` · ${sub} ${sub === 1 ? 'submap' : 'submappen'}` : ''}</div>
                  </button>
                )
              })}
            </div>
          )}

          {zoekModus ? (
            <Lijst lijst={resultaten} naamPad={naamPad} klantNaam={klantNaam} toonPad leeg={archief ? 'Het archief is leeg.' : 'Geen contracten voor deze keuze.'} onArchiveer={archiveerRij} onVerplaats={(c) => setVerplaatsVan([c])} onKies={kies} dnd={dnd} />
          ) : !huidig && hier.length === 0 && lijst.length > 0 ? null : (
            <div className="space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-gray-500">{huidig ? `In ${huidig.naam}` : 'Zonder map'}</h2>
              {hier.length === 0 ? (
                <div className="card-base text-center py-8 space-y-2">
                  <FileText className="h-7 w-7 text-gray-300 mx-auto" />
                  <p className="text-sm text-gray-600">{huidig ? `Nog geen contracten in ${huidig.naam}. Sleep er een naartoe of laad er een op.` : lijst.length === 0 ? 'De bibliotheek is nog leeg. Laad een PDF op om te beginnen.' : 'Alle contracten zitten in een map. Open een map hierboven.'}</p>
                  {(huidig || lijst.length === 0) && <button type="button" onClick={() => setOpladen(true)} className="btn-secondary text-sm"><Upload className="h-4 w-4" />PDF opladen{huidig ? ` in ${huidig.naam}` : ''}</button>}
                </div>
              ) : (
                <Lijst lijst={hier} naamPad={naamPad} klantNaam={klantNaam} leeg="" onArchiveer={archiveerRij} onVerplaats={(c) => setVerplaatsVan([c])} onKies={kies} dnd={dnd} />
              )}
            </div>
          )}
        </section>
      </div>

      {opladen && <OpladenVenster mappen={mappen} beginMap={map} beginKlant={klant && klant !== 'zonder' ? klant : null} labels={labels.map((l) => l.label)} onSluit={() => setOpladen(false)}
        onKlaar={(id, tekenen) => { setOpladen(false); router.push(tekenen ? `/admin/algemene-contracten/${id}/tekenen` : `/admin/algemene-contracten/${id}`) }} />}
      {mapVenster && <MapVenster mappen={mappen} bewerk={mapVenster.modus === 'bewerk' ? mapVenster.map : null} beginOuder={mapVenster.modus === 'bewerk' ? mapVenster.map.parent_id ?? null : map}
        onSluit={() => setMapVenster(null)} onKlaar={(verwijderdNaar) => { setMapVenster(null); if (verwijderdNaar !== undefined) setMap(verwijderdNaar); router.refresh() }} />}
      {verplaatsVan && <VerplaatsVenster contracten={verplaatsVan} mappen={mappen} onSluit={() => setVerplaatsVan(null)} onKies={(naar) => { const c = verplaatsVan; setVerplaatsVan(null); void verplaatsSamen(c, naar) }} />}
      {aangeduid.length > 0 && !verplaatsVan && (
        <div className="fixed inset-x-0 bottom-0 z-40 flex justify-center px-4 pointer-events-none pb-[calc(1rem+env(safe-area-inset-bottom))]">
          <div className="m-op pointer-events-auto inline-flex items-center gap-2 rounded-full bg-gray-900 text-white pl-4 pr-1.5 py-1.5 text-sm shadow-xl" role="status">
            <span>{aangeduid.length === 1 ? '1 contract' : `${aangeduid.length} contracten`}</span>
            <button type="button" onClick={() => setVerplaatsVan(aangeduid)} className="rounded-full bg-white text-gray-900 px-3 py-1.5 text-sm font-medium inline-flex items-center gap-1.5"><FolderInput className="h-4 w-4" />In een map steken</button>
            <button type="button" onClick={() => setGekozen(new Set())} aria-label="Niets meer aanduiden" title="Niets meer aanduiden" className="h-8 w-8 rounded-full inline-flex items-center justify-center hover:bg-white/20"><X className="h-4 w-4" /></button>
          </div>
        </div>
      )}
    </div>
  )
}

/** De contracten als lijst; met het mappad erbij bij zoeken. Slepen naar een map, of het mapje rechts; archiveren met het icoontje ernaast. */
function Lijst({ lijst, naamPad, klantNaam, toonPad = false, leeg, onArchiveer, onVerplaats, onKies, dnd }: {
  lijst: AlgemeenContract[]; naamPad: (id: string | null) => string | null; klantNaam: (id: string | null | undefined) => string | null; toonPad?: boolean; leeg: string
  onArchiveer: (c: AlgemeenContract) => void; onVerplaats: (c: AlgemeenContract) => void; onKies: (id: string) => void; dnd: Dnd
}) {
  if (!lijst.length) return <div className="card-base text-center py-8 text-sm text-gray-600">{leeg}</div>
  return (
    <ul className="card-base p-0 divide-y divide-gray-100 overflow-hidden">
      {lijst.map((c) => {
        const s = statusVan(c)
        const af = looptAf(c, vandaag())
        const p = naamPad(c.map_id)
        const k = klantNaam(c.client_id)
        const sleepbaar = !c.gearchiveerd_op
        const aan = dnd.gekozen.has(c.id)
        return (
          <li key={c.id} className={`group relative select-none ${aan ? 'bg-gray-100' : ''} ${dnd.sleept?.soort === 'contract' && (dnd.sleept.id === c.id || (aan && dnd.gekozen.has(dnd.sleept.id))) ? 'opacity-50' : ''}`}
            draggable={sleepbaar} onDragStart={sleepbaar ? dnd.start({ soort: 'contract', id: c.id }) : undefined} onDragEnd={dnd.eind}>
            {/* De link zelf blijft sleepbaar (Safari start anders geen sleep vanaf een link); de rij vangt het op en zet het contract erin. */}
            <Link href={`/admin/algemene-contracten/${c.id}`} draggable={sleepbaar} className={`flex max-sm:flex-wrap items-start gap-3 max-sm:gap-y-1.5 px-4 py-3 pr-24 hover:bg-gray-50 ${sleepbaar ? 'lg:cursor-grab lg:active:cursor-grabbing' : ''}`}>
              <FileText className={`h-5 w-5 text-gray-400 mt-0.5 shrink-0 ${sleepbaar ? `${aan ? 'opacity-0' : 'max-lg:opacity-0 lg:group-hover:opacity-0'}` : ''}`} />
              <div className="min-w-0 flex-1 max-sm:basis-[calc(100%-2rem)]">
                <div className="font-medium text-gray-900 truncate">{c.titel}</div>
                <div className="text-xs text-gray-500 mt-0.5 flex flex-wrap gap-x-2">
                  {k && <span className="inline-flex items-center gap-1 font-medium text-gray-700"><Building2 className="h-3 w-3" />{k}</span>}
                  {c.tegenpartij && c.tegenpartij !== k && <span>{c.tegenpartij}</span>}
                  {toonPad && <span className="inline-flex items-center gap-1"><Folder className="h-3 w-3" />{p ?? 'Zonder map'}</span>}
                  {c.eind_datum && <span className={af ? 'text-red-700 font-medium' : ''}>loopt tot {dag(c.eind_datum)}</span>}
                  {c.gearchiveerd_op ? <span>gearchiveerd {dag(c.gearchiveerd_op)}</span> : <span>opgeladen {dag(c.created_at)}</span>}
                </div>
                {c.labels.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-1.5">{c.labels.map((l) => <span key={l} className="text-[10px] px-1.5 py-0.5 rounded-full bg-gray-100 text-gray-700">{l}</span>)}</div>
                )}
              </div>
              <span className={`status-badge border text-[11px] shrink-0 max-sm:ml-8 ${STATUS_INFO[s].cls}`}>{statusLabel(c)}</span>
            </Link>
            {/* Aanvinken: op de plaats van het icoontje, zodat de rij niet verspringt. */}
            {sleepbaar && (
              <label className={`absolute left-2 top-1.5 h-9 w-9 flex items-center justify-center cursor-pointer ${aan ? '' : 'lg:opacity-0 lg:group-hover:opacity-100 focus-within:opacity-100'}`}>
                <input type="checkbox" checked={aan} onChange={() => onKies(c.id)} aria-label={`${c.titel} aanduiden`} />
              </label>
            )}
            <div className="absolute right-3 top-3 flex gap-0.5 lg:opacity-0 lg:group-hover:opacity-100 focus-within:opacity-100">
              {sleepbaar && (
                <button type="button" onClick={() => onVerplaats(c)} title="In een map steken" aria-label={`${c.titel} in een map steken`}
                  className="h-8 w-8 flex items-center justify-center rounded-lg text-gray-400 hover:text-gray-900 hover:bg-gray-100"><FolderInput className="h-4 w-4" /></button>
              )}
              <button type="button" onClick={() => onArchiveer(c)} title={c.gearchiveerd_op ? 'Uit het archief halen' : 'Archiveren'} aria-label={c.gearchiveerd_op ? `${c.titel} uit het archief halen` : `${c.titel} archiveren`}
                className="h-8 w-8 flex items-center justify-center rounded-lg text-gray-400 hover:text-gray-900 hover:bg-gray-100">
                {c.gearchiveerd_op ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
              </button>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

/** In een map steken zonder slepen (gsm): een lijst van alle mappen. */
function VerplaatsVenster({ contracten, mappen, onSluit, onKies }: { contracten: AlgemeenContract[]; mappen: Map[]; onSluit: () => void; onKies: (naar: string | null) => void }) {
  const opties: { id: string | null; pad: string; diepte: number }[] = [{ id: null, pad: 'Zonder map', diepte: 0 }, ...boom(mappen).map(({ map: m, pad, diepte }) => ({ id: m.id, pad: m.naam || pad, diepte }))]
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4" onClick={onSluit}>
      <div className="bg-white w-full sm:max-w-sm rounded-t-2xl sm:rounded-2xl shadow-xl max-h-[80dvh] flex flex-col" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="In een map steken">
        <div className="flex items-start justify-between gap-2 px-5 py-4 border-b border-gray-100">
          <div className="min-w-0">
            <h3 className="font-semibold">In een map steken</h3>
            <p className="text-xs text-gray-500 truncate">{contracten.length === 1 ? contracten[0].titel : `${contracten.length} contracten`}</p>
          </div>
          <button type="button" onClick={onSluit} className="h-8 w-8 shrink-0 flex items-center justify-center rounded-lg hover:bg-gray-100" aria-label="Sluiten"><X className="h-4 w-4" /></button>
        </div>
        <ul className="p-2 overflow-y-auto">
          {opties.map((o) => {
            const nu = contracten.every((c) => (c.map_id ?? null) === o.id)
            return (
              <li key={o.id ?? 'zonder'}>
                <button type="button" disabled={nu} onClick={() => onKies(o.id)} style={{ paddingLeft: 10 + o.diepte * 16 }}
                  className={`w-full flex items-center gap-2 pr-3 py-2 rounded-lg text-sm text-left ${nu ? 'bg-gray-100 text-gray-500' : 'text-gray-800 hover:bg-gray-100'}`}>
                  {o.id ? <Folder className="h-4 w-4 shrink-0 text-amber-500 fill-amber-100" /> : <FolderOpen className="h-4 w-4 shrink-0 text-gray-400" />}
                  <span className="flex-1 truncate">{o.pad}</span>
                  {nu && <span className="text-[11px]">{contracten.length === 1 ? 'zit er nu in' : 'zitten er nu in'}</span>}
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}

/** De mappenstructuur als boom: alle mappen en submappen, met hoeveel contracten erin zitten. Slepen naar een map kan hier ook. */
function MappenBoom({ mappen, contracten, gekozen, onKies, onNieuw, dnd }: {
  mappen: Map[]; contracten: AlgemeenContract[]; gekozen: string | null; onKies: (id: string | null) => void; onNieuw: () => void; dnd: Dnd
}) {
  const open = new Set(padVan(mappen, gekozen).map((m) => m.id))
  const [dicht, setDicht] = useState<Set<string>>(new Set())
  // Een dichtgeklapte map verbergt haar submappen, behalve op het pad naar de gekozen map.
  const zichtbaar = boom(mappen).filter(({ map }) => padVan(mappen, map.parent_id ?? null).every((o) => !dicht.has(o.id) || open.has(o.id)))
  const zonder = contracten.filter((c) => !c.gearchiveerd_op && !c.map_id).length
  const ring = (sleutel: string) => (dnd.over === sleutel ? 'ring-2 ring-gray-900 bg-gray-100' : '')
  return (
    <aside className="card-base p-2 hidden lg:block">
      <div className="px-2 pt-1 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-gray-500">Mappen</div>
      <button type="button" onClick={() => onKies(null)} {...dnd.doel(null, 'boom:root')} title={dnd.sleept?.soort === 'contract' ? 'Hier loslaten = zonder map' : undefined}
        className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-sm text-left ${ring('boom:root')} ${gekozen === null ? 'm-pil' : 'text-gray-700 hover:bg-gray-100'}`}>
        <FolderOpen className="h-4 w-4 shrink-0" /><span className="flex-1">Alle mappen</span>{zonder > 0 && <span className="text-xs opacity-60" title="Contracten zonder map">{zonder}</span>}
      </button>
      <ul className="mt-0.5">
        {zichtbaar.map(({ map: m, diepte }) => {
          const heeftKind = mappen.some((x) => (x.parent_id ?? null) === m.id)
          const isDicht = dicht.has(m.id) && !open.has(m.id)
          const sleutel = `boom:${m.id}`
          return (
            <li key={m.id} className="flex items-center" style={{ paddingLeft: diepte * 14 }}>
              <button type="button" onClick={() => setDicht((d) => { const n = new Set(d); if (n.has(m.id)) n.delete(m.id); else n.add(m.id); return n })} disabled={!heeftKind}
                className="h-6 w-5 flex items-center justify-center text-gray-400 hover:text-gray-700 disabled:invisible" aria-label={isDicht ? `${m.naam} openklappen` : `${m.naam} dichtklappen`}>
                <ChevronRight className={`h-3.5 w-3.5 transition-transform ${isDicht ? '' : 'rotate-90'}`} />
              </button>
              <button type="button" onClick={() => onKies(m.id)} draggable onDragStart={dnd.start({ soort: 'map', id: m.id })} onDragEnd={dnd.eind} {...dnd.doel(m.id, sleutel)}
                className={`flex-1 min-w-0 flex items-center gap-2 px-1.5 py-1.5 rounded-lg text-sm text-left ${ring(sleutel)} ${gekozen === m.id ? 'm-pil' : 'text-gray-700 hover:bg-gray-100'} ${dnd.sleept?.soort === 'map' && dnd.sleept.id === m.id ? 'opacity-50' : ''}`}>
                <Folder className={`h-4 w-4 shrink-0 text-amber-500 fill-amber-100`} />
                <span className="flex-1 truncate">{m.naam}</span>
                <span className="text-xs opacity-60">{aantalIn(contracten, mappen, m.id)}</span>
              </button>
            </li>
          )
        })}
      </ul>
      <button type="button" onClick={onNieuw} className="mt-1 w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-sm text-gray-500 hover:bg-gray-100"><FolderPlus className="h-4 w-4" />Nieuwe map</button>
    </aside>
  )
}

/** Map maken (in de huidige map of bovenaan) of aanpassen: naam, waar ze staat, verwijderen. */
function MapVenster({ mappen, bewerk, beginOuder, onSluit, onKlaar }: {
  mappen: Map[]; bewerk: Map | null; beginOuder: string | null; onSluit: () => void
  /** verwijderdNaar: na verwijderen de map om te openen (de bovenliggende). */
  onKlaar: (verwijderdNaar?: string | null) => void
}) {
  const [naam, setNaam] = useState(bewerk?.naam ?? '')
  const [ouder, setOuder] = useState<string>(beginOuder ?? '')
  const [bezig, setBezig] = useState(false)
  const opties = boom(mappen).filter(({ map }) => magIn(mappen, bewerk?.id ?? null, map.id))
  const actie = async (b: Record<string, unknown>) => {
    setBezig(true)
    try {
      const r = await fetch('/api/admin/algemene-contracten/mappen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Bewaren mislukt')
      return true
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren mislukt'); return false } finally { setBezig(false) }
  }
  const bewaar = async () => {
    if (!naam.trim()) return
    // Bij aanpassen enkel wat je veranderde: verplaatste of hernoemde een collega de map intussen, dan blijft dat.
    const ok = await actie(bewerk
      ? { actie: 'hernoem', id: bewerk.id, ...enkelGewijzigd({ naam: naam.trim(), parent_id: ouder || null }, { naam: bewerk.naam, parent_id: bewerk.parent_id ?? null }) }
      : { actie: 'maak', naam, parent_id: ouder || null })
    if (ok) { toast.success(bewerk ? 'Map aangepast.' : 'Map gemaakt.'); onKlaar() }
  }
  const verwijder = async () => {
    if (!bewerk) return
    const boven = padNaam(mappen, bewerk.parent_id ?? null) ?? 'Alle mappen'
    if (!(await zekerWeten(`Map “${bewerk.naam}” verwijderen? De contracten en submappen erin gaan naar ${boven}. Er gaat niets verloren.`))) return
    if (await actie({ actie: 'verwijder', id: bewerk.id })) { toast.success('Map verwijderd.'); onKlaar(bewerk.parent_id ?? null) }
  }
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4" onClick={onSluit}>
      <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl shadow-xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={bewerk ? 'Map aanpassen' : 'Nieuwe map'}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100">
          <h3 className="font-semibold">{bewerk ? 'Map aanpassen' : 'Nieuwe map'}</h3>
          <button type="button" onClick={onSluit} className="h-8 w-8 flex items-center justify-center rounded-lg hover:bg-gray-100" aria-label="Sluiten"><X className="h-4 w-4" /></button>
        </div>
        <form onSubmit={(e) => { e.preventDefault(); void bewaar() }} className="p-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Naam</label>
            <input autoFocus className="input-base" value={naam} maxLength={60} onChange={(e) => setNaam(e.target.value)} placeholder="bv. Auto" />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">In map</label>
            <select className="input-base" value={ouder} onChange={(e) => setOuder(e.target.value)}>
              <option value="">Bovenaan (geen bovenliggende map)</option>
              {opties.map(({ map, pad }) => <option key={map.id} value={map.id}>{pad}</option>)}
            </select>
          </div>
          <div className="flex items-center gap-2">
            {bewerk && <button type="button" onClick={verwijder} disabled={bezig} className="inline-flex items-center gap-1 text-xs text-gray-500 hover:text-red-600 mr-auto"><Trash2 className="h-3.5 w-3.5" />Map verwijderen</button>}
            <button type="button" onClick={onSluit} className="btn-secondary text-sm ml-auto">Annuleren</button>
            <button type="submit" disabled={bezig || !naam.trim()} className="btn-primary text-sm">{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : bewerk ? <Pencil className="h-4 w-4" /> : <FolderPlus className="h-4 w-4" />}{bewerk ? 'Bewaren' : 'Map maken'}</button>
          </div>
        </form>
      </div>
    </div>
  )
}

/** Labels kiezen: bestaande aanklikken of zelf typen (Enter of komma). */
export function LabelsVeld({ waarde, onChange, voorstellen }: { waarde: string[]; onChange: (l: string[]) => void; voorstellen: string[] }) {
  const [tekst, setTekst] = useState('')
  const voeg = (t: string) => {
    const l = t.replace(/\s+/g, ' ').trim().slice(0, 30)
    if (l && !waarde.some((x) => x.toLowerCase() === l.toLowerCase()) && waarde.length < 10) onChange([...waarde, l])
    setTekst('')
  }
  const rest = voorstellen.filter((v) => !waarde.some((x) => x.toLowerCase() === v.toLowerCase())).slice(0, 12)
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap gap-1 items-center rounded-lg border border-gray-200 px-2 py-1.5 bg-white">
        {waarde.map((l) => (
          <span key={l} className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-gray-100 text-gray-800">{l}
            <button type="button" onClick={() => onChange(waarde.filter((x) => x !== l))} aria-label={`${l} weghalen`} className="text-gray-500 hover:text-black"><X className="h-3 w-3" /></button>
          </span>
        ))}
        <input value={tekst} onChange={(e) => (e.target.value.endsWith(',') ? voeg(e.target.value.slice(0, -1)) : setTekst(e.target.value))}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); voeg(tekst) } else if (e.key === 'Backspace' && !tekst && waarde.length) onChange(waarde.slice(0, -1)) }}
          onBlur={() => tekst.trim() && voeg(tekst)} placeholder={waarde.length ? '' : 'bv. kantoor, auto, Hasselt'} className="flex-1 min-w-[120px] text-sm outline-none py-0.5" aria-label="Label toevoegen" />
      </div>
      {rest.length > 0 && (
        <div className="flex flex-wrap gap-1">{rest.map((v) => <button key={v} type="button" onClick={() => voeg(v)} className="text-[11px] px-2 py-0.5 rounded-full border border-dashed border-gray-300 text-gray-600 hover:bg-gray-50"><Plus className="inline h-2.5 w-2.5 -mt-px" /> {v}</button>)}</div>
      )}
    </div>
  )
}

/**
 * Een PDF opladen: rechtstreeks naar de opslag zodra je ze kiest, daarna leest de app ze
 * en vult de lege velden in (enkel een voorstel, Ongedaan maken kan). Pas bij
 * "Opladen" wordt het een contract.
 */
function OpladenVenster({ mappen, beginMap, beginKlant = null, labels, onSluit, onKlaar }: {
  mappen: Map[]; beginMap: string | null; beginKlant?: string | null; labels: string[]; onSluit: () => void; onKlaar: (id: string, tekenen: boolean) => void
}) {
  const [klanten, nieuweKlant] = useKlantenLijst()
  const klantenRef = useRef(klanten)
  klantenRef.current = klanten
  const [klantId, setKlantId] = useState<string>(beginKlant ?? '')
  const [bestand, setBestand] = useState<File | null>(null)
  const [titel, setTitel] = useState('')
  const [mapId, setMapId] = useState<string>(beginMap ?? '')
  const [tegenpartij, setTegenpartij] = useState('')
  const [email, setEmail] = useState('')
  const [lbls, setLbls] = useState<string[]>([])
  const [begin, setBegin] = useState('')
  const [eind, setEind] = useState('')
  const [notitie, setNotitie] = useState('')
  const [onsNodig, setOnsNodig] = useState(true)
  const [tekenaars, setTekenaars] = useState<string[]>([])
  const [partijNodig, setPartijNodig] = useState(false)
  const [bezig, setBezig] = useState<string | null>(null)
  // De PDF staat al in de opslag (bij het kiezen opgeladen), en wat de app eruit las.
  const [opgeladen, setOpgeladen] = useState<{ pad: string; bestand: File } | null>(null)
  const [lezen, setLezen] = useState(false)
  const [ingevuld, setIngevuld] = useState<null | { velden: string[]; terug: () => void; titelWas: string | null }>(null)
  // De andere partij met haar gegevens uit de pdf: voorstel om als klant te kiezen of aan te maken.
  const [docKlant, setDocKlant] = useState<KlantUitDocument | null>(null)
  const geraakt = useRef(new Set<string>())
  const huidig = useRef({ titel, mapId, tegenpartij, email, lbls, begin, eind, notitie, onsNodig, tekenaars, partijNodig, klantId })
  huidig.current = { titel, mapId, tegenpartij, email, lbls, begin, eind, notitie, onsNodig, tekenaars, partijNodig, klantId }
  const standaardTitel = useRef('')
  /** De pdf die nu telt: het antwoord over een vorige pdf vult niets meer in. */
  const beurt = useRef(0)
  /** Andere partij die uit de gekozen klant kwam: schuift mee als je een andere klant kiest. */
  const partijUitKlant = useRef('')
  const raak = (veld: string) => geraakt.current.add(veld)
  const LBL = 'block text-xs font-medium text-gray-600 mb-1'

  const upload = async (f: File): Promise<string> => {
    const r1 = await fetch('/api/admin/algemene-contracten/upload', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ naam: f.name.toLowerCase().endsWith('.pdf') ? f.name : `${f.name}.pdf`, grootte: f.size }) })
    const up = await r1.json(); if (!r1.ok) throw new Error(up.error || 'Opladen mislukt')
    const { error } = await createClient().storage.from(up.bucket).uploadToSignedUrl(up.pad, up.token, f, { contentType: 'application/pdf', upsert: false })
    if (error) throw new Error(error.message)
    return up.pad as string
  }

  /** Het voorstel van de AI over de lege velden leggen; wat je zelf aanpaste of invulde, blijft staan. */
  const vulIn = (v: AcVoorstel) => {
    const nu = huidig.current
    const vrij = (veld: string, leeg: boolean) => leeg && !geraakt.current.has(veld)
    const velden: string[] = []
    const terug: (() => void)[] = []
    const zet = <T,>(veld: string, leeg: boolean, nieuw: T | null | undefined, oud: T, set: (x: T) => void, naam: string) => {
      if (nieuw === null || nieuw === undefined || (Array.isArray(nieuw) && !nieuw.length) || !vrij(veld, leeg)) return
      // Paste iemand het daarna zelf aan, dan blijft dat staan.
      set(nieuw); terug.push(() => { if (!geraakt.current.has(veld)) set(oud) }); velden.push(naam)
    }
    zet('titel', !nu.titel.trim() || nu.titel === standaardTitel.current, v.titel, nu.titel, setTitel, 'titel')
    zet('map', !nu.mapId, v.map_id, nu.mapId, setMapId, 'map')
    zet('tegenpartij', !nu.tegenpartij.trim(), v.tegenpartij, nu.tegenpartij, setTegenpartij, 'andere partij')
    zet('email', !nu.email.trim(), v.tegenpartij_email, nu.email, setEmail, 'e-mail')
    zet('begin', !nu.begin, v.begin_datum, nu.begin, setBegin, 'begin')
    zet('eind', !nu.eind, v.eind_datum, nu.eind, setEind, 'einde')
    zet('labels', !nu.lbls.length, v.labels, nu.lbls, setLbls, 'labels')
    zet('notitie', !nu.notitie.trim(), v.notitie, nu.notitie, setNotitie, 'notitie')
    zet('ons', true, v.ons_nodig, nu.onsNodig, setOnsNodig, 'wij tekenen')
    zet('tekenaars', !nu.tekenaars.length, v.ons_tekenaars, nu.tekenaars, setTekenaars, 'wie tekent')
    zet('partij', true, v.partij_nodig, nu.partijNodig, setPartijNodig, 'andere partij tekent')
    // De andere partij heet precies zoals één klant: die klant als voorstel.
    zet('klant', !nu.klantId, klantVoorPartij(v.tegenpartij ?? nu.tegenpartij, klantenRef.current ?? []), nu.klantId, setKlantId, 'klant')
    setDocKlant(v.klant ?? null)
    if (velden.length) setIngevuld({ velden, titelWas: velden.includes('titel') ? nu.titel : null, terug: () => { terug.forEach((f) => f()); setIngevuld(null) } })
  }

  const kies = async (f: File | null) => {
    if (!f) return
    if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') { toast.error('Enkel PDF. Een Word-document sla je eerst op als PDF (Bestand → Opslaan als → PDF).'); return }
    if (f.size > 50 * 1024 * 1024) { toast.error('Het bestand is groter dan 50 MB.'); return }
    const ik = ++beurt.current
    // Een andere pdf: wat uit de vorige kwam (partij, adres, datums, wie tekent) gaat eerst weer weg.
    const titelNu = ingevuld?.titelWas != null && !geraakt.current.has('titel') ? ingevuld.titelWas : huidig.current.titel
    ingevuld?.terug()
    setBestand(f); setOpgeladen(null); setIngevuld(null); setDocKlant(null)
    const t = f.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim()
    if (!titelNu.trim() || titelNu === standaardTitel.current) { setTitel(t); standaardTitel.current = t }
    setLezen(true)
    try {
      const pad = await upload(f)
      if (ik !== beurt.current) return
      setOpgeladen({ pad, bestand: f })
      const r = await fetch('/api/admin/algemene-contracten/lezen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pad }) })
      const j = await r.json().catch(() => ({}))
      if (ik === beurt.current && r.ok && j.voorstel) vulIn(j.voorstel as AcVoorstel)
    } catch { /* lezen is een hulp: lukt het niet, dan vul je zelf in */ } finally { if (ik === beurt.current) setLezen(false) }
  }

  const bewaar = async () => {
    if (!bestand) { toast.error('Kies eerst een PDF.'); return }
    if (!titel.trim()) { toast.error('Geef het contract een titel.'); return }
    if (onsNodig && !tekenaars.length) { toast.error('Duid aan wie van ons tekent.'); return }
    try {
      setBezig('Opladen…')
      const pad = opgeladen?.bestand === bestand ? opgeladen.pad : await upload(bestand)
      setBezig('Bewaren…')
      const r2 = await fetch('/api/admin/algemene-contracten', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pad, bestand_naam: bestand.name, titel, map_id: mapId || null, client_id: klantId || null, tegenpartij, tegenpartij_email: email, labels: lbls, begin_datum: begin || null, eind_datum: eind || null, notitie, ons_nodig: onsNodig, ons_tekenaars: onsNodig ? tekenaars : [], partij_nodig: partijNodig }),
      })
      const j = await r2.json(); if (!r2.ok) throw new Error(j.error || 'Bewaren mislukt')
      toast.success(onsNodig ? 'Opgeladen. Zet nu je handtekening.' : 'Opgeladen.')
      onKlaar(j.id, onsNodig || partijNodig)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Opladen mislukt'); setBezig(null) }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4" onClick={onSluit}>
      <div className="bg-white w-full sm:max-w-xl rounded-t-2xl sm:rounded-2xl shadow-xl max-h-[92dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="PDF opladen">
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100 sticky top-0 bg-white z-10">
          <h3 className="font-semibold">Contract opladen</h3>
          <button type="button" onClick={onSluit} className="h-8 w-8 flex items-center justify-center rounded-lg hover:bg-gray-100" aria-label="Sluiten"><X className="h-4 w-4" /></button>
        </div>
        <div className="p-5 space-y-4">
          <label className={`flex flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed px-4 py-6 text-center cursor-pointer ${bestand ? 'border-gray-300 bg-gray-50' : 'border-gray-300 hover:bg-gray-50'}`}
            onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); kies(e.dataTransfer.files?.[0] ?? null) }}>
            <Upload className="h-6 w-6 text-gray-400" />
            {bestand ? <span className="text-sm font-medium text-gray-800 break-all">{bestand.name} · {(bestand.size / 1024 / 1024).toFixed(1)} MB</span> : <span className="text-sm text-gray-700">Sleep een PDF hierheen of klik om te kiezen</span>}
            <span className="text-[11px] text-gray-500">Enkel PDF, tot 50 MB. Een Word-document sla je eerst op als PDF.</span>
            <input type="file" accept="application/pdf,.pdf" className="sr-only" onChange={(e) => kies(e.target.files?.[0] ?? null)} />
          </label>
          {lezen && <div className="flex items-center gap-2 text-xs text-gray-600"><Loader2 className="h-3.5 w-3.5 animate-spin" />De PDF wordt gelezen om de gegevens in te vullen…</div>}
          {ingevuld && !lezen && (
            <div className="flex items-start gap-2 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-700">
              <Sparkles className="h-3.5 w-3.5 mt-0.5 shrink-0" />
              <span className="flex-1">Uit de PDF ingevuld: {ingevuld.velden.join(', ')}. Kijk het even na.</span>
              <button type="button" onClick={ingevuld.terug} className="inline-flex items-center gap-1 font-medium text-gray-900 hover:underline shrink-0"><Undo2 className="h-3.5 w-3.5" />Ongedaan maken</button>
            </div>
          )}

          <div>
            <label className={LBL}>Titel</label>
            <input className="input-base" value={titel} onChange={(e) => { raak('titel'); setTitel(e.target.value) }} maxLength={200} placeholder="bv. Huurovereenkomst kantoor Corda Campus" />
          </div>
          <div>
            <label className={LBL}>Klant <span className="text-gray-400 font-normal">(optioneel)</span></label>
            <KlantVeld id="ac-klant" klanten={klanten} waarde={klantId} tegenpartij={tegenpartij} tegenpartijEmail={email} docKlant={docKlant} docBezig={lezen} onNieuw={nieuweKlant}
              onKies={(k) => {
                raak('klant'); setKlantId(k?.id ?? '')
                const nu = huidig.current.tegenpartij
                if (k && (!nu.trim() || nu === partijUitKlant.current)) { setTegenpartij(k.company_name); partijUitKlant.current = k.company_name }
              }} />
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className={LBL}>Map</label>
              <select className="input-base" value={mapId} onChange={(e) => { raak('map'); setMapId(e.target.value) }}>
                <option value="">Zonder map</option>
                {boom(mappen).map(({ map: m, pad }) => <option key={m.id} value={m.id}>{pad}</option>)}
              </select>
            </div>
            <div>
              <label className={LBL}>Andere partij</label>
              <input className="input-base" value={tegenpartij} onChange={(e) => { raak('tegenpartij'); setTegenpartij(e.target.value) }} maxLength={200} placeholder="bv. AG Insurance" />
            </div>
            <div>
              <label className={LBL}>E-mail andere partij <span className="text-gray-400 font-normal">(optioneel)</span></label>
              <input type="email" className="input-base" value={email} onChange={(e) => { raak('email'); setEmail(e.target.value) }} maxLength={200} placeholder="naam@bedrijf.be" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div><label className={LBL}>Begin</label><input type="date" className="input-base" value={begin} onChange={(e) => { raak('begin'); setBegin(e.target.value) }} /></div>
              <div><label className={LBL}>Loopt tot</label><input type="date" className="input-base" value={eind} onChange={(e) => { raak('eind'); setEind(e.target.value) }} /></div>
            </div>
          </div>
          <div>
            <label className={LBL}>Labels</label>
            <LabelsVeld waarde={lbls} onChange={(l) => { raak('labels'); setLbls(l) }} voorstellen={labels} />
          </div>

          <fieldset className="rounded-xl border border-gray-200 p-3 space-y-2.5">
            <legend className="px-1 text-xs font-medium text-gray-600">Wie moet tekenen?</legend>
            <label className="flex items-start gap-2 text-sm cursor-pointer">
              <input type="checkbox" checked={onsNodig} onChange={(e) => { raak('ons'); setOnsNodig(e.target.checked) }} className="h-4 w-4 mt-0.5 accent-gray-900" />
              <span><b className="font-medium">Wij (NextGen Agency BV)</b><span className="block text-xs text-gray-500">Elk met de eigen handtekening, met naam en datum en uur eronder.</span></span>
            </label>
            {onsNodig && (
              <div className="ml-6">
                <p className="text-xs text-gray-500 mb-1">Wie tekent? Iedereen die je aanduidt, tekent en krijgt een taak.</p>
                <div className="flex gap-1.5 flex-wrap" role="group" aria-label="Wie tekent namens ons">
                  {PERSONEN.map((o) => <PersoonKnop key={o} naam={o} klein rol="checkbox" aan={tekenaars.includes(o)} onClick={() => { raak('tekenaars'); setTekenaars(tekenaars.includes(o) ? tekenaars.filter((x) => x !== o) : [...tekenaars, o]) }} />)}
                </div>
              </div>
            )}
            <label className="flex items-start gap-2 text-sm cursor-pointer">
              <input type="checkbox" checked={partijNodig} onChange={(e) => { raak('partij'); setPartijNodig(e.target.checked) }} className="h-4 w-4 mt-0.5 accent-gray-900" />
              <span><b className="font-medium">De andere partij</b><span className="block text-xs text-gray-500">Krijgt een persoonlijke link per mail en tekent op de plek die jij aanduidt.</span></span>
            </label>
            {!onsNodig && !partijNodig && <p className="text-xs text-gray-500">Niemand tekent: het contract wordt gewoon bewaard (bv. een al getekende polis).</p>}
          </fieldset>

          <div>
            <label className={LBL}>Notitie <span className="text-gray-400 font-normal">(optioneel)</span></label>
            <textarea className="input-base min-h-[70px]" value={notitie} onChange={(e) => { raak('notitie'); setNotitie(e.target.value) }} maxLength={4000} placeholder="bv. Opzeggen 3 maanden voor de einddatum." />
          </div>
          <div className="flex gap-2 justify-end">
            <button type="button" onClick={onSluit} className="btn-secondary text-sm">Annuleren</button>
            <button type="button" onClick={bewaar} disabled={!!bezig || !bestand || (onsNodig && !tekenaars.length)} title={onsNodig && !tekenaars.length ? 'Duid aan wie van ons tekent' : undefined} className="btn-primary text-sm">{bezig ? <><Loader2 className="h-4 w-4 animate-spin" />{bezig}</> : <><Upload className="h-4 w-4" />{onsNodig || partijNodig ? 'Opladen en verder' : 'Opladen'}</>}</button>
          </div>
        </div>
      </div>
    </div>
  )
}
