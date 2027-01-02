// Bedragen in de app: € 450, en met centen altijd twee cijfers (€ 94,50, niet € 94,5).
// Uitvoeren: npx tsx --test tests/format-euro.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatEuro } from '../lib/utils'

test('ronde bedragen zonder centen, de andere met twee cijfers', () => {
  const f = (n: number | null) => formatEuro(n).replace(/[\u00a0\u202f]/g, ' ')
  assert.deepEqual([450, 94.5, 1234.56, 0.1 + 0.2, 0, -94.5, 99.999, -0.001].map(f), ['€ 450', '€ 94,50', '€ 1.234,56', '€ 0,30', '€ 0', '€ -94,50', '€ 100', '€ 0'])
  assert.equal(formatEuro(null), '—')
})
