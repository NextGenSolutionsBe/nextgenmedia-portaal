'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, Loader2, Pencil, Trash2 } from 'lucide-react'
import { klantRijen, feedbackRijen, ideeMaanden, type KlantRij } from '@/lib/contentplanning/model'
import { focusRing } from './bouwstenen'
import type { CpData, Doe, Notitie } from './types'
import { MAANDEN, maandNaam } from './types'
import { useEenTegelijk } from '@/lib/een-tegelijk'
import { enkelGewijzigd } from '@/lib/enkel-gewijzigd'

/**
 * Feedback mondeling en Ideeën & concepten (11 dec 2026): per klant een eigen kaart,
 * met dezelfde klantenlijst als Meetings inplannen (klantRijen). Beide bewaren in
 * cp_notities: feedback = soort 'feedback' met klant en maand; ideeën = soort
 * 'kalender' (dezelfde aandachtspunten die vanzelf meegaan bij het genereren van
 * een contentkalender).
 */

const KAART = 'rounded-cp border border-cp-rand bg-cp-vlak'
const KNOP = `inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-xl border border-cp-ink bg-cp-ink text-cp-op-ink text-cp-klein font-semibold hover:opacity-90 disabled:opacity-50 transition-opacity ${focusRing}`
const IKOON = `h-8 w-8 shrink-0 inline-flex items-center justify-center rounded-lg text-cp-zacht hover:bg-cp-achtergrond hover:text-cp-ink ${focusRing}`
const VELD = 'w-full rounded-xl border border-cp-rand bg-cp-vlak px-3 py-2 text-cp-basis placeholder:text-cp-zacht focus:outline-none focus:border-cp-ink resize-y'

const kortDatum = (iso: string) => new Date(iso).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', timeZone: 'Europe/Brussels' })
const maandKort = (ym: string) => `${MAANDEN[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`
const periode = (van: string | null, tot: string | null | undefined) => (van ? (tot && tot !== van ? `${maandKort(van)} t/m ${maandKort(tot)}` : maandKort(van)) : null)

const rijenVan = (data: CpData) => klantRijen({
  klanten: data.klanten, socialKlanten: data.socialKlanten,
  bord_verborgen: data.instellingen.bord_verborgen, meeting_verborgen: data.instellingen.meeting_verborgen, meeting_extra: data.instellingen.meeting_extra,
})

/** Springt naar de kaart van een klant (bv. vanuit een reeks) en licht ze even op. */
function useFocus(focus: string | null | undefined) {
  const [licht, setLicht] = useState<string | null>(null)
  useEffect(() => {
    if (!focus) return
    const el = document.getElementById(`klant-${focus}`)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    setLicht(focus)
    const t = setTimeout(() => setLicht(null), 1800)
    return () => clearTimeout(t)
  }, [focus])
  return licht
}

/** Eén notitie: tekst, wie en wanneer, aanpassen en weghalen. */
function Regel({ n, doe, kanSchrijven, label, weg }: { n: Notitie; doe: Doe; kanSchrijven: boolean; label?: string | null; weg: { tekst: string; icoon: 'vink' | 'vuilbak'; melding: string } }) {
  const [bewerk, setBewerk] = useState(false)
  const [tekst, setTekst] = useState(n.tekst)
  const begin = useRef(n.tekst)
  const [bezig, setBezig] = useState(false)
  const bewaar = useEenTegelijk(async () => {
    if (!tekst.trim()) return
    setBezig(true)
    const r = await doe('notitie.wijzig', { id: n.id, ...enkelGewijzigd({ tekst }, { tekst: begin.current }) }, { melding: 'Aangepast.' })
    setBezig(false)
    if (r) setBewerk(false)
  })
  return (
    <li className="py-2.5 flex items-start gap-2">
      <div className="min-w-0 flex-1">
        {bewerk ? (
          <div className="space-y-2">
            <textarea className={VELD} rows={3} value={tekst} autoFocus aria-label="Aanpassen" onChange={(e) => setTekst(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); bewaar() } if (e.key === 'Escape') { setTekst(n.tekst); setBewerk(false) } }} />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => { setTekst(n.tekst); setBewerk(false) }} className="btn-secondary text-xs">Annuleren</button>
              <button type="button" disabled={bezig || !tekst.trim()} onClick={bewaar} className={KNOP}>{bezig && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Bewaren</button>
            </div>
          </div>
        ) : (
          <>
            {label && <span className="inline-block mb-1 rounded-md bg-cp-achtergrond border border-cp-rand px-1.5 py-0.5 text-[11px] font-semibold">{label}</span>}
            <p className="text-cp-basis whitespace-pre-wrap break-words">{n.tekst}</p>
            <p className="text-cp-klein text-cp-zacht mt-0.5">{n.auteur ?? 'onbekend'} · {kortDatum(n.created_at)}</p>
          </>
        )}
      </div>
      {kanSchrijven && !bewerk && (
        <div className="flex items-center shrink-0 -mr-1">
          <button type="button" onClick={() => { begin.current = n.tekst; setTekst(n.tekst); setBewerk(true) }} className={IKOON} aria-label="Aanpassen" title="Aanpassen"><Pencil className="h-4 w-4" /></button>
          <button type="button" onClick={() => doe('notitie.verwijder', { id: n.id }, { melding: weg.melding })} className={IKOON} aria-label={weg.tekst} title={weg.tekst}>
            {weg.icoon === 'vink' ? <Check className="h-4 w-4" /> : <Trash2 className="h-4 w-4" />}
          </button>
        </div>
      )}
    </li>
  )
}

/** Kaart per klant met bovenaan het invulveld: meteen zien waar je iets noteert. */
function KlantKaart({ rij, notities, doe, kanSchrijven, licht, plaatshouder, nieuw, onKlant, extraVeld, regel }: {
  rij: KlantRij; notities: Notitie[]; doe: Doe; kanSchrijven: boolean; licht: boolean; plaatshouder: string
  nieuw: (tekst: string) => Record<string, unknown>; onKlant: (id: string) => void
  extraVeld?: ReactNode; regel: (n: Notitie) => ReactNode
}) {
  const [tekst, setTekst] = useState('')
  const [bezig, setBezig] = useState(false)
  const veld = useRef<HTMLTextAreaElement>(null)
  const bewaar = useEenTegelijk(async () => {
    if (!tekst.trim() || bezig) return
    setBezig(true)
    const r = await doe('notitie.maak', nieuw(tekst), { melding: `Bewaard bij ${rij.naam}.` })
    setBezig(false)
    if (r) { setTekst(''); veld.current?.focus() }
  })
  return (
    <section id={`klant-${rij.clientId}`} className={`${KAART} p-4 scroll-mt-24 transition-shadow ${licht ? 'ring-2 ring-cp-ink' : ''}`}>
      <div className="flex items-baseline gap-2">
        <button type="button" onClick={() => onKlant(rij.clientId!)} className={`text-cp-kop text-left hover:underline min-w-0 truncate ${focusRing} rounded`}>{rij.naam}</button>
        {notities.length > 0 && <span className="text-cp-klein text-cp-zacht tabular-nums">{notities.length}</span>}
      </div>
      {kanSchrijven && (
        <div className="mt-3 space-y-2">
          <textarea ref={veld} className={VELD} rows={2} value={tekst} placeholder={plaatshouder} aria-label={`${plaatshouder} ${rij.naam}`}
            onChange={(e) => setTekst(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); bewaar() } }} />
          {tekst.trim() && (
            <div className="flex items-center justify-end gap-2 flex-wrap">
              {extraVeld}
              <button type="button" disabled={!tekst.trim() || bezig} onClick={bewaar} className={KNOP}>{bezig && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Bewaren</button>
            </div>
          )}
        </div>
      )}
      {notities.length > 0 && <ul className="mt-2 divide-y divide-cp-rand">{notities.map(regel)}</ul>}
    </section>
  )
}

const GRID = 'grid gap-4 md:grid-cols-2 2xl:grid-cols-3 items-start'

// ── Feedback mondeling: per klant en per maand ─────────────────────────────
export function FeedbackMondeling({ data, doe, maand, focus, onKlant }: { data: CpData; doe: Doe; maand: string; focus?: string | null; onKlant: (id: string) => void }) {
  const kanSchrijven = data.kan.aanpassen || data.kan.beheren
  const licht = useFocus(focus)
  const perKlant = useMemo(() => {
    const m = new Map<string, Notitie[]>()
    for (const n of data.notities) if (n.soort === 'feedback' && n.maand === maand && n.client_id) (m.get(n.client_id) ?? m.set(n.client_id, []).get(n.client_id)!).push(n)
    for (const l of m.values()) l.sort((a, b) => b.created_at.localeCompare(a.created_at))
    return m
  }, [data.notities, maand])
  const rijen = feedbackRijen(rijenVan(data), data.bord, maand, new Set(perKlant.keys()))
  if (!rijen.length) return <p className="text-cp-basis text-cp-zacht">Geen klanten met social media.</p>
  return (
    <div className={GRID}>
      {rijen.map((r) => (
        <KlantKaart key={r.sleutel} rij={r} notities={perKlant.get(r.clientId!) ?? []} doe={doe} kanSchrijven={kanSchrijven} licht={licht === r.clientId} onKlant={onKlant}
          plaatshouder="Feedback noteren" nieuw={(tekst) => ({ client_id: r.clientId, soort: 'feedback', maand, tekst })}
          regel={(n) => <Regel key={n.id} n={n} doe={doe} kanSchrijven={kanSchrijven} weg={{ tekst: 'Verwijderen', icoon: 'vuilbak', melding: 'Feedback verwijderd.' }} />} />
      ))}
    </div>
  )
}

// ── Ideeën & concepten: per klant, tot ze verwerkt zijn ────────────────────
export function IdeeenConcepten({ data, doe, vandaagMaand, focus, onKlant }: { data: CpData; doe: Doe; vandaagMaand: string; focus?: string | null; onKlant: (id: string) => void }) {
  const kanSchrijven = data.kan.aanpassen || data.kan.beheren
  const licht = useFocus(focus)
  const [voorMaand, setVoorMaand] = useState<Record<string, string>>({})
  const maanden = ideeMaanden(vandaagMaand)
  const perKlant = useMemo(() => {
    const m = new Map<string, Notitie[]>()
    for (const n of data.notities) if (n.soort === 'kalender' && n.client_id) (m.get(n.client_id) ?? m.set(n.client_id, []).get(n.client_id)!).push(n)
    // Met een maand eerst (vroegste eerst), dan de rest; telkens het nieuwste bovenaan.
    for (const l of m.values()) l.sort((a, b) => (a.maand ?? '9999').localeCompare(b.maand ?? '9999') || b.created_at.localeCompare(a.created_at))
    return m
  }, [data.notities])
  const rijen = rijenVan(data).filter((r) => !!r.clientId)
  if (!rijen.length) return <p className="text-cp-basis text-cp-zacht">Geen klanten met social media.</p>
  return (
    <div className={GRID}>
      {rijen.map((r) => {
        const cid = r.clientId!
        const keuze = voorMaand[cid] ?? ''
        return (
          <KlantKaart key={r.sleutel} rij={r} notities={perKlant.get(cid) ?? []} doe={doe} kanSchrijven={kanSchrijven} licht={licht === cid} onKlant={onKlant}
            plaatshouder="Idee noteren"
            nieuw={(tekst) => ({ client_id: cid, soort: 'kalender', tekst, maand: keuze || null })}
            extraVeld={
              <select value={keuze} onChange={(e) => setVoorMaand((v) => ({ ...v, [cid]: e.target.value }))} aria-label={`Voor welke maand (${r.naam})`}
                className={`h-9 rounded-xl border border-cp-rand bg-cp-vlak px-2 text-cp-klein ${focusRing}`}>
                <option value="">Geen maand</option>
                {maanden.map((m) => <option key={m} value={m}>{maandNaam(m)}</option>)}
              </select>
            }
            regel={(n) => <Regel key={n.id} n={n} doe={doe} kanSchrijven={kanSchrijven} label={periode(n.maand, n.tot_maand)} weg={{ tekst: 'Verwerkt', icoon: 'vink', melding: 'Verwerkt.' }} />} />
        )
      })}
    </div>
  )
}
