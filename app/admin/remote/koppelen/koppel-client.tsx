'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { Apple, ArrowLeft, Check, Copy, Download, Link2, Loader2, Monitor, RefreshCw } from 'lucide-react'
import { kopieer } from '@/lib/kopieer'

type Os = 'mac' | 'windows' | 'anders'
type Code = { code: string; leesbaar: string; id: string; verloopt_op: string; link: string }
type Stand = { gebruikt: boolean; verlopen: boolean; apparaat: { id: string; naam: string; online: boolean } | null }

function herkenOs(): Os {
  if (typeof navigator === 'undefined') return 'anders'
  const n = navigator as Navigator & { userAgentData?: { platform?: string } }
  const p = (n.userAgentData?.platform || n.platform || n.userAgent || '').toLowerCase()
  if (p.includes('mac') && !('ontouchend' in document && /iphone|ipad/.test(n.userAgent.toLowerCase()))) return 'mac'
  if (p.includes('win')) return 'windows'
  return 'anders'
}

const OS_NAAM = { mac: 'Mac', windows: 'Windows' } as const

export function KoppelClient({ naam, vanAgent, beschikbaar }: { naam: string; vanAgent: boolean; beschikbaar: { mac: string | null; windows: string | null } }) {
  const [os, setOs] = useState<Os>('anders')
  const [downloaden, setDownloaden] = useState<'mac' | 'windows' | null>(null)
  const [code, setCode] = useState<Code | null>(null)
  const [stand, setStand] = useState<Stand | null>(null)
  const [fout, setFout] = useState<string | null>(null)
  const [bezig, setBezig] = useState(false)
  const [rest, setRest] = useState(0)
  const [gekopieerd, setGekopieerd] = useState(false)
  const poll = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => setOs(herkenOs()), [])

  // Aftellen tot de code verloopt.
  useEffect(() => {
    if (!code) return
    const tik = () => setRest(Math.max(0, Date.parse(code.verloopt_op) - Date.now()))
    tik()
    const t = setInterval(tik, 1000)
    return () => clearInterval(t)
  }, [code])

  // Wachten tot de laptop de code gebruikte en online komt.
  useEffect(() => {
    if (!code) return
    const kijk = async () => {
      try {
        const res = await fetch(`/api/admin/remote/koppelcode?id=${code.id}`)
        if (!res.ok) return
        const s = await res.json() as Stand
        setStand(s)
        if ((s.gebruikt && s.apparaat?.online) || s.verlopen) { if (poll.current) clearInterval(poll.current) }
      } catch { /* volgende ronde */ }
    }
    poll.current = setInterval(kijk, 2000)
    return () => { if (poll.current) clearInterval(poll.current) }
  }, [code])

  const download = async (p: 'mac' | 'windows') => {
    setDownloaden(p); setFout(null)
    try {
      const res = await fetch(`/api/admin/remote/download?platform=${p}`)
      const j = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error((j as { error?: string }).error ?? 'Downloaden lukte niet')
      window.location.href = (j as { url: string }).url
    } catch (e) { setFout((e as Error).message) } finally { setTimeout(() => setDownloaden(null), 1500) }
  }

  const koppel = async () => {
    setBezig(true); setFout(null); setStand(null)
    try {
      const res = await fetch('/api/admin/remote/koppelcode', { method: 'POST' })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error((j as { error?: string }).error ?? 'Er ging iets mis')
      const c = j as Code
      setRest(Math.max(0, Date.parse(c.verloopt_op) - Date.now()))
      setCode(c)
      // De agent vangt deze link op en vraagt te bevestigen. Lukt dat niet, dan staat de code hieronder.
      window.location.href = c.link
    } catch (e) { setFout((e as Error).message) } finally { setBezig(false) }
  }

  const kopieerCode = async () => {
    if (!code || !(await kopieer(code.leesbaar, 'Code gekopieerd.'))) return
    setGekopieerd(true); setTimeout(() => setGekopieerd(false), 2000)
  }

  const klaar = stand?.gebruikt && stand.apparaat
  const mm = Math.floor(rest / 60000)
  const ss = String(Math.floor((rest % 60000) / 1000)).padStart(2, '0')
  const eersteOs: ('mac' | 'windows')[] = os === 'windows' ? ['windows', 'mac'] : ['mac', 'windows']

  return (
    <div className="mx-auto max-w-xl space-y-5 pb-16">
      <Link href="/admin/remote" className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800">
        <ArrowLeft className="h-4 w-4" /> Remote control
      </Link>
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Laptop koppelen</h1>
        <p className="mt-1 text-sm text-gray-500">Doe dit op de laptop zelf. De laptop komt bij {naam.split(' ')[0]}.</p>
      </div>

      {klaar ? (
        <div className="card-base space-y-3 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100"><Check className="h-6 w-6 text-emerald-700" /></div>
          <h2 className="text-lg font-bold text-gray-900">Gekoppeld aan {stand!.apparaat!.naam}</h2>
          <p className="text-sm text-gray-500">
            {stand!.apparaat!.online ? 'De laptop staat online. Je kan hem nu overnemen vanaf je gsm.' : 'Even wachten tot de laptop online komt…'}
          </p>
          <Link href="/admin/remote" className="btn-primary inline-flex justify-center">Naar het overzicht</Link>
        </div>
      ) : (
        <>
          {!vanAgent && (
            <section className="card-base space-y-3">
              <div className="label-mono text-gray-500">Stap 1 · Installeren</div>
              {eersteOs.map((p, i) => {
                const Icoon = p === 'mac' ? Apple : Monitor
                const versie = beschikbaar[p]
                const groot = i === 0 && os !== 'anders'
                return (
                  <button key={p} type="button" onClick={() => download(p)} disabled={!versie || downloaden === p}
                    className={`${groot ? 'btn-primary py-3 text-base' : 'btn-secondary'} w-full justify-center disabled:opacity-50`}>
                    {downloaden === p ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icoon className="h-4 w-4" />}
                    {versie ? `Download voor ${OS_NAAM[p]}` : `Nog geen versie voor ${OS_NAAM[p]}`}
                    {versie && <span className="label-mono opacity-70">v{versie}</span>}
                    {versie && <Download className="h-4 w-4 opacity-70" />}
                  </button>
                )
              })}
              <p className="text-xs text-gray-500">
                {os === 'mac'
                  ? 'Open het bestand, sleep NGM Remote naar Programma\'s en start het. Geef daarna toestemming voor schermopname en toegankelijkheid.'
                  : os === 'windows'
                    ? 'Open het bestand. NGM Remote installeert zich voor jouw account, zonder beheerdersrechten, en start vanzelf.'
                    : 'Open deze pagina op de laptop die je wil koppelen.'}
              </p>
            </section>
          )}

          <section className="card-base space-y-3">
            <div className="label-mono text-gray-500">{vanAgent ? 'Koppelen' : 'Stap 2 · Koppelen'}</div>
            {!code || stand?.verlopen || rest === 0 ? (
              <>
                <p className="text-sm text-gray-600">Staat NGM Remote op deze laptop? Dan koppel je hem met één klik.</p>
                <button type="button" onClick={koppel} disabled={bezig} className="btn-primary w-full justify-center py-3 text-base">
                  {bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : code ? <RefreshCw className="h-4 w-4" /> : <Link2 className="h-4 w-4" />}
                  {code ? 'Nieuwe code' : 'Koppel deze laptop'}
                </button>
              </>
            ) : (
              <>
                <p className="text-sm text-gray-600">
                  {stand?.gebruikt ? 'Gekoppeld. Even wachten tot de laptop online komt…' : 'NGM Remote koppelt nu. Vraagt hij om te bevestigen, klik dan op Koppelen. Lukt het niet? Typ deze code in NGM Remote.'}
                </p>
                <div className="flex items-center justify-center gap-3 rounded-2xl bg-gray-900 py-5">
                  <span className="font-mono text-3xl font-bold tracking-[0.2em] text-white sm:text-4xl">{code.leesbaar}</span>
                  <button type="button" onClick={kopieerCode} aria-label="Kopiëren" className="rounded-lg p-2 text-gray-300 hover:bg-white/10">
                    {gekopieerd ? <Check className="h-5 w-5" /> : <Copy className="h-5 w-5" />}
                  </button>
                </div>
                <div className="flex items-center justify-between text-xs text-gray-500">
                  <span>Nog {mm}:{ss} geldig</span>
                  <button type="button" onClick={() => { window.location.href = code.link }} className="font-medium text-gray-700 underline">Opnieuw openen in NGM Remote</button>
                </div>
              </>
            )}
          </section>
        </>
      )}

      {fout && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{fout}</p>}
      <p className="text-xs text-gray-400">Eén computer hoort bij één account. Staat hij al bij iemand anders, dan moet die hem eerst ontkoppelen.</p>
    </div>
  )
}
