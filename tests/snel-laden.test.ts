// Snel laden: welke vragen geleerd en voorgeladen worden.
// Uitvoeren: npx tsx --test tests/snel-laden.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { leer, magVoorladen, isApiGet, paginaSleutel, VOORLAAD_SCRIPT, type Geleerd } from '../lib/snel-laden-regels'

test('enkel GET naar onze eigen API', () => {
  assert.equal(isApiGet('/api/admin/opdrachten', 'GET'), true)
  assert.equal(isApiGet('/api/portal/offertes', 'GET'), true)
  assert.equal(isApiGet('/api/admin/opdrachten', 'POST'), false)
  assert.equal(isApiGet('/api/cron/agenda', 'GET'), false)
  assert.equal(isApiGet('/api/sign', 'GET'), false)
})

test('nooit downloads, exports of vragen naar andere diensten voorladen', () => {
  assert.equal(magVoorladen('/api/admin/opdrachten'), true)
  assert.equal(magVoorladen('/api/admin/invoices/planner?van=2025-10-24&tot=2028-12-24'), true)
  assert.equal(magVoorladen('/api/admin/invoices/export?van=2026-01-01&tot=2026-12-31'), false)
  assert.equal(magVoorladen('/api/admin/agenda/print'), false)
  assert.equal(magVoorladen('/api/admin/taken?vernieuw=1'), false)
  assert.equal(magVoorladen('/api/admin/shoots/abc/pdf'), false)
  assert.equal(magVoorladen('/api/admin/account/foto'), false)
  assert.equal(magVoorladen('/api/admin/agenda?bijlage=1'), false)
})

test('pas wat twee keer na elkaar gevraagd werd, wordt voorgeladen', () => {
  let g: Geleerd = {}
  g = leer(g, '/admin/opdrachten', ['/api/admin/opdrachten', '/api/admin/mail-opvolging?lijst=1'], 1)
  assert.deepEqual(g['/admin/opdrachten'].s, [])
  g = leer(g, '/admin/opdrachten', ['/api/admin/opdrachten', '/api/admin/mail-opvolging?lijst=1', '/api/admin/abm?x=eenmalig'], 2)
  assert.deepEqual(g['/admin/opdrachten'].s, ['/api/admin/opdrachten', '/api/admin/mail-opvolging?lijst=1'])
  // Een vraag die niet meer komt, valt de keer erna weg.
  g = leer(g, '/admin/opdrachten', ['/api/admin/opdrachten'], 3)
  assert.deepEqual(g['/admin/opdrachten'].s, ['/api/admin/opdrachten'])
  // Exports worden nooit onthouden.
  g = leer(g, '/admin/invoices', ['/api/admin/invoices/export?van=a'], 4)
  g = leer(g, '/admin/invoices', ['/api/admin/invoices/export?van=a'], 5)
  assert.deepEqual(g['/admin/invoices'].s, [])
})

test('hoogstens 60 pagina\'s onthouden, de oudste gaan eerst', () => {
  let g: Geleerd = {}
  for (let i = 0; i < 70; i++) g = leer(g, `/admin/p${i}`, ['/api/admin/x'], i)
  assert.equal(Object.keys(g).length, 60)
  assert.equal(g['/admin/p0'], undefined)
  assert.ok(g['/admin/p69'])
})

test('paginasleutel enkel voor /admin en /portal', () => {
  assert.equal(paginaSleutel('/admin/opdrachten', 'https://app.test'), '/admin/opdrachten')
  assert.equal(paginaSleutel('/admin/invoices?maand=2026-11', 'https://app.test'), '/admin/invoices?maand=2026-11')
  assert.equal(paginaSleutel('https://app.test/portal', 'https://app.test'), '/portal')
  assert.equal(paginaSleutel('/login', 'https://app.test'), null)
  assert.equal(paginaSleutel('https://elders.test/admin', 'https://app.test'), null)
  assert.equal(paginaSleutel('/administratie', 'https://app.test'), null)
})

test('het script in <head> is geldige JavaScript en raakt enkel onze API', () => {
  assert.doesNotThrow(() => new Function(VOORLAAD_SCRIPT))
  assert.match(VOORLAAD_SCRIPT, /\/api\/admin\//)
  assert.doesNotMatch(VOORLAAD_SCRIPT, /https?:\/\//)
})
