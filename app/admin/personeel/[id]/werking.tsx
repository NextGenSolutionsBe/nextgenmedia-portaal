'use client'

import { zekerWeten, vraagTekst } from '@/lib/bevestig'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Loader2, RotateCcw, Check, X, Thermometer } from 'lucide-react'
import { PersoonKnop } from '@/components/admin/persoon-foto'
import { GROEIFASES, GROEIPAD, NAKIJK_SOORTEN, AFWEZIG_STATUS, verstuurtZelf, type Groeifase, type MedewerkerInstellingen } from '@/lib/werking/medewerkers'

/**
 * Groei en afspraken (werking versie 3, fase 4), in het personeelsdossier, enkel
 * voor de zaakvoerders: groeifase, wie de 1-op-1's doet en het verlof goedkeurt,
 * verlof en ziekte, de eerste keren nakijken en de gebroken afspraken.
 */

type Afwezig = { id: string; soort: 'verlof' | 'ziekte'; van: string; tot: string; notitie: string | null; status: string; beslist_door: string | null; opmerking: string | null; created_at: string }
type Data = {
  personeel: { id: string; voornaam: string; auth_user_id: string | null; groeifase: string | null; groeifase_op: string | null; groeifase_door: string | null; een_op_een_door: string | null; verlof_goedkeurder: string | null; sjabloon: string | null }
  vennoten: { user_id: string; naam: string }[]
  goedkeurder: string | null
  afwezig: Afwezig[]
  tellers: Record<string, number> | null
  drempel: number
  gebroken: { id: string; titel: string; deadline: string; nieuwe_afspraak: string | null; beslist_door: string | null; stap: number | null; stap_gedaan_op: string | null }[]
  telperiode: number
  instellingen: MedewerkerInstellingen
  beoordelaars: { media: string; solutions: string }
  ik: string
}

const dag = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('nl-BE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
const periode = (a: { van: string; tot: string }) => (a.van === a.tot ? dag(a.van) : `${dag(a.van)} tot ${dag(a.tot)}`)
const vandaag = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })

async function post(body: Record<string, unknown>) {
  const r = await fetch('/api/admin/medewerkers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(j.error || 'Mislukt'), { status: r.status })
  return j as Record<string, unknown>
}

/** Iemand was voor (409) of het bestaat niet meer (404): de lijst op het scherm klopt niet meer. */
const verouderd = (e: unknown) => [404, 409].includes((e as { status?: number }).status ?? 0)

export function WerkingTab({ id }: { id: string }) {
  const [d, setD] = useState<Data | null>(null)
  const [fout, setFout] = useState<string | null>(null)
  const [bezig, setBezig] = useState<string | null>(null)
  const laad = useCallback(() => {
    fetch(`/api/admin/medewerkers?deel=dossier&personeel=${id}`, { cache: 'no-store' }).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error); setD(j); setFout(null) }).catch((e) => setFout(e instanceof Error ? e.message : 'Laden mislukt'))
  }, [id])
  useEffect(() => { laad() }, [laad])
  const doe = async (sleutel: string, body: Record<string, unknown>, ok?: string) => {
    setBezig(sleutel)
    try { await post(body); if (ok) toast.success(ok); laad() } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt'); if (verouderd(e)) laad() } finally { setBezig(null) }
  }
  if (fout) return <div className="card-base text-sm text-gray-600">{fout}</div>
  if (!d) return <div className="card-base py-8 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>
  const p = d.personeel
  const pad = p.sjabloon ? GROEIPAD[p.sjabloon] : null
  const naamVan = (u: string | null) => d.vennoten.find((v) => v.user_id === u)?.naam ?? null

  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-500">Enkel voor de zaakvoerders.</p>

      <section className="card-base space-y-2">
        <h3 className="font-semibold text-sm">Groeifase</h3>
        <div className="flex flex-wrap gap-1.5">
          {GROEIFASES.map((g) => {
            const aan = (p.groeifase ?? 'nu') === g.key
            return <button key={g.key} type="button" aria-pressed={aan} disabled={!!bezig} onClick={() => doe('fase', { actie: 'dossier', personeel: id, groeifase: g.key as Groeifase }, `Groeifase: ${g.label}.`)} className={`rounded-full px-3 py-1 text-sm border ${aan ? 'bg-gray-900 text-white border-gray-900' : 'border-gray-200 text-gray-700 hover:border-gray-400'}`}>{g.label}</button>
          })}
        </div>
        {p.groeifase_op && <p className="text-[11px] text-gray-400">Gezet door {p.groeifase_door ?? 'een zaakvoerder'} op {dag(p.groeifase_op)}.</p>}
        {pad ? (
          <ul className="text-sm space-y-1">{GROEIFASES.map((g) => <li key={g.key} className={(p.groeifase ?? 'nu') === g.key ? 'text-gray-900' : 'text-gray-400'}><b>{g.label}:</b> {pad.fases[g.key]}</li>)}</ul>
        ) : <p className="text-xs text-gray-500">Vanaf Daarna verstuurt {p.voornaam} zelf: er wordt niets meer nagekeken. Wat elke fase verder inhoudt, staat bij de rolsjablonen Uitvoerder Media en Uitvoerder Solutions.</p>}
      </section>

      <section className="card-base space-y-3">
        <div>
          <h3 className="font-semibold text-sm">{"Wie doet de 1-op-1's?"}</h3>
          <div className="flex flex-wrap gap-1.5 mt-1.5">
            {d.vennoten.map((v) => <PersoonKnop key={v.user_id} naam={v.naam} label={v.naam.split(' ')[0]} aan={p.een_op_een_door === v.user_id} disabled={!!bezig} onClick={() => doe('eo', { actie: 'dossier', personeel: id, een_op_een_door: p.een_op_een_door === v.user_id ? null : v.user_id }, 'Bewaard.')} />)}
          </div>
        </div>
        <div>
          <h3 className="font-semibold text-sm">Wie keurt het verlof en de aankopen goed?</h3>
          <div className="flex flex-wrap gap-1.5 mt-1.5">
            <button type="button" aria-pressed={!p.verlof_goedkeurder} disabled={!!bezig} onClick={() => doe('vg', { actie: 'dossier', personeel: id, verlof_goedkeurder: null }, 'Bewaard.')} className={`rounded-full px-3 py-1 text-sm border ${!p.verlof_goedkeurder ? 'bg-gray-900 text-white border-gray-900' : 'border-gray-200 text-gray-700'}`}>Wie de 1-op-1 doet</button>
            {d.vennoten.map((v) => <PersoonKnop key={v.user_id} naam={v.naam} label={v.naam.split(' ')[0]} aan={p.verlof_goedkeurder === v.user_id} disabled={!!bezig} onClick={() => doe('vg', { actie: 'dossier', personeel: id, verlof_goedkeurder: v.user_id }, 'Bewaard.')} />)}
          </div>
          <p className="text-[11px] text-gray-500 mt-1">{d.goedkeurder ? `Nu: ${naamVan(d.goedkeurder) ?? 'een vennoot'}.` : 'Nog niemand gekozen: dan kan elke zaakvoerder goedkeuren.'}</p>
        </div>
      </section>

      <Afwezigheid d={d} id={id} bezig={bezig} doe={doe} />

      <section className="card-base space-y-2">
        <h3 className="font-semibold text-sm">De eerste keren nakijken</h3>
        {!p.auth_user_id ? <p className="text-sm text-gray-500">Zonder login verstuurt {p.voornaam} niets vanuit de app.</p>
          : verstuurtZelf(p.groeifase) ? <p className="text-sm text-gray-600">Groeifase {p.groeifase === 'daarna' ? 'Daarna' : 'Op termijn'}: {p.voornaam} verstuurt zelf.</p>
          : (
            <ul className="divide-y divide-gray-100">
              {NAKIJK_SOORTEN.map((s) => {
                const n = d.tellers?.[s.key] ?? 0
                const klaar = n >= d.drempel
                return (
                  <li key={s.key} className="py-1.5 flex items-center gap-2 text-sm flex-wrap">
                    <span className="flex-1 min-w-0">{s.label} <span className="text-gray-500">· keurt {s.tak === 'media' ? d.beoordelaars.media : d.beoordelaars.solutions}</span></span>
                    <span className={`text-xs tabular-nums ${klaar ? 'text-green-800 font-semibold' : 'text-gray-600'}`}>{klaar ? 'Verstuurt zelf' : `${n} van ${d.drempel}`}</span>
                    {n > 0 && <button type="button" disabled={!!bezig} onClick={async () => { if ((await zekerWeten(`De teller voor "${s.label}" terug op nul? Het nakijken begint dan opnieuw.`))) void doe(`t${s.key}`, { actie: 'nakijken.terug', user_id: p.auth_user_id, soort: s.key }, 'Teller teruggezet.') }} className="text-xs inline-flex items-center gap-1 text-gray-500 hover:text-gray-900"><RotateCcw className="h-3 w-3" />Terugzetten</button>}
                  </li>
                )
              })}
            </ul>
          )}
      </section>

      <section className="card-base space-y-2">
        <h3 className="font-semibold text-sm">Gebroken afspraken, laatste {d.telperiode} dagen <span className="text-gray-500 font-normal">· {d.gebroken.length}</span></h3>
        {!d.gebroken.length ? <p className="text-sm text-gray-500">Geen.</p> : (
          <ul className="text-sm space-y-1.5">{d.gebroken.map((g) => <li key={g.id}><span className="font-medium">{g.titel}</span> <span className="text-gray-500">· deadline {dag(new Date(g.deadline).toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' }))} · geregistreerd door {g.beslist_door ?? 'een vennoot'}</span>{g.nieuwe_afspraak && <span className="block text-gray-700">Nieuwe afspraak: {g.nieuwe_afspraak}</span>}</li>)}</ul>
        )}
      </section>
    </div>
  )
}

function Afwezigheid({ d, id, bezig, doe }: { d: Data; id: string; bezig: string | null; doe: (s: string, b: Record<string, unknown>, ok?: string) => Promise<void> }) {
  const [ziek, setZiek] = useState({ van: vandaag(), tot: vandaag(), notitie: '' })
  const [open, setOpen] = useState(false)
  const lijst = d.afwezig
  return (
    <section className="card-base space-y-2">
      <div className="flex items-center gap-2 flex-wrap">
        <h3 className="font-semibold text-sm flex-1">Verlof en ziekte</h3>
        <button type="button" onClick={() => setOpen(!open)} className="btn-secondary !py-1 text-xs"><Thermometer className="h-3.5 w-3.5" />Ziek melden</button>
      </div>
      {open && (
        <div className="rounded-xl border border-gray-100 p-3 space-y-2">
          <p className="text-xs text-gray-500">De medewerker belt vóór {d.instellingen.ziekte.bellen_voor}. In de teamagenda staan die dagen als afwezig.</p>
          <div className="grid gap-2 sm:grid-cols-[1fr_1fr]">
            <label className="block"><span className="text-xs text-gray-600">Van</span><input type="date" className="input-base" value={ziek.van} onChange={(e) => setZiek({ ...ziek, van: e.target.value, tot: ziek.tot < e.target.value ? e.target.value : ziek.tot })} /></label>
            <label className="block"><span className="text-xs text-gray-600">Tot en met</span><input type="date" className="input-base" value={ziek.tot} min={ziek.van} onChange={(e) => setZiek({ ...ziek, tot: e.target.value })} /></label>
          </div>
          <input className="input-base" value={ziek.notitie} onChange={(e) => setZiek({ ...ziek, notitie: e.target.value })} placeholder="Notitie (optioneel, de medewerker ziet dit)" aria-label="Notitie, de medewerker ziet dit" />
          <div className="flex justify-end gap-2"><button type="button" onClick={() => setOpen(false)} className="btn-secondary text-sm">Annuleren</button><button type="button" disabled={!!bezig || !ziek.van || ziek.tot < ziek.van} onClick={async () => { await doe('ziek', { actie: 'ziekte', personeel: id, ...ziek }, 'Ziekte gezet.'); setOpen(false) }} className="btn-primary text-sm">Bewaren</button></div>
        </div>
      )}
      {!lijst.length ? <p className="text-sm text-gray-500">Geen verlof of ziekte.</p> : (
        <ul className="divide-y divide-gray-100">
          {lijst.map((a) => (
            <li key={a.id} className="py-2 flex items-start gap-2 text-sm flex-wrap">
              <span className="flex-1 min-w-0">
                <span className="font-medium">{a.soort === 'ziekte' ? 'Ziek' : 'Verlof'}: {periode(a)}</span>
                <span className="block text-xs text-gray-500">{a.soort === 'verlof' ? AFWEZIG_STATUS[a.status] : 'Afwezig in de teamagenda'}{a.beslist_door ? ` · ${a.beslist_door}` : ''}{a.notitie ? ` · ${a.notitie}` : ''}{a.opmerking ? ` · ${a.opmerking}` : ''}</span>
              </span>
              {a.soort === 'verlof' && a.status === 'aangevraagd' && (!d.goedkeurder || d.goedkeurder === d.ik) && (
                <span className="flex gap-1.5">
                  <button type="button" disabled={!!bezig} onClick={() => doe(`v${a.id}`, { actie: 'verlof.beslis', id: a.id, goedkeuren: true }, 'Verlof goedgekeurd.')} className="btn-primary !py-1 text-xs"><Check className="h-3.5 w-3.5" />Goedkeuren</button>
                  <button type="button" disabled={!!bezig} onClick={async () => { const o = await vraagTekst('Waarom niet? De medewerker ziet dit.', '', { knop: 'Niet goedkeuren' }); if (o !== null) void doe(`v${a.id}`, { actie: 'verlof.beslis', id: a.id, goedkeuren: false, opmerking: o }, 'Niet goedgekeurd.') }} className="btn-secondary !py-1 text-xs"><X className="h-3.5 w-3.5" />Niet goedkeuren</button>
                </span>
              )}
              {a.soort === 'verlof' && a.status === 'aangevraagd' && d.goedkeurder && d.goedkeurder !== d.ik && <span className="text-xs text-gray-500">Wacht op {d.vennoten.find((v) => v.user_id === d.goedkeurder)?.naam.split(' ')[0] ?? 'een vennoot'}</span>}
              {a.soort === 'ziekte' && a.status === 'goedgekeurd' && <button type="button" disabled={!!bezig} onClick={async () => { if ((await zekerWeten('Deze ziekte weghalen (een vergissing)?'))) void doe(`z${a.id}`, { actie: 'ziekte.wijzig', id: a.id, weg: true }, 'Weggehaald.') }} className="text-xs text-gray-500 hover:text-gray-900">Weghalen</button>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
