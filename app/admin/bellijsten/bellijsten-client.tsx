'use client'

import { zekerWeten } from '@/lib/bevestig'
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { toast } from 'sonner'
import { BarChart3, ChevronRight, Loader2, MoreHorizontal, Pencil, Plus, Target, Trash2, Upload } from 'lucide-react'
import type { BelBedrijf } from '@/lib/bellijsten/model'
import { Modal } from '@/app/admin/materiaal/dialogen'
import { api, post, bedrijfLabel, focusRing, type Lijst, type Rechten } from './gedeeld'
import { LijstScherm } from './lijst-scherm'
import { LijstVenster } from './lijst-venster'
import { BelKlok } from './belklok'
import { AanvragenBlok } from './aanvragen'
import { cn } from '@/lib/utils'
import { PaginaLink } from '@/components/admin/mijn-modules'

type Overzicht = { lijsten: (Lijst & { tellingen: NonNullable<Lijst['tellingen']> })[]; vast: BelBedrijf | null; rechten: Rechten }

export function BellijstenClient() {
  const sp = useSearchParams()
  const lijstId = sp.get('lijst')
  if (lijstId) return <LijstScherm key={lijstId} id={lijstId} startLead={sp.get('lead')} startFocus={sp.get('focus') === '1'} startImport={sp.get('import') === '1'} />
  return <LijstOverzicht />
}

function LijstOverzicht() {
  const router = useRouter()
  const sp = useSearchParams()
  const [data, setData] = useState<Overzicht | null>(null)
  const [fout, setFout] = useState<string | null>(null)
  const [venster, setVenster] = useState<{ soort: 'nieuw' } | { soort: 'wijzig'; lijst: Lijst } | null>(null)
  const [menu, setMenu] = useState<string | null>(null)
  /** Leads uploaden: eerst kiezen in welke lijst (of een nieuwe), dan het importvenster van die lijst. */
  const [upload, setUpload] = useState(false)

  const laad = useCallback(() => {
    api<Overzicht>('/api/admin/bellijsten').then((d) => { setData(d); setFout(null) }).catch((e) => setFout(e instanceof Error ? e.message : 'Laden lukte niet.'))
  }, [])
  useEffect(() => { laad() }, [laad])
  useEffect(() => {
    if (!menu) return
    const dicht = () => setMenu(null)
    window.addEventListener('click', dicht)
    return () => window.removeEventListener('click', dicht)
  }, [menu])

  const weg = async (l: Lijst) => {
    if (!(await zekerWeten(`De lege lijst "${l.naam}" weghalen?`))) return
    try { await post({ actie: 'lijst.weg', id: l.id }); toast.success('Lijst weggehaald.'); laad() } catch (e) { toast.error(e instanceof Error ? e.message : 'Weghalen lukte niet.') }
  }

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold">Bellijsten</h1>
          <p className="text-sm text-gray-500">Importeer leads, bel ze vanuit de lijst of in focus mode.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data?.rechten.aanpassen && <BelKlok />}
          <PaginaLink knop href="/admin/verkoopstatistieken" className="btn-secondary"><BarChart3 className="h-4 w-4" />Statistieken</PaginaLink>
          {data?.rechten.toevoegen && <button type="button" onClick={() => (data.lijsten.length ? setUpload(true) : setVenster({ soort: 'nieuw' }))} className="btn-secondary"><Upload className="h-4 w-4" />Leads uploaden</button>}
          {data?.rechten.toevoegen && <button type="button" onClick={() => setVenster({ soort: 'nieuw' })} className="btn-primary"><Plus className="h-4 w-4" />Nieuwe lijst</button>}
        </div>
      </div>

      <AanvragenBlok open={sp.get('aanvraag')} />

      {fout && <div className="card-base text-sm text-red-700">{fout}</div>}
      {!data && !fout && <div className="py-16 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>}
      {data && data.lijsten.length === 0 && (
        <div className="card-base empty-state">
          Nog geen bellijsten. Maak er een, bv. &ldquo;Verzekeringskantoren regio Hasselt&rdquo;, en importeer je leads uit een csv- of Excel-bestand.
        </div>
      )}
      {data && data.lijsten.length > 0 && (
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {data.lijsten.map((l) => {
            const t = l.tellingen
            const pct = t.leads ? Math.round((t.gebeld / t.leads) * 100) : 0
            return (
              <div key={l.id} className="card-base flex flex-col gap-3 relative">
                <div className="flex items-start gap-2">
                  <Link href={`/admin/bellijsten?lijst=${l.id}`} className={cn('flex-1 min-w-0', focusRing)}>
                    <div className="font-semibold text-gray-900 truncate">{l.naam}</div>
                    <div className="label-mono mt-0.5">{bedrijfLabel(l.bedrijf)} · {t.leads} leads</div>
                  </Link>
                  {(data.rechten.aanpassen || data.rechten.verwijderen) && (
                    <div className="relative">
                      <button type="button" onClick={(e) => { e.stopPropagation(); setMenu(menu === l.id ? null : l.id) }} className={cn('h-8 w-8 rounded-lg hover:bg-gray-100 inline-flex items-center justify-center', focusRing)} aria-label="Meer"><MoreHorizontal className="h-4 w-4" /></button>
                      {menu === l.id && (
                        <div className="absolute right-0 top-9 z-20 w-44 rounded-xl border border-gray-200 bg-white shadow-lg py-1 text-sm">
                          {data.rechten.aanpassen && <button type="button" onClick={() => setVenster({ soort: 'wijzig', lijst: l })} className="w-full flex items-center gap-2 px-3 py-2 hover:bg-gray-50"><Pencil className="h-3.5 w-3.5" />Aanpassen</button>}
                          {data.rechten.verwijderen && t.leads === 0 && !t.archief && <button type="button" onClick={() => weg(l)} className="w-full flex items-center gap-2 px-3 py-2 hover:bg-gray-50 text-red-700"><Trash2 className="h-3.5 w-3.5" />Weghalen</button>}
                        </div>
                      )}
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-4 gap-2 text-center">
                  {([['Te bellen', t.nuTeBellen], ['Terugbellen', t.terugbellen], ['Afspraak', t.afspraak], ['Prullenmand', t.prullenmand]] as const).map(([k, v]) => (
                    <div key={k} className="rounded-xl bg-gray-50 py-2"><div className="text-lg font-bold tabular-nums">{v}</div><div className="text-[11px] text-gray-500">{k}</div></div>
                  ))}
                </div>
                <div>
                  <div className="h-1.5 rounded-full bg-gray-100 overflow-hidden"><div className="h-full bg-gray-900" style={{ width: `${pct}%` }} /></div>
                  <div className="text-[11px] text-gray-500 mt-1">{t.gebeld} van {t.leads} gebeld</div>
                </div>
                <div className="flex flex-wrap gap-2 mt-auto">
                  <Link href={`/admin/bellijsten?lijst=${l.id}&focus=1`} className={cn('btn-primary', t.nuTeBellen === 0 && 'opacity-50 pointer-events-none')}><Target className="h-4 w-4" />Focus mode</Link>
                  <Link href={`/admin/bellijsten?lijst=${l.id}`} className="btn-secondary">Lijst openen</Link>
                  {data.rechten.toevoegen && <Link href={`/admin/bellijsten?lijst=${l.id}&import=1`} className="btn-secondary px-3" title="Leads importeren" aria-label="Leads importeren"><Upload className="h-4 w-4" /></Link>}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {upload && data && (
        <Modal titel="Leads uploaden" sub="Een csv- of Excel-bestand (.xlsx of .xls). In welke lijst?" onSluit={() => setUpload(false)}>
          <div className="space-y-2">
            {data.lijsten.map((l) => (
              <button key={l.id} type="button" onClick={() => router.push(`/admin/bellijsten?lijst=${l.id}&import=1`)}
                className={cn('w-full flex items-center gap-3 rounded-xl border border-gray-200 px-3 py-2.5 text-left hover:bg-gray-50', focusRing)}>
                <span className="min-w-0 flex-1"><span className="block font-medium truncate">{l.naam}</span><span className="block text-xs text-gray-500">{bedrijfLabel(l.bedrijf)} · {l.tellingen.leads} leads</span></span>
                <ChevronRight className="h-4 w-4 text-gray-400 shrink-0" />
              </button>
            ))}
            <button type="button" onClick={() => { setUpload(false); setVenster({ soort: 'nieuw' }) }}
              className={cn('w-full flex items-center gap-3 rounded-xl border border-dashed border-gray-300 px-3 py-2.5 text-left hover:bg-gray-50', focusRing)}>
              <Plus className="h-4 w-4" /><span className="font-medium">In een nieuwe lijst</span>
            </button>
          </div>
        </Modal>
      )}

      {venster && (
        <LijstVenster lijst={venster.soort === 'wijzig' ? venster.lijst : null} vast={data?.vast ?? null}
          onSluit={() => setVenster(null)}
          onKlaar={(id, nieuw) => { setVenster(null); laad(); if (nieuw) router.push(`/admin/bellijsten?lijst=${id}&import=1`) }} />
      )}
    </div>
  )
}
