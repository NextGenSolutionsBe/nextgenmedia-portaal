// Wat een scherm zegt als niet alles lukte: een toegangsmail die niet vertrok, een nieuwe klant die niet volledig
// bewaard is, een login die nog ergens open kan staan (review 25 dec 2026).
// Uitvoeren: npx tsx --test tests/scherm-waarschuwing.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import * as React from 'react'

// Genoeg React om een scherm te bedienen zonder browser: de staat per component, een effect loopt één keer.
let staat = new Map<string, any[]>(), wie = '', nr = 0
let effecten: (() => unknown)[] = []
const haak = (begin: () => unknown) => {
  const rij = staat.get(wie) ?? []
  staat.set(wie, rij)
  const i = nr++
  if (!(i in rij)) rij[i] = begin()
  return { rij, i }
}
const haken = {
  useState: (b: any) => { const { rij, i } = haak(() => (typeof b === 'function' ? b() : b)); return [rij[i], (v: any) => { rij[i] = typeof v === 'function' ? v(rij[i]) : v }] },
  useEffect: (f: () => unknown) => { haak(() => effecten.push(f)) },
  useCallback: (f: unknown) => f,
}
type El = { type: unknown; props: any; tekst: string }
let scherm: El[] = [], pagina: React.ReactElement
function teken(n: any, plek: string): string {
  if (n == null || typeof n === 'boolean') return ''
  if (Array.isArray(n)) return n.map((x, i) => teken(x, `${plek}.${x?.key ?? i}`)).join(' ')
  if (typeof n !== 'object') return String(n)
  if (typeof n.type === 'function') { const hier = `${plek}/${n.type.name}`; wie = hier; nr = 0; return teken(n.type(n.props), hier) }
  const el: El = { type: n.type, props: n.props, tekst: '' }
  scherm.push(el)
  return (el.tekst = teken(n.props.children, `${plek}>`))
}
async function herteken() {
  for (let i = 0; i < 2; i++) {
    scherm = []; effecten = []
    teken(pagina, '')
    effecten.forEach((f) => f())
    await new Promise((r) => setTimeout(r, 5))
  }
}
const open = (Scherm: any, props = {}) => { staat = new Map(); pagina = React.createElement(Scherm, props); return herteken() }
const alles = () => scherm.map((e) => e.tekst).find((t) => t) ?? ''
const doe = async (el: El | undefined, wat: string, e: object = {}) => { assert.ok(el, `niet op het scherm: ${wat}`); await el.props[wat]({ preventDefault() {}, stopPropagation() {}, ...e }); await herteken() }
const klik = (naam: string) => doe(scherm.find((e) => e.type === 'button' && (e.tekst.trim() === naam || e.props.title === naam)), 'onClick')
/** Het invoerveld bij een label (erin of erna). */
const veld = (label: string) => scherm.slice(scherm.findIndex((e) => e.type === 'label' && e.tekst.trim().startsWith(label))).find((e) => e.type === 'input')
const typ = (label: string, value: string) => doe(veld(label), 'onChange', { target: { value } })
const vink = (label: string) => doe(veld(label), 'onChange', { target: { checked: true } })

let meldingen: string[][] = [], verzoeken: string[] = []
let antwoorden: Record<string, [number, object]> = {}
const venster = { location: { origin: 'https://app.test', search: '', href: '' }, alert: (t: string) => { meldingen.push(['venster', t, venster.location.href]) }, addEventListener() {}, removeEventListener() {} }
Object.assign(globalThis, { React, window: venster, fetch: async (url: string, o?: { method?: string }) => {
  const v = `${o?.method ?? 'GET'} ${url}`
  verzoeken.push(v)
  const [status, body] = antwoorden[v] ?? [404, { error: v }]
  return Response.json(body, { status })
} })
const M = Module as any, laad = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (req === 'react') return { ...React, ...haken }
  if (req === 'sonner') return { toast: { success: (t: string) => { meldingen.push(['goed', t]) }, error: (t: string) => { meldingen.push(['fout', t]) } } }
  if (req === 'lucide-react') return new Proxy({}, { get: () => 'svg' })
  if (req === 'next/link') return { __esModule: true, default: 'a' }
  if (req === './medewerkers-fase4') return { NieuwAccount: 'i', OnboardingVenster: 'i', OffboardingVenster: 'i', Rolsjablonen: 'i', BedrijfKeuze: 'i', useSjablonen: () => ({ sjablonen: [] }) }
  if (/login-settings-card$|btw-opzoeken$|kaart-tabel$/.test(req)) return { LoginSettingsCard: 'i', BtwOpzoeken: 'i', KaartTabel: 'div' }
  return laad.call(this, req, ...rest)
}
const { ClientUsers } = require('../app/admin/clients/[id]/client-users')
const { default: NieuweKlant } = require('../app/admin/clients/new/page')
const { SectieMedewerkers } = require('../app/admin/instellingen/sectie-medewerkers')

const adres = (deel: string) => [deel, 'voorbeeld.test'].join('@')
const GEBRUIKERS = '/api/admin/clients/k1/users', MEDEWERKERS = '/api/admin/instellingen/medewerkers', MAIL = 'POST /api/admin/email/send'
const LET_OP = 'Bewaard, maar niet overal afgemeld.'
beforeEach(() => { meldingen = []; verzoeken = []; antwoorden = {}; venster.location.href = '' })

test('subaccount met toegangsmail: vertrekt ze niet, dan blijven login en wachtwoord staan tot de mail weg is', async () => {
  antwoorden = { [`GET ${GEBRUIKERS}`]: [200, { users: [] }], [`POST ${GEBRUIKERS}`]: [200, { id: 'u1' }], [MAIL]: [429, { error: 'Even geduld.' }] }
  await open(ClientUsers, { clientId: 'k1', clientName: 'Bakkerij Test' })
  const vulIn = async () => {
    await klik('Gebruiker')
    await typ('E-mail', adres('ann')); await typ('Wachtwoord', 'tijdelijk-123')
    await vink('Verstuur toegangsmail')
    await klik('Aanmaken')
  }
  await vulIn()
  assert.deepEqual(meldingen, [])
  for (const deel of ['Even geduld.', adres('ann'), 'tijdelijk-123']) assert.ok(alles().includes(deel), deel)
  antwoorden[MAIL] = [200, { ok: true }]
  await klik('Mail opnieuw versturen')
  assert.deepEqual(meldingen, [['goed', 'Toegangsmail verstuurd']])
  assert.ok(!alles().includes('tijdelijk-123'))
  assert.equal(verzoeken.filter((v) => v === `POST ${GEBRUIKERS}`).length, 1, 'het account wordt maar één keer gemaakt')

  meldingen = []
  await open(ClientUsers, { clientId: 'k1', clientName: 'Bakkerij Test' })
  await vulIn()
  assert.deepEqual(meldingen, [['goed', 'Subaccount aangemaakt']])
  assert.ok(!alles().includes('Nieuwe gebruiker'))
})

test('subaccount met een ander adres: de uitleg over de login, en wat de server erover zegt', async () => {
  antwoorden = { [`GET ${GEBRUIKERS}`]: [200, { users: [{ id: 'u1', name: 'Ann', email: adres('ann'), phone: null, role_label: null, active: true, permissions: {} }] }], [`PATCH ${GEBRUIKERS}/u1`]: [200, { ok: true, waarschuwing: LET_OP }] }
  await open(ClientUsers, { clientId: 'k1', clientName: 'Bakkerij Test' })
  await klik('Bewerk')
  assert.ok(!alles().includes('de vorige kent het oude nog'))
  await typ('E-mail', adres('jan'))
  assert.ok(alles().includes('de vorige kent het oude nog'))
  await klik('Opslaan')
  assert.deepEqual(meldingen, [['fout', LET_OP]])
  antwoorden[`PATCH ${GEBRUIKERS}/u1`] = [200, { ok: true }]
  await klik('Bewerk'); await klik('Opslaan')
  assert.deepEqual(meldingen[1], ['goed', 'Opgeslagen'])
})

test('medewerker met een ander adres: dezelfde uitleg en melding', async () => {
  const m = { id: 'm1', voornaam: 'Ann', achternaam: 'Test', email: adres('ann'), rol: 'medewerker', permissions: [], bedrijven: [], actief: true, gearchiveerd: false, isAdmin: false, authUserId: 'u1' }
  antwoorden = { [`GET ${MEDEWERKERS}`]: [200, { medewerkers: [m], ik: 'baas' }], [`PATCH ${MEDEWERKERS}/m1`]: [200, { ok: true, waarschuwing: LET_OP }] }
  await open(SectieMedewerkers, { isAdmin: true })
  await klik('Bewerken')
  await typ('E-mailadres', adres('jan'))
  assert.ok(alles().includes('de vorige kent het oude nog'))
  await klik('Wijzigingen opslaan')
  assert.deepEqual(meldingen, [['fout', LET_OP]])
  antwoorden[`PATCH ${MEDEWERKERS}/m1`] = [200, { ok: true }]
  await klik('Bewerken'); await klik('Wijzigingen opslaan')
  assert.deepEqual(meldingen[1], ['goed', 'Medewerker bijgewerkt.'])
})

test('nieuwe klant: wat niet bewaard is staat er voor de pagina naar de klant gaat', async () => {
  for (const waarschuwing of ['De klant is aangemaakt, maar de diensten niet.', undefined]) {
    meldingen = []; venster.location.href = ''
    antwoorden = { 'POST /api/admin/clients': [200, { clientId: 'k9', waarschuwing }] }
    await open(NieuweKlant)
    await klik('Website')
    await doe(scherm.find((e) => e.type === 'form'), 'onSubmit')
    assert.deepEqual(meldingen, waarschuwing ? [['venster', waarschuwing, '']] : [])
    assert.equal(venster.location.href, '/admin/clients/k9')
  }
})
