/**
 * Schermopname en cursor. Het hoofdproces kiest welk scherm gedeeld wordt; het
 * agentvenster vraagt getDisplayMedia en krijgt via de handler hieronder precies
 * dat scherm (geen kiesvenster). De cursorpositie gaat enkel tijdens een sessie
 * 30 keer per seconde naar het agentvenster.
 */
import { desktopCapturer, screen, session, webContents, type DesktopCapturerSource, type Display, type Rectangle, type WebContents } from 'electron'
import type { Scherm } from '../../../lib/remote/protocol'
import type { CursorPunt, SchermKeuze } from '../shared/ipc'
import { PLATFORM } from './config'
import { log, veilig } from './log'
import { schermen, zoekDisplay } from './machine'

let actiefId: string | null = null

/** Het gedeelde scherm (bestaat het niet meer: het hoofdscherm). */
export function actiefScherm(): Display {
  return zoekDisplay(actiefId) ?? screen.getPrimaryDisplay()
}

/** Het id dat laatst gekozen werd (ook als dat scherm intussen weg is). */
export function gekozenId(): string | null {
  return actiefId
}

export function actieveGrenzen(): Rectangle {
  return actiefScherm().bounds
}

/** Kies het scherm voor de sessie: een geldig id, anders het hoofdscherm. */
export function kiesScherm(id: string | null): SchermKeuze {
  const d = zoekDisplay(id) ?? screen.getPrimaryDisplay()
  actiefId = String(d.id)
  return { lijst: schermen(), actief: actiefId, platform: PLATFORM }
}

export function huidigeKeuze(): SchermKeuze {
  return { lijst: schermen(), actief: String(actiefScherm().id), platform: PLATFORM }
}

export function lijst(): Scherm[] {
  return schermen()
}

async function bronVoorActief(): Promise<DesktopCapturerSource | null> {
  const bronnen = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 }, fetchWindowIcons: false })
  if (!bronnen.length) return null
  const d = actiefScherm()
  const opId = bronnen.find((b) => b.display_id && b.display_id === String(d.id))
  if (opId) return opId
  // Reserve: zelfde volgorde als screen.getAllDisplays() (op Windows is display_id soms leeg).
  const index = screen.getAllDisplays().findIndex((x) => x.id === d.id)
  return bronnen[index] ?? bronnen[0]
}

/** Het bron-id voor de reserveweg (getUserMedia met chromeMediaSource 'desktop'). */
export async function bronId(): Promise<string | null> {
  try {
    return (await bronVoorActief())?.id ?? null
  } catch (e) {
    log.warn('Schermbron zoeken mislukt', veilig(e))
    return null
  }
}

/** Enkel het agentvenster mag het scherm opnemen; altijd het gekozen scherm, nooit audio. */
export function installeerOpname(agent: () => WebContents | null): void {
  session.defaultSession.setDisplayMediaRequestHandler(
    (verzoek, antwoord) => {
      const wc = agent()
      const van = verzoek.frame ? webContents.fromFrame(verzoek.frame) : null
      if (!wc || !van || van.id !== wc.id || !verzoek.videoRequested) {
        log.warn('Schermopname geweigerd voor een ander venster')
        antwoord(null)
        return
      }
      bronVoorActief()
        .then((bron) => {
          if (!bron) {
            log.warn('Geen scherm gevonden om te delen')
            antwoord(null)
            return
          }
          antwoord({ video: bron })
        })
        .catch((e) => {
          log.warn('Schermopname mislukt', veilig(e))
          antwoord(null)
        })
    },
    { useSystemPicker: false },
  )
}

// ── Cursor ───────────────────────────────────────────────────────────────────

let cursorTimer: NodeJS.Timeout | null = null
let vorige = ''

export function startCursor(stuur: (p: CursorPunt) => void): void {
  stopCursor()
  vorige = ''
  cursorTimer = setInterval(() => {
    try {
      const p = screen.getCursorScreenPoint()
      const g = actieveGrenzen()
      const z = p.x >= g.x && p.x < g.x + g.width && p.y >= g.y && p.y < g.y + g.height
      const x = Math.round(((p.x - g.x) / g.width) * 10_000) / 10_000
      const y = Math.round(((p.y - g.y) / g.height) * 10_000) / 10_000
      const sleutel = `${x}|${y}|${z}`
      if (sleutel === vorige) return
      vorige = sleutel
      stuur({ x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)), z })
    } catch {
      // scherm net weg: volgende tik
    }
  }, 33)
}

export function stopCursor(): void {
  if (cursorTimer) clearInterval(cursorTimer)
  cursorTimer = null
}
