// Zijbalk per weergave (1 dec 2026, aangepast 2 dec 2026 op vraag van Bram): Media en Solutions tonen
// enkel de bovenste items en hun eigen sectie; Klanten, Pipeline, Offertes, contracten en Facturen horen bij Agency.
//   npx tsx tests/zijbalk-weergave.test.ts
import assert from 'node:assert/strict'
import { sectieInWeergave, itemInWeergave, blijftZichtbaar, type WeergaveItem } from '../lib/bedrijven/zijbalk-weergave'

let n = 0
const test = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }

const SECTIES: { title?: string; bedrijf?: string; items: (WeergaveItem & { naam: string })[] }[] = [
  { title: undefined, items: [{ naam: 'Command Center' }, { naam: 'Agenda' }] },
  { title: 'Klanten & legal', items: [{ naam: 'Klanten', ookPerBedrijf: true }, { naam: 'Pipeline', ookPerBedrijf: true }, { naam: 'Offertes', ookPerBedrijf: true }, { naam: 'Klantcontracten', ookPerBedrijf: true }, { naam: 'Algemene contracten' }] },
  { title: 'NextGenMedia', bedrijf: 'nextgenmedia', items: [{ naam: 'Projecten Media' }] },
  { title: 'NextGenSolutions', bedrijf: 'nextgensolutions', items: [{ naam: 'Projecten Solutions' }] },
  { title: 'Financieel', items: [{ naam: 'Facturen', ookPerBedrijf: true }, { naam: 'Omzetrapportage' }, { naam: 'Vesting', alleenAgency: true }] },
  { title: 'Team & partners', items: [{ naam: 'Personeel' }, { naam: 'Werkopdrachten', nietIn: 'nextgensolutions' }] },
  { title: 'Overig', items: [{ naam: 'E-mailcenter' }] },
]
const zicht = (f: 'alles' | 'nextgenmedia' | 'nextgensolutions', vast = false) => SECTIES.filter((s) => sectieInWeergave(s, f, vast)).map((s) => s.title ?? 'boven')
const items = (f: 'alles' | 'nextgenmedia' | 'nextgensolutions', vast = false) => SECTIES.filter((s) => sectieInWeergave(s, f, vast)).flatMap((s) => s.items.filter((it) => itemInWeergave(s, it, f, vast)).map((it) => it.naam))

test('Agency: alles behalve de secties van Media en Solutions', () => {
  assert.deepEqual(zicht('alles'), ['boven', 'Klanten & legal', 'Financieel', 'Team & partners', 'Overig'])
})

test('Media en Solutions: enkel bovenaan en de eigen sectie', () => {
  assert.deepEqual(zicht('nextgenmedia'), ['boven', 'NextGenMedia'])
  assert.deepEqual(items('nextgensolutions'), ['Command Center', 'Agenda', 'Projecten Solutions'])
  assert.deepEqual(items('nextgenmedia'), ['Command Center', 'Agenda', 'Projecten Media'])
  // Agency-zaken nooit in Media of Solutions.
  for (const n of ['Klanten', 'Pipeline', 'Offertes', 'Klantcontracten', 'Facturen', 'Algemene contracten', 'Omzetrapportage', 'Vesting', 'Personeel', 'Werkopdrachten']) {
    assert.ok(!items('nextgensolutions').includes(n), n)
    assert.ok(!items('nextgenmedia').includes(n), n)
  }
})

test('vast aan één bedrijf: alles wat hij mag zien, zonder het andere bedrijf', () => {
  assert.deepEqual(zicht('nextgenmedia', true), ['boven', 'Klanten & legal', 'NextGenMedia', 'Financieel', 'Team & partners', 'Overig'])
  assert.ok(items('nextgensolutions', true).includes('Werkopdrachten'))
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
