'use client'

/**
 * De vlakke schermen rond een sessie: het startscherm (laptop, live status,
 * Overnemen), Verbinden…, Opnieuw verbinden…, het einde en "Draai je gsm".
 */
import Link from 'next/link'
import { Apple, ArrowLeft, Loader2, Monitor, Power, RotateCw, WifiOff } from 'lucide-react'
import type { AgentPresence } from '@/lib/remote/protocol'
import { STATUS_INFO, laatstGezienTekst, type ApparaatKaart, type LaptopStatus } from '@/lib/remote/model'
import type { Einde } from './verbinding'

const STIP: Record<(typeof STATUS_INFO)[LaptopStatus]['kleur'], string> = {
  groen: 'bg-emerald-400',
  blauw: 'bg-sky-400',
  oranje: 'bg-amber-400',
  grijs: 'bg-white/30',
}

/** Volle hoogte met de veilige randen van een gsm met een notch. */
const VEILIG = {
  paddingTop: 'max(env(safe-area-inset-top), 16px)',
  paddingBottom: 'max(env(safe-area-inset-bottom), 16px)',
  paddingLeft: 'max(env(safe-area-inset-left), 16px)',
  paddingRight: 'max(env(safe-area-inset-right), 16px)',
}

export function PlatformIcoon({ platform, className }: { platform: 'mac' | 'windows'; className?: string }) {
  return platform === 'mac' ? <Apple className={className} /> : <Monitor className={className} />
}

function Terug() {
  return (
    <Link href="/admin/remote" className="inline-flex h-11 items-center gap-2 rounded-full px-3 text-[14px] font-semibold text-white/70 active:bg-white/10">
      <ArrowLeft className="h-4 w-4" />
      Remote control
    </Link>
  )
}

export function Laden() {
  return (
    <div className="absolute inset-0 flex items-center justify-center" style={VEILIG}>
      <Loader2 className="h-6 w-6 animate-spin text-white/50" aria-label="Laden" />
    </div>
  )
}

export function LaadFout({ tekst, onOpnieuw }: { tekst: string; onOpnieuw: () => void }) {
  return (
    <div className="absolute inset-0 flex flex-col" style={VEILIG}>
      <Terug />
      <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
        <p className="max-w-sm text-[16px] text-white/80">{tekst}</p>
        <button type="button" onClick={onOpnieuw} className="h-11 rounded-full bg-white/10 px-5 text-[14px] font-semibold text-white active:bg-white/20">
          Opnieuw laden
        </button>
      </div>
    </div>
  )
}

export function StartScherm({ apparaat, status, agent, ikId, fout, onOvernemen }: {
  apparaat: ApparaatKaart
  status: LaptopStatus
  agent: AgentPresence | null
  ikId: string
  fout: Einde | null
  onOvernemen: () => void
}) {
  const info = STATUS_INFO[status]
  const platform = agent?.platform ?? apparaat.platform
  const sessie = apparaat.sessie
  const vanMij = !!sessie && sessie.gebruiker_id === ikId
  const inGebruik = status === 'in_sessie'
  const mag = apparaat.mag_overnemen && (status === 'klaar' || (inGebruik && (apparaat.eigen || vanMij)))

  let reden: string | null = null
  if (!apparaat.mag_overnemen) reden = `Je hebt geen toegang om deze laptop over te nemen. Vraag het aan ${apparaat.eigenaar.naam}.`
  else if (inGebruik && !mag) reden = `In gebruik door ${sessie?.gebruiker_naam ?? 'iemand anders'}. Enkel ${apparaat.eigenaar.naam} kan de sessie overnemen.`
  else if (status === 'offline') reden = `De laptop slaapt of staat uit. Laatst gezien ${laatstGezienTekst(apparaat.laatst_gezien)}.`
  else if (status === 'gepauzeerd') reden = 'Remote control staat uit op de laptop. Zet het aan in het menu van de agent.'
  else if (status === 'vergrendeld') reden = 'De laptop is vergrendeld. Ontgrendel hem eerst.'
  else if (status === 'rechten_nodig') {
    const r = agent?.rechten ?? apparaat.rechten ?? {}
    const welke = [r.scherm === 'nodig' ? 'schermopname' : null, r.toegankelijkheid === 'nodig' ? 'toegankelijkheid' : null].filter(Boolean).join(' en ')
    reden = `Geef op de laptop toestemming voor ${welke || 'schermopname en toegankelijkheid'}.`
  } else if (status === 'update_nodig') reden = 'De agent op de laptop is te oud. Update hem eerst.'

  return (
    <div className="absolute inset-0 flex flex-col overflow-y-auto" style={VEILIG}>
      <div><Terug /></div>
      {/* Liggend (laag scherm): naast elkaar, zodat alles zonder scrollen past. */}
      <div className="flex flex-1 flex-col items-center justify-center gap-6 py-6 text-center [@media(max-height:500px)]:flex-row [@media(max-height:500px)]:gap-10 [@media(max-height:500px)]:py-2 [@media(max-height:500px)]:text-left">
        <div className="flex min-w-0 flex-col items-center gap-6 [@media(max-height:500px)]:flex-row [@media(max-height:500px)]:gap-5">
          <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-3xl bg-white/[0.06] ring-1 ring-white/10 [@media(max-height:500px)]:h-16 [@media(max-height:500px)]:w-16">
            <PlatformIcoon platform={platform} className="h-9 w-9 text-white [@media(max-height:500px)]:h-7 [@media(max-height:500px)]:w-7" />
          </div>
          <div className="min-w-0 space-y-2">
            <h1 className="text-[26px] font-bold leading-tight text-white [@media(max-height:500px)]:text-[22px]">{apparaat.naam}</h1>
            <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-white/45">
              {platform === 'mac' ? 'Mac' : 'Windows'}
              {!apparaat.eigen && ` · van ${apparaat.eigenaar.naam}`}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 pt-1 text-[14px] text-white/85 [@media(max-height:500px)]:justify-start" aria-live="polite">
              <span className={`h-2.5 w-2.5 rounded-full ${STIP[info.kleur]} ${status === 'klaar' ? 'shadow-[0_0_0_4px_rgba(52,211,153,0.18)]' : ''}`} />
              <span className="font-semibold">{info.label}</span>
              {inGebruik && sessie && (
                <span className="text-white/60">· {vanMij ? 'door jou, op een ander toestel' : `door ${sessie.gebruiker_naam ?? 'iemand anders'}`}</span>
              )}
            </div>
          </div>
        </div>

        <div className="flex w-full max-w-xs flex-col items-center gap-3 [@media(max-height:500px)]:w-72 [@media(max-height:500px)]:shrink-0">
          <button
            type="button"
            onClick={onOvernemen}
            disabled={!mag}
            className="h-14 w-full rounded-full bg-white text-[17px] font-bold text-black transition-transform active:scale-[0.98] disabled:bg-white/10 disabled:text-white/35"
          >
            Overnemen
          </button>
          {mag && inGebruik && <p className="text-[13px] text-white/55">De andere sessie stopt.</p>}
          {!mag && reden && <p className="text-[13px] leading-relaxed text-white/60">{reden}</p>}
          {fout && (
            <div className="w-full rounded-2xl bg-red-500/10 px-4 py-3 text-left ring-1 ring-red-400/30">
              <p className="text-[14px] font-semibold text-red-300">{fout.titel}</p>
              {fout.uitleg && <p className="mt-0.5 text-[13px] text-white/65">{fout.uitleg}</p>}
              {fout.link && (
                <a href={fout.link.href} className="mt-2 inline-flex h-10 items-center rounded-full bg-white/10 px-4 text-[13px] font-semibold text-white active:bg-white/20">
                  {fout.link.label}
                </a>
              )}
            </div>
          )}
        </div>
      </div>
      <p className="text-center text-[12px] text-white/35 [@media(max-height:500px)]:hidden">Liggend werkt het best. Tik om te klikken, typ met het toetsenbord van je gsm.</p>
    </div>
  )
}

export function Verbinden({ naam, lang, onAnnuleer }: { naam: string; lang: boolean; onAnnuleer: () => void }) {
  return (
    <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-5 bg-black text-center" style={VEILIG}>
      <Loader2 className="h-8 w-8 animate-spin text-white/70" />
      <div className="space-y-1">
        <p className="text-[18px] font-bold text-white">Verbinden…</p>
        <p className="text-[14px] text-white/55">{lang ? 'De laptop maakt het beeld klaar. Nog even.' : naam}</p>
      </div>
      <button type="button" onClick={onAnnuleer} className="h-11 rounded-full bg-white/10 px-5 text-[14px] font-semibold text-white active:bg-white/20">
        Annuleren
      </button>
    </div>
  )
}

export function Herstellen({ onStop }: { onStop: () => void }) {
  return (
    <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 bg-black/60 text-center" style={VEILIG}>
      <div className="flex items-center gap-3 rounded-full bg-black/80 px-5 py-3 ring-1 ring-white/10">
        <Loader2 className="h-5 w-5 animate-spin text-white/80" />
        <span className="text-[15px] font-semibold text-white">Opnieuw verbinden…</span>
      </div>
      <button type="button" onClick={onStop} className="h-11 rounded-full bg-white/10 px-5 text-[14px] font-semibold text-white active:bg-white/20">
        Stoppen
      </button>
    </div>
  )
}

export function EindeScherm({ einde, naam, onOpnieuw }: { einde: Einde; naam: string; onOpnieuw: () => void }) {
  return (
    <div className="absolute inset-0 z-20 flex flex-col overflow-y-auto bg-black" style={VEILIG}>
      <div><Terug /></div>
      <div className="flex flex-1 flex-col items-center justify-center gap-5 py-4 text-center [@media(max-height:500px)]:flex-row [@media(max-height:500px)]:gap-10 [@media(max-height:500px)]:py-2 [@media(max-height:500px)]:text-left">
        <div className="flex min-w-0 flex-col items-center gap-5 [@media(max-height:500px)]:items-start [@media(max-height:500px)]:gap-3">
          <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-white/[0.06] ring-1 ring-white/10 [@media(max-height:500px)]:h-12 [@media(max-height:500px)]:w-12 [@media(max-height:500px)]:rounded-2xl">
            {einde.opnieuw ? <Power className="h-7 w-7 text-white/80 [@media(max-height:500px)]:h-5 [@media(max-height:500px)]:w-5" /> : <WifiOff className="h-7 w-7 text-white/80 [@media(max-height:500px)]:h-5 [@media(max-height:500px)]:w-5" />}
          </div>
          <div className="max-w-sm space-y-1.5">
            <p className="text-[20px] font-bold text-white">{einde.titel}</p>
            {einde.uitleg && <p className="text-[14px] leading-relaxed text-white/60">{einde.uitleg}</p>}
            <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-white/35">{naam}</p>
          </div>
        </div>
        <div className="flex w-full max-w-xs flex-col gap-2 [@media(max-height:500px)]:w-72 [@media(max-height:500px)]:shrink-0">
          {einde.opnieuw && (
            <button type="button" onClick={onOpnieuw} className="h-14 w-full rounded-full bg-white text-[17px] font-bold text-black active:scale-[0.98]">
              Opnieuw overnemen
            </button>
          )}
          {einde.link && (
            <a href={einde.link.href} className="flex h-12 w-full items-center justify-center rounded-full bg-white/10 text-[15px] font-semibold text-white active:bg-white/20">
              {einde.link.label}
            </a>
          )}
          <Link href="/admin/remote" className="flex h-12 w-full items-center justify-center rounded-full bg-white/10 text-[15px] font-semibold text-white active:bg-white/20">
            Terug naar overzicht
          </Link>
        </div>
      </div>
    </div>
  )
}

export function DraaiJeGsm({ onStop }: { onStop: () => void }) {
  return (
    <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-5 bg-black text-center" style={VEILIG}>
      <RotateCw className="h-12 w-12 text-white" style={{ animation: 'spin 2.4s ease-in-out infinite' }} />
      <div className="space-y-1">
        <p className="text-[20px] font-bold text-white">Draai je gsm</p>
        <p className="text-[14px] text-white/60">Remote control werkt liggend.</p>
      </div>
      <button type="button" onClick={onStop} className="h-11 rounded-full bg-white/10 px-5 text-[14px] font-semibold text-white active:bg-white/20">
        Stoppen
      </button>
    </div>
  )
}
