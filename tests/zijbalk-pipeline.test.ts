// Zijbalk (3 dec 2026): Pipeline bij Media en Solutions naast Projecten, niet twee keer voor wie vastzit.
//   npx tsx tests/zijbalk-pipeline.test.ts
import assert from 'node:assert/strict'
import { sectieInWeergave, itemInWeergave, zonderDubbeleLinks, blijftZichtbaar, type WeergaveItem } from '../lib/bedrijven/zijbalk-weergave'

let n = 0
const test = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }

type It = WeergaveItem & { href: string }
const SECTIES: { title?: string; bedrijf?: string; items: It[] }[] = [
  { items: [{ href: '/admin' }, { href: '/admin/agenda' }] },
  { title: 'Klanten & legal', items: [{ href: '/admin/clients', ookPerBedrijf: true }, { href: '/admin/opdrachten', ookPerBedrijf: true }, { href: '/admin/contracts', ookPerBedrijf: true }] },
  { title: 'NextGenMedia', bedrijf: 'nextgenmedia', items: [{ href: '/admin/opdrachten' }, { href: '/admin/projecten/media' }] },
  { title: 'NextGenSolutions', bedrijf: 'nextgensolutions', items: [{ href: '/admin/opdrachten' }, { href: '/admin/projecten/solutions' }] },
  { title: 'Financieel', items: [{ href: '/admin/invoices', ookPerBedrijf: true }] },
]
const links = (f: 'alles' | 'nextgenmedia' | 'nextgensolutions', vast = false) => zonderDubbeleLinks(SECTIES
  .filter((s) => sectieInWeergave(s, f, vast))
  .map((s) => ({ ...s, items: s.items.filter((it) => itemInWeergave(s, it, f, vast)) })))
  .flatMap((s) => s.items.map((i) => i.href))

test('Solutions: Pipeline en Projecten, geen Facturen', () => {
  assert.deepEqual(links('nextgensolutions'), ['/admin', '/admin/agenda', '/admin/opdrachten', '/admin/projecten/solutions'])
})

test('Media: Pipeline en Projecten van Media', () => {
  assert.deepEqual(links('nextgenmedia'), ['/admin', '/admin/agenda', '/admin/opdrachten', '/admin/projecten/media'])
})

test('Agency: Pipeline één keer bij Klanten & legal, Facturen erbij', () => {
  const l = links('alles')
  assert.equal(l.filter((h) => h === '/admin/opdrachten').length, 1)
  assert.ok(l.includes('/admin/invoices'))
  assert.ok(!l.includes('/admin/projecten/solutions'))
})

test('vast aan Solutions: Pipeline één keer, naast Projecten', () => {
  const l = links('nextgensolutions', true)
  assert.equal(l.filter((h) => h === '/admin/opdrachten').length, 1)
  assert.equal(l.indexOf('/admin/opdrachten') + 1, l.indexOf('/admin/projecten/solutions'))
  assert.ok(l.includes('/admin/clients'), 'de rest van Klanten & legal blijft')
})

test('wisselen op de Pipeline: blijft op de Pipeline', () => {
  const per = { alles: links('alles'), nextgenmedia: links('nextgenmedia'), nextgensolutions: links('nextgensolutions') }
  assert.equal(blijftZichtbaar('/admin/opdrachten', per, 'nextgensolutions'), true)
  assert.equal(blijftZichtbaar('/admin/opdrachten', per, 'nextgenmedia'), true)
  assert.equal(blijftZichtbaar('/admin/invoices', per, 'nextgensolutions'), false)
})

console.log(`\n${n} tests geslaagd`)
