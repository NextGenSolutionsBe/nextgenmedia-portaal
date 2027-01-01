'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { FileMinus2, Loader2 } from 'lucide-react'
import { NaarBody } from '@/components/admin/naar-body'
import { GetalInvoer } from '@/components/ui/getal-invoer'
import { LaadFout } from '@/components/ui/laad-fout'
import { INP } from '@/app/admin/instellingen/ui'
import { datumNl, euro2 } from '@/lib/facturatie/planner-model'
import type { CreditStand } from '@/lib/facturen/creditnota-server'

/**
 * Creditnota bij een verstuurde factuur (2 jan 2027): een fout op een factuur die de klant al heeft, zet je
 * enkel recht met een creditnota. Hier kies je wat en waarom; ze komt bij Te factureren en vertrekt daar
 * zoals elke factuur (pdf, Peppol of mail). De factuur zelf verandert niet.
 */
export function CreditnotaBlok({ itemId, onGemaakt, onOpen }: { itemId: string; onGemaakt: (id: string) => void; onOpen?: (id: string) => void }) {
  const [stand, setStand] = useState<CreditStand | null>(null)
  const [fout, setFout] = useState(false)
  const [open, setOpen] = useState(false)
  const laad = useCallback(async () => {
    setFout(false)
    try {
      const r = await fetch(`/api/admin/invoices/creditnota?id=${encodeURIComponent(itemId)}`, { cache: 'no-store' })
      if (!r.ok) throw new Error()
      setStand(await r.json())
    } catch { setFout(true) }
  }, [itemId])
  useEffect(() => { void laad() }, [laad])

  if (fout) return <LaadFout klein opnieuw={laad} tekst="De creditnota's van deze factuur konden even niet geladen worden." />
  if (!stand) return null
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-3 space-y-2 text-sm">
      {stand.eerder.length > 0 && (
        <ul className="space-y-1">
          {stand.eerder.map((c) => (
            <li key={c.id} className="flex items-baseline justify-between gap-3">
              <span className="min-w-0">
                {onOpen ? <button type="button" onClick={() => onOpen(c.id)} className="font-medium underline underline-offset-2">Creditnota {c.nummer ?? '(nog geen nummer)'}</button> : <b className="font-medium">Creditnota {c.nummer ?? '(nog geen nummer)'}</b>}
                <span className="text-xs text-gray-500"> · {c.verstuurd ? datumNl(c.datum) : 'nog te versturen'}{c.reden ? ` · ${c.reden}` : ''}</span>
              </span>
              <span className="tabular-nums shrink-0">−{euro2(c.bedrag_excl)}</span>
            </li>
          ))}
        </ul>
      )}
      {stand.reden
        ? <p className="text-xs text-gray-500">{stand.reden}</p>
        : <button type="button" onClick={() => setOpen(true)} className="btn-secondary text-sm" title="Een fout op een factuur die de klant al heeft, zet je recht met een creditnota"><FileMinus2 className="h-4 w-4" />Creditnota maken</button>}
      {open && <CreditnotaVenster itemId={itemId} stand={stand} onSluit={() => setOpen(false)} onKlaar={(id) => { setOpen(false); void laad(); onGemaakt(id) }} />}
    </div>
  )
}

function CreditnotaVenster({ itemId, stand, onSluit, onKlaar }: { itemId: string; stand: CreditStand; onSluit: () => void; onKlaar: (id: string) => void }) {
  const eerste = stand.eerder.length === 0
  const [bedragen, setBedragen] = useState<number[]>(stand.regels.map((r) => (eerste ? r.excl : 0)))
  const [reden, setReden] = useState('')
  const [bezig, setBezig] = useState(false)
  const totaal = bedragen.reduce((t, n) => t + Math.round(n * 100), 0) / 100
  const teVeel = totaal > stand.rest_excl + 0.001
  const zet = (i: number, n: number) => setBedragen((l) => l.map((x, j) => (j === i ? n : x)))

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !bezig) onSluit() }
    window.addEventListener('keydown', esc); return () => window.removeEventListener('keydown', esc)
  }, [bezig, onSluit])

  const maak = async () => {
    setBezig(true)
    try {
      const r = await fetch('/api/admin/invoices/creditnota', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: itemId, bedragen, reden: reden.trim() }) })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'De creditnota kon niet gemaakt worden')
      toast.success('Creditnota gemaakt. Ze staat bij Te factureren: kijk ze na en verstuur ze.')
      onKlaar(j.id)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'De creditnota kon niet gemaakt worden') } finally { setBezig(false) }
  }

  return (
    <NaarBody>
      <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/40" role="dialog" aria-modal="true" aria-labelledby="credit-titel">
        <div className="bg-white rounded-t-2xl sm:rounded-2xl shadow-xl w-full max-w-lg max-h-[92vh] overflow-y-auto p-5 space-y-4">
          <div>
            <h4 id="credit-titel" className="font-semibold text-gray-900">Creditnota op factuur {stand.nummer}</h4>
            <p className="text-xs text-gray-500 mt-0.5">Van {datumNl(stand.datum)}{eerste ? '' : ` · nog te crediteren: ${euro2(stand.rest_excl)}`}</p>
          </div>
          <div className="space-y-2">
            {stand.regels.map((r, i) => (
              <div key={i} className={`flex items-center gap-3 rounded-xl border p-3 ${bedragen[i] > 0 ? 'border-gray-300' : 'border-gray-200 opacity-70'}`}>
                <input type="checkbox" className="h-4 w-4 shrink-0" checked={bedragen[i] > 0} onChange={(e) => zet(i, e.target.checked ? r.excl : 0)} aria-label={`${r.naam} crediteren`} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium truncate">{r.naam}</div>
                  <div className="text-[11px] text-gray-500">op de factuur {euro2(r.excl)} · btw {r.btw_pct}%</div>
                </div>
                <GetalInvoer className={`${INP} !w-28 text-right tabular-nums shrink-0`} waarde={bedragen[i]} min={0} max={r.excl} onWaarde={(n) => zet(i, n)} aria-label={`Bedrag excl. btw voor ${r.naam}`} />
              </div>
            ))}
          </div>
          <div>
            <label htmlFor="credit-reden" className="block text-xs font-medium text-gray-700 mb-1">Waarom? Dit staat ook op de creditnota.</label>
            <input id="credit-reden" className={INP} value={reden} maxLength={300} onChange={(e) => setReden(e.target.value)} placeholder="bv. Verkeerd btw-tarief" />
          </div>
          <div className="flex items-center justify-between gap-3 flex-wrap border-t border-gray-100 pt-4">
            <div className="text-sm">Creditnota van <b className="tabular-nums">{euro2(totaal)}</b> excl. btw{teVeel && <span className="block text-xs text-red-700">Meer dan er nog te crediteren is.</span>}</div>
            <div className="flex gap-2 ml-auto">
              <button type="button" onClick={onSluit} disabled={bezig} className="btn-secondary text-sm">Annuleren</button>
              <button type="button" onClick={maak} disabled={bezig || totaal <= 0 || teVeel || reden.trim().length < 3} className="btn-primary text-sm">{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileMinus2 className="h-4 w-4" />}<span>Creditnota maken</span></button>
            </div>
          </div>
        </div>
      </div>
    </NaarBody>
  )
}
