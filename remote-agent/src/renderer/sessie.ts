/**
 * Eén sessie tegelijk: aanvraag nakijken, schermopname, WebRTC (de agent biedt
 * aan), herstel bij een haperende verbinding en netjes stoppen.
 *
 * Over de offer: `herstart: true` = ICE-restart op dezelfde verbinding (de gsm
 * antwoordt op zijn bestaande RTCPeerConnection). Zonder `herstart` is het een
 * nieuwe verbinding (eerste offer, of opnieuw onderhandelen na
 * `opnieuw-verbinden` of een mislukt herstel): de gsm maakt dan een nieuwe
 * RTCPeerConnection en wacht op de nieuwe datakanalen.
 *
 * Wat over de datakanalen binnenkomt, gaat ongelezen naar het hoofdproces
 * (dat kijkt elk bericht na). Hier wordt nooit invoer of beeld gelogd.
 */
import {
  DATAKANAAL,
  SIGNAAL,
  TIJD,
  leesBericht,
  type ControleBericht,
  type EindeReden,
  type Kwaliteit,
  type WeigerReden,
} from '../../../lib/remote/protocol'
import { naSessieControle } from '../../../lib/remote/model'
import { metZegel, zegelKlopt } from '../../../lib/remote/zegel'
import type { AgentApi, AgentStand, CursorPunt, IceServer, InitData, SchermKeuze } from '../shared/ipc'
import { Statistieken } from './stats'
import type { Verbinding } from './verbinding'
import { isKwaliteit, neemSchermOp, pasKwaliteitToe, zetCodecVoorkeur } from './video'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const EINDE_REDENEN: readonly EindeReden[] = [
  'gestopt_gsm',
  'gestopt_laptop',
  'gestopt_eigenaar',
  'overgenomen',
  'geen_invoer',
  'max_duur',
  'achtergrond',
  'verbinding_weg',
  'ontkoppeld',
  'remote_uit',
  'vergrendeld',
  'offline',
  'niet_verbonden',
]
/** Zonder verbinding binnen deze tijd: mislukt. */
const VERBIND_TIMEOUT_MS = 30_000
/** TURN-gegevens gelden 2 uur: ruim op voorhand vernieuwen. */
const TURN_VERVERS_MS = 100 * 60_000
const STATS_MS = 2_000
/** Zo vaak kijkt de agent na of zijn sessie in de databank nog loopt. */
const CONTROLE_MS = 20_000
/** Zo vaak na elkaar mag de sessie ontbreken in de databank voor we stoppen. */
const MAX_ZONDER_RIJ = 3
/** Zo lang stabiel verbonden = de herstelpogingen tellen opnieuw. */
const STABIEL_MS = 60_000
const MAX_INPUT = 20_000
const MAX_CONTROLE = 4_000
const LOS = '{"e":"los"}'

type DbStatus = 'verbonden' | 'beeindigd' | 'geweigerd' | 'mislukt'
type Rij = { id: string; apparaat_id: string; status: string; gestart_op: string; gebruiker_naam: string | null; einde_reden: string | null; sleutel?: string | null }

type Fase = 'voorbereiden' | 'verbinden' | 'verbonden'

type Timer = ReturnType<typeof setTimeout>

class Sessie {
  fase: Fase = 'voorbereiden'
  gestopt = false
  pc: RTCPeerConnection | null = null
  stream: MediaStream | null = null
  track: MediaStreamTrack | null = null
  sender: RTCRtpSender | null = null
  kanalen: RTCDataChannel[] = []
  controle: RTCDataChannel | null = null
  /** Onbetrouwbaar en ongeordend: de cursor gaat hierover (een verloren positie is geen probleem). */
  snel: RTCDataChannel | null = null
  keuze: SchermKeuze | null = null
  iceServers: IceServer[] = []
  /** Kandidaten van de gsm die binnenkwamen vóór het answer. */
  wachtendeIce: RTCIceCandidateInit[] = []
  /** Onze kandidaten van voor de offer vertrok. */
  uitgaandeIce: (RTCIceCandidateInit | null)[] = []
  offerWeg = false
  answerGezet = false
  pogingen = 0
  ooitVerbonden = false
  verbondenOp = 0
  laatsteInvoer = Date.now()
  opAchtergrond = false
  schermWissel = false
  /** Hoeveel keer na elkaar de databank antwoordde dat deze sessie niet bestaat. */
  zonderRij = 0
  readonly stats = new Statistieken()
  private readonly timers = new Map<string, Timer>()
  private readonly intervallen = new Map<string, ReturnType<typeof setInterval>>()

  constructor(
    readonly id: string,
    readonly gebruiker: string | null,
    public kwaliteit: Kwaliteit,
    /** Voor het zegel op de berichten; null = de databank gaf er geen. */
    readonly sleutel: string | null,
  ) {}

  timer(naam: string, fn: () => void, ms: number): void {
    this.wis(naam)
    this.timers.set(
      naam,
      setTimeout(() => {
        this.timers.delete(naam)
        if (!this.gestopt) fn()
      }, ms),
    )
  }

  heeft(naam: string): boolean {
    return this.timers.has(naam)
  }

  wis(naam: string): void {
    const t = this.timers.get(naam)
    if (t !== undefined) clearTimeout(t)
    this.timers.delete(naam)
  }

  interval(naam: string, fn: () => void, ms: number): void {
    const oud = this.intervallen.get(naam)
    if (oud !== undefined) clearInterval(oud)
    this.intervallen.set(
      naam,
      setInterval(() => {
        if (!this.gestopt) fn()
      }, ms),
    )
  }

  wisAlles(): void {
    for (const t of this.timers.values()) clearTimeout(t)
    for (const t of this.intervallen.values()) clearInterval(t)
    this.timers.clear()
    this.intervallen.clear()
  }
}

type Deps = {
  api: AgentApi
  verbinding: Verbinding
  init: InitData
  stand: () => AgentStand
  /** Presence en heartbeat meteen bijwerken. */
  werkBij: () => void
}

type EindeOpties = {
  status?: Exclude<DbStatus, 'verbonden'>
  /** Stuur `sessie-stop` naar de gsm. */
  zendStop?: boolean
  /** Stuur `sessie-geweigerd` in plaats van `sessie-stop`. */
  weigerReden?: WeigerReden
}

function isEindeReden(v: unknown): v is EindeReden {
  return typeof v === 'string' && (EINDE_REDENEN as readonly string[]).includes(v)
}

function heeftTurn(lijst: IceServer[]): boolean {
  return lijst.some((s) => (Array.isArray(s.urls) ? s.urls : [s.urls]).some((u) => /^turns?:/.test(u)))
}

export class SessieBeheer {
  private huidig: Sessie | null = null
  private wachtrij: Promise<void> = Promise.resolve()
  private nakijken: Promise<unknown> = Promise.resolve()

  constructor(private readonly d: Deps) {
    d.api.opCursor((p) => this.cursor(p))
  }

  get sessieId(): string | null {
    return this.huidig && !this.huidig.gestopt ? this.huidig.id : null
  }

  private log(niveau: 'info' | 'warn' | 'error', tekst: string): void {
    this.d.api.log(niveau, tekst)
  }

  // ── Signaling ──────────────────────────────────────────────────────────────

  opBericht(event: string, payload: unknown): void {
    if (!payload || typeof payload !== 'object') return
    const p = payload as Record<string, unknown>
    switch (event) {
      case SIGNAAL.aanvraag:
        // Aanvragen na elkaar; de rest meteen.
        this.wachtrij = this.wachtrij
          .then(() => this.aanvraag(p))
          .catch((e: unknown) => this.log('error', `Aanvraag: ${(e as Error)?.message ?? e}`))
        return
      case SIGNAAL.answer:
        void this.alsEcht(event, p, () => this.answer(p))
        return
      case SIGNAAL.ice:
        void this.alsEcht(event, p, () => this.ice(p))
        return
      case SIGNAAL.stop:
        void this.alsEcht(event, p, () => this.stopVanBuiten(p))
        return
      case SIGNAAL.opnieuw:
        void this.alsEcht(event, p, () => this.opnieuw(p))
        return
    }
  }

  private async zend(event: string, payload: object, sleutel: string | null): Promise<void> {
    await this.d.verbinding.zend(event, await metZegel(sleutel, event, payload))
  }

  /** Voor de lopende sessie, en verzegeld met haar sleutel (het kanaal is van iedereen met toegang). */
  private async alsEcht(event: string, p: Record<string, unknown>, doe: () => unknown): Promise<void> {
    const s = this.huidig
    if (!s || s.gestopt || p.sessie_id !== s.id) return
    // Na elkaar nakijken, zodat de berichten in volgorde blijven.
    const echt = this.nakijken.then(() => zegelKlopt(s.sleutel, event, p)).catch(() => false)
    this.nakijken = echt
    if (await echt) await doe()
    else this.log('warn', `Bericht zonder geldig zegel genegeerd: ${event}`)
  }

  private async leesRij(id: string): Promise<Rij | null> {
    return (await this.zoekRij(id)).rij
  }

  /** `fout` = het lezen lukte niet, dus we weten niet of de sessie nog bestaat. */
  private async zoekRij(id: string): Promise<{ rij: Rij | null; fout: boolean }> {
    const { data, error } = await this.d.verbinding.db
      .from('remote_sessies')
      .select('*') // de kolom sleutel hoeft er niet te zijn
      .eq('id', id)
      .maybeSingle()
    if (error) {
      this.log('warn', `Sessie lezen mislukt: ${error.message}`)
      return { rij: null, fout: true }
    }
    return { rij: (data as Rij | null) ?? null, fout: false }
  }

  private async rpc(
    id: string,
    status: DbStatus,
    reden: string | null,
    type: 'direct' | 'relay' | null,
    statistieken: Record<string, unknown> | null,
  ): Promise<boolean | null> {
    try {
      const { data, error } = await this.d.verbinding.db.rpc('remote_sessie_update', {
        p_sessie_id: id,
        p_status: status,
        p_reden: reden,
        p_verbindingstype: type,
        p_statistieken: statistieken,
      })
      if (error) {
        this.log('warn', `Sessiestatus ${status} bewaren mislukt: ${error.message}`)
        return null
      }
      return data === true
    } catch (e) {
      this.log('warn', `Sessiestatus ${status} bewaren mislukt: ${(e as Error).message}`)
      return null
    }
  }

  private async weiger(id: string, reden: WeigerReden, bewaar: boolean, sleutel: string | null): Promise<void> {
    this.log('info', `Sessie geweigerd: ${reden}`)
    await Promise.all([
      this.zend(SIGNAAL.geweigerd, { sessie_id: id, van: 'agent', reden }, sleutel),
      bewaar ? this.rpc(id, 'geweigerd', reden, null, null) : Promise.resolve(null),
    ])
  }

  private async aanvraag(p: Record<string, unknown>): Promise<void> {
    const id = p.sessie_id
    if (typeof id !== 'string' || !UUID.test(id) || p.van !== 'gsm') return

    const bestaand = this.huidig
    if (bestaand && !bestaand.gestopt && bestaand.id === id) {
      if (!(await zegelKlopt(bestaand.sleutel, SIGNAAL.aanvraag, p))) return
      // Dezelfde aanvraag nog eens (de gsm kreeg geen offer): stuur ze opnieuw.
      const lokaal = bestaand.pc?.localDescription
      if (!bestaand.ooitVerbonden && bestaand.offerWeg && lokaal?.type === 'offer') {
        await this.zend(SIGNAAL.offer, { sessie_id: id, van: 'agent', sdp: lokaal.sdp }, bestaand.sleutel)
      }
      return
    }

    // 1. Bestaat de sessie echt, voor deze laptop, en is ze nog vers?
    const rij = await this.leesRij(id)
    if (!rij || rij.apparaat_id !== this.d.init.apparaat_id) {
      await this.weiger(id, 'sessie_ongeldig', false, null)
      return
    }
    const sleutel = rij.sleutel ?? null
    // Niet van wie de sessie startte: negeren, zonder aan de sessie te raken.
    if (!(await zegelKlopt(sleutel, SIGNAAL.aanvraag, p))) {
      this.log('warn', 'Aanvraag zonder geldig zegel genegeerd')
      return
    }
    const nu = Date.now() + (this.d.stand().klok_ms || 0)
    const leeftijd = nu - Date.parse(rij.gestart_op)
    const vers = Number.isFinite(leeftijd) && leeftijd < TIJD.aanvraagGeldigMs && leeftijd > -TIJD.aanvraagGeldigMs
    if (rij.status !== 'aangevraagd' || !vers) {
      await this.weiger(id, 'sessie_ongeldig', rij.status === 'aangevraagd', sleutel)
      return
    }

    // 2. Mag het op deze laptop?
    const st = this.d.stand()
    let reden: WeigerReden | null = null
    if (!st.remote_aan) reden = 'remote_uit'
    else if (st.vergrendeld) reden = 'vergrendeld'
    else if (st.update_nodig) reden = 'update_nodig'
    else if (st.rechten.toegankelijkheid === 'nodig') reden = 'rechten_nodig'
    // Schermopname 'nodig': toch proberen. Lukt het niet, dan rechten_nodig (zie hieronder).
    if (reden) {
      await this.weiger(id, reden, true, sleutel)
      return
    }

    // 3. Loopt er nog een sessie? Enkel weigeren als die echt nog verbonden is.
    const oud = this.huidig
    if (oud && !oud.gestopt) {
      if (oud.fase === 'verbonden' && this.echtVerbonden(oud)) {
        const oudeRij = await this.leesRij(oud.id)
        const nogActief = oudeRij !== null && (oudeRij.status === 'aangevraagd' || oudeRij.status === 'verbonden')
        if (this.huidig === oud && !oud.gestopt && nogActief) {
          await this.weiger(id, 'al_bezig', true, sleutel)
          return
        }
      }
      // Een oude sessie die stopt of nog verbindt: meteen opruimen, de nieuwe gaat voor.
      if (!oud.gestopt) void this.beeindig(oud, 'overgenomen', { zendStop: true })
    }

    // 4. Aanvaarden.
    await this.start(id, rij.gebruiker_naam, isKwaliteit(p.kwaliteit) ? p.kwaliteit : 'auto', p.scherm, sleutel)
  }

  private echtVerbonden(s: Sessie): boolean {
    const pc = s.pc
    if (!pc) return false
    return pc.connectionState === 'connected' || pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed'
  }

  private meld(s: Sessie): void {
    if (this.huidig !== s || s.gestopt) return
    this.d.api.sessie({
      fase: s.fase === 'verbonden' ? 'verbonden' : 'verbinden',
      sessie_id: s.id,
      gebruiker_naam: s.gebruiker,
    })
    this.d.werkBij()
  }

  private async start(id: string, gebruiker: string | null, kwaliteit: Kwaliteit, scherm: unknown, sleutel: string | null): Promise<void> {
    const s = new Sessie(id, gebruiker, kwaliteit, sleutel)
    this.huidig = s
    s.fase = 'verbinden'
    this.log('info', 'Sessie aanvaard, verbinden')
    this.meld(s)
    s.timer('verbind', () => void this.beeindig(s, 'niet_verbonden', { status: 'mislukt', zendStop: true }), VERBIND_TIMEOUT_MS)

    try {
      s.keuze = await this.d.api.kiesScherm(typeof scherm === 'string' && scherm.length < 40 ? scherm : null)
      if (s.gestopt) return
      const [ice, stream] = await Promise.all([
        this.d.api.turn(id),
        neemSchermOp(this.d.api).catch((e: unknown) => {
          this.log('warn', `Schermopname mislukt: ${(e as Error)?.name ?? 'fout'}`)
          return null
        }),
      ])
      if (!stream) {
        this.d.api.schermMislukt()
        const reden: WeigerReden = this.d.init.platform === 'mac' ? 'rechten_nodig' : 'scherm_mislukt'
        await this.beeindig(s, 'niet_verbonden', { status: 'geweigerd', weigerReden: reden })
        return
      }
      if (s.gestopt) {
        for (const t of stream.getTracks()) t.stop()
        return
      }
      this.d.api.schermGelukt()
      s.iceServers = ice
      this.zetStream(s, stream)
      await this.maakVerbinding(s)
    } catch (e) {
      this.log('error', `Verbinding opzetten mislukt: ${(e as Error)?.message ?? e}`)
      await this.beeindig(s, 'niet_verbonden', { status: 'mislukt', zendStop: true })
    }
  }

  private zetStream(s: Sessie, stream: MediaStream): void {
    const track = stream.getVideoTracks()[0]
    if (!track) throw new Error('geen videospoor')
    s.stream = stream
    s.track = track
    track.onended = () => {
      if (s.gestopt || s.track !== track) return
      this.log('warn', 'Schermopname gestopt, opnieuw starten')
      void this.wisselScherm(s, s.keuze?.actief ?? null, true)
    }
  }

  /** Sluit de huidige RTCPeerConnection zonder de sessie te stoppen. */
  private sluitPc(s: Sessie): void {
    const pc = s.pc
    s.pc = null
    s.controle = null
    s.snel = null
    for (const k of s.kanalen) {
      k.onopen = null
      k.onclose = null
      k.onmessage = null
      try {
        k.close()
      } catch {
        // al dicht
      }
    }
    s.kanalen = []
    if (pc) {
      pc.onicecandidate = null
      pc.oniceconnectionstatechange = null
      pc.onconnectionstatechange = null
      try {
        pc.close()
      } catch {
        // al dicht
      }
    }
  }

  /** Nieuwe RTCPeerConnection met de drie datakanalen, en de offer. */
  private async maakVerbinding(s: Sessie): Promise<void> {
    if (!s.track || !s.stream) throw new Error('geen beeld')
    this.sluitPc(s)
    const pc = new RTCPeerConnection({
      iceServers: s.iceServers as RTCIceServer[],
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
    })
    s.pc = pc
    s.offerWeg = false
    s.answerGezet = false
    s.wachtendeIce = []
    s.uitgaandeIce = []
    s.stats.nieuweVerbinding()

    const tr = pc.addTransceiver(s.track, { direction: 'sendonly', streams: [s.stream] })
    zetCodecVoorkeur(tr)
    s.sender = tr.sender

    const snel = pc.createDataChannel(DATAKANAAL.snel, { ordered: false, maxRetransmits: 0 })
    const input = pc.createDataChannel(DATAKANAAL.input, { ordered: true })
    const controle = pc.createDataChannel(DATAKANAAL.controle, { ordered: true })
    s.kanalen = [snel, input, controle]
    s.controle = controle
    s.snel = snel
    snel.onmessage = (ev) => this.opInput(s, ev)
    input.onmessage = (ev) => this.opInput(s, ev)
    controle.onmessage = (ev) => this.opControle(s, ev)
    controle.onopen = () => {
      if (s.pc === pc) this.zendSchermen(s)
    }
    for (const k of s.kanalen) k.onclose = () => this.kanaalDicht(s, pc)

    pc.onicecandidate = (ev) => {
      if (s.pc !== pc || s.gestopt) return
      const kandidaat = ev.candidate ? ev.candidate.toJSON() : null
      if (!s.offerWeg) {
        s.uitgaandeIce.push(kandidaat)
        return
      }
      void this.zend(SIGNAAL.ice, { sessie_id: s.id, van: 'agent', kandidaat }, s.sleutel)
    }
    pc.oniceconnectionstatechange = () => this.iceStand(s, pc)
    pc.onconnectionstatechange = () => this.verbindStand(s, pc)

    const offer = await pc.createOffer()
    if (s.pc !== pc || s.gestopt) return
    await pc.setLocalDescription(offer)
    if (s.pc !== pc || s.gestopt || !pc.localDescription) return
    await this.zend(SIGNAAL.offer, { sessie_id: s.id, van: 'agent', sdp: pc.localDescription.sdp }, s.sleutel)
    s.offerWeg = true
    for (const k of s.uitgaandeIce.splice(0)) {
      void this.zend(SIGNAAL.ice, { sessie_id: s.id, van: 'agent', kandidaat: k }, s.sleutel)
    }
  }

  private async answer(p: Record<string, unknown>): Promise<void> {
    const s = this.huidig
    if (!s || s.gestopt || p.sessie_id !== s.id || p.van !== 'gsm') return
    if (typeof p.sdp !== 'string' || p.sdp.length > 200_000) return
    const pc = s.pc
    if (!pc || pc.signalingState !== 'have-local-offer') return
    try {
      await pc.setRemoteDescription({ type: 'answer', sdp: p.sdp })
    } catch (e) {
      this.log('warn', `Answer niet bruikbaar: ${(e as Error)?.name ?? 'fout'}`)
      return
    }
    if (s.pc !== pc || s.gestopt) return
    s.answerGezet = true
    for (const k of s.wachtendeIce.splice(0)) {
      await pc.addIceCandidate(k).catch(() => undefined)
    }
    if (s.sender && s.track) void pasKwaliteitToe(s.sender, s.track, s.kwaliteit)
  }

  private async ice(p: Record<string, unknown>): Promise<void> {
    const s = this.huidig
    if (!s || s.gestopt || p.sessie_id !== s.id || p.van !== 'gsm') return
    const k = p.kandidaat
    if (k === null || !k || typeof k !== 'object') return
    const r = k as Record<string, unknown>
    if (typeof r.candidate !== 'string' || r.candidate.length > 2_000) return
    const init: RTCIceCandidateInit = {
      candidate: r.candidate,
      sdpMid: typeof r.sdpMid === 'string' ? r.sdpMid : null,
      sdpMLineIndex: typeof r.sdpMLineIndex === 'number' ? r.sdpMLineIndex : null,
      usernameFragment: typeof r.usernameFragment === 'string' ? r.usernameFragment : null,
    }
    const pc = s.pc
    if (!pc || !s.answerGezet) {
      if (s.wachtendeIce.length < 200) s.wachtendeIce.push(init)
      return
    }
    await pc.addIceCandidate(init).catch(() => undefined)
  }

  private stopVanBuiten(p: Record<string, unknown>): void {
    const s = this.huidig
    if (!s || s.gestopt || p.sessie_id !== s.id) return
    if (p.van !== 'gsm' && p.van !== 'server') return
    const reden = isEindeReden(p.reden) ? p.reden : 'gestopt_gsm'
    void this.beeindig(s, reden, { status: 'beeindigd' })
  }

  private async opnieuw(p: Record<string, unknown>): Promise<void> {
    const s = this.huidig
    if (!s || s.gestopt || p.sessie_id !== s.id || p.van !== 'gsm') return
    if (!s.track) return // nog aan het voorbereiden: de eerste offer komt nog
    if (s.pogingen >= TIJD.herstelPogingen) {
      await this.beeindig(s, s.ooitVerbonden ? 'verbinding_weg' : 'niet_verbonden', {
        status: s.ooitVerbonden ? 'beeindigd' : 'mislukt',
        zendStop: true,
      })
      return
    }
    s.pogingen++
    this.log('info', `Opnieuw onderhandelen op vraag van de gsm (${s.pogingen}/${TIJD.herstelPogingen})`)
    if (!s.ooitVerbonden) {
      s.timer('verbind', () => void this.beeindig(s, 'niet_verbonden', { status: 'mislukt', zendStop: true }), VERBIND_TIMEOUT_MS)
    } else {
      this.startHerstel(s)
    }
    await this.maakVerbinding(s).catch((e: unknown) => this.log('warn', `Opnieuw onderhandelen mislukt: ${(e as Error)?.message}`))
  }

  // ── Verbindingsstatus en herstel ───────────────────────────────────────────

  private verbindStand(s: Sessie, pc: RTCPeerConnection): void {
    if (s.pc !== pc || s.gestopt) return
    const st = pc.connectionState
    if (st === 'connected') this.verbonden(s, pc)
    else if (st === 'failed' && s.ooitVerbonden) void this.iceHerstart(s, pc)
  }

  private iceStand(s: Sessie, pc: RTCPeerConnection): void {
    if (s.pc !== pc || s.gestopt) return
    const st = pc.iceConnectionState
    if (st === 'connected' || st === 'completed') {
      s.wis('ice')
      return
    }
    if (!s.ooitVerbonden) return // vóór de eerste verbinding: de verbind-timer en de gsm beslissen
    if (st === 'disconnected') {
      s.wis('stabiel')
      this.startHerstel(s)
      if (!s.heeft('ice')) s.timer('ice', () => void this.iceHerstart(s, pc), TIJD.iceHerstartNaMs)
    } else if (st === 'failed') {
      s.wis('ice')
      s.wis('stabiel')
      void this.iceHerstart(s, pc)
    }
  }

  private startHerstel(s: Sessie): void {
    if (!s.heeft('herstel')) s.timer('herstel', () => void this.herstelVerlopen(s), TIJD.herstelMs)
  }

  private async iceHerstart(s: Sessie, pc: RTCPeerConnection): Promise<void> {
    if (s.pc !== pc || s.gestopt) return
    const st = pc.iceConnectionState
    if (st === 'connected' || st === 'completed') return
    this.startHerstel(s)
    if (pc.signalingState !== 'stable') return // er loopt al een onderhandeling; het herstel volgt
    try {
      this.log('info', 'ICE opnieuw starten')
      const offer = await pc.createOffer({ iceRestart: true })
      if (s.pc !== pc || s.gestopt) return
      await pc.setLocalDescription(offer)
      if (s.pc !== pc || s.gestopt || !pc.localDescription) return
      s.answerGezet = false
      s.wachtendeIce = []
      await this.zend(SIGNAAL.offer, { sessie_id: s.id, van: 'agent', sdp: pc.localDescription.sdp, herstart: true }, s.sleutel)
    } catch (e) {
      this.log('warn', `ICE-restart mislukt: ${(e as Error)?.name ?? 'fout'}`)
    }
  }

  /** Na herstelMs nog altijd geen verbinding: opnieuw onderhandelen, of stoppen. */
  private async herstelVerlopen(s: Sessie): Promise<void> {
    if (s.gestopt) return
    if (this.echtVerbonden(s) && s.controle?.readyState === 'open') return
    if (s.opAchtergrond) {
      // De gsm staat op de achtergrond: wachten op de gsm of op de achtergrond-timer.
      this.startHerstel(s)
      return
    }
    if (s.pogingen >= TIJD.herstelPogingen) {
      await this.beeindig(s, 'verbinding_weg', { status: 'beeindigd', zendStop: true })
      return
    }
    s.pogingen++
    this.log('info', `Opnieuw onderhandelen (${s.pogingen}/${TIJD.herstelPogingen})`)
    this.d.api.input(LOS)
    this.startHerstel(s)
    await this.maakVerbinding(s).catch((e: unknown) => this.log('warn', `Opnieuw onderhandelen mislukt: ${(e as Error)?.message}`))
  }

  private kanaalDicht(s: Sessie, pc: RTCPeerConnection): void {
    if (s.pc !== pc || s.gestopt) return
    this.d.api.input(LOS)
    if (s.ooitVerbonden) this.startHerstel(s)
  }

  private verbonden(s: Sessie, pc: RTCPeerConnection): void {
    s.wis('ice')
    s.wis('herstel')
    s.timer(
      'stabiel',
      () => {
        s.pogingen = 0
      },
      STABIEL_MS,
    )
    if (s.ooitVerbonden) {
      this.log('info', 'Verbinding hersteld')
      return
    }
    s.ooitVerbonden = true
    s.fase = 'verbonden'
    s.verbondenOp = Date.now()
    s.laatsteInvoer = Date.now()
    s.wis('verbind')
    this.log('info', 'Verbonden')
    this.meld(s)

    void (async () => {
      const m = await s.stats.meet(pc)
      const ok = await this.rpc(s.id, 'verbonden', null, m?.type ?? null, null)
      if (ok === false && !s.gestopt) {
        // De databank kent de sessie niet meer als lopend: nakijken en dan stoppen.
        const rij = await this.leesRij(s.id)
        if (!s.gestopt && (!rij || (rij.status !== 'aangevraagd' && rij.status !== 'verbonden'))) {
          this.log('warn', 'De sessie is niet meer actief in de databank')
          await this.beeindig(s, 'verbinding_weg', { zendStop: true })
        }
      }
    })()

    s.interval('stats', () => void this.meetEnZend(s), STATS_MS)
    s.interval('databank', () => void this.controleerRij(s), CONTROLE_MS)
    s.interval(
      'invoer',
      () => {
        if (Date.now() - s.laatsteInvoer > TIJD.geenInvoerMs) void this.beeindig(s, 'geen_invoer', { zendStop: true })
      },
      15_000,
    )
    s.timer('max', () => void this.beeindig(s, 'max_duur', { zendStop: true }), TIJD.maxDuurMs)
    s.interval('turn', () => void this.verversTurn(s), TURN_VERVERS_MS)
    if (s.sender && s.track) void pasKwaliteitToe(s.sender, s.track, s.kwaliteit)
  }

  /** Vangnet voor een stopbericht dat verloren ging. Een leesfout stopt nooit een sessie. */
  private async controleerRij(s: Sessie): Promise<void> {
    const { rij, fout } = await this.zoekRij(s.id).catch(() => ({ rij: null, fout: true }))
    if (s.gestopt) return
    // Weg uit de databank, want het account van wie overnam is verwijderd. Pas na enkele keren na elkaar.
    s.zonderRij = rij || fout ? 0 : s.zonderRij + 1
    if (s.zonderRij >= MAX_ZONDER_RIJ) {
      this.log('warn', 'De sessie bestaat niet meer in de databank')
      await this.beeindig(s, 'gestopt_eigenaar', { zendStop: true })
      return
    }
    const wat = naSessieControle(rij)
    if (wat === 'verder') return
    if (wat === 'meld') {
      await this.rpc(s.id, 'verbonden', null, s.stats.type, null)
      return
    }
    this.log('warn', 'De sessie is gestopt in de databank')
    await this.beeindig(s, wat, { zendStop: true })
  }

  private async meetEnZend(s: Sessie): Promise<void> {
    const pc = s.pc
    if (!pc) return
    const m = await s.stats.meet(pc)
    if (!m || s.pc !== pc || s.gestopt) return
    this.zendControle(s, { e: 'stats', fps: m.fps, kbps: m.kbps, rtt: m.rtt, type: m.type })
  }

  private async verversTurn(s: Sessie): Promise<void> {
    const ice = await this.d.api.turn(s.id)
    if (s.gestopt || !heeftTurn(ice)) return
    s.iceServers = ice
    const pc = s.pc
    if (!pc) return
    try {
      pc.setConfiguration({ ...pc.getConfiguration(), iceServers: ice as RTCIceServer[] })
      this.log('info', 'TURN-gegevens vernieuwd')
    } catch (e) {
      this.log('warn', `TURN vernieuwen mislukt: ${(e as Error)?.name ?? 'fout'}`)
    }
  }

  // ── Datakanalen ────────────────────────────────────────────────────────────

  private opInput(s: Sessie, ev: MessageEvent): void {
    if (s.gestopt || typeof ev.data !== 'string' || ev.data.length > MAX_INPUT) return
    s.laatsteInvoer = Date.now()
    this.d.api.input(ev.data)
  }

  private opControle(s: Sessie, ev: MessageEvent): void {
    if (s.gestopt || typeof ev.data !== 'string' || ev.data.length > MAX_CONTROLE) return
    const b = leesBericht<ControleBericht>(ev.data)
    if (!b) return
    switch (b.e) {
      case 'ping':
        if (typeof b.t === 'number' && Number.isFinite(b.t)) this.zendControle(s, { e: 'pong', t: b.t })
        return
      case 'scherm':
        if (typeof b.id === 'string' && b.id.length < 40) {
          s.laatsteInvoer = Date.now()
          void this.wisselScherm(s, b.id, false)
        }
        return
      case 'kwal':
        if (isKwaliteit(b.modus)) {
          s.laatsteInvoer = Date.now()
          s.kwaliteit = b.modus
          if (s.sender && s.track) void pasKwaliteitToe(s.sender, s.track, s.kwaliteit)
        }
        return
      case 'achtergrond':
        s.opAchtergrond = true
        if (!s.heeft('achtergrond')) {
          s.timer('achtergrond', () => void this.beeindig(s, 'achtergrond', { zendStop: true }), TIJD.achtergrondMs)
        }
        return
      case 'voorgrond':
        s.opAchtergrond = false
        s.wis('achtergrond')
        s.laatsteInvoer = Date.now()
        return
    }
  }

  private zendControle(s: Sessie, b: ControleBericht): void {
    const k = s.controle
    if (!k || k.readyState !== 'open') return
    // Statistieken mogen wegvallen: nooit iets laten aanschuiven voor een pong.
    if (b.e === 'stats' && k.bufferedAmount > 16 * 1024) return
    try {
      k.send(JSON.stringify(b))
    } catch {
      // kanaal net dicht
    }
  }

  private zendSchermen(s: Sessie): void {
    if (!s.keuze) return
    this.zendControle(s, { e: 'schermen', lijst: s.keuze.lijst, actief: s.keuze.actief, platform: s.keuze.platform })
  }

  private cursor(p: CursorPunt): void {
    const s = this.huidig
    if (!s || s.gestopt || s.fase !== 'verbonden') return
    // Over het snelle kanaal, nooit over controle: anders schuiven pings en
    // andere berichten aan achter honderden cursorposities. Zit het kanaal vol,
    // dan valt deze positie weg; de volgende komt binnen 33 ms.
    const k = s.snel
    if (!k || k.readyState !== 'open' || k.bufferedAmount > 4 * 1024) return
    try {
      k.send(JSON.stringify({ e: 'cur', x: p.x, y: p.y, z: p.z }))
    } catch {
      // kanaal net dicht
    }
  }

  /** Een ander scherm delen (of hetzelfde opnieuw na een onderbreking). */
  private async wisselScherm(s: Sessie, id: string | null, forceer: boolean): Promise<void> {
    if (s.schermWissel || !s.sender) return
    s.schermWissel = true
    try {
      const keuze = await this.d.api.kiesScherm(id)
      if (s.gestopt) return
      if (!forceer && keuze.actief === s.keuze?.actief && s.track?.readyState === 'live') {
        s.keuze = keuze
        this.zendSchermen(s)
        return
      }
      const stream = await neemSchermOp(this.d.api)
      if (s.gestopt || !s.sender) {
        for (const t of stream.getTracks()) t.stop()
        return
      }
      const oud = s.stream
      this.zetStream(s, stream)
      await s.sender.replaceTrack(s.track)
      for (const t of oud?.getTracks() ?? []) {
        t.onended = null
        t.stop()
      }
      s.keuze = keuze
      if (s.track) await pasKwaliteitToe(s.sender, s.track, s.kwaliteit)
      this.d.api.schermGelukt()
      this.zendSchermen(s)
      this.log('info', 'Ander scherm gedeeld')
    } catch (e) {
      this.log('warn', `Scherm wisselen mislukt: ${(e as Error)?.name ?? 'fout'}`)
      if (forceer) {
        this.d.api.schermMislukt()
        await this.beeindig(s, 'verbinding_weg', { zendStop: true })
      } else {
        // terug naar wat er gedeeld werd
        if (s.keuze) await this.d.api.kiesScherm(s.keuze.actief).catch(() => undefined)
        this.zendSchermen(s)
      }
    } finally {
      s.schermWissel = false
    }
  }

  // ── Van buitenaf (hoofdproces) ─────────────────────────────────────────────

  /** De stand van de laptop veranderde (remote aan/uit, vergrendeld, schermen …). */
  nieuweStand(st: AgentStand, vorige: AgentStand | null): void {
    const s = this.huidig
    if (!s || s.gestopt) return
    if (!st.remote_aan) {
      void this.beeindig(s, 'remote_uit', { zendStop: true })
      return
    }
    if (st.vergrendeld) {
      void this.beeindig(s, 'vergrendeld', { zendStop: true })
      return
    }
    if (vorige && JSON.stringify(vorige.schermen) !== JSON.stringify(st.schermen) && s.keuze) {
      void this.d.api
        .kiesScherm(s.keuze.actief)
        .then((k) => {
          if (s.gestopt) return
          s.keuze = k
          this.zendSchermen(s)
        })
        .catch(() => undefined)
    }
  }

  /** Het gedeelde scherm is losgekoppeld: verder met het hoofdscherm. */
  schermWeg(): void {
    const s = this.huidig
    if (!s || s.gestopt || !s.sender) return
    void this.wisselScherm(s, null, true)
  }

  /** Stop de lopende sessie (tray, slaapstand, afsluiten, ontkoppelen). */
  stop(reden: EindeReden): Promise<void> {
    const s = this.huidig
    if (!s || s.gestopt) return Promise.resolve()
    return this.beeindig(s, reden, { zendStop: true })
  }

  // ── Einde ──────────────────────────────────────────────────────────────────

  /**
   * Stopt een sessie. Het lokale deel (toetsen los, verbinding dicht, opname
   * weg) gebeurt meteen; het bericht naar de gsm en de databank volgen.
   */
  private beeindig(s: Sessie, reden: EindeReden, o: EindeOpties = {}): Promise<void> {
    if (s.gestopt) return Promise.resolve()
    s.gestopt = true
    const status = o.status ?? 'beeindigd'
    const samenvatting = s.ooitVerbonden ? s.stats.samenvatting(Date.now() - s.verbondenOp) : null
    const type = s.stats.type

    s.wisAlles()
    this.d.api.input(LOS)
    this.sluitPc(s)
    for (const t of s.stream?.getTracks() ?? []) {
      t.onended = null
      t.stop()
    }
    s.stream = null
    s.track = null
    s.sender = null
    if (this.huidig === s) {
      this.huidig = null
      this.d.api.sessie({ fase: 'geen', sessie_id: null, gebruiker_naam: null })
      this.d.werkBij()
    }
    this.log('info', `Sessie gestopt: ${o.weigerReden ?? reden}`)

    const taken: Promise<unknown>[] = []
    if (o.weigerReden) {
      taken.push(this.zend(SIGNAAL.geweigerd, { sessie_id: s.id, van: 'agent', reden: o.weigerReden }, s.sleutel))
    } else if (o.zendStop) {
      taken.push(this.zend(SIGNAAL.stop, { sessie_id: s.id, van: 'agent', reden }, s.sleutel))
    }
    taken.push(this.rpc(s.id, status, o.weigerReden ?? reden, type, samenvatting))
    return Promise.all(taken).then(() => undefined)
  }
}
