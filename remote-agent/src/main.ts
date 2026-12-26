/**
 * NGM Remote: hoofdproces.
 *
 * Doet enkel scherm, muis en toetsenbord. Geen terminal, geen bestanden, geen
 * opdrachten van op afstand en geen code van buiten.
 */
import {
  app,
  dialog,
  ipcMain,
  Notification,
  powerMonitor,
  powerSaveBlocker,
  screen,
  session,
  shell,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from 'electron'
import path from 'node:path'
import { codeLeesbaar, isGeldigeCode, normaliseerCode, opschonenNaam, vergelijkVersie } from '../../lib/remote/model'
import type { EindeReden, Rechten } from '../../lib/remote/protocol'
import * as api from './main/api'
import { IS_MAC, KOPPEL_PAGINA, PLATFORM, PORTAAL, PORTAAL_IS_STANDAARD, PROTOCOL, versie, ZES_UUR } from './main/config'
import { Invoer } from './main/input/injector'
import { LibnutInjector } from './main/input/libnut'
import { log, veilig } from './main/log'
import { isVergrendeld, machineId, osVersie, standaardNaam } from './main/machine'
import {
  bewaarInstellingen,
  bewaarKoppeling,
  leesInstellingen,
  leesKoppeling,
  wisKoppeling,
  type Instellingen,
  type Koppeling,
} from './main/opslag'
import { randOpnieuw, toonRand, verbergRand } from './main/rand'
import { leesRechten, openInstelling, rechtenOk, zetOpnameMislukt } from './main/rechten'
import { actieveGrenzen, bronId, gekozenId, huidigeKeuze, installeerOpname, kiesScherm, lijst, startCursor, stopCursor } from './main/scherm'
import { maakTray, werkTrayBij, type TrayStand } from './main/tray'
import { probeerInstalleren, startUpdater, zetUpdateToken, zoekUpdate } from './main/updater'
import {
  agent,
  isUiAfzender,
  koppel as koppelVenster,
  maakAgentVenster,
  rechten as rechtenVenster,
  sluitAgentVenster,
  sluitKoppelVenster,
  toonKoppelVenster,
  toonRechtenVenster,
} from './main/vensters'
import { IPC, UI, type AgentStand, type InitData, type InstellingSoort, type Opdracht, type SessieStatus } from './shared/ipc'

// ── Voor 'ready' ─────────────────────────────────────────────────────────────

// Het agentvenster is verborgen: zijn timers en WebRTC mogen nooit vertragen.
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-background-timer-throttling')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
if (process.platform === 'win32') app.setAppUserModelId('be.nextgenmedia.remote')

let wachtendeLink: string | null = null
let klaar = false

// macOS: links komen via open-url, soms al voor 'ready'.
app.on('open-url', (e, url) => {
  e.preventDefault()
  if (klaar) void verwerkLink(url)
  else wachtendeLink = url
})

const eersteInstantie = app.requestSingleInstanceLock()
if (!eersteInstantie) {
  app.quit()
} else {
  app.on('second-instance', (_e, argv) => {
    const link = argv.find((a) => a.startsWith(`${PROTOCOL}://`))
    if (link) void verwerkLink(link)
    else if (!koppeling) toonKoppelVenster()
  })
  wachtendeLink = process.argv.find((a) => a.startsWith(`${PROTOCOL}://`)) ?? null
  app.whenReady().then(start).catch((e) => log.error('Opstarten mislukt', veilig(e)))
}

// Geen vensters open is normaal: de app leeft in de menubalk of het systeemvak.
app.on('window-all-closed', () => undefined)

// ── Stand ────────────────────────────────────────────────────────────────────

let koppeling: Koppeling | null = null
let instellingen: Instellingen = { remote_aan: true, opstarten_ingesteld: false }
let token: string | null = null
let online = false
let vergrendeld = false
/** Zelf vastgesteld bij het starten, niet door een lock-screen gemeld: blijven nakijken. */
let vergrendeldGepeild = false
let slaapt = false
let updateNodig = false
let rechtenStand: Rechten = { scherm: 'nvt', toegankelijkheid: 'nvt' }
let sessie: SessieStatus = { fase: 'geen', sessie_id: null, gebruiker_naam: null }
let blokkeerder: number | null = null
let invoer: Invoer | null = null
let afsluitenToegestaan = false
let crashTeller = 0
let crashTimer: NodeJS.Timeout | null = null
let laatsteVersieCheck = 0
let klokVerschil = 0

function agentStand(): AgentStand {
  return {
    remote_aan: instellingen.remote_aan,
    vergrendeld,
    rechten: rechtenStand,
    update_nodig: updateNodig,
    schermen: lijst(),
    klok_ms: klokVerschil,
  }
}

function trayStand(): TrayStand {
  let status: TrayStand['status']
  if (!koppeling) status = 'niet_gekoppeld'
  else if (sessie.fase === 'verbonden') status = 'in_sessie'
  else if (sessie.fase === 'verbinden') status = 'verbinden'
  else if (!online || slaapt) status = 'offline'
  else if (updateNodig) status = 'update_nodig'
  else if (!instellingen.remote_aan) status = 'gepauzeerd'
  else if (vergrendeld) status = 'vergrendeld'
  else if (!rechtenOk(rechtenStand)) status = 'rechten_nodig'
  else status = 'klaar'
  let opstarten = false
  try {
    opstarten = app.isPackaged && app.getLoginItemSettings().openAtLogin
  } catch {
    opstarten = false
  }
  return {
    gekoppeld: !!koppeling,
    status,
    eigenaar: koppeling?.eigenaar_naam || null,
    naam: koppeling?.naam || null,
    remoteAan: instellingen.remote_aan,
    inSessie: sessie.fase === 'verbonden',
    sessieVan: voornaam(sessie.gebruiker_naam),
    opstartenBijInloggen: opstarten,
  }
}

function werkTray(): void {
  werkTrayBij(trayStand())
}

function stuurStand(): void {
  agent()?.webContents.send(IPC.stand, agentStand())
  werkTray()
}

function stuurOpdracht(o: Opdracht): void {
  agent()?.webContents.send(IPC.opdracht, o)
}

function voornaam(naam: string | null): string | null {
  const v = naam?.trim().split(/\s+/)[0]
  return v || null
}

function werkRechtenBij(): void {
  const r = leesRechten()
  if (r.scherm !== rechtenStand.scherm || r.toegankelijkheid !== rechtenStand.toegankelijkheid) {
    rechtenStand = r
    stuurStand()
  }
}

// ── Sessie ───────────────────────────────────────────────────────────────────

function zetSessie(nieuw: SessieStatus): void {
  const oud = sessie
  sessie = nieuw
  const wasVerbonden = oud.fase === 'verbonden'
  const isVerbonden = nieuw.fase === 'verbonden'
  if (wasVerbonden && (!isVerbonden || oud.sessie_id !== nieuw.sessie_id)) {
    invoer?.losAlles()
    stopCursor()
    verbergRand()
    if (blokkeerder !== null && powerSaveBlocker.isStarted(blokkeerder)) powerSaveBlocker.stop(blokkeerder)
    blokkeerder = null
  }
  if (isVerbonden && (!wasVerbonden || oud.sessie_id !== nieuw.sessie_id)) {
    startCursor((p) => agent()?.webContents.send(IPC.cursor, p))
    toonRand()
    if (blokkeerder === null) blokkeerder = powerSaveBlocker.start('prevent-display-sleep')
    const wie = voornaam(nieuw.gebruiker_naam) ?? 'Iemand'
    if (Notification.isSupported()) {
      new Notification({ title: 'NGM Remote', body: `${wie} bekijkt dit scherm vanaf de gsm` }).show()
    }
    log.info('Sessie verbonden')
  }
  if (nieuw.fase === 'geen' && oud.fase !== 'geen') log.info('Sessie gestopt')
  if (nieuw.fase === 'geen') probeerInstalleren()
  werkTray()
}

// ── Agentvenster ─────────────────────────────────────────────────────────────

function startAgent(): void {
  if (!koppeling) return
  online = false
  maakAgentVenster({
    bijCrash: () => {
      zetSessie({ fase: 'geen', sessie_id: null, gebruiker_naam: null })
      online = false
      werkTray()
      sluitAgentVenster()
      crashTeller++
      const wacht = Math.min(30_000, 1000 * 2 ** Math.min(crashTeller, 5))
      if (crashTimer) clearTimeout(crashTimer)
      crashTimer = setTimeout(() => {
        crashTimer = null
        startAgent()
      }, wacht)
    },
  })
  werkTray()
}

/** Laat het agentvenster de sessie netjes stoppen (hoogstens 2,5 s wachten). */
function netjesStoppen(reden: EindeReden): Promise<void> {
  const w = agent()
  if (!w) return Promise.resolve()
  return new Promise((resolve) => {
    const klaarMet = () => {
      clearTimeout(t)
      ipcMain.removeListener(IPC.afgesloten, opAfgesloten)
      resolve()
    }
    const opAfgesloten = (e: IpcMainEvent) => {
      if (e.sender.id === w.webContents.id) klaarMet()
    }
    const t = setTimeout(klaarMet, 2500)
    ipcMain.on(IPC.afgesloten, opAfgesloten)
    stuurOpdracht({ soort: 'afsluiten', reden })
  })
}

async function wisEnKoppelOpnieuw(melding: string): Promise<void> {
  zetSessie({ fase: 'geen', sessie_id: null, gebruiker_naam: null })
  sluitAgentVenster()
  await wisKoppeling()
  koppeling = null
  token = null
  zetUpdateToken(null)
  online = false
  werkTray()
  toonKoppelVenster()
  if (Notification.isSupported()) new Notification({ title: 'NGM Remote', body: melding }).show()
}

// ── Versie ───────────────────────────────────────────────────────────────────

async function kijkVersieNa(): Promise<void> {
  laatsteVersieCheck = Date.now()
  const info = await api.versieInfo(token)
  if (!info) return
  if (info.klokMs !== null && Math.abs(info.klokMs - klokVerschil) > 2_000) {
    klokVerschil = Math.abs(info.klokMs) < 24 * 60 * 60_000 ? info.klokMs : 0
    if (Math.abs(klokVerschil) > 30_000) log.warn(`De klok van deze laptop wijkt ${Math.round(klokVerschil / 1000)} s af`)
    stuurStand()
  }
  const nodig = !!info.minimum && vergelijkVersie(versie(), info.minimum) < 0
  if (nodig !== updateNodig) {
    updateNodig = nodig
    log.info(nodig ? 'Deze versie is te oud: sessies worden geweigerd' : 'Versie is in orde')
    stuurStand()
  }
  if (info.nieuwste && vergelijkVersie(versie(), info.nieuwste) < 0) void zoekUpdate()
}

// ── Koppelen via link ────────────────────────────────────────────────────────

let wachtendeCode: string | null = null
let linkVraagOpen = false

async function verwerkLink(url: string): Promise<void> {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return
  }
  if (u.protocol !== `${PROTOCOL}:`) return
  const actie = u.hostname || u.pathname.replace(/^\/+/, '').split('/')[0]
  if (actie !== 'koppel') return
  const code = normaliseerCode(u.searchParams.get('code') ?? '')
  if (isGeldigeCode(code)) {
    // Een link kan van iedereen komen, en wie de code maakte wordt de eigenaar: altijd eerst vragen.
    if (linkVraagOpen) return
    linkVraagOpen = true
    try {
      if (IS_MAC) app.focus({ steal: true })
      const { response } = await dialog.showMessageBox(
        koppeling
          ? {
              type: 'question',
              buttons: ['Opnieuw koppelen', 'Annuleren'],
              defaultId: 1,
              cancelId: 1,
              message: `Deze laptop is al gekoppeld aan ${koppeling.eigenaar_naam || 'een account'}.`,
              detail: 'Wil je hem opnieuw koppelen met deze code?',
            }
          : {
              type: 'question',
              buttons: ['Koppelen', 'Annuleren'],
              defaultId: 1,
              cancelId: 1,
              message: `Deze laptop koppelen met code ${codeLeesbaar(code)}?`,
              detail: 'Doe dit enkel als je deze code net zelf aanvroeg in het portaal. Wie de code maakte, kan deze laptop overnemen.',
            },
      )
      if (response !== 0) return
    } finally {
      linkVraagOpen = false
    }
  }
  wachtendeCode = isGeldigeCode(code) ? codeLeesbaar(code) : null
  const w = toonKoppelVenster()
  if (wachtendeCode) {
    const c = wachtendeCode
    if (w.webContents.isLoading()) w.webContents.once('did-finish-load', () => w.webContents.send(UI.code, c))
    else w.webContents.send(UI.code, c)
  }
}

// ── IPC: agentvenster ────────────────────────────────────────────────────────

function vanAgent(e: IpcMainEvent | IpcMainInvokeEvent): boolean {
  const w = agent()
  return !!w && e.sender.id === w.webContents.id
}

function registreerAgentIpc(): void {
  ipcMain.handle(IPC.init, (e): InitData | null => {
    if (!vanAgent(e) || !koppeling) return null
    return {
      apparaat_id: koppeling.apparaat_id,
      email: koppeling.email,
      wachtwoord: koppeling.wachtwoord,
      supabase_url: koppeling.supabase_url,
      supabase_key: koppeling.supabase_key,
      versie: versie(),
      platform: PLATFORM,
      os_versie: osVersie(),
      stand: agentStand(),
    }
  })
  ipcMain.handle(IPC.turn, (e, sessieId: unknown) => {
    if (!vanAgent(e) || typeof sessieId !== 'string') return []
    return api.turn(token, sessieId)
  })
  ipcMain.handle(IPC.kiesScherm, (e, id: unknown) => {
    if (!vanAgent(e)) return huidigeKeuze()
    return kiesScherm(typeof id === 'string' ? id : null)
  })
  ipcMain.handle(IPC.bron, (e) => (vanAgent(e) ? bronId() : null))
  ipcMain.on(IPC.token, (e, t: unknown) => {
    if (!vanAgent(e)) return
    const nieuw = typeof t === 'string' && t ? t : null
    const eerste = !token && !!nieuw
    token = nieuw
    zetUpdateToken(token)
    if (eerste || Date.now() - laatsteVersieCheck > ZES_UUR) {
      void kijkVersieNa()
      void zoekUpdate()
    }
  })
  ipcMain.on(IPC.sessie, (e, s: unknown) => {
    if (!vanAgent(e) || !s || typeof s !== 'object') return
    const r = s as Record<string, unknown>
    const fase = r.fase === 'verbinden' || r.fase === 'verbonden' ? r.fase : 'geen'
    zetSessie({
      fase,
      sessie_id: typeof r.sessie_id === 'string' ? r.sessie_id : null,
      gebruiker_naam: typeof r.gebruiker_naam === 'string' ? opschonenNaam(r.gebruiker_naam, 80) : null,
    })
  })
  ipcMain.on(IPC.online, (e, o: unknown) => {
    if (!vanAgent(e)) return
    online = o === true
    if (online) crashTeller = 0
    werkTray()
  })
  ipcMain.on(IPC.ingetrokken, (e) => {
    if (!vanAgent(e)) return
    log.warn('Deze laptop is ontkoppeld (ingetrokken)')
    void wisEnKoppelOpnieuw('Deze laptop is ontkoppeld. Koppel hem opnieuw om hem vanaf je gsm over te nemen.')
  })
  ipcMain.on(IPC.log, (e, niveau: unknown, tekst: unknown) => {
    if (!vanAgent(e)) return
    const n = niveau === 'error' ? 'error' : niveau === 'warn' ? 'warn' : 'info'
    log[n]('[agent]', veilig(tekst))
  })
  ipcMain.on(IPC.input, (e, ruw: unknown) => {
    if (!vanAgent(e) || !invoer) return
    // Enkel tijdens een verbonden sessie, met remote aan en een ontgrendelde laptop.
    if (sessie.fase !== 'verbonden' || !instellingen.remote_aan || vergrendeld || slaapt) return
    invoer.verwerk(ruw)
  })
  ipcMain.on(IPC.schermMislukt, (e) => {
    if (!vanAgent(e)) return
    if (IS_MAC) {
      zetOpnameMislukt(true)
      werkRechtenBij()
    }
  })
  ipcMain.on(IPC.schermGelukt, (e) => {
    if (!vanAgent(e)) return
    zetOpnameMislukt(false)
    werkRechtenBij()
  })
  ipcMain.on(IPC.naam, (e, n: unknown) => {
    if (!vanAgent(e) || !koppeling) return
    const naam = opschonenNaam(n)
    if (naam && naam !== koppeling.naam) {
      koppeling = { ...koppeling, naam }
      void bewaarKoppeling(koppeling)
      werkTray()
    }
  })
}

// ── IPC: koppelen en rechten ─────────────────────────────────────────────────

let bezigMetKoppelen = false

function registreerUiIpc(): void {
  ipcMain.handle(UI.info, (e) => {
    if (!isUiAfzender(e.sender.id)) return null
    return { naam: koppeling?.naam || standaardNaam(), code: wachtendeCode, platform: PLATFORM, versie: versie() }
  })
  ipcMain.handle(UI.koppel, async (e, code: unknown, naam: unknown) => {
    if (!isUiAfzender(e.sender.id)) return { ok: false, fout: 'Niet toegelaten.' }
    if (bezigMetKoppelen) return { ok: false, fout: 'Even geduld, we koppelen al.' }
    const c = normaliseerCode(code)
    if (!isGeldigeCode(c)) return { ok: false, fout: 'Die code klopt niet. Een code heeft 8 tekens, zoals K7QM-4TXP.' }
    bezigMetKoppelen = true
    try {
      const uit = await api.koppel({
        code: c,
        naam: opschonenNaam(naam) ?? standaardNaam(),
        platform: PLATFORM,
        os_versie: osVersie(),
        agent_versie: versie(),
        schermen: lijst(),
        machine_id: await machineId(),
      })
      if (!uit.ok) return { ok: false, fout: uit.fout }
      if (koppeling) {
        await netjesStoppen('ontkoppeld')
        sluitAgentVenster()
      }
      koppeling = uit.koppeling
      token = null
      wachtendeCode = null
      await bewaarKoppeling(koppeling)
      log.info('Gekoppeld')
      startAgent()
      setTimeout(() => {
        sluitKoppelVenster()
        if (IS_MAC && !rechtenOk(leesRechten())) toonRechtenVenster()
      }, 1800)
      return { ok: true, eigenaar: koppeling.eigenaar_naam }
    } finally {
      bezigMetKoppelen = false
    }
  })
  ipcMain.on(UI.openKoppelpagina, (e) => {
    if (!isUiAfzender(e.sender.id)) return
    void shell.openExternal(KOPPEL_PAGINA)
  })
  ipcMain.handle(UI.rechten, (e) => {
    if (!isUiAfzender(e.sender.id)) return leesRechten()
    werkRechtenBij()
    return rechtenStand
  })
  ipcMain.on(UI.openInstelling, (e, soort: unknown) => {
    if (!isUiAfzender(e.sender.id)) return
    if (soort === 'scherm' || soort === 'toegankelijkheid') void openInstelling(soort as InstellingSoort)
  })
  ipcMain.on(UI.herstarten, (e) => {
    if (!isUiAfzender(e.sender.id)) return
    void netjesStoppen('gestopt_laptop').then(() => {
      afsluitenToegestaan = true
      app.relaunch()
      app.exit(0)
    })
  })
  ipcMain.on(UI.sluiten, (e) => {
    if (!isUiAfzender(e.sender.id)) return
    if (koppelVenster()?.webContents.id === e.sender.id) koppelVenster()?.close()
    if (rechtenVenster()?.webContents.id === e.sender.id) rechtenVenster()?.close()
  })
}

// ── Menu-acties ──────────────────────────────────────────────────────────────

async function vraagOntkoppelen(): Promise<void> {
  const { response } = await dialog.showMessageBox({
    type: 'question',
    buttons: ['Ontkoppelen', 'Annuleren'],
    defaultId: 1,
    cancelId: 1,
    message: 'Deze laptop ontkoppelen?',
    detail: 'Daarna kan je hem niet meer vanaf je gsm overnemen, tot je hem opnieuw koppelt.',
  })
  if (response !== 0) return
  await netjesStoppen('ontkoppeld')
  const ok = await api.ontkoppel(token)
  if (!ok) {
    // Het agentvenster sloot de sessie al; start het opnieuw zodat de laptop bereikbaar blijft.
    sluitAgentVenster()
    startAgent()
    await dialog.showMessageBox({
      type: 'warning',
      buttons: ['OK'],
      message: 'Ontkoppelen lukte niet.',
      detail: 'Controleer je internet en probeer opnieuw. Je kan de laptop ook ontkoppelen in het portaal.',
    })
    return
  }
  log.info('Ontkoppeld vanuit het menu')
  await wisEnKoppelOpnieuw('Deze laptop is ontkoppeld.')
}

async function vraagAfsluiten(): Promise<void> {
  const { response } = await dialog.showMessageBox({
    type: 'question',
    buttons: ['Afsluiten', 'Annuleren'],
    defaultId: 1,
    cancelId: 1,
    message: 'NGM Remote afsluiten?',
    detail: 'Daarna is deze laptop niet meer bereikbaar vanaf je gsm.',
  })
  if (response !== 0) return
  await afsluiten()
}

async function afsluiten(): Promise<void> {
  await netjesStoppen('gestopt_laptop')
  invoer?.losAlles()
  verbergRand()
  afsluitenToegestaan = true
  app.quit()
}

// Geen openAsHidden nodig (bestaat niet meer sinds macOS 13): de agent heeft geen
// venster en geen Dock-icoon, hij start altijd stil in de menubalk of het systeemvak.
function zetOpstarten(aan: boolean): void {
  if (!app.isPackaged) return
  app.setLoginItemSettings({ openAtLogin: aan })
  werkTray()
}

// ── Start ────────────────────────────────────────────────────────────────────

async function start(): Promise<void> {
  log.info(`NGM Remote ${versie()} start (${PLATFORM})`)
  if (!PORTAAL_IS_STANDAARD) log.warn(`Testportaal in gebruik: ${PORTAAL}`)
  if (IS_MAC) app.dock?.hide()

  if (process.defaultApp && process.argv.length >= 2) {
    app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [path.resolve(process.argv[1])])
  } else {
    app.setAsDefaultProtocolClient(PROTOCOL)
  }

  // Beveiliging: geen navigatie, geen nieuwe vensters, enkel schermopname voor het agentvenster.
  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-navigate', (ev) => ev.preventDefault())
    wc.on('will-redirect', (ev) => ev.preventDefault())
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  })
  session.defaultSession.setPermissionRequestHandler((wc, permissie, antwoord) => {
    antwoord(wc.id === agent()?.webContents.id && (permissie === 'media' || permissie === 'display-capture'))
  })
  session.defaultSession.setPermissionCheckHandler((wc, permissie) => {
    return !!wc && wc.id === agent()?.webContents.id && (permissie === 'media' || permissie === 'display-capture')
  })
  installeerOpname(() => agent()?.webContents ?? null)

  instellingen = await leesInstellingen()
  koppeling = await leesKoppeling()
  rechtenStand = leesRechten()

  try {
    invoer = new Invoer(new LibnutInjector(), actieveGrenzen)
  } catch (e) {
    log.error('Muis en toetsenbord nabootsen is niet beschikbaar', veilig(e))
    invoer = null
  }

  if (app.isPackaged && !instellingen.opstarten_ingesteld) {
    app.setLoginItemSettings({ openAtLogin: true })
    instellingen = { ...instellingen, opstarten_ingesteld: true }
    await bewaarInstellingen(instellingen)
  }

  registreerAgentIpc()
  registreerUiIpc()

  maakTray({
    zetRemote: (aan) => {
      instellingen = { ...instellingen, remote_aan: aan }
      void bewaarInstellingen(instellingen)
      log.info(aan ? 'Remote control aangezet' : 'Remote control uitgezet')
      stuurStand()
    },
    stopSessie: () => stuurOpdracht({ soort: 'stop', reden: 'gestopt_laptop' }),
    rechten: () => toonRechtenVenster(),
    zetOpstarten,
    koppelen: () => toonKoppelVenster(),
    ontkoppelen: () => void vraagOntkoppelen(),
    afsluiten: () => void vraagAfsluiten(),
  })

  startUpdater({
    magInstalleren: () => sessie.fase === 'geen',
    voorInstalleren: () => {
      afsluitenToegestaan = true
    },
  })

  powerMonitor.on('lock-screen', () => {
    vergrendeld = true
    vergrendeldGepeild = false
    stuurStand()
  })
  powerMonitor.on('unlock-screen', () => {
    vergrendeld = false
    vergrendeldGepeild = false
    werkRechtenBij()
    stuurStand()
  })
  powerMonitor.on('suspend', () => {
    slaapt = true
    log.info('Slaapstand')
    invoer?.losAlles()
    stuurOpdracht({ soort: 'slaap' })
    werkTray()
  })
  powerMonitor.on('resume', () => {
    slaapt = false
    log.info('Wakker')
    stuurOpdracht({ soort: 'wakker' })
    werkTray()
    if (Date.now() - laatsteVersieCheck > ZES_UUR) void kijkVersieNa()
  })

  const schermenVeranderd = () => {
    randOpnieuw()
    stuurStand()
  }
  screen.on('display-added', schermenVeranderd)
  screen.on('display-metrics-changed', schermenVeranderd)
  screen.on('display-removed', (_e, weg) => {
    if (sessie.fase !== 'geen' && String(weg.id) === gekozenId()) stuurOpdracht({ soort: 'scherm-weg' })
    schermenVeranderd()
  })

  // Na een update start de agent soms op een vergrendelde laptop: er komt dan geen lock-screen meer.
  if (!vergrendeld && (await isVergrendeld()) === true) {
    vergrendeld = true
    vergrendeldGepeild = true
    log.info('Gestart terwijl de laptop vergrendeld is')
  }

  setInterval(werkRechtenBij, 30_000)
  setInterval(() => {
    if (!vergrendeldGepeild) return
    void isVergrendeld().then((nu) => {
      if (nu !== false || !vergrendeldGepeild) return
      vergrendeld = false
      vergrendeldGepeild = false
      stuurStand()
    })
  }, 30_000)
  setInterval(() => {
    if (token && Date.now() - laatsteVersieCheck > ZES_UUR) void kijkVersieNa()
  }, 15 * 60_000)

  klaar = true
  if (koppeling) startAgent()
  else toonKoppelVenster()
  werkTray()

  if (wachtendeLink) {
    const l = wachtendeLink
    wachtendeLink = null
    void verwerkLink(l)
  }
}

app.on('before-quit', (e) => {
  if (afsluitenToegestaan) return
  // Ook bij afmelden of herstarten van de computer: eerst de sessie netjes stoppen.
  e.preventDefault()
  void afsluiten()
})
