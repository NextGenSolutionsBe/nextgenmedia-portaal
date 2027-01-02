'use client'

import { zekerWeten } from '@/lib/bevestig'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Layers, Loader2, Undo2, ExternalLink } from 'lucide-react'
import { INP } from '@/app/admin/instellingen/ui'
import { datumNl, euro2 } from '@/lib/facturatie/planner-model'
import type { BundelStand } from '@/lib/facturen/bundel-server'

/**
 * Bundelen in het itemdetail: andere facturen van dezelfde klant (zelfde
 * bedrijf, ook van een ander contract) samen op deze factuur zetten, of terug
 * apart. Elke regel houdt zijn contract. Toont ook in welke factuur een
 * gebundelde factuur nu zit. Niets wordt verwijderd.
 */
export function Bundelen({ invoiceId, klant, onGewijzigd, onOpen }: {
  invoiceId: string
  klant: string
  onGewijzigd: () => void
  /** Een ander item openen (sleutel inv:…). */
  onOpen?: (momentId: string) => void
}) {
  const [stand, setStand] = useState<BundelStand | null>(null)
  const [open, setOpen] = useState(false)
  const [mee, setMee] = useState<Set<string>>(new Set())
  const [titel, setTitel] = useState('')
  const [bezig, setBezig] = useState(false)

  const laad = useCallback(async () => {
    try {
      const r = await fetch(`/api/admin/invoices/bundel?id=${invoiceId}`, { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok) return
      const s = j as BundelStand
      setStand(s); setTitel(s.titel); setMee(new Set(s.kandidaten.filter((k) => k.mee).map((k) => k.id)))
    } catch { /* zonder bundelstand werkt al de rest gewoon */ }
  }, [invoiceId])
  useEffect(() => { void laad() }, [laad])

  const som = useMemo(() => (stand?.kandidaten ?? []).filter((k) => mee.has(k.id)).reduce((n, k) => n + k.bedrag_excl, 0), [stand, mee])

  const bundel = async () => {
    if (!mee.size) { toast.error('Vink minstens één factuur aan.'); return }
    setBezig(true)
    try {
      const r = await fetch('/api/admin/invoices/bundel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hoofd: invoiceId, andere: [...mee], titel }) })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'Bundelen mislukt')
      toast.success(`Samen op één factuur: ${euro2(j.totaal)} excl. btw.`)
      setOpen(false); onGewijzigd(); await laad()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Bundelen mislukt') } finally { setBezig(false) }
  }
  const ontbundel = async () => {
    if (!(await zekerWeten('De andere facturen terug apart zetten? Ze krijgen hun vorige status terug en hun regels gaan van deze factuur. Wat je aan die regels op deze factuur aanpaste, gaat verloren.'))) return
    setBezig(true)
    try {
      const r = await fetch('/api/admin/invoices/bundel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actie: 'ontbundel', hoofd: invoiceId }) })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'Terug apart zetten mislukt')
      toast.success(`${j.facturen} factuur/facturen staan terug apart.`)
      onGewijzigd(); await laad()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Terug apart zetten mislukt') } finally { setBezig(false) }
  }

  if (!stand) return null

  if (stand.in) {
    return (
      <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-950 flex items-start justify-between gap-3 flex-wrap">
        <span className="inline-flex items-start gap-2"><Layers className="h-4 w-4 shrink-0 mt-0.5" />Deze factuur zit nu in een andere factuur van {klant}: <b>{stand.in.titel}</b> ({datumNl(stand.in.datum)}). Ze telt hier niet meer mee.</span>
        {onOpen && <button type="button" onClick={() => onOpen(`inv:${stand.in!.id}`)} className="btn-secondary text-xs"><ExternalLink className="h-3.5 w-3.5" />Die factuur openen</button>}
      </div>
    )
  }

  return (
    <>
      {stand.gebundeld.length > 0 && (
        <div className="rounded-xl border border-gray-200 bg-white p-3 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-sm font-medium text-gray-900 inline-flex items-center gap-2"><Layers className="h-4 w-4" />Samen op deze factuur ({stand.gebundeld.length + 1})</span>
            {stand.kan && <button type="button" disabled={bezig} onClick={ontbundel} className="btn-secondary text-xs"><Undo2 className="h-3.5 w-3.5" />Terug apart</button>}
          </div>
          <ul className="text-xs text-gray-600 space-y-0.5">
            {stand.gebundeld.map((g) => <li key={g.id} className="flex justify-between gap-2"><span className="truncate">{g.titel} · {datumNl(g.datum)}</span><span className="tabular-nums shrink-0">{euro2(g.bedrag_excl)}</span></li>)}
          </ul>
        </div>
      )}

      {stand.kan && stand.kandidaten.length > 0 && (
        <div className="rounded-xl border border-gray-200 bg-white p-3 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-sm text-gray-800 inline-flex items-center gap-2"><Layers className="h-4 w-4" />Nog {stand.kandidaten.length} {stand.kandidaten.length === 1 ? 'factuur' : 'facturen'} voor {klant} {stand.kandidaten.length === 1 ? 'kan' : 'kunnen'} hierbij</span>
            {!open && <button type="button" onClick={() => setOpen(true)} className="btn-secondary text-xs">Samen op één factuur</button>}
          </div>
          {open && (
            <>
              <ul className="rounded-lg border border-gray-100 divide-y divide-gray-100">
                {stand.kandidaten.map((k) => (
                  <li key={k.id}>
                    <label className="flex items-center gap-2 px-2.5 py-2 text-sm cursor-pointer hover:bg-gray-50">
                      <input type="checkbox" checked={mee.has(k.id)} onChange={(e) => setMee((s) => { const n = new Set(s); if (e.target.checked) n.add(k.id); else n.delete(k.id); return n })} />
                      <span className="flex-1 min-w-0 truncate">{k.titel}{k.contract && <span className="block text-[11px] text-gray-500 truncate">Contract: {k.contract}</span>}</span>
                      <span className="text-xs text-gray-500 shrink-0">{datumNl(k.datum)}</span>
                      <span className="text-xs tabular-nums shrink-0 w-24 text-right">{euro2(k.bedrag_excl)}</span>
                    </label>
                  </li>
                ))}
              </ul>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">Titel van de factuur</label>
                <input className={INP} value={titel} onChange={(e) => setTitel(e.target.value)} placeholder="bv. Nieuwe website" />
              </div>
              <p className="text-[11px] text-gray-500">De regels van de aangevinkte facturen komen op deze factuur (+ {euro2(som)} excl. btw). Elke regel blijft bij zijn eigen contract, dus elk contract toont juist wat gefactureerd is. Die facturen zelf gaan op geannuleerd met een verwijzing hierheen; er wordt niets verwijderd. Terug apart kan zolang deze factuur bij Te factureren staat.</p>
              <div className="flex gap-2 justify-end">
                <button type="button" onClick={() => setOpen(false)} className="btn-secondary text-sm">Annuleren</button>
                <button type="button" disabled={bezig || !mee.size} onClick={bundel} className="btn-primary text-sm">{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Layers className="h-4 w-4" />}Samen op één factuur ({mee.size + 1})</button>
              </div>
            </>
          )}
          {stand.anders > 0 && <p className="text-[11px] text-gray-500">{stand.anders} andere open {stand.anders === 1 ? 'factuur hoort' : 'facturen horen'} bij een ander bedrijf of aan geen contract en {stand.anders === 1 ? 'kan' : 'kunnen'} er niet bij.</p>}
        </div>
      )}
    </>
  )
}
