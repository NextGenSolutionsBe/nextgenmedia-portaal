'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Apple, Check, History, Laptop, Loader2, Monitor, MoreHorizontal, Pencil, Plus, Share2, Square, Unlink, X,
} from 'lucide-react'
import { PersoonFoto } from '@/components/admin/persoon-foto'
import { NaarBody } from '@/components/admin/naar-body'
import {
  STATUS_INFO, duurTekst, laatstGezienTekst, laptopStatus, vergelijkVersie,
  type ApparaatKaart, type LaptopStatus, type RemoteOverzicht,
} from '@/lib/remote/model'
import { EINDE_TEKST, type AgentPresence, type EindeReden } from '@/lib/remote/protocol'
import { useLivePresence } from './live'

const API = '/api/admin/remote'

const KLEUR: Record<'groen' | 'blauw' | 'oranje' | 'grijs', { bol: string; tekst: string }> = {
  groen: { bol: 'bg-emerald-500', tekst: 'text-emerald-700' },
  blauw: { bol: 'bg-blue-500', tekst: 'text-blue-700' },
  oranje: { bol: 'bg-amber-500', tekst: 'text-amber-700' },
  grijs: { bol: 'bg-gray-400', tekst: 'text-gray-500' },
}

async function vraag<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } })
  const j = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((j as { error?: string }).error ?? 'Er ging iets mis')
  return j as T
}

export function RemoteClient({ begin }: { begin: RemoteOverzicht }) {
  const [data, setData] = useState(begin)
  const [melding, setMelding] = useState<{ tekst: string; fout?: boolean } | null>(null)
  const [nu, setNu] = useState(() => Date.now())

  const herlaad = useCallback(async () => {
    try { setData(await vraag<RemoteOverzicht>(API)) } catch { /* volgende ronde */ }
  }, [])

  // Database-status om de 30 s (ook voor laptops zonder live kanaal) en bij terugkeren.
  useEffect(() => {
    const t = setInterval(() => { setNu(Date.now()); void herlaad() }, 30_000)
    const zicht = () => { if (document.visibilityState === 'visible') { setNu(Date.now()); void herlaad() } }
    document.addEventListener('visibilitychange', zicht)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', zicht) }
  }, [herlaad])

  const liveIds = useMemo(() => data.apparaten.filter((a) => a.mag_overnemen).map((a) => a.id), [data.apparaten])
  const live = useLivePresence(liveIds)

  // Verandert een sessie live (presence), dan ook de rest van de kaart verversen.
  const sessieSleutel = Object.entries(live).map(([id, p]) => `${id}:${p?.sessie_id ?? ''}`).join('|')
  useEffect(() => { if (sessieSleutel) void herlaad() }, [sessieSleutel, herlaad])

  const meld = (tekst: string, fout = false) => {
    setMelding({ tekst, fout })
    setTimeout(() => setMelding(null), fout ? 9000 : 5000)
  }

  const groepen = useMemo(() => {
    const m = new Map<string, { eigenaar: ApparaatKaart['eigenaar']; eigen: boolean; lijst: ApparaatKaart[] }>()
    for (const a of data.apparaten) {
      const g = m.get(a.eigenaar.id) ?? { eigenaar: a.eigenaar, eigen: a.eigen, lijst: [] }
      g.lijst.push(a)
      m.set(a.eigenaar.id, g)
    }
    return [...m.values()]
  }, [data.apparaten])

  const heeftEigen = data.apparaten.some((a) => a.eigen)

  return (
    <div className="space-y-6 pb-16">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Remote control</h1>
          <p className="mt-1 text-sm text-gray-500">Neem je laptop over vanaf je gsm.</p>
        </div>
        <Link href="/admin/remote/koppelen" className="btn-primary">
          <Plus className="h-4 w-4" /> Laptop koppelen
        </Link>
      </div>

      {!heeftEigen && (
        <div className="card-base flex flex-col items-start gap-3 sm:flex-row sm:items-center">
          <Laptop className="h-8 w-8 shrink-0 text-gray-400" />
          <div className="flex-1 text-sm text-gray-600">
            Je hebt nog geen laptop gekoppeld. Open de koppelpagina op de laptop zelf, installeer NGM Remote en koppel met één klik.
          </div>
          <Link href="/admin/remote/koppelen" className="btn-secondary shrink-0">Laptop koppelen</Link>
        </div>
      )}

      {groepen.map((g) => (
        <section key={g.eigenaar.id} className="space-y-3">
          <div className="flex items-center gap-2">
            <PersoonFoto naam={g.eigenaar.naam} maat={26} />
            <h2 className="label-mono text-gray-500">{g.eigen ? `Mijn laptops` : g.eigenaar.naam}</h2>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {g.lijst.map((a) => (
              <LaptopKaart key={a.id} a={a} presence={a.mag_overnemen ? live[a.id] : undefined} data={data} nu={nu}
                onVeranderd={herlaad} meld={meld} />
            ))}
          </div>
        </section>
      ))}

      {melding && (
        <NaarBody>
          <div role="status" className={`fixed bottom-4 left-1/2 z-[80] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-xl px-4 py-3 text-sm shadow-lg ${melding.fout ? 'bg-red-600 text-white' : 'bg-gray-900 text-white'}`}>
            {melding.tekst}
          </div>
        </NaarBody>
      )}
    </div>
  )
}

function LaptopKaart({ a, presence, data, nu, onVeranderd, meld }: {
  a: ApparaatKaart
  /** undefined = geen live kanaal (geen toegang), null = agent niet op het kanaal. */
  presence: AgentPresence | null | undefined
  data: RemoteOverzicht
  nu: number
  onVeranderd: () => void
  meld: (t: string, fout?: boolean) => void
}) {
  const [menu, setMenu] = useState(false)
  const [venster, setVenster] = useState<'naam' | 'toegang' | 'geschiedenis' | 'ontkoppel' | null>(null)
  const [bezig, setBezig] = useState(false)

  // Live presence gaat voor de databank; zonder kanaal de status van de server.
  const status: LaptopStatus = presence === undefined
    ? a.status
    : laptopStatus(
      { laatst_gezien: a.laatst_gezien, remote_aan: a.remote_aan, vergrendeld: a.vergrendeld, rechten: a.rechten, agent_versie: a.agent_versie },
      { presence, actieveSessie: !!a.sessie, minimumVersie: data.versie.minimum, nu },
    )
  const info = STATUS_INFO[status]
  const kleur = KLEUR[info.kleur]
  const versie = presence?.versie ?? a.agent_versie
  const updateBeschikbaar = !!(versie && data.versie.nieuwste && vergelijkVersie(versie, data.versie.nieuwste) < 0)
  const sessieVanMij = a.sessie?.gebruiker_id === data.ik.id
  const magStarten = a.mag_overnemen && (status === 'klaar' || (status === 'in_sessie' && (a.eigen || sessieVanMij)))
  const OsIcoon = a.platform === 'mac' ? Apple : Monitor

  let uitleg: string = info.uitleg
  if (status === 'offline') uitleg = `Uit of slaapt · laatst gezien ${laatstGezienTekst(a.laatst_gezien, nu)}`
  if (status === 'in_sessie') uitleg = a.sessie ? `In gebruik door ${sessieVanMij ? 'jou' : a.sessie.gebruiker_naam ?? 'iemand'}` : 'In gebruik'

  const stop = async () => {
    if (!a.sessie) return
    setBezig(true)
    try {
      await vraag(`${API}/sessies/${a.sessie.id}/stop`, { method: 'POST', body: JSON.stringify({ reden: 'gestopt_gsm' }) })
      meld('Sessie gestopt')
      onVeranderd()
    } catch (e) { meld((e as Error).message, true) } finally { setBezig(false) }
  }

  return (
    <div className="card-base flex flex-col gap-3">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gray-100">
          <OsIcoon className="h-5 w-5 text-gray-700" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold text-gray-900">{a.naam}</div>
          <div className={`mt-0.5 flex items-center gap-1.5 text-sm font-medium ${kleur.tekst}`}>
            <span className={`h-2 w-2 shrink-0 rounded-full ${kleur.bol} ${status === 'klaar' || status === 'in_sessie' ? 'animate-pulse' : ''}`} />
            {info.label}
          </div>
          <div className="mt-0.5 text-xs text-gray-500">{uitleg}</div>
        </div>
        {(a.mag_beheren || a.mag_overnemen) && (
          <div className="relative">
            <button type="button" aria-label="Meer" onClick={() => setMenu((m) => !m)} className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100">
              <MoreHorizontal className="h-5 w-5" />
            </button>
            {menu && (
              <>
                <button type="button" aria-hidden className="fixed inset-0 z-20 cursor-default" onClick={() => setMenu(false)} />
                <div className="absolute right-0 z-30 mt-1 w-52 overflow-hidden rounded-xl border border-gray-200 bg-white py-1 text-sm shadow-lg">
                  {a.mag_beheren && <MenuKnop icoon={Pencil} label="Hernoemen" onClick={() => { setMenu(false); setVenster('naam') }} />}
                  {a.mag_beheren && <MenuKnop icoon={Share2} label="Toegang delen" onClick={() => { setMenu(false); setVenster('toegang') }} />}
                  <MenuKnop icoon={History} label="Sessiegeschiedenis" onClick={() => { setMenu(false); setVenster('geschiedenis') }} />
                  {a.mag_beheren && <MenuKnop icoon={Unlink} label="Ontkoppelen" gevaar onClick={() => { setMenu(false); setVenster('ontkoppel') }} />}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500">
        <span>{a.platform === 'mac' ? 'Mac' : 'Windows'}{a.os_versie ? ` · ${a.os_versie}` : ''}</span>
        {versie && <span className="label-mono">v{versie}</span>}
        {updateBeschikbaar && <span className="rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-800">Update beschikbaar</span>}
        {a.toegang.length > 0 && <span>Gedeeld met {a.toegang.map((t) => t.naam.split(' ')[0]).join(', ')}</span>}
        {!a.mag_overnemen && <span>Enkel status (geen toegang)</span>}
      </div>

      {a.mag_overnemen && (
        <div className="flex flex-wrap gap-2">
          {magStarten ? (
            <Link href={`/remote/${a.id}`} className="btn-primary flex-1 justify-center">
              {status === 'in_sessie' && !sessieVanMij ? 'Overnemen (stopt de andere sessie)' : status === 'in_sessie' ? 'Terug naar de sessie' : 'Overnemen'}
            </Link>
          ) : (
            <button type="button" disabled className="btn-primary flex-1 justify-center opacity-50">{status === 'in_sessie' ? 'In gebruik' : 'Overnemen'}</button>
          )}
          {a.sessie && (a.eigen || sessieVanMij) && (
            <button type="button" onClick={stop} disabled={bezig} className="btn-secondary">
              {bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Square className="h-4 w-4" />} Stoppen
            </button>
          )}
        </div>
      )}

      {venster === 'naam' && <NaamVenster a={a} sluit={() => setVenster(null)} klaar={() => { setVenster(null); meld('Naam bewaard'); onVeranderd() }} />}
      {venster === 'toegang' && <ToegangVenster a={a} team={data.team} sluit={() => setVenster(null)} veranderd={onVeranderd} meld={meld} />}
      {venster === 'geschiedenis' && <GeschiedenisVenster a={a} sluit={() => setVenster(null)} />}
      {venster === 'ontkoppel' && <OntkoppelVenster a={a} sluit={() => setVenster(null)} klaar={() => { setVenster(null); meld(`${a.naam} is ontkoppeld`); onVeranderd() }} />}
    </div>
  )
}

function MenuKnop({ icoon: Icoon, label, onClick, gevaar }: { icoon: typeof Pencil; label: string; onClick: () => void; gevaar?: boolean }) {
  return (
    <button type="button" onClick={onClick} className={`flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-gray-50 ${gevaar ? 'text-red-600' : 'text-gray-700'}`}>
      <Icoon className="h-4 w-4" /> {label}
    </button>
  )
}

function Venster({ titel, sluit, children }: { titel: string; sluit: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') sluit() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [sluit])
  return (
    <NaarBody>
      <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" onClick={sluit}>
        <div className="max-h-[85vh] w-full overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:max-w-md sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
          <div className="mb-4 flex items-center justify-between gap-3">
            <h3 className="text-lg font-bold text-gray-900">{titel}</h3>
            <button type="button" aria-label="Sluiten" onClick={sluit} className="rounded-lg p-1 text-gray-500 hover:bg-gray-100"><X className="h-5 w-5" /></button>
          </div>
          {children}
        </div>
      </div>
    </NaarBody>
  )
}

function NaamVenster({ a, sluit, klaar }: { a: ApparaatKaart; sluit: () => void; klaar: () => void }) {
  const [naam, setNaam] = useState(a.naam)
  const [bezig, setBezig] = useState(false)
  const [fout, setFout] = useState<string | null>(null)
  const bewaar = async () => {
    setBezig(true); setFout(null)
    try {
      await vraag(`${API}/apparaten/${a.id}`, { method: 'PATCH', body: JSON.stringify({ naam }) })
      klaar()
    } catch (e) { setFout((e as Error).message) } finally { setBezig(false) }
  }
  return (
    <Venster titel="Laptop hernoemen" sluit={sluit}>
      <input className="input-base w-full" value={naam} maxLength={60} autoFocus onChange={(e) => setNaam(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void bewaar() }} />
      {fout && <p className="mt-2 text-sm text-red-600">{fout}</p>}
      <button type="button" onClick={bewaar} disabled={bezig || !naam.trim()} className="btn-primary mt-4 w-full justify-center">
        {bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Bewaren
      </button>
    </Venster>
  )
}

function ToegangVenster({ a, team, sluit, veranderd, meld }: { a: ApparaatKaart; team: RemoteOverzicht['team']; sluit: () => void; veranderd: () => void; meld: (t: string, f?: boolean) => void }) {
  const [met, setMet] = useState(() => new Set(a.toegang.map((t) => t.gebruiker_id)))
  const [bezig, setBezig] = useState<string | null>(null)
  const zet = async (id: string, aan: boolean) => {
    setBezig(id)
    try {
      await vraag(`${API}/apparaten/${a.id}/toegang`, { method: 'POST', body: JSON.stringify({ gebruiker_id: id, actie: aan ? 'geef' : 'neem' }) })
      setMet((s) => { const n = new Set(s); if (aan) n.add(id); else n.delete(id); return n })
      veranderd()
    } catch (e) { meld((e as Error).message, true) } finally { setBezig(null) }
  }
  return (
    <Venster titel="Toegang delen" sluit={sluit}>
      <p className="mb-3 text-sm text-gray-500">Wie je aanduidt, kan {a.naam} ook overnemen. Je kan het altijd weer intrekken.</p>
      {team.length === 0 && <p className="text-sm text-gray-500">Er zijn geen andere teamleden met Remote control.</p>}
      <ul className="divide-y divide-gray-100">
        {team.map((t) => {
          const aan = met.has(t.id)
          return (
            <li key={t.id} className="flex items-center gap-3 py-2.5">
              <PersoonFoto naam={t.naam} maat={28} />
              <span className="flex-1 text-sm text-gray-800">{t.naam}</span>
              <button type="button" onClick={() => zet(t.id, !aan)} disabled={bezig === t.id}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold ${aan ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-700'}`}>
                {bezig === t.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : aan ? 'Heeft toegang' : 'Toegang geven'}
              </button>
            </li>
          )
        })}
      </ul>
    </Venster>
  )
}

type SessieRegel = { id: string; gebruiker_naam: string | null; status: string; gestart_op: string; verbonden_op: string | null; beeindigd_op: string | null; einde_reden: string | null; verbindingstype: string | null }

function GeschiedenisVenster({ a, sluit }: { a: ApparaatKaart; sluit: () => void }) {
  const [lijst, setLijst] = useState<SessieRegel[] | null>(null)
  const [fout, setFout] = useState<string | null>(null)
  useEffect(() => {
    vraag<{ sessies: SessieRegel[] }>(`${API}/sessies?apparaat=${a.id}`).then((r) => setLijst(r.sessies)).catch((e) => setFout((e as Error).message))
  }, [a.id])
  const dt = (iso: string) => new Intl.DateTimeFormat('nl-BE', { timeZone: 'Europe/Brussels', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
  return (
    <Venster titel={`Sessies op ${a.naam}`} sluit={sluit}>
      {fout && <p className="text-sm text-red-600">{fout}</p>}
      {!lijst && !fout && <Loader2 className="h-5 w-5 animate-spin text-gray-400" />}
      {lijst && lijst.length === 0 && <p className="text-sm text-gray-500">Nog geen sessies.</p>}
      {lijst && lijst.length > 0 && (
        <ul className="divide-y divide-gray-100 text-sm">
          {lijst.map((s) => {
            const duur = s.verbonden_op ? (s.beeindigd_op ? Date.parse(s.beeindigd_op) : Date.now()) - Date.parse(s.verbonden_op) : 0
            const reden = s.einde_reden && s.einde_reden in EINDE_TEKST ? EINDE_TEKST[s.einde_reden as EindeReden] : null
            return (
              <li key={s.id} className="py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-gray-800">{s.gebruiker_naam ?? 'Onbekend'}</span>
                  <span className="text-xs text-gray-500">{dt(s.gestart_op)}</span>
                </div>
                <div className="mt-0.5 text-xs text-gray-500">
                  {s.status === 'verbonden' ? 'Loopt nu' : s.status === 'aangevraagd' ? 'Verbinden…' : s.verbonden_op ? `${duurTekst(duur)}` : 'Niet verbonden'}
                  {s.verbindingstype ? ` · ${s.verbindingstype === 'relay' ? 'via relay' : 'rechtstreeks'}` : ''}
                  {reden ? ` · ${reden}` : ''}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </Venster>
  )
}

function OntkoppelVenster({ a, sluit, klaar }: { a: ApparaatKaart; sluit: () => void; klaar: () => void }) {
  const [bezig, setBezig] = useState(false)
  const [fout, setFout] = useState<string | null>(null)
  const doe = async () => {
    setBezig(true); setFout(null)
    try {
      await vraag(`${API}/apparaten/${a.id}`, { method: 'DELETE' })
      klaar()
    } catch (e) { setFout((e as Error).message) } finally { setBezig(false) }
  }
  return (
    <Venster titel={`${a.naam} ontkoppelen?`} sluit={sluit}>
      <p className="text-sm text-gray-600">
        Een lopende sessie stopt, de app op de laptop wist zijn gegevens en niemand kan de laptop nog overnemen. Wil je hem later weer gebruiken, dan koppel je hem opnieuw.
      </p>
      {fout && <p className="mt-2 text-sm text-red-600">{fout}</p>}
      <div className="mt-5 flex gap-2">
        <button type="button" onClick={sluit} className="btn-secondary flex-1 justify-center">Annuleren</button>
        <button type="button" onClick={doe} disabled={bezig} className="btn-danger flex-1 justify-center">
          {bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Unlink className="h-4 w-4" />} Ontkoppelen
        </button>
      </div>
    </Venster>
  )
}
