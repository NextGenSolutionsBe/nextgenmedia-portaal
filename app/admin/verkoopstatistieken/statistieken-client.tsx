'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { CalendarCheck, Clock, Loader2, Phone, PhoneOff, Trophy } from 'lucide-react'
import { MAANDEN, urenTekst } from '@/lib/bellijsten/model'
import type { StatsAntwoord } from '@/lib/bellijsten/server'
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
  const periode = data ? (data.maand ? `${MAANDEN[data.maand - 1]} ${data.jaar}` : String(data.jaar)) : ''
  const nogNiet = data ? new Date().toISOString().slice(0, 10) < data.start : false
  const metGeld = data?.waardePerPersoon !== null && data?.waardePerPersoon !== undefined

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold">Verkoopstatistieken</h1>
          <p className="text-sm text-gray-500">Cold calling, telt vanaf 1 januari 2027.</p>
        </div>
        <Link href="/admin/bellijsten" className="btn-secondary"><Phone className="h-4 w-4" />Bellijsten</Link>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="tab-strook" role="tablist" aria-label="Jaar">
          {(data?.jaren ?? (jaar ? [jaar] : [])).map((j) => (
            <button key={j} type="button" role="tab" aria-selected={jaar === j} onClick={() => setJaar(j)} className="tab-pil">{j}</button>
          ))}
        </div>
        <select className="input-base w-auto py-2 text-sm" value={maand} onChange={(e) => setMaand(Number(e.target.value))} aria-label="Maand">
          <option value={0}>Heel het jaar</option>
          {MAANDEN.map((m, i) => <option key={m} value={i + 1}>{m.charAt(0).toUpperCase() + m.slice(1)}</option>)}
        </select>
        <select className="input-base w-auto py-2 text-sm" value={persoon} onChange={(e) => setPersoon(e.target.value)} aria-label="Wie">
          <option value="">Iedereen</option>
          {(data?.personen ?? []).map((p) => <option key={p.sleutel} value={p.sleutel}>{p.naam}</option>)}
        </select>
        {laden && <Loader2 className="h-4 w-4 animate-spin text-gray-400" />}
      </div>

      {fout && <div className="card-base text-sm text-red-700">{fout}</div>}
      {!data && !fout && <div className="py-16 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>}
      {data && t && (
        <>
          {nogNiet && <div className="card-base text-sm text-gray-600">De cijfers beginnen op 1 januari 2027. Tot dan blijft alles op nul.</div>}

          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <Tegel icoon={Clock} titel="Uren gebeld" periode={periode} cijfer={urenTekst(t.seconden)} sub="met de belklok" />
            <Tegel icoon={Phone} titel="Cold calls" periode={periode} cijfer={String(t.belletjes)} sub={`${t.gebeld} bedrijven`} />
            <Tegel icoon={CalendarCheck} titel="Afspraken gezet" periode={periode} cijfer={String(t.afspraken)} />
            <Tegel icoon={PhoneOff} titel="Geen hit" periode={periode} cijfer={String(t.geenHit)} sub={`${t.nietOpgenomen} niet opgenomen · ${t.geenInteresse} geen interesse · ${t.terugbellen} terugbellen`} />
            <Tegel icoon={Trophy} titel="Geclosed" periode={periode} cijfer={String(t.gewonnen)} sub={`${t.lopend} lopen nog · ${t.verloren} verloren`} />
          </div>

          <div className="card-base grid grid-cols-2 sm:grid-cols-3 gap-4">
            <Ratio titel="Closing rate" waarde={pct(t.closingRate)} uitleg="geclosed van de afspraken" />
            <Ratio titel="Appointment setting rate" waarde={pct(t.afspraakPerBelletje)} uitleg="afspraken van de cold calls" />
            {metGeld && <Ratio titel="Klantwaarde geclosed" waarde={euro(data.waardeTotaal ?? 0)} uitleg="over de hele looptijd" />}
          </div>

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
                        <td className="table-td text-right tabular-nums">{urenTekst(p.seconden)}</td>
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
