/**
 * Rechten op macOS: schermopname en toegankelijkheid. Op Windows altijd 'nvt'.
 */
import { desktopCapturer, shell, systemPreferences } from 'electron'
import type { Rechten } from '../../../lib/remote/protocol'
import type { InstellingSoort } from '../shared/ipc'
import { IS_MAC } from './config'
import { log } from './log'

/** Zet de opname na een mislukte poging op 'nodig' tot een volgende poging lukt. */
let opnameMislukt = false

export function zetOpnameMislukt(mislukt: boolean): void {
  opnameMislukt = mislukt
}

export function leesRechten(): Rechten {
  if (!IS_MAC) return { scherm: 'nvt', toegankelijkheid: 'nvt' }
  let scherm: Rechten['scherm'] = 'nodig'
  let toegankelijkheid: Rechten['toegankelijkheid'] = 'nodig'
  try {
    scherm = systemPreferences.getMediaAccessStatus('screen') === 'granted' && !opnameMislukt ? 'ok' : 'nodig'
  } catch {
    scherm = 'nodig'
  }
  try {
    toegankelijkheid = systemPreferences.isTrustedAccessibilityClient(false) ? 'ok' : 'nodig'
  } catch {
    toegankelijkheid = 'nodig'
  }
  return { scherm, toegankelijkheid }
}

export function rechtenOk(r: Rechten): boolean {
  return r.scherm !== 'nodig' && r.toegankelijkheid !== 'nodig'
}

const PANELEN: Record<InstellingSoort, string> = {
  scherm: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
  toegankelijkheid: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
}

/**
 * Opent het juiste paneel in Systeeminstellingen. Eerst vragen we het recht één keer
 * aan, zodat NGM Remote al in de lijst staat en je enkel het schakelaartje moet zetten.
 */
export async function openInstelling(soort: InstellingSoort): Promise<void> {
  if (!IS_MAC) return
  try {
    if (soort === 'toegankelijkheid') systemPreferences.isTrustedAccessibilityClient(true)
    else await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }).catch(() => [])
  } catch (e) {
    log.warn('Recht aanvragen mislukt', (e as Error).message)
  }
  await shell.openExternal(PANELEN[soort])
}
