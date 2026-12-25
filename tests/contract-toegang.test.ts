// Contracten: de zone van de handtekening, wat de klantapp toont en
// welke paden en statussen niet mogen (security review, 25 dec 2026).
// Uitvoeren: npx tsx --test tests/contract-toegang.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { klantZone } from '../lib/contracten/klant-zone'
import { NIET_NAAR_VERZONDEN, canonicalStatus, isNietDoorgegaan, zichtbaarInKlantapp } from '../lib/contract-status'

const root = join(__dirname, '..')
const lees = (p: string) => readFileSync(join(root, p), 'utf8')

test('een zone helemaal links of onderaan (0) blijft 0', () => {
  const z = klantZone({ sig_page: 2, sig_x_pct: 0, sig_y_pct: 0, sig_width: 180, sig_height: 50 })
  assert.deepEqual(z, { sig_page: 2, sig_x_pct: 0, sig_y_pct: 0, sig_width: 180, sig_height: 50 })
  assert.equal(klantZone({ sig_x_pct: '0' }).sig_x_pct, 0)
})

test('zonder bruikbare waarde blijven de terugvalwaarden en grenzen zoals vroeger', () => {
  const standaard = { sig_page: 1, sig_x_pct: 5, sig_y_pct: 75, sig_width: 200, sig_height: 60 }
  assert.deepEqual(klantZone({}), standaard)
  assert.deepEqual(klantZone({ sig_x_pct: null, sig_y_pct: 'x', sig_page: 0 }), standaard)
  assert.deepEqual(klantZone({ sig_x_pct: 120, sig_y_pct: -3, sig_width: 10, sig_height: 10 }), { sig_page: 1, sig_x_pct: 95, sig_y_pct: 0, sig_width: 50, sig_height: 30 })
})

test('de klantapp toont geen templates of concepten die nooit verstuurd werden', () => {
  for (const status of ['draft', 'klaar_voor_verzenden', null]) assert.equal(zichtbaarInKlantapp({ status }), false)
  assert.equal(zichtbaarInKlantapp({ status: 'template', sent_at: '2026-12-01' }), false)
  // Een nieuwe tekenlink zet het contract terug op klaar: de klant kreeg het al, dus het blijft staan.
  assert.equal(zichtbaarInKlantapp({ status: 'draft', sent_at: '2026-12-01' }), true)
  assert.equal(zichtbaarInKlantapp({ status: 'draft', klant_geopend_op: '2026-12-01' }), true)
  for (const status of ['sent', 'viewed', 'ingevuld', 'signed', 'getekend']) assert.equal(zichtbaarInKlantapp({ status }), true, status)
  // Een concept dat we annuleren of vervangen, blijft intern; wat de klant ooit kreeg of tekende, blijft staan.
  for (const status of ['cancelled', 'expired', 'vervangen', 'niet_geaccepteerd']) {
    assert.equal(zichtbaarInKlantapp({ status }), false, status)
    for (const veld of ['sent_at', 'klant_geopend_op', 'signed_at']) assert.equal(zichtbaarInKlantapp({ status, [veld]: '2026-12-01' }), true, `${status} ${veld}`)
  }
})

test('naar verzonden: getekend, niet doorgegaan en template nooit, de rest wel', () => {
  const lijst = NIET_NAAR_VERZONDEN.slice(1, -1).split(',')
  for (const s of lijst) assert.ok(canonicalStatus(s) === 'getekend' || canonicalStatus(s) === 'template' || isNietDoorgegaan(s), s)
  for (const s of ['signed', 'getekend', 'cancelled', 'geannuleerd', 'niet_geaccepteerd', 'vervangen', 'template']) assert.ok(lijst.includes(s), s)
  for (const s of ['draft', 'klaar_voor_verzenden', 'sent', 'verzonden', 'viewed', 'geopend', 'opened', 'expired', 'verlopen']) assert.ok(!lijst.includes(s), s)
})

test('elke route van één contract kijkt het bedrijf na (behalve tegentekenen: enkel zaakvoerders)', () => {
  const map = join(root, 'app/api/admin/contracts/[id]')
  const routes = ['route.ts', ...readdirSync(map, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => `${d.name}/route.ts`)]
  for (const r of routes) {
    const code = readFileSync(join(map, r), 'utf8')
    if (r === 'tegentekenen/route.ts') { assert.ok(code.includes('requireAdmin'), r); continue }
    const handlers = (code.match(/export async function (GET|POST|PATCH|DELETE)/g) ?? []).length
    const checks = (code.match(/magRijZien\([^)]*'contracts', (id|params\.id)\)/g) ?? []).length
    assert.ok(handlers > 0 && checks >= handlers, `${r}: ${checks} van ${handlers}`)
  }
})

test('contractmail: sleutel per poging, eerst loggen, en nooit een getekend contract terugzetten', () => {
  const r = lees('app/api/admin/contracts/[id]/send-mail/route.ts')
  assert.ok(r.indexOf("eq('verzend_sleutel', sleutel)") < r.indexOf('await sendEmailMetAfzenderTerugval('))
  assert.ok(r.indexOf('if (!logId)') < r.indexOf('await sendEmailMetAfzenderTerugval('))
  assert.ok(r.includes("not('status', 'in', NIET_NAAR_VERZONDEN)"))
  const c = lees('components/admin/mail-composer.tsx').split('\n')
  for (const i of c.map((l, n) => (l.includes('/send-mail`') ? n : -1)).filter((n) => n >= 0)) assert.ok(c.slice(i, i + 8).join('\n').includes('verzend_sleutel: sleutel'), `regel ${i + 1}`)
})
