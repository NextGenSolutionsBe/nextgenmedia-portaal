/**
 * Icoon in de menubalk (macOS) of het systeemvak (Windows) met het menu.
 * Kleuren: grijs offline, groen klaar, oranje gepauzeerd of rechten nodig, rood in sessie.
 */
import { app, Menu, nativeImage, Tray, type MenuItemConstructorOptions, type NativeImage } from 'electron'
import path from 'node:path'
import { STATUS_INFO, type LaptopStatus } from '../../../lib/remote/model'
import { BOUWDATUM, IS_MAC, versie } from './config'

export type TrayStand = {
  gekoppeld: boolean
  status: LaptopStatus | 'niet_gekoppeld' | 'verbinden'
  eigenaar: string | null
  naam: string | null
  remoteAan: boolean
  inSessie: boolean
  sessieVan: string | null
  opstartenBijInloggen: boolean
}

export type TrayActies = {
  zetRemote(aan: boolean): void
  stopSessie(): void
  rechten(): void
  zetOpstarten(aan: boolean): void
  koppelen(): void
  ontkoppelen(): void
  afsluiten(): void
}

type Kleur = 'grijs' | 'groen' | 'oranje' | 'rood'

let tray: Tray | null = null
const iconen = new Map<string, NativeImage>()

function icoon(kleur: Kleur): NativeImage {
  // macOS offline: template (volgt licht en donker van de menubalk vanzelf).
  const bestand = IS_MAC && kleur === 'grijs' ? 'trayTemplate.png' : `tray-${kleur}.png`
  let img = iconen.get(bestand)
  if (!img) {
    img = nativeImage.createFromPath(path.join(app.getAppPath(), 'assets', 'tray', bestand))
    if (IS_MAC && bestand.includes('Template')) img.setTemplateImage(true)
    iconen.set(bestand, img)
  }
  return img
}

function kleurVoor(s: TrayStand): Kleur {
  if (s.inSessie || s.status === 'in_sessie') return 'rood'
  switch (s.status) {
    case 'klaar':
      return 'groen'
    case 'gepauzeerd':
    case 'rechten_nodig':
    case 'vergrendeld':
    case 'update_nodig':
    case 'verbinden':
      return 'oranje'
    default:
      return 'grijs'
  }
}

function statusTekst(s: TrayStand): string {
  if (s.status === 'niet_gekoppeld') return 'Nog niet gekoppeld'
  if (s.status === 'verbinden') return 'Verbinden…'
  if (s.inSessie) return s.sessieVan ? `Sessie bezig: ${s.sessieVan}` : 'Sessie bezig'
  if (s.status === 'klaar') return 'Klaar voor je gsm'
  return STATUS_INFO[s.status].label
}

let acties: TrayActies | null = null

export function maakTray(a: TrayActies): void {
  acties = a
  tray = new Tray(icoon('grijs'))
  tray.setToolTip('NGM Remote')
  if (!IS_MAC) {
    // Windows: ook een gewone klik opent het menu.
    tray.on('click', () => tray?.popUpContextMenu())
  }
}

export function werkTrayBij(s: TrayStand): void {
  if (!tray || !acties) return
  const a = acties
  const items: MenuItemConstructorOptions[] = [
    { label: statusTekst(s), enabled: false },
    { type: 'separator' },
  ]
  if (s.gekoppeld) {
    items.push(
      { label: 'Remote control aan', type: 'checkbox', checked: s.remoteAan, click: (m) => a.zetRemote(m.checked) },
      { label: `Gekoppeld aan: ${s.eigenaar || 'onbekend'}`, enabled: false },
    )
    if (s.naam) items.push({ label: `Naam: ${s.naam}`, enabled: false })
    if (s.inSessie) items.push({ label: 'Sessie stoppen', click: () => a.stopSessie() })
    items.push({ type: 'separator' })
    if (IS_MAC) items.push({ label: 'Rechten controleren', click: () => a.rechten() })
  } else {
    items.push({ label: 'Koppel deze laptop…', click: () => a.koppelen() }, { type: 'separator' })
  }
  items.push({
    label: 'Opstarten bij inloggen',
    type: 'checkbox',
    checked: s.opstartenBijInloggen,
    enabled: app.isPackaged,
    click: (m) => a.zetOpstarten(m.checked),
  })
  if (s.gekoppeld) items.push({ label: 'Ontkoppelen…', click: () => a.ontkoppelen() })
  items.push(
    { type: 'separator' },
    { label: `Versie ${versie()} (${BOUWDATUM})`, enabled: false },
    { label: 'Afsluiten', click: () => a.afsluiten() },
  )
  tray.setContextMenu(Menu.buildFromTemplate(items))
  tray.setImage(icoon(kleurVoor(s)))
  tray.setToolTip(`NGM Remote: ${statusTekst(s)}`)
}
