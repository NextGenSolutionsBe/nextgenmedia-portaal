/**
 * Preload van het verborgen agentvenster (sandbox, contextIsolation).
 * Enkel deze kleine API, niets anders van Node of Electron.
 */
import { contextBridge, ipcRenderer } from 'electron'
import { IPC, type AgentApi } from './shared/ipc'

const api: AgentApi = {
  init: () => ipcRenderer.invoke(IPC.init),
  turn: (sessieId) => ipcRenderer.invoke(IPC.turn, sessieId),
  kiesScherm: (id) => ipcRenderer.invoke(IPC.kiesScherm, id),
  bron: () => ipcRenderer.invoke(IPC.bron),
  token: (token) => ipcRenderer.send(IPC.token, token),
  sessie: (status) => ipcRenderer.send(IPC.sessie, status),
  online: (online) => ipcRenderer.send(IPC.online, online),
  ingetrokken: () => ipcRenderer.send(IPC.ingetrokken),
  log: (niveau, tekst) => ipcRenderer.send(IPC.log, niveau, tekst),
  input: (ruw) => ipcRenderer.send(IPC.input, ruw),
  schermMislukt: () => ipcRenderer.send(IPC.schermMislukt),
  schermGelukt: () => ipcRenderer.send(IPC.schermGelukt),
  naam: (naam) => ipcRenderer.send(IPC.naam, naam),
  afgesloten: () => ipcRenderer.send(IPC.afgesloten),
  opStand: (cb) => {
    ipcRenderer.on(IPC.stand, (_e, stand) => cb(stand))
  },
  opOpdracht: (cb) => {
    ipcRenderer.on(IPC.opdracht, (_e, opdracht) => cb(opdracht))
  },
  opCursor: (cb) => {
    ipcRenderer.on(IPC.cursor, (_e, punt) => cb(punt))
  },
}

contextBridge.exposeInMainWorld('agent', api)
