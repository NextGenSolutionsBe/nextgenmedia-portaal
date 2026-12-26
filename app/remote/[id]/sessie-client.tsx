'use client'

/**
 * Het sessiescherm op de gsm (13 dec 2026): je eigen laptop overnemen. Eerst het
 * startscherm met de live status (presence), dan liggend en schermvullend het
 * beeld met de bediening. Het protocol met de agent staat in lib/remote/protocol.ts,
 * de rekenregels in lib/remote/bediening.ts.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { EINDE_TEKST, TIJD, type AgentPresence, type ControleBericht, type Kwaliteit, type Mod, type Scherm } from '@/lib/remote/protocol'
import { laptopStatus, type ApparaatKaart, type LaptopStatus } from '@/lib/remote/model'
import { ordenMods, sneltoets, type Platform, type Sneltoets } from '@/lib/remote/bediening'
import { Bediening, type BedieningHandle, type CursorBericht, type Modus, type Zender } from './bediening'
import { Toetsenbord, useZichtbaar, type ToetsenbordHandle } from './toetsenbord'
import { ToetsenRij, Werkbalk, type Paneel } from './werkbalk'
import { Scrollwiel } from './scrollwiel'
import { DraaiJeGsm, EindeScherm, Herstellen, LaadFout, Laden, StartScherm, Verbinden } from './schermen'
import { Verbinding, type Einde, type Fase, type Verbindingsmeting } from './verbinding'

type Gegevens = {
  ik: { id: string; naam: string; admin: boolean }
  versie: { nieuwste: string | null; minimum: string | null }
  apparaat: ApparaatKaart
}

const BALK_MS = 3_000
const LANG_VERBINDEN_MS = 5_000

// Voorkeuren per toestel (enkel gemak: kan leeg terugkomen).
function lees(sleutel: string): string | null {
  try { return window.localStorage.getItem(sleutel) } catch { return null }
}
function bewaar(sleutel: string, waarde: string) {
  try { window.localStorage.setItem(sleutel, waarde) } catch { /* privévenster */ }
}

const isAanraak = () => typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches

/** Android: volledig scherm en liggend vastzetten. Moet in de tik zelf gebeuren. iPhone kan dit niet vanuit een webpagina. */
function volledigScherm() {
  if (!isAanraak()) return
  const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void }
  const draai = () => {
    try {
      const o = screen.orientation as ScreenOrientation & { lock?: (s: string) => Promise<void> }
      void o?.lock?.('landscape').catch(() => { /* niet ondersteund */ })
    } catch { /* niet ondersteund */ }
  }
  try {
    if (!document.fullscreenElement && typeof el.requestFullscreen === 'function') {
      void el.requestFullscreen({ navigationUI: 'hide' }).then(draai, () => { /* geweigerd */ })
      return
    }
    el.webkitRequestFullscreen?.()
  } catch { /* niet ondersteund */ }
  draai()
}

function volledigSchermUit() {
  try { (screen.orientation as ScreenOrientation & { unlock?: () => void })?.unlock?.() } catch { /* */ }
  try { if (document.fullscreenElement) void document.exitFullscreen().catch(() => { /* */ }) } catch { /* */ }
}

export function SessieClient({ apparaatId }: { apparaatId: string }) {
  const [gegevens, setGegevens] = useState<Gegevens | null>(null)
  const [laadFout, setLaadFout] = useState<string | null>(null)
  const [agent, setAgent] = useState<AgentPresence | null>(null)
  const [live, setLive] = useState(false)
  const [fase, setFase] = useState<Fase>('rust')
  const [einde, setEinde] = useState<Einde | null>(null)
  const [stroom, setStroom] = useState<MediaStream | null>(null)
  const [schermen, setSchermen] = useState<{ lijst: Scherm[]; actief: string } | null>(null)
  const [platform, setPlatform] = useState<Platform>('mac')
  const [meting, setMeting] = useState<Verbindingsmeting | null>(null)
  const [modus, setModusState] = useState<Modus>('trackpad')
  const [kwaliteit, setKwaliteitState] = useState<Kwaliteit>('auto')
  const [plak, setPlakState] = useState<Mod[]>([])
  const [ingezoomd, setIngezoomd] = useState(false)
  const [balk, setBalk] = useState(true)
  const [paneel, setPaneel] = useState<Paneel | null>(null)
  const [tsFocus, setTsFocus] = useState(false)
  const [staand, setStaand] = useState(false)
  const [langVerbinden, setLangVerbinden] = useState(false)
  const [nu, setNu] = useState(() => Date.now())

  const verbinding = useRef<Verbinding | null>(null)
  const bediening = useRef<BedieningHandle>(null)
  const toetsenbord = useRef<ToetsenbordHandle>(null)
  const plakRef = useRef<Mod[]>([])
  const platformRef = useRef<Platform>('mac')
  platformRef.current = platform
  const cursorLuisteraars = useRef(new Set<(c: CursorBericht) => void>())
  const balkTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const wekker = useRef<WakeLockSentinel | null>(null)
  const verborgenSinds = useRef<number | null>(null)

  const zichtbaar = useZichtbaar(tsFocus)
  const loopt = fase === 'verbinden' || fase === 'actief' || fase === 'herstellen'

  // ── Gegevens van de laptop ──────────────────────────────────────────────────

  const laad = useCallback(async () => {
    try {
      const r = await fetch(`/api/admin/remote?apparaat=${encodeURIComponent(apparaatId)}`, { cache: 'no-store' })
      const j = await r.json().catch(() => ({}))
      if (r.status === 401) { window.location.href = `/login?redirect=${encodeURIComponent(`/remote/${apparaatId}`)}`; return }
      if (r.status === 404) { setLaadFout('Deze laptop bestaat niet (meer) of je hebt er geen toegang toe.'); return }
      if (!r.ok || !j?.apparaat) { setLaadFout((typeof j?.error === 'string' && j.error) || 'De laptop kon niet geladen worden.'); return }
      setLaadFout(null)
      setGegevens(j as Gegevens)
      setPlatform((oud) => (verbinding.current?.huidigeFase === 'actief' ? oud : (j as Gegevens).apparaat.platform))
    } catch {
      setLaadFout('Geen verbinding. Kijk het internet van je gsm na.')
    }
  }, [apparaatId])

  useEffect(() => { void laad() }, [laad])

  // Voorkeuren van dit toestel.
  useEffect(() => {
    const m = lees('ngm-remote-modus')
    if (m === 'trackpad' || m === 'direct') setModusState(m)
    const k = lees('ngm-remote-kwaliteit')
    if (k === 'auto' || k === 'scherp' || k === 'vloeiend') setKwaliteitState(k)
  }, [])

  // ── De verbinding (één per scherm) en het kanaal vooraf openen ──────────────

  const magOvernemen = !!gegevens?.apparaat.mag_overnemen
  useEffect(() => {
    if (!magOvernemen) return
    const v = new Verbinding(apparaatId, {
      presence: (a, l) => { setAgent(a); setLive(l) },
      fase: (f) => setFase(f),
      stroom: (s) => setStroom(s),
      controle: (b: ControleBericht) => {
        if (b.e === 'cur') { for (const f of cursorLuisteraars.current) f(b); return }
        if (b.e === 'schermen') {
          if (Array.isArray(b.lijst)) setSchermen({ lijst: b.lijst, actief: String(b.actief) })
          if (b.platform === 'mac' || b.platform === 'windows') setPlatform(b.platform)
        }
      },
      meting: (m) => setMeting(m),
      einde: (e) => setEinde(e),
      platform: (p) => setPlatform(p),
    })
    verbinding.current = v
    // Uitgesteld: React opent effecten in ontwikkeling twee keer; zo opent het kanaal maar één keer.
    const t = setTimeout(() => void v.kanaalOpenen(), 0)
    return () => {
      clearTimeout(t)
      v.opruimen(false)
      if (verbinding.current === v) verbinding.current = null
    }
  }, [apparaatId, magOvernemen])

  // De status opnieuw berekenen (heartbeat veroudert) en af en toe verversen.
  useEffect(() => {
    if (loopt) return
    const t = setInterval(() => setNu(Date.now()), 5_000)
    const r = setInterval(() => { if (document.visibilityState === 'visible') void laad() }, 30_000)
    return () => { clearInterval(t); clearInterval(r) }
  }, [loopt, laad])

  // Een nieuwe sessie op de laptop (iemand anders nam over): wie, halen we bij de server.
  const sessieOpLaptop = agent?.sessie_id ?? null
  useEffect(() => {
    if (!sessieOpLaptop || !gegevens) return
    if (sessieOpLaptop === gegevens.apparaat.sessie?.id || sessieOpLaptop === verbinding.current?.sessie) return
    void laad()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessieOpLaptop])

  const status: LaptopStatus = useMemo(() => {
    if (!gegevens) return 'offline'
    const a = gegevens.apparaat
    // Het kanaal is live en de laptop staat er niet op: dan kan er ook geen sessie starten.
    if (live && !agent) return 'offline'
    return laptopStatus(
      { laatst_gezien: a.laatst_gezien, remote_aan: a.remote_aan, vergrendeld: a.vergrendeld, rechten: a.rechten, agent_versie: a.agent_versie },
      { presence: agent, actieveSessie: !!a.sessie, minimumVersie: gegevens.versie.minimum, nu },
    )
  }, [gegevens, agent, live, nu])

  // ── Zender en plaktoetsen (stabiel, voor de hete paden) ─────────────────────

  const zender = useMemo<Zender>(() => ({
    snel: (b) => { verbinding.current?.stuur('snel', b) },
    input: (b) => { verbinding.current?.stuur('input', b) },
  }), [])

  const zetPlak = useCallback((mods: Mod[]) => {
    plakRef.current = mods
    setPlakState(mods)
  }, [])
  const plakGebruikt = useCallback(() => zetPlak([]), [zetPlak])
  const wisselPlak = useCallback((m: Mod) => {
    const huidig = plakRef.current
    zetPlak(huidig.includes(m) ? huidig.filter((x) => x !== m) : ordenMods([...huidig, m]))
  }, [zetPlak])

  const abonneerCursor = useCallback((f: (c: CursorBericht) => void) => {
    cursorLuisteraars.current.add(f)
    return () => { cursorLuisteraars.current.delete(f) }
  }, [])

  const beeldBinnen = useCallback(() => verbinding.current?.beeldBinnen(), [])
  const opZoom = useCallback((z: boolean) => setIngezoomd(z), [])

  // ── Werkbalk: na 3 s weg, tenzij er een paneel of het toetsenbord open is ───

  const paneelRef = useRef<Paneel | null>(null)
  paneelRef.current = paneel
  const toonBalk = useCallback(() => {
    setBalk(true)
    if (balkTimer.current) clearTimeout(balkTimer.current)
    balkTimer.current = null
    // Met een paneel open blijft de balk staan.
    if (!paneelRef.current) balkTimer.current = setTimeout(() => setBalk(false), BALK_MS)
  }, [])
  useEffect(() => {
    if (paneel && balkTimer.current) { clearTimeout(balkTimer.current); balkTimer.current = null }
    if (!paneel && balk && fase === 'actief') toonBalk()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paneel])
  useEffect(() => {
    if (fase === 'actief') toonBalk()
    if (fase !== 'actief') setPaneel(null)
    return () => { if (balkTimer.current) clearTimeout(balkTimer.current) }
  }, [fase, toonBalk])

  // ── Starten en stoppen ──────────────────────────────────────────────────────

  const vraagWekker = useCallback(async () => {
    try {
      if (!('wakeLock' in navigator) || wekker.current) return
      const w = await navigator.wakeLock.request('screen')
      wekker.current = w
      w.addEventListener('release', () => { if (wekker.current === w) wekker.current = null })
    } catch { /* niet ondersteund of geweigerd */ }
  }, [])
  const laatWekker = useCallback(() => {
    const w = wekker.current
    wekker.current = null
    if (w) void w.release().catch(() => { /* al vrij */ })
  }, [])

  const overnemen = useCallback(() => {
    const v = verbinding.current
    if (!v) return
    // In de tik zelf: volledig scherm en liggend (Android).
    volledigScherm()
    setEinde(null)
    setStroom(null)
    setSchermen(null)
    setMeting(null)
    setIngezoomd(false)
    zetPlak([])
    const scherm = lees(`ngm-remote-scherm-${apparaatId}`)
    void v.start({ scherm, kwaliteit })
  }, [apparaatId, kwaliteit, zetPlak])

  const stop = useCallback(() => {
    toetsenbord.current?.sluit()
    verbinding.current?.stop('gestopt_gsm', { einde: { titel: EINDE_TEKST.gestopt_gsm, opnieuw: true } })
  }, [])

  // Na de sessie: wekker los, volledig scherm uit, de status vernieuwen.
  useEffect(() => {
    if (fase === 'actief' || fase === 'herstellen') { void vraagWekker(); return }
    if (fase === 'einde' || fase === 'rust') {
      laatWekker()
      volledigSchermUit()
      setStroom(null)
      setTsFocus(false)
      if (fase === 'einde') void laad()
    }
  }, [fase, vraagWekker, laatWekker, laad])

  // Duurt het verbinden langer dan 5 s: zeggen dat het nog bezig is.
  useEffect(() => {
    if (fase !== 'verbinden' && fase !== 'aanvragen') { setLangVerbinden(false); return }
    const t = setTimeout(() => setLangVerbinden(true), LANG_VERBINDEN_MS)
    return () => clearTimeout(t)
  }, [fase])

  // Achtergrond: de agent verwittigen; na 60 s weg stopt de sessie.
  useEffect(() => {
    const opZicht = () => {
      const v = verbinding.current
      const f = v?.huidigeFase
      const bezig = f === 'verbinden' || f === 'actief' || f === 'herstellen'
      if (document.visibilityState === 'hidden') {
        if (bezig) { verborgenSinds.current = Date.now(); v?.achtergrond(true) }
        return
      }
      const sinds = verborgenSinds.current
      verborgenSinds.current = null
      if (!bezig || !v) return
      if (sinds && Date.now() - sinds > TIJD.achtergrondMs) {
        v.stop('achtergrond', { einde: { titel: EINDE_TEKST.achtergrond, uitleg: 'Na een minuut op de achtergrond stopt de sessie vanzelf.', opnieuw: true } })
        return
      }
      v.achtergrond(false)
      void vraagWekker()
    }
    document.addEventListener('visibilitychange', opZicht)
    return () => document.removeEventListener('visibilitychange', opZicht)
  }, [vraagWekker])

  // De pagina verlaten (tabblad dicht, terug, andere site): stoppen met sendBeacon.
  useEffect(() => {
    const weg = () => verbinding.current?.opruimen(true)
    const terug = (e: PageTransitionEvent) => { if (e.persisted) window.location.reload() }
    window.addEventListener('pagehide', weg)
    window.addEventListener('pageshow', terug)
    return () => {
      window.removeEventListener('pagehide', weg)
      window.removeEventListener('pageshow', terug)
    }
  }, [])

  // Geen gedrag van de browser zelf: niet terugveren, niet inzoomen, geen menu, zwart erachter.
  useEffect(() => {
    const html = document.documentElement
    const body = document.body
    const vorig = {
      hOb: html.style.overscrollBehavior, bOb: body.style.overscrollBehavior,
      hBg: html.style.background, bBg: body.style.background, bOv: body.style.overflow,
    }
    html.style.overscrollBehavior = 'none'
    body.style.overscrollBehavior = 'none'
    html.style.background = '#000'
    body.style.background = '#000'
    body.style.overflow = 'hidden'
    const geen = (e: Event) => e.preventDefault()
    document.addEventListener('gesturestart', geen)
    document.addEventListener('gesturechange', geen)
    document.addEventListener('gestureend', geen)
    return () => {
      html.style.overscrollBehavior = vorig.hOb
      body.style.overscrollBehavior = vorig.bOb
      html.style.background = vorig.hBg
      body.style.background = vorig.bBg
      body.style.overflow = vorig.bOv
      document.removeEventListener('gesturestart', geen)
      document.removeEventListener('gesturechange', geen)
      document.removeEventListener('gestureend', geen)
    }
  }, [])

  // Staand of liggend (iPhone kan niet vastgezet worden: dan "Draai je gsm").
  useEffect(() => {
    const mq = window.matchMedia('(orientation: portrait)')
    const zet = () => setStaand(mq.matches && isAanraak())
    zet()
    mq.addEventListener?.('change', zet)
    return () => mq.removeEventListener?.('change', zet)
  }, [])

  // ── Werkbalk-acties ─────────────────────────────────────────────────────────

  const kiesModus = useCallback((m: Modus) => {
    setModusState(m)
    bewaar('ngm-remote-modus', m)
  }, [])
  const kiesKwaliteit = useCallback((k: Kwaliteit) => {
    setKwaliteitState(k)
    bewaar('ngm-remote-kwaliteit', k)
    verbinding.current?.stuur('controle', { e: 'kwal', modus: k })
    setPaneel(null)
  }, [])
  const kiesScherm = useCallback((id: string) => {
    verbinding.current?.stuur('controle', { e: 'scherm', id })
    bewaar(`ngm-remote-scherm-${apparaatId}`, id)
    setSchermen((s) => (s ? { ...s, actief: id } : s))
    bediening.current?.resetZoom()
    setPaneel(null)
  }, [apparaatId])
  const stuurToets = useCallback((k: string) => {
    const mods = plakRef.current.slice()
    zender.input({ e: 'kc', k, mods })
    if (mods.length) zetPlak([])
  }, [zender, zetPlak])
  const stuurSneltoets = useCallback((s: Sneltoets) => {
    zender.input(sneltoets(s, platformRef.current))
    setPaneel(null)
  }, [zender])
  const wisselToetsenbord = useCallback(() => {
    if (zichtbaar.toetsenbord) toetsenbord.current?.sluit()
    else toetsenbord.current?.open()
  }, [zichtbaar.toetsenbord])
  const resetZoom = useCallback(() => bediening.current?.resetZoom(), [])

  // ── Tekenen ─────────────────────────────────────────────────────────────────

  const naam = gegevens?.apparaat.naam ?? 'Laptop'
  const toonSessie = loopt || (fase === 'aanvragen')

  return (
    <div
      className="altijd-licht fixed inset-0 select-none overflow-hidden bg-black text-white"
      style={{ colorScheme: 'dark', height: '100dvh', WebkitTouchCallout: 'none', WebkitUserSelect: 'none' }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* altijd-licht: de kleuren van Tailwind vast (zwart blijft zwart, ook 's nachts). */}
      {!gegevens && !laadFout && <Laden />}
      {!gegevens && laadFout && <LaadFout tekst={laadFout} onOpnieuw={() => { setLaadFout(null); void laad() }} />}

      {gegevens && !toonSessie && (fase !== 'einde' || einde?.bijStart) && (
        <StartScherm apparaat={gegevens.apparaat} status={status} agent={agent} ikId={gegevens.ik.id} fout={fase === 'einde' ? einde : null} onOvernemen={overnemen} />
      )}

      {gegevens && loopt && (
        <>
          <Bediening
            ref={bediening}
            stroom={stroom}
            modus={modus}
            actief={fase === 'actief'}
            laptopBreedte={schermen?.lijst.find((s) => s.id === schermen.actief)?.breedte ?? null}
            zender={zender}
            plakRef={plakRef}
            onPlakGebruikt={plakGebruikt}
            abonneerCursor={abonneerCursor}
            onBeeld={beeldBinnen}
            onZoom={opZoom}
            zichtbaar={zichtbaar}
          />
          <Toetsenbord
            ref={toetsenbord}
            zender={zender}
            plakRef={plakRef}
            onPlakGebruikt={plakGebruikt}
            platformRef={platformRef}
            actief={fase === 'actief'}
            onFocus={setTsFocus}
            boven={zichtbaar.boven}
          />
          {fase === 'actief' && !zichtbaar.toetsenbord && (
            <Werkbalk
              zichtbaar={balk}
              platform={platform}
              modus={modus}
              onModus={kiesModus}
              plak={plak}
              onPlak={wisselPlak}
              onToets={stuurToets}
              onSneltoets={stuurSneltoets}
              schermen={schermen}
              onScherm={kiesScherm}
              kwaliteit={kwaliteit}
              onKwaliteit={kiesKwaliteit}
              meting={meting}
              ingezoomd={ingezoomd}
              onResetZoom={resetZoom}
              toetsenbordOpen={zichtbaar.toetsenbord}
              onToetsenbord={wisselToetsenbord}
              onStop={stop}
              paneel={paneel}
              onPaneel={setPaneel}
              onInteractie={toonBalk}
            />
          )}
          {/* Scrollwiel: werkt zoals het wieltje van een muis, waar de cursor staat. */}
          {fase === 'actief' && !zichtbaar.toetsenbord && <Scrollwiel zender={zender} platform={platform} />}
          {fase === 'actief' && zichtbaar.toetsenbord && (
            <ToetsenRij
              boven={zichtbaar.boven + zichtbaar.hoogte}
              platform={platform}
              plak={plak}
              onPlak={wisselPlak}
              onToets={stuurToets}
              onSluit={() => toetsenbord.current?.sluit()}
            />
          )}
          {/* Greepje om de werkbalk terug te halen. */}
          {fase === 'actief' && (!balk || zichtbaar.toetsenbord) && (
            <button
              type="button"
              aria-label="Werkbalk tonen"
              onPointerDown={(e) => e.preventDefault()}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => { if (zichtbaar.toetsenbord) toetsenbord.current?.sluit(); toonBalk() }}
              className="absolute left-1/2 z-30 flex h-11 w-24 -translate-x-1/2 items-start justify-center"
              style={{ top: zichtbaar.toetsenbord ? zichtbaar.boven : 0, paddingTop: zichtbaar.toetsenbord ? 4 : 'max(env(safe-area-inset-top), 4px)' }}
            >
              <span className="block h-1.5 w-12 rounded-full bg-white/45 shadow-[0_0_0_1px_rgba(0,0,0,0.35)]" />
            </button>
          )}
          {/* Tik naast een paneel = paneel dicht. */}
          {paneel && <div className="absolute inset-0 z-[25]" onPointerDown={() => setPaneel(null)} />}
          {fase === 'herstellen' && <Herstellen onStop={stop} />}
        </>
      )}

      {gegevens && (fase === 'aanvragen' || fase === 'verbinden') && (
        <Verbinden naam={naam} lang={langVerbinden} onAnnuleer={stop} />
      )}

      {gegevens && fase === 'einde' && einde && !einde.bijStart && (
        <EindeScherm einde={einde} naam={naam} onOpnieuw={overnemen} />
      )}

      {staand && (loopt || fase === 'aanvragen') && <DraaiJeGsm onStop={stop} />}
    </div>
  )
}
