'use client'

import { useEffect, useRef, useState, useCallback } from 'react'
import { TOON_TOETSEN } from './sneltoetsen'
import { useRouter } from 'next/navigation'
import { Search, Loader2, FileText, Users, Newspaper, Receipt, TrendingUp, ListChecks, UserSquare2, CornerDownLeft, ClipboardPen, Ticket, AppWindow, Clock } from 'lucide-react'
import { zoekVeld } from '@/lib/zoekveld'
import { bewaarRecent, leesRecent, lijstPaginas, zoekPaginas, type Recent } from '@/lib/paginas-register'
import { NaarBody } from './naar-body'

type Result = { type: string; label: string; title: string; subtitle?: string; href: string }

const ICON: Record<string, React.ElementType> = {
  client: Users, contract: FileText, blog: Newspaper, invoice: Receipt,
  forecast: TrendingUp, task: ListChecks, partner: UserSquare2, formulier: ClipboardPen, event: Ticket, pagina: AppWindow, recent: Clock,
}

// Globale zoekbalk met Cmd/Ctrl+K. Zonder zoekterm: wat je hier het laatst opende en alle pagina's die jij mag zien.
// Met een zoekterm: eerst de pagina's die passen (meteen, ook met een tikfout), dan klanten, contracten, facturen …
// `verborgen`: geen zichtbare zoekbalk, enkel de sneltoets.
export function GlobalSearch({ verborgen = false }: { verborgen?: boolean }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [results, setResults] = useState<Result[]>([])
  const [loading, setLoading] = useState(false)
  const [active, setActive] = useState(0)
  const [recent, setRecent] = useState<Recent[]>([])
  const inputRef = useRef<HTMLInputElement>(null)
  const reqId = useRef(0)

  // Cmd/Ctrl+K opent, Escape sluit.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen((v) => !v) }
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => { if (open) { setRecent(leesRecent()); setActive(0); setTimeout(() => inputRef.current?.focus(), 30) } }, [open])

  const run = useCallback(async (term: string) => {
    const id = ++reqId.current
    if (term.trim().length < 2) { setResults([]); setLoading(false); return }
    setLoading(true)
    try {
      const res = await fetch(`/api/admin/search?q=${encodeURIComponent(term)}`)
      const j = await res.json()
      if (id === reqId.current) { setResults(j.results ?? []); setActive(0) }
    } catch { if (id === reqId.current) setResults([]) } finally { if (id === reqId.current) setLoading(false) }
  }, [])

  // Debounce de zoekopdracht.
  useEffect(() => { const t = setTimeout(() => run(q), 180); return () => clearTimeout(t) }, [q, run])

  // Wat er in de lijst staat: pagina's komen uit de zijbalk (dus enkel wat deze gebruiker mag openen), de rest van de server.
  const leeg = q.trim().length < 2
  const naarRegel = (p: { href: string; label: string; sectie?: string }): Result => ({ type: 'pagina', label: p.sectie ?? 'Pagina', title: p.label, href: p.href })
  const lijst: Result[] = !open ? [] : q.trim() ? [...zoekPaginas(lijstPaginas(), q).map(naarRegel), ...(leeg ? [] : results)]
    : [...recent.map((r) => ({ type: 'recent', label: r.label, title: r.titel, href: r.href })), ...lijstPaginas().filter((p) => !recent.some((r) => r.href === p.href)).map(naarRegel)]
  const go = (r: Result, nieuwTabblad = false) => {
    bewaarRecent({ href: r.href, titel: r.title, label: r.label })
    if (nieuwTabblad) { window.open(r.href, '_blank', 'noopener'); return }
    setOpen(false); setQ(''); setResults([]); router.push(r.href)
  }
  useEffect(() => { document.getElementById(`zoek-${active}`)?.scrollIntoView({ block: 'nearest' }) }, [active])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, lijst.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)) }
    else if (e.key === 'Enter' && lijst[active]) { e.preventDefault(); go(lijst[active], e.metaKey || e.ctrlKey) }
  }

  return (
    <>
      {!verborgen && <button
        onClick={() => setOpen(true)}
        className="flex items-center gap-2 text-sm text-gray-400 bg-white border border-gray-200 rounded-lg px-3 py-2 hover:border-gray-300 transition-colors w-full max-w-xs"
      >
        <Search className="h-4 w-4" />
        <span className="flex-1 text-left">Zoeken…</span>
        <kbd className="hidden sm:inline text-[10px] text-gray-400 border border-gray-200 rounded px-1">⌘K</kbd>
      </button>}

      {open && (
        <NaarBody>
        <div className="fixed inset-0 z-[60] flex items-start justify-center pt-[12vh] px-4 bg-black/30" onClick={() => setOpen(false)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2 px-4 py-3 border-b border-gray-100">
              <Search className="h-4 w-4 text-gray-400" />
              <input {...zoekVeld()}
                ref={inputRef}
                value={q}
                onChange={(e) => { setQ(e.target.value); setActive(0) }}
                role="combobox" aria-expanded aria-controls="zoek-lijst" aria-activedescendant={lijst[active] ? `zoek-${active}` : undefined}
                onKeyDown={onKeyDown}
                placeholder="Ga naar een pagina of zoek een klant, contract, factuur, taak…"
                className="flex-1 text-sm outline-none"
              />
              {loading && <Loader2 className="h-4 w-4 animate-spin text-gray-400" />}
            </div>
            <div className="max-h-[55vh] overflow-y-auto">
              {lijst.length === 0 ? (
                <p className="px-4 py-6 text-sm text-gray-400 text-center">{leeg ? 'Typ minstens 2 tekens…' : loading ? 'Zoeken…' : `Geen resultaten voor “${q}”.`}</p>
              ) : (
                <ul id="zoek-lijst" role="listbox" className="p-1.5">
                  {lijst.map((r, i) => {
                    const kop = !q.trim() && (i === 0 || (lijst[i - 1].type === 'recent') !== (r.type === 'recent')) ? (r.type === 'recent' ? 'Laatst geopend' : "Pagina's") : null
                    const Icon = ICON[r.type] ?? FileText
                    return (
                      <li key={`${r.type}-${r.href}-${i}`} id={`zoek-${i}`} role="option" aria-selected={i === active}>
                        {kop && <p className="px-3 pt-2 pb-1 text-xs text-gray-500">{kop}</p>}
                        <button
                          onMouseEnter={() => setActive(i)}
                          onClick={(e) => go(r, e.metaKey || e.ctrlKey)}
                          className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl text-left ${i === active ? 'bg-gray-100' : ''}`}
                        >
                          <span className="icoon-chip"><Icon className="h-4 w-4 text-gray-500" /></span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-medium truncate">{r.title}</span>
                            <span className="block text-xs text-gray-400 truncate">{r.label}{r.subtitle ? ` · ${r.subtitle}` : ''}</span>
                          </span>
                          {i === active && <CornerDownLeft className="h-3.5 w-3.5 text-gray-300 shrink-0" />}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
            {/* Enkel met een toetsenbord zinvol. */}
            <div className="hidden [@media(hover:hover)]:flex items-center justify-end border-t border-gray-100 px-4 py-2">
              <button type="button" onClick={() => { setOpen(false); window.dispatchEvent(new Event(TOON_TOETSEN)) }} className="text-xs text-gray-500 hover:text-gray-900 inline-flex items-center gap-1.5">
                <span>Alle sneltoetsen</span><kbd className="rounded border border-gray-300 px-1.5 font-mono text-[11px]">?</kbd>
              </button>
            </div>
          </div>
        </div>
        </NaarBody>
      )}
    </>
  )
}
