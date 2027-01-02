'use client'

import { useState } from 'react'
import { ExternalLink, Link2, Plus, X } from 'lucide-react'
import { YoutubeVideo } from '@/components/media/youtube-video'
import { youtubeId } from '@/lib/youtube'
import { leesUrl, linkLabel, type Link } from '@/lib/werkopdrachten/model'

/**
 * Links bij een werkopdracht of een update: YouTube speelt meteen in de pagina
 * (pas na een klik geladen), de rest (Drive, WeTransfer, Figma, Frame.io …)
 * opent in een nieuw tabblad.
 */
export function LinkLijst({ links, onWeg, compact }: { links: Link[]; onWeg?: (url: string) => void; compact?: boolean }) {
  if (!links.length) return null
  const videos = links.filter((l) => youtubeId(l.url))
  const rest = links.filter((l) => !youtubeId(l.url))
  return (
    <div className="space-y-2">
      {videos.length > 0 && (
        <div className={`grid gap-3 ${compact ? 'grid-cols-1' : 'sm:grid-cols-2'}`}>
          {videos.map((l) => (
            <div key={l.url} className="space-y-1">
              <YoutubeVideo id={youtubeId(l.url)!} titel={linkLabel(l)} rond="rounded-xl" />
              <div className="flex items-center gap-1.5 text-xs text-gray-600">
                <span className="truncate flex-1">{linkLabel(l)}</span>
                <a href={l.url} target="_blank" rel="noopener noreferrer" className="p-1 text-gray-400 hover:text-black" title="Op YouTube openen"><ExternalLink className="h-3.5 w-3.5" /></a>
                {onWeg && <button type="button" onClick={() => onWeg(l.url)} className="p-1 text-gray-400 hover:text-red-600" title="Link weghalen"><X className="h-3.5 w-3.5" /></button>}
              </div>
            </div>
          ))}
        </div>
      )}
      {rest.length > 0 && (
        <ul className="space-y-1.5">
          {rest.map((l) => {
            let host = l.url
            try { host = new URL(l.url).hostname.replace(/^www\./, '') } catch { /* laat staan */ }
            return (
              <li key={l.url} className="flex items-center gap-2 rounded-lg border border-gray-200 px-3 py-2 text-sm">
                <Link2 className="h-4 w-4 text-gray-400 shrink-0" />
                <a href={l.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 hover:underline">
                  <span className="block truncate">{linkLabel(l)}</span>
                  {l.titel && <span className="block truncate text-[11px] text-gray-500">{host}</span>}
                </a>
                <ExternalLink className="h-3.5 w-3.5 text-gray-400 shrink-0" />
                {onWeg && <button type="button" onClick={() => onWeg(l.url)} className="p-1 text-gray-400 hover:text-red-600" title="Link weghalen"><X className="h-3.5 w-3.5" /></button>}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

/** Een link toevoegen: plak het adres, een titel mag. Geeft onToevoegen false (geweigerd), dan staat er weer wat er getypt was. */
export function LinkInvoer({ onToevoegen, bezig }: { onToevoegen: (l: Link) => void | Promise<boolean>; bezig?: boolean }) {
  const [v, setV] = useState({ url: '', titel: '' })
  const geldig = leesUrl(v.url)
  const voegToe = async () => {
    if (!geldig || bezig) return
    setV({ url: '', titel: '' })
    if (await onToevoegen({ url: geldig, titel: v.titel.trim() || null }) === false) setV((x) => (x.url || x.titel ? x : v))
  }
  return (
    <div className="flex flex-col sm:flex-row gap-2">
      <input className="input-base !py-1.5 text-sm flex-1" placeholder="Plak een link: YouTube, Drive, WeTransfer, Figma …" value={v.url} inputMode="url"
        onChange={(e) => setV({ ...v, url: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); voegToe() } }} />
      <input className="input-base !py-1.5 text-sm sm:w-48" placeholder="Titel (mag leeg)" value={v.titel} maxLength={120}
        onChange={(e) => setV({ ...v, titel: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); voegToe() } }} />
      <button type="button" className="btn-secondary !py-1.5 text-sm" disabled={!geldig || bezig} onClick={voegToe}><Plus className="h-4 w-4" />Link</button>
    </div>
  )
}
