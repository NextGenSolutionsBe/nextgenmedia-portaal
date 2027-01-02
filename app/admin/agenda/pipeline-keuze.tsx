'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { KanbanSquare, Loader2, Search, X, ArrowUpRight, Check } from 'lucide-react'
import { PersoonKnop } from '@/components/admin/persoon-foto'
import { LaadFout } from '@/components/ui/laad-fout'
import { zoekVeld } from '@/lib/zoekveld'
import { klantVan, bedrijfVanItem } from '@/lib/agenda/model'
import { PROJECT_VERANTWOORDELIJKEN, type ProjectVerantwoordelijke } from '@/lib/opdrachten-kanban'
import { nieuweKaartBody, nieuweKaartFout, standaardVerantwoordelijke, type PipelineBedrijf, type PipelineKaart, type PipelineKeuze } from '@/lib/agenda/pipeline'
import { actie, api, kleurContext, focusRing, type BoomData } from './gedeeld'
import { PaginaLink, useMagPagina } from '@/components/admin/mijn-modules'

/**
 * Agenda → Pipeline (4 dec 2026): vanuit een taak of interne meeting met één knop
 * een kaart in de Pipeline (een mogelijk project, in Afspraak) of de taak aan een
 * bestaande kaart hangen. De taak staat daarna bij Taken op de kaart en volgt de
 * agenda (afvinken, wie, deadline). Regels in lib/agenda/pipeline.ts.
 */

const BEDRIJF_KNOPPEN: { key: PipelineBedrijf; label: string }[] = [
  { key: 'nextgenmedia', label: 'NextGenMedia' },
  { key: 'nextgensolutions', label: 'NextGenSolutions' },
]
const kiesKnop = (aan: boolean) => `rounded-full border px-3 py-1 text-xs ${aan ? 'bg-gray-900 text-white border-gray-900' : 'border-gray-200 text-gray-700 hover:border-gray-400'} ${focusRing}`
export const kaartLink = (id: string) => `/admin/opdrachten?opdracht=${id}`

/** De kaart is er, maar de taak hangt er (nog) niet aan: opnieuw proberen = koppelen aan die kaart. */
export class KoppelFout extends Error { constructor(msg: string, public kaartId: string | null) { super(msg) } }

/** Een nieuwe kaart in de Pipeline, via de Pipeline zelf (dus met al haar regels). Geeft het id. */
export async function maakPipelineKaart(keuze: Extract<PipelineKeuze, { soort: 'nieuw' }>): Promise<string> {
  const r = await fetch('/api/admin/opdrachten', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(nieuweKaartBody(keuze)) })
  const j = (await r.json().catch(() => ({}))) as { id?: string; error?: string }
  if (!r.ok || !j.id) throw new KoppelFout(j.error ?? 'De kaart kon niet gemaakt worden.', null)
  return j.id
}

/** Maakt de kaart (of neemt de gekozen) en hangt de taak eraan. */
export async function zetInPipeline(itemId: string, keuze: PipelineKeuze): Promise<PipelineKaart> {
  const opdrachtId = keuze.soort === 'nieuw' ? await maakPipelineKaart(keuze) : keuze.id
  try {
    const r = await actie<{ ok: true; kaart: PipelineKaart }>({ actie: 'pipeline.koppel', id: itemId, opdracht_id: opdrachtId })
    return r.kaart
  } catch (e) {
    throw new KoppelFout(e instanceof Error ? e.message : 'Koppelen mislukt', opdrachtId)
  }
}

export type PipelineStand = { keuze: PipelineKeuze | null; fout: string | null }

/**
 * Het formulier: Nieuwe kaart (klant of prospect, waarover, bedrijf, wie) of
 * Bestaande kaart (zoeken). Geeft telkens de keuze en wat er nog ontbreekt door.
 */
export function PipelineVelden({ boom, titel, lijstId, clientId = null, enkelBestaand = false, toonFout, onStand, klantNaam = null, merkVoorstel = null }: {
  boom: BoomData
  /** Een meeting met een prospect: de naam staat al klaar als klant (16 dec 2026). */
  klantNaam?: string | null
  /** Het bedrijf van de meeting, als voorstel. */
  merkVoorstel?: string | null
  /** De titel van de taak: het voorstel voor "Waarover", tot je zelf iets typt. */
  titel: string
  lijstId: string | null
  clientId?: string | null
  enkelBestaand?: boolean
  toonFout: boolean
  onStand: (s: PipelineStand) => void
}) {
  const magNieuw = !!boom.pipeline?.nieuw && !enkelBestaand
  const [soort, setSoort] = useState<'nieuw' | 'bestaand'>(magNieuw ? 'nieuw' : 'bestaand')
  const ctx = useMemo(() => kleurContext(boom), [boom])
  const klanten = useMemo(() => boom.klanten.filter((k) => !k.gearchiveerd), [boom.klanten])

  // Voorstellen uit de taak: de klant van de map, het bedrijf van de map of de klant, jijzelf als verantwoordelijke.
  const standaardKlant = useMemo(() => {
    const id = klantVan({ client_id: clientId, lijst_id: lijstId }, ctx)
    const k = id ? klanten.find((x) => x.id === id) : null
    return k ? { id: k.id, naam: k.naam } : null
  }, [clientId, lijstId, ctx, klanten])
  const standaardMerk = useMemo((): PipelineBedrijf | null => {
    const b = boom.bedrijfVast ?? (merkVoorstel === 'nextgenmedia' || merkVoorstel === 'nextgensolutions' ? merkVoorstel : null) ?? bedrijfVanItem({ client_id: clientId, lijst_id: lijstId }, ctx)
    return b === 'nextgenmedia' || b === 'nextgensolutions' ? b : null
  }, [boom.bedrijfVast, merkVoorstel, clientId, lijstId, ctx])
  const mijnNaam = boom.personen.find((p) => p.id === boom.ik)?.naam ?? null

  const [eigenTitel, setEigenTitel] = useState<string | null>(null)
  // De klant: zelf gekozen, anders wat je typt (een klant met exact die naam, anders een nieuwe prospect), anders die van de map.
  const [klant, setKlant] = useState<{ id: string | null; naam: string } | null>(null)
  const [klantTekst, setKlantTekst] = useState(klantNaam?.trim() ?? '')
  const [invoer, setInvoer] = useState<boolean | null>(null)
  const [merk, setMerk] = useState<PipelineBedrijf | null>(null)
  const [wie, setWie] = useState<ProjectVerantwoordelijke | null>(() => standaardVerantwoordelijke(mijnNaam))
  const [kaart, setKaart] = useState<PipelineKaart | null>(null)

  const titelNu = eigenTitel ?? titel
  const invoerNu = invoer ?? !standaardKlant
  const getypt = klantTekst.trim()
  const klantNu: { id: string | null; naam: string } | null = klant
    ?? (invoerNu
      ? (getypt ? (klanten.find((k) => k.naam.toLowerCase() === getypt.toLowerCase()) ?? { id: null, naam: getypt }) : null)
      : standaardKlant)
  const merkNu = boom.bedrijfVast === 'nextgenmedia' || boom.bedrijfVast === 'nextgensolutions' ? boom.bedrijfVast : merk ?? standaardMerk

  const keuze: PipelineKeuze | null = soort === 'bestaand'
    ? (kaart ? { soort: 'bestaand', id: kaart.id, naam: kaart.naam } : null)
    : { soort: 'nieuw', titel: titelNu, client_id: klantNu?.id ?? null, klant_vrij: klantNu?.id ? null : klantNu?.naam ?? null, merk: (merkNu ?? '') as PipelineBedrijf, verantwoordelijke: wie }
  const fout = soort === 'bestaand' ? (kaart ? null : 'Kies de kaart in de Pipeline.') : keuze?.soort === 'nieuw' ? nieuweKaartFout(keuze) : null
  const vingerafdruk = JSON.stringify([keuze, fout])
  const laatste = useRef('')
  useEffect(() => {
    if (laatste.current === vingerafdruk) return
    laatste.current = vingerafdruk
    onStand({ keuze: fout ? null : keuze, fout })
  }, [vingerafdruk]) // eslint-disable-line react-hooks/exhaustive-deps

  const treffers = useMemo(() => {
    const t = klantTekst.trim().toLowerCase()
    if (!t) return []
    return klanten.filter((k) => k.naam.toLowerCase().includes(t)).slice(0, 6)
  }, [klantTekst, klanten])

  return (
    <div className="space-y-3">
      {magNieuw && (
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => setSoort('nieuw')} aria-pressed={soort === 'nieuw'} className={kiesKnop(soort === 'nieuw')}>Nieuwe kaart</button>
          <button type="button" onClick={() => setSoort('bestaand')} aria-pressed={soort === 'bestaand'} className={kiesKnop(soort === 'bestaand')}>Bestaande kaart</button>
        </div>
      )}

      {soort === 'nieuw' ? <>
        <div>
          <div className="label-mono text-[10px] uppercase text-gray-500 mb-1">Klant of prospect</div>
          {klantNu && (klant || !invoerNu) ? (
            <div className="flex items-center gap-2">
              <span className="text-sm text-gray-900 truncate">{klantNu.naam}</span>
              <span className="text-[11px] text-gray-500 shrink-0">{klantNu.id ? 'klant' : 'nieuwe prospect'}</span>
              <button type="button" onClick={() => { setKlant(null); setKlantTekst(''); setInvoer(true) }} className={`ml-auto text-xs text-gray-600 underline underline-offset-2 hover:text-black rounded ${focusRing}`}>Andere</button>
            </div>
          ) : (
            <div>
              <input {...zoekVeld()} autoFocus={invoer === true} value={klantTekst} onChange={(e) => setKlantTekst(e.target.value)} maxLength={120}
                onKeyDown={(e) => { if (e.key === 'Enter' && getypt) { e.preventDefault(); setKlant(klantNu) } }}
                className={`input-base !py-1.5 text-sm ${toonFout && !klantNu ? '!border-red-400' : ''}`} placeholder="Typ de naam: een klant of een nieuwe prospect" aria-label="Klant of prospect" />
              {getypt && (
                <ul className="mt-1 rounded-xl border border-gray-200 bg-white overflow-hidden">
                  {treffers.map((k) => (
                    <li key={k.id}><button type="button" onClick={() => setKlant({ id: k.id, naam: k.naam })} className={`w-full text-left px-3 py-1.5 text-sm hover:bg-gray-50 ${focusRing}`}>{k.naam}</button></li>
                  ))}
                  {!treffers.some((k) => k.naam.toLowerCase() === getypt.toLowerCase()) && (
                    <li><button type="button" onClick={() => setKlant({ id: null, naam: getypt })} className={`w-full text-left px-3 py-1.5 text-sm hover:bg-gray-50 ${focusRing}`}>
                      Nieuwe prospect: <strong>{getypt}</strong>
                    </button></li>
                  )}
                </ul>
              )}
            </div>
          )}
        </div>
        <div>
          <div className="label-mono text-[10px] uppercase text-gray-500 mb-1">Waarover</div>
          <input value={titelNu} onChange={(e) => setEigenTitel(e.target.value)} maxLength={200}
            className={`input-base !py-1.5 text-sm ${toonFout && !titelNu.trim() ? '!border-red-400' : ''}`} placeholder="Bv. sociale media, website, AI-automatisatie" aria-label="Waarover gaat het project" />
        </div>
        {!(boom.bedrijfVast === 'nextgenmedia' || boom.bedrijfVast === 'nextgensolutions') && (
          <div>
            <div className="label-mono text-[10px] uppercase text-gray-500 mb-1">Bedrijf</div>
            <div className="flex flex-wrap gap-1.5">
              {BEDRIJF_KNOPPEN.map((b) => <button key={b.key} type="button" onClick={() => setMerk(b.key)} aria-pressed={merkNu === b.key} className={kiesKnop(merkNu === b.key)}>{b.label}</button>)}
            </div>
            {toonFout && !merkNu && <p className="text-xs text-red-700 mt-1">Kies NextGenMedia of NextGenSolutions.</p>}
          </div>
        )}
        <div>
          <div className="label-mono text-[10px] uppercase text-gray-500 mb-1">Verantwoordelijke</div>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Verantwoordelijke">
            {PROJECT_VERANTWOORDELIJKEN.map((v) => <PersoonKnop key={v} naam={v} aan={wie === v} klein onClick={() => setWie(v)} />)}
          </div>
          {toonFout && !wie && <p className="text-xs text-red-700 mt-1">Kies wie verantwoordelijk is.</p>}
        </div>
        <p className="text-[11px] text-gray-500">De kaart komt in Afspraak. De taak staat er meteen bij en vinkt mee af.</p>
      </> : (
        <BestaandeKaart gekozen={kaart} onKies={setKaart} fout={toonFout && !kaart} />
      )}
    </div>
  )
}

/** Zoeken in de lopende kaarten van de Pipeline (die jij mag zien). */
function BestaandeKaart({ gekozen, onKies, fout }: { gekozen: PipelineKaart | null; onKies: (k: PipelineKaart | null) => void; fout: boolean }) {
  const [zoek, setZoek] = useState('')
  const [kaarten, setKaarten] = useState<PipelineKaart[] | null>(null)
  const [mislukt, setMislukt] = useState(false)
  const [poging, setPoging] = useState(0)
  const [bezig, setBezig] = useState(false)
  useEffect(() => {
    let weg = false
    setBezig(true)
    const t = setTimeout(() => {
      api<{ kaarten: PipelineKaart[] }>(`/api/admin/agenda?kaarten=${encodeURIComponent(zoek.trim())}`)
        .then((r) => { if (!weg) { setKaarten(r.kaarten); setMislukt(false) } })
        .catch(() => { if (!weg) setMislukt(true) })
        .finally(() => { if (!weg) setBezig(false) })
    }, zoek ? 250 : 0)
    return () => { weg = true; clearTimeout(t) }
  }, [zoek, poging])
  if (gekozen) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-gray-200 px-3 py-2">
        <Check className="h-4 w-4 shrink-0" />
        <div className="min-w-0 flex-1"><div className="text-sm truncate">{gekozen.naam}</div><div className="text-[11px] text-gray-500">{gekozen.fase}{gekozen.verantwoordelijke ? ` · ${gekozen.verantwoordelijke}` : ''}</div></div>
        <button type="button" onClick={() => onKies(null)} aria-label="Andere kaart kiezen" className={`rounded p-1 hover:bg-gray-100 ${focusRing}`}><X className="h-4 w-4" /></button>
      </div>
    )
  }
  return (
    <div>
      <div className="relative">
        <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
        <input {...zoekVeld()} value={zoek} onChange={(e) => setZoek(e.target.value)} maxLength={80}
          className={`input-base !py-1.5 !pl-8 text-sm ${fout ? '!border-red-400' : ''}`} placeholder="Zoek op klant of project" aria-label="Zoek een kaart in de Pipeline" />
      </div>
      <ul className="mt-1.5 max-h-56 overflow-y-auto rounded-xl border border-gray-200 bg-white divide-y divide-gray-100">
        {mislukt && !bezig ? <li className="px-3"><LaadFout klein tekst="De kaarten konden niet geladen worden." opnieuw={() => setPoging((n) => n + 1)} /></li>
          : kaarten === null || (bezig && !kaarten.length) ? <li className="px-3 py-2 text-xs text-gray-500 flex items-center gap-1.5"><Loader2 className="h-3.5 w-3.5 animate-spin" />Kaarten laden…</li>
          : kaarten.length === 0 ? <li className="px-3 py-2 text-xs text-gray-500">Geen lopende kaart gevonden.</li>
          : kaarten.map((k) => (
            <li key={k.id}><button type="button" onClick={() => onKies(k)} className={`w-full text-left px-3 py-1.5 hover:bg-gray-50 ${focusRing}`}>
              <div className="text-sm truncate">{k.naam}</div>
              <div className="text-[11px] text-gray-500">{k.fase}{k.verantwoordelijke ? ` · ${k.verantwoordelijke}` : ''}</div>
            </button></li>
          ))}
      </ul>
    </div>
  )
}

/** In Nieuwe taak: een knop "In de Pipeline zetten" die het formulier openklapt. */
export function PipelineBijNieuw({ boom, titel, lijstId, aan, onAan, toonFout, onStand }: {
  boom: BoomData; titel: string; lijstId: string | null; aan: boolean; onAan: (aan: boolean) => void; toonFout: boolean; onStand: (s: PipelineStand) => void
}) {
  if (!boom.pipeline?.nieuw && !boom.pipeline?.koppelen) return null
  return (
    <div className={`rounded-xl border ${aan ? 'border-gray-300 p-3' : 'border-dashed border-gray-300'}`}>
      <button type="button" onClick={() => onAan(!aan)} aria-expanded={aan}
        className={`w-full flex items-center gap-2 text-left text-sm ${aan ? 'mb-3 font-semibold' : 'px-3 py-2.5 text-gray-700 hover:text-black'} rounded-xl ${focusRing}`}>
        <KanbanSquare className="h-4 w-4 shrink-0" />
        <span className="flex-1">{aan ? 'In de Pipeline' : 'In de Pipeline zetten (mogelijk project)'}</span>
        {aan && <X className="h-4 w-4 text-gray-500" aria-label="Niet in de Pipeline" />}
      </button>
      {aan && <PipelineVelden boom={boom} titel={titel} lijstId={lijstId} toonFout={toonFout} onStand={onStand} />}
    </div>
  )
}

/** In het taakvenster: de kaart waar de taak bij hoort, of de knop om ze in de Pipeline te zetten. */
export function PipelineVeld({ boom, itemId, titel, lijstId, clientId, kaart, onGekoppeld, koppel, wat = 'taak', klantNaam = null, merkVoorstel = null }: {
  klantNaam?: string | null; merkVoorstel?: string | null
  boom: BoomData; itemId: string; titel: string; lijstId: string | null; clientId: string | null
  kaart: PipelineKaart | null; onGekoppeld: (k: PipelineKaart) => void
  /** Een meeting uit de Meeting Inplanner (16 dec 2026): zelf koppelen (project_id) in plaats van een agendataak. */
  koppel?: (opdrachtId: string) => Promise<PipelineKaart>
  wat?: 'taak' | 'meeting'
}) {
  const magKoppelen = !!boom.pipeline?.koppelen || !!boom.pipeline?.nieuw
  // Net gekoppeld: meteen tonen, ook voor de taak opnieuw geladen is.
  const [lokaal, setLokaal] = useState<{ item: string; kaart: PipelineKaart } | null>(null)
  const kaartNu = lokaal?.item === itemId ? lokaal.kaart : kaart
  const magKaart = useMagPagina()('/admin/opdrachten')
  const [open, setOpen] = useState(false)
  const [stand, setStand] = useState<PipelineStand>({ keuze: null, fout: null })
  const [toonFout, setToonFout] = useState(false)
  const [bezig, setBezig] = useState(false)
  // De kaart werd al gemaakt maar het koppelen lukte niet: opnieuw = aan die kaart hangen (geen tweede kaart).
  const [gemaakt, setGemaakt] = useState<string | null>(null)

  const bewaar = async () => {
    const keuze: PipelineKeuze | null = gemaakt ? { soort: 'bestaand', id: gemaakt, naam: '' } : stand.keuze
    if (!keuze) { setToonFout(true); if (stand.fout) toast.error(stand.fout); return }
    setBezig(true)
    try {
      let k: PipelineKaart
      if (koppel) {
        const opdrachtId = keuze.soort === 'nieuw' ? await maakPipelineKaart(keuze) : keuze.id
        try { k = await koppel(opdrachtId) } catch (e) { throw new KoppelFout(e instanceof Error ? e.message : 'Koppelen mislukt', opdrachtId) }
      } else k = await zetInPipeline(itemId, keuze)
      setGemaakt(null); setOpen(false); setLokaal({ item: itemId, kaart: k })
      toast.success(keuze.soort === 'nieuw' ? `Kaart in de Pipeline gemaakt, de ${wat} hangt eraan.` : `${wat === 'meeting' ? 'Meeting' : 'Taak'} aan de kaart gehangen.`)
      onGekoppeld(k)
    } catch (e) {
      if (e instanceof KoppelFout && e.kaartId) setGemaakt(e.kaartId)
      toast.error(e instanceof Error ? e.message : 'Dat lukte niet')
    } finally { setBezig(false) }
  }

  if (kaartNu && !open) {
    return (
      <div className="space-y-1">
        <PaginaLink href={kaartLink(kaartNu.id)} className="flex items-start gap-1.5 rounded-lg px-1.5 py-1 -mx-1.5" klik={`group hover:bg-white ${focusRing}`}>
          <span className="min-w-0 flex-1"><span className="block truncate text-gray-900 group-hover:underline">{kaartNu.naam}</span><span className="block text-[11px] text-gray-500">{kaartNu.fase}{kaartNu.verantwoordelijke ? ` · ${kaartNu.verantwoordelijke}` : ''}</span></span>
          {magKaart && <ArrowUpRight className="h-3.5 w-3.5 mt-0.5 shrink-0 text-gray-400" />}
        </PaginaLink>
        {magKoppelen && <button type="button" onClick={() => setOpen(true)} className={`text-xs text-gray-600 underline underline-offset-2 hover:text-black rounded ${focusRing}`}>Andere kaart</button>}
      </div>
    )
  }
  if (!magKoppelen) return <span className="text-gray-400">Niet in de Pipeline</span>
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={`inline-flex items-center gap-1.5 rounded-full border border-gray-300 bg-white px-3 py-1 text-xs hover:border-gray-900 ${focusRing}`}>
        <KanbanSquare className="h-3.5 w-3.5" />In de Pipeline zetten
      </button>
    )
  }
  return (
    <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-3">
      {gemaakt
        ? <p className="text-xs text-gray-700">De kaart staat al in de Pipeline. Probeer de {wat} er opnieuw aan te hangen.</p>
        : <PipelineVelden boom={boom} titel={titel} lijstId={lijstId} clientId={clientId} enkelBestaand={!!kaartNu} toonFout={toonFout} onStand={setStand} klantNaam={klantNaam} merkVoorstel={merkVoorstel} />}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={() => { setOpen(false); setToonFout(false); setGemaakt(null) }} className="btn-secondary !py-1 !px-3 !text-xs">Annuleren</button>
        <button type="button" onClick={bewaar} disabled={bezig} className="btn-primary !py-1 !px-3 !text-xs">{bezig && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{gemaakt ? 'Opnieuw koppelen' : kaartNu ? 'Verhuizen' : 'Toevoegen'}</button>
      </div>
    </div>
  )
}
