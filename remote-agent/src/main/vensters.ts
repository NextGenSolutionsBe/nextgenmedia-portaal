/**
 * De vensters: het verborgen agentvenster (Realtime + WebRTC) en de twee kleine
 * vensters (koppelen, rechten). Alles lokaal geladen, sandbox en contextIsolation.
 */
import { app, BrowserWindow } from 'electron'
import path from 'node:path'
import { IS_MAC } from './config'
import { log } from './log'

const dist = (bestand: string) => path.join(__dirname, bestand)

let agentVenster: BrowserWindow | null = null
let koppelVenster: BrowserWindow | null = null
let rechtenVenster: BrowserWindow | null = null

export function agent(): BrowserWindow | null {
  return agentVenster && !agentVenster.isDestroyed() ? agentVenster : null
}

export function maakAgentVenster(opties: { bijCrash: (reden: string) => void }): BrowserWindow {
  sluitAgentVenster()
  const w = new BrowserWindow({
    show: false,
    width: 320,
    height: 240,
    skipTaskbar: true,
    webPreferences: {
      preload: dist('preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  })
  w.webContents.on('render-process-gone', (_e, details) => {
    log.error('Agentvenster gestopt', details.reason, details.exitCode)
    opties.bijCrash(details.reason)
  })
  w.webContents.on('unresponsive', () => log.warn('Agentvenster reageert niet'))
  void w.loadFile(dist('agent.html'))
  agentVenster = w
  return w
}

export function sluitAgentVenster(): void {
  if (agentVenster && !agentVenster.isDestroyed()) {
    // Geen crashmelding voor een venster dat we zelf sluiten.
    agentVenster.webContents.removeAllListeners('render-process-gone')
    agentVenster.destroy()
  }
  agentVenster = null
}

function klein(bestand: string, titel: string, hoogte: number): BrowserWindow {
  const w = new BrowserWindow({
    width: 440,
    height: hoogte,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    title: titel,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#F4F4F4',
    webPreferences: {
      preload: dist('preload-ui.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  })
  w.setMenuBarVisibility(false)
  void w.loadFile(dist(bestand))
  w.once('ready-to-show', () => {
    if (IS_MAC) app.focus({ steal: true })
    w.show()
    w.focus()
  })
  return w
}

export function toonKoppelVenster(): BrowserWindow {
  if (koppelVenster && !koppelVenster.isDestroyed()) {
    koppelVenster.show()
    koppelVenster.focus()
    return koppelVenster
  }
  koppelVenster = klein('koppel.html', 'NGM Remote koppelen', 560)
  koppelVenster.on('closed', () => {
    koppelVenster = null
  })
  return koppelVenster
}

export function koppel(): BrowserWindow | null {
  return koppelVenster && !koppelVenster.isDestroyed() ? koppelVenster : null
}

export function sluitKoppelVenster(): void {
  if (koppelVenster && !koppelVenster.isDestroyed()) koppelVenster.close()
  koppelVenster = null
}

export function toonRechtenVenster(): BrowserWindow {
  if (rechtenVenster && !rechtenVenster.isDestroyed()) {
    rechtenVenster.show()
    rechtenVenster.focus()
    return rechtenVenster
  }
  rechtenVenster = klein('rechten.html', 'Rechten voor NGM Remote', 520)
  rechtenVenster.on('closed', () => {
    rechtenVenster = null
  })
  return rechtenVenster
}

export function rechten(): BrowserWindow | null {
  return rechtenVenster && !rechtenVenster.isDestroyed() ? rechtenVenster : null
}

/** Is dit bericht afkomstig van een van onze kleine vensters? */
export function isUiAfzender(id: number): boolean {
  return koppel()?.webContents.id === id || rechten()?.webContents.id === id
}
