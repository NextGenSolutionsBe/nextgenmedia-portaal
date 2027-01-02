// Geen verbinding, een storing of te veel pogingen is iets anders dan een fout wachtwoord, een verlopen link of een foute
// code: dan zegt het scherm dat je het zo opnieuw kan proberen. De echte schermen met de echte supabase-js, enkel het
// netwerk is nagebootst. Uitvoeren: npx tsx --test tests/inloggen-storing.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nep, open } from './hulp-scherm'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement as h } from 'react'
import { createClient } from '@supabase/supabase-js'

require('react').cache ??= (f: unknown) => f // zit enkel in de React van Next
Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: 'http://auth.voorbeeld.test', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sleutel' })

type Net = () => Promise<Response>
/** Het antwoord van de inlogdienst, en van de app zelf (/api/…). */
let auth: Net, app: (url: string) => Promise<Response>
const leeg = () => null, zegt = (status: number, tekst: object): Net => async () => Response.json(tekst, { status })
const weg: Net = async () => { throw new TypeError('Failed to fetch') }
const STORINGEN: Net[] = [weg, async () => new Response('upstream', { status: 503 }), zegt(500, { msg: 'Database error' })]
const TE_VEEL = zegt(429, { code: 'over_request_rate_limit', msg: 'Request rate limit reached' })
const FOUT_WACHTWOORD = zegt(400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' })
const VERLOPEN = zegt(403, { error_code: 'otp_expired', msg: 'Email link is invalid or has expired' })
/** Plaatsen in de rem op foute wachtwoorden die bezet blijven. */
let foutePogingen = 0
Object.assign(nep, {
  'server-only': {}, 'next/headers': {}, '@/lib/supabase/server': {},
  '@/lib/rate-limit': { rateLimitKijk: async () => true, reserveerPoging: async () => ++foutePogingen, geefPogingVrij: async () => { foutePogingen-- } },
  '@/lib/supabase/client': { createClient: () => createClient('http://auth.voorbeeld.test', 'sleutel', { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: () => auth() } }) },
  '@/components/logo': { Woordmerk: leeg, Logo: leeg },
  '@/components/ui/code-invoer': { CodeInvoer: (p: any) => h('input', { 'aria-label': 'Code', value: p.waarde, onChange: (e: any) => p.onWijzig(e.target.value) }) },
})
Object.assign(globalThis, {
  window: { location: { search: '?token_hash=abc', replace() {} } }, sessionStorage: { getItem: leeg, setItem() {}, removeItem() {} },
  fetch: (url: string) => app(url),
})
const { default: Inloggen } = require('../app/login/page')
const { default: Wachtwoord } = require('../app/login/wachtwoord/page')
const { default: TweedeStap } = require('../app/login/verify/page')
const { Welkom } = require('../app/welkom/[token]/welkom-client')
const { wachtwoordMetLimiet } = require('../lib/twofa/server') as typeof import('../lib/twofa/server')

type S = Awaited<ReturnType<typeof open>>
/** Wacht tot de zin op het scherm staat: de inlogdienst antwoordt niet meteen. */
async function leest(s: S, zin: string) {
  for (let i = 0; i < 100 && !s.tekst().includes(zin); i++) { await new Promise((r) => setTimeout(r, 5)); await s.rust() }
  assert.ok(s.tekst().includes(zin), `"${zin}" staat er niet, wel: ${s.tekst()}`)
}

test('inloggen: enkel een geweigerde combinatie zegt dat het adres of wachtwoord fout is', async () => {
  const probeer = async (net: Net, zin: string) => {
    auth = net
    const s = await open(h(Inloggen))
    await s.typ('naam@bedrijf.be', ['jan', 'voorbeeld.test'].join('@')); await s.typ('••••••••', 'geheim-wachtwoord')
    await s.klik('Inloggen')
    await leest(s, zin)
  }
  await probeer(FOUT_WACHTWOORD, 'Ongeldig e-mailadres of wachtwoord')
  await probeer(TE_VEEL, 'Te veel pogingen na elkaar.')
  for (const storing of STORINGEN) await probeer(storing, 'Inloggen lukt nu even niet.')
})

test('een link uit een mail: bij een storing kan je hem later opnieuw openen', async () => {
  app = async () => Response.json({ token_hash: 'abc', email: '' })
  for (const [net, wachtwoord, welkom] of [
    [VERLOPEN, 'Deze link is ongeldig of verlopen.', 'Deze link werkt niet meer.'],
    ...[...STORINGEN, TE_VEEL].map((net) => [net, 'Probeer het later opnieuw.', 'Open hem straks opnieuw.'] as const),
  ] as const) {
    auth = net
    await leest(await open(h(Wachtwoord)), wachtwoord)
    await leest(await open(h(Welkom, { token: 'abc' })), welkom)
  }
})

test('de tweede stap: een storing is geen ongeldige code', async () => {
  auth = weg
  for (const [verify, zin] of [
    [zegt(400, {}), 'De code is ongeldig of verlopen.'], [zegt(400, { error: 'Die code is al gebruikt.' }), 'Die code is al gebruikt.'],
    ...STORINGEN.map((net) => [net, 'Dat lukt nu even niet.'] as const),
  ] as const) {
    app = async (url) => (url.endsWith('/stap') ? Response.json({ stap: 'code' }) : verify())
    const s = await open(h(TweedeStap))
    await s.typ('Code', '123456')
    await leest(s, zin)
  }
})

test('je wachtwoord bevestigen bij een gevoelige wijziging: een storing telt niet als foute poging', async () => {
  const bevestig = (net: Net) => { app = net; return wachtwoordMetLimiet('u1', ['jan', 'voorbeeld.test'].join('@'), 'geheim-wachtwoord') }
  assert.deepEqual([await bevestig(FOUT_WACHTWOORD), foutePogingen], ['fout', 1])
  for (const net of [...STORINGEN, TE_VEEL]) await assert.rejects(bevestig(net), /niet nagekeken worden/)
  assert.equal(foutePogingen, 1)
})
