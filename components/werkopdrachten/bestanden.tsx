'use client'

import { zekerWeten } from '@/lib/bevestig'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Download, Eye, EyeOff, FileImage, FileSpreadsheet, FileText, FileVideo, File as FileIcon, Loader2, Lock, Trash2, Upload, X } from 'lucide-react'
import { bestandSoort } from '@/lib/werkopdrachten/model'
import type { Voortgang } from '@/lib/grote-upload'
import { datumUur, grootteTekst, laadBestandOp, procent, type Api, type Bestand } from './gedeeld'

const ICOON = { excel: FileSpreadsheet, pdf: FileText, beeld: FileImage, word: FileText, video: FileVideo, ander: FileIcon }

/**
 * Bestanden bij een werkopdracht: briefingdocumenten van ons, werk van de
 * medewerker. Rechtstreeks naar de privéopslag (ondertekende link), zonder
 * limiet van de app: grote bestanden gaan hervatbaar in stukjes.
 * Excel en csv, pdf en foto's zijn meteen te bekijken. Een bestand "enkel intern"
 * ziet de medewerker nooit.
 */
export function Bestanden({ woId, api, bestanden, team, ikId, magOpladen, onVeranderd }: {
  woId: string; api: Api; bestanden: Bestand[]; team: boolean; ikId?: string; magOpladen: boolean; onVeranderd: () => void
}) {
  const kies = useRef<HTMLInputElement>(null)
  const [bezig, setBezig] = useState<string | null>(null)
  const [voortgang, setVoortgang] = useState<Voortgang | null>(null)
  const [voorbeeld, setVoorbeeld] = useState<Bestand | null>(null)

  const laadOp = async (files: FileList | null) => {
    if (!files?.length) return
    for (const f of Array.from(files)) {
      setBezig(f.name); setVoortgang(null)
      try {
        await laadBestandOp(api, woId, f, { onVoortgang: setVoortgang })
        toast.success(`${f.name} opgeladen.`)
      } catch (e) { toast.error(`${f.name}: ${e instanceof Error ? e.message : 'opladen mislukt'}`) }
    }
    setBezig(null); setVoortgang(null)
    if (kies.current) kies.current.value = ''
    onVeranderd()
  }
  const weg = async (b: Bestand) => {
    if (!(await zekerWeten(`${b.naam} weghalen?`))) return
    try { await api.post({ actie: 'bestand.weg', id: woId, bestand_id: b.id }); onVeranderd() } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') }
  }
  const intern = async (b: Bestand) => {
    try { await api.post({ actie: 'bestand.intern', id: woId, bestand_id: b.id, intern: !b.intern }); onVeranderd() } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') }
  }

  return (
    <div className="space-y-2">
      {magOpladen && (
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); void laadOp(e.dataTransfer.files) }}
          className="rounded-xl border border-dashed border-gray-300 p-3 flex items-center gap-3 text-sm text-gray-600">
          <Upload className="h-4 w-4 shrink-0" />
          <span className="flex-1 min-w-0 truncate">{bezig ? `${bezig} · ${procent(voortgang)}%` : 'Sleep bestanden hierheen of'}</span>
          <button type="button" className="btn-secondary !py-1.5 text-sm" disabled={!!bezig} onClick={() => kies.current?.click()}>{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : null}Kies bestanden</button>
          <input ref={kies} type="file" multiple className="hidden" onChange={(e) => void laadOp(e.target.files)} />
        </div>
      )}
      {bestanden.length === 0 ? <p className="text-sm text-gray-400">Nog geen bestanden.</p> : (
        <ul className="divide-y divide-gray-100">
          {bestanden.map((b) => {
            const soort = bestandSoort(b.naam)
            const Icoon = ICOON[soort]
            const kanZien = soort === 'excel' || soort === 'pdf' || soort === 'beeld' || soort === 'video'
            const eigen = team ? true : magOpladen && b.personeel_id === ikId
            return (
              <li key={b.id} className="py-2 flex items-center gap-3">
                <Icoon className={`h-5 w-5 shrink-0 ${soort === 'excel' ? 'text-green-700' : soort === 'pdf' ? 'text-red-600' : 'text-gray-500'}`} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm truncate">{b.naam}{b.intern && <span className="ml-2 inline-flex items-center gap-0.5 text-[11px] text-gray-500"><Lock className="h-3 w-3" />enkel intern</span>}{b.bij_oplevering && <span className="ml-2 text-[11px] text-violet-700">oplevering</span>}{b.update_id && <span className="ml-2 text-[11px] text-blue-700">tussentijds</span>}</div>
                  <div className="text-[11px] text-gray-500">{b.van === 'medewerker' ? 'Van ' : ''}{b.door_naam ?? ''} · {datumUur(b.created_at)}{b.grootte ? ` · ${grootteTekst(b.grootte)}` : ''}</div>
                </div>
                {kanZien && <button type="button" className="p-1.5 text-gray-500 hover:text-black" title="Bekijken" onClick={() => setVoorbeeld(b)}><Eye className="h-4 w-4" /></button>}
                <a className="p-1.5 text-gray-500 hover:text-black" title="Downloaden" href={`${api.basis}?id=${woId}&bestand=${b.id}&download=1`}><Download className="h-4 w-4" /></a>
                {team && b.van === 'team' && <button type="button" className="p-1.5 text-gray-500 hover:text-black" title={b.intern ? 'Ook voor de medewerker' : 'Enkel intern'} onClick={() => void intern(b)}>{b.intern ? <EyeOff className="h-4 w-4" /> : <Lock className="h-4 w-4" />}</button>}
                {eigen && <button type="button" className="p-1.5 text-gray-400 hover:text-red-600" title="Weghalen" onClick={() => void weg(b)}><Trash2 className="h-4 w-4" /></button>}
              </li>
            )
          })}
        </ul>
      )}
      {voorbeeld && <Voorbeeld woId={woId} api={api} bestand={voorbeeld} onDicht={() => setVoorbeeld(null)} />}
    </div>
  )
}

/** Bekijken zonder te downloaden: Excel en csv als tabel, pdf in een kader, een foto groot. */
export function Voorbeeld({ woId, api, bestand, onDicht }: { woId: string; api: Api; bestand: Bestand; onDicht: () => void }) {
  const [url, setUrl] = useState<string | null>(null)
  const [rijen, setRijen] = useState<string[][] | null>(null)
  const [fout, setFout] = useState<string | null>(null)
  const soort = bestandSoort(bestand.naam)
  useEffect(() => {
    let weg = false
    void (async () => {
      try {
        const { url: u } = await api.get<{ url: string }>(`?id=${woId}&bestand=${bestand.id}&json=1`)
        setUrl(u)
        if (soort === 'excel') {
          const blob = await (await fetch(u)).blob()
          if (bestand.naam.toLowerCase().endsWith('.csv')) {
            const tekst = await blob.text()
            const scheiding = (tekst.split('\n')[0].match(/;/g)?.length ?? 0) > (tekst.split('\n')[0].match(/,/g)?.length ?? 0) ? ';' : ','
            setRijen(tekst.split(/\r?\n/).filter(Boolean).slice(0, 500).map((r) => r.split(scheiding)))
          } else if (bestand.naam.toLowerCase().endsWith('.xlsx')) {
            const { leesXlsx } = await import('@/lib/xlsx-lezen')
            setRijen((await leesXlsx(new File([blob], bestand.naam))).slice(0, 500))
          } else setFout('Dit Excel-formaat kan je enkel downloaden.')
        }
      } catch (e) { if (!weg) setFout(e instanceof Error ? e.message : 'Bekijken lukt niet.') }
    })()
    return () => { weg = true }
  }, [api, woId, bestand.id, bestand.naam, soort])
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-2 sm:p-6" onClick={onDicht}>
      <div className="w-full max-w-5xl max-h-[92dvh] rounded-2xl bg-white flex flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-gray-100 px-4 py-2.5">
          <span className="font-medium text-sm truncate flex-1">{bestand.naam}</span>
          <a className="btn-secondary !py-1 text-xs" href={`${api.basis}?id=${woId}&bestand=${bestand.id}&download=1`}><Download className="h-3.5 w-3.5" />Downloaden</a>
          <button type="button" onClick={onDicht} className="p-1 text-gray-400 hover:text-black" aria-label="Sluiten"><X className="h-5 w-5" /></button>
        </div>
        <div className="flex-1 overflow-auto bg-gray-50">
          {soort === 'video' && url && <video src={url} controls playsInline className="mx-auto max-h-[80dvh] bg-black" />}
          {fout ? <p className="p-6 text-sm text-gray-600">{fout}</p>
            : !url ? <div className="p-10 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>
            : soort === 'video' ? null
            : soort === 'pdf' ? <iframe src={url} title={bestand.naam} className="altijd-licht w-full h-[80dvh] bg-white" />
            : soort === 'beeld' ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={url} alt={bestand.naam} className="mx-auto max-h-[80dvh] object-contain" />
            )
            : !rijen ? <div className="p-10 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>
            : (
              <table className="text-xs bg-white border-collapse min-w-full">
                <tbody>
                  {rijen.map((r, i) => (
                    <tr key={i} className={i === 0 ? 'bg-gray-100 font-semibold sticky top-0' : ''}>
                      <td className="border border-gray-200 px-2 py-1 text-gray-400 text-right">{i + 1}</td>
                      {r.map((c, j) => <td key={j} className="border border-gray-200 px-2 py-1 whitespace-nowrap max-w-[320px] truncate" title={c}>{c}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
        </div>
      </div>
    </div>
  )
}
