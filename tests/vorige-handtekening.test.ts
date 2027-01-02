// Je handtekening staat klaar voor het volgende contract, maar nooit voor een collega op dezelfde computer.
// Uitvoeren: npx tsx --test tests/vorige-handtekening.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bewaarVorigeHandtekening, leesVorigeHandtekening } from '../lib/contracten/vorige-handtekening'

const vak = new Map<string, string>()
const opslag = { getItem: (k: string) => vak.get(k) ?? null, setItem: (k: string, v: string) => { vak.set(k, v) }, removeItem: (k: string) => { vak.delete(k) } }
Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get: () => { if (!kan) throw new Error('geen opslag'); return opslag } })
let kan = true

test('elk zijn eigen handtekening', () => {
  bewaarVorigeHandtekening('Een@voorbeeld', 'png-een')
  assert.equal(leesVorigeHandtekening('een@voorbeeld'), 'png-een')
  assert.equal(leesVorigeHandtekening('twee@voorbeeld'), null)
  assert.equal(leesVorigeHandtekening(null), null)
  bewaarVorigeHandtekening(null, 'png-van-niemand')
  assert.equal(vak.size, 1)
  bewaarVorigeHandtekening('een@voorbeeld', null)
  assert.equal(leesVorigeHandtekening('een@voorbeeld'), null)
})

test('zonder opslag in de browser werkt tekenen gewoon', () => {
  kan = false
  assert.equal(leesVorigeHandtekening('een@voorbeeld'), null)
  assert.doesNotThrow(() => bewaarVorigeHandtekening('een@voorbeeld', 'png'))
  kan = true
})
