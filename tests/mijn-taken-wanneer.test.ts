import { test } from 'node:test'
import assert from 'node:assert/strict'
import { wanneerVan } from '../lib/agenda/mijn-taken'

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
