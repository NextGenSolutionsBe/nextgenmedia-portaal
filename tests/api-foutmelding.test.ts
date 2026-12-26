// Wat de browser te lezen krijgt als er iets misgaat: onze eigen meldingen wel, techniek nooit (security review, 25 dec 2026).
// Uitvoeren: npx tsx --test tests/api-foutmelding.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'

const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const oudLaden = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) { if (req === 'server-only') return {}; return oudLaden.call(this, req, parent, isMain) }
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { safeMessage } = require('../lib/api-error') as typeof import('../lib/api-error')
const log = console.error
const stil = <T>(f: () => T) => { console.error = () => undefined; try { return f() } finally { console.error = log } }
const van = (f: () => unknown) => { try { f() } catch (e) { return stil(() => safeMessage(e)) } throw new Error('had moeten mislukken') }

test('een melding die wij zelf schreven blijft zoals ze is', () => {
  assert.equal(stil(() => safeMessage(new Error('Titel is verplicht'))), 'Titel is verplicht')
  assert.equal(stil(() => safeMessage('Kies een klant.')), 'Kies een klant.')
})

test('een fout van de code zelf wordt een neutrale zin', () => {
  const leeg = JSON.parse('null'), getal = JSON.parse('{"naam": 12}')
  for (const f of [() => leeg.naam, () => getal.naam.trim(), () => { const { id } = leeg; return id }, () => 'a' in getal.naam, () => JSON.parse('{'), () => new Date('x').toISOString(), () => new URL('x'), () => 'x'.repeat(-1)]) {
    assert.match(van(f), /^Er ging iets mis\./, String(f))
  }
})

test('details uit de databank blijven op de server', () => {
  for (const m of ['duplicate key value violates unique constraint "x"', 'relation "clients" does not exist', 'invalid input syntax for type uuid: "a"', 'PGRST116']) assert.match(stil(() => safeMessage(new Error(m))), /^Er ging iets mis\./)
})

test('de fout van supabase-js is een gewoon object: nooit "[object Object]" of de Engelse databanktekst', () => {
  for (const e of [{ message: 'Timed out acquiring connection from connection pool.', code: 'PGRST003' }, { message: 'Titel is verplicht' }, {}, []]) assert.match(stil(() => safeMessage(e)), /^Er ging iets mis\./)
  for (const m of ['Timed out acquiring connection from connection pool.', 'canceling statement due to statement timeout', 'JSON object requested, multiple (or no) rows returned', 'numeric field overflow', 'value too long for type character varying(200)', 'deadlock detected',
    'Database connection error. Retrying the connection.', 'remaining connection slots are reserved for roles with the SUPERUSER attribute'])
    assert.match(stil(() => safeMessage(new Error(m))), /^Er ging iets mis\./, m)
  assert.match(stil(() => safeMessage(null)), /^Er ging iets mis\./)
})
