'use client'

import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, ArrowLeft, CalendarCheck, Check, Clock, Hourglass, Loader2, Video } from 'lucide-react'
import { datumLang, uur, isEmail } from '@/lib/meetings/model'

/**
 * De prospect kiest een vrij moment en vraagt het aan. De server rekent alles opnieuw na;
 * deze pagina toont enkel wat hij teruggeeft (begintijden, nooit iets uit onze agenda).
 */

type Dag = { dag: string; label: string; slots: { start: string; uur: string }[] }
type Stand = {
  merk: 'nextgenmedia' | 'nextgensolutions'; afzender: string | null; voornaam: string | null; verlopen: boolean; duur: number; kanKiezen: boolean
  ontvanger: { naam: string; email: string }
  aanvraag: { status: 'aangevraagd' | 'bevestigd' | 'afgewezen'; starts_at: string; ends_at: string; meet_url: string | null; naam: string; email: string; telefoon: string | null; bericht: string | null } | null
  dagen: Dag[] | null; laadFout: string | null
}

const lbl = 'block text-xs font-medium text-gray-700 mb-1'
const INP = 'w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/15'
const knop = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-black focus-visible:ring-offset-1'
const moment = (iso: string) => `${datumLang(iso)} om ${uur(iso)}`

export function AfspraakClient({ token }: { token: string }) {
  const [stand, setStand] = useState<Stand | null>(null)
  const [laadFout, setLaadFout] = useState<string | null>(null)
  const [stap, setStap] = useState<'stand' | 'tijd' | 'gegevens' | 'klaar'>('stand')
  const [start, setStart] = useState<string | null>(null)
  const [naam, setNaam] = useState('')
  const [email, setEmail] = useState('')
  const [telefoon, setTelefoon] = useState('')
  const [bericht, setBericht] = useState('')
  const [website, setWebsite] = useState('')
  const [bezig, setBezig] = useState(false)
  const [fout, setFout] = useState<string | null>(null)

  const laad = useCallback(async () => {
    setLaadFout(null)
    try {
      const r = await fetch(`/api/afspraak/${encodeURIComponent(token)}`, { cache: 'no-store' })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Laden lukte niet.')
      const s = j as Stand
      setStand(s)
      setNaam((n) => n || s.aanvraag?.naam || s.ontvanger.naam || '')
      setEmail((e) => e || s.aanvraag?.email || s.ontvanger.email || '')
      setTelefoon((t) => t || s.aanvraag?.telefoon || '')
      // Nog niets aangevraagd (of afgewezen): meteen de momenten.
      setStap((st) => (st === 'stand' && (!s.aanvraag || s.aanvraag.status === 'afgewezen') ? 'tijd' : st))
    } catch (e) { setLaadFout(e instanceof Error ? e.message : 'Laden lukte niet.') }
  }, [token])
  useEffect(() => { laad() }, [laad])

  const vraag = async () => {
    if (!start) return
    setBezig(true); setFout(null)
    try {
      const r = await fetch(`/api/afspraak/${encodeURIComponent(token)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ start, naam, email, telefoon, bericht, website }),
      })
      const j = await r.json().catch(() => ({}))
      if (r.status === 409) { setFout(j.error || 'Dit moment is net niet meer vrij. Kies een ander moment.'); setStart(null); setStap('tijd'); await laad(); return }
      if (!r.ok) throw new Error(j.error || 'Aanvragen lukt nu niet.')
      setStap('klaar'); await laad()
    } catch (e) { setFout(e instanceof Error ? e.message : 'Aanvragen lukt nu niet.') } finally { setBezig(false) }
  }

  if (laadFout) return <div className="max-w-2xl mx-auto card-base text-sm text-red-700">{laadFout}</div>
  if (!stand) return <div className="py-16 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-gray-400" aria-label="Laden" /></div>

  const wie = stand.voornaam ?? 'we'
  const a = stand.aanvraag
  const gegevensOk = naam.trim().length >= 2 && isEmail(email)

  return (
    <div className="max-w-2xl mx-auto space-y-5">
      <div>
        <h1 className="text-2xl font-semibold">{stand.afzender ? `Plan een gesprek met ${stand.afzender}` : 'Plan een gesprek'}</h1>
        <p className="text-sm text-gray-600 mt-2 flex flex-wrap gap-x-4 gap-y-1">
          <span className="inline-flex items-center gap-1.5"><Clock className="h-4 w-4" aria-hidden />{stand.duur} minuten</span>
          <span className="inline-flex items-center gap-1.5"><Video className="h-4 w-4" aria-hidden />Google Meet</span>
        </p>
      </div>

      {fout && <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800" role="alert">{fout}</p>}

      {stand.verlopen && a?.status !== 'bevestigd' ? (
        <section className="card-base text-sm">Deze link is verlopen. Antwoord gewoon op de mail, dan zoeken we samen een moment.</section>
      ) : a?.status === 'bevestigd' ? (
        <section className="card-base space-y-2" role="status">
          <h2 className="font-medium flex items-center gap-2"><CalendarCheck className="h-5 w-5" aria-hidden />Je afspraak staat vast</h2>
          <p className="text-sm first-letter:uppercase">{`${moment(a.starts_at)} (Belgische tijd), ${stand.duur} minuten.`}</p>
          {a.meet_url && <p className="text-sm">Google Meet: <a className="underline break-all" href={a.meet_url} target="_blank" rel="noreferrer">{a.meet_url}</a></p>}
          <p className="text-sm text-gray-600">De uitnodiging met de link zit in je mailbox. Past het toch niet? Antwoord gewoon op die mail.</p>
        </section>
      ) : stap === 'klaar' || (stap === 'stand' && a?.status === 'aangevraagd') ? (
        a?.status === 'aangevraagd' && (
          <section className="card-base space-y-3" role="status">
            <h2 className="font-medium flex items-center gap-2"><Hourglass className="h-5 w-5" aria-hidden />Je aanvraag is binnen</h2>
            <p className="text-sm">Je vroeg <strong className="first-letter:uppercase">{moment(a.starts_at)}</strong> aan (Belgische tijd). {stand.voornaam ? `${stand.voornaam} bevestigt` : 'We bevestigen'} het zo snel mogelijk. Daarna krijg je de uitnodiging met de Google Meet-link op {a.email}.</p>
            {stand.kanKiezen && <button type="button" onClick={() => { setFout(null); setStart(null); setStap('tijd') }} className="btn-secondary">Ander moment kiezen</button>}
          </section>
        )
      ) : stap === 'tijd' ? (
        <section className="card-base space-y-3">
          {a?.status === 'afgewezen' && <p className="text-sm rounded-lg bg-gray-50 p-3">{`${moment(a.starts_at).replace(/^./, (c) => c.toUpperCase())} lukte helaas niet. Kies gerust een ander moment.`}</p>}
          <h2 className="font-medium">1. Kies een moment</h2>
          <p className="text-xs text-gray-500">Werkdagen tussen 9:00 en 17:00, in Belgische tijd. {wie === 'we' ? 'We bevestigen' : `${wie} bevestigt`} je aanvraag zo snel mogelijk.</p>
          {stand.laadFout && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 flex gap-2" role="status">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden />
              <div><p>{stand.laadFout}</p><button type="button" onClick={laad} className="underline mt-1">Opnieuw proberen</button></div>
            </div>
          )}
          {!stand.kanKiezen && <p className="text-sm">Online een moment kiezen kan hier niet. Antwoord gewoon op de mail, dan zoeken we samen een moment.</p>}
          {stand.dagen && <Momenten dagen={stand.dagen} gekozen={start} onKies={(s) => { setStart(s); setFout(null); setStap('gegevens') }} />}
          {a?.status === 'aangevraagd' && <button type="button" onClick={() => setStap('stand')} className="btn-secondary"><ArrowLeft className="h-4 w-4" />Terug</button>}
        </section>
      ) : stap === 'gegevens' && start ? (
        <section className="card-base space-y-3">
          <h2 className="font-medium">2. Je gegevens</h2>
          <p className="text-sm">Gekozen: <strong className="first-letter:uppercase">{moment(start)}</strong> <button type="button" onClick={() => setStap('tijd')} className="underline text-xs ml-1">wijzigen</button></p>
          <div><label className={lbl} htmlFor="af-naam">Naam</label><input id="af-naam" className={INP} value={naam} maxLength={120} autoComplete="name" onChange={(e) => setNaam(e.target.value)} /></div>
          <div>
            <label className={lbl} htmlFor="af-email">E-mailadres</label>
            <input id="af-email" type="email" inputMode="email" autoComplete="email" className={`${INP} ${email.trim() && !isEmail(email) ? 'border-red-300' : ''}`} value={email} onChange={(e) => setEmail(e.target.value)} />
            <p className="text-xs text-gray-500 mt-1">Hierop krijg je de uitnodiging met de Google Meet-link.</p>
          </div>
          <div><label className={lbl} htmlFor="af-tel">Telefoon <span className="font-normal text-gray-500">(mag)</span></label><input id="af-tel" type="tel" inputMode="tel" autoComplete="tel" className={INP} value={telefoon} maxLength={40} onChange={(e) => setTelefoon(e.target.value)} /></div>
          <div><label className={lbl} htmlFor="af-bericht">Waarover wil je het hebben? <span className="font-normal text-gray-500">(mag)</span></label><textarea id="af-bericht" rows={3} className={INP} value={bericht} maxLength={1000} onChange={(e) => setBericht(e.target.value)} /></div>
          <div className="hidden" aria-hidden><label>Website<input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} /></label></div>
          <div className="flex gap-2 justify-end">
            <button type="button" disabled={bezig} onClick={() => setStap('tijd')} className="btn-secondary"><ArrowLeft className="h-4 w-4" />Terug</button>
            <button type="button" disabled={bezig || !gegevensOk} onClick={vraag} className="btn-primary">{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}<span>Afspraak aanvragen</span></button>
          </div>
        </section>
      ) : null}
    </div>
  )
}

/** Vrije momenten per dag: eerst de dag, dan het uur. */
function Momenten({ dagen, gekozen, onKies }: { dagen: Dag[]; gekozen: string | null; onKies: (start: string) => void }) {
  const [open, setOpen] = useState<string | null>(() => dagen.find((d) => d.slots.some((s) => s.start === gekozen))?.dag ?? dagen[0]?.dag ?? null)
  if (!dagen.length) return <p className="text-sm text-gray-600">De komende weken is er geen vrij moment meer. Antwoord gewoon op de mail, dan zoeken we samen een moment.</p>
  const actief = dagen.find((d) => d.dag === open) ?? dagen[0]
  return (
    <div className="space-y-3">
      <div className="flex gap-1.5 overflow-x-auto pb-1" role="tablist" aria-label="Kies een dag">
        {dagen.map((d) => {
          const [wd, dd, mm] = d.label.split(' ')
          return (
            <button key={d.dag} type="button" role="tab" aria-selected={d.dag === actief.dag} onClick={() => setOpen(d.dag)}
              className={`shrink-0 rounded-lg border px-3 py-2 text-left ${d.dag === actief.dag ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 bg-white hover:border-gray-400'} ${knop}`}>
              <span className="block text-[11px] uppercase tracking-wide opacity-70">{wd?.slice(0, 2)}</span>
              <span className="block text-sm font-semibold whitespace-nowrap">{dd} {mm?.slice(0, 3)}</span>
            </button>
          )
        })}
      </div>
      <div>
        <p className="text-sm font-medium mb-2 first-letter:uppercase">{actief.label}</p>
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
          {actief.slots.map((s) => (
            <button key={s.start} type="button" onClick={() => onKies(s.start)} aria-pressed={gekozen === s.start}
              className={`rounded-lg border py-2.5 text-sm font-medium tabular-nums ${gekozen === s.start ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 bg-white hover:border-gray-400'} ${knop}`}>
              {s.uur}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
