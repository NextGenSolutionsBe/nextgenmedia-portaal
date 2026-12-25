// Contracten: welke pdf de klant las, de zone van de handtekening, wat de klantapp toont en
// welke paden en statussen niet mogen (security review, 25 dec 2026).
// Uitvoeren: npx tsx --test tests/contract-toegang.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pdfVersie } from '../lib/contracten/pdf-versie'
import { klantZone } from '../lib/contracten/klant-zone'
import { NIET_NAAR_VERZONDEN, canonicalStatus, isNietDoorgegaan, zichtbaarInKlantapp } from '../lib/contract-status'
import { nieuwPdfPad } from '../lib/contracten/pdf-vervangen'

const U = '00000000-0000-4000-8000-000000000001'
const root = join(__dirname, '..')
const lees = (p: string) => readFileSync(join(root, p), 'utf8')

test('een vervangen pdf geeft een andere versie, en het pad zelf lekt niet', () => {
  const oud = `${U}/${U}.pdf`
  const nieuw = nieuwPdfPad(U, U, new Date('2026-12-25T10:00:00Z'))
  assert.equal(pdfVersie(oud), pdfVersie(oud))
  assert.notEqual(pdfVersie(oud), pdfVersie(nieuw))
  assert.match(String(pdfVersie(oud)), /^[0-9a-f]{16}$/)
  assert.equal(pdfVersie(null), null)
  assert.equal(pdfVersie(''), null)
})

test('de server vergelijkt de versie vóór er iets getekend wordt', () => {
  const api = lees('app/api/sign/route.ts')
  const i = api.indexOf('!== pdfVersie(contract.pdf_path)')
  assert.ok(i > 0 && i < api.indexOf('PDFDocument.load'))
  assert.ok(lees('app/sign/[token]/signature-form.tsx').includes('pdf_versie: pdfVersie'))
})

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
  for (const status of ['sent', 'viewed', 'signed', 'getekend', 'cancelled', 'expired', 'vervangen', 'niet_geaccepteerd']) assert.equal(zichtbaarInKlantapp({ status }), true, status)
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
