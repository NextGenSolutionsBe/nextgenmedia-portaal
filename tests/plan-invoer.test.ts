import { test } from 'node:test'
import assert from 'node:assert/strict'
import { leesPlanInvoer } from '../lib/content/plan-invoer'
import { contractDuur } from '../lib/lifecycle'

const maanden = (n: number) => Array.from({ length: n }, (_, i) => ({ year: 2027 + Math.floor(i / 12), month: i % 12 }))

test('Genereer planning: gewone keuzes blijven werken, ook alle 13 maanden uit het venster', () => {
  assert.deepEqual(leesPlanInvoer({ months: maanden(1), postsPerMonth: 8, reelsPerMonth: 0 }), { months: maanden(1), postsPerMonth: 8, reelsPerMonth: 0, storiesPerMonth: 0 })
  assert.equal(leesPlanInvoer({ months: maanden(13), postsPerMonth: '12', reelsPerMonth: null, storiesPerMonth: 31 })?.postsPerMonth, 12)
})

test('Genereer planning: een tikfout of rare invoer maakt geen duizenden posts', () => {
  assert.equal(leesPlanInvoer({ months: maanden(1), postsPerMonth: 1200 }), null)
  assert.equal(leesPlanInvoer({ months: maanden(1), postsPerMonth: 1.5 }), null)
  assert.equal(leesPlanInvoer({ months: maanden(1), postsPerMonth: -1 }), null)
  assert.equal(leesPlanInvoer({ months: maanden(25), postsPerMonth: 1 }), null)
  assert.equal(leesPlanInvoer({ months: [null], postsPerMonth: 1 }), null)
  assert.equal(leesPlanInvoer({ months: [{ year: 2027, month: 12 }], postsPerMonth: 1 }), null)
})

test('Duur van een dienstcontract: de oude config, anders de kolom', () => {
  assert.equal(contractDuur({ config: { contract_months: 6 }, duration_months: 12 }), 6)
  assert.equal(contractDuur({ duration_months: 12 }), 12)
  assert.equal(contractDuur(null), null)
})
