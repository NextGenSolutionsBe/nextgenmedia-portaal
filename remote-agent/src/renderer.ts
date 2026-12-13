/**
 * Het verborgen agentvenster: Supabase (presence, heartbeat, signaling) en WebRTC.
 * Alles wat het portaal zelf vraagt (koppelen, TURN, versie) loopt via het hoofdproces.
 */
import { SIGNAAL, type AgentPresence, type EindeReden } from '../../lib/remote/protocol'
import type { AgentApi, AgentStand, InitData, Opdracht } from './shared/ipc'
import { SessieBeheer } from './renderer/sessie'
import { Verbinding } from './renderer/verbinding'

declare global {
  interface Window {
    agent: AgentApi
  }
}

const api = window.agent

function wacht(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

async function hoogstens(p: Promise<unknown>, ms: number): Promise<void> {
  await Promise.race([p.catch(() => undefined), wacht(ms)])
}

async function start(): Promise<void> {
  const init: InitData | null = await api.init()
  if (!init) {
    api.log('warn', 'Geen koppeling: het agentvenster doet niets')
    return
  }
  let stand: AgentStand = init.stand
  let ingetrokkenBezig = false

  const ingetrokken = async (): Promise<void> => {
    if (ingetrokkenBezig) return
    ingetrokkenBezig = true
    await hoogstens(beheer.stop('ontkoppeld'), 1_500)
    await hoogstens(verbinding.afsluiten(), 1_500)
    api.ingetrokken()
  }

  const presence = (): AgentPresence => ({
    rol: 'agent',
    remote_aan: stand.remote_aan,
    vergrendeld: stand.vergrendeld,
    rechten: stand.rechten,
    sessie_id: beheer.sessieId,
    versie: init.versie,
    platform: init.platform,
    schermen: stand.schermen,
    update_nodig: stand.update_nodig,
  })

  const verbinding: Verbinding = new Verbinding(init, {
    api,
    presence,
    heartbeat: () => ({
      agent_versie: init.versie,
      os_versie: init.os_versie,
      schermen: stand.schermen,
      remote_aan: stand.remote_aan,
      vergrendeld: stand.vergrendeld,
      rechten: stand.rechten,
      sessie_id: beheer.sessieId,
    }),
    opBericht: (event, payload) => {
      if (event === SIGNAAL.ingetrokken) {
        // Enkel geloven wat de databank bevestigt: een bericht op het kanaal kan van iedereen met toegang komen.
        const p = payload as { apparaat_id?: unknown } | null
        if (p && p.apparaat_id === init.apparaat_id) void verbinding.controleerNu()
        return
      }
      beheer.opBericht(event, payload)
    },
    opIngetrokken: () => void ingetrokken(),
  })

  const beheer: SessieBeheer = new SessieBeheer({
    api,
    verbinding,
    init,
    stand: () => stand,
    werkBij: () => verbinding.werkBij(),
  })

  api.opStand((nieuw) => {
    const vorige = stand
    stand = nieuw
    beheer.nieuweStand(nieuw, vorige)
    verbinding.werkBij()
  })

  api.opOpdracht((o: Opdracht) => {
    switch (o.soort) {
      case 'stop':
        void beheer.stop(o.reden)
        return
      case 'slaap':
        void (async () => {
          await hoogstens(beheer.stop('offline'), 1_500)
          await verbinding.slaap()
        })()
        return
      case 'wakker':
        void verbinding.wakker()
        return
      case 'herverbind':
        void verbinding.herverbindNu('netwerk')
        return
      case 'scherm-weg':
        beheer.schermWeg()
        return
      case 'afsluiten':
        void (async (reden: EindeReden) => {
          await hoogstens(beheer.stop(reden), 1_500)
          await hoogstens(verbinding.afsluiten(), 1_000)
          api.afgesloten()
        })(o.reden)
        return
    }
  })

  // Netwerk terug of veranderd: meteen opnieuw verbinden in plaats van op de backoff te wachten.
  window.addEventListener('online', () => void verbinding.herverbindNu('netwerk terug'))
  const conn = (navigator as Navigator & { connection?: EventTarget }).connection
  conn?.addEventListener?.('change', () => {
    if (navigator.onLine) void verbinding.herverbindNu('netwerk veranderd')
  })

  await verbinding.start()
}

void start().catch((e: unknown) => api.log('error', `Agent starten mislukt: ${(e as Error)?.message ?? e}`))
