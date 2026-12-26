import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { wijzigingWacht } from '../lib/wijziging-wacht'

/** Een belofte die je zelf laat aflopen. */
const later = <T,>() => { let klaar!: (v: T) => void, mis!: (e: unknown) => void; const p = new Promise<T>((a, b) => { klaar = a; mis = b }); return { p, klaar, mis } }

test('een antwoord dat vertrok vóór de wijziging telt niet, en de lijst laadt opnieuw', async () => {
  let herladen = 0
  const w = wijzigingWacht(() => { herladen++ })
  const geldt = w.vraag()
  await w.tijdens(Promise.resolve())
  assert.equal(geldt(), false)
  assert.equal(herladen, 1)
  assert.equal(w.vraag()(), true, 'een lezing van daarna telt gewoon')
})

test('komt het antwoord binnen terwijl er nog bewaard wordt, dan wacht het herladen tot het bewaard is', async () => {
  let herladen = 0
  const w = wijzigingWacht(() => { herladen++ })
  const a = later<void>(), b = later<void>()
  const eerste = w.tijdens(a.p)
  const geldt = w.vraag()
  const tweede = w.tijdens(b.p)
  assert.equal(geldt(), false)
  a.klaar(); await eerste
  assert.equal(herladen, 0, 'de tweede wijziging is nog niet bewaard')
  b.klaar(); await tweede
  assert.equal(herladen, 1)
})

test('een mislukte wijziging geeft haar fout door, en telt ook als wijziging', async () => {
  let herladen = 0
  const w = wijzigingWacht(() => { herladen++ })
  const geldt = w.vraag()
  await assert.rejects(w.tijdens(Promise.reject(new Error('Mislukt'))), /Mislukt/)
  assert.equal(geldt(), false)
  assert.equal(herladen, 1)
})

test('een antwoord dat niet meer getoond wordt, vraagt geen nieuwe lezing', async () => {
  let herladen = 0
  const w = wijzigingWacht(() => { herladen++ })
  const geldt = w.vraag()
  await w.tijdens(Promise.resolve())
  assert.equal(geldt(false), false)
  assert.equal(herladen, 0)
})

test('agenda: elke wijziging in de kalender loopt via de wacht', () => {
  const bron = readFileSync('app/admin/agenda/agenda-app.tsx', 'utf8')
  for (const m of bron.matchAll(/(wacht\.tijdens\()?(?:i\.bron === 'meeting' \? )?actie(?:<[^(]*>)?\(\{ actie: '(shoot\.klaar|meeting\.klaar|item\.wijzig)'/g)) {
    const regel = bron.slice(bron.lastIndexOf('\n', m.index) + 1, bron.indexOf('\n', m.index))
    assert.ok(regel.includes('wacht.tijdens('), regel.trim().slice(0, 160))
  }
})
