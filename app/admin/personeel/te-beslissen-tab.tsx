'use client'

import { zekerWeten, vraagTekst } from '@/lib/bevestig'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Loader2, Check, X, ExternalLink, Undo2 } from 'lucide-react'
import { PersoonFoto } from '@/components/admin/persoon-foto'
import { STAP_TEKST, STAP2_VENNOOT, volgendeStap, type Stap } from '@/lib/werking/medewerkers'
import { LaadFout } from '@/components/ui/laad-fout'
import { PaginaLink } from '@/components/admin/mijn-modules'

/**
 * Te beslissen (werking versie 3, fase 4), voor de zaakvoerders: verlof,
 * werk ter controle, gemiste deadlines ("Gebroken afspraak registreren?") en de
 * volgende stap na een gebroken afspraak. Niets gebeurt vanzelf: elke regel is een klik.
 */

type Verlof = { id: string; naam: string; van: string; tot: string; notitie: string | null; goedkeurder: string | null; mag: boolean; created_at: string }
type Controle = { id: string; titel: string; href: string | null; label: string; aanvrager_naam: string | null; beoordelaar: string; mag: boolean; teller: number; created_at: string }
type Voorstel = { ref: string; naam: string; titel: string; deadline: string; laatAf: boolean; vennoot: boolean; aantal: number; bron: string }
type StapRij = { id: string; persoon_naam: string | null; titel: string; deadline: string; nieuwe_afspraak: string | null; stap: number; vennoot: boolean; beslist_door: string | null }
type Data = { verlof: Verlof[]; controles: Controle[]; voorstellen: Voorstel[]; stappen: StapRij[]; drempel: number; telperiode: number }

const dag = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('nl-BE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
const dagIso = (iso: string) => dag(new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' }))
const voornaam = (n: string | null | undefined) => (n ?? '').split(' ')[0]
const stapTitel = (s: number, vennoot: boolean) => (s === 2 && vennoot ? STAP2_VENNOOT : STAP_TEKST[s as Stap])

async function post(body: Record<string, unknown>) {
  const r = await fetch('/api/admin/medewerkers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(j.error || 'Mislukt'), { status: r.status })
  return j as Record<string, unknown>
}

/** Iemand was voor (409) of het bestaat niet meer (404): de lijst op het scherm klopt niet meer. */
const verouderd = (e: unknown) => [404, 409].includes((e as { status?: number }).status ?? 0)

export function TeBeslissenTab() {
  const [d, setD] = useState<Data | null>(null)
  const [bezig, setBezig] = useState<string | null>(null)
  const [mislukt, setMislukt] = useState(false)
  const laad = useCallback(() => {
    setMislukt(false)
    fetch('/api/admin/medewerkers?deel=beslissen', { cache: 'no-store' }).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error); setD(j) }).catch((e) => { setMislukt(true); toast.error(e instanceof Error ? e.message : 'Laden mislukt') })
  }, [])
  useEffect(() => { laad() }, [laad])
  const doe = async (sleutel: string, body: Record<string, unknown>, ok?: string) => {
    setBezig(sleutel)
    try { const j = await post(body); if (ok) toast.success(typeof j.tekst === 'string' ? j.tekst : ok); laad(); return true } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt'); if (verouderd(e)) laad(); return false } finally { setBezig(null) }
  }
  if (!d && mislukt) return <LaadFout opnieuw={laad} />
  if (!d) return <div className="card-base py-10 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>
  const niets = !d.verlof.length && !d.controles.length && !d.voorstellen.length && !d.stappen.length

  return (
    <div className="space-y-3">
      {niets && <div className="card-base text-sm text-gray-500 text-center py-8">Niets te beslissen.</div>}

      {d.stappen.length > 0 && (
        <section className="card-base space-y-2">
          <h2 className="font-semibold text-sm">Volgende stap na een gebroken afspraak</h2>
          <ul className="divide-y divide-gray-100">
            {d.stappen.map((s) => {
              const t = stapTitel(s.stap, s.vennoot)
              return (
                <li key={s.id} className="py-2 flex items-start gap-2 flex-wrap text-sm">
                  <PersoonFoto naam={s.persoon_naam ?? ''} maat={28} />
                  <span className="flex-1 min-w-0">
                    <span className="font-medium">{t.titel}: {voornaam(s.persoon_naam)}</span>
                    <span className="block text-xs text-gray-500">{s.stap}e keer in {d.telperiode} dagen · {s.titel} · nieuwe afspraak: {s.nieuwe_afspraak}</span>
                    <span className="block text-xs text-gray-500">{t.uitleg}</span>
                  </span>
                  <span className="flex gap-1.5">
                    <button type="button" disabled={!!bezig} onClick={() => doe(`s${s.id}`, { actie: 'gebroken.stap', id: s.id }, 'Gedaan.')} className="btn-primary !py-1 text-xs">{bezig === `s${s.id}` && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{t.knop}</button>
                    <button type="button" disabled={!!bezig} onClick={async () => { if ((await zekerWeten('Deze registratie ongedaan maken? Het voorstel komt terug.'))) void doe(`o${s.id}`, { actie: 'gebroken.ongedaan', id: s.id }, 'Ongedaan gemaakt.') }} className="btn-secondary !py-1 text-xs" title="Ongedaan maken"><Undo2 className="h-3.5 w-3.5" /></button>
                  </span>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {d.voorstellen.length > 0 && (
        <section className="card-base space-y-2">
          <h2 className="font-semibold text-sm">Gebroken afspraak registreren?</h2>
          <p className="text-xs text-gray-500">De deadline ging voorbij zonder dat de taak af was of verschoven werd. Een vennoot beslist; niets wordt vanzelf geregistreerd.</p>
          <ul className="divide-y divide-gray-100">{d.voorstellen.map((v) => <VoorstelRij key={v.ref} v={v} telperiode={d.telperiode} bezig={bezig} doe={doe} />)}</ul>
        </section>
      )}

      {d.controles.length > 0 && (
        <section className="card-base space-y-2">
          <h2 className="font-semibold text-sm">Ter controle</h2>
          <ul className="divide-y divide-gray-100">{d.controles.map((c) => <ControleRij key={c.id} c={c} drempel={d.drempel} bezig={bezig} doe={doe} />)}</ul>
        </section>
      )}

      {d.verlof.length > 0 && (
        <section className="card-base space-y-2">
          <h2 className="font-semibold text-sm">Verlof</h2>
          <ul className="divide-y divide-gray-100">
            {d.verlof.map((v) => (
              <li key={v.id} className="py-2 flex items-start gap-2 flex-wrap text-sm">
                <PersoonFoto naam={v.naam} maat={28} />
                <span className="flex-1 min-w-0">
                  <span className="font-medium">{v.naam}: {v.van === v.tot ? dag(v.van) : `${dag(v.van)} tot ${dag(v.tot)}`}</span>
                  <span className="block text-xs text-gray-500">Aangevraagd {dagIso(v.created_at)}{v.notitie ? ` · ${v.notitie}` : ''}{v.goedkeurder ? ` · keurt ${voornaam(v.goedkeurder)} goed` : ''}</span>
                </span>
                {v.mag ? (
                  <span className="flex gap-1.5">
                    <button type="button" disabled={!!bezig} onClick={() => doe(`v${v.id}`, { actie: 'verlof.beslis', id: v.id, goedkeuren: true }, 'Verlof goedgekeurd.')} className="btn-primary !py-1 text-xs"><Check className="h-3.5 w-3.5" />Goedkeuren</button>
                    <button type="button" disabled={!!bezig} onClick={async () => { const o = await vraagTekst('Waarom niet? De medewerker ziet dit.', '', { knop: 'Niet goedkeuren' }); if (o !== null) void doe(`v${v.id}`, { actie: 'verlof.beslis', id: v.id, goedkeuren: false, opmerking: o }, 'Niet goedgekeurd.') }} className="btn-secondary !py-1 text-xs"><X className="h-3.5 w-3.5" />Niet goedkeuren</button>
                  </span>
                ) : <span className="text-xs text-gray-500">Wacht op {voornaam(v.goedkeurder)}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

function VoorstelRij({ v, telperiode, bezig, doe }: { v: Voorstel; telperiode: number; bezig: string | null; doe: (s: string, b: Record<string, unknown>, ok?: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false)
  const [afspraak, setAfspraak] = useState('')
  const stap = volgendeStap(v.aantal + 1)
  const t = stapTitel(stap, v.vennoot)
  return (
    <li className="py-2 text-sm space-y-2">
      <div className="flex items-start gap-2 flex-wrap">
        <PersoonFoto naam={v.naam} maat={28} />
        <span className="flex-1 min-w-0">
          <span className="font-medium">{voornaam(v.naam)}: {v.titel}</span>
          <span className="block text-xs text-gray-500">Deadline {dagIso(v.deadline)}{v.laatAf ? ' · pas daarna afgevinkt' : ''}{v.bron === 'overleg' ? ' · belofte uit het weekoverleg' : ''}{v.aantal ? ` · al ${v.aantal} keer in ${telperiode} dagen` : ''}</span>
        </span>
        {!open && (
          <span className="flex gap-1.5">
            <button type="button" disabled={!!bezig} onClick={() => setOpen(true)} className="btn-primary !py-1 text-xs">Registreren</button>
            <button type="button" disabled={!!bezig} onClick={() => doe(`g${v.ref}`, { actie: 'gebroken.beslis', ref: v.ref, registreren: false }, 'Weggezet: geen gebroken afspraak.')} className="btn-secondary !py-1 text-xs">Geen gebroken afspraak</button>
          </span>
        )}
      </div>
      {open && (
        <div className="rounded-xl border border-gray-100 p-3 space-y-2 sm:ml-9">
          <label className="block"><span className="text-xs font-medium text-gray-600">De nieuwe afspraak</span><textarea className="input-base mt-1" rows={2} value={afspraak} onChange={(e) => setAfspraak(e.target.value)} placeholder="Wat spreken we nu af, en tegen wanneer?" autoFocus /></label>
          <p className="text-xs text-gray-500">Daarna stelt de app voor: <b>{t.titel}</b>.</p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpen(false)} className="btn-secondary text-sm">Annuleren</button>
            <button type="button" disabled={!!bezig || afspraak.trim().length < 3} onClick={async () => { if (await doe(`g${v.ref}`, { actie: 'gebroken.beslis', ref: v.ref, registreren: true, nieuwe_afspraak: afspraak }, 'Geregistreerd. De volgende stap staat bovenaan.')) setOpen(false) }} className="btn-primary text-sm">{bezig === `g${v.ref}` && <Loader2 className="h-4 w-4 animate-spin" />}Registreren</button>
          </div>
        </div>
      )}
    </li>
  )
}

function ControleRij({ c, drempel, bezig, doe }: { c: Controle; drempel: number; bezig: string | null; doe: (s: string, b: Record<string, unknown>, ok?: string) => Promise<boolean> }) {
  const [terug, setTerug] = useState(false)
  const [opmerking, setOpmerking] = useState('')
  return (
    <li className="py-2 text-sm space-y-2">
      <div className="flex items-start gap-2 flex-wrap">
        <PersoonFoto naam={c.aanvrager_naam ?? ''} maat={28} />
        <span className="flex-1 min-w-0">
          <span className="font-medium">{c.titel}</span>
          <span className="block text-xs text-gray-500">{c.label} · {voornaam(c.aanvrager_naam)} · {Math.min(c.teller, drempel)} van {drempel} goedgekeurd · sinds {dagIso(c.created_at)}</span>
        </span>
        <span className="flex gap-1.5 flex-wrap">
          {c.href && <PaginaLink knop href={c.href} prefetch={false} className="btn-secondary !py-1 text-xs"><ExternalLink className="h-3.5 w-3.5" />Bekijken</PaginaLink>}
          {c.mag ? <>
            <button type="button" disabled={!!bezig} onClick={() => doe(`c${c.id}`, { actie: 'nakijken.beoordeel', id: c.id, goedkeuren: true }, 'Goedgekeurd. De medewerker verstuurt het nu zelf.')} className="btn-primary !py-1 text-xs"><Check className="h-3.5 w-3.5" />Goedkeuren</button>
            <button type="button" disabled={!!bezig} onClick={() => setTerug(!terug)} className="btn-secondary !py-1 text-xs"><X className="h-3.5 w-3.5" />Terugsturen</button>
          </> : <span className="text-xs text-gray-500">Keurt {voornaam(c.beoordelaar)} goed</span>}
        </span>
      </div>
      {terug && (
        <div className="flex gap-2 sm:ml-9">
          <input className="input-base" value={opmerking} onChange={(e) => setOpmerking(e.target.value)} placeholder="Wat moet er nog gebeuren?" aria-label="Opmerking" autoFocus />
          <button type="button" disabled={!!bezig || opmerking.trim().length < 3} onClick={async () => { if (await doe(`c${c.id}`, { actie: 'nakijken.beoordeel', id: c.id, goedkeuren: false, opmerking }, 'Teruggestuurd.')) setTerug(false) }} className="btn-primary text-sm">Versturen</button>
        </div>
      )}
    </li>
  )
}
