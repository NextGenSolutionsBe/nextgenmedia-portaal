'use client'

/**
 * De verbinding van het sessiescherm met de laptop: het privékanaal (presence +
 * signaling), de WebRTC-verbinding, de datakanalen, herstellen en stoppen.
 * Geen React: het scherm krijgt enkel wat het moet tonen via `Signalen`.
 * Het protocol staat in lib/remote/protocol.ts.
 */
import type { RealtimeChannel } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/client'
import {
  DATAKANAAL, EINDE_TEKST, SIGNAAL, TIJD, WEIGER_TEKST, kanaalVoor, leesBericht,
  type AanvraagBericht, type AgentPresence, type AnswerBericht, type ControleBericht, type EindeReden,
  type GeweigerdBericht, type IceBericht, type InputBericht, type Kwaliteit, type OfferBericht,
  type OpnieuwBericht, type StopBericht, type WeigerReden,
} from '@/lib/remote/protocol'
import type { SessieFout, SessieStart } from '@/lib/remote/model'
import { metZegel, zegelKlopt } from '@/lib/remote/zegel'
import { leesStats, type Meting } from '@/lib/remote/bediening'

export type Fase = 'rust' | 'aanvragen' | 'verbinden' | 'actief' | 'herstellen' | 'einde'

export type Einde = {
  titel: string
  uitleg?: string
  /** Opnieuw overnemen heeft zin. */
  opnieuw: boolean
  /** Een knop naar elders (bv. de tweede stap). */
  link?: { label: string; href: string }
  /** De sessie kwam niet eens op gang (de server weigerde): toon het op het startscherm. */
  bijStart?: boolean
}

export type Verbindingsmeting = {
  /** Heen en terug over het controlekanaal (ms). */
  rtt: number | null
  fps: number | null
  type: 'direct' | 'relay' | null
  kbps: number | null
}

export type Signalen = {
  /** De agent op het kanaal (presence) en of het kanaal live is (anders telt de heartbeat). */
  presence: (agent: AgentPresence | null, live: boolean) => void
  fase: (f: Fase) => void
  stroom: (s: MediaStream) => void
  controle: (b: ControleBericht) => void
  meting: (m: Verbindingsmeting) => void
  einde: (e: Einde) => void
  /** Het platform van de laptop zoals de server het kent. */
  platform: (p: 'mac' | 'windows') => void
}

const VERBINDEN_MAX_MS = 15_000
/** De TURN-gegevens gelden 2 uur: na 100 minuten verse vragen. */
const TURN_VERVERS_MS = 100 * 60_000
const PING_MS = 2_000

const FOUT_TEKST: Record<SessieFout, string> = {
  offline: 'De laptop is offline of slaapt.',
  remote_uit: WEIGER_TEKST.remote_uit,
  vergrendeld: WEIGER_TEKST.vergrendeld,
  rechten_nodig: WEIGER_TEKST.rechten_nodig,
  update_nodig: WEIGER_TEKST.update_nodig,
  geen_toegang: 'Je hebt geen toegang tot deze laptop.',
  bezet: 'Iemand anders gebruikt de laptop nu.',
  tweede_stap: 'Bevestig eerst je tweede stap.',
  onbekend: 'Er ging iets mis. Probeer opnieuw.',
}

function isSessieFout(v: unknown): v is SessieFout {
  return typeof v === 'string' && v in FOUT_TEKST
}

export class Verbinding {
  private readonly supabase = createClient()
  private kanaal: RealtimeChannel | null = null
  private kanaalLive = false
  private pc: RTCPeerConnection | null = null
  private dc: { snel?: RTCDataChannel; input?: RTCDataChannel; controle?: RTCDataChannel } = {}
  private sessieId: string | null = null
  /** Sleutel van deze sessie voor het zegel op de berichten; null bij een oudere agent. */
  private sleutel: string | null = null
  /** Het zegel zetten is asynchroon: na elkaar, anders haalt een kandidaat zijn answer in. */
  private uitgaand: Promise<unknown> = Promise.resolve()
  private iceServers: RTCIceServer[] = []
  private relay = false
  private wachtend: RTCIceCandidateInit[] = []
  private rij: Promise<void> = Promise.resolve()
  private fase: Fase = 'rust'
  private offerGehad = false
  private iceGehad = false
  private herstelPogingen = 0
  private gestoptBijServer = false
  private timers = new Set<ReturnType<typeof setTimeout>>()
  private verbindenTimer: ReturnType<typeof setTimeout> | null = null
  private herstelTimer: ReturnType<typeof setTimeout> | null = null
  private pingTimer: ReturnType<typeof setInterval> | null = null
  private turnTimer: ReturnType<typeof setTimeout> | null = null
  private rtt: number | null = null
  private meting: Meting | null = null
  private agentStats: Extract<ControleBericht, { e: 'stats' }> | null = null
  private opgeruimd = false

  constructor(private readonly apparaatId: string, private readonly sig: Signalen) {}

  get huidigeFase(): Fase { return this.fase }
  get sessie(): string | null { return this.sessieId }

  // ── Kanaal (vooraf openen: presence live, en sneller beeld na Overnemen) ─────

  async kanaalOpenen(): Promise<void> {
    if (this.kanaal || this.opgeruimd) return
    try { await this.supabase.realtime.setAuth() } catch { /* zonder sessie weigert het kanaal; de status valt terug op de heartbeat */ }
    if (this.opgeruimd || this.kanaal) return
    const ch = this.supabase.channel(kanaalVoor(this.apparaatId), { config: { private: true, broadcast: { self: false } } })
    const presence = () => this.leesPresence()
    ch.on('presence', { event: 'sync' }, () => { this.kanaalLive = true; presence() })
    ch.on('presence', { event: 'join' }, presence)
    ch.on('presence', { event: 'leave' }, presence)
    ch.on('broadcast', { event: SIGNAAL.offer }, ({ payload }) => this.inRij(async () => { if (await this.isEcht(SIGNAAL.offer, payload)) await this.opOffer(payload as OfferBericht) }))
    ch.on('broadcast', { event: SIGNAAL.ice }, ({ payload }) => this.inRij(async () => { if (await this.isEcht(SIGNAAL.ice, payload)) await this.opIce(payload as IceBericht) }))
    ch.on('broadcast', { event: SIGNAAL.stop }, ({ payload }) => void this.isEcht(SIGNAAL.stop, payload).then((ok) => { if (ok) this.opStop(payload as StopBericht) }))
    ch.on('broadcast', { event: SIGNAAL.geweigerd }, ({ payload }) => void this.isEcht(SIGNAAL.geweigerd, payload).then((ok) => { if (ok) this.opGeweigerd(payload as GeweigerdBericht) }))
    ch.on('broadcast', { event: SIGNAAL.ingetrokken }, () => this.opIngetrokken())
    this.kanaal = ch
    ch.subscribe((status) => {
      if (status === 'SUBSCRIBED') presence()
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        this.kanaalLive = false
        this.sig.presence(null, false)
      }
    })
  }

  private leesPresence() {
    const ch = this.kanaal
    if (!ch) return
    const staat = ch.presenceState() as Record<string, Array<Partial<AgentPresence>>>
    let lijst = staat.agent ?? []
    if (!lijst.length) lijst = Object.values(staat).flat().filter((p) => p?.rol === 'agent')
    const p = lijst.length ? lijst[lijst.length - 1] : null
    this.sig.presence(p && p.rol === 'agent' ? (p as AgentPresence) : null, this.kanaalLive)
  }

  private signaal(event: string, payload: object) {
    const kanaal = this.kanaal
    const sleutel = this.sleutel
    if (!sleutel) { void kanaal?.send({ type: 'broadcast', event, payload }); return }
    this.uitgaand = this.uitgaand
      .then(() => metZegel(sleutel, event, payload))
      .then((p) => { void kanaal?.send({ type: 'broadcast', event, payload: p }) })
      .catch((e) => console.warn('[remote]', e))
  }

  /** Komt dit bericht van de laptop (of de server) van deze sessie? Het kanaal is van iedereen met toegang tot de laptop. */
  private async isEcht(event: string, payload: unknown): Promise<boolean> {
    if (!payload || typeof payload !== 'object' || !this.sessieId || (payload as { sessie_id?: unknown }).sessie_id !== this.sessieId) return false
    try { return await zegelKlopt(this.sleutel, event, payload) } catch { return false }
  }

  // ── Sessie starten ──────────────────────────────────────────────────────────

  async start(opts: { scherm: string | null; kwaliteit: Kwaliteit }): Promise<void> {
    if (this.fase !== 'rust' && this.fase !== 'einde') return
    this.nieuweRonde()
    this.zetFase('aanvragen')
    const kanaalKlaar = this.kanaalOpenen()
    let start: SessieStart
    try {
      const r = await fetch('/api/admin/remote/sessies', {
        method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apparaat_id: this.apparaatId }),
      })
      const j = (await r.json().catch(() => ({}))) as Partial<SessieStart> & { error?: string; code?: string }
      if (!r.ok || !j.sessie_id) {
        const code = isSessieFout(j.code) ? j.code : 'onbekend'
        this.eindig({
          titel: (typeof j.error === 'string' && j.error) || FOUT_TEKST[code],
          opnieuw: code !== 'geen_toegang',
          link: code === 'tweede_stap' ? { label: 'Tweede stap', href: `/login/verify?redirect=${encodeURIComponent(`/remote/${this.apparaatId}`)}` } : undefined,
          bijStart: true,
        }, null)
        return
      }
      start = j as SessieStart
    } catch {
      this.eindig({ titel: 'Geen internet', uitleg: 'Kijk de verbinding van je gsm na en probeer opnieuw.', opnieuw: true, bijStart: true }, null)
      return
    }
    if (this.huidigeFase !== 'aanvragen') {
      // Intussen geannuleerd: de net gestarte sessie meteen weer stoppen.
      void fetch(`/api/admin/remote/sessies/${encodeURIComponent(start.sessie_id)}/stop`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reden: 'gestopt_gsm' }), keepalive: true,
      }).catch(() => {})
      return
    }
    this.sessieId = start.sessie_id
    this.sleutel = typeof start.sleutel === 'string' ? start.sleutel : null
    this.iceServers = Array.isArray(start.ice_servers) ? start.ice_servers : []
    this.relay = !!start.relay
    if (start.platform === 'mac' || start.platform === 'windows') this.sig.platform(start.platform)
    this.zetFase('verbinden')
    await kanaalKlaar
    const aanvraag: AanvraagBericht = { sessie_id: start.sessie_id, van: 'gsm', scherm: opts.scherm, kwaliteit: opts.kwaliteit }
    this.signaal(SIGNAAL.aanvraag, aanvraag)
    this.verbindenTimer = this.na(VERBINDEN_MAX_MS, () => this.teLangVerbinden())
    this.turnTimer = this.na(TURN_VERVERS_MS, () => void this.verversTurn())
  }

  /** Het eerste beeld is binnen: de sessie loopt. */
  beeldBinnen() {
    if (this.fase !== 'verbinden') return
    this.wis(this.verbindenTimer)
    this.verbindenTimer = null
    this.zetFase('actief')
  }

  private teLangVerbinden() {
    if (this.fase !== 'verbinden') return
    const einde: Einde = !this.offerGehad
      ? { titel: 'De laptop reageert niet', uitleg: 'Slaapt hij, of is de agent gesloten? Maak hem wakker en probeer opnieuw.', opnieuw: true }
      : this.iceGehad
        ? { titel: 'Het beeld komt niet door', uitleg: 'De verbinding staat, maar er komt geen beeld. Probeer opnieuw.', opnieuw: true }
        : {
          titel: 'Geen verbinding via dit netwerk',
          uitleg: this.relay
            ? 'Probeer een ander netwerk, bv. 4G in plaats van wifi.'
            : 'Gsm en laptop vinden elkaar niet rechtstreeks. Probeer op hetzelfde wifi, of vraag een beheerder de relay in te stellen.',
          opnieuw: true,
        }
    this.stop('verbinding_weg', { einde })
  }

  // ── Signaling ───────────────────────────────────────────────────────────────

  private inRij(f: () => Promise<void> | void) {
    this.rij = this.rij.then(f).catch((e) => console.warn('[remote]', e))
  }

  private maakPc(): RTCPeerConnection {
    const pc = new RTCPeerConnection({ iceServers: this.iceServers, bundlePolicy: 'max-bundle' })
    pc.onicecandidate = (e) => {
      if (pc !== this.pc || !this.sessieId) return
      const b: IceBericht = { sessie_id: this.sessieId, van: 'gsm', kandidaat: e.candidate ? e.candidate.toJSON() as IceBericht['kandidaat'] : null }
      this.signaal(SIGNAAL.ice, b)
    }
    pc.ontrack = (e) => {
      if (pc !== this.pc) return
      // Zo weinig mogelijk buffer: liever een haperend beeld dan een trage cursor.
      const r = e.receiver as unknown as { jitterBufferTarget?: number | null; playoutDelayHint?: number }
      try {
        if ('jitterBufferTarget' in r) r.jitterBufferTarget = 0
        else if ('playoutDelayHint' in r) r.playoutDelayHint = 0
      } catch { /* niet ondersteund */ }
      this.sig.stroom(e.streams[0] ?? new MediaStream([e.track]))
    }
    pc.ondatachannel = (e) => { if (pc === this.pc) this.koppelKanaal(e.channel) }
    const status = () => { if (pc === this.pc) this.opStatus(pc) }
    pc.oniceconnectionstatechange = status
    pc.onconnectionstatechange = status
    this.pc = pc
    return pc
  }

  private async opOffer(b: OfferBericht) {
    if (!b || b.sessie_id !== this.sessieId || b.van !== 'agent' || typeof b.sdp !== 'string') return
    if (this.fase !== 'verbinden' && this.fase !== 'actief' && this.fase !== 'herstellen') return
    this.offerGehad = true
    let pc = this.pc
    // Een herstart (ICE restart) gebruikt dezelfde verbinding; een volledig nieuwe offer
    // (na opnieuw-verbinden) een nieuwe, want de laptop begon dan ook opnieuw.
    if (!pc || (!b.herstart && pc.remoteDescription)) {
      if (pc) this.sluitPc()
      pc = this.maakPc()
    }
    await pc.setRemoteDescription({ type: 'offer', sdp: b.sdp })
    const wacht = this.wachtend
    this.wachtend = []
    for (const k of wacht) { try { await pc.addIceCandidate(k) } catch { /* van een vorige ronde */ } }
    const antwoord = await pc.createAnswer()
    await pc.setLocalDescription(antwoord)
    if (pc !== this.pc || !this.sessieId) return
    const a: AnswerBericht = { sessie_id: this.sessieId, van: 'gsm', sdp: pc.localDescription?.sdp ?? antwoord.sdp ?? '' }
    this.signaal(SIGNAAL.answer, a)
  }

  private async opIce(b: IceBericht) {
    if (!b || b.sessie_id !== this.sessieId || b.van !== 'agent' || !b.kandidaat?.candidate) return
    const k: RTCIceCandidateInit = {
      candidate: b.kandidaat.candidate,
      sdpMid: b.kandidaat.sdpMid ?? undefined,
      sdpMLineIndex: b.kandidaat.sdpMLineIndex ?? undefined,
      usernameFragment: b.kandidaat.usernameFragment ?? undefined,
    }
    const pc = this.pc
    if (!pc || !pc.remoteDescription) { this.wachtend.push(k); return }
    try { await pc.addIceCandidate(k) } catch { this.wachtend.push(k) }
  }

  private opStop(b: StopBericht) {
    if (!b || !this.sessieId || b.sessie_id !== this.sessieId || b.van === 'gsm') return
    const reden = b.reden in EINDE_TEKST ? b.reden : 'gestopt_laptop'
    this.gestoptBijServer = true
    this.eindig({ titel: EINDE_TEKST[reden], opnieuw: reden !== 'ontkoppeld' }, null)
  }

  private opGeweigerd(b: GeweigerdBericht) {
    if (!b || !this.sessieId || b.sessie_id !== this.sessieId || b.van !== 'agent') return
    const reden = (b.reden in WEIGER_TEKST ? b.reden : null) as WeigerReden | null
    this.gestoptBijServer = true
    this.eindig({ titel: reden ? WEIGER_TEKST[reden] : 'De laptop weigerde de sessie.', opnieuw: true }, null)
  }

  private opIngetrokken() {
    this.sig.presence(null, this.kanaalLive)
    // Dit bericht draagt geen zegel: ook de laptop en de server laten weten dat we stoppen.
    this.stop('ontkoppeld', { einde: { titel: EINDE_TEKST.ontkoppeld, opnieuw: false } })
  }

  // ── Verbinding bewaken en herstellen ────────────────────────────────────────

  private opStatus(pc: RTCPeerConnection) {
    const ice = pc.iceConnectionState
    const s = pc.connectionState
    if (ice === 'connected' || ice === 'completed' || s === 'connected') {
      this.iceGehad = true
      this.wis(this.herstelTimer)
      this.herstelTimer = null
      this.herstelPogingen = 0
      if (this.fase === 'herstellen') this.zetFase('actief')
      return
    }
    const weg = ice === 'disconnected' || s === 'disconnected'
    const mislukt = ice === 'failed' || s === 'failed'
    if (!weg && !mislukt) return
    // Tijdens het eerste verbinden wacht de timer van 15 s; daarna herstellen.
    if (this.fase === 'actief') {
      this.zetFase('herstellen')
      this.planHerstel()
    }
    // Mislukt = de agent haalt het niet met een ICE-restart: meteen opnieuw onderhandelen.
    if (mislukt && this.fase === 'herstellen' && this.herstelPogingen === 0) {
      this.wis(this.herstelTimer)
      this.opnieuwOnderhandelen()
    }
  }

  private planHerstel() {
    this.wis(this.herstelTimer)
    this.herstelTimer = this.na(TIJD.herstelMs, () => {
      this.herstelTimer = null
      if (this.fase !== 'herstellen') return
      this.opnieuwOnderhandelen()
    })
  }

  private opnieuwOnderhandelen() {
    if (this.fase !== 'herstellen' || !this.sessieId) return
    if (this.herstelPogingen >= TIJD.herstelPogingen) {
      this.stop('verbinding_weg', {
        einde: { titel: 'Geen verbinding meer', uitleg: 'Het lukte niet om de verbinding te herstellen. Kijk je netwerk na en probeer opnieuw.', opnieuw: true },
      })
      return
    }
    this.herstelPogingen++
    const b: OpnieuwBericht = { sessie_id: this.sessieId, van: 'gsm' }
    this.signaal(SIGNAAL.opnieuw, b)
    this.planHerstel()
  }

  // ── Datakanalen ─────────────────────────────────────────────────────────────

  private koppelKanaal(dc: RTCDataChannel) {
    if (dc.label === DATAKANAAL.snel) {
      this.dc.snel = dc
      // Agent 0.1.1+ stuurt de cursor hierover (onbetrouwbaar: een verloren positie is geen probleem).
      dc.onmessage = (e) => {
        const b = leesBericht<ControleBericht>(e.data)
        if (b?.e === 'cur') this.sig.controle(b)
      }
    }
    else if (dc.label === DATAKANAAL.input) this.dc.input = dc
    else if (dc.label === DATAKANAAL.controle) {
      this.dc.controle = dc
      dc.onmessage = (e) => {
        const b = leesBericht<ControleBericht>(e.data)
        if (!b) return
        if (b.e === 'pong') {
          if (typeof b.t === 'number') this.rtt = Math.max(0, Math.round(performance.now() - b.t))
          return
        }
        if (b.e === 'ping') { this.stuur('controle', { e: 'pong', t: b.t }); return }
        if (b.e === 'stats') { this.agentStats = b; return }
        this.sig.controle(b)
      }
      const startPing = () => {
        if (this.pingTimer) clearInterval(this.pingTimer)
        this.pingTimer = setInterval(() => void this.meet(), PING_MS)
        void this.meet()
      }
      if (dc.readyState === 'open') startPing()
      else dc.onopen = startPing
    }
  }

  /**
   * Stuurt een bericht als het kanaal open is. Muisbewegingen worden overgeslagen
   * zodra er iets in de wachtrij staat: een oude positie is waardeloos en laat de
   * cursor achterlopen (de volgende komt meteen).
   */
  stuur(kanaal: 'snel' | 'input' | 'controle', b: InputBericht | ControleBericht): boolean {
    const dc = this.dc[kanaal]
    if (!dc || dc.readyState !== 'open') return false
    if (kanaal === 'snel' && dc.bufferedAmount > 2_048) return false
    try { dc.send(JSON.stringify(b)); return true } catch { return false }
  }

  private async meet() {
    const pc = this.pc
    if (!pc) return
    this.stuur('controle', { e: 'ping', t: performance.now() })
    try {
      const rapport = await pc.getStats()
      const lijst: Record<string, unknown>[] = []
      rapport.forEach((s) => lijst.push(s as unknown as Record<string, unknown>))
      this.meting = leesStats(lijst, this.meting, performance.now())
    } catch { /* gesloten */ }
    const a = this.agentStats
    this.sig.meting({
      rtt: this.rtt ?? (a?.rtt ?? null),
      fps: this.meting?.fps ?? (a?.fps ?? null),
      type: this.meting?.type ?? (a?.type ?? null),
      kbps: a?.kbps ?? null,
    })
  }

  private async verversTurn() {
    if (!this.sessieId || this.fase === 'einde' || this.fase === 'rust') return
    try {
      const r = await fetch('/api/admin/remote/turn', {
        method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessie_id: this.sessieId }),
      })
      const j = (await r.json().catch(() => ({}))) as { ice_servers?: RTCIceServer[] }
      if (r.ok && Array.isArray(j.ice_servers) && j.ice_servers.length) {
        this.iceServers = j.ice_servers
        const pc = this.pc
        if (pc) pc.setConfiguration({ ...pc.getConfiguration(), iceServers: j.ice_servers })
      }
    } catch { /* volgende keer opnieuw */ }
    const f = this.huidigeFase
    if (f !== 'einde' && f !== 'rust') this.turnTimer = this.na(TURN_VERVERS_MS, () => void this.verversTurn())
  }

  // ── Stoppen ─────────────────────────────────────────────────────────────────

  /**
   * Stopt de sessie: alles loslaten op de laptop, de agent verwittigen, de
   * server laten weten (sendBeacon als de pagina weggaat) en opruimen.
   */
  stop(reden: EindeReden, opts: { einde?: Einde; beacon?: boolean } = {}) {
    if (this.fase === 'rust' || this.fase === 'einde') return
    const id = this.sessieId
    if (id && !this.gestoptBijServer) {
      this.gestoptBijServer = true
      this.stuur('input', { e: 'los' })
      const b: StopBericht = { sessie_id: id, van: 'gsm', reden }
      this.signaal(SIGNAAL.stop, b)
      const url = `/api/admin/remote/sessies/${encodeURIComponent(id)}/stop`
      const body = JSON.stringify({ reden })
      let verstuurd = false
      if (opts.beacon && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        try { verstuurd = navigator.sendBeacon(url, new Blob([body], { type: 'application/json' })) } catch { verstuurd = false }
      }
      if (!verstuurd) void fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true, cache: 'no-store' }).catch(() => {})
    }
    this.eindig(opts.einde ?? { titel: EINDE_TEKST[reden], opnieuw: true }, opts.beacon ? 0 : 250)
  }

  /** Bij het verlaten van het scherm: stoppen als er iets loopt en het kanaal sluiten. */
  opruimen(beacon = false) {
    if (this.opgeruimd) return
    this.stop('gestopt_gsm', { beacon })
    this.opgeruimd = true
    const ch = this.kanaal
    this.kanaal = null
    if (ch) void this.supabase.removeChannel(ch)
  }

  /** De app ging naar de achtergrond of komt terug. */
  achtergrond(verborgen: boolean) {
    this.stuur('controle', verborgen ? { e: 'achtergrond' } : { e: 'voorgrond' })
  }

  // ── Intern ──────────────────────────────────────────────────────────────────

  private eindig(einde: Einde, sluitNaMs: number | null) {
    this.wisAlleTimers()
    if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null }
    const pc = this.pc
    const kanalen = this.dc
    this.pc = null
    this.dc = {}
    const sluit = () => {
      for (const k of Object.values(kanalen)) { try { k?.close() } catch { /* al dicht */ } }
      try { pc?.close() } catch { /* al dicht */ }
    }
    // Even wachten zodat 'los' nog vertrekt; bij het weggaan van de pagina meteen.
    if (sluitNaMs) setTimeout(sluit, sluitNaMs)
    else sluit()
    this.sessieId = null
    this.zetFase('einde')
    this.sig.einde(einde)
  }

  private sluitPc() {
    const pc = this.pc
    this.pc = null
    for (const k of Object.values(this.dc)) { try { k?.close() } catch { /* al dicht */ } }
    this.dc = {}
    try { pc?.close() } catch { /* al dicht */ }
  }

  private nieuweRonde() {
    this.wisAlleTimers()
    this.sluitPc()
    this.wachtend = []
    this.rij = Promise.resolve()
    this.offerGehad = false
    this.iceGehad = false
    this.herstelPogingen = 0
    this.gestoptBijServer = false
    this.rtt = null
    this.meting = null
    this.agentStats = null
    this.sessieId = null
  }

  private zetFase(f: Fase) {
    if (this.fase === f) return
    this.fase = f
    this.sig.fase(f)
  }

  private na(ms: number, f: () => void) {
    const t = setTimeout(() => { this.timers.delete(t); f() }, ms)
    this.timers.add(t)
    return t
  }

  private wis(t: ReturnType<typeof setTimeout> | null) {
    if (!t) return
    clearTimeout(t)
    this.timers.delete(t)
  }

  private wisAlleTimers() {
    for (const t of this.timers) clearTimeout(t)
    this.timers.clear()
    this.verbindenTimer = null
    this.herstelTimer = null
    this.turnTimer = null
  }
}
