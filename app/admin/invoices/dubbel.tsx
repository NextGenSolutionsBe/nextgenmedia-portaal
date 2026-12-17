'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { AlertTriangle, Eye, ExternalLink, X } from 'lucide-react'
import { datumNl, euro2 } from '@/lib/facturatie/planner-model'
import type { DubbelKandidaat, DubbelMatch } from '@/lib/facturatie/dubbels'

/**
 * Mogelijke dubbele facturen tonen (lib/facturatie/dubbels.ts). Enkel een
 * waarschuwing: bewaren blijft altijd kunnen en er wordt nooit iets verwijderd
 * of samengevoegd. "Geen dubbel" onthoudt de app voor iedereen; de browser
 * houdt een kopie bij zodat het meteen klopt bij het openen.
 */
const LOKAAL = 'ngm-geen-dubbel'
const leesLokaal = (): string[] => {
  try { const v = JSON.parse(window.localStorage.getItem(LOKAAL) ?? '[]'); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [] } catch { return [] }
}
const bewaarLokaal = (paren: Iterable<string>) => { try { window.localStorage.setItem(LOKAAL, JSON.stringify([...paren].slice(0, 3000))) } catch { /* privévenster of vol: niet erg */ } }

export function useGeenDubbel() {
  const [paren, setParen] = useState<Set<string>>(() => new Set())
  useEffect(() => {
    setParen(new Set(leesLokaal()))
    let weg = false
    fetch('/api/admin/invoices/dubbels', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { paren?: unknown } | null) => { if (!weg && Array.isArray(j?.paren)) { const p = (j!.paren as unknown[]).filter((x): x is string => typeof x === 'string'); setParen(new Set(p)); bewaarLokaal(p) } })
      .catch(() => { /* lokale kopie volstaat tot de volgende keer */ })
    return () => { weg = true }
  }, [])
  const zet = useCallback(async function zet(paar: string, terug = false): Promise<void> {
    const pas = (weg: boolean) => setParen((p) => { const n = new Set(p); if (weg) n.add(paar); else n.delete(paar); bewaarLokaal(n); return n })
    pas(!terug)
    try {
      const r = await fetch('/api/admin/invoices/dubbels', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ paar, terug }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error((j as { error?: string }).error || 'Bewaren mislukt')
      if (!terug) toast.success('Onthouden: geen dubbel.', { action: { label: 'Ongedaan maken', onClick: () => { void zet(paar, true) } } })
    } catch (e) {
      pas(terug)
      toast.error(e instanceof Error ? e.message : 'Bewaren mislukt')
    }
  }, [])
  return { paren, zet }
}

/** Klein label in een rij of kaart. */
export function DubbelBadge({ matches }: { matches?: DubbelMatch[] }) {
  if (!matches?.length) return null
  return (
    <span title={`Lijkt een dubbel: ${matches.map((m) => m.uitleg).join(' · ')}`}
      className="ml-1.5 inline-flex items-center gap-0.5 rounded-full border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-900 align-middle">
      <AlertTriangle className="h-3 w-3" />Dubbel?
    </span>
  )
}

/** Link naar het andere item (nieuw tabblad), voor plekken buiten de lijst. */
export const linkNaar = (k: Pick<DubbelKandidaat, 'invoice_id' | 'datum'>): string =>
  k.invoice_id ? `/admin/invoices?factuur=${encodeURIComponent(k.invoice_id)}` : `/admin/invoices?maand=${k.datum.slice(0, 7)}`

export type DubbelRegel = { match: DubbelMatch; ander: Pick<DubbelKandidaat, 'klant' | 'datum' | 'bedrag_excl' | 'titel' | 'omschrijving' | 'invoice_id'> }

/**
 * "Lijkt een dubbel van …" met Bekijken (in dezelfde lijst, of een link in
 * een nieuw tabblad) en Geen dubbel. Nooit een knop die iets weghaalt.
 */
export function DubbelMelding({ regels, onBekijk, onGeenDubbel, metLink }: {
  regels: DubbelRegel[]
  onBekijk?: (id: string) => void
  onGeenDubbel?: (paar: string) => void
  /** Bekijken opent het andere item in een nieuw tabblad. */
  metLink?: boolean
}) {
  if (!regels.length) return null
  return (
    <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 space-y-2 text-sm text-amber-950" role="status">
      {regels.map(({ match, ander }) => (
        <div key={match.met} className="flex items-start gap-2 flex-wrap">
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0 text-amber-700" />
          <div className="min-w-0 flex-1">
            <div><b>Lijkt een dubbel van</b> {ander.klant} · {datumNl(ander.datum)} · <span className="tabular-nums">{euro2(ander.bedrag_excl)}</span></div>
            <div className="text-xs text-amber-900/80 truncate">{match.uitleg}{ander.omschrijving || ander.titel ? ` · ${ander.omschrijving || ander.titel}` : ''}</div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {metLink
              ? <a href={linkNaar(ander)} target="_blank" rel="noreferrer" className="btn-secondary text-xs !py-1"><ExternalLink className="h-3.5 w-3.5" />Bekijken</a>
              : onBekijk && <button type="button" onClick={() => onBekijk(match.met)} className="btn-secondary text-xs !py-1"><Eye className="h-3.5 w-3.5" />Bekijken</button>}
            {onGeenDubbel && <button type="button" onClick={() => onGeenDubbel(match.paar)} className="btn-secondary text-xs !py-1"><X className="h-3.5 w-3.5" />Geen dubbel</button>}
          </div>
        </div>
      ))}
      <p className="text-[11px] text-amber-900/70">Enkel een waarschuwing: er wordt niets verwijderd of samengevoegd.</p>
    </div>
  )
}
