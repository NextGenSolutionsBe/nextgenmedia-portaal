// De schermen van de tweestapsverificatie: nieuwe herstelcodes zie je maar één keer, dus die blijven in beeld ook als
// het scherm daarna niets meer kan laden, en wat de server erbij zegt komt als melding.
// Uitvoeren: npx tsx --test tests/twofa-schermen.test.ts
import { meldingen, nep, open, server } from './hulp-scherm'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement as h } from 'react'

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
Object.assign(nep, {
  sonner: { toast: { success: (t: string) => meldingen.push(t), error: (t: string) => meldingen.push(`fout: ${t}`), warning: (t: string) => meldingen.push(`let op: ${t}`) } },
  // De zes cijfers in één keer, zoals bij plakken: sommige schermen bevestigen dan meteen.
  '@/components/ui/code-invoer': { CodeInvoer: (p: any) => h('button', { type: 'button', onClick: () => p.onWijzig('123456') }, 'Code plakken') },
})
Object.assign(globalThis, { window: { addEventListener: () => {}, removeEventListener: () => {} } })
const { PortaalBeveiliging } = require('../app/portal/beveiliging/beveiliging-client') as typeof import('../app/portal/beveiliging/beveiliging-client')
const { BeveiligingClient } = require('../app/admin/account/beveiliging-client') as typeof import('../app/admin/account/beveiliging-client')
const { LoginSettingsCard } = require('../app/admin/werknemers/login-settings-card') as typeof import('../app/admin/werknemers/login-settings-card')

const CODES = ['AAAA-BBBB-CCCC', 'DDDD-EEEE-FFFF'], LET_OP = 'Nog iets om te weten.'
const STATUS = { actief: false, geactiveerdOp: null, herstelcodesOver: 0, beschikbaar: true, verplicht: true, email: null }
beforeEach(() => { meldingen.length = 0 })

/** Na het bevestigen van de app geeft de status enkel nog een fout. */
const daarnaDicht = (waarschuwing?: string) => {
  let gekoppeld = false
  server.antwoord = ({ url }) => {
    if (url.endsWith('/status')) return gekoppeld ? new Error('Verificatie vereist') : STATUS
    if (url.endsWith('/bevestig')) { gekoppeld = true; return { ok: true, herstelcodes: CODES, waarschuwing } }
    return { qrSvg: '<svg/>', geheim: 'SLEUTEL' }
  }
}

test('klantapp: de nieuwe herstelcodes blijven staan, met de melding erbij', async () => {
  daarnaDicht(LET_OP)
  const s = await open(h(PortaalBeveiliging, {}))
  await s.klik('Inschakelen')
  await s.typ('Huidig wachtwoord', 'geheim')
  await s.klik('Verder')
  await s.klik('Code plakken')
  for (const c of CODES) assert.ok(s.tekst().includes(c), s.tekst())
  assert.deepEqual(meldingen, ['Tweestapsverificatie staat aan.', `let op: ${LET_OP}`])
})

test('Mijn account: de nieuwe herstelcodes blijven staan', async () => {
  daarnaDicht()
  const s = await open(h(BeveiligingClient, { verplichtMelding: false }))
  await s.klik('App koppelen')
  await s.klik('Code plakken')
  for (const c of CODES) assert.ok(s.tekst().includes(c), s.tekst())
  assert.deepEqual(meldingen, ['Tweestapsverificatie met je app staat aan.'])
})

test('een app koppelen voor een collega: de codes en wat er nog niet lukte', async () => {
  const collega = { authUserId: 'u1', email: null, name: 'Jan Test', role: 'employee', active: true, totpActief: false, vrijgesteld: true, vrijgesteldTot: null }
  for (const waarschuwing of [LET_OP, undefined]) {
    meldingen.length = 0
    server.antwoord = ({ url, body }) => (url.endsWith('/login-settings') ? { accounts: [collega], ikHebApp: false, meId: 'baas' }
      : body.actie === 'koppel_bevestig' ? { ok: true, herstelcodes: CODES, waarschuwing } : { qrSvg: '<svg/>', geheim: 'SLEUTEL' })
    const s = await open(h(LoginSettingsCard, {}))
    await s.klik('App koppelen')
    await s.typ('Jouw wachtwoord', 'geheim')
    await s.klik('Verder naar de QR-code')
    await s.klik('Code plakken')
    await s.klik('Koppeling bevestigen')
    for (const c of CODES) assert.ok(s.tekst().includes(c), s.tekst())
    assert.deepEqual(meldingen, ['App gekoppeld voor Jan Test.', ...(waarschuwing ? [`let op: ${LET_OP}`] : [])])
  }
})
