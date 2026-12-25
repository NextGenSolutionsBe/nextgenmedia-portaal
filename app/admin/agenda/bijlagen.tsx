'use client'

import { useRef, useState, type ClipboardEvent, type DragEvent } from 'react'
import { toast } from 'sonner'
import { Link2, Paperclip, X } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { actie, focusRing } from './gedeeld'
import { leesLink, linkNaam, linkUitPlaksel, magBestand } from '@/lib/agenda/bijlagen'
import { useEenTegelijk } from '@/lib/een-tegelijk'

/**
 * Bijlagen bij een taak (1 dec 2026): bestanden rechtstreeks naar de opslag
 * (privébucket agenda) en links naar websites. Gedeeld door het taakvenster en
 * Nieuwe taak.
 */

/** Eén bestand bij een taak: uploadlink vragen, rechtstreeks opladen, dan bewaren. */
export async function laadTaakBestandOp(itemId: string, f: File): Promise<void> {
  const fout = magBestand(f)
  if (fout) throw new Error(fout)
  const j = await actie<{ ok: true; pad: string; token: string; bucket: string }>({ actie: 'bijlage.upload', item_id: itemId, naam: f.name, grootte: f.size, type: f.type })
  const { error } = await createClient().storage.from(j.bucket).uploadToSignedUrl(j.pad, j.token, f, { contentType: f.type || 'application/octet-stream', upsert: false })
  if (error) throw new Error(error.message)
  await actie({ actie: 'bijlage.bewaar', item_id: itemId, pad: j.pad, naam: f.name, grootte: f.size, type: f.type })
}

export async function voegTaakLinkToe(itemId: string, url: string, naam?: string | null): Promise<void> {
  await actie({ actie: 'bijlage.link', item_id: itemId, url, naam: naam ?? null })
}

/** Bestanden uit een plak-actie (een screenshot uit het klembord) of een geplakte link. */
export function uitPlaksel(e: ClipboardEvent): { bestanden: File[]; link: string | null } {
  const bestanden = Array.from(e.clipboardData?.files ?? [])
  const link = bestanden.length ? null : linkUitPlaksel(e.clipboardData?.getData('text') ?? '')
  return { bestanden, link }
}

/** Invoerveld voor een link, met optionele naam. Enter = toevoegen. Geeft onToevoegen false (niet bewaard), dan blijft staan wat er getypt is. */
export function LinkInvoer({ onToevoegen, onSluit, bezig }: { onToevoegen: (url: string, naam: string | null) => Promise<false | void> | void; onSluit: () => void; bezig?: boolean }) {
  const [url, setUrl] = useState('')
  const [naam, setNaam] = useState('')
  const geldig = leesLink(url)
  const voegToe = useEenTegelijk(async () => {
    if (!geldig) { toast.error('Dat is geen geldige link. Begin met https:// of www.'); return }
    if (await onToevoegen(geldig, naam.trim() || null) !== false) { setUrl(''); setNaam('') }
  })
  return (
    <div className="rounded-xl border border-gray-200 p-2 space-y-1.5">
      <div className="flex flex-col sm:flex-row gap-1.5">
        <input autoFocus value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); voegToe() } if (e.key === 'Escape') onSluit() }}
          inputMode="url" placeholder="Plak een link: https://…" aria-label="Link" className="input-base !py-1.5 text-sm flex-1 min-w-0" />
        <input value={naam} onChange={(e) => setNaam(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); voegToe() } }}
          placeholder={geldig ? linkNaam(geldig) : 'Naam (mag leeg)'} aria-label="Naam van de link" maxLength={200} className="input-base !py-1.5 text-sm sm:w-44" />
      </div>
      <div className="flex justify-end gap-1.5">
        <button type="button" onClick={onSluit} className="btn-secondary !py-1 !px-2.5 !text-xs">Annuleren</button>
        <button type="button" disabled={!geldig || bezig} onClick={voegToe} className="btn-primary !py-1 !px-2.5 !text-xs"><Link2 className="h-3.5 w-3.5" />Link toevoegen</button>
      </div>
    </div>
  )
}

export type Wachtend = { soort: 'bestand'; id: string; bestand: File } | { soort: 'link'; id: string; url: string; naam: string | null }

/** Bij Nieuwe taak: bestanden en links klaarzetten; ze gaan mee zodra de taak bestaat. */
export function NieuweBijlagen({ wachtend, zet }: { wachtend: Wachtend[]; zet: (w: Wachtend[]) => void }) {
  const invoer = useRef<HTMLInputElement>(null)
  const [linkOpen, setLinkOpen] = useState(false)
  const nieuwId = () => Math.random().toString(36).slice(2)
  const voegBestandenToe = (lijst: File[]) => {
    const ok: Wachtend[] = []
    for (const f of lijst) {
      const fout = magBestand(f)
      if (fout) toast.error(`${f.name}: ${fout}`)
      else ok.push({ soort: 'bestand', id: nieuwId(), bestand: f })
    }
    if (ok.length) zet([...wachtend, ...ok])
  }
  const opVal = (e: DragEvent) => { e.preventDefault(); voegBestandenToe(Array.from(e.dataTransfer.files)) }
  return (
    <div onPaste={(e) => { const p = uitPlaksel(e); if (p.bestanden.length) { e.preventDefault(); voegBestandenToe(p.bestanden) } else if (p.link && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); zet([...wachtend, { soort: 'link', id: nieuwId(), url: p.link, naam: null }]) } }}>
      <div className="flex items-center justify-between mb-1.5">
        <div className="label-mono text-[10px] uppercase text-gray-500">Bestanden en links</div>
        <div className="flex gap-1.5">
          <button type="button" onClick={() => setLinkOpen(true)} className={`btn-secondary !py-1 !px-2.5 !text-xs ${focusRing}`}><Link2 className="h-3.5 w-3.5" />Link</button>
          <button type="button" onClick={() => invoer.current?.click()} className={`btn-secondary !py-1 !px-2.5 !text-xs ${focusRing}`}><Paperclip className="h-3.5 w-3.5" />Bestand</button>
          <input ref={invoer} type="file" multiple className="hidden" onChange={(e) => { voegBestandenToe(Array.from(e.target.files ?? [])); e.target.value = '' }} />
        </div>
      </div>
      {linkOpen && <div className="mb-1.5"><LinkInvoer onSluit={() => setLinkOpen(false)} onToevoegen={(url, naam) => { zet([...wachtend, { soort: 'link', id: nieuwId(), url, naam }]); setLinkOpen(false) }} /></div>}
      {wachtend.length ? (
        <ul className="divide-y divide-gray-100 rounded-xl border border-gray-100" onDragOver={(e) => e.preventDefault()} onDrop={opVal}>
          {wachtend.map((w) => (
            <li key={w.id} className="flex items-center gap-2.5 px-3 py-1.5 text-sm">
              {w.soort === 'link' ? <Link2 className="h-4 w-4 text-gray-500 shrink-0" /> : <Paperclip className="h-4 w-4 text-gray-500 shrink-0" />}
              <span className="flex-1 min-w-0 truncate" title={w.soort === 'link' ? w.url : w.bestand.name}>{w.soort === 'link' ? (w.naam || linkNaam(w.url)) : w.bestand.name}</span>
              <button type="button" onClick={() => zet(wachtend.filter((x) => x.id !== w.id))} aria-label="Weghalen" className={`h-6 w-6 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-gray-700 flex items-center justify-center shrink-0 ${focusRing}`}><X className="h-3.5 w-3.5" /></button>
            </li>
          ))}
        </ul>
      ) : (
        <button type="button" onClick={() => invoer.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={opVal}
          className="w-full rounded-xl border border-dashed border-gray-200 px-4 py-3 text-xs text-gray-400 hover:border-gray-400 text-center">
          Sleep hier een pdf, foto of ander bestand, of klik om te kiezen. Een link plak je met Link.
        </button>
      )}
    </div>
  )
}

/** Na het aanmaken van een taak: wat klaarstond opladen. Geeft terug wat mislukte. */
export async function bewaarWachtend(itemId: string, wachtend: Wachtend[]): Promise<string[]> {
  const mislukt: string[] = []
  for (const w of wachtend) {
    try {
      if (w.soort === 'bestand') await laadTaakBestandOp(itemId, w.bestand)
      else await voegTaakLinkToe(itemId, w.url, w.naam)
    } catch (e) { mislukt.push(`${w.soort === 'bestand' ? w.bestand.name : w.url}: ${e instanceof Error ? e.message : 'mislukt'}`) }
  }
  return mislukt
}
