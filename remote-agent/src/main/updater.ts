/**
 * Updates via electron-updater (generic provider op het portaal, met het token van
 * het apparaat). Downloaden mag altijd, installeren enkel als er geen sessie loopt.
 */
import { app } from 'electron'
import { autoUpdater } from 'electron-updater'
import { UPDATE_FEED, ZES_UUR } from './config'
import { log, veilig } from './log'

let gestart = false
let klaarOmTeInstalleren = false
let token: string | null = null
let magInstalleren: () => boolean = () => false
let voorInstalleren: () => void = () => undefined

export function zetUpdateToken(t: string | null): void {
  token = t
  autoUpdater.requestHeaders = t ? { Authorization: `Bearer ${t}` } : {}
}

export async function zoekUpdate(): Promise<void> {
  if (!app.isPackaged || !token) return
  try {
    await autoUpdater.checkForUpdates()
  } catch (e) {
    log.warn('Update zoeken mislukt', veilig(e))
  }
}

/** Probeer te installeren als er een update klaarstaat en er geen sessie loopt. */
export function probeerInstalleren(): void {
  if (!klaarOmTeInstalleren || !magInstalleren()) return
  klaarOmTeInstalleren = false
  log.info('Update installeren')
  voorInstalleren()
  setImmediate(() => autoUpdater.quitAndInstall(true, true))
}

export function startUpdater(opties: { magInstalleren: () => boolean; voorInstalleren: () => void }): void {
  if (gestart) return
  gestart = true
  magInstalleren = opties.magInstalleren
  voorInstalleren = opties.voorInstalleren
  autoUpdater.logger = log
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdater.allowPrerelease = false
  autoUpdater.allowDowngrade = false
  autoUpdater.setFeedURL({ provider: 'generic', url: UPDATE_FEED })
  autoUpdater.on('update-available', (info) => log.info('Update beschikbaar', info.version))
  autoUpdater.on('update-downloaded', (info) => {
    log.info('Update gedownload', info.version)
    klaarOmTeInstalleren = true
    probeerInstalleren()
  })
  autoUpdater.on('error', (e) => log.warn('Updater', veilig(e)))
  setInterval(() => void zoekUpdate(), ZES_UUR)
}
