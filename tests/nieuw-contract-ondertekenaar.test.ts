// Nieuw contract vanuit de klantfiche (?client=): de ondertekenaar staat ingevuld, zoals wanneer je de klant zelf kiest. Wat je
// intussen typte, blijft staan. Uitvoeren: npx tsx --test tests/nieuw-contract-ondertekenaar.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nep, open, server, vragen } from './hulp-scherm'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'

const niets = { addEventListener() {}, removeEventListener() {} }
Object.assign(globalThis, {
  window: { ...niets, innerWidth: 1400, location: { search: '', pathname: '/admin/contracts/new', href: '' }, matchMedia: () => ({ matches: false, ...niets }) },
  document: { ...niets, body: { style: {} }, visibilityState: 'visible' }, localStorage: { getItem: () => null, setItem() {} }, sessionStorage: { getItem: () => null, setItem() {} },
})
nep['@/components/admin/persoon-foto'] = { PersoonFoto: () => null, PersoonKnop: () => null }
const Pagina = (require('../app/admin/contracts/new/page') as { default: React.FC }).default

const [K1, K2] = [1, 2].map((n) => `00000000-0000-4000-8000-00000000000${n}`)
const jan = ['jan', 'voorbeeld.test'].join('@')
const KLANTEN = [{ id: K1, company_name: 'Atelier', contact_name: 'Jan Peeters', email: jan }, { id: K2, company_name: 'Bakkerij', contact_name: 'Els', email: ['els', 'voorbeeld.test'].join('@') }]
const adres = (search: string) => { (globalThis as any).window.location.search = search }
beforeEach(() => { vragen.length = 0 })

test('de klant uit het adres vult naam en e-mail van de ondertekenaar in', async () => {
  let klaar: (v: unknown) => void = () => {}
  adres(`?client=${K1}`)
  server.antwoord = (v) => (v.url.includes('clients-list') ? new Promise((r) => { klaar = () => r({ clients: KLANTEN }) }) : {})
  const s = await open(React.createElement(Pagina))
  const waarden = () => s.velden().filter((v) => v.type === 'input').map((v) => String(v.props.value ?? ''))
  assert.ok(!waarden().includes(jan))
  klaar(null); await s.rust()
  assert.ok(waarden().includes(jan), waarden().join(' | '))
  assert.ok(waarden().includes('Jan Peeters'))
})

test('zonder klant in het adres blijft de ondertekenaar leeg', async () => {
  adres('')
  server.antwoord = (v) => (v.url.includes('clients-list') ? { clients: KLANTEN } : {})
  const s = await open(React.createElement(Pagina))
  assert.ok(!s.velden().some((v) => v.type === 'input' && [jan, 'Jan Peeters'].includes(String(v.props.value))))
})
