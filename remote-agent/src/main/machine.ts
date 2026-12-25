/**
 * Gegevens van deze computer: machine-id (gehasht), OS-versie, naam, schermen.
 */
import { powerMonitor, screen, type Display } from 'electron'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { opschonenNaam } from '../../../lib/remote/model'
import type { Scherm } from '../../../lib/remote/protocol'
import { vergrendeldUitIoreg } from '../shared/slot'
import { IS_MAC, IS_WIN } from './config'
import { log } from './log'
import { reserveMachineId } from './opslag'

function voerUit(bestand: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(bestand, args, { timeout: 5000, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, stdout) => {
      if (err) reject(err)
      else resolve(String(stdout))
    })
  })
}

async function ruweMachineId(): Promise<string | null> {
  try {
    if (IS_MAC) {
      const uit = await voerUit('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'])
      const m = uit.match(/"IOPlatformUUID"\s*=\s*"([^"]+)"/)
      return m ? m[1].trim() : null
    }
    if (IS_WIN) {
      const reg = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe')
      const uit = await voerUit(reg, ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'])
      const m = uit.match(/MachineGuid\s+REG_SZ\s+(\S+)/i)
      return m ? m[1].trim() : null
    }
  } catch (e) {
    log.warn('Machine-id lezen mislukt', (e as Error).message)
  }
  return null
}

/**
 * Is het scherm nu vergrendeld? Enkel nodig bij het starten: daarna melden lock-screen en
 * unlock-screen het. Op macOS kent Electron de stand niet van voor het startte, vandaar ioreg.
 * null = niet te zeggen.
 */
export async function isVergrendeld(): Promise<boolean | null> {
  try {
    if (IS_MAC) return vergrendeldUitIoreg(await voerUit('/usr/sbin/ioreg', ['-n', 'Root', '-d1']))
    const st = powerMonitor.getSystemIdleState(1)
    return st === 'locked' ? true : st === 'unknown' ? null : false
  } catch (e) {
    log.warn('Vergrendeling lezen mislukt', (e as Error).message)
    return null
  }
}

let machineHash: string | null = null

/** sha256 (hex) van "ngm-remote:" + de machine-id. Eén computer = één account. */
export async function machineId(): Promise<string> {
  if (machineHash) return machineHash
  let ruw = await ruweMachineId()
  if (!ruw) {
    log.warn('Geen machine-id gevonden: een eigen id van deze installatie wordt gebruikt')
    ruw = `installatie:${await reserveMachineId()}`
  }
  machineHash = createHash('sha256').update(`ngm-remote:${ruw}`).digest('hex')
  return machineHash
}

export function osVersie(): string {
  if (IS_MAC) return `macOS ${process.getSystemVersion()}`
  if (IS_WIN) return `Windows ${os.release()}`
  return `${os.type()} ${os.release()}`
}

/** "Brams-MacBook-Pro.local" → "Brams MacBook Pro" */
export function standaardNaam(): string {
  const ruw = os.hostname().replace(/\.(local|lan|home)$/i, '').replace(/[-_]+/g, ' ')
  return opschonenNaam(ruw) ?? 'Mijn laptop'
}

export function alsScherm(d: Display, i: number, hoofdId: number): Scherm {
  return {
    id: String(d.id),
    naam: opschonenNaam(d.label) ?? `Scherm ${i + 1}`,
    breedte: Math.round(d.bounds.width),
    hoogte: Math.round(d.bounds.height),
    schaal: d.scaleFactor,
    hoofd: d.id === hoofdId,
  }
}

export function schermen(): Scherm[] {
  const hoofd = screen.getPrimaryDisplay()
  return screen.getAllDisplays().map((d, i) => alsScherm(d, i, hoofd.id))
}

export function zoekDisplay(id: string | null | undefined): Display | null {
  if (!id) return null
  return screen.getAllDisplays().find((d) => String(d.id) === id) ?? null
}
