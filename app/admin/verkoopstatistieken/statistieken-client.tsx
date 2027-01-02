'use client'

import { useCallback, useEffect, useState } from 'react'
import { CalendarCheck, CalendarDays, Clock, Euro, Loader2, Percent, Phone, PhoneCall, PhoneOff, Trophy, X } from 'lucide-react'
import { duurTekst } from '@/lib/bellijsten/model'
import type { StatsAntwoord } from '@/lib/bellijsten/server'
import type { Ranglijst, RanglijstSoort, OmzetCollega, OmzetRij, StatDetail, DetailRij, PersoonCijfers, GeclosedKlant } from '@/lib/bellijsten/stats'
import { PersoonFoto } from '@/components/admin/persoon-foto'
import { cn } from '@/lib/utils'
import { useLaatsteVraag } from '@/lib/laatste-vraag'
import { LaadFout } from '@/components/ui/laad-fout'
import { PaginaLink } from '@/components/admin/mijn-modules'
import { RolCijfer } from '@/components/ui/rol-cijfer'

const EURO = new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
const euro = (n: number) => EURO.format(n).replace(/[  ]/g, ' ')
const pct = (n: number | null) => (n === null ? '–' : `${String(n).replace('.', ',')}%`)
const dag = (ts: string) => new Date(ts).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Brussels' }).replace('.', '')

/**
 * Verkoopstatistieken: per jaar en per maand, vanaf 1 januari 2027. Uren
 * gebeld (belklok), belletjes, afspraken, geen hit, geclosed, closing rate,
 * per persoon, en de klantwaarde van wie via cold calling klant werd.
 */
export function StatistiekenClient() {
  const [jaar, setJaar] = useState<number | null>(null)
  const [maand, setMaand] = useState(0)
  const [persoon, setPersoon] = useState('')
  const [tab, setTab] = useState<'overzicht' | 'omzet'>('overzicht')
  const [data, setData] = useState<StatsAntwoord | null>(null)
  const [laden, setLaden] = useState(true)
  const [fout, setFout] = useState<string | null>(null)
  // Welke tegel open staat, en de rijen erachter (pas geladen bij de eerste klik, per periode en persoon).
  const [open, setOpen] = useState<TegelSoort | null>(null)
  const [detail, setDetail] = useState<{ sleutel: string; d: StatDetail } | null>(null)
  const [detailLaden, setDetailLaden] = useState(false)
  const detailSleutel = `${jaar ?? ''}|${maand}|${persoon}`

  const vraag = useLaatsteVraag()
  const laad = useCallback(() => {
    const geldt = vraag()
    setLaden(true)
    const q = new URLSearchParams({ maand: String(maand) })
    if (jaar) q.set('jaar', String(jaar))
    if (persoon) q.set('persoon', persoon)
    fetch(`/api/admin/verkoopstatistieken?${q}`, { cache: 'no-store' })
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Laden lukte niet.'); return j as StatsAntwoord })
      .then((d) => { if (!geldt()) return; setData(d); setFout(null); if (!jaar) setJaar(d.jaar) })
      .catch((e) => { if (geldt()) setFout(e instanceof Error ? e.message : 'Laden lukte niet.') })
      .finally(() => { if (geldt()) setLaden(false) })
  }, [jaar, maand, persoon, vraag])
  useEffect(() => { laad() }, [laad])

  const nodigDetail = open === 'afspraken' || open === 'geenhit' || open === 'terugbellen'
  useEffect(() => {
    if (!nodigDetail || !jaar || detail?.sleutel === detailSleutel) return
    let weg = false
    setDetailLaden(true)
    const q = new URLSearchParams({ maand: String(maand), jaar: String(jaar), detail: '1' })
    if (persoon) q.set('persoon', persoon)
    fetch(`/api/admin/verkoopstatistieken?${q}`, { cache: 'no-store' })
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Laden lukte niet.'); return j as StatsAntwoord })
      .then((d) => { if (!weg && d.detail) setDetail({ sleutel: detailSleutel, d: d.detail }) })
      .catch(() => { /* het paneel zegt dat het niet lukte */ })
      .finally(() => { if (!weg) setDetailLaden(false) })
    return () => { weg = true }
  }, [nodigDetail, jaar, maand, persoon, detailSleutel, detail?.sleutel])

  const t = data?.totaal
  const periode = data?.periode ?? ''
  const metGeld = data?.waardePerPersoon !== null && data?.waardePerPersoon !== undefined
  // De gekozen persoon: zijn sleutel (ranglijsten) en voornaam (contracten staan op Marco, Bram of Chiara).
  const gekozenNaam = persoon ? data?.personen.find((p) => p.sleutel === persoon)?.naam ?? '' : ''
  const voornaam = gekozenNaam.trim().split(/\s+/)[0]?.toLowerCase() ?? ''
  const isGekozen = (r: { sleutel: string; naam: string }) => !!persoon && (r.sleutel === persoon || (!!voornaam && r.naam.trim().split(/\s+/)[0]?.toLowerCase() === voornaam))
  // Wie nu nog teruggebeld moet worden (los van de periode): de som per persoon.
  const terug = (data?.perPersoon ?? []).reduce((a, p) => ({ aantal: a.aantal + p.openTerugbellen, teLaat: a.teLaat + p.teLaat }), { aantal: 0, teLaat: 0 })

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold">Verkoopstatistieken</h1>
          <p className="text-sm text-gray-500">Cold calling per jaar. December 2026 telt mee bij 2027.</p>
        </div>
        <PaginaLink knop href="/admin/bellijsten" className="btn-secondary"><Phone className="h-4 w-4" />Bellijsten</PaginaLink>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="tab-strook" role="tablist" aria-label="Jaar">
          {(data?.jaren ?? (jaar ? [jaar] : [])).map((j) => (
            <button key={j} type="button" role="tab" aria-selected={jaar === j} onClick={() => { setJaar(j); setMaand(0) }} className="tab-pil">{j}</button>
          ))}
        </div>
        <select className="input-base w-auto py-2 text-sm" value={maand} onChange={(e) => setMaand(Number(e.target.value))} aria-label="Maand">
          <option value={0}>Heel het jaar</option>
          {(data?.maanden ?? []).map((m) => <option key={m.waarde} value={m.waarde}>{m.label}</option>)}
        </select>
        <select className="input-base w-auto py-2 text-sm" value={persoon} onChange={(e) => setPersoon(e.target.value)} aria-label="Werknemer">
          <option value="">Iedereen</option>
          {(data?.personen ?? []).map((p) => <option key={p.sleutel} value={p.sleutel}>{p.naam}</option>)}
        </select>
        {laden && <Loader2 className="h-4 w-4 animate-spin text-gray-400" />}
        {data?.omzet && (
          <div className="tab-strook ml-auto" role="tablist" aria-label="Weergave">
            <button type="button" role="tab" aria-selected={tab === 'overzicht'} onClick={() => setTab('overzicht')} className="tab-pil">Overzicht</button>
            <button type="button" role="tab" aria-selected={tab === 'omzet'} onClick={() => setTab('omzet')} className="tab-pil">Omzet per collega</button>
          </div>
        )}
      </div>

      {fout && <LaadFout opnieuw={laad} tekst={fout} />}
      {!data && !fout && <div className="py-16 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>}
      {!fout && data && data.omzet && tab === 'omzet' && <OmzetTab omzet={data.omzet} periode={periode} isGekozen={isGekozen} persoon={gekozenNaam} />}
      {/* Niet te laden: niet de cijfers van een andere periode of persoon laten staan. */}
      {!fout && data && t && (tab === 'overzicht' || !data.omzet) && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
            <Tegel icoon={Clock} titel="Uren gebeld" periode={periode} cijfer={duurTekst(t.seconden)} sub="met de belklok" actief={open === 'uren'} onKlik={() => setOpen(open === 'uren' ? null : 'uren')} />
            <Tegel icoon={Phone} titel="Cold calls" periode={periode} cijfer={String(t.belletjes)} sub={`${t.terugbellen} later terugbellen · ${t.nietOpgenomen} niet opgenomen (telt niet)`} actief={open === 'calls'} onKlik={() => setOpen(open === 'calls' ? null : 'calls')} />
            <Tegel icoon={CalendarCheck} titel="Afspraken gezet" periode={periode} cijfer={String(t.afspraken)} sub="ingepland in de agenda" actief={open === 'afspraken'} onKlik={() => setOpen(open === 'afspraken' ? null : 'afspraken')} />
            <Tegel icoon={PhoneOff} titel="Geen hit" periode={periode} cijfer={String(t.geenHit)} sub={`${t.geenInteresse} geen interesse · ${t.verloren} afspraak zonder resultaat`} actief={open === 'geenhit'} onKlik={() => setOpen(open === 'geenhit' ? null : 'geenhit')} />
            <Tegel icoon={Trophy} titel="Geclosed" periode={periode} cijfer={String(t.gewonnen)} sub={`contract getekend · ${t.lopend} lopen nog`} actief={open === 'geclosed'} onKlik={() => setOpen(open === 'geclosed' ? null : 'geclosed')} />
            <Tegel icoon={PhoneCall} titel="Terugbellen" periode="nu" cijfer={String(terug.aantal)} sub={terug.teLaat ? `${terug.teLaat} te laat · nog terug te bellen` : 'nog terug te bellen'} actief={open === 'terugbellen'} onKlik={() => setOpen(open === 'terugbellen' ? null : 'terugbellen')} />
          </div>

          {open && (
            <DetailPaneel soort={open} periode={periode} perPersoon={data.perPersoon} geclosed={data.geclosed}
              detail={detail?.sleutel === detailSleutel ? detail.d : null} laden={detailLaden} onSluit={() => setOpen(null)} />
          )}

          <div className="card-base grid grid-cols-2 sm:grid-cols-3 gap-4">
            <Ratio titel="Closing rate" waarde={pct(t.closingRate)} uitleg="geclosed van de afspraken" />
            <Ratio titel="Appointment setting rate" waarde={pct(t.afspraakPerBelletje)} uitleg="afspraken van de cold calls" />
            {metGeld && <Ratio titel="Klantwaarde geclosed" waarde={euro(data.waardeTotaal ?? 0)} uitleg="over de hele looptijd" />}
          </div>

          <section className="space-y-2">
            <h2 className="label-mono">Ranglijst · {periode}</h2>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
              {data.ranglijst.map((r) => <RanglijstKaart key={r.soort} lijst={r} isGekozen={isGekozen} />)}
            </div>
          </section>

          <section className="space-y-2">
            <h2 className="label-mono">Per persoon</h2>
            {data.perPersoon.length === 0 ? <div className="card-base empty-state">Nog niets in {periode}.</div> : (
              <div className="card-base p-0 overflow-hidden"><div className="overflow-x-auto">
                <table className="w-full min-w-[820px]">
                  <thead className="border-b border-gray-100 bg-gray-50/60">
                    <tr>
                      <th className="table-th">Wie</th><th className="table-th text-right">Uren gebeld</th><th className="table-th text-right">Cold calls</th>
                      <th className="table-th text-right">Afspraken</th><th className="table-th text-right">Geen hit</th><th className="table-th text-right">Geclosed</th>
                      <th className="table-th text-right">Closing rate</th><th className="table-th text-right">Terug te bellen</th>
                      {metGeld && <th className="table-th text-right">Klantwaarde</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {data.perPersoon.map((p) => (
                      <tr key={p.sleutel}>
                        <td className="table-td"><span className="inline-flex items-center gap-2"><PersoonFoto naam={p.naam} maat={26} />{p.naam}</span></td>
                        <td className="table-td text-right tabular-nums whitespace-nowrap">{duurTekst(p.seconden)}</td>
                        <td className="table-td text-right tabular-nums">{p.belletjes}</td>
                        <td className="table-td text-right tabular-nums font-semibold">{p.afspraken}</td>
                        <td className="table-td text-right tabular-nums">{p.geenHit}</td>
                        <td className="table-td text-right tabular-nums font-semibold">{p.gewonnen}</td>
                        <td className="table-td text-right tabular-nums">{pct(p.closingRate)}</td>
                        <td className="table-td text-right tabular-nums">{p.openTerugbellen}{p.teLaat > 0 && <span className="text-red-600 text-xs"> ({p.teLaat} te laat)</span>}</td>
                        {metGeld && <td className="table-td text-right tabular-nums">{euro(data.waardePerPersoon?.[p.sleutel] ?? 0)}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div></div>
            )}
          </section>

          <section className="space-y-2">
            <h2 className="label-mono">Klant geworden via cold calling</h2>
            {data.geclosed.length === 0 ? <div className="card-base empty-state">Nog geen klanten uit afspraken van {periode}.</div> : (
              <div className="card-base p-0 overflow-hidden"><div className="overflow-x-auto">
                <table className="w-full min-w-[720px]">
                  <thead className="border-b border-gray-100 bg-gray-50/60">
                    <tr>
                      <th className="table-th">Klant</th><th className="table-th">Afspraak gezet door</th><th className="table-th">Geclosed door</th>
                      <th className="table-th">Afspraak</th>{metGeld && <th className="table-th text-right">Klantwaarde (lifetime)</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {data.geclosed.map((g) => (
                      <tr key={g.kaartId}>
                        <td className="table-td font-medium"><PaginaLink href={g.clientId ? `/admin/clients/${g.clientId}` : `/admin/opdrachten?opdracht=${g.kaartId}`} klik="hover:underline">{g.klant}</PaginaLink></td>
                        <td className="table-td">{g.setter}</td>
                        <td className="table-td">{g.closer ?? <span className="text-gray-400">–</span>}</td>
                        <td className="table-td whitespace-nowrap">{dag(g.afspraakOp)}</td>
                        {metGeld && (
                          <td className="table-td text-right">
                            <div className="font-semibold tabular-nums">{euro(g.waarde?.totaal ?? 0)}</div>
                            {g.waarde && g.waarde.teFactureren > 0 && <div className="text-[11px] text-gray-500 tabular-nums">{euro(g.waarde.gefactureerd)} gefactureerd</div>}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div></div>
            )}
            {metGeld && data.geclosed.length > 0 && <p className="text-[11px] text-gray-500">Klantwaarde = alles wat de klant bij ons afnam en nog afneemt (gefactureerd en te factureren, ook latere projecten), excl. btw, uit Facturen.</p>}
          </section>
        </>
      )}
    </div>
  )
}

function Tegel({ icoon: Icoon, titel, periode, cijfer, sub, actief, onKlik }: { icoon: React.ElementType; titel: string; periode: string; cijfer: string; sub?: string; actief?: boolean; onKlik?: () => void }) {
  const inhoud = (
    <>
      <div className="tegel-kop">
        <span className="icoon-chip"><Icoon className="h-4 w-4" /></span>
        <span className="tegel-titel">{titel}</span>
        <span className="tegel-periode hidden 2xl:inline">{periode}</span>
      </div>
      <div className="tegel-cijfer whitespace-nowrap !text-lg sm:!text-[26px]"><RolCijfer tekst={cijfer} /></div>
      {sub && <div className={cn('text-xs text-gray-500 -mt-1 leading-snug')}>{sub}</div>}
    </>
  )
  if (!onKlik) return <div className="tegel">{inhoud}</div>
  return (
    <button type="button" onClick={onKlik} aria-expanded={!!actief} title="Klik voor wie en wat"
      className={cn('tegel text-left w-full transition-shadow hover:shadow-md', actief && 'ring-2 ring-gray-900')}>{inhoud}</button>
  )
}

type TegelSoort = 'uren' | 'calls' | 'afspraken' | 'geenhit' | 'geclosed' | 'terugbellen'

const TITELS: Record<TegelSoort, string> = {
  uren: 'Uren gebeld per persoon', calls: 'Cold calls per persoon', afspraken: 'Afspraken gezet', geenhit: 'Geen hit', geclosed: 'Geclosed', terugbellen: 'Nog terug te bellen',
}
const leadLink = (r: Pick<DetailRij, 'leadId' | 'lijstId'>) => `/admin/bellijsten?lijst=${r.lijstId ?? ''}&lead=${r.leadId}`
const dagUur = (d: string, uur: string | null) => `${new Date(`${d}T12:00:00Z`).toLocaleDateString('nl-BE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Brussels' }).replace('.', '')}${uur ? ` ${uur.slice(0, 5)}` : ''}`

/** Hoeveel per persoon, meeste eerst. */
function PerWie({ rijen, extra }: { rijen: { wie: string }[]; extra?: (wie: string) => string | null }) {
  const per = new Map<string, number>()
  for (const r of rijen) per.set(r.wie, (per.get(r.wie) ?? 0) + 1)
  const lijst = [...per].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  if (!lijst.length) return null
  return (
    <div className="flex flex-wrap gap-2">
      {lijst.map(([wie, n]) => (
        <span key={wie} className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-white pl-1 pr-2.5 py-0.5 text-sm">
          <PersoonFoto naam={wie} maat={20} />{wie}<b className="tabular-nums">{n}</b>{extra?.(wie) && <span className="text-xs text-red-600">{extra(wie)}</span>}
        </span>
      ))}
    </div>
  )
}

/** Wat achter een tegel zit: per persoon, en de leads zelf met een link naar de bellijst. */
function DetailPaneel({ soort, periode, perPersoon, geclosed, detail, laden, onSluit }: {
  soort: TegelSoort; periode: string; perPersoon: PersoonCijfers[]; geclosed: GeclosedKlant[]; detail: StatDetail | null; laden: boolean; onSluit: () => void
}) {
  const leeg = (t: string) => <div className="text-sm text-gray-500 py-3">{t}</div>
  let inhoud: React.ReactNode
  if (soort === 'uren' || soort === 'calls') {
    const rij = perPersoon.filter((p) => (soort === 'uren' ? p.seconden : p.belletjes + p.nietOpgenomen) > 0)
      .sort((a, b) => (soort === 'uren' ? b.seconden - a.seconden : b.belletjes - a.belletjes) || a.naam.localeCompare(b.naam))
    const max = Math.max(1, ...rij.map((p) => (soort === 'uren' ? p.seconden : p.belletjes)))
    inhoud = !rij.length ? leeg(`Nog niets in ${periode}.`) : (
      <ol className="space-y-3">
        {rij.map((p, i) => {
          const w = soort === 'uren' ? p.seconden : p.belletjes
          return (
            <li key={p.sleutel} className="flex items-center gap-3">
              <span className="w-5 text-right text-xs text-gray-400 tabular-nums">{i + 1}</span><PersoonFoto naam={p.naam} maat={28} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-medium truncate">{p.naam}</span>
                  <span className="font-semibold tabular-nums whitespace-nowrap">{soort === 'uren' ? duurTekst(p.seconden) : `${p.belletjes} cold calls`}</span>
                </div>
                <div className="mt-1 h-1.5 rounded-full bg-gray-100 overflow-hidden"><div className="h-full rounded-full bg-gray-900" style={{ width: `${Math.max(2, (w / max) * 100)}%` }} /></div>
                {soort === 'calls' && <div className="text-[11px] text-gray-500 mt-0.5">{p.afspraken} afspraak · {p.terugbellen} later terugbellen · {p.geenInteresse} geen interesse · {p.nietOpgenomen} niet opgenomen (telt niet)</div>}
              </div>
            </li>
          )
        })}
      </ol>
    )
  } else if (soort === 'geclosed') {
    inhoud = !geclosed.length ? leeg(`Nog geen klanten uit afspraken van ${periode}.`) : (
      <div className="space-y-3">
        <PerWie rijen={geclosed.map((g) => ({ wie: g.closer ?? 'Onbekend' }))} />
        <ul className="divide-y divide-gray-100">
          {geclosed.map((g) => (
            <li key={g.kaartId} className="py-2 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-sm">
              <PaginaLink href={g.clientId ? `/admin/clients/${g.clientId}` : `/admin/opdrachten?opdracht=${g.kaartId}`} className="font-medium" klik="hover:underline">{g.klant}</PaginaLink>
              <span className="text-gray-600">geclosed door <b className="font-medium text-gray-900">{g.closer ?? 'onbekend'}</b></span>
              <span className="text-gray-500">afspraak gezet door {g.setter} op {dag(g.afspraakOp)}</span>
            </li>
          ))}
        </ul>
      </div>
    )
  } else if (!detail) {
    inhoud = laden ? <div className="py-6 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div> : leeg('Laden lukte niet. Klik nog eens op de tegel.')
  } else if (soort === 'afspraken') {
    inhoud = !detail.afspraken.length ? leeg(`Geen afspraken in ${periode}.`) : (
      <div className="space-y-3">
        <PerWie rijen={detail.afspraken} />
        <ul className="divide-y divide-gray-100">
          {detail.afspraken.map((r) => (
            <li key={r.leadId} className="py-2 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-sm">
              <PaginaLink href={leadLink(r)} className="font-medium" klik="hover:underline">{r.naam}</PaginaLink>
              <span className="text-gray-600">gezet door <b className="font-medium text-gray-900">{r.wie}</b> op {dag(r.op)}</span>
              {r.andereWeg && <span className="text-[11px] rounded-full bg-gray-100 px-2 py-0.5 text-gray-600">via een andere weg</span>}
              <span className={cn('text-[11px] rounded-full px-2 py-0.5', r.uitkomst === 'gewonnen' ? 'bg-emerald-50 text-emerald-700' : r.uitkomst === 'verloren' ? 'bg-red-50 text-red-700' : 'bg-gray-100 text-gray-600')}>
                {r.uitkomst === 'gewonnen' ? 'Geclosed' : r.uitkomst === 'verloren' ? 'Verloren' : 'Loopt nog'}
              </span>
            </li>
          ))}
        </ul>
      </div>
    )
  } else if (soort === 'geenhit') {
    inhoud = !detail.geenHit.length ? leeg(`Geen enkele geen hit in ${periode}.`) : (
      <div className="space-y-3">
        <PerWie rijen={detail.geenHit} />
        <ul className="divide-y divide-gray-100">
          {detail.geenHit.map((r, i) => (
            <li key={`${r.leadId}-${i}`} className="py-2 text-sm">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                <PaginaLink href={leadLink(r)} className="font-medium" klik="hover:underline">{r.naam}</PaginaLink>
                <span className="text-gray-600"><b className="font-medium text-gray-900">{r.wie}</b> · {dag(r.op)}</span>
                <span className={cn('text-[11px] rounded-full px-2 py-0.5', r.soort === 'verloren' ? 'bg-red-50 text-red-700' : 'bg-gray-100 text-gray-600')}>{r.soort === 'verloren' ? 'Afspraak, maar verloren' : 'Geen interesse'}</span>
              </div>
              {r.soort === 'geen_interesse' && r.tekst && <div className="text-xs text-gray-500 mt-0.5">{r.tekst}</div>}
            </li>
          ))}
        </ul>
      </div>
    )
  } else {
    const teLaat = new Map<string, number>()
    for (const r of detail.terugbellen) if (r.teLaat) teLaat.set(r.wie, (teLaat.get(r.wie) ?? 0) + 1)
    inhoud = !detail.terugbellen.length ? leeg('Niemand meer om terug te bellen.') : (
      <div className="space-y-3">
        <PerWie rijen={detail.terugbellen} extra={(w) => (teLaat.get(w) ? `${teLaat.get(w)} te laat` : null)} />
        <ul className="divide-y divide-gray-100">
          {detail.terugbellen.map((r) => (
            <li key={r.leadId} className="py-2.5 flex flex-col sm:flex-row sm:items-center gap-2">
              <div className="min-w-0 flex-1 text-sm">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                  <span className={cn('text-xs font-semibold tabular-nums whitespace-nowrap', r.teLaat ? 'text-red-600' : 'text-gray-700')}>{dagUur(r.op, r.uur)}{r.teLaat ? ' · te laat' : ''}</span>
                  <span className="font-medium">{r.naam}</span>
                  {r.contact && <span className="text-gray-600">{r.contact}</span>}
                  {r.telefoon && <a href={`tel:${r.telefoon.replace(/[^\d+]/g, '')}`} className="text-gray-600 hover:text-black tabular-nums">{r.telefoon}</a>}
                  <span className="text-gray-500 inline-flex items-center gap-1"><PersoonFoto naam={r.wie} maat={16} />{r.wie}</span>
                </div>
                {r.tekst && <div className="text-xs text-gray-500 mt-0.5">{r.tekst}</div>}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {r.taakId && <PaginaLink knop href={`/admin/agenda?item=${r.taakId}`} className="btn-secondary text-xs h-8"><CalendarDays className="h-3.5 w-3.5" />In de agenda</PaginaLink>}
                <PaginaLink knop href={leadLink(r)} className="btn-primary text-xs h-8"><Phone className="h-3.5 w-3.5" />Bellen</PaginaLink>
              </div>
            </li>
          ))}
        </ul>
      </div>
    )
  }
  return (
    <section className="card-base !p-4 space-y-3" aria-label={TITELS[soort]}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{TITELS[soort]} <span className="font-normal text-gray-500">· {soort === 'terugbellen' ? 'nu' : periode}</span></h2>
        <button type="button" onClick={onSluit} className="h-8 w-8 rounded-lg flex items-center justify-center text-gray-400 hover:bg-gray-100 hover:text-black" aria-label="Sluiten"><X className="h-4 w-4" /></button>
      </div>
      {inhoud}
    </section>
  )
}

function Ratio({ titel, waarde, uitleg }: { titel: string; waarde: string; uitleg: string }) {
  return (
    <div className="min-w-0">
      <div className="text-xs font-medium text-gray-500">{titel}</div>
      <div className="text-xl sm:text-2xl font-bold tabular-nums mt-0.5">{waarde}</div>
      <div className="text-[11px] text-gray-500">{uitleg}</div>
    </div>
  )
}

const RANG_ICOON: Record<RanglijstSoort, React.ElementType> = { closer: Trophy, setter: CalendarCheck, calls: Phone, uren: Clock, rate: Percent }
const rangWaarde = (soort: RanglijstSoort, w: number) => (soort === 'uren' ? duurTekst(w) : soort === 'rate' ? pct(w) : String(w))

/** Goud, zilver en brons. */
function Plaats({ n, groot = false }: { n: number; groot?: boolean }) {
  return (
    <span className={cn('inline-flex items-center justify-center rounded-full font-bold tabular-nums shrink-0', groot ? 'h-7 w-7 text-sm' : 'h-5 w-5 text-[11px]',
      n === 1 ? 'bg-amber-300 text-amber-950' : n === 2 ? 'bg-gray-200 text-gray-800' : n === 3 ? 'bg-orange-200 text-orange-900' : 'bg-gray-100 text-gray-600')}>{n}</span>
  )
}

/** Eén ranglijst: de winnaar groot, daaronder plaats 2 en 3. */
function RanglijstKaart({ lijst, isGekozen }: { lijst: Ranglijst; isGekozen: (r: { sleutel: string; naam: string }) => boolean }) {
  const Icoon = RANG_ICOON[lijst.soort]
  const [eerste, ...rest] = lijst.rij
  return (
    <div className="card-base !p-4 flex flex-col gap-3 min-w-0">
      <div className="flex items-start gap-2">
        <span className="icoon-chip shrink-0"><Icoon className="h-4 w-4" /></span>
        <div className="min-w-0"><div className="text-sm font-semibold leading-tight">{lijst.titel}</div><div className="text-[11px] text-gray-500 leading-snug">{lijst.uitleg}</div></div>
      </div>
      {!eerste ? <div className="text-sm text-gray-400 py-3">Nog niemand.</div> : (
        <>
          <div className={cn('flex items-center gap-3 rounded-xl bg-amber-50/70 p-2.5', isGekozen(eerste) && 'ring-2 ring-gray-900')}>
            <div className="relative shrink-0"><PersoonFoto naam={eerste.naam} maat={40} /><span className="absolute -bottom-1 -right-1"><Plaats n={1} /></span></div>
            <div className="min-w-0 flex-1"><div className="font-semibold truncate">{eerste.naam}</div><div className="text-lg font-bold tabular-nums leading-tight">{rangWaarde(lijst.soort, eerste.waarde)}</div></div>
          </div>
          {rest.length > 0 && (
            <ol className="space-y-1.5">
              {rest.slice(0, 4).map((r, i) => (
                <li key={r.sleutel} className={cn('flex items-center gap-2 text-sm rounded-lg px-1', isGekozen(r) && 'bg-gray-100')}>
                  <Plaats n={i + 2} /><PersoonFoto naam={r.naam} maat={20} /><span className="truncate flex-1">{r.naam}</span><span className="tabular-nums text-gray-700">{rangWaarde(lijst.soort, r.waarde)}</span>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </div>
  )
}

/** Omzet per collega: getekende contracten, wie ze binnenhaalde, als competitie. */
function OmzetTab({ omzet, periode, isGekozen, persoon }: { omzet: { perCollega: OmzetCollega[]; rijen: OmzetRij[]; totaal: number }; periode: string; isGekozen: (r: { sleutel: string; naam: string }) => boolean; persoon: string }) {
  const ranking = omzet.perCollega
  const max = Math.max(1, ...ranking.map((r) => r.omzet))
  const voornaam = persoon.trim().split(/\s+/)[0]?.toLowerCase() ?? ''
  const rijen = voornaam ? omzet.rijen.filter((r) => r.wie.some((w) => w.toLowerCase() === voornaam)) : omzet.rijen
  const zonderWaarde = omzet.rijen.filter((r) => r.waarde === null).length
  const podium = ranking.slice(0, 3)
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        <Tegel icoon={Euro} titel="Omzet binnengehaald" periode={periode} cijfer={euro(omzet.totaal)} sub="getekende contracten, excl. btw" />
        <Tegel icoon={Trophy} titel="Getekende contracten" periode={periode} cijfer={String(omzet.rijen.length)} sub={zonderWaarde ? `${zonderWaarde} zonder contractwaarde` : 'enkel echte projecten'} />
      </div>

      {ranking.length === 0 ? <div className="card-base empty-state">Nog geen getekende contracten in {periode}.</div> : (
        <>
          <section className="space-y-2">
            <h2 className="label-mono">Podium · {periode}</h2>
            <div className="grid sm:grid-cols-3 gap-3 sm:items-end">
              {podium.map((r, i) => (
                <div key={r.naam} className={cn('card-base flex flex-col items-center text-center gap-2', i === 0 ? 'sm:order-2 !py-7 bg-amber-50/60' : i === 1 ? 'sm:order-1' : 'sm:order-3', isGekozen({ sleutel: '', naam: r.naam }) && 'ring-2 ring-gray-900')}>
                  <div className="relative"><PersoonFoto naam={r.naam} maat={i === 0 ? 64 : 48} /><span className="absolute -bottom-1 -right-1"><Plaats n={i + 1} groot /></span></div>
                  <div className="font-semibold">{r.naam}</div>
                  <div className={cn('font-bold tabular-nums', i === 0 ? 'text-2xl' : 'text-xl')}>{euro(r.omzet)}</div>
                  <div className="text-xs text-gray-500">{r.aantal} {r.aantal === 1 ? 'contract' : 'contracten'}{r.zonderWaarde ? ` · ${r.zonderWaarde} zonder waarde` : ''}</div>
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-2">
            <h2 className="label-mono">Ranglijst omzet</h2>
            <ol className="card-base space-y-3">
              {ranking.map((r, i) => (
                <li key={r.naam} className={cn('flex items-center gap-3 rounded-lg', isGekozen({ sleutel: '', naam: r.naam }) && 'bg-gray-50 -mx-2 px-2 py-1')}>
                  <Plaats n={i + 1} /><PersoonFoto naam={r.naam} maat={28} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2"><span className="font-medium truncate">{r.naam}</span><span className="font-semibold tabular-nums whitespace-nowrap">{euro(r.omzet)}</span></div>
                    <div className="mt-1 h-1.5 rounded-full bg-gray-100 overflow-hidden"><div className="h-full rounded-full bg-gray-900" style={{ width: `${Math.max(2, (r.omzet / max) * 100)}%` }} /></div>
                    <div className="text-[11px] text-gray-500 mt-0.5">{r.aantal} {r.aantal === 1 ? 'contract' : 'contracten'}</div>
                  </div>
                </li>
              ))}
            </ol>
            <p className="text-[11px] text-gray-500">Telt bij de verantwoordelijke van het project. Een gezamenlijke lead telt bij Marco en Bram, de waarde half-half. Enkel getekende contracten van echte projecten.</p>
          </section>

          <section className="space-y-2">
            <h2 className="label-mono">Getekende contracten{persoon ? ` · ${persoon}` : ''}</h2>
            {rijen.length === 0 ? <div className="card-base empty-state">Geen getekende contracten van {persoon} in {periode}.</div> : (
              <div className="card-base p-0 overflow-hidden"><div className="overflow-x-auto">
                <table className="w-full min-w-[680px]">
                  <thead className="border-b border-gray-100 bg-gray-50/60">
                    <tr><th className="table-th">Getekend</th><th className="table-th">Klant</th><th className="table-th">Contract</th><th className="table-th">Binnengehaald door</th><th className="table-th text-right">Waarde</th></tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {rijen.map((r) => (
                      <tr key={r.id}>
                        <td className="table-td whitespace-nowrap">{dag(r.getekendOp)}</td>
                        <td className="table-td font-medium">{r.clientId ? <PaginaLink href={`/admin/clients/${r.clientId}`} klik="hover:underline">{r.klant}</PaginaLink> : r.klant}</td>
                        <td className="table-td max-w-[260px]"><PaginaLink href={`/admin/contracts/${r.id}`} className="truncate block" klik="hover:underline">{r.titel}</PaginaLink></td>
                        <td className="table-td">{r.wie.length ? r.wie.join(' en ') : <span className="text-gray-400">–</span>}</td>
                        <td className="table-td text-right tabular-nums font-semibold whitespace-nowrap">{r.waarde !== null ? euro(r.waarde) : <PaginaLink href={`/admin/contracts/${r.id}`} className="text-xs font-normal text-amber-700" klik="hover:underline">Waarde ontbreekt</PaginaLink>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div></div>
            )}
          </section>
        </>
      )}
    </div>
  )
}
