'use client'

import { zekerWeten } from '@/lib/bevestig'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { AlertTriangle, Check, CheckCircle2, Loader2, PenLine, UserCheck } from 'lucide-react'
import { MailComposer } from '@/components/admin/mail-composer'
import { beslisserBeantwoord, beslisserTekst, viaLabel } from '@/lib/ngs/verkoop-v3'
import type { Deal } from '@/lib/ngs/model'
import type { RapportAkkoord } from '@/lib/ngs/rapport-link-server'
import { Chip, dagKort, eur, inp, lbl, post, tijdstip } from './ui'
import { LaadFout } from '@/components/ui/laad-fout'

/**
 * Werking versie 3, fase 5 in het dealvenster: wie beslist (Afspraak) en het
 * auditrapport dat de klant tekent (persoonlijke link of getekend buiten de app).
 * Pas met een getekend rapport kan de deal naar Closed Won.
 */

export type BeslisserWaarde = { beslist_alleen: boolean | null; beslisser_naam: string; beslisser_functie: string }

/** De velden "Beslist deze persoon alleen?" (ja/nee, bij nee naam en functie). */
export function BeslisserVelden({ v, zet, wie }: { v: BeslisserWaarde; zet: (p: Partial<BeslisserWaarde>) => void; wie?: string | null }) {
  return (
    <div className="space-y-2">
      <span className={lbl}>Beslist {wie ? wie : 'deze persoon'} alleen?</span>
      <div className="flex gap-1.5">
        <Chip aan={v.beslist_alleen === true} onClick={() => zet({ beslist_alleen: true })}>Ja</Chip>
        <Chip aan={v.beslist_alleen === false} onClick={() => zet({ beslist_alleen: false })}>Nee, er beslist iemand mee</Chip>
      </div>
      {v.beslist_alleen === false && (
        <div className="grid sm:grid-cols-2 gap-2">
          <input className={inp} value={v.beslisser_naam} onChange={(e) => zet({ beslisser_naam: e.target.value })} placeholder="Naam van de beslisser" aria-label="Naam van de beslisser" maxLength={120} />
          <input className={inp} value={v.beslisser_functie} onChange={(e) => zet({ beslisser_functie: e.target.value })} placeholder="Functie, bv. CFO" aria-label="Functie van de beslisser" maxLength={120} />
        </div>
      )}
    </div>
  )
}

export const beslisserVan = (d: Pick<Deal, 'beslist_alleen' | 'beslisser_naam' | 'beslisser_functie'> | null): BeslisserWaarde =>
  ({ beslist_alleen: d?.beslist_alleen ?? null, beslisser_naam: d?.beslisser_naam ?? '', beslisser_functie: d?.beslisser_functie ?? '' })

/** Wie beslist, in het dealvenster. In Afspraak zonder antwoord: geel (zonder antwoord geen Voorstel). */
export function BeslisserBlok({ deal, onVernieuw, onBewaard }: { deal: Deal; onVernieuw?: () => void; onBewaard?: () => void }) {
  const [v, setV] = useState<BeslisserWaarde>(() => beslisserVan(deal))
  const [bewerk, setBewerk] = useState(!beslisserBeantwoord(deal))
  const [bezig, setBezig] = useState(false)
  const [klaar, setKlaar] = useState(beslisserBeantwoord(deal))
  const bewaar = async () => {
    setBezig(true)
    try {
      await post({ actie: 'beslisser', id: deal.id, ...v })
      toast.success('Bewaard.'); setBewerk(false); setKlaar(true); onBewaard?.(); onVernieuw?.()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') } finally { setBezig(false) }
  }
  const tekst = beslisserTekst({ beslist_alleen: v.beslist_alleen, beslisser_naam: v.beslisser_naam, beslisser_functie: v.beslisser_functie })
  return (
    <section className={`rounded-xl border p-3.5 space-y-2.5 ${klaar ? 'border-gray-100' : 'border-amber-300 bg-amber-50'}`}>
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-sm font-semibold flex-1 inline-flex items-center gap-1.5"><UserCheck className="h-4 w-4" />Wie beslist</span>
        {klaar && !bewerk && <button type="button" onClick={() => setBewerk(true)} className="text-xs text-gray-500 underline">Aanpassen</button>}
      </div>
      {klaar && !bewerk ? <p className="text-sm text-gray-800">{deal.contactpersoon ? `${deal.contactpersoon}: ` : ''}{tekst}</p> : (
        <>
          {!klaar && <p className="text-xs text-amber-900 inline-flex items-center gap-1.5"><AlertTriangle className="h-3.5 w-3.5" />Zonder antwoord kan de deal niet naar Voorstel.</p>}
          <BeslisserVelden v={v} zet={(p) => setV((x) => ({ ...x, ...p }))} wie={deal.contactpersoon} />
          <button type="button" onClick={bewaar} disabled={bezig || v.beslist_alleen === null} className="btn-secondary !py-1.5 text-sm">{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Bewaren</button>
        </>
      )}
    </section>
  )
}

export type BuitenWaarde = { via: '' | 'mail' | 'papier' | 'bestelbon'; bestelbon: string; notitie: string }
export const LEEG_BUITEN: BuitenWaarde = { via: '', bestelbon: '', notitie: '' }

/** "Getekend buiten de app": per mail, op papier of via een bestelbon (dan het nummer). */
export function BuitenAppVelden({ v, zet }: { v: BuitenWaarde; zet: (p: Partial<BuitenWaarde>) => void }) {
  return (
    <div className="space-y-2">
      <div className="flex gap-1.5 flex-wrap">
        {(['mail', 'papier', 'bestelbon'] as const).map((k) => <Chip key={k} aan={v.via === k} onClick={() => zet({ via: k })}>{viaLabel(k)}</Chip>)}
      </div>
      {v.via === 'bestelbon' && <input className={inp} value={v.bestelbon} onChange={(e) => zet({ bestelbon: e.target.value })} placeholder="Bestelbonnummer" aria-label="Bestelbonnummer" maxLength={60} />}
      {v.via && <input className={inp} value={v.notitie} onChange={(e) => zet({ notitie: e.target.value })} placeholder="Notitie (optioneel), bv. mail van 2 december" maxLength={500} aria-label="Notitie" />}
    </div>
  )
}

/** Haalt de stand van het rapport bij de klant op (links, geopend, getekend, keuze). */
export function useRapportAkkoord(dealId: string, aan = true) {
  const [r, setR] = useState<RapportAkkoord | null>(null)
  const [mislukt, setMislukt] = useState(false)
  const laad = useCallback(() => {
    if (!aan) return
    setMislukt(false)
    fetch(`/api/admin/nextgensolutions?rapport=${dealId}`, { cache: 'no-store' })
      .then((x) => { if (x.status >= 500) throw new Error(); return x.ok ? x.json() : null })
      .then((j) => setR(j)).catch(() => { setR(null); setMislukt(true) })
  }, [dealId, aan])
  useEffect(() => { laad() }, [laad])
  return { r, laad, mislukt }
}

/**
 * Het auditrapport bij de klant: de persoonlijke link sturen (MailComposer,
 * nooit vanzelf), zien of hij geopend en getekend is, of aanduiden dat het
 * buiten de app getekend werd met de workflows die de klant neemt.
 */
export function RapportTekenBlok({ deal, onVernieuw, altijd = false }: { deal: Deal; onVernieuw: () => void; altijd?: boolean }) {
  const { r, laad, mislukt } = useRapportAkkoord(deal.id)
  const [buiten, setBuiten] = useState(false)
  const [v, setV] = useState<BuitenWaarde>(LEEG_BUITEN)
  const [kies, setKies] = useState<Set<string> | null>(null)
  const [bezig, setBezig] = useState(false)
  if (!r) return mislukt ? <LaadFout klein tekst="De stand van het rapport bij de klant kon even niet geladen worden." opnieuw={laad} /> : null
  const ververs = () => { laad(); onVernieuw() }
  const gekozen = kies ?? new Set(r.workflows.map((w) => w.id))
  const bewaarBuiten = async () => {
    setBezig(true)
    try { await post({ actie: 'rapport.buiten', id: deal.id, ...v, workflows: [...gekozen] }); toast.success('Genoteerd: getekend buiten de app.'); setBuiten(false); setV(LEEG_BUITEN); ververs() }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') } finally { setBezig(false) }
  }
  const terug = async () => {
    if (!(await zekerWeten('"Getekend buiten de app" terugzetten?'))) return
    try { await post({ actie: 'rapport.buiten_terug', id: deal.id }); ververs() } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') }
  }

  if (r.getekend) {
    const g = r.getekend
    return (
      <section className="rounded-xl border border-green-200 bg-green-50/60 p-3.5 space-y-2">
        <p className="text-sm font-semibold text-green-900 inline-flex items-center gap-1.5"><CheckCircle2 className="h-4 w-4" />Rapport getekend{g.door ? ` door ${g.door}` : ''} · {dagKort(g.op)}{g.via && g.via !== 'app' ? ` (${viaLabel(g.via)?.toLowerCase()}${g.bestelbon ? ` ${g.bestelbon}` : ''})` : ''}</p>
        {g.workflows.length > 0 && <ul className="text-sm text-green-900 space-y-0.5">{g.workflows.map((w) => <li key={w.id} className="flex justify-between gap-2"><span>{w.naam}</span>{w.prijs ? <span className="tabular-nums">{eur(w.prijs)}</span> : null}</li>)}</ul>}
        {g.workflows.length > 0 && <p className="text-xs text-green-900">Samen {eur(g.totaal)} excl. btw.{deal.fase !== 'won' ? ' De deal kan naar Closed Won.' : ''}</p>}
        {g.notitie && <p className="text-xs text-green-900/80">{g.notitie}</p>}
        {g.via && g.via !== 'app' && deal.fase !== 'won' && <button type="button" onClick={terug} className="text-xs text-gray-500 underline">Terugzetten</button>}
      </section>
    )
  }
  if (!altijd && !r.afgerond && !['audit', 'opvolgen_rapport'].includes(deal.fase)) return null
  const laatste = r.links[0] ?? null
  return (
    <section className="rounded-xl border border-blue-100 p-3.5 space-y-2.5">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-sm font-semibold flex-1 inline-flex items-center gap-1.5"><PenLine className="h-4 w-4" />Rapport laten tekenen</span>
        {r.afgerond && <MailComposer context={{ type: 'ngs_rapport', dealId: deal.id }} label={laatste ? 'Opnieuw sturen' : 'Rapport naar de klant'} className="btn-primary !py-1 !text-xs" onSent={ververs} />}
      </div>
      {!r.afgerond
        ? <p className="text-xs text-gray-600">Rond het rapport eerst af. Daarna stuur je de klant een persoonlijke link: hij kiest de workflows en tekent.</p>
        : laatste
          ? <p className="text-xs text-gray-700">Gestuurd naar {laatste.email ?? 'de klant'} op {tijdstip(laatste.created_at)} · {r.stand === 'geopend' ? 'geopend door de klant' : 'nog niet geopend'}</p>
          : <p className="text-xs text-gray-600">De klant kiest in de link welke workflows hij neemt en tekent. Pas dan kan de deal naar Closed Won.</p>}
      {!buiten ? (
        <button type="button" onClick={() => setBuiten(true)} className="text-xs text-gray-500 underline">Getekend buiten de app?</button>
      ) : (
        <div className="rounded-lg border border-gray-200 bg-white p-3 space-y-2.5">
          <BuitenAppVelden v={v} zet={(p) => setV((x) => ({ ...x, ...p }))} />
          {r.workflows.length > 0 && (
            <div className="space-y-1">
              <span className={lbl}>Welke workflows neemt de klant?</span>
              {r.workflows.map((w) => (
                <label key={w.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={gekozen.has(w.id)} onChange={(e) => { const n = new Set(gekozen); if (e.target.checked) n.add(w.id); else n.delete(w.id); setKies(n) }} />
                  <span className="flex-1">{w.naam}</span>{w.prijs ? <span className="text-xs tabular-nums text-gray-600">{eur(w.prijs)}</span> : null}
                </label>
              ))}
            </div>
          )}
          <div className="flex gap-2">
            <button type="button" onClick={bewaarBuiten} disabled={bezig || !v.via || (v.via === 'bestelbon' && !v.bestelbon.trim()) || (r.workflows.length > 0 && !gekozen.size)} className="btn-primary !py-1.5 !text-sm">{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Bewaren</button>
            <button type="button" onClick={() => setBuiten(false)} className="btn-secondary !py-1.5 !text-sm">Annuleren</button>
          </div>
        </div>
      )}
    </section>
  )
}
