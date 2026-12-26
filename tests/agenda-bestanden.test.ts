// Bestanden in een space, map of lijst van de agenda (5 dec 2026).
//   npx tsx tests/agenda-bestanden.test.ts
import assert from 'node:assert/strict'
import { bestandZichtbaar, magBestand } from '../lib/agenda/bijlagen'

let n = 0
const test = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }

const zicht = (vast: string | null = null) => ({
  zichtbaar: { spaces: new Set(['s1']), mappen: new Set(['m1', 'm2']), lijsten: new Set(['l1']) },
  vast, volledig: new Set(['m1']),
})
const f = (p: Partial<{ space_id: string; map_id: string; lijst_id: string }>) => ({ space_id: null, map_id: null, lijst_id: null, ...p })

test('wie de plek ziet, ziet het bestand', () => {
  const z = zicht()
  assert.equal(bestandZichtbaar(f({ space_id: 's1' }), z), true)
  assert.equal(bestandZichtbaar(f({ map_id: 'm2' }), z), true)
  assert.equal(bestandZichtbaar(f({ lijst_id: 'l1' }), z), true)
})

test('een privé of onbekende plek: niet zichtbaar', () => {
  const z = zicht()
  assert.equal(bestandZichtbaar(f({ space_id: 's9' }), z), false)
  assert.equal(bestandZichtbaar(f({ map_id: 'm9' }), z), false)
  assert.equal(bestandZichtbaar(f({ lijst_id: 'l9' }), z), false)
  assert.equal(bestandZichtbaar(f({}), z), false)
})

test('vast aan één bedrijf: enkel mappen van dat bedrijf en lijsten die je ziet, nooit een space', () => {
  const z = zicht('nextgensolutions')
  assert.equal(bestandZichtbaar(f({ map_id: 'm1' }), z), true)
  assert.equal(bestandZichtbaar(f({ map_id: 'm2' }), z), false) // enkel een mapje erboven
  assert.equal(bestandZichtbaar(f({ space_id: 's1' }), z), false)
  assert.equal(bestandZichtbaar(f({ lijst_id: 'l1' }), z), true)
})

test('pdf, png, csv en andere documenten mogen; programma\'s en webpagina\'s niet', () => {
  for (const naam of ['offerte.pdf', 'logo.png', 'export.csv', 'cijfers.xlsx', 'brief.docx', 'notities.txt', 'ontwerp.ai', 'archief.zip'])
    assert.equal(magBestand({ name: naam, size: 1000 }), null, naam)
  for (const naam of ['setup.exe', 'script.sh', 'pagina.html', 'app.js'])
    assert.notEqual(magBestand({ name: naam, size: 1000 }), null, naam)
  assert.notEqual(magBestand({ name: 'groot.pdf', size: 51 * 1024 * 1024 }), null)
})

console.log(`\n${n} tests geslaagd`)
