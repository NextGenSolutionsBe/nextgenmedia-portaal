'use client'

import { zekerWeten } from '@/lib/bevestig'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Loader2, Plus, Trash2, Repeat, Check } from 'lucide-react'
import type { Actiepunt } from '@/lib/ritme/model'
import { PersoonKnop } from '@/components/admin/persoon-foto'
import { reeksTekst } from '@/lib/agenda/reeksen'
import { minutenVanUur } from '@/lib/personeel/tijd'
import { enkelGewijzigd } from '@/lib/enkel-gewijzigd'
import { LaadFout } from '@/components/ui/laad-fout'

type Gesprek = { id: string; datum: string; notities: string | null; afspraken: Actiepunt[]; met_naam: string | null }
const dag = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('nl-BE', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })
const vandaag = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })

/**
 * 1-op-1's (verbeterplan fase 7, punt 95): per gesprek de datum, notities en
 * afspraken (wie, wat, aan wie, tegen wanneer). Zichtbaar voor de
 * zaakvoerders, de medewerker (Mijn account) en wie het gesprek voerde.
 * Er wordt niets ingepland.
 */
export function EenOpEenTab({ id }: { id: string }) {
  const [lijst, setLijst] = useState<Gesprek[] | null>(null)
  const [fout, setFout] = useState<string | null>(null)
  const [bewerk, setBewerk] = useState<Gesprek | null>(null)
  const laad = useCallback(() => {
    fetch(`/api/admin/personeel/${id}/een-op-een`, { cache: 'no-store' })
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error); setLijst(j.gesprekken ?? []); setFout(j.fout ?? null) })
      .catch((e) => setFout(e instanceof Error && e.message ? e.message : 'Laden mislukt'))
  }, [id])
  useEffect(() => { laad() }, [laad])
  const bewaar = async (g: Partial<Gesprek> & { weg?: boolean; gezien?: Partial<Gesprek> }) => {
    try {
      const r = await fetch(`/api/admin/personeel/${id}/een-op-een`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(g) })
      const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Bewaren mislukt')
      toast.success(g.weg ? 'Verborgen.' : 'Bewaard.'); setBewerk(null); laad()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren mislukt') }
  }
  if (!lijst && fout) return <LaadFout opnieuw={() => { setFout(null); laad() }} tekst={fout} />
  if (!lijst) return <div className="card-base py-8 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>
  return (
    <div className="space-y-3">
      <VastGesprek id={id} />
      <div className="flex items-center justify-between"><p className="text-sm text-gray-500">Enkel voor de zaakvoerders, de medewerker en wie het gesprek voerde.</p><button type="button" onClick={() => setBewerk({ id: '', datum: vandaag(), notities: '', afspraken: [], met_naam: null })} className="btn-primary text-sm"><Plus className="h-4 w-4" />Gesprek</button></div>
      {fout && <div className="card-base text-sm text-gray-500">{fout}</div>}
      {bewerk && <Formulier key={bewerk.id || 'nieuw'} g={bewerk} onBewaar={bewaar} onAnnuleer={() => setBewerk(null)} />}
      {!lijst.length && !bewerk && !fout && <div className="card-base text-sm text-gray-500 text-center py-6">Nog geen 1-op-1's.</div>}
      {lijst.map((g) => (
        <div key={g.id} className="card-base space-y-1.5">
          <div className="flex items-center gap-2"><span className="font-semibold text-sm flex-1 capitalize">{dag(g.datum)}</span><span className="text-xs text-gray-500">{g.met_naam}</span><button type="button" onClick={() => setBewerk(g)} className="btn-secondary !py-1 text-xs">Aanpassen</button><button type="button" onClick={async () => { if ((await zekerWeten('Dit gesprek verbergen?'))) void bewaar({ id: g.id, weg: true }) }} className="h-7 w-7 rounded-lg hover:bg-gray-100 flex items-center justify-center text-gray-400" aria-label="Verbergen"><Trash2 className="h-3.5 w-3.5" /></button></div>
          {g.notities && <p className="text-sm whitespace-pre-wrap text-gray-800">{g.notities}</p>}
          {g.afspraken.length > 0 && <ul className="text-sm list-disc pl-5">{g.afspraken.map((a) => <li key={a.id}>{a.tekst} <span className="text-gray-500">· {a.wie}{a.aan_wie ? ` aan ${a.aan_wie}` : ''}{a.tegen ? ` · tegen ${a.tegen.split('-').reverse().join('/')}` : ''}</span></li>)}</ul>}
        </div>
      ))}
    </div>
  )
}

function Formulier({ g, onBewaar, onAnnuleer }: { g: Gesprek; onBewaar: (g: Partial<Gesprek> & { gezien?: Partial<Gesprek> }) => void; onAnnuleer: () => void }) {
  const [datum, setDatum] = useState(g.datum)
  const [notities, setNotities] = useState(g.notities ?? '')
  const [afspraken, setAfspraken] = useState<Actiepunt[]>(g.afspraken)
  const [n, setN] = useState({ tekst: '', wie: '', aan_wie: '', tegen: '' })
  const velden = { datum, notities, afspraken }
  const begin = useRef(velden)
  return (
    <div className="card-base space-y-2">
      <input type="date" className="input-base !w-44" value={datum} onChange={(e) => setDatum(e.target.value)} aria-label="Datum" />
      <textarea className="input-base" rows={6} value={notities} onChange={(e) => setNotities(e.target.value)} placeholder="Hoe gaat het, wat loopt goed, wat kan beter, wat heb je nodig?" aria-label="Notities" />
      <div className="label-mono text-gray-500">Afspraken</div>
      <ul className="text-sm space-y-1">{afspraken.map((a) => <li key={a.id} className="flex gap-2"><span className="flex-1">{a.tekst} <span className="text-gray-500">· {a.wie}{a.aan_wie ? ` aan ${a.aan_wie}` : ''}</span></span><button type="button" onClick={() => setAfspraken(afspraken.filter((x) => x.id !== a.id))} className="text-gray-400" aria-label="Weghalen"><Trash2 className="h-3.5 w-3.5" /></button></li>)}</ul>
      <div className="grid gap-2 sm:grid-cols-[1fr_110px_110px_140px_auto]">
        <input className="input-base" value={n.tekst} onChange={(e) => setN({ ...n, tekst: e.target.value })} placeholder="Afspraak" aria-label="Afspraak" />
        <input className="input-base" value={n.wie} onChange={(e) => setN({ ...n, wie: e.target.value })} placeholder="Wie?" aria-label="Wie" />
        <input className="input-base" value={n.aan_wie} onChange={(e) => setN({ ...n, aan_wie: e.target.value })} placeholder="Aan wie?" aria-label="Aan wie" />
        <input type="date" className="input-base" value={n.tegen} onChange={(e) => setN({ ...n, tegen: e.target.value })} aria-label="Tegen wanneer" />
        <button type="button" disabled={n.tekst.trim().length < 3 || !n.wie.trim()} onClick={() => { setAfspraken([...afspraken, { id: crypto.randomUUID(), tekst: n.tekst, wie: n.wie, aan_wie: n.aan_wie || null, tegen: n.tegen || null }]); setN({ tekst: '', wie: '', aan_wie: '', tegen: '' }) }} className="btn-secondary text-sm"><Plus className="h-4 w-4" /></button>
      </div>
      <div className="flex justify-end gap-2"><button type="button" onClick={onAnnuleer} className="btn-secondary text-sm">Annuleren</button><button type="button" onClick={() => onBewaar(g.id ? { id: g.id, ...velden, gezien: begin.current } : velden)} className="btn-primary text-sm">Bewaren</button></div>
    </div>
  )
}

// ── Vast gesprek en punten voor de volgende 1-op-1 (werking versie 3, fase 4) ──

type Vast = {
  personeel: { voornaam: string; auth_user_id: string | null; een_op_een_door: string | null }
  vennoten: { user_id: string; naam: string }[]
  eenOpEen: { vennoot: string | null; laatste: string | null; teLaat: string | null; reeks: { dagen: number[]; van: string; tot: string; interval_weken: number; eind_datum: string | null } | null; punten: { id: string; tekst: string; created_at: string }[] }
  instellingen: { een_op_een: { interval_weken: number; duur_min: number; max_dagen_zonder: number } }
  ik: string
}
const DAG_NAMEN = ['maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag']

/**
 * "Vast gesprek instellen": een voorstel (om de x weken, een halfuur, uit
 * Werking). Het herhalende blok komt pas na de klik in de agenda van beide.
 */
function VastGesprek({ id }: { id: string }) {
  const [d, setD] = useState<Vast | null>(null)
  const [open, setOpen] = useState(false)
  const [bezig, setBezig] = useState(false)
  const [f, setF] = useState({ dag: 2, van: '10:00', interval_weken: 2, duur_min: 30, met: '' })
  // Zoals het lopende gesprek bewaard is: enkel wat je aanpast gaat mee. Nog geen gesprek = alles.
  const begin = useRef<Record<string, unknown>>({})
  const laad = useCallback(() => {
    fetch(`/api/admin/medewerkers?deel=dossier&personeel=${id}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j: Vast | null) => {
      setD(j)
      if (!j) return
      const { reeks, vennoot } = j.eenOpEen, { interval_weken, duur_min } = j.instellingen.een_op_een
      const moment = reeks ? { dag: reeks.dagen[0] ?? 2, van: reeks.van } : {}
      const lopend = reeks && !reeks.eind_datum ? { ...moment, interval_weken: reeks.interval_weken, duur_min: minutenVanUur(reeks.tot) - minutenVanUur(reeks.van) } : null
      setF((x) => ({ ...x, interval_weken, duur_min, met: vennoot ?? j.ik, ...moment, ...lopend }))
      begin.current = lopend ? { ...lopend, met: j.personeel.een_op_een_door } : {}
    }).catch(() => setD(null))
  }, [id])
  useEffect(() => { laad() }, [laad])
  if (!d) return null
  const r = d.eenOpEen.reeks && !d.eenOpEen.reeks.eind_datum ? d.eenOpEen.reeks : null
  const post = async (body: Record<string, unknown>, ok: string) => {
    setBezig(true)
    try {
      const res = await fetch('/api/admin/medewerkers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await res.json().catch(() => ({})); if (!res.ok) throw new Error(j.error || 'Mislukt')
      toast.success(ok); setOpen(false); laad()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') } finally { setBezig(false) }
  }
  const vennoot = d.vennoten.find((v) => v.user_id === d.eenOpEen.vennoot)
  return (
    <div className="card-base space-y-2">
      <div className="flex items-center gap-2 flex-wrap text-sm">
        <Repeat className="h-4 w-4 text-gray-500" />
        <span className="flex-1 min-w-0">
          {r ? <>Vast gesprek: <b>{reeksTekst(r)}</b>{vennoot ? ` met ${vennoot.naam.split(' ')[0]}` : ''}</> : <>Nog geen vast gesprek. Voorstel: om de {d.instellingen.een_op_een.interval_weken} weken, {d.instellingen.een_op_een.duur_min} minuten.</>}
          {d.eenOpEen.teLaat && <span className="block text-xs text-red-700">Al meer dan {d.instellingen.een_op_een.max_dagen_zonder} dagen geen 1-op-1{d.eenOpEen.laatste ? ` (laatste ${dag(d.eenOpEen.laatste)})` : ''}.</span>}
        </span>
        <button type="button" onClick={() => setOpen(!open)} className={r ? 'btn-secondary !py-1 text-xs' : 'btn-primary !py-1 text-xs'}>{r ? 'Aanpassen' : 'Vast gesprek instellen'}</button>
        {r && <button type="button" disabled={bezig} onClick={async () => { if ((await zekerWeten('Het vaste gesprek stoppen? Wat voorbij is, blijft in de agenda.'))) void post({ actie: 'een_op_een.stop', personeel: id }, 'Vast gesprek gestopt.') }} className="text-xs text-gray-500 hover:text-gray-900">Stoppen</button>}
      </div>
      {open && (
        <div className="rounded-xl border border-gray-100 p-3 space-y-2">
          {!d.personeel.auth_user_id && <p className="text-xs text-red-700">{d.personeel.voornaam} heeft nog geen login: het blok kan niet in zijn of haar agenda.</p>}
          <div className="flex flex-wrap gap-1.5">{d.vennoten.map((v) => <PersoonKnop key={v.user_id} naam={v.naam} label={v.naam.split(' ')[0]} aan={f.met === v.user_id} onClick={() => setF({ ...f, met: v.user_id })} />)}</div>
          <div className="grid gap-2 grid-cols-2 sm:grid-cols-4">
            <label className="block"><span className="text-xs text-gray-600">Dag</span><select className="input-base" value={f.dag} onChange={(e) => setF({ ...f, dag: Number(e.target.value) })}>{DAG_NAMEN.map((n, i) => <option key={n} value={i + 1}>{n}</option>)}</select></label>
            <label className="block"><span className="text-xs text-gray-600">Uur</span><input type="time" step={300} className="input-base" value={f.van} onChange={(e) => setF({ ...f, van: e.target.value })} /></label>
            <label className="block"><span className="text-xs text-gray-600">Om de</span><select className="input-base" value={f.interval_weken} onChange={(e) => setF({ ...f, interval_weken: Number(e.target.value) })}>{[...new Set([1, 2, 3, 4, f.interval_weken])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n} {n === 1 ? 'week' : 'weken'}</option>)}</select></label>
            <label className="block"><span className="text-xs text-gray-600">Duur</span><select className="input-base" value={f.duur_min} onChange={(e) => setF({ ...f, duur_min: Number(e.target.value) })}>{[...new Set([15, 30, 45, 60, d.instellingen.een_op_een.duur_min, f.duur_min])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n} min</option>)}</select></label>
          </div>
          <p className="text-[11px] text-gray-500">Het blok komt in de agenda van beiden, privé (anderen zien Bezet). Opnieuw instellen past hetzelfde blok aan.</p>
          <div className="flex justify-end gap-2"><button type="button" onClick={() => setOpen(false)} className="btn-secondary text-sm">Annuleren</button><button type="button" disabled={bezig || !d.personeel.auth_user_id} onClick={() => post({ actie: 'een_op_een.vast', personeel: id, ...enkelGewijzigd(f, begin.current) }, r ? 'Het vaste gesprek is aangepast.' : 'Het vaste gesprek staat in jullie agenda.')} className="btn-primary text-sm">{bezig && <Loader2 className="h-4 w-4 animate-spin" />}In de agenda zetten</button></div>
        </div>
      )}
      {d.eenOpEen.punten.length > 0 && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 p-3">
          <div className="label-mono text-amber-800 mb-1">Op de agenda van de volgende 1-op-1</div>
          <ul className="text-sm space-y-1">{d.eenOpEen.punten.map((pt) => <li key={pt.id} className="flex gap-2"><span className="flex-1">{pt.tekst}</span><button type="button" disabled={bezig} onClick={() => post({ actie: 'punt.besproken', id: pt.id }, 'Besproken.')} className="text-xs inline-flex items-center gap-1 text-amber-900"><Check className="h-3.5 w-3.5" />Besproken</button></li>)}</ul>
          <p className="text-[11px] text-amber-800 mt-1">Een nieuw gesprek bewaren zet deze punten ook op besproken.</p>
        </div>
      )}
    </div>
  )
}
