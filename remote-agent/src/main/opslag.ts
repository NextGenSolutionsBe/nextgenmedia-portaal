/**
 * Instellingen (gewone JSON) en de koppeling (versleuteld met safeStorage:
 * Sleutelhanger op macOS, DPAPI op Windows). De koppeling komt nooit in het logboek.
 */
import { app, safeStorage } from 'electron'
import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { log } from './log'

export type Koppeling = {
  apparaat_id: string
  naam: string
  eigenaar_naam: string
  email: string
  wachtwoord: string
  supabase_url: string
  supabase_key: string
}

export type Instellingen = {
  /** Remote control aan. Uitzetten kan enkel hier op de laptop, nooit van op afstand. */
  remote_aan: boolean
  /** Opstarten bij inloggen is al eens ingesteld (de eerste keer zetten we het aan). */
  opstarten_ingesteld: boolean
}

const STANDAARD: Instellingen = { remote_aan: true, opstarten_ingesteld: false }

const pad = (naam: string) => path.join(app.getPath('userData'), naam)
const INSTELLINGEN = 'instellingen.json'
const KOPPELING = 'koppeling.bin'

/** Schrijft eerst naar een tijdelijk bestand en hernoemt dan: nooit een half bestand. */
async function schrijfVeilig(naam: string, data: string | Buffer): Promise<void> {
  const doel = pad(naam)
  const tmp = `${doel}.${process.pid}.tmp`
  await fs.mkdir(path.dirname(doel), { recursive: true })
  await fs.writeFile(tmp, data, { mode: 0o600 })
  await fs.rename(tmp, doel)
}

export async function leesInstellingen(): Promise<Instellingen> {
  try {
    const ruw = JSON.parse(await fs.readFile(pad(INSTELLINGEN), 'utf8')) as Partial<Instellingen>
    return {
      remote_aan: typeof ruw.remote_aan === 'boolean' ? ruw.remote_aan : STANDAARD.remote_aan,
      opstarten_ingesteld: ruw.opstarten_ingesteld === true,
    }
  } catch {
    return { ...STANDAARD }
  }
}

export async function bewaarInstellingen(i: Instellingen): Promise<void> {
  try {
    await schrijfVeilig(INSTELLINGEN, JSON.stringify(i, null, 2))
  } catch (e) {
    log.error('Instellingen bewaren mislukt', (e as Error).message)
  }
}

function isKoppeling(v: unknown): v is Koppeling {
  if (!v || typeof v !== 'object') return false
  const k = v as Record<string, unknown>
  return (
    typeof k.apparaat_id === 'string' &&
    /^[0-9a-f-]{36}$/i.test(k.apparaat_id) &&
    typeof k.email === 'string' &&
    typeof k.wachtwoord === 'string' &&
    typeof k.supabase_url === 'string' &&
    typeof k.supabase_key === 'string' &&
    typeof k.naam === 'string' &&
    typeof k.eigenaar_naam === 'string'
  )
}

/** Enkel in het geheugen als versleutelen niet kan (dan opnieuw koppelen na een herstart). */
let inGeheugen: Koppeling | null = null

export async function leesKoppeling(): Promise<Koppeling | null> {
  if (inGeheugen) return inGeheugen
  let data: Buffer
  try {
    data = await fs.readFile(pad(KOPPELING))
  } catch {
    return null
  }
  if (!safeStorage.isEncryptionAvailable()) {
    log.warn('Versleutelen is niet beschikbaar: de koppeling kan niet gelezen worden')
    return null
  }
  try {
    const v = JSON.parse(safeStorage.decryptString(data))
    return isKoppeling(v) ? v : null
  } catch {
    log.warn('De koppeling kon niet ontsleuteld worden')
    return null
  }
}

export async function bewaarKoppeling(k: Koppeling): Promise<void> {
  if (!safeStorage.isEncryptionAvailable()) {
    log.warn('Versleutelen is niet beschikbaar: de koppeling blijft enkel in het geheugen')
    inGeheugen = k
    return
  }
  inGeheugen = null
  await schrijfVeilig(KOPPELING, safeStorage.encryptString(JSON.stringify(k)))
}

export async function wisKoppeling(): Promise<void> {
  inGeheugen = null
  try {
    await fs.rm(pad(KOPPELING), { force: true })
  } catch (e) {
    log.error('Koppeling wissen mislukt', (e as Error).message)
  }
}

/** Een willekeurige, blijvende id als de machine-id niet te lezen is. */
export async function reserveMachineId(): Promise<string> {
  const p = pad('machine-id')
  try {
    const v = (await fs.readFile(p, 'utf8')).trim()
    if (/^[0-9a-f-]{36}$/i.test(v)) return v
  } catch {
    // nog niet aangemaakt
  }
  const id = randomUUID()
  await schrijfVeilig('machine-id', id)
  return id
}
