/**
 * Rode rand rond elk scherm zolang iemand meekijkt. Doorklikbaar, altijd bovenaan,
 * op elke Space en boven schermvullende apps, en niet zichtbaar in de opname
 * (setContentProtection).
 */
import { BrowserWindow, screen, type Rectangle } from 'electron'
import path from 'node:path'
import { IS_MAC } from './config'
import { log } from './log'

let vensters: BrowserWindow[] = []
let aan = false

function maakVenster(bounds: Rectangle): BrowserWindow {
  const w = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    closable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    fullscreenable: false,
    show: false,
    enableLargerThanScreen: true,
    backgroundColor: '#00000000',
    ...(IS_MAC ? { type: 'panel' as const } : { type: 'toolbar' as const }),
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false },
  })
  w.setIgnoreMouseEvents(true)
  w.setContentProtection(true)
  w.setAlwaysOnTop(true, 'screen-saver')
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  w.setBounds(bounds)
  void w.loadFile(path.join(__dirname, 'rand.html'))
  w.once('ready-to-show', () => {
    if (aan && !w.isDestroyed()) w.showInactive()
  })
  return w
}

function sluitAlles(): void {
  for (const w of vensters) {
    if (!w.isDestroyed()) w.destroy()
  }
  vensters = []
}

export function toonRand(): void {
  aan = true
  sluitAlles()
  try {
    vensters = screen.getAllDisplays().map((d) => maakVenster(d.bounds))
  } catch (e) {
    log.warn('Rode rand tonen mislukt', (e as Error).message)
  }
}

export function verbergRand(): void {
  aan = false
  sluitAlles()
}

/** Schermen veranderd tijdens een sessie: rand opnieuw tekenen. */
export function randOpnieuw(): void {
  if (aan) toonRand()
}
