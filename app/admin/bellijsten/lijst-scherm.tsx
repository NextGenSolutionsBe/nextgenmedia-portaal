'use client'

import { RolCijfer } from '@/components/ui/rol-cijfer'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { AlertTriangle, Archive, ArchiveRestore, CalendarCheck, CalendarClock, ChevronLeft, ExternalLink, Loader2, Pencil, PhoneOff, RotateCcw, Search, Target, ThumbsDown, Upload, X } from 'lucide-react'
import { Modal } from '@/app/admin/materiaal/dialogen'
import { zoekVeld } from '@/lib/zoekveld'
import { FILTERS, pastInFilter, sorteer, statusVan, type BelFilter, type BelBedrijf } from '@/lib/bellijsten/model'
import { api, post, bedrijfLabel, BelLinks, DubbelDriehoek, StandChip, hostVan, focusRing, korteDatum, type Lead, type Lijst, type Rechten, type AgendaLijsten } from './gedeeld'
import { useUitkomsten, GeenInteresseForm, TerugbellenForm, AfspraakPlanner } from './uitkomsten'
import { FocusMode } from './focus'
import { BelKlok } from './belklok'
import { ImportVenster } from './import-venster'
import { LijstVenster } from './lijst-venster'
import { cn } from '@/lib/utils'
import { dagBrussel } from '@/lib/personeel/tijd'
import { PaginaLink } from '@/components/admin/mijn-modules'
import { vloei } from '@/lib/beweging'

type LijstData = { lijst: Lijst; leads: Lead[]; agendaLijsten: AgendaLijsten; vast: BelBedrijf | null; vandaag: string; rechten: Rechten }
type Dialoog = { soort: 'geen' | 'terug' | 'afspraak'; lead: Lead } | null

const STAP = 300

export function LijstScherm({ id, startLead, startFocus, startImport }: { id: string; startLead: string | null; startFocus: boolean; startImport: boolean }) {
  const router = useRouter()
  const pad = usePathname()
  const [data, setData] = useState<LijstData | null>(null)
  const [fout, setFout] = useState<string | null>(null)
  const [filter, setFilter] = useState<BelFilter>('te_bellen')
  const [zoek, setZoek] = useState('')
  const [enkelDubbels, setEnkelDubbels] = useState(false)
  const [aantal, setAantal] = useState(STAP)
  const [focus, setFocus] = useState<{ ids: string[]; start: number } | null>(null)
  const [dialoog, setDialoog] = useState<Dialoog>(null)
  const [importOpen, setImportOpen] = useState(startImport)
  const [aanpassen, setAanpassen] = useState(false)
  /** Aangevinkte leads (om meerdere tegelijk te archiveren). */
  const [gekozen, setGekozen] = useState<Set<string>>(new Set())
  const [start] = useState({ lead: startLead, focus: startFocus })
  const startGedaan = useRef(false)

  const laad = useCallback(() => api<LijstData>(`/api/admin/bellijsten?lijst=${id}`).then((d) => { setData(d); setFout(null); return d }).catch((e) => { setFout(e instanceof Error ? e.message : 'Laden lukte niet.'); return null }), [id])
  useEffect(() => { void laad() }, [laad])
  // De parameters van de link (focus, lead, import) één keer gebruiken, daarna uit de adresbalk.
  useEffect(() => { if (startLead || startFocus || startImport) router.replace(`${pad}?lijst=${id}`, { scroll: false }) }, [id, startLead, startFocus, startImport, router, pad])

  const u = useUitkomsten(() => { void laad() })
  const vandaag = data?.vandaag ?? dagBrussel(new Date())

  const gezocht = useMemo(() => {
    if (!data) return []
    const q = zoek.trim().toLowerCase()
    const cijfers = q.replace(/\D/g, '')
    return data.leads.filter((l) => !q || [l.naam, l.contactpersoon, l.email, l.gemeente, l.sector, l.website].some((v) => v?.toLowerCase().includes(q)) || (cijfers.length >= 3 && (l.telefoon ?? '').replace(/\D/g, '').includes(cijfers)))
  }, [data, zoek])
  const tellers = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.key, gezocht.filter((l) => pastInFilter(l, f.key, vandaag)).length])) as Record<BelFilter, number>, [gezocht, vandaag])
  const inFilter = useMemo(() => sorteer(gezocht.filter((l) => pastInFilter(l, filter, vandaag)), filter, vandaag), [gezocht, filter, vandaag])
  const dubbels = useMemo(() => inFilter.filter((l) => l.dubbels.length).length, [inFilter])
  const zichtbaar = useMemo(() => (enkelDubbels ? inFilter.filter((l) => l.dubbels.length) : inFilter), [inFilter, enkelDubbels])

  // Focus mode vanuit de link: de te bellen leads, of de lead uit de link (bv. uit een terugbeltaak in de agenda).
  useEffect(() => {
    if (!data || startGedaan.current || (!start.focus && !start.lead)) return
    startGedaan.current = true
    const lijst = sorteer(data.leads.filter((l) => pastInFilter(l, 'te_bellen', data.vandaag)), 'te_bellen', data.vandaag)
    const lead = start.lead ? data.leads.find((l) => l.id === start.lead) : null
    if (lead) {
      const ids = lijst.some((l) => l.id === lead.id) ? lijst.map((l) => l.id) : [lead.id, ...lijst.map((l) => l.id)]
      setFocus({ ids, start: ids.indexOf(lead.id) })
    } else if (start.focus && lijst.length) setFocus({ ids: lijst.map((l) => l.id), start: 0 })
  }, [data, start])

  /** Archiveren of terug uit het archief, met Ongedaan maken. De lead blijft bestaan en telt als duplicaat. */
  const archiveer = async (ids: string[], terug = false) => {
    if (!ids.length) return
    try {
      const r = await post<{ aantal: number }>({ actie: terug ? 'uit_archief' : 'archiveer', ids })
      const wat = `${r.aantal} ${r.aantal === 1 ? 'lead' : 'leads'}`
      toast.success(terug ? `${wat} terug in de lijst.` : `${wat} gearchiveerd. Telt nog als duplicaat.`, {
        action: { label: 'Ongedaan maken', onClick: () => { post({ actie: terug ? 'archiveer' : 'uit_archief', ids }).then(() => laad()).catch((e) => toast.error(e instanceof Error ? e.message : 'Ongedaan maken lukte niet.')) } },
      })
      setGekozen(new Set()); void laad()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Archiveren lukte niet.') }
  }

  const openFocus = (leadId?: string) => {
    const ids = zichtbaar.map((l) => l.id)
    if (!ids.length) { toast.message('Niemand te bellen in deze weergave.'); return }
    setFocus({ ids, start: leadId ? Math.max(0, ids.indexOf(leadId)) : 0 })
  }

  if (fout) return <div className="space-y-4"><Terug /><div className="card-base text-sm text-red-700">{fout}</div></div>
  if (!data) return <div className="py-16 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>
  const { lijst, rechten } = data

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2 min-w-0">
          <Terug />
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-semibold truncate flex items-center gap-2">{lijst.naam}
              {rechten.aanpassen && <button type="button" onClick={() => setAanpassen(true)} className={cn('h-7 w-7 rounded-lg hover:bg-gray-100 inline-flex items-center justify-center text-gray-500', focusRing)} aria-label="Lijst aanpassen"><Pencil className="h-3.5 w-3.5" /></button>}
            </h1>
            <p className="text-sm text-gray-500">{bedrijfLabel(lijst.bedrijf)} · {data.leads.filter((l) => !l.gearchiveerd_op).length} leads</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {rechten.aanpassen && <BelKlok lijstId={lijst.id} />}
          {rechten.toevoegen && <button type="button" onClick={() => setImportOpen(true)} className="btn-secondary"><Upload className="h-4 w-4" />Leads importeren</button>}
          <button type="button" onClick={() => openFocus()} disabled={!zichtbaar.length || filter === 'prullenmand' || filter === 'archief'} className="btn-primary"><Target className="h-4 w-4" />Focus mode</button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="tab-strook overflow-x-auto max-w-full">
          {FILTERS.map((f) => (
            <button key={f.key} type="button" aria-selected={filter === f.key} onClick={() => { setFilter(f.key); setAantal(STAP); setGekozen(new Set()) }} className="tab-pil">
              {f.label}<span className="tabular-nums text-[11px] opacity-70">{tellers[f.key]}</span>
            </button>
          ))}
        </div>
        <div className="relative flex-1 min-w-[200px] max-w-sm ml-auto">
          <Search className="h-4 w-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input {...zoekVeld()} className="input-base pl-9" placeholder="Zoek bedrijf, naam, nummer…" value={zoek} onChange={(e) => { setZoek(e.target.value); setAantal(STAP) }} aria-label="Zoeken in de lijst" />
        </div>
      </div>
      {(dubbels > 0 || enkelDubbels) && (
        <button type="button" onClick={() => setEnkelDubbels((x) => !x)} className={cn('text-xs flex items-center gap-1.5 rounded-full px-3 py-1.5 border', enkelDubbels ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-transparent text-amber-800 hover:bg-amber-50', focusRing)}>
          <AlertTriangle className="h-3.5 w-3.5 text-amber-500" fill="currentColor" stroke="white" strokeWidth={1.5} />
          {enkelDubbels ? `Enkel de ${dubbels} mogelijke duplicaten · alles tonen` : `${dubbels} ${dubbels === 1 ? 'mogelijke duplicaat' : 'mogelijke duplicaten'} · controleren`}
        </button>
      )}

      {gekozen.size > 0 && rechten.aanpassen && (
        <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-2xl border border-gray-200 bg-white/95 backdrop-blur px-3 py-2 shadow-sm">
          <span className="text-sm font-medium"><RolCijfer tekst={String(gekozen.size)} /> gekozen</span>
          {filter === 'archief'
            ? <button type="button" onClick={() => void archiveer([...gekozen], true)} className="btn-secondary px-3 py-1.5 text-xs"><ArchiveRestore className="h-3.5 w-3.5" />Terug in de lijst</button>
            : <button type="button" onClick={() => void archiveer([...gekozen])} className="btn-secondary px-3 py-1.5 text-xs"><Archive className="h-3.5 w-3.5" />Archiveren</button>}
          <button type="button" onClick={() => setGekozen(new Set())} className={cn('ml-auto h-8 w-8 rounded-lg hover:bg-gray-100 inline-flex items-center justify-center', focusRing)} aria-label="Selectie wissen"><X className="h-4 w-4" /></button>
        </div>
      )}

      {zichtbaar.length === 0 ? (
        <div className="card-base empty-state">
          {data.leads.length === 0 ? (rechten.toevoegen ? <>Deze lijst is nog leeg. <button type="button" onClick={() => setImportOpen(true)} className="underline">Importeer leads</button> uit een csv- of Excel-bestand.</> : 'Deze lijst is nog leeg.')
            : filter === 'te_bellen' ? 'Niemand meer te bellen vandaag in deze lijst.' : filter === 'archief' ? 'Nog niets gearchiveerd. Een gearchiveerde lead blijft bestaan en telt nog als duplicaat.' : 'Niets in deze weergave.'}
        </div>
      ) : (
        <div className="card-base p-0 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1080px]">
              <thead className="border-b border-gray-100 bg-gray-50/60">
                <tr>
                  {rechten.aanpassen && (
                    <th className="table-th w-10 px-3">
                      <input type="checkbox" className="h-4 w-4 accent-gray-900 cursor-pointer" aria-label="Alles in deze weergave aanvinken"
                        checked={zichtbaar.slice(0, aantal).length > 0 && zichtbaar.slice(0, aantal).every((l) => gekozen.has(l.id))}
                        onChange={(e) => setGekozen(e.target.checked ? new Set(zichtbaar.slice(0, aantal).map((l) => l.id)) : new Set())} />
                    </th>
                  )}
                  <th className="table-th w-10 px-2" aria-label="Dubbel" />
                  <th className="table-th">Bedrijf</th>
                  <th className="table-th">Verantwoordelijke</th>
                  <th className="table-th">Telefoon</th>
                  <th className="table-th">E-mail</th>
                  <th className="table-th">Website</th>
                  <th className="table-th">Gemeente</th>
                  <th className="table-th">Stand</th>
                  <th className="table-th text-right">Uitkomst</th>
                </tr>
              </thead>
              <tbody ref={vloei} className="divide-y divide-gray-100">
                {zichtbaar.slice(0, aantal).map((l) => (
                  <tr key={l.id} onClick={() => (filter === 'archief' ? undefined : openFocus(l.id))} className={cn('hover:bg-gray-50/80 align-top', filter !== 'archief' && 'cursor-pointer', gekozen.has(l.id) && 'bg-gray-50')}>
                    {rechten.aanpassen && (
                      <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" className="h-4 w-4 accent-gray-900 cursor-pointer" aria-label={`${l.naam} aanvinken`} checked={gekozen.has(l.id)}
                          onChange={(e) => setGekozen((g) => { const n = new Set(g); if (e.target.checked) n.add(l.id); else n.delete(l.id); return n })} />
                      </td>
                    )}
                    <td className="px-2 py-2.5"><DubbelDriehoek dubbels={l.dubbels} lead={rechten.aanpassen ? l : undefined} onVeranderd={() => { void laad() }} /></td>
                    <td className="table-td max-w-[240px]"><div className="font-medium text-gray-900 truncate" title={l.naam}>{l.naam}</div>{l.sector && <div className="text-xs text-gray-500 truncate">{l.sector}</div>}</td>
                    <td className="table-td max-w-[180px]"><div className="truncate">{l.contactpersoon ?? <span className="text-gray-400">—</span>}</div>{l.functie && <div className="text-xs text-gray-500 truncate">{l.functie}</div>}</td>
                    <td className="table-td"><BelLinks telefoon={l.telefoon} /></td>
                    <td className="table-td max-w-[200px]">{l.email ? <a href={`mailto:${l.email}`} onClick={(e) => e.stopPropagation()} className="truncate block hover:underline">{l.email}</a> : <span className="text-gray-400">—</span>}</td>
                    <td className="table-td max-w-[160px]">{l.website ? <a href={l.website} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1 hover:underline truncate max-w-full"><span className="truncate">{hostVan(l.website)}</span><ExternalLink className="h-3 w-3 shrink-0 text-gray-400" /></a> : <span className="text-gray-400">—</span>}</td>
                    <td className="table-td whitespace-nowrap">{l.gemeente ?? <span className="text-gray-400">—</span>}</td>
                    <td className="table-td">
                      <StandChip lead={l} vandaag={vandaag} />
                      {statusVan(l) === 'geen_interesse' && l.geen_interesse_reden && <div className="text-xs text-gray-500 mt-1 max-w-[200px] truncate" title={l.geen_interesse_reden}>{l.geen_interesse_reden}</div>}
                      {statusVan(l) === 'terugbellen' && l.opvolgen_notitie && <div className="text-xs text-gray-500 mt-1 max-w-[200px] truncate" title={l.opvolgen_notitie}>{l.opvolgen_notitie}</div>}
                      {l.gearchiveerd_op && <div className="text-[11px] text-gray-500 mt-1">Gearchiveerd {korteDatum(l.gearchiveerd_op)}{l.gearchiveerd_door ? `, ${l.gearchiveerd_door.split(' ')[0]}` : ''}</div>}
                      {l.laatst_gebeld_op && <div className="text-[11px] text-gray-400 mt-1">laatst {korteDatum(l.laatst_gebeld_op)}{l.laatst_gebeld_door ? `, ${l.laatst_gebeld_door.split(' ')[0]}` : ''}</div>}
                    </td>
                    <td className="table-td text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <span className="inline-flex items-center gap-1">
                        <RijActies lead={l} rechten={rechten} onNiet={() => void u.nietOpgenomen(l)} onTerugzetten={() => void u.terugzetten(l)} onDialoog={(soort) => setDialoog({ soort, lead: l })} />
                        {rechten.aanpassen && (l.gearchiveerd_op
                          ? <button type="button" onClick={() => void archiveer([l.id], true)} className="btn-secondary px-3 py-1.5 text-xs"><ArchiveRestore className="h-3.5 w-3.5" />Terug in de lijst</button>
                          : <button type="button" title="Archiveren (blijft een duplicaat)" aria-label="Archiveren" onClick={() => void archiveer([l.id])} className={cn('h-8 w-8 inline-flex items-center justify-center rounded-lg border border-gray-200 bg-white hover:bg-gray-50', focusRing)}><Archive className="h-4 w-4 text-gray-500" /></button>)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {zichtbaar.length > aantal && (
            <div className="p-3 border-t border-gray-100 text-center">
              <button type="button" onClick={() => setAantal((a) => a + STAP)} className="btn-secondary">Toon meer ({zichtbaar.length - aantal})</button>
            </div>
          )}
        </div>
      )}

      {dialoog?.soort === 'geen' && (
        <Modal titel={`Geen interesse: ${dialoog.lead.naam}`} onSluit={() => setDialoog(null)}>
          <GeenInteresseForm compact lead={dialoog.lead} onAnnuleer={() => setDialoog(null)} onBevestig={async (reden) => { if (await u.geenInteresse(dialoog.lead, reden)) setDialoog(null) }} />
        </Modal>
      )}
      {dialoog?.soort === 'terug' && (
        <Modal titel={`Later terugbellen: ${dialoog.lead.naam}`} onSluit={() => setDialoog(null)}>
          <TerugbellenForm compact lead={dialoog.lead} vandaag={vandaag} onAnnuleer={() => setDialoog(null)} onKlaar={() => { setDialoog(null); void laad() }} />
        </Modal>
      )}
      {dialoog?.soort === 'afspraak' && (
        <AfspraakPlanner lead={dialoog.lead} agendaLijsten={data.agendaLijsten} lijstBedrijf={lijst.bedrijf} vast={data.vast} terug={rechten.agenda ? `${pad}?lijst=${id}` : null} onSluit={() => setDialoog(null)} onKlaar={() => { setDialoog(null); void laad() }} />
      )}
      {focus && (
        <FocusMode lijst={lijst} leads={data.leads} ids={focus.ids} start={focus.start} vandaag={vandaag} agendaLijsten={data.agendaLijsten} vast={data.vast} terug={rechten.agenda ? `${pad}?lijst=${id}&focus=1` : null} rechten={rechten}
          onVeranderd={() => { void laad() }} onSluit={() => setFocus(null)} />
      )}
      {importOpen && (
        <ImportVenster lijst={lijst} onSluit={() => setImportOpen(false)} onKlaar={() => { setImportOpen(false); setFilter('te_bellen'); void laad() }} />
      )}
      {aanpassen && <LijstVenster lijst={lijst} vast={null} onSluit={() => setAanpassen(false)} onKlaar={() => { setAanpassen(false); void laad() }} />}
    </div>
  )
}

function Terug() {
  return <Link href="/admin/bellijsten" className="btn-secondary px-2 shrink-0" title="Alle bellijsten" aria-label="Alle bellijsten"><ChevronLeft className="h-4 w-4" /></Link>
}

function RijActies({ lead, rechten, onNiet, onTerugzetten, onDialoog }: { lead: Lead; rechten: Rechten; onNiet: () => void; onTerugzetten: () => void; onDialoog: (s: 'geen' | 'terug' | 'afspraak') => void }) {
  const s = statusVan(lead)
  if (!rechten.aanpassen || lead.gearchiveerd_op) return null
  if (s === 'geen_interesse') return <button type="button" onClick={onTerugzetten} className="btn-secondary px-3 py-1.5 text-xs"><RotateCcw className="h-3.5 w-3.5" />Terugzetten</button>
  if (s === 'afspraak') return lead.opdracht_id ? <PaginaLink knop href={`/admin/opdrachten?opdracht=${lead.opdracht_id}`} className="btn-secondary px-3 py-1.5 text-xs">In de Pipeline</PaginaLink> : null
  const knop = (titel: string, icoon: React.ReactNode, onClick: () => void, cls = '') => (
    <button type="button" title={titel} aria-label={titel} onClick={onClick} className={cn('h-8 w-8 inline-flex items-center justify-center rounded-lg border border-gray-200 bg-white hover:bg-gray-50', cls, focusRing)}>{icoon}</button>
  )
  return (
    <span className="inline-flex gap-1">
      {knop('Niet opgenomen', <PhoneOff className="h-4 w-4 text-gray-600" />, onNiet)}
      {knop('Geen interesse (naar de prullenmand)', <ThumbsDown className="h-4 w-4 text-red-600" />, () => onDialoog('geen'))}
      {knop('Later terugbellen', <CalendarClock className="h-4 w-4 text-blue-700" />, () => onDialoog('terug'))}
      {knop('Afspraak vastleggen', <CalendarCheck className="h-4 w-4 text-green-700" />, () => onDialoog('afspraak'), 'border-green-200')}
    </span>
  )
}
