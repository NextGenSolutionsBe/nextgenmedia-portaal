'use client'

import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Bookmark, Check, Plus, X } from 'lucide-react'
import { DIENST_LABELS } from '@/lib/omzet/diensten'
import { GetalInvoer } from '@/components/ui/getal-invoer'
import { INP } from '@/app/admin/instellingen/ui'
import { formatEuro } from '@/lib/utils'
import { NaarBody } from '@/components/admin/naar-body'
import { berekenRegel, EENHEDEN, EENHEID_LABEL, nieuweRegel, type FactuurRegel } from '@/lib/facturen/regels'

export type OpgeslagenArtikel = { id: string; naam: string; beschrijving: string | null; eenheid: string; prijs_excl: number | null; btw_pct: number; soort: 'dienst' | 'doorgerekende_kost' }

const lbl = 'block text-xs font-medium text-gray-700 mb-1'
const tweeDec = (n: number) => Math.round(n * 100) / 100

/**
 * Eén artikel op de factuur toevoegen of aanpassen, in een venster (zoals in
 * Kyte): naam (met de opgeslagen artikelen als voorstel), beschrijving, aantal,
 * eenheid, prijs excl. of incl. btw, btw, korting, en of het binnen de
 * contractwaarde valt. "Opslaan als verkoopartikel" bewaart het voor later.
 */
export function ArtikelVenster({ regel, start, btw, artikelen, onArtikel, onBewaar, onSluit }: {
  /** null = een nieuw artikel. */
  regel: FactuurRegel | null
  /** Een nieuw artikel dat al ingevuld is (bv. uit een opgeslagen artikel). */
  start?: Partial<FactuurRegel>
  btw: number
  artikelen: OpgeslagenArtikel[]
  /** Na "Opslaan als verkoopartikel". */
  onArtikel: (a: OpgeslagenArtikel) => void
  onBewaar: (r: FactuurRegel) => void
  onSluit: () => void
}) {
  const [r, setR] = useState<FactuurRegel>(() => regel ?? nieuweRegel(start ?? {}, btw))
  const [opslaan, setOpslaan] = useState(false)
  const [voorstel, setVoorstel] = useState(false)
  const [euroKorting, setEuroKorting] = useState<boolean>((regel?.korting_eur ?? 0) > 0)
  const [bezig, setBezig] = useState(false)
  const zet = (d: Partial<FactuurRegel>) => setR((x) => ({ ...x, ...d }))
  const b = berekenRegel(r)
  const vrijeEenheid = !(EENHEDEN as readonly string[]).includes(r.eenheid)
  const prijsIncl = tweeDec(r.prijs_excl * (1 + (Number(r.btw_pct) || 0) / 100))

  const zoek = r.artikel.trim().toLowerCase()
  const lijst = useMemo(() => artikelen.filter((a) => !zoek || a.naam.toLowerCase().includes(zoek)).slice(0, 8), [artikelen, zoek])
  const kies = (a: OpgeslagenArtikel) => {
    zet({ artikel: a.naam, omschrijving: a.beschrijving ?? r.omschrijving, eenheid: a.eenheid, prijs_excl: a.prijs_excl ?? r.prijs_excl, btw_pct: a.btw_pct, is_extra: a.soort === 'doorgerekende_kost', classificatie: a.soort === 'doorgerekende_kost' ? 'doorgerekende_kost' : 'dienst' })
    setVoorstel(false)
  }

  const bewaar = async () => {
    if (!r.artikel.trim() && !r.omschrijving.trim()) { toast.error('Geef het artikel een naam.'); return }
    if (!(r.aantal > 0)) { toast.error('Het aantal moet groter dan 0 zijn.'); return }
    const regelKlaar = { ...r, artikel: r.artikel.trim() || r.omschrijving.trim().slice(0, 80) }
    if (opslaan) {
      setBezig(true)
      try {
        const res = await fetch('/api/admin/invoices/artikelen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ naam: regelKlaar.artikel, beschrijving: regelKlaar.omschrijving || null, eenheid: regelKlaar.eenheid, prijs_excl: regelKlaar.prijs_excl || null, btw_pct: regelKlaar.btw_pct, soort: regelKlaar.is_extra ? 'doorgerekende_kost' : 'dienst' }) })
        const j = await res.json(); if (!res.ok) throw new Error(j.error)
        onArtikel(j.artikel); toast.success(`“${regelKlaar.artikel}” bewaard als verkoopartikel.`)
      } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren als verkoopartikel mislukt'); setBezig(false); return }
      setBezig(false)
    }
    onBewaar(regelKlaar)
  }

  return (
    <NaarBody>
      <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center sm:p-4 bg-black/30" role="dialog" aria-modal="true" aria-label={regel ? 'Artikel aanpassen' : 'Artikel toevoegen'}
        onKeyDown={(e) => { if (e.key === 'Escape') onSluit() }}>
        <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl shadow-xl max-h-[92vh] flex flex-col">
          <div className="flex items-center justify-between gap-2 px-5 pt-4 pb-2">
            <h4 className="font-semibold text-gray-900">{regel ? 'Artikel aanpassen' : 'Artikel toevoegen'}</h4>
            <button type="button" onClick={onSluit} className="h-8 w-8 rounded-lg hover:bg-gray-100 flex items-center justify-center" aria-label="Sluiten"><X className="h-4 w-4" /></button>
          </div>
          <div className="px-5 pb-4 space-y-3 overflow-y-auto">
            <div className="relative">
              <label className={lbl}>Naam van het artikel</label>
              <input className={INP} value={r.artikel} autoFocus={!regel} onChange={(e) => { zet({ artikel: e.target.value }); setVoorstel(true) }} onFocus={() => setVoorstel(true)}
                onBlur={() => setTimeout(() => setVoorstel(false), 150)} placeholder="bv. Shoot" />
              {voorstel && lijst.length > 0 && (
                <div className="absolute z-10 mt-1 w-full rounded-xl border border-gray-200 bg-white shadow-lg p-1 max-h-60 overflow-y-auto">
                  <div className="px-2 pt-1 pb-0.5 text-[11px] text-gray-400 inline-flex items-center gap-1"><Bookmark className="h-3 w-3" />Opgeslagen artikelen</div>
                  {lijst.map((a) => (
                    <button key={a.id} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => kies(a)} className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-gray-50 text-sm flex items-center justify-between gap-2">
                      <span className="truncate">{a.naam}</span><span className="text-xs text-gray-500 shrink-0">{a.prijs_excl ? `${formatEuro(a.prijs_excl)}/${EENHEID_LABEL[a.eenheid]?.een ?? a.eenheid}` : 'prijs invullen'}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div><label className={lbl}>Beschrijving <span className="text-gray-400 font-normal">— zo staat ze op de factuur</span></label>
              <textarea rows={3} className={INP} value={r.omschrijving} onChange={(e) => zet({ omschrijving: e.target.value })} placeholder="bv. Productshoot op locatie, 4 uur, inclusief nabewerking" /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className={lbl}>Aantal</label><GetalInvoer className={INP} waarde={r.aantal} min={0} onWaarde={(n) => zet({ aantal: n ?? 0 })} /></div>
              <div>
                <label className={lbl}>Eenheid</label>
                <select className={INP} value={vrijeEenheid ? '__vrij' : r.eenheid} onChange={(e) => zet({ eenheid: e.target.value === '__vrij' ? '' : e.target.value })}>
                  {EENHEDEN.map((u) => <option key={u} value={u}>{EENHEID_LABEL[u]?.meer ?? u}</option>)}
                  <option value="__vrij">Andere…</option>
                </select>
                {vrijeEenheid && <input className={`${INP} mt-1`} value={r.eenheid} onChange={(e) => zet({ eenheid: e.target.value.slice(0, 20) })} placeholder="bv. pagina" />}
              </div>
              <div><label className={lbl}>Prijs per eenheid excl. btw</label><GetalInvoer className={INP} waarde={r.prijs_excl} min={0} onWaarde={(n) => zet({ prijs_excl: n ?? 0 })} /></div>
              <div><label className={lbl}>Prijs per eenheid incl. btw</label><GetalInvoer className={INP} waarde={prijsIncl} min={0} onWaarde={(n) => zet({ prijs_excl: tweeDec((n ?? 0) / (1 + (Number(r.btw_pct) || 0) / 100)) })} /></div>
              <div><label className={lbl}>Btw %</label><GetalInvoer className={INP} waarde={r.btw_pct} leeg={btw} min={0} max={100} onWaarde={(n) => zet({ btw_pct: n ?? btw })} /></div>
              <div>
                <label className={lbl}>Korting <span className="text-gray-400 font-normal">— optioneel</span></label>
                <div className="flex">
                  <GetalInvoer className={`${INP} rounded-r-none`} waarde={euroKorting ? (r.korting_eur ?? 0) : r.korting_pct} min={0} max={euroKorting ? undefined : 100}
                    onWaarde={(n) => zet(euroKorting ? { korting_eur: n ?? 0, korting_pct: 0 } : { korting_pct: n ?? 0, korting_eur: 0 })} />
                  <button type="button" onClick={() => { setEuroKorting((x) => !x); zet({ korting_pct: 0, korting_eur: 0 }) }} className="px-2 border border-l-0 border-gray-200 rounded-r-lg text-xs font-medium bg-gray-50 hover:bg-gray-100" title="Wisselen tussen euro en procent">{euroKorting ? '€' : '%'}</button>
                </div>
              </div>
            </div>
            <div>
              <div className={lbl}>Soort</div>
              <div className="inline-flex rounded-lg border border-gray-200 overflow-hidden text-xs font-medium" role="group" aria-label="Soort artikel">
                {[false, true].map((x) => (
                  <button key={String(x)} type="button" aria-pressed={r.is_extra === x} onClick={() => zet({ is_extra: x, classificatie: x ? 'doorgerekende_kost' : 'dienst' })}
                    className={`px-3 py-1.5 border-l first:border-l-0 border-gray-200 ${r.is_extra === x ? 'bg-black text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}>{x ? 'Extra kosten / meerwerk' : 'Binnen contractwaarde'}</button>
                ))}
              </div>
            </div>
            {!r.is_extra && (
              <div><label className={lbl}>Dienst <span className="text-gray-400 font-normal">— voor de omzetrapportage</span></label>
                <select className={INP} value={r.dienst ?? ''} onChange={(e) => zet({ dienst: e.target.value || null })}>
                  <option value="">— Niet gekozen —</option>
                  {Object.entries(DIENST_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </div>
            )}
            <label className="flex items-center gap-2 text-sm text-gray-700"><input type="checkbox" checked={opslaan} onChange={(e) => setOpslaan(e.target.checked)} />Opslaan als verkoopartikel (voor een volgende factuur)</label>
          </div>
          <div className="border-t border-gray-100 px-5 py-3 flex items-center justify-between gap-3">
            <div className="text-sm tabular-nums"><b>{formatEuro(b.excl)}</b> <span className="text-gray-500">excl.</span> · <span className="text-gray-700">{formatEuro(b.incl)} incl.</span></div>
            <div className="flex gap-2">
              <button type="button" onClick={onSluit} className="btn-secondary text-sm">Annuleren</button>
              <button type="button" disabled={bezig} onClick={bewaar} className="btn-primary text-sm">{regel ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}{regel ? 'Bewaren' : 'Toevoegen'}</button>
            </div>
          </div>
        </div>
      </div>
    </NaarBody>
  )
}
