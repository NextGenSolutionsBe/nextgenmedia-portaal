/**
 * De Excel-knop op een scherm: de route hoort bij de modules die ze tonen, anders houdt de
 * middleware elke medewerker tegen. De exports van alle gegevens blijven dicht.
 * Draaien: npx tsx --test tests/excel-export-recht.test.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { modulesForApiPath, ADMIN_MODULES } from '../lib/staff'

test('de Excel van een scherm mag met een module die de knop toont', () => {
  const m = modulesForApiPath('/api/admin/export/xlsx') ?? []
  for (const k of ['formulieren', 'invoices', 'sales', 'finance', 'kantoor']) assert.ok(m.includes(k), k)
  for (const k of m) assert.ok(ADMIN_MODULES.some((x) => x.key === k), `${k} bestaat`)
  assert.ok(!m.includes('info'))
})

test('alles en Financiën exporteren blijft voor de hoofdbeheerders', () => {
  assert.equal(modulesForApiPath('/api/admin/export/alles'), null)
  assert.equal(modulesForApiPath('/api/admin/export/financien'), null)
})
