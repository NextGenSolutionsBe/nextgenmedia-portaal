'use client'

import { useEffect, useState } from 'react'
import { AlertTriangle, Ban, Check, ChevronLeft, ChevronRight, Download, ExternalLink, Loader2, RotateCcw, Send, X } from 'lucide-react'
import { NaarBody } from '@/components/admin/naar-body'
import { bedragTekst, clearfactsStand, verwerkStap, verwerktRegel, type AankoopFactuur, type AankoopStatus, type Entiteit } from '@/lib/aankoopfacturen/model'
import { KOST_SOORTEN, aftrekVoor, pctTekst } from '@/lib/aankoopfacturen/beroepskosten'
import { API, BedrijfKeuze, VervalBadge, bronBedrijf, datum, herkomstVan, titelVan, uur, type Data } from './gedeeld'

export type VensterActies = {
  stuur: (f: AankoopFactuur) => Promise<boolean>
  zet: (f: AankoopFactuur, s: AankoopStatus) => Promise<boolean>
  entiteit: (f: AankoopFactuur, e: Entiteit) => Promise<void>
  soort: (f: AankoopFactuur, s: string) => Promise<void>
  nagekeken: (f: AankoopFactuur) => Promise<void>
}

/**
 * Eén factuur nakijken: links de pdf, rechts de gegevens, onderaan de knop.
 * Na een actie gaat het venster naar de volgende factuur in de lijst, zodat je
 * ze na elkaar kan afwerken.
 */
export function FactuurVenster({ lijst, id, data, dag, bezig, acties, onNaar, onInstellingen }: {
  lijst: AankoopFactuur[]; id: string; data: Data; dag: string; bezig: boolean; acties: VensterActies
  onNaar: (id: string | null) => void; onInstellingen: () => void
}) {
  const idx = lijst.findIndex((x) => x.id === id)
  const f = idx >= 0 ? lijst[idx] : null
  const vorige = idx > 0 ? lijst[idx - 1].id : null
  const volgende = idx >= 0 && idx < lijst.length - 1 ? lijst[idx + 1].id : null
  const [pdfLaden, setPdfLaden] = useState(true)

  useEffect(() => { setPdfLaden(true) }, [id])
  useEffect(() => {
    const toets = (e: KeyboardEvent) => {
      const doel = e.target as HTMLElement | null
      if (doel && /^(INPUT|SELECT|TEXTAREA)$/.test(doel.tagName)) return
      if (e.key === 'Escape') onNaar(null)
      else if (e.key === 'ArrowLeft' && vorige) onNaar(vorige)
      else if (e.key === 'ArrowRight' && volgende) onNaar(volgende)
    }
    window.addEventListener('keydown', toets)
    const oud = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', toets); document.body.style.overflow = oud }
  }, [onNaar, vorige, volgende])

  if (!f) return null

  // Na een actie die de factuur uit de lijst haalt: door naar de volgende (of de vorige als dit de laatste was).
  const daarna = volgende ?? vorige
  const doe = async (werk: () => Promise<boolean>) => { if (await werk()) onNaar(daarna) }

  const stap = f.status === 'te_verwerken' ? verwerkStap(f, data.clearfacts) : null
  const cf = clearfactsStand(f, data.clearfacts)
  const adres = f.entiteit ? data.clearfacts[f.entiteit].adres : null
  const aftrek = aftrekVoor(f.kost_soort, data.regimes[f.entiteit ?? 'bv'], { btwVerlegd: f.btw_verlegd })
  const bedrag = bedragTekst(f.bedrag_incl, f.munt)
  const excl = f.bedrag_excl !== null && f.bedrag_incl !== null && f.bedrag_excl !== f.bedrag_incl ? bedragTekst(f.bedrag_excl, f.munt) : null
  const verwerkt = f.status === 'verwerkt' ? verwerktRegel(f) : null
  const gegevens: [string, string | null][] = [
    ['Factuurnummer', f.factuurnummer],
    ['Factuurdatum', datum(f.factuurdatum)],
    ['Vervaldatum', datum(f.vervaldatum)],
    ['Btw-nummer leverancier', f.leverancier_btw],
    ['Ontvangen', datum(f.ontvangen_op)],
    ['Via', herkomstVan(f)],
    ['Bestand', f.bestandsnaam],
  ]

  return (
    <NaarBody>
      <div className="fixed inset-0 z-50 bg-black/50 flex sm:p-4" onClick={() => onNaar(null)}>
        <div role="dialog" aria-modal="true" aria-label={titelVan(f)} onClick={(e) => e.stopPropagation()}
          className="bg-white w-full h-full sm:rounded-2xl sm:max-w-6xl sm:h-[94vh] sm:m-auto flex flex-col overflow-hidden shadow-2xl">

          <div className="flex items-center gap-2 px-3 sm:px-4 py-2.5 border-b border-gray-200">
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => vorige && onNaar(vorige)} disabled={!vorige} className="p-1.5 rounded-full hover:bg-black/[0.05] disabled:opacity-30" aria-label="Vorige factuur"><ChevronLeft className="h-5 w-5" /></button>
              <button type="button" onClick={() => volgende && onNaar(volgende)} disabled={!volgende} className="p-1.5 rounded-full hover:bg-black/[0.05] disabled:opacity-30" aria-label="Volgende factuur"><ChevronRight className="h-5 w-5" /></button>
            </div>
            <span className="label-mono">{idx + 1} van {lijst.length}</span>
            <span className="flex-1" />
            <a href={`${API}?bestand=${f.id}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-sm text-gray-600 hover:text-gray-900 p-1.5 sm:p-0" aria-label="Pdf in een nieuw tabblad"><ExternalLink className="h-4 w-4" /><span className="hidden sm:inline">Pdf in een nieuw tabblad</span></a>
            <button type="button" onClick={() => onNaar(null)} className="p-1.5 rounded-full hover:bg-black/[0.05]" aria-label="Sluiten"><X className="h-5 w-5" /></button>
          </div>

          <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
            <div className="altijd-licht relative h-[46vh] lg:h-auto lg:flex-1 shrink-0 bg-gray-100">
              {pdfLaden && <div className="absolute inset-0 flex items-center justify-center text-sm text-gray-500 gap-2"><Loader2 className="h-4 w-4 animate-spin" />Pdf laden…</div>}
              <iframe key={f.id} src={`${API}?bestand=${f.id}#view=FitH`} title={`Pdf van ${titelVan(f)}`} className="relative w-full h-full border-0" onLoad={() => setPdfLaden(false)} />
            </div>

            <div className="lg:w-[390px] lg:shrink-0 lg:border-l border-gray-200 lg:overflow-y-auto p-4 sm:p-5 space-y-5">
              <div>
                <h2 className="text-lg font-bold text-gray-900 leading-snug break-words">{titelVan(f)}</h2>
                {f.omschrijving && <p className="text-sm text-gray-600 mt-1">{f.omschrijving}</p>}
                <div className="flex items-end justify-between gap-3 mt-3 flex-wrap">
                  <div>
                    {bedrag ? <p className="text-2xl font-bold tabular-nums text-gray-900 leading-none">{bedrag}</p> : <p className="text-sm text-gray-500">Geen bedrag gevonden</p>}
                    {excl && <p className="text-xs text-gray-500 mt-1">{excl} excl. btw</p>}
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap justify-end">
                    {f.creditnota && <span className="text-[11px] font-medium rounded-full border px-2 py-0.5 bg-blue-50 text-blue-700 border-blue-200">Creditnota</span>}
                    <VervalBadge f={f} dag={dag} />
                  </div>
                </div>
              </div>

              {stap && stap.stap === 'nakijken' && f.twijfel && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-sm text-amber-900 space-y-2.5">
                  <p className="flex gap-2"><AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />{stap.reden}</p>
                  <div className="flex gap-2 flex-wrap">
                    <button type="button" disabled={bezig} onClick={() => { void acties.nagekeken(f) }} className="btn-secondary text-xs px-3 py-1.5"><Check className="h-3.5 w-3.5" />Ja, dit is een factuur</button>
                    <button type="button" disabled={bezig} onClick={() => { void doe(() => acties.zet(f, 'geen_factuur')) }} className="btn-secondary text-xs px-3 py-1.5"><Ban className="h-3.5 w-3.5" />Geen factuur</button>
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <p className="label-mono">Voor welk bedrijf</p>
                <BedrijfKeuze waarde={f.entiteit} groot bezig={bezig || f.status !== 'te_verwerken'} onKies={(e) => { void acties.entiteit(f, e) }} />
                <p className="text-xs text-gray-500">{f.entiteit ? bronBedrijf(f) : 'Op de factuur staat geen btw-nummer van ons. Kies zelf.'}</p>
              </div>

              <div className="space-y-2">
                <p className="label-mono">Soort kost</p>
                <select aria-label="Soort beroepskost" value={f.kost_soort ?? ''} onChange={(e) => { if (e.target.value) void acties.soort(f, e.target.value) }} className="input-base">
                  {!f.kost_soort && <option value="">Kies de soort kost</option>}
                  {KOST_SOORTEN.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
                </select>
                {aftrek && (
                  <p className="text-xs text-gray-600">
                    Fiscaal aftrekbaar <b className="font-semibold">{pctTekst(aftrek.fiscaal)}</b> · btw terug <b className="font-semibold">{pctTekst(aftrek.btw)}</b>
                    {(aftrek.fiscaal.uitleg || aftrek.btw.uitleg) && <span className="block text-gray-500 mt-0.5">{[aftrek.fiscaal.uitleg, aftrek.btw.uitleg ? `btw: ${aftrek.btw.uitleg}` : null].filter(Boolean).join(' · ')}</span>}
                    <span className="block text-gray-400 mt-0.5">{f.kost_soort_bron === 'ai' ? 'Voorstel van de app. ' : ''}Je boekhouder beslist.</span>
                  </p>
                )}
              </div>

              <dl className="text-sm divide-y divide-gray-100 border-y border-gray-100">
                {gegevens.filter(([, w]) => w).map(([k, w]) => (
                  <div key={k} className="flex justify-between gap-4 py-1.5">
                    <dt className="text-gray-500 shrink-0">{k}</dt>
                    <dd className="text-gray-900 text-right break-all">{w}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>

          <Voet f={f} stap={stap?.stap ?? null} reden={stap?.reden ?? null} kan={cf.kan} adres={adres} bezig={bezig} verwerkt={verwerkt}
            onStuur={() => { void doe(() => acties.stuur(f)) }}
            onZet={(s) => { void doe(() => acties.zet(f, s)) }}
            onInstellingen={onInstellingen} />
        </div>
      </div>
    </NaarBody>
  )
}

/** Onderaan het venster: altijd zichtbaar, met de knop die bij de stap hoort. */
function Voet({ f, stap, reden, kan, adres, bezig, verwerkt, onStuur, onZet, onInstellingen }: {
  f: AankoopFactuur; stap: 'nakijken' | 'versturen' | 'zelf' | null; reden: string | null; kan: boolean; adres: string | null; bezig: boolean
  verwerkt: ReturnType<typeof verwerktRegel> | null
  onStuur: () => void; onZet: (s: AankoopStatus) => void; onInstellingen: () => void
}) {
  const klein = 'text-xs px-3 py-1.5 sm:text-sm sm:px-4 sm:py-2'
  const download = (
    <a href={`${API}?bestand=${f.id}&download=1`} className={`btn-secondary ${klein}`}><Download className="h-4 w-4" />Downloaden</a>
  )
  if (f.status === 'verwerkt') {
    return (
      <div className="border-t border-gray-200 px-4 py-3 flex items-center gap-3 flex-wrap bg-white">
        <p className="text-sm text-emerald-700 flex-1 min-w-[200px] flex items-center gap-2">
          {verwerkt?.soort === 'clearfacts' ? <Send className="h-4 w-4" /> : <Check className="h-4 w-4" />}
          {verwerkt?.soort === 'clearfacts' ? 'Naar Clearfacts gestuurd' : 'Afgevinkt'}{verwerkt?.wanneer ? ` op ${uur(verwerkt.wanneer)}` : ''}{verwerkt?.door ? ` door ${verwerkt.door}` : ''}
        </p>
        {download}
        <button type="button" disabled={bezig} onClick={() => onZet('te_verwerken')} className="btn-secondary text-sm"><RotateCcw className="h-4 w-4" />Terug naar Te verwerken</button>
      </div>
    )
  }
  if (f.status === 'geen_factuur') {
    return (
      <div className="border-t border-gray-200 px-4 py-3 flex items-center gap-3 flex-wrap bg-white">
        <p className="text-sm text-gray-600 flex-1 min-w-[200px]">Staat bij Geen factuur.</p>
        <button type="button" disabled={bezig} onClick={() => onZet('te_verwerken')} className="btn-primary text-sm"><RotateCcw className="h-4 w-4" />Toch een factuur</button>
      </div>
    )
  }
  return (
    <div className="border-t border-gray-200 px-4 py-3 bg-white space-y-2.5">
      {reden && stap !== 'nakijken' && (
        <p className={`text-xs flex gap-1.5 ${f.clearfacts_status === 'fout' ? 'text-red-700' : 'text-amber-800'}`}><AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-px" />{reden}</p>
      )}
      {stap === 'zelf' && (
        <p className="text-xs text-gray-600">
          Voor {f.entiteit === 'eenmanszaak' ? 'de eenmanszaak' : 'dit bedrijf'} is er nog geen Clearfacts-adres. Download de pdf en zet hem zelf in Clearfacts.{' '}
          <button type="button" onClick={onInstellingen} className="underline underline-offset-2 font-medium text-gray-800">Adres toevoegen</button>
        </p>
      )}
      <div className="flex items-center gap-2 flex-wrap">
        {stap === 'zelf' ? (
          <>
            <button type="button" disabled={bezig} onClick={() => onZet('verwerkt')} className="btn-primary w-full sm:w-auto py-2.5 px-6 whitespace-nowrap">
              {bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Staat in Clearfacts
            </button>
            {download}
          </>
        ) : (
          <>
            <button type="button" disabled={bezig || !kan || f.clearfacts_status === 'bezig'} onClick={onStuur} className="btn-primary w-full sm:w-auto py-2.5 px-6 whitespace-nowrap"
              title={kan && adres ? `De pdf mailen naar ${adres}` : 'Kies eerst het bedrijf'}>
              {bezig || f.clearfacts_status === 'bezig' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              {f.clearfacts_status === 'fout' ? 'Opnieuw naar Clearfacts' : 'Naar Clearfacts'}
            </button>
            <button type="button" disabled={bezig} onClick={() => onZet('verwerkt')} className={`btn-secondary ${klein}`} title="Afvinken zonder te mailen"><Check className="h-4 w-4" />Staat al in Clearfacts</button>
            {!f.twijfel && <button type="button" disabled={bezig} onClick={() => onZet('geen_factuur')} className={`btn-secondary ${klein}`}><Ban className="h-4 w-4" />Geen factuur</button>}
            {download}
          </>
        )}
      </div>
      {stap !== 'zelf' && (
        <p className="text-[11px] text-gray-500">
          {kan && adres ? <>De pdf gaat naar <span className="font-mono">{adres}</span> en staat daarna bij Verwerkt.</> : 'Kies eerst voor welk bedrijf de factuur is.'}
        </p>
      )}
    </div>
  )
}
