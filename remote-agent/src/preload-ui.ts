/**
 * Preload van het koppelvenster en het rechtenvenster (sandbox, contextIsolation).
 */
import { contextBridge, ipcRenderer } from 'electron'
import { UI, type UiApi } from './shared/ipc'

const api: UiApi = {
  info: () => ipcRenderer.invoke(UI.info),
  koppel: (code, naam) => ipcRenderer.invoke(UI.koppel, code, naam),
  openKoppelpagina: () => ipcRenderer.send(UI.openKoppelpagina),
  opCode: (cb) => {
    ipcRenderer.on(UI.code, (_e, code) => cb(code))
  },
  rechten: () => ipcRenderer.invoke(UI.rechten),
  openInstelling: (soort) => ipcRenderer.send(UI.openInstelling, soort),
  herstarten: () => ipcRenderer.send(UI.herstarten),
  sluiten: () => ipcRenderer.send(UI.sluiten),
}

contextBridge.exposeInMainWorld('ngm', api)
