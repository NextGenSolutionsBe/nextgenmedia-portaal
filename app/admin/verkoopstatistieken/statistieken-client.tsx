'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { CalendarCheck, Clock, Euro, Loader2, Percent, Phone, PhoneOff, Trophy } from 'lucide-react'
import { duurTekst } from '@/lib/bellijsten/model'
import type { StatsAntwoord } from '@/lib/bellijsten/server'
import type { Ranglijst, RanglijstSoort, OmzetCollega, OmzetRij } from '@/lib/bellijsten/stats'
import { PersoonFoto } from '@/components/admin/persoon-foto'
import { cn } from '@/lib/utils'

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

  const laad = useCallback(() => {
    setLaden(true)
    const q = new URLSearchParams({ maand: String(maand) })
    if (jaar) q.set('jaar', String(jaar))
    if (persoon) q.set('persoon', persoon)
    fetch(`/api/admin/verkoopstatistieken?${q}`, { cache: 'no-store' })
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Laden lukte niet.'); return j as StatsAntwoord })
      .then((d) => { setData(d); setFout(null); if (!jaar) setJaar(d.jaar) })
      .catch((e) => setFout(e instanceof Error ? e.message : 'Laden lukte niet.'))
      .finally(() => setLaden(false))
  }, [jaar, maand, persoon])
  useEffect(() => { laad() }, [laad])

  const t = data?.totaal
  const periode = data?.periode ?? ''
  const metGeld = data?.waardePerPersoon !== null && data?.waardePerPersoon !== undefined
  // De gekozen persoon: zijn sleutel (ranglijsten) en voornaam (contracten staan op Marco, Bram of Chiara).
  const gekozenNaam = persoon ? data?.personen.find((p) => p.sleutel === persoon)?.naam ?? '' : ''
  const voornaam = gekozenNaam.trim().split(/\s+/)[0]?.toLowerCase() ?? ''
  const isGekozen = (r: { sleutel: string; naam: string }) => !!persoon && (r.sleutel === persoon || (!!voornaam && r.naam.trim().split(/\s+/)[0]?.toLowerCase() === voornaam))

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold">Verkoopstatistieken</h1>
          <p className="text-sm text-gray-500">Cold calling per jaar. December 2026 telt mee bij 2027.</p>
        </div>
        <Link href="/admin/bellijsten" className="btn-secondary"><Phone className="h-4 w-4" />Bellijsten</Link>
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

      {fout && <div className="card-base text-sm text-red-700">{fout}</div>}
      {!data && !fout && <div className="py-16 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>}
      {data && data.omzet && tab === 'omzet' && <OmzetTab omzet={data.omzet} periode={periode} isGekozen={isGekozen} persoon={gekozenNaam} />}
      {data && t && (tab === 'overzicht' || !data.omzet) && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <Tegel icoon={Clock} titel="Uren gebeld" periode={periode} cijfer={duurTekst(t.seconden)} sub="met de belklok" />
            <Tegel icoon={Phone} titel="Cold calls" periode={periode} cijfer={String(t.belletjes)} sub={`${t.terugbellen} later terugbellen · ${t.nietOpgenomen} niet opgenomen (telt niet)`} />
            <Tegel icoon={CalendarCheck} titel="Afspraken gezet" periode={periode} cijfer={String(t.afspraken)} sub="ingepland in de agenda" />
            <Tegel icoon={PhoneOff} titel="Geen hit" periode={periode} cijfer={String(t.geenHit)} sub={`${t.geenInteresse} geen interesse · ${t.verloren} afspraak zonder resultaat`} />
            <Tegel icoon={Trophy} titel="Geclosed" periode={periode} cijfer={String(t.gewonnen)} sub={`contract getekend · ${t.lopend} lopen nog`} />
          </div>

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
                        <td className="table-td font-medium">{g.clientId ? <Link href={`/admin/clients/${g.clientId}`} className="hover:underline">{g.klant}</Link> : <Link href={`/admin/opdrachten?opdracht=${g.kaartId}`} className="hover:underline">{g.klant}</Link>}</td>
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

function Tegel({ icoon: Icoon, titel, periode, cijfer, sub }: { icoon: React.ElementType; titel: string; periode: string; cijfer: string; sub?: string }) {
  return (
    <div className="tegel">
      <div className="tegel-kop">
        <span className="icoon-chip"><Icoon className="h-4 w-4" /></span>
        <span className="tegel-titel">{titel}</span>
        <span className="tegel-periode hidden xl:inline">{periode}</span>
      </div>
      <div className="tegel-cijfer whitespace-nowrap !text-lg sm:!text-[26px]">{cijfer}</div>
      {sub && <div className={cn('text-xs text-gray-500 -mt-1 leading-snug')}>{sub}</div>}
    </div>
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
                        <td className="table-td font-medium">{r.clientId ? <Link href={`/admin/clients/${r.clientId}`} className="hover:underline">{r.klant}</Link> : r.klant}</td>
                        <td className="table-td max-w-[260px]"><Link href={`/admin/contracts/${r.id}`} className="hover:underline truncate block">{r.titel}</Link></td>
                        <td className="table-td">{r.wie.length ? r.wie.join(' en ') : <span className="text-gray-400">–</span>}</td>
                        <td className="table-td text-right tabular-nums font-semibold whitespace-nowrap">{r.waarde !== null ? euro(r.waarde) : <Link href={`/admin/contracts/${r.id}`} className="text-xs font-normal text-amber-700 hover:underline">Waarde ontbreekt</Link>}</td>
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
