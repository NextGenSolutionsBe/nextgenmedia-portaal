'use client'

import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Layers, Loader2, X } from 'lucide-react'
import { RolCijfer } from '@/components/ui/rol-cijfer'
import { NaarBody } from '@/components/admin/naar-body'
import { INP } from '@/app/admin/instellingen/ui'
import { datumNl, euro2, type Moment } from '@/lib/facturatie/planner-model'
import { kiesHoofd, samenvoegTitel, waaromNietSamen } from '@/lib/facturen/bundel'

/**
 * Samenvoegen vanuit de lijst Te factureren: de aangevinkte facturen van één
 * klant komen op één factuur (ook van verschillende contracten). Elke regel
 * blijft bij zijn eigen contract, de andere facturen blijven bestaan met een
 * verwijzing, terug apart kan in de factuur zelf. Niets wordt verwijderd.
 */

const alsFactuur = (m: Moment) => ({ client_id: m.client_id, bedrijf: m.bedrijf ?? null, contract_id: m.contract_id, invoice_date: m.datum })

/** Balk onderaan zolang er iets aangevinkt is. */
export function SamenvoegBalk({ gekozen, vanKlant, onAlleVanKlant, onWis, onSamenvoegen }: {
  gekozen: Moment[]
  /** Andere facturen in deze lijst van dezelfde klant die nog niet aangevinkt zijn. */
  vanKlant: Moment[]
  onAlleVanKlant: () => void
  onWis: () => void
  onSamenvoegen: () => void
}) {
  if (!gekozen.length) return null
  const reden = gekozen.length < 2 ? null : waaromNietSamen(gekozen.map(alsFactuur))
  const totaal = gekozen.reduce((n, m) => n + m.bedrag_excl, 0)
  const klant = gekozen[0].klant
  return (
    <NaarBody>
      <div className="fixed inset-x-0 bottom-3 z-[60] flex justify-center px-3 pointer-events-none">
        <div role="region" aria-label="Facturen samenvoegen" className="m-op pointer-events-auto w-full max-w-3xl rounded-2xl bg-gray-900 text-white shadow-2xl px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
          <div className="min-w-0 flex-1 flex items-start gap-2.5">
            <Layers className="h-4 w-4 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-sm font-semibold"><RolCijfer tekst={String(gekozen.length)} /> {gekozen.length === 1 ? 'factuur' : 'facturen'} aangeduid · <span className="whitespace-nowrap"><RolCijfer tekst={euro2(totaal)} /> excl. btw</span></div>
              <div className="text-[11px] text-white/75">
                {reden ?? (gekozen.length < 2 ? `Duid nog een factuur van ${klant} aan om samen te voegen.` : `Wordt één factuur voor ${klant}.`)}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap justify-end">
            {vanKlant.length > 0 && !reden && (
              <button type="button" onClick={onAlleVanKlant} className="rounded-full border border-white/30 px-3 py-1.5 text-xs font-medium hover:bg-white/10">
                Ook de andere {vanKlant.length} aanduiden
              </button>
            )}
            <button type="button" onClick={onWis} className="rounded-full border border-white/30 px-3 py-1.5 text-xs font-medium hover:bg-white/10">Wissen</button>
            <button type="button" disabled={gekozen.length < 2 || !!reden} onClick={onSamenvoegen}
              className="rounded-full bg-white text-gray-900 px-4 py-1.5 text-sm font-semibold disabled:opacity-40 inline-flex items-center gap-1.5">
              <Layers className="h-4 w-4" />Samenvoegen
            </button>
          </div>
        </div>
      </div>
    </NaarBody>
  )
}

/** Bevestigen: wat er samenkomt, op welke factuur, met welke titel. */
export function SamenvoegVenster({ gekozen, onSluit, onKlaar }: {
  gekozen: Moment[]
  onSluit: () => void
  onKlaar: (hoofdInvoiceId: string) => void
}) {
  const hoofd = useMemo(() => {
    const h = kiesHoofd(gekozen.map((m) => ({ ...alsFactuur(m), m })))
    return h?.m ?? gekozen[0]
  }, [gekozen])
  const contracten = useMemo(() => [...new Map(gekozen.filter((m) => m.contract_id).map((m) => [m.contract_id!, m.contract_titel ?? 'Contract'])).values()], [gekozen])
  const [titel, setTitel] = useState(() => samenvoegTitel(gekozen.map((m) => (m.contract_id ? m.contract_titel ?? m.contract_id : null)), { invoice_date: hoofd.datum, description: hoofd.omschrijving }))
  const [bezig, setBezig] = useState(false)
  const totaal = gekozen.reduce((n, m) => n + m.bedrag_excl, 0)

  const voegSamen = async () => {
    setBezig(true)
    try {
      const r = await fetch('/api/admin/invoices/bundel', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actie: 'samenvoegen', ids: gekozen.map((m) => m.invoice_id), titel }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error((j as { error?: string }).error || 'Samenvoegen mislukt')
      const u = j as { hoofd: string; totaal: number; facturen: number }
      toast.success(`${u.facturen} facturen staan nu op één factuur: ${euro2(u.totaal)} excl. btw.`)
      onKlaar(u.hoofd)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Samenvoegen mislukt') } finally { setBezig(false) }
  }

  return (
    <NaarBody>
      <div className="fixed inset-0 z-[70] bg-black/30 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onSluit}>
        <div role="dialog" aria-modal="true" aria-label="Facturen samenvoegen" onClick={(e) => e.stopPropagation()}
          className="w-full sm:max-w-xl max-h-[92dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-white shadow-xl">
          <div className="sticky top-0 z-10 bg-white/95 backdrop-blur px-4 sm:px-5 pt-4 pb-3 border-b border-gray-100 flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="font-semibold text-gray-900 flex items-center gap-2"><Layers className="h-4 w-4" />Samenvoegen tot één factuur</p>
              <p className="text-xs text-gray-500 truncate">{hoofd.klant} · {gekozen.length} facturen · {euro2(totaal)} excl. btw</p>
            </div>
            <button type="button" onClick={onSluit} aria-label="Sluiten" className="h-8 w-8 rounded-lg flex items-center justify-center text-gray-500 hover:bg-gray-100"><X className="h-4 w-4" /></button>
          </div>
          <div className="px-4 sm:px-5 py-4 space-y-4">
            <ul className="rounded-xl border border-gray-200 divide-y divide-gray-100">
              {gekozen.map((m) => (
                <li key={m.id} className="px-3 py-2 flex items-start gap-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="truncate">{m.omschrijving ?? m.project ?? 'Factuur'}</div>
                    <div className="text-[11px] text-gray-500 truncate">{m.contract_id ? `Contract: ${m.contract_titel ?? 'zonder titel'}` : 'Zonder contract'} · {datumNl(m.datum)}{m.id === hoofd.id ? ' · hierop komt de rest' : ''}</div>
                  </div>
                  <span className="tabular-nums shrink-0 font-medium">{euro2(m.bedrag_excl)}</span>
                </li>
              ))}
              <li className="px-3 py-2 flex items-center justify-between text-sm font-semibold bg-gray-50"><span>Samen</span><span className="tabular-nums">{euro2(totaal)}</span></li>
            </ul>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Titel van de factuur</label>
              <input className={INP} value={titel} onChange={(e) => setTitel(e.target.value)} />
            </div>
            <p className="text-xs text-gray-600">
              Alle artikelen komen op de factuur van {datumNl(hoofd.datum)}.
              {contracten.length > 1 ? ` Elk artikel blijft bij zijn eigen contract (${contracten.length} contracten), dus elk contract toont juist wat gefactureerd is.` : ' Het contract toont juist wat gefactureerd is.'}
              {' '}De andere facturen blijven bestaan met een verwijzing naar deze factuur; er wordt niets verwijderd. Terug apart kan in de factuur zelf, zolang ze bij Te factureren staat.
            </p>
          </div>
          <div className="sticky bottom-0 bg-white border-t border-gray-100 px-4 sm:px-5 py-3 flex gap-2 justify-end">
            <button type="button" onClick={onSluit} className="btn-secondary text-sm">Annuleren</button>
            <button type="button" disabled={bezig || !titel.trim()} onClick={voegSamen} className="btn-primary text-sm">
              {bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Layers className="h-4 w-4" />}Samenvoegen ({gekozen.length})
            </button>
          </div>
        </div>
      </div>
    </NaarBody>
  )
}
