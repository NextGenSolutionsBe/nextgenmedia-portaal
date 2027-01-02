import { app } from 'electron'
import type { Platform } from '../shared/ipc'

declare const __BOUWDATUM__: string

/** Het portaal. Te overschrijven met NGM_REMOTE_PORTAAL om te testen (enkel https, of http op localhost). */
const STANDAARD_PORTAAL = 'https://app.nextgenmedia.be'

function leesPortaal(): string {
  const env = process.env.NGM_REMOTE_PORTAAL?.trim()
  if (!env) return STANDAARD_PORTAAL
  try {
    const u = new URL(env)
    const lokaal = u.hostname === 'localhost' || u.hostname === '127.0.0.1'
    if (u.protocol === 'https:' || (u.protocol === 'http:' && lokaal)) return u.origin
  } catch {
    // ongeldig: standaard
  }
  return STANDAARD_PORTAAL
}

export const PORTAAL = leesPortaal()
export const PORTAAL_IS_STANDAARD = PORTAAL === STANDAARD_PORTAAL

export const KOPPEL_PAGINA = `${PORTAAL}/admin/remote/koppelen?agent=1`
export const UPDATE_FEED = `${PORTAAL}/api/remote/updates`

export const PROTOCOL = 'ngm-remote'

export const PLATFORM: Platform = process.platform === 'win32' ? 'windows' : 'mac'
export const IS_MAC = process.platform === 'darwin'
export const IS_WIN = process.platform === 'win32'

export function versie(): string {
  return app.getVersion()
}

export const BOUWDATUM: string = typeof __BOUWDATUM__ === 'string' ? __BOUWDATUM__ : 'onbekend'

/** Om de 6 uur: versie en updates nakijken. */
export const ZES_UUR = 6 * 60 * 60_000
