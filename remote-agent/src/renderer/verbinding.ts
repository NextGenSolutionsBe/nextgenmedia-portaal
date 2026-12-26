/**
 * Supabase in het agentvenster: inloggen met het apparaat-account, het privékanaal
 * (presence + broadcast) en de heartbeat. Herverbindt vanzelf, en meteen na het
 * openen van het deksel of als het netwerk terug is.
 */
import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js'
import { kanaalVoor, SIGNAAL, TIJD, type AgentPresence } from '../../../lib/remote/protocol'
import type { AgentApi, InitData } from '../shared/ipc'

export type HeartbeatInhoud = {
  agent_versie: string
  os_versie: string
  schermen: unknown
  remote_aan: boolean
  vergrendeld: boolean
  rechten: unknown
  sessie_id: string | null
}

type Opties = {
  api: AgentApi
  presence: () => AgentPresence
  heartbeat: () => HeartbeatInhoud
  opBericht: (event: string, payload: unknown) => void
  opIngetrokken: () => void
}

const SIGNALEN = [SIGNAAL.aanvraag, SIGNAAL.answer, SIGNAAL.ice, SIGNAAL.stop, SIGNAAL.opnieuw, SIGNAAL.ingetrokken] as const

export class Verbinding {
  readonly db: SupabaseClient
  private kanaal: RealtimeChannel | null = null
  private ingeschreven = false
  private actief = true
  private ingelogd = false
  private hbTimer: ReturnType<typeof setInterval> | null = null
  private herverbindTimer: ReturnType<typeof setTimeout> | null = null
  private waakTimer: ReturnType<typeof setInterval> | null = null
  private werkBijTimer: ReturnType<typeof setTimeout> | null = null
  private poging = 0
  private foutLogin = 0
  private nietIngeschrevenSinds = Date.now()
  private bezigMetHerverbinden = false

  constructor(
    private readonly init: InitData,
    private readonly o: Opties,
  ) {
    this.db = createClient(init.supabase_url, init.supabase_key, {
      auth: { persistSession: false, autoRefreshToken: true, detectSessionInUrl: false },
      realtime: { params: { eventsPerSecond: 50 } },
      global: { headers: { 'x-client-info': `ngm-remote/${init.versie}` } },
    })
    this.db.auth.onAuthStateChange((_event, session) => {
      this.o.api.token(session?.access_token ?? null)
    })
  }

  private log(niveau: 'info' | 'warn' | 'error', tekst: string): void {
    this.o.api.log(niveau, tekst)
  }

  async start(): Promise<void> {
    this.actief = true
    await this.login()
    if (!this.actief) return
    this.openKanaal()
    this.startHeartbeat()
    // Waakhond: staat het kanaal 15 s niet, dan helemaal opnieuw.
    if (!this.waakTimer) {
      this.waakTimer = setInterval(() => {
        if (!this.actief || this.ingeschreven || this.bezigMetHerverbinden) return
        if (Date.now() - this.nietIngeschrevenSinds > 15_000) void this.herverbindNu('waakhond')
      }, 5_000)
    }
  }

  /** Inloggen; probeert opnieuw met een oplopende pauze. Twee keer "ongeldig" = ingetrokken. */
  private async login(): Promise<void> {
    // Kort beginnen: na het openen van het deksel is het netwerk er meestal binnen enkele seconden.
    let wacht = 1_000
    while (this.actief) {
      const { data, error } = await this.db.auth.signInWithPassword({ email: this.init.email, password: this.init.wachtwoord })
      if (!error && data.session) {
        this.ingelogd = true
        this.foutLogin = 0
        await this.db.realtime.setAuth()
        this.o.api.token(data.session.access_token)
        this.log('info', 'Ingelogd')
        return
      }
      const code = (error as { code?: string } | null)?.code
      if (code === 'invalid_credentials') {
        this.foutLogin++
        if (this.foutLogin >= 2) {
          this.log('warn', 'Inloggen geweigerd: het apparaat lijkt ontkoppeld')
          this.actief = false
          this.o.opIngetrokken()
          return
        }
      } else {
        this.log('warn', `Inloggen mislukt (${error?.status ?? '?'}), straks opnieuw`)
      }
      await new Promise((r) => setTimeout(r, wacht))
      wacht = Math.min(30_000, Math.round(wacht * 1.6))
    }
  }

  private openKanaal(): void {
    if (this.kanaal) {
      void this.db.removeChannel(this.kanaal)
      this.kanaal = null
    }
    this.ingeschreven = false
    this.nietIngeschrevenSinds = Date.now()
    const k = this.db.channel(kanaalVoor(this.init.apparaat_id), {
      config: { private: true, presence: { key: 'agent' }, broadcast: { self: false, ack: false } },
    })
    for (const ev of SIGNALEN) {
      k.on('broadcast', { event: ev }, (bericht: { payload?: unknown }) => {
        if (this.kanaal !== k) return
        this.o.opBericht(ev, bericht.payload)
      })
    }
    k.subscribe((status) => {
      if (this.kanaal !== k) return
      if (status === 'SUBSCRIBED') {
        this.ingeschreven = true
        this.poging = 0
        this.o.api.online(true)
        void this.track()
        void this.hartslag()
        this.log('info', 'Kanaal verbonden')
      } else {
        if (this.ingeschreven) this.log('warn', `Kanaal: ${status}`)
        this.ingeschreven = false
        this.nietIngeschrevenSinds = Date.now()
        this.o.api.online(false)
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') this.planHerverbinden()
      }
    })
    this.kanaal = k
  }

  private planHerverbinden(): void {
    if (!this.actief || this.herverbindTimer) return
    const wacht = Math.min(30_000, 1_000 * 2 ** Math.min(this.poging, 5))
    this.poging++
    this.herverbindTimer = setTimeout(() => {
      this.herverbindTimer = null
      void this.herverbindNu('opnieuw proberen')
    }, wacht)
  }

  /** Alles opnieuw: sessie verversen, socket en kanaal opnieuw. */
  async herverbindNu(reden: string): Promise<void> {
    if (!this.actief || this.bezigMetHerverbinden) return
    this.bezigMetHerverbinden = true
    if (this.herverbindTimer) {
      clearTimeout(this.herverbindTimer)
      this.herverbindTimer = null
    }
    this.log('info', `Opnieuw verbinden (${reden})`)
    try {
      this.ingeschreven = false
      this.o.api.online(false)
      if (!this.ingelogd) {
        await this.login()
      } else {
        const { error } = await this.db.auth.refreshSession()
        if (error) {
          this.ingelogd = false
          await this.login()
        }
      }
      if (!this.actief) return
      await this.db.realtime.setAuth()
      if (this.kanaal) {
        await this.db.removeChannel(this.kanaal)
        this.kanaal = null
      }
      this.db.realtime.disconnect()
      this.openKanaal()
      void this.hartslag()
    } catch (e) {
      this.log('warn', `Opnieuw verbinden mislukt: ${(e as Error).message}`)
      this.planHerverbinden()
    } finally {
      this.bezigMetHerverbinden = false
    }
  }

  private async track(): Promise<void> {
    if (!this.kanaal || !this.ingeschreven || !this.actief) return
    try {
      await this.kanaal.track(this.o.presence())
    } catch (e) {
      this.log('warn', `Presence mislukt: ${(e as Error).message}`)
    }
  }

  /** Stand veranderd (sessie, rechten, vergrendeld …): presence en heartbeat meteen bijwerken. */
  werkBij(): void {
    if (this.werkBijTimer) clearTimeout(this.werkBijTimer)
    this.werkBijTimer = setTimeout(() => {
      this.werkBijTimer = null
      void this.track()
      void this.hartslag()
    }, 250)
  }

  /** Meteen een heartbeat (bv. om een melding 'ingetrokken' na te kijken bij de databank). */
  controleerNu(): Promise<void> {
    return this.hartslag()
  }

  private startHeartbeat(): void {
    if (this.hbTimer) clearInterval(this.hbTimer)
    this.hbTimer = setInterval(() => void this.hartslag(), TIJD.heartbeatMs)
  }

  private async hartslag(): Promise<void> {
    if (!this.actief || !this.ingelogd) return
    try {
      const { data, error } = await this.db.rpc('remote_heartbeat', { p: this.o.heartbeat() })
      if (error) {
        this.log('warn', `Heartbeat mislukt: ${error.message}`)
        if (/jwt/i.test(error.message)) void this.herverbindNu('token verlopen')
        return
      }
      const d = (data ?? {}) as { ok?: boolean; ingetrokken?: boolean; naam?: unknown }
      if (d.ok === false && d.ingetrokken) {
        this.log('warn', 'Heartbeat: ingetrokken')
        this.o.opIngetrokken()
        return
      }
      if (typeof d.naam === 'string') this.o.api.naam(d.naam)
    } catch (e) {
      this.log('warn', `Heartbeat mislukt: ${(e as Error).message}`)
    }
  }

  async zend(event: string, payload: object): Promise<void> {
    const k = this.kanaal
    if (!k) {
      this.log('warn', `Niet verstuurd (geen kanaal): ${event}`)
      return
    }
    try {
      const r = await k.send({ type: 'broadcast', event, payload })
      if (r !== 'ok') this.log('warn', `Versturen ${event}: ${r}`)
    } catch (e) {
      this.log('warn', `Versturen ${event} mislukt: ${(e as Error).message}`)
    }
  }

  /** Slaapstand: niet meer zichtbaar, geen heartbeat. */
  async slaap(): Promise<void> {
    this.actief = false
    if (this.hbTimer) clearInterval(this.hbTimer)
    this.hbTimer = null
    if (this.herverbindTimer) clearTimeout(this.herverbindTimer)
    this.herverbindTimer = null
    try {
      await this.kanaal?.untrack()
    } catch {
      // het netwerk is misschien al weg
    }
    this.ingeschreven = false
    this.o.api.online(false)
  }

  /** Wakker: meteen opnieuw verbinden (doel: binnen 5 s weer online). */
  async wakker(): Promise<void> {
    this.actief = true
    this.startHeartbeat()
    await this.herverbindNu('wakker')
  }

  /** Afsluiten of ontkoppelen: presence weg en het kanaal dicht. */
  async afsluiten(): Promise<void> {
    await this.slaap()
    if (this.waakTimer) clearInterval(this.waakTimer)
    this.waakTimer = null
    try {
      if (this.kanaal) await this.db.removeChannel(this.kanaal)
    } catch {
      // niets
    }
    this.kanaal = null
  }
}
