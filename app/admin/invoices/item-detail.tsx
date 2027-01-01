'use client'

import { zekerWeten } from '@/lib/bevestig'
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { Loader2, Pencil, CheckCircle2, RotateCcw, CalendarClock, Ban, Wallet, ChevronDown, ChevronRight, Paperclip, Trash2, Repeat, History, ExternalLink, Copy } from 'lucide-react'
import { Bevestig, INP } from '@/app/admin/instellingen/ui'
import { datumLang, datumNl, euro2, tabVan, urenTekst, vandaagBrussel, type Moment } from '@/lib/facturatie/planner-model'
import { naVerplaatsen } from '@/lib/facturatie/verplaatsen'
import { DatumVeld } from './datum-snel'
import { DubbelMelding, type DubbelRegel } from './dubbel'
import { Lade, StatusBadge } from './planner/planner-detail'
import { ReeksBewerken } from './planner/reeks-bewerken'
import { ItemInhoud, KopieerKnop, factuurTekst, laadItem, type ItemData } from './item-inhoud'
import { KostenEnWinstDialoog } from './kosten-en-winst'
import { UrenVerslag } from '@/components/admin/uren-verslag'
import { useVolgendNummer } from './volgend-nummer'
import { KilometerCheck } from './kilometer-check'
import { InterneKostCheck } from './interne-kost'
import { heeftKilometers } from '@/lib/facturen/regels'
import { FactuurMaken } from './factuur-maken'
import { Bundelen } from './bundelen'
import { CreditnotaBlok } from './creditnota'
import { laadOpViaLink } from '@/lib/opladen-via-link'
import { Stempel } from '@/components/ui/stempel'

/**
 * “Bekijken”: alles van één facturatie-item op één plek. Bovenaan wat je
 * dagelijks nodig hebt (kopiëren, aanpassen, markeren als gefactureerd);
 * datum, kosten en historiek staan eronder als secundaire details.
 */
export function ItemDetail({ moment, onSluit, onGewijzigd, onBewerk, onEigenArtikelen, onGeavanceerd, onVerwijder, vandaag = vandaagBrussel(), onDatum, dubbels = [], onBekijkDubbel, onGeenDubbel }: {
  moment: Moment
  vandaag?: string
  /** Datum aanpassen: de lijst past meteen aan en bewaart op de achtergrond (true = bewaard). */
  onDatum?: (datum: string) => Promise<boolean>
  /** Mogelijke dubbels van dit item (enkel een waarschuwing). */
  dubbels?: DubbelRegel[]
  onBekijkDubbel?: (id: string) => void
  onGeenDubbel?: (paar: string) => void
  onSluit: () => void
  onGewijzigd: () => void
  onBewerk: (invoiceId: string) => void
  onEigenArtikelen: (m: Moment) => void
  onGeavanceerd: (invoiceId: string) => void
  onVerwijder: (m: Moment) => void
}) {
  const [data, setData] = useState<ItemData | null>(null)
  const [fout, setFout] = useState<string | null>(null)
  const [bezig, setBezig] = useState(false)
  const [extern, setExtern] = useState('')
  const [bevestigOntbrekend, setBevestigOntbrekend] = useState(false)
  // Kilometervergoeding nagekeken (per item: wisselt het item, dan opnieuw vinken).
  const [kmVoor, setKmVoor] = useState<string | null>(null)
  // Interne kost ingevuld (of uitdrukkelijk geen): per item, zoals de kilometers.
  const [kostVoor, setKostVoor] = useState<string | null>(null)
  const [vraag, setVraag] = useState<'heropen' | 'annuleer' | null>(null)
  const [meer, setMeer] = useState(false)
  const [kosten, setKosten] = useState(false)
  const [reeks, setReeks] = useState(false)
  const [aangeraakt, setAangeraakt] = useState(false)
  const { volgend, opnieuw: nummerOpnieuw } = useVolgendNummer()

  /** Het bewaarde nummer bij het vorige laden. Enkel als dat verandert, komt het in het veld: wat je zelf typte, blijft staan tot het bewaard is. */
  const bewaardNummer = useRef<string | null>(null)

  const laad = useCallback(async () => {
    try {
      const d = await laadItem(moment.id), nr = d.detail.extern_factuurnummer ?? ''
      setData(d)
      if (nr !== bewaardNummer.current) { bewaardNummer.current = nr; setExtern(nr); setAangeraakt(false) }
    } catch (e) { setFout(e instanceof Error ? e.message : 'Laden mislukt') }
  }, [moment.id])
  useEffect(() => { bewaardNummer.current = null; laad() }, [laad])
  // Nog geen nummer en nog te factureren: het volgende nummer staat al klaar.
  const teFactureren = tabVan({ status: data?.status ?? moment.status }) === 'te_factureren'
  const autoNummer = !!data && !data.detail.extern_factuurnummer && teFactureren && !aangeraakt && !!volgend
  useEffect(() => { if (autoNummer && volgend) setExtern(volgend) }, [autoNummer, volgend])

  const [stempel, setStempel] = useState(false)
  const actie = async (a: string, extra: Record<string, unknown> = {}, melding = 'Bijgewerkt.') => {
    if (!data) return false
    setBezig(true)
    try {
      const r = await fetch('/api/admin/invoices/planner', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actie: a, id: data.id, ...extra }) })
      const j = await r.json()
      if (!r.ok) { if (j.code === 'nummer_bezet') { setAangeraakt(false); void nummerOpnieuw() } throw new Error(j.error || 'Actie mislukt') }
      if ('extern_nummer' in extra) bewaardNummer.current = null // bewaard: toon het nummer dat er nu op staat
      toast.success(j.melding ?? melding)
      if (a === 'verstuurd') { setStempel(true); setTimeout(() => setStempel(false), 1600) }
      onGewijzigd(); await laad(); return true
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Actie mislukt'); return false } finally { setBezig(false) }
  }

  // Datum aanpassen: meteen zichtbaar, de server bewaart op de achtergrond; lukt dat niet, dan terug.
  const zetDatum = async (d: string) => {
    if (d === moment.datum) return
    if (!onDatum) { await actie('verplaats', { datum: d }, 'Datum aangepast.'); return }
    const vorig = data ? { status: data.status, datum: data.detail.datum } : null
    const na = naVerplaatsen(moment, d, vandaag)
    setData((x) => (x ? { ...x, status: na.status, detail: { ...x.detail, datum: d } } : x))
    // Tot de datum bewaard is, wachten de andere knoppen: anders factureer je nog op de vorige datum.
    setBezig(true)
    const ok = await onDatum(d).finally(() => setBezig(false))
    if (!ok && vorig) setData((x) => (x ? { ...x, status: vorig.status, detail: { ...x.detail, datum: vorig.datum } } : x))
  }

  const status = data?.status ?? moment.status
  const tab = tabVan({ status })
  const isFactuur = data?.bron === 'invoice' && !!data.invoice_id
  const isReeksMaand = data?.bron === 'recurring'
  const ontbreekt = (data?.ontbrekend.length ?? 0) > 0
  // Een creditnota volgt haar factuur: geen kilometers of interne kost, en aanpassen = verwijderen en opnieuw maken.
  const credit = data?.detail.credit ?? null
  const nagekeken = !!data && (!!credit || (kmVoor === data.id && kostVoor === data.id))

  const uploadBijlage = async (f: File) => {
    if (!data?.invoice_id) return
    setBezig(true)
    try { await laadOpViaLink('/api/admin/invoices/bijlagen', f, { maxMb: 15, velden: { invoice_id: data.invoice_id } }); toast.success('Bijlage toegevoegd.'); await laad() }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Uploaden mislukt') } finally { setBezig(false) }
  }
  const verwijderBijlage = async (id: string, naam: string) => {
    if (!(await zekerWeten(`Bijlage “${naam}” verwijderen?`))) return
    try { const r = await fetch(`/api/admin/invoices/bijlagen?id=${id}`, { method: 'DELETE' }); const j = await r.json(); if (!r.ok) throw new Error(j.error); toast.success('Bijlage verwijderd.'); await laad() }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Verwijderen mislukt') }
  }

  return (
    <Lade breed onSluit={onSluit} titel={
      <>
        <h3 className="font-semibold text-gray-900 truncate">{moment.klant}</h3>
        <div className="flex items-center gap-2 mt-1 flex-wrap"><StatusBadge status={status} /><span className="text-xs text-gray-500">{moment.type}{moment.acties.kanVerplaatsen ? '' : ` · gepland ${datumLang(moment.datum)}`}</span></div>
        {/* Per uur: tot wanneer de uren optellen en wanneer we factureren (13 dec 2026). */}
        {moment.uren && <p className="mt-1 text-xs font-semibold text-blue-900">{urenTekst(moment.uren, moment.datum)}</p>}
      </>
    }>
      {fout && <div className="text-sm text-red-700">{fout}</div>}
      {!data && !fout && <div className="py-12 text-center text-gray-400"><Loader2 className="h-5 w-5 animate-spin mx-auto" /></div>}
      {stempel && <div className="pointer-events-none fixed inset-y-0 right-0 z-50 w-full sm:w-[520px]"><Stempel tekst={credit ? 'Verstuurd' : 'Gefactureerd'} /></div>}
      {data && (
        <div className="space-y-4">
          {/* Dagelijkse acties */}
          <div className="flex flex-wrap gap-2">
            <KopieerKnop tekst={factuurTekst(data)} label="Kopieer factuurgegevens" melding="Factuurgegevens gekopieerd (zonder interne notities)." />
            {data.contract_id && <a href={`/admin/contracts/${data.contract_id}`} target="_blank" rel="noreferrer" className="btn-secondary text-sm"><ExternalLink className="h-4 w-4" />Contract bekijken</a>}
            {isFactuur && !credit && <button type="button" onClick={() => onBewerk(data.invoice_id!)} className={`${tab === 'te_factureren' ? 'btn-primary' : 'btn-secondary'} text-sm`} title="Klant, bestelbon, artikelen, mededeling en bijlagen"><Pencil className="h-4 w-4" />Factuur bewerken</button>}
            {isReeksMaand && tab === 'te_factureren' && <button type="button" onClick={() => onEigenArtikelen(moment)} className="btn-primary text-sm" title="Enkel deze maand: ze wordt een eigen factuur, de reeks blijft zoals ze is"><Pencil className="h-4 w-4" />Factuur bewerken</button>}
            <button type="button" onClick={() => onVerwijder(moment)} className="btn-secondary text-sm text-red-600 hover:border-red-300"><Trash2 className="h-4 w-4" />Verwijderen</button>
          </div>

          {credit && (
            <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 text-sm">Creditnota op factuur <b className="font-semibold">{credit.nummer}</b> van {datumNl(credit.datum)}{credit.reden ? `: ${credit.reden}` : ''}</div>
          )}

          <DubbelMelding regels={dubbels} onBekijk={onBekijkDubbel} onGeenDubbel={onGeenDubbel} />

          {/* Bundelen: andere facturen van deze klant samen op deze factuur (21 dec 2026). */}
          {isFactuur && !credit && <Bundelen invoiceId={data.invoice_id!} klant={moment.klant} onGewijzigd={() => { onGewijzigd(); void laad() }} onOpen={onBekijkDubbel} />}

          {moment.acties.kanVerplaatsen && (
            <div className="rounded-xl border border-gray-200 bg-white p-3 flex items-center justify-between gap-3 flex-wrap">
              <span className="text-xs text-gray-600 inline-flex items-center gap-1.5"><CalendarClock className="h-3.5 w-3.5" />Te factureren op</span>
              <DatumVeld huidig={moment.datum} onKies={(d) => { void zetDatum(d) }} />
            </div>
          )}

          {(status === 'wacht_op_contract' || status === 'contract_vervallen') && (
            <div className={`rounded-xl border p-3 text-sm flex items-start justify-between gap-3 flex-wrap ${status === 'wacht_op_contract' ? 'border-blue-200 bg-blue-50 text-blue-900' : 'border-gray-200 bg-gray-50 text-gray-700'}`}>
              <span>{status === 'wacht_op_contract'
                ? 'Het contract is nog niet getekend. Deze factuur komt bij Te factureren zodra het contract getekend is.'
                : 'Het contract is geannuleerd of niet geaccepteerd. Deze factuur wordt niet verstuurd.'}</span>
              {data.contract_id && <Link href={`/admin/contracts/${data.contract_id}`} prefetch={false} className="btn-secondary text-xs"><ExternalLink className="h-3.5 w-3.5" />Naar het contract</Link>}
            </div>
          )}

          {status === 'wacht_op_oplevering' && (
            <div className="rounded-xl border border-blue-200 bg-blue-50 text-blue-900 p-3 text-sm flex items-start justify-between gap-3 flex-wrap">
              <span>{data.wacht_op === 'branding_oplevering' ? 'Deze factuur komt bij Te factureren zodra de oplevering in Opleveringen goedgekeurd is.' : 'Deze factuur komt bij Te factureren zodra het concept in Opleveringen goedgekeurd is.'}</span>
              <button type="button" disabled={bezig} onClick={async () => {
                if (!data.invoice_id || !(await zekerWeten('Nu al klaarzetten bij Te factureren? De factuurdatum wordt vandaag.'))) return
                setBezig(true)
                try { const r = await fetch('/api/admin/invoices/branding', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ invoice_id: data.invoice_id }) }); const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Mislukt'); toast.success('Staat bij Te factureren.'); onGewijzigd(); await laad() }
                catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') } finally { setBezig(false) }
              }} className="btn-secondary text-xs">Nu klaarzetten</button>
            </div>
          )}

          {tab === 'te_factureren' && (
            <div className="rounded-xl border-2 border-[#166534]/30 bg-green-50/40 p-3 space-y-2">
              <div className="grid sm:grid-cols-[1fr_auto] gap-2 items-end">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">{credit ? 'Creditnotanummer' : 'Factuurnummer'}</label>
                  <input className={INP} value={extern} onChange={(e) => { setAangeraakt(true); setExtern(e.target.value) }} placeholder="bv. 2026-124" />
                  {autoNummer && extern === volgend && <p className="text-[11px] text-gray-500 mt-0.5">Volgend nummer, vanzelf ingevuld. Pas aan als het anders moet.</p>}
                </div>
                <button type="button" disabled={bezig || (ontbreekt && !bevestigOntbrekend) || !nagekeken} onClick={() => actie('verstuurd', { extern_nummer: extern }, 'Gemarkeerd als gefactureerd.')}
                  className="btn-primary text-sm bg-[#166534] hover:bg-[#14532d] text-white border-[#166534]">{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}Markeren als gefactureerd</button>
              </div>
              {!credit && <><KilometerCheck klein aan={kmVoor === data.id} heeftKm={heeftKilometers(data.detail.regels)} onChange={(aan) => setKmVoor(aan ? data.id : null)}
                momentId={data.id} titel={data.detail.titel} onKm={(nieuw) => { onGewijzigd(); if (nieuw) onSluit(); else void laad() }} />
              <InterneKostCheck klein momentId={data.id} onStatus={(ok) => setKostVoor(ok ? data.id : null)} /></>}
              {ontbreekt && <label className="flex items-start gap-2 text-xs text-amber-900"><input type="checkbox" checked={bevestigOntbrekend} onChange={(e) => setBevestigOntbrekend(e.target.checked)} className="mt-0.5" />Er ontbreken gegevens (zie hieronder). Ik heb ze toch volledig opgemaakt.</label>}
              <FactuurMaken itemId={data.id} klantId={data.client_id} nummer={extern} credit={!!credit} kmOk={nagekeken}
                onKlantGewijzigd={() => { onGewijzigd(); void laadItem(moment.id).then(setData).catch(() => {}) }}
                onVerstuurd={(nr) => { void actie('verstuurd', { extern_nummer: nr }, 'Via Peppol verstuurd en gemarkeerd als gefactureerd.') }} />
              <p className="text-[11px] text-gray-500">Gefactureerd = extern aangemaakt en verstuurd.</p>
            </div>
          )}
          {tab === 'gefactureerd' && (
            <div className="rounded-xl bg-[#166534] text-white p-3 space-y-2">
              <div className="flex items-center gap-2 text-sm font-medium"><CheckCircle2 className="h-4 w-4" />Gefactureerd{data.verzonden_op ? ` op ${datumNl(data.verzonden_op)}` : ''}{data.verzonden_door ? ` door ${data.verzonden_door.split('@')[0]}` : ''}</div>
              <div className="grid sm:grid-cols-[1fr_auto_auto] gap-2 items-end">
                <div><label className="block text-[11px] text-[#dcfce7] mb-1">Extern factuurnummer</label><input className={`${INP} text-gray-900`} value={extern} onChange={(e) => setExtern(e.target.value)} placeholder="bv. 2026-124" /></div>
                <button type="button" disabled={bezig || extern === (data.detail.extern_factuurnummer ?? '')} onClick={() => actie('extern_nummer', { extern_nummer: extern }, 'Factuurnummer bewaard.')} className="btn-secondary text-sm">Bewaren</button>
                <button type="button" disabled={bezig} onClick={() => setVraag('heropen')} className="btn-secondary text-sm"><RotateCcw className="h-4 w-4" />Terugzetten</button>
              </div>
              <div className="text-gray-900"><FactuurMaken itemId={data.id} klantId={data.client_id} nummer={data.detail.extern_factuurnummer ?? ''} credit={!!credit} /></div>
            </div>
          )}
          {tab === 'gefactureerd' && !credit && <CreditnotaBlok key={data.id} itemId={data.id} onOpen={onBekijkDubbel} onGemaakt={() => onGewijzigd()} />}

          <ItemInhoud data={data} metBijlagen={false} />

          {/* Per uur gefactureerd: het verslag van de uren op deze factuur (niets als er geen uren zijn). */}
          {isFactuur && <UrenVerslag invoiceId={data.invoice_id!} />}

          {/* Bijlagen */}
          {isFactuur && (
            <section>
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="text-[11px] text-gray-400">Bijlagen</span>
                <label className="text-xs underline cursor-pointer text-gray-700">+ bijlage<input type="file" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadBijlage(f); e.target.value = '' }} /></label>
              </div>
              {data.bijlagen.length === 0 ? <div className="text-sm text-gray-400">Geen bijlagen.</div> : (
                <ul className="space-y-1">{data.bijlagen.map((b) => (
                  <li key={b.id} className="flex items-center gap-2 text-sm">
                    <a href={`/api/admin/invoices/bijlagen?id=${b.id}`} target="_blank" rel="noreferrer" className="text-blue-700 hover:underline inline-flex items-center gap-1 min-w-0 truncate"><Paperclip className="h-3.5 w-3.5 shrink-0" />{b.naam}</a>
                    <button type="button" onClick={() => verwijderBijlage(b.id, b.naam)} className="text-red-600 hover:bg-red-50 rounded p-1 ml-auto" aria-label="Bijlage verwijderen"><Trash2 className="h-3.5 w-3.5" /></button>
                  </li>
                ))}</ul>
              )}
            </section>
          )}

          {/* Secundair: planning, kosten en historiek */}
          <section className="border-t border-gray-100 pt-3">
            <button type="button" onClick={() => setMeer((x) => !x)} className="text-sm font-medium text-gray-700 inline-flex items-center gap-1.5">{meer ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}Meer: kosten en historiek</button>
            {meer && (
              <div className="mt-3 space-y-3">
                <div className="flex flex-wrap gap-2">
                  {(moment.bron === 'invoice' || moment.bron === 'recurring') && <button type="button" onClick={() => setKosten(true)} className="btn-secondary text-xs"><Wallet className="h-3.5 w-3.5" />Kosten en winst</button>}
                  {isReeksMaand && data.recurring_id && <button type="button" onClick={() => setReeks(true)} className="btn-secondary text-xs"><Repeat className="h-3.5 w-3.5" />Reeks bewerken</button>}
                  {isFactuur && <button type="button" onClick={() => onGeavanceerd(data.invoice_id!)} className="btn-secondary text-xs" title="Historiek, crediteren of verwijderen"><History className="h-3.5 w-3.5" />Historiek en geavanceerd</button>}
                  {data.contract_id && <Link href={`/admin/contracts/${data.contract_id}`} prefetch={false} className="btn-secondary text-xs"><ExternalLink className="h-3.5 w-3.5" />Contract</Link>}
                  {moment.acties.kanAnnuleren && tab === 'te_factureren' && <button type="button" onClick={() => setVraag('annuleer')} className="btn-secondary text-xs text-red-600"><Ban className="h-3.5 w-3.5" />Annuleren</button>}
                  {(status === 'geannuleerd' || status === 'gecrediteerd') && !data.gebundeld_in && <button type="button" onClick={() => actie('heropen', {}, 'Teruggezet naar te factureren.')} className="btn-secondary text-xs"><RotateCcw className="h-3.5 w-3.5" />Terug naar te factureren</button>}
                </div>
                <div className="text-[11px] text-gray-400 flex items-center gap-1"><Copy className="h-3 w-3" />Referentie in de app: <code>{data.id}</code></div>
              </div>
            )}
          </section>
        </div>
      )}

      {vraag === 'heropen' && (
        <Bevestig titel="Terugzetten naar te factureren?" bezig={bezig} bevestigLabel="Terugzetten"
          tekst={<>Het item gaat terug naar <b>Te factureren</b>; de factuurdatum en wie het afwerkte worden gewist. Het externe factuurnummer blijft staan.</>}
          onAnnuleer={() => setVraag(null)} onBevestig={async () => { setVraag(null); await actie('heropen', {}, 'Teruggezet naar te factureren.') }} />
      )}
      {vraag === 'annuleer' && (
        <Bevestig titel="Item annuleren?" gevaarlijk bezig={bezig} bevestigLabel="Ja, annuleren"
          tekst={<>Je annuleert {moment.klant} op {datumNl(moment.datum)} ({euro2(moment.bedrag_excl)} excl. btw). Het telt niet meer mee, maar blijft in Alles (grijs) staan.</>}
          onAnnuleer={() => setVraag(null)} onBevestig={async () => { setVraag(null); if (await actie('annuleer', {}, 'Geannuleerd.')) onSluit() }} />
      )}
      {kosten && (
        <KostenEnWinstDialoog
          factuur={moment.bron === 'invoice' ? { invoice_id: moment.bronId } : { recurring_id: moment.bronId, maand: moment.maand }}
          titel={`${moment.klant} · ${datumNl(moment.datum)} · ${euro2(moment.bedrag_excl)} excl. btw`}
          clientId={moment.client_id} onClose={() => setKosten(false)} onChanged={onGewijzigd} />
      )}
      {reeks && data?.recurring_id && <ReeksBewerken recurringId={data.recurring_id} onSluit={() => setReeks(false)} onKlaar={() => { setReeks(false); onGewijzigd(); onSluit() }} />}
    </Lade>
  )
}
