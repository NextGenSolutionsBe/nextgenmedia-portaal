'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react'
import { loadPdfjs } from '@/lib/pdfjs-laden'
import type { Zone } from '@/lib/algemene-contracten/model'
import { FIELD_FONT_PT } from '@/lib/contract-render'

const rond = (v: number) => Math.round(v * 10) / 10
/** Hoogte (punten) per regel onder de handtekening; zelfde als op de PDF (lib/algemene-contracten/pdf.ts). */
const REGEL = 10

export type Vak = {
  key: string
  /** Wat in het vak staat zolang er nog geen handtekening is. */
  label: string
  /** Geel = jouw handtekening, blauw = de andere partij, grijs = een collega die nog tekent. */
  kleur: 'geel' | 'blauw' | 'grijs'
  zone: Zone
  /** De getekende handtekening (PNG data-URL), om te tonen in het vak. */
  png?: string | null
  /** Regels onder de handtekening (naam, datum en uur). */
  regels: string[]
  /** Mag verplaatst en vergroot worden. */
  bewerkbaar: boolean
}

/** Een invulveld op de PDF (datum, naam …): de waarde op exact de plek en grootte waar ze op de PDF komt. */
export type VeldVak = {
  key: string
  label: string
  /** Geel = wij vullen in, blauw = de andere partij, grijs = staat al op de PDF. */
  kleur: 'geel' | 'blauw' | 'grijs'
  page: number
  x: number
  y: number
  /** Breedte en hoogte in punten. */
  w: number
  h: number
  waarde?: string
  bewerkbaar: boolean
}

const VELD_STIJL = {
  geel: 'border-dashed border-amber-600 bg-amber-50/70',
  blauw: 'border-dashed border-blue-600 bg-blue-50/70',
  grijs: 'border-transparent bg-transparent',
}

const STIJL = {
  geel: { vak: 'border-amber-500 bg-amber-100/60', tekst: 'text-amber-900', hoek: 'bg-amber-600' },
  blauw: { vak: 'border-blue-500 bg-blue-100/60', tekst: 'text-blue-900', hoek: 'bg-blue-600' },
  grijs: { vak: 'border-dashed border-gray-400 bg-gray-100/50', tekst: 'text-gray-600', hoek: 'bg-gray-500' },
}

/**
 * Eén PDF-pagina met de vakken voor de handtekeningen: verslepen, vergroten en
 * met de paginaknoppen naar een andere pagina brengen (het actieve vak gaat
 * mee). Zelfde rekenwijze als de PDF: x/y in % vanaf linksboven, breedte en
 * hoogte in punten.
 */
export function PdfVakken({ pdfUrl, vakken, velden = [], actief, onZone, onVeld, onPagina }: {
  pdfUrl: string | null
  vakken: Vak[]
  /** Invulvelden, te verslepen als ze bewerkbaar zijn. */
  velden?: VeldVak[]
  onVeld?: (key: string, pos: { x: number; y: number }) => void
  /** Het vak dat met de paginaknoppen meegaat. */
  actief?: string | null
  onZone?: (key: string, z: Zone) => void
  onPagina?: (p: number) => void
}) {
  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const doc = useRef<any>(null)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const weergave = useRef<any>(null)
  const beurt = useRef(0)
  const actiefVak = vakken.find((v) => v.key === actief) ?? vakken.find((v) => v.bewerkbaar) ?? vakken[0]
  const [pagina, setPagina] = useState(actiefVak?.zone.page ?? 1)
  const [aantal, setAantal] = useState(1)
  const [maten, setMaten] = useState({ wPt: 595, hPt: 842, wPx: 1, hPx: 1 })
  const [laden, setLaden] = useState(false)
  const [fout, setFout] = useState<string | null>(null)
  const sleep = useRef<null | { key: string; modus: 'move' | 'resize' | 'veld'; sx: number; sy: number; o: Zone }>(null)
  const schaal = maten.wPx / maten.wPt

  // Een ander vak actief, of het vak kreeg een plaats op een andere pagina (de app vond ze in de PDF): toon die pagina.
  useEffect(() => { if (actiefVak) { setPagina(actiefVak.zone.page); onPagina?.(actiefVak.zone.page) } }, [actiefVak?.key, actiefVak?.zone.page]) // eslint-disable-line react-hooks/exhaustive-deps

  const teken = useCallback(async () => {
    if (!pdfUrl || !wrap.current || !canvas.current) return
    const mijn = ++beurt.current
    setLaden(true); setFout(null)
    try {
      const pdfjs = await loadPdfjs()
      if (!doc.current) {
        const r = await fetch(pdfUrl, { cache: 'no-store' })
        if (!r.ok) throw new Error('De PDF kon niet geladen worden. Herlaad de pagina.')
        doc.current = await pdfjs.getDocument({ data: new Uint8Array(await r.arrayBuffer()) }).promise
      }
      const d = doc.current
      if (mijn !== beurt.current) return
      setAantal(d.numPages)
      const p = await d.getPage(Math.min(pagina, d.numPages))
      const vp1 = p.getViewport({ scale: 1 })
      const vp = p.getViewport({ scale: (wrap.current.clientWidth || 600) / vp1.width })
      if (mijn !== beurt.current || !canvas.current) return
      try { weergave.current?.cancel() } catch { /* al klaar */ }
      const c = canvas.current, ctx = c.getContext('2d')!
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      c.width = Math.floor(vp.width * dpr); c.height = Math.floor(vp.height * dpr)
      c.style.width = `${vp.width}px`; c.style.height = `${vp.height}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const taak = p.render({ canvasContext: ctx, viewport: vp })
      weergave.current = taak
      await taak.promise
      if (mijn !== beurt.current) return
      setMaten({ wPt: vp1.width, hPt: vp1.height, wPx: vp.width, hPx: vp.height })
    } catch (e) {
      if ((e as { name?: string })?.name === 'RenderingCancelledException' || mijn !== beurt.current) return
      setFout(e instanceof Error && !/getOrInsert|is not a function/i.test(e.message) ? e.message : 'De PDF kon niet geladen worden. Herlaad de pagina.')
    } finally { if (mijn === beurt.current) setLaden(false) }
  }, [pdfUrl, pagina])
  useEffect(() => { teken() }, [teken])
  useEffect(() => { const f = () => teken(); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f) }, [teken])

  const naarPagina = (p: number) => {
    const n = Math.max(1, Math.min(aantal, p))
    setPagina(n)
    onPagina?.(n)
    if (actiefVak?.bewerkbaar && onZone) onZone(actiefVak.key, { ...actiefVak.zone, page: n })
  }

  const neer = (e: React.PointerEvent, v: Vak, modus: 'move' | 'resize') => {
    if (!v.bewerkbaar) return
    e.preventDefault(); e.stopPropagation()
    ;(e.target as HTMLElement).setPointerCapture?.(e.pointerId)
    sleep.current = { key: v.key, modus, sx: e.clientX, sy: e.clientY, o: v.zone }
  }
  const neerVeld = (e: React.PointerEvent, v: VeldVak) => {
    if (!v.bewerkbaar || !onVeld) return
    e.preventDefault(); e.stopPropagation()
    ;(e.target as HTMLElement).setPointerCapture?.(e.pointerId)
    sleep.current = { key: v.key, modus: 'veld', sx: e.clientX, sy: e.clientY, o: { page: v.page, x: v.x, y: v.y, w: v.w, h: v.h } }
  }
  const beweeg = (e: React.PointerEvent) => {
    const s = sleep.current
    if (!s) return
    if (s.modus === 'veld') {
      const nx = Math.max(0, Math.min(98, s.o.x + ((e.clientX - s.sx) / maten.wPx) * 100))
      const ny = Math.max(0, Math.min(98, s.o.y + ((e.clientY - s.sy) / maten.hPx) * 100))
      onVeld?.(s.key, { x: rond(nx), y: rond(ny) })
      return
    }
    if (!onZone) return
    if (s.modus === 'move') {
      const nx = Math.max(0, Math.min(98, s.o.x + ((e.clientX - s.sx) / maten.wPx) * 100))
      const ny = Math.max(0, Math.min(98, s.o.y + ((e.clientY - s.sy) / maten.hPx) * 100))
      onZone(s.key, { ...s.o, x: rond(nx), y: rond(ny) })
    } else {
      const nw = Math.min(400, Math.max(60, Math.round(s.o.w + (e.clientX - s.sx) / schaal)))
      const nh = Math.min(200, Math.max(24, Math.round(s.o.h + (e.clientY - s.sy) / schaal)))
      onZone(s.key, { ...s.o, w: nw, h: nh })
    }
  }
  const los = () => { sleep.current = null }

  return (
    <div className="space-y-2">
      {aantal > 1 && (
        <div className="flex items-center gap-1.5 text-xs flex-wrap">
          <button type="button" onClick={() => naarPagina(pagina - 1)} disabled={pagina <= 1} className="h-7 px-2 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:opacity-40 flex items-center gap-0.5"><ChevronLeft className="h-3.5 w-3.5" />Vorige</button>
          <span className="text-gray-500">Pagina</span>
          {Array.from({ length: aantal }, (_, i) => i + 1).map((p) => (
            <button key={p} type="button" onClick={() => naarPagina(p)} className={`h-7 min-w-7 px-1.5 rounded-lg font-medium ${p === pagina ? 'bg-gray-900 text-white' : 'bg-white border border-gray-200 text-gray-600 hover:bg-gray-50'}`}>{p}</button>
          ))}
          <button type="button" onClick={() => naarPagina(pagina + 1)} disabled={pagina >= aantal} className="h-7 px-2 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:opacity-40 flex items-center gap-0.5">Volgende<ChevronRight className="h-3.5 w-3.5" /></button>
          {actiefVak?.bewerkbaar && <span className="text-[11px] text-gray-400 ml-auto">Het vak “{actiefVak.label}” gaat mee naar de pagina die je kiest</span>}
        </div>
      )}
      <div ref={wrap} className="relative w-full border-2 border-gray-200 rounded-lg overflow-hidden bg-gray-100" style={{ minHeight: 160 }}>
        {laden && <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/60"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>}
        {fout ? <div className="flex items-center justify-center h-64 text-gray-500 text-sm px-4 text-center">{fout}</div> : !pdfUrl ? (
          <div className="flex items-center justify-center h-64 text-gray-500 text-sm">Geen PDF gevonden.</div>
        ) : (
          <div className="altijd-licht relative" style={{ width: maten.wPx, height: maten.hPx }}>
            <canvas ref={canvas} className="block" />
            <div className="absolute inset-0" onPointerMove={beweeg} onPointerUp={los} onPointerLeave={los} style={{ touchAction: 'none' }}>
              {velden.filter((v) => v.page === pagina).map((v) => (
                <div key={v.key} onPointerDown={(e) => neerVeld(e, v)} data-vak="veld" title={v.bewerkbaar ? `${v.label} · sleep om te verplaatsen` : v.label}
                  className={`absolute rounded-sm border select-none ${VELD_STIJL[v.kleur]} ${v.bewerkbaar ? 'cursor-move' : ''}`}
                  style={{ left: `${(v.x / 100) * maten.wPx}px`, top: `${(v.y / 100) * maten.hPx}px`, width: `${Math.max(8, v.w * schaal)}px`, height: `${Math.max(10, v.h * schaal)}px` }}>
                  {v.kleur !== 'grijs' && (
                    <span className={`absolute left-0 top-0 whitespace-nowrap leading-none pointer-events-none ${v.waarde ? 'text-gray-900' : v.kleur === 'blauw' ? 'text-blue-800/70' : 'text-amber-800/70'}`} style={{ fontSize: `${FIELD_FONT_PT * schaal}px`, lineHeight: 1 }}>
                      {v.waarde || v.label}
                    </span>
                  )}
                </div>
              ))}
              {vakken.filter((v) => v.zone.page === pagina).map((v) => {
                const st = STIJL[v.kleur]
                const regelsH = v.regels.length * REGEL * schaal
                return (
                  <div key={v.key} onPointerDown={(e) => neer(e, v, 'move')} data-vak={v.key}
                    className={`absolute rounded border-2 ${st.vak} flex flex-col select-none ${v.bewerkbaar ? 'cursor-move' : ''}`}
                    style={{ left: `${(v.zone.x / 100) * maten.wPx}px`, top: `${(v.zone.y / 100) * maten.hPx}px`, width: `${v.zone.w * schaal}px`, height: `${v.zone.h * schaal}px` }}>
                    <div className="flex-1 min-h-0 flex items-end justify-center">
                      {v.png
                        // eslint-disable-next-line @next/next/no-img-element
                        ? <img src={v.png} alt="" className="max-w-full max-h-full object-contain pointer-events-none" />
                        : <span className={`text-[10px] ${st.tekst} font-semibold text-center px-1 self-center`}>✎ {v.label}</span>}
                    </div>
                    <div className="shrink-0 flex flex-col items-center justify-end text-gray-800 leading-none overflow-hidden pointer-events-none" style={{ height: `${regelsH}px` }}>
                      {v.regels.map((r, i) => <span key={i} suppressHydrationWarning className="whitespace-nowrap" style={{ fontSize: `${Math.max(7, 8 * schaal)}px`, height: `${REGEL * schaal}px`, lineHeight: `${REGEL * schaal}px` }}>{r}</span>)}
                    </div>
                    {v.bewerkbaar && <span onPointerDown={(e) => neer(e, v, 'resize')} className={`absolute -bottom-1 -right-1 h-3 w-3 ${st.hoek} rounded-sm cursor-se-resize`} />}
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
