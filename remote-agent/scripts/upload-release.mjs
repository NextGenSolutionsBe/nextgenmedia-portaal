#!/usr/bin/env node
// Laadt de gebouwde installers en de update-bestanden op naar het portaal.
// Enkel in GitHub Actions: aanmelden met het OIDC-token van GitHub (audience
// ngm-remote-release), er staat dus geen sleutel van de opslag in GitHub.
//
// Gebruik: node scripts/upload-release.mjs --platform mac|windows [--versie 1.2.3] [--map release]
//
// 1. OIDC-token van GitHub
// 2. POST /api/remote/release { actie: 'start', versie, platform, bestanden } → uploadlinks
// 3. PUT elk bestand naar zijn link
// 4. POST /api/remote/release { actie: 'klaar', versie, platform, installer, bestanden }
// Elke fout (geen 2xx) stopt het script met een foutcode.
import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const hier = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(hier, '..')
const AUDIENCE = 'ngm-remote-release'
const PORTAAL =
  process.env.NGM_REMOTE_PORTAAL && /^https:\/\//.test(process.env.NGM_REMOTE_PORTAAL)
    ? process.env.NGM_REMOTE_PORTAAL.replace(/\/+$/, '')
    : 'https://app.nextgenmedia.be'

function arg(naam) {
  const i = process.argv.indexOf(`--${naam}`)
  return i > -1 ? process.argv[i + 1] : undefined
}

function stop(tekst) {
  console.error(`Upload mislukt: ${tekst}`)
  process.exit(1)
}

const platform = arg('platform')
if (platform !== 'mac' && platform !== 'windows') stop('geef --platform mac of --platform windows')
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
const versie = arg('versie') ?? pkg.version
if (!/^\d+\.\d+\.\d+$/.test(versie)) stop(`ongeldige versie ${versie}`)
const map = path.resolve(root, arg('map') ?? 'release')

// Enkel wat electron-builder voor de gebruikers maakt (nooit builder-debug.yml en co).
const YML = platform === 'mac' ? 'latest-mac.yml' : 'latest.yml'
const PATROON = platform === 'mac' ? /^NGM-Remote-[\d.]+-mac\.(dmg|zip)(\.blockmap)?$/ : /^NGM-Remote-Setup-[\d.]+\.exe(\.blockmap)?$/
const alles = await readdir(map).catch(() => stop(`map ${map} niet gevonden`))
const bestanden = alles.filter((n) => n === YML || (PATROON.test(n) && n.includes(versie))).sort()
const installer = bestanden.find((n) => (platform === 'mac' ? n.endsWith('.dmg') : n.endsWith('.exe')))
if (!bestanden.includes(YML)) stop(`${YML} ontbreekt in ${map}`)
if (!installer) stop(`geen installer voor ${versie} in ${map}`)
const yml = await readFile(path.join(map, YML), 'utf8')
if (!yml.includes(`version: ${versie}`)) stop(`${YML} hoort niet bij versie ${versie}`)

async function oidcToken() {
  const url = process.env.ACTIONS_ID_TOKEN_REQUEST_URL
  const token = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN
  if (!url || !token) stop('geen OIDC-token: de workflow heeft "permissions: id-token: write" nodig')
  const u = new URL(url)
  u.searchParams.set('audience', AUDIENCE)
  const res = await fetch(u, { headers: { Authorization: `bearer ${token}`, Accept: 'application/json' } })
  if (!res.ok) stop(`OIDC-token van GitHub: ${res.status}`)
  const j = await res.json()
  if (typeof j.value !== 'string' || !j.value) stop('OIDC-token van GitHub is leeg')
  return j.value
}

async function portaal(oidc, body) {
  const res = await fetch(`${PORTAAL}/api/remote/release`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${oidc}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
  })
  let j = null
  try {
    j = await res.json()
  } catch {
    j = null
  }
  if (!res.ok) stop(`portaal (${body.actie}): ${res.status} ${j && typeof j.error === 'string' ? j.error : ''}`.trim())
  return j ?? {}
}

async function opladen(naam, url) {
  const pad = path.join(map, naam)
  const grootte = (await stat(pad)).size
  const inhoud = await readFile(pad)
  for (let poging = 1; poging <= 3; poging++) {
    const ctrl = new AbortController()
    const t = setTimeout(() => ctrl.abort(), 15 * 60_000)
    try {
      const res = await fetch(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/octet-stream', 'x-upsert': 'true' },
        body: inhoud,
        signal: ctrl.signal,
      })
      if (res.ok) {
        console.log(`  ${naam} (${(grootte / 1024 / 1024).toFixed(1)} MB) opgeladen`)
        return
      }
      // De link zelf (met token) wordt nooit gelogd.
      console.warn(`  ${naam}: ${res.status}, poging ${poging} van 3`)
      if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) break
    } catch (e) {
      console.warn(`  ${naam}: ${e?.name ?? 'fout'}, poging ${poging} van 3`)
    } finally {
      clearTimeout(t)
    }
    await new Promise((r) => setTimeout(r, 3_000 * poging))
  }
  stop(`${naam} kon niet opgeladen worden`)
}

console.log(`NGM Remote ${versie} voor ${platform}: ${bestanden.join(', ')}`)
const oidc = await oidcToken()
const start = await portaal(oidc, { actie: 'start', versie, platform, bestanden })
const uploads = Array.isArray(start.uploads) ? start.uploads : []
for (const naam of bestanden) {
  const u = uploads.find((x) => x && x.naam === naam)
  if (!u || typeof u.url !== 'string' || !/^https:\/\//.test(u.url)) stop(`geen uploadlink voor ${naam}`)
  await opladen(naam, u.url)
}
// Het token van GitHub is maar enkele minuten geldig: voor de laatste stap een nieuw.
const klaar = await portaal(await oidcToken(), { actie: 'klaar', versie, platform, installer, bestanden })
if (klaar.ok !== true) stop('het portaal bevestigde de release niet')
console.log(`Klaar: ${installer} staat in het portaal.`)
