import { test } from 'node:test'
import assert from 'node:assert/strict'
import { groepVan, wanneerVan } from '../lib/agenda/mijn-taken'

const iso = (d: string, u: string) => new Date(`${d}T${u}:00+01:00`).toISOString()

test('een taak zonder uur toont geen uur', () => {
  const t = wanneerVan({ deadline_op: null, start_op: null, eind_op: iso('2026-12-29', '04:00'), heel_dag: true })
  assert.deepEqual(t, { wanneer: iso('2026-12-29', '04:00'), soortDatum: 'gepland', metUur: false })
})

test('een taak met uur toont wanneer je begint, een deadline altijd haar uur', () => {
  const uur = wanneerVan({ deadline_op: null, start_op: iso('2026-12-29', '10:00'), eind_op: iso('2026-12-29', '11:00'), heel_dag: false })
  assert.deepEqual(uur, { wanneer: iso('2026-12-29', '10:00'), soortDatum: 'gepland', metUur: true })
  const dl = wanneerVan({ deadline_op: iso('2026-12-30', '17:00'), start_op: null, eind_op: iso('2026-12-29', '04:00'), heel_dag: true })
  assert.deepEqual(dl, { wanneer: iso('2026-12-30', '17:00'), soortDatum: 'deadline', metUur: true })
})

test('over meerdere dagen telt de laatste dag, zonder datum staat er niets', () => {
  const lang = wanneerVan({ deadline_op: null, start_op: iso('2026-12-28', '04:00'), eind_op: iso('2026-12-30', '04:00'), heel_dag: true })
  assert.equal(lang.wanneer, iso('2026-12-30', '04:00'))
  assert.deepEqual(wanneerVan({ deadline_op: null, start_op: null, eind_op: null, heel_dag: true }), { wanneer: null, soortDatum: null, metUur: false })
})

test('een taak van 22:00 tot middernacht hoort bij die avond, niet bij de dag erna', () => {
  const avond = { deadline_op: null, start_op: iso('2026-12-29', '22:00'), eind_op: iso('2026-12-30', '00:00'), heel_dag: false }
  assert.deepEqual(wanneerVan(avond), { wanneer: iso('2026-12-29', '22:00'), soortDatum: 'gepland', metUur: true })
  const nu = new Date(iso('2026-12-29', '10:00'))
  assert.equal(groepVan(avond, '2026-12-29', nu), 'vandaag')
  assert.equal(groepVan(avond, '2026-12-30', nu), 'telaat')
  assert.equal(groepVan(avond, '2026-12-28', nu), 'week')
  // Zonder uur bewaart de databank middernacht van de dag zelf: die blijft op haar eigen dag.
  assert.equal(groepVan({ deadline_op: null, start_op: null, eind_op: iso('2026-12-30', '00:00'), heel_dag: true }, '2026-12-30', nu), 'vandaag')
  // Een deadline gaat altijd voor.
  assert.equal(groepVan({ ...avond, deadline_op: iso('2027-01-20', '17:00') }, '2026-12-30', nu), 'later')
})

test('over meerdere dagen tot middernacht: de laatste dag is die ervoor', () => {
  const t = { deadline_op: null, start_op: iso('2026-12-28', '10:00'), eind_op: iso('2026-12-31', '00:00'), heel_dag: false }
  assert.equal(new Date(wanneerVan(t).wanneer!).toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' }), '2026-12-30')
  assert.equal(groepVan(t, '2026-12-30', new Date(iso('2026-12-30', '09:00'))), 'vandaag')
  assert.equal(groepVan(t, '2026-12-31', new Date(iso('2026-12-31', '09:00'))), 'telaat')
})
