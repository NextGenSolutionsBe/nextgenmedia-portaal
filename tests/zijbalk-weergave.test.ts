// Zijbalk per weergave (1 dec 2026): Media en Solutions tonen enkel hun eigen sectie.
//   npx tsx tests/zijbalk-weergave.test.ts
import assert from 'node:assert/strict'
import { sectieInWeergave, blijftZichtbaar } from '../lib/bedrijven/zijbalk-weergave'

let n = 0
const test = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }

const SECTIES = [
  { title: undefined },
  { title: 'Klanten & legal' },
  { title: 'NextGenMedia', bedrijf: 'nextgenmedia' },
  { title: 'NextGenSolutions', bedrijf: 'nextgensolutions' },
  { title: 'Financieel' },
  { title: 'Team & partners' },
  { title: 'Overig' },
]
const zicht = (f: 'alles' | 'nextgenmedia' | 'nextgensolutions', vast = false) => SECTIES.filter((s) => sectieInWeergave(s, f, vast)).map((s) => s.title ?? 'boven')

test('Agency: alles behalve de secties van Media en Solutions', () => {
  assert.deepEqual(zicht('alles'), ['boven', 'Klanten & legal', 'Financieel', 'Team & partners', 'Overig'])
})

test('Media en Solutions: bovenaan + enkel de eigen sectie', () => {
  assert.deepEqual(zicht('nextgenmedia'), ['boven', 'NextGenMedia'])
  assert.deepEqual(zicht('nextgensolutions'), ['boven', 'NextGenSolutions'])
})

test('vast aan één bedrijf: alles wat hij mag zien, zonder het andere bedrijf', () => {
  assert.deepEqual(zicht('nextgenmedia', true), ['boven', 'Klanten & legal', 'NextGenMedia', 'Financieel', 'Team & partners', 'Overig'])
})

test('wisselen: een pagina uit Agency gaat naar het Command Center, de rest blijft', () => {
  const links = {
    alles: ['/admin', '/admin/agenda', '/admin/contracts', '/admin/invoices'],
    nextgenmedia: ['/admin', '/admin/agenda', '/admin/projecten/media', '/admin/contentplanning'],
    nextgensolutions: ['/admin', '/admin/agenda', '/admin/projecten/solutions'],
  }
  assert.equal(blijftZichtbaar('/admin/contracts/123', links, 'nextgenmedia'), false)
  assert.equal(blijftZichtbaar('/admin/projecten/media', links, 'nextgensolutions'), false)
  assert.equal(blijftZichtbaar('/admin/projecten/media', links, 'alles'), false)
  assert.equal(blijftZichtbaar('/admin/agenda', links, 'nextgensolutions'), true)
  assert.equal(blijftZichtbaar('/admin', links, 'nextgenmedia'), true)
  // Niet in de zijbalk (Mijn account, Care en rapporten): blijft.
  assert.equal(blijftZichtbaar('/admin/account', links, 'nextgenmedia'), true)
  assert.equal(blijftZichtbaar('/admin/nextgensolutions/levering', links, 'alles'), true)
  // Geen valse prefix: /admin/invoicesX is niet /admin/invoices.
  assert.equal(blijftZichtbaar('/admin/invoicesx', links, 'nextgenmedia'), true)
})

console.log(`\n${n} tests geslaagd`)
