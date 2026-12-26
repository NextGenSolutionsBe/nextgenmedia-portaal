'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Loader2, Wallet, Plus, CheckCircle2, AlertTriangle } from 'lucide-react'
import { GetalInvoer } from '@/components/ui/getal-invoer'
import { formatEuro } from '@/lib/utils'
import type { KostenStatus } from '@/lib/facturen/kosten-winst'

/**
 * Interne kost bij een factuur (24 dec 2026, op vraag): wat het ons kost
 * (onderaannemer, freelancer, materiaal). Elke factuur moet het zeggen: een
 * kost met een bedrag, of uitdrukkelijk "geen interne kost". Pas dan gaat
 * Markeren als gefactureerd (of Peppol) open. Dezelfde gegevens als Kosten en
 * winst (invoice_costs, geen_directe_kosten_bevestigd_op): de kost telt mee in
 * de maand van de factuur in Financiën en Financiële planning.
 */

/** Wat telt als "ingevuld": een kost met bedrag, of bevestigd zonder kost. */
export const kostIngevuld = (s: KostenStatus | null | undefined) => s === 'volledig' || s === 'geen_directe_kosten' || s === 'controle_vereist'

type Ref = { invoice_id: string } | { recurring_id: string; maand: string }

/** "inv:<id>" of "rec:<reeks>:<maand>" → de referentie voor de kosten-API. */
export function refVanMoment(momentId: string): Ref | null {
  if (momentId.startsWith('inv:')) return { invoice_id: momentId.slice(4) }
  const m = /^rec:([0-9a-f-]{36}):(\d{4}-\d{2})$/i.exec(momentId)
  return m ? { recurring_id: m[1], maand: m[2] } : null
}

type Stand = {
  status: KostenStatus
  directeKosten: number
  winst: number
  margePct: number | null
  omzetExcl: number
  kosten: { id: string; omschrijving: string; leverancier: string | null; kostprijs_excl: number | null; status: string }[]
}

export function InterneKostCheck({ momentId, onStatus, klein }: {
  momentId: string
  /** true zodra de interne kost ingevuld is (of uitdrukkelijk geen). */
  onStatus: (ok: boolean) => void
  klein?: boolean
}) {
  const ref = refVanMoment(momentId)
  const [stand, setStand] = useState<Stand | null>(null)
  const [fout, setFout] = useState<string | null>(null)
  const [bezig, setBezig] = useState(false)
  const [open, setOpen] = useState(false)
  const [kost, setKost] = useState({ omschrijving: '', bedrag: null as number | null, leverancier: '' })

  const zet = useCallback((j: { berekend?: Record<string, unknown> | null; kosten?: Stand['kosten'] }) => {
    const b = j.berekend ?? {}
    const s: Stand = {
      status: (b.status as KostenStatus) ?? 'ongecontroleerd', directeKosten: Number(b.directeKosten ?? 0), winst: Number(b.winst ?? 0),
      margePct: b.margePct === null || b.margePct === undefined ? null : Number(b.margePct), omzetExcl: Number(b.omzetExcl ?? 0),
      kosten: (j.kosten ?? []).filter((k) => k.status === 'actief'),
    }
    setStand(s); onStatus(kostIngevuld(s.status))
  }, [onStatus])

  const laad = useCallback(async () => {
    // Enkel facturen en maanden van een reeks hebben een kostenlaag; andere items (opdracht, WAM) blokkeert dit niet.
    if (!ref) { onStatus(true); return }
    setFout(null)
    try {
      const qs = new URLSearchParams(ref as Record<string, string>).toString()
      const r = await fetch(`/api/admin/invoices/kosten?${qs}`, { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'Laden mislukt')
      zet(j)
    } catch (e) { setFout(e instanceof Error ? e.message : 'Laden mislukt'); onStatus(false) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [momentId])
  useEffect(() => { setStand(null); if (ref) onStatus(false); void laad() }, [laad]) // eslint-disable-line react-hooks/exhaustive-deps

  const post = async (body: Record<string, unknown>, melding: string) => {
    if (!ref) return false
    setBezig(true)
    try {
      const r = await fetch('/api/admin/invoices/kosten', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...ref, ...body }) })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'Mislukt')
      if (j.berekend) zet(j); else void laad()
      toast.success(melding); return true
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt'); return false } finally { setBezig(false) }
  }

  const voegToe = async () => {
    if (!kost.omschrijving.trim()) { toast.error('Waarvoor is de kost? Bv. videograaf, montage, drukwerk.'); return }
    if (kost.bedrag === null || !(kost.bedrag > 0)) { toast.error('Vul het bedrag excl. btw in.'); return }
    const ok = await post({ action: 'kost_toevoegen', omschrijving: kost.omschrijving.trim(), kostprijs_excl: kost.bedrag, leverancier: kost.leverancier.trim() || null }, 'Interne kost toegevoegd.')
    if (ok) { setKost({ omschrijving: '', bedrag: null, leverancier: '' }); setOpen(false) }
  }

  const INP = 'w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/15'
  const tekst = klein ? 'text-xs' : 'text-sm'

  if (!ref) return null
  if (fout) return <div className={`rounded-lg border border-red-200 bg-red-50 text-red-800 px-3 py-2 ${tekst}`}>Interne kost: {fout} <button type="button" onClick={() => void laad()} className="underline">Opnieuw</button></div>
  if (!stand) return <div className={`rounded-lg border border-gray-200 bg-white px-3 py-2 text-gray-500 ${tekst} inline-flex items-center gap-2`}><Loader2 className="h-3.5 w-3.5 animate-spin" />Interne kost laden…</div>

  const ok = kostIngevuld(stand.status)
  const formulier = (
    <div className="grid sm:grid-cols-[1.4fr_0.8fr_1fr_auto] gap-2 items-end mt-2">
      <div><label className="block text-[11px] text-gray-600 mb-0.5">Waarvoor</label><input className={INP} value={kost.omschrijving} placeholder="bv. videograaf en montage" onChange={(e) => setKost({ ...kost, omschrijving: e.target.value })} /></div>
      <div><label className="block text-[11px] text-gray-600 mb-0.5">Bedrag excl. btw</label><GetalInvoer className={INP} waarde={kost.bedrag} min={0} onWaarde={(n) => setKost({ ...kost, bedrag: n })} /></div>
      <div><label className="block text-[11px] text-gray-600 mb-0.5">Leverancier <span className="text-gray-400">optioneel</span></label><input className={INP} value={kost.leverancier} onChange={(e) => setKost({ ...kost, leverancier: e.target.value })} /></div>
      <button type="button" disabled={bezig} onClick={() => void voegToe()} className="btn-primary text-sm">{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}Toevoegen</button>
    </div>
  )

  if (ok) {
    return (
      <div className={`rounded-lg border border-green-200 bg-green-50 text-green-900 px-3 py-2 ${tekst}`}>
        <div className="flex items-start gap-2 flex-wrap">
          <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            {stand.status === 'geen_directe_kosten'
              ? <><b>Geen interne kost.</b> Alles van deze factuur is winst.</>
              : <><b>Interne kost {formatEuro(stand.directeKosten)}</b> · winst {formatEuro(stand.winst)}{stand.margePct !== null ? ` (${Math.round(stand.margePct * 100)}%)` : ''}
                <span className="block text-[11px] text-green-800/80">{stand.kosten.map((k) => `${k.omschrijving}${k.leverancier ? ` (${k.leverancier})` : ''}: ${k.kostprijs_excl === null ? 'bedrag ontbreekt' : formatEuro(k.kostprijs_excl)}`).join(' · ')}</span></>}
          </div>
          <button type="button" onClick={() => setOpen((x) => !x)} className="shrink-0 rounded-full bg-white border border-green-200 px-2.5 py-1 text-xs font-medium hover:border-green-400">{stand.status === 'geen_directe_kosten' ? 'Toch een kost' : 'Nog een kost'}</button>
          {stand.status === 'geen_directe_kosten' && <button type="button" disabled={bezig} onClick={() => void post({ action: 'geen_directe_kosten', bevestigd: false }, 'Teruggezet: vul de interne kost in.')} className="shrink-0 text-xs underline">Ongedaan maken</button>}
        </div>
        {open && formulier}
      </div>
    )
  }

  return (
    <div className={`rounded-lg border-2 border-amber-400 bg-amber-50 text-amber-950 px-3 py-2.5 ${tekst}`}>
      <div className="flex items-start gap-2">
        <Wallet className="h-4 w-4 shrink-0 mt-0.5" />
        <div className="flex-1 min-w-0">
          <b>Interne kost?</b> Wat kost deze factuur ons: onderaannemer, freelancer, materiaal, advertentiebudget? Vul ze in, of zeg dat er geen is. Zonder dat gaat Markeren als gefactureerd niet.
          {stand.status === 'voorlopig' && <span className="flex items-center gap-1 mt-1 text-amber-900"><AlertTriangle className="h-3.5 w-3.5" />Er staat een kost zonder bedrag. Vul het bedrag in via Kosten en winst.</span>}
        </div>
      </div>
      {formulier}
      {stand.status !== 'voorlopig' && (
        <div className="mt-2 flex items-center gap-2 flex-wrap">
          <span className="text-[11px] text-amber-900/80">of</span>
          <button type="button" disabled={bezig} onClick={() => void post({ action: 'geen_directe_kosten', bevestigd: true }, 'Bevestigd: geen interne kost.')} className="rounded-full bg-white border border-amber-300 px-3 py-1 text-xs font-semibold hover:border-amber-500">Geen interne kost</button>
        </div>
      )}
    </div>
  )
}
