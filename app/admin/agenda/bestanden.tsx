'use client'

import { useRef, useState, type DragEvent } from 'react'
import { toast } from 'sonner'
import { Download, ExternalLink, File as FileIcon, FileImage, FileSpreadsheet, FileText, Link2, Loader2, Pencil, Trash2, Upload } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Modal } from '@/app/admin/materiaal/dialogen'
import { actie, focusRing, type BoomData } from './gedeeld'
import { LinkInvoer, uitPlaksel } from './bijlagen'
import { isBeeld, magBestand } from '@/lib/agenda/bijlagen'
import type { BestandKort } from '@/lib/agenda/model'

/**
 * Bestanden in een space, map of lijst (5 dec 2026): pdf's, foto's, csv's en
 * andere documenten (of een link), zodat de mappen van de agenda ook als
 * mapjes dienen. Rechtstreeks naar de privébucket agenda; weghalen = uit de
 * map, het bestand blijft bewaard (prullenbak).
 */

export type Plek = { soort: 'space' | 'map' | 'lijst'; id: string }

export const bestandUrl = (id: string, download = false) => `/api/admin/agenda?bestand=${id}${download ? '&download=1' : ''}`

/** De bestanden die rechtstreeks in deze plek staan. */
export function bestandenVan(boom: BoomData, p: Plek): BestandKort[] {
  return (boom.bestanden ?? []).filter((f) => (p.soort === 'lijst' ? f.lijst_id === p.id : p.soort === 'map' ? f.map_id === p.id && !f.lijst_id : f.space_id === p.id && !f.map_id && !f.lijst_id))
}

export function BestandIcoon({ f, className = 'h-3.5 w-3.5' }: { f: Pick<BestandKort, 'naam' | 'type' | 'url'>; className?: string }) {
  if (f.url) return <Link2 className={className} />
  if (isBeeld(f)) return <FileImage className={className} />
  if (/\.(csv|xlsx?|ods|numbers)$/i.test(f.naam) || /spreadsheet|csv|excel/i.test(f.type ?? '')) return <FileSpreadsheet className={className} />
  if (/\.(pdf|docx?|odt|rtf|txt|md|pages)$/i.test(f.naam) || /pdf|word|text/i.test(f.type ?? '')) return <FileText className={className} />
  return <FileIcon className={className} />
}

export const grootteTekst = (b: number | null) => !b ? '' : b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} kB` : `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB`

/** Eén bestand opladen: uploadlink vragen, rechtstreeks naar de opslag, dan bewaren. */
async function laadOp(p: Plek, f: File): Promise<void> {
  const fout = magBestand(f)
  if (fout) throw new Error(fout)
  const j = await actie<{ ok: true; pad: string; token: string; bucket: string }>({ actie: 'bestand.upload', soort: p.soort, id: p.id, naam: f.name, grootte: f.size, type: f.type })
  const { error } = await createClient().storage.from(j.bucket).uploadToSignedUrl(j.pad, j.token, f, { contentType: f.type || 'application/octet-stream', upsert: false })
  if (error) throw new Error(error.message)
  await actie({ actie: 'bestand.bewaar', soort: p.soort, id: p.id, pad: j.pad, naam: f.name, grootte: f.size, type: f.type })
}

/** Meerdere bestanden na elkaar opladen, met één melding. Geeft terug hoeveel er lukten. */
export async function laadBestandenOp(p: Plek, naam: string, lijst: File[], onKlaar: () => void): Promise<number> {
  if (!lijst.length) return 0
  const t = toast.loading(lijst.length === 1 ? `${lijst[0].name} opladen…` : `${lijst.length} bestanden opladen…`)
  let ok = 0
  const mislukt: string[] = []
  for (const f of lijst) {
    try { await laadOp(p, f); ok++ } catch (e) { mislukt.push(`${f.name}: ${e instanceof Error ? e.message : 'mislukt'}`) }
  }
  toast.dismiss(t)
  if (ok) toast.success(ok === 1 && lijst.length === 1 ? `${lijst[0].name} staat in ${naam}.` : `${ok} bestand${ok > 1 ? 'en' : ''} in ${naam}.`)
  for (const m of mislukt) toast.error(m)
  if (ok) onKlaar()
  return ok
}

/** Uit de map halen (het bestand blijft bewaard), met Ongedaan maken. */
export async function haalBestandWeg(f: Pick<BestandKort, 'id' | 'naam'>, onVernieuw: () => void) {
  try {
    await actie({ actie: 'bestand.verwijder', bestand_id: f.id })
    onVernieuw()
    toast.success(`"${f.naam}" staat in de prullenbak.`, { action: { label: 'Ongedaan maken', onClick: () => { actie({ actie: 'bestand.herstel', bestand_id: f.id }).then(onVernieuw).catch(() => toast.error('Terugzetten mislukt')) } } })
  } catch (e) { toast.error(e instanceof Error ? e.message : 'Weghalen mislukt') }
}

/**
 * Alle bestanden van een space, map of lijst: foto's als voorbeeld, de rest als
 * lijst. Opladen met de knop, slepen of plakken; een link kan ook.
 */
export function BestandenVenster({ plek, naam, boom, onSluit, onVernieuw }: { plek: Plek; naam: string; boom: BoomData; onSluit: () => void; onVernieuw: () => void }) {
  const invoer = useRef<HTMLInputElement>(null)
  const [bezig, setBezig] = useState(false)
  const [linkOpen, setLinkOpen] = useState(false)
  const [erboven, setErboven] = useState(false)
  const [hernoem, setHernoem] = useState<{ id: string; naam: string } | null>(null)
  const mag = boom.rechten
  const lijst = bestandenVan(boom, plek).slice().sort((a, b) => b.created_at.localeCompare(a.created_at))
  const beelden = lijst.filter((f) => !f.url && isBeeld(f))
  const rest = lijst.filter((f) => f.url || !isBeeld(f))

  const op = async (bestanden: File[]) => {
    if (!mag.toevoegen || !bestanden.length) return
    setBezig(true)
    try { await laadBestandenOp(plek, naam, bestanden, onVernieuw) } finally { setBezig(false) }
  }
  const opVal = (e: DragEvent) => { e.preventDefault(); setErboven(false); void op(Array.from(e.dataTransfer.files)) }
  const bewaarNaam = async () => {
    if (!hernoem) return
    try { await actie({ actie: 'bestand.wijzig', bestand_id: hernoem.id, naam: hernoem.naam }); setHernoem(null); onVernieuw() } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren mislukt') }
  }

  return (
    <Modal titel={`Bestanden in ${naam}`} sub="Pdf's, foto's, csv's, Excel, Word en andere documenten. Sleep ze hierheen of plak een screenshot." onSluit={onSluit} breed
      voet={mag.toevoegen ? <>
        <button type="button" onClick={() => setLinkOpen(true)} className={`btn-secondary ${focusRing}`}><Link2 className="h-4 w-4" />Link</button>
        <button type="button" disabled={bezig} onClick={() => invoer.current?.click()} className={`btn-primary ${focusRing}`}>{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}Bestanden opladen</button>
        <input ref={invoer} type="file" multiple className="hidden" onChange={(e) => { void op(Array.from(e.target.files ?? [])); e.target.value = '' }} />
      </> : undefined}>
      <div className="space-y-3"
        onPaste={(e) => { if (!mag.toevoegen) return; const p = uitPlaksel(e); if (p.bestanden.length) { e.preventDefault(); void op(p.bestanden) } }}
        onDragOver={(e) => { if (mag.toevoegen && e.dataTransfer.types.includes('Files')) { e.preventDefault(); if (!erboven) setErboven(true) } }}
        onDragLeave={() => setErboven(false)} onDrop={opVal}>
        {linkOpen && <LinkInvoer bezig={bezig} onSluit={() => setLinkOpen(false)} onToevoegen={async (url, n) => {
          try { await actie({ actie: 'bestand.link', soort: plek.soort, id: plek.id, url, naam: n }); setLinkOpen(false); onVernieuw(); toast.success('Link toegevoegd.') } catch (e) { toast.error(e instanceof Error ? e.message : 'Toevoegen mislukt'); return false }
        }} />}
        {!lijst.length ? (
          <button type="button" disabled={!mag.toevoegen} onClick={() => invoer.current?.click()}
            className={`w-full rounded-xl border border-dashed px-4 py-10 text-sm text-center ${erboven ? 'border-gray-900 bg-gray-50 text-gray-900' : 'border-gray-200 text-gray-500 hover:border-gray-400'}`}>
            <Upload className="h-5 w-5 mx-auto mb-2 opacity-60" />
            {mag.toevoegen ? 'Nog niets. Sleep hier bestanden of klik om te kiezen.' : 'Hier staan nog geen bestanden.'}
          </button>
        ) : (
          <>
            {erboven && <div className="rounded-xl border border-dashed border-gray-900 bg-gray-50 px-4 py-3 text-sm text-center">Loslaten om op te laden in {naam}</div>}
            {beelden.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {beelden.map((f) => (
                  <div key={f.id} className="group relative rounded-xl border border-gray-100 overflow-hidden bg-gray-50">
                    <a href={bestandUrl(f.id)} target="_blank" rel="noopener noreferrer" className={`block ${focusRing}`} title={f.naam}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={bestandUrl(f.id)} alt={f.naam} loading="lazy" className="h-32 w-full object-cover" />
                      <div className="px-2 py-1 text-[11px] text-gray-600 truncate bg-white">{f.naam}</div>
                    </a>
                    {mag.verwijderen && <button type="button" onClick={() => haalBestandWeg(f, onVernieuw)} aria-label={`${f.naam} weghalen`} className={`absolute top-1.5 right-1.5 h-7 w-7 rounded-lg bg-white/90 text-gray-600 hover:text-red-600 flex items-center justify-center [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 ${focusRing}`}><Trash2 className="h-3.5 w-3.5" /></button>}
                  </div>
                ))}
              </div>
            )}
            {rest.length > 0 && (
              <ul className="divide-y divide-gray-100 rounded-xl border border-gray-100">
                {rest.map((f) => (
                  <li key={f.id} className="group flex items-center gap-2.5 px-3 py-2">
                    <span className="h-8 w-8 rounded-lg bg-gray-100 text-gray-600 flex items-center justify-center shrink-0"><BestandIcoon f={f} className="h-4 w-4" /></span>
                    {hernoem?.id === f.id ? (
                      <input autoFocus value={hernoem.naam} maxLength={200} onChange={(e) => setHernoem({ id: f.id, naam: e.target.value })}
                        onKeyDown={(e) => { if (e.key === 'Enter') void bewaarNaam(); if (e.key === 'Escape') setHernoem(null) }} onBlur={() => void bewaarNaam()}
                        className="input-base !py-1 text-sm flex-1 min-w-0" aria-label="Naam" />
                    ) : (
                      <a href={bestandUrl(f.id)} target="_blank" rel="noopener noreferrer" className={`flex-1 min-w-0 rounded ${focusRing}`} title={f.url ?? f.naam}>
                        <div className="text-sm text-gray-900 truncate hover:underline">{f.naam}</div>
                        <div className="text-[11px] text-gray-500 truncate">
                          {[f.url ? 'Link' : grootteTekst(f.grootte), f.geupload_door, new Date(f.created_at).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Brussels' })].filter(Boolean).join(' · ')}
                        </div>
                      </a>
                    )}
                    <div className="flex items-center gap-0.5 shrink-0">
                      {mag.aanpassen && <IcoonKnop label="Naam aanpassen" onClick={() => setHernoem({ id: f.id, naam: f.naam })}><Pencil className="h-3.5 w-3.5" /></IcoonKnop>}
                      {f.url
                        ? <a href={bestandUrl(f.id)} target="_blank" rel="noopener noreferrer" aria-label="Openen" title="Openen" className={knopKlasse}><ExternalLink className="h-3.5 w-3.5" /></a>
                        : <a href={bestandUrl(f.id, true)} aria-label="Downloaden" title="Downloaden" className={knopKlasse}><Download className="h-3.5 w-3.5" /></a>}
                      {mag.verwijderen && <IcoonKnop label="Weghalen" gevaar onClick={() => haalBestandWeg(f, onVernieuw)}><Trash2 className="h-3.5 w-3.5" /></IcoonKnop>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}

const knopKlasse = `h-7 w-7 rounded-lg hover:bg-gray-100 text-gray-500 hover:text-gray-900 flex items-center justify-center ${focusRing}`
function IcoonKnop({ label, onClick, children, gevaar }: { label: string; onClick: () => void; children: React.ReactNode; gevaar?: boolean }) {
  return <button type="button" onClick={onClick} aria-label={label} title={label} className={`${knopKlasse} ${gevaar ? 'hover:!text-red-600 hover:!bg-red-50' : ''}`}>{children}</button>
}
