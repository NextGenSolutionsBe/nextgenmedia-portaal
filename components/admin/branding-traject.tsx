'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { CheckCircle2, Circle, Loader2, Palette, X } from 'lucide-react'
import { toast } from 'sonner'
import { voorschotTeOntvangen, WACHT_LABEL, type WachtOp } from '@/lib/branding/model'
import { eur } from '@/lib/werking/presets'
import { STATUS_INFO, type OpleveringStatus } from '@/lib/opleveringen'
import type { BrandingTraject as Traject, TrajectKort } from '@/lib/branding/server'
import { PaginaLink } from '@/components/admin/mijn-modules'

/**
 * Branding als traject (werking versie 3, fase 6a): de starttoestand als
 * checklist, de verwachte opleverdatum (feedback later dan de termijn schuift
 * de planning op), de facturen van het betaalschema en de opleveringen die
 * erbij horen. Enkel tonen: niets wordt vanzelf verstuurd of ingepland. Het enige
 * wat je hier invult, is de dag waarop het voorschot binnenkwam (zelfde actie als
 * een betaling op de factuur, dus enkel voor wie facturen mag aanpassen): zonder
 * die datum heeft het traject geen startdag.
 */

const vandaag = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
const datum = (d: string | null | undefined) => (d ? new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('nl-BE', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Brussels' }) : '')

export function BrandingTraject({ offerteId, api = 'opleveringen' }: { offerteId: string; api?: 'opleveringen' | 'offertes' }) {
  const [t, setT] = useState<Traject | null | undefined>(undefined)
  const [fout, setFout] = useState(false)
  const [ronde, setRonde] = useState(0)
  const [bezig, setBezig] = useState(false)
  const [mag, setMag] = useState(false)
  const [dag, setDag] = useState(vandaag)
  const [aanpassen, setAanpassen] = useState(false)
  useEffect(() => {
    let weg = false
    fetch(`/api/admin/${api}/branding?offerte=${offerteId}`, { cache: 'no-store' }).then(async (r) => {
      const j = await r.json()
      // 404: deze offerte heeft er echt geen. Lukt het laden niet, dan blijft staan wat er al stond.
      if (!r.ok && r.status !== 404) throw new Error(j.error)
      if (!weg) { setT(j.traject ?? null); setMag(!!j.mag_betaling); setFout(false) }
    }).catch(() => { if (!weg) setFout(true) })
    return () => { weg = true }
  }, [offerteId, api, ronde])
  const zetVoorschot = async (factuurId: string, betaalstatus: 'betaald' | 'niet_betaald') => {
    setBezig(true)
    try {
      const r = await fetch(`/api/admin/invoices/${factuurId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'betaling', betaalstatus, betaald_op: dag }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error ?? 'Dat lukte niet. Probeer het zo opnieuw.')
      setRonde((n) => n + 1); setAanpassen(false)
      if (aanpassen) toast.success('Bewaard.')
      else if (betaalstatus === 'betaald') toast.success('Voorschot ontvangen.', { action: { label: 'Ongedaan maken', onClick: () => void zetVoorschot(factuurId, 'niet_betaald') } })
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Dat lukte niet. Probeer het zo opnieuw.') } finally { setBezig(false) }
  }
  const nietGeladen = fout && <p className="text-sm text-red-700">{t ? 'Het traject kon niet opnieuw geladen worden: hieronder staat nog hoe het was.' : 'Het traject kon niet geladen worden.'} <button type="button" onClick={() => { setFout(false); setRonde((n) => n + 1) }} className="underline">Opnieuw proberen</button></p>
  if (t === undefined) return nietGeladen || <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>
  if (t === null) return <p className="text-sm text-gray-500">Geen aanvaard brandingpakket gevonden bij deze offerte.</p>
  const voorschot = voorschotTeOntvangen(t.facturen)
  const start = t.facturen.find((f) => f.moment === 'start')
  const ontvangen = start?.betaald && start.status === 'verstuurd' ? start : null
  return (
    <div className="space-y-4 text-sm">
      {nietGeladen}
      <div>
        <p className="font-semibold">Branding {t.pakket.naam} · {eur(t.bedrag)}</p>
        <p className="text-xs text-gray-500">{t.offerte.klant ?? ''}{t.offerte.nummer ? ` · ${t.offerte.nummer}` : ''} · {t.pakket.doorlooptijd} · {t.pakket.revisies} revisierondes logo · {t.schema}{t.bevestigd ? '' : ' (voorstel)'}</p>
      </div>

      <section>
        <p className="text-xs font-medium text-gray-600 mb-1.5">Het traject start als dit klaar is</p>
        <ul className="space-y-1.5">
          {t.stappen.map((s) => (
            <li key={s.key} className="flex items-start gap-2">
              {s.klaar ? <CheckCircle2 className="h-4 w-4 text-green-700 mt-0.5 shrink-0" /> : <Circle className="h-4 w-4 text-gray-300 mt-0.5 shrink-0" />}
              <span>
                {s.label}{s.op ? <span className="text-gray-500"> · {datum(s.op)}</span> : null}
                {s.key === 'voorschot' && mag && ontvangen && <> <button type="button" aria-expanded={aanpassen} onClick={() => { setDag(ontvangen.betaald_op ?? vandaag()); setAanpassen(!aanpassen) }} className="text-xs text-gray-500 underline">Aanpassen</button></>}
                {s.uitleg && <span className="block text-xs text-gray-500">{s.key === 'voorschot' && start && !mag ? 'Het voorschot is nog niet ontvangen.' : s.uitleg}{s.key === 'vragenlijst' && t.intake.sjabloon && <> <Link href={t.intake.formulieren} className="underline">Naar Formulieren</Link></>}</span>}
                {s.key === 'voorschot' && mag && (voorschot || (ontvangen && aanpassen)) && (
                  <span className="mt-1 flex flex-wrap items-center gap-2">
                    <input type="date" value={dag} max={vandaag()} onChange={(e) => setDag(e.target.value)} aria-label="Voorschot ontvangen op" className="input-base text-xs !w-auto !py-1 !px-2" />
                    {voorschot && <button type="button" disabled={bezig || !dag || dag > vandaag()} onClick={() => void zetVoorschot(voorschot.factuur_id, 'betaald')} className="btn-secondary !py-1 !text-xs">{bezig && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Voorschot ontvangen</button>}
                    {ontvangen && <button type="button" disabled={bezig || !dag || dag > vandaag()} onClick={() => void zetVoorschot(ontvangen.factuur_id, 'betaald')} className="btn-secondary !py-1 !text-xs">{bezig && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Bewaren</button>}
                    {ontvangen && <button type="button" disabled={bezig} onClick={() => void zetVoorschot(ontvangen.factuur_id, 'niet_betaald')} className="text-xs text-gray-500 underline">Nog niet ontvangen</button>}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-xl border border-gray-200 p-3">
        <p className="text-xs font-medium text-gray-600">Verwachte oplevering</p>
        {t.verwacht ? <p className="font-semibold">{datum(t.verwacht)}</p> : <p className="text-gray-500">Nog niet gestart: eerst alles hierboven in orde.</p>}
        <p className="text-xs text-gray-500 mt-0.5">
          Start {t.start ? datum(t.start) : 'nog niet'} + {t.pakket.weken_tot} weken{t.vertraging.dagen ? ` + ${t.vertraging.dagen} werkdagen vertraging` : ''}. Feedback later dan {t.feedbackWerkdagen} werkdagen schuift de planning evenveel werkdagen op.
        </p>
        {t.vertraging.rondes.some((r) => r.teLaat > 0) && (
          <ul className="mt-1.5 text-xs text-amber-900 space-y-0.5">
            {t.vertraging.rondes.filter((r) => r.teLaat > 0).map((r, i) => <li key={i}>Gedeeld {datum(r.gedeeld)}: {r.antwoord ? `antwoord na ${r.werkdagen} werkdagen` : `${r.werkdagen} werkdagen zonder antwoord`} (+{r.teLaat})</li>)}
          </ul>
        )}
      </section>

      <section>
        <p className="text-xs font-medium text-gray-600 mb-1.5">Facturen van het schema</p>
        {t.facturen.length === 0 ? <p className="text-xs text-gray-500">Nog geen facturen bij Te factureren.</p> : (
          <ul className="divide-y divide-gray-100">
            {t.facturen.map((f) => (
              <li key={f.id} className="py-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="flex-1 min-w-0">{f.titel}</span>
                <span className="tabular-nums">{eur(f.bedrag)}</span>
                <span className={`text-[11px] rounded-full px-2 py-0.5 ${f.wacht_op ? 'bg-blue-50 text-blue-800' : f.status === 'verstuurd' ? 'bg-green-50 text-green-800' : 'bg-gray-100 text-gray-700'}`}>
                  {f.wacht_op ? WACHT_LABEL[f.wacht_op as WachtOp] : f.status === 'verstuurd' ? (f.betaald ? 'Betaald' : 'Gefactureerd') : 'Te factureren'}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-[11px] text-gray-500 mt-1">Versturen blijft altijd een klik in Facturen. Een extra revisieronde kost {eur(t.extraRonde)}.</p>
      </section>

      <section>
        <p className="text-xs font-medium text-gray-600 mb-1.5">Opleveringen</p>
        {t.opleveringen.length === 0 ? <p className="text-xs text-gray-500">Nog geen oplevering gekoppeld. Kies bij een nieuwe oplevering dit brandingtraject (concept of eindoplevering).</p> : (
          <ul className="space-y-1">
            {t.opleveringen.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center gap-2">
                <PaginaLink href={`/admin/opleveringen?oplevering=${o.id}`} klik="underline">{o.titel}</PaginaLink>
                <span className="text-xs text-gray-500">{o.fase === 'concept' ? 'concept' : 'eindoplevering'}</span>
                <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${STATUS_INFO[o.status as OpleveringStatus]?.kleur ?? ''}`}>{STATUS_INFO[o.status as OpleveringStatus]?.team ?? o.status}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

/** Een oplevering aan een brandingtraject van de klant koppelen: welk traject en of het het concept of de eindoplevering is. */
export function BrandingKoppelen({ clientId, offerteId, fase, onChange, disabled }: {
  clientId: string; offerteId: string | null; fase: 'concept' | 'oplevering' | null
  onChange: (v: { offerteId: string | null; fase: 'concept' | 'oplevering' | null; traject: TrajectKort | null }) => void; disabled?: boolean
}) {
  const [trajecten, setTrajecten] = useState<TrajectKort[] | null>(null)
  const [fout, setFout] = useState(false)
  const [ronde, setRonde] = useState(0)
  useEffect(() => {
    setTrajecten(null); setFout(false)
    if (!clientId) return
    let weg = false
    fetch(`/api/admin/opleveringen/branding?client=${clientId}`, { cache: 'no-store' }).then(async (r) => {
      const j = await r.json()
      if (weg) return
      if (r.status >= 500) setFout(true)
      else setTrajecten(j.trajecten ?? [])
    }).catch(() => { if (!weg) setFout(true) })
    return () => { weg = true }
  }, [clientId, ronde])
  if (fout) return <p className="text-sm text-red-700">De brandingtrajecten van deze klant konden niet geladen worden. <button type="button" onClick={() => setRonde((n) => n + 1)} className="underline">Opnieuw proberen</button></p>
  if (!trajecten?.length) return null
  const gekozen = trajecten.find((t) => t.offerteId === offerteId) ?? null
  return (
    <div className="rounded-xl border border-gray-200 p-3 space-y-2">
      <label className="block text-xs font-medium text-gray-600" htmlFor={`branding-${clientId}`}><Palette className="h-3.5 w-3.5 inline -mt-0.5 mr-1" />Hoort bij een brandingtraject</label>
      <select id={`branding-${clientId}`} className="input-base" disabled={disabled} value={offerteId ?? ''}
        onChange={(e) => { const t = trajecten.find((x) => x.offerteId === e.target.value) ?? null; onChange({ offerteId: t?.offerteId ?? null, fase: t ? fase ?? 'concept' : null, traject: t }) }}>
        <option value="">Nee</option>
        {trajecten.map((t) => <option key={t.offerteId} value={t.offerteId}>Branding {t.naam}{t.nummer ? ` · ${t.nummer}` : ''} · {t.revisies} rondes inbegrepen</option>)}
      </select>
      {gekozen && (
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Fase">
          {(['concept', 'oplevering'] as const).map((f) => (
            <button key={f} type="button" role="radio" aria-checked={fase === f} disabled={disabled} onClick={() => onChange({ offerteId, fase: f, traject: gekozen })}
              className={`text-xs font-semibold px-3 py-1.5 rounded-full border ${fase === f ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-200 text-gray-700'}`}>
              {f === 'concept' ? 'Concept' : 'Eindoplevering'}
            </button>
          ))}
          <span className="text-[11px] text-gray-500 self-center">Goedgekeurd = de factuur {fase === 'oplevering' ? 'bij oplevering' : 'na het concept'} staat klaar.</span>
        </div>
      )}
    </div>
  )
}

/** Een extra revisieronde geven: het venster toont wat ze kost. */
export function ExtraRondeKnop({ prijs, bevestigd, onGeef, bezig }: { prijs: number; bevestigd: boolean; onGeef: () => void; bezig?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="underline text-gray-600">+ extra ronde geven</button>
      {open && (
        <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/40" onClick={() => setOpen(false)}>
          <div className="bg-white w-full sm:max-w-sm rounded-t-2xl sm:rounded-2xl shadow-xl p-5 space-y-3" role="dialog" aria-modal="true" aria-label="Extra revisieronde" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold">Extra revisieronde</h3>
              <button type="button" onClick={() => setOpen(false)} aria-label="Sluiten" className="h-8 w-8 rounded-lg hover:bg-gray-100 flex items-center justify-center"><X className="h-4 w-4" /></button>
            </div>
            <p className="text-sm text-gray-700">Een extra ronde kost <b>{eur(prijs)}</b> excl. btw{bevestigd ? '' : ' (voorstel)'}. Zet ze zelf op een factuur; de klant krijgt geen mail.</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setOpen(false)} className="btn-secondary">Annuleer</button>
              <button type="button" disabled={bezig} onClick={() => { onGeef(); setOpen(false) }} className="btn-primary">{bezig && <Loader2 className="h-4 w-4 animate-spin" />}Ronde geven</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
