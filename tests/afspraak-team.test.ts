// Interne meeting, lijst en wie van ons erbij is bij afspraken en shoots (3 dec 2026).
// Uitvoeren: npx tsx tests/afspraak-team.test.ts
import assert from 'node:assert/strict'
import { deelnemersMetTeam, teamOpAfspraak, zonderTeam, type TeamLid } from '../lib/agenda/afspraak-team'
import { shootAlsItem, kleurVan, type ShootRij } from '../lib/agenda/model'

let n = 0
const test = (naam: string, fn: () => void) => { fn(); n++; console.log(`  ✓ ${naam}`) }
console.log('\nAfspraken en shoots: lijst en wie van ons\n')

const team: TeamLid[] = [
  { id: 'p-bram', naam: 'Bram Peeters', email: 'bram@voorbeeld.be' },
  { id: 'p-marco', naam: 'Marco Janssens', email: 'Marco@Voorbeeld.be' },
  { id: 'p-stagiair', naam: 'Stagiair', email: null },
]

test('wie van ons al op de afspraak staat: als deelnemer of als organisator', () => {
  assert.deepEqual(teamOpAfspraak(team, [{ email: 'marco@voorbeeld.be' }, { email: 'klant@bedrijf.be' }], null), ['p-marco'])
  assert.deepEqual(teamOpAfspraak(team, [], 'BRAM@voorbeeld.be'), ['p-bram'])
  assert.deepEqual(teamOpAfspraak(team, [], null), [])
})

test('het vrije veld houdt enkel wie geen teamlid is', () => {
  const rijen = [{ naam: 'Marco', email: 'marco@voorbeeld.be' }, { naam: 'Boekhouder', email: 'boek@kantoor.be' }]
  assert.deepEqual(zonderTeam(rijen, team), [{ naam: 'Boekhouder', email: 'boek@kantoor.be' }])
})

test('deelnemers = vrij + gekozen teamleden, zonder organisator, genodigden of dubbels', () => {
  const uit = deelnemersMetTeam(
    [{ naam: 'Boekhouder', email: 'boek@kantoor.be' }, { naam: 'Dubbel', email: 'BOEK@kantoor.be' }],
    team, ['p-bram', 'p-marco', 'p-stagiair'], 'bram@voorbeeld.be', [{ email: 'klant@bedrijf.be' }],
  )
  assert.deepEqual(uit, [{ naam: 'Boekhouder', email: 'boek@kantoor.be' }, { naam: 'Marco Janssens', email: 'Marco@Voorbeeld.be' }])
  // Een teamlid dat al genodigde is, krijgt de uitnodiging al: niet nog eens als deelnemer.
  assert.deepEqual(deelnemersMetTeam([], team, ['p-marco'], null, [{ email: 'marco@voorbeeld.be' }]), [])
  // Niemand gekozen en niets vrij: geen deelnemers (de organisator staat er altijd op).
  assert.deepEqual(deelnemersMetTeam([], team, [], 'bram@voorbeeld.be'), [])
})

const shoot: ShootRij = {
  id: 's1', client_id: 'k1', titel: 'Shoot Bakkerij', shoot_date: '2026-12-10', start_time: '09:00', end_time: '12:00', location: null,
  status: 'gepland', betrokkenen: [{ email: 'bram@voorbeeld.be' }], created_by: null, updated_at: '2026-12-03T10:00:00Z',
}

test('een shoot met een lijst staat in die lijst en krijgt de kleur ervan', () => {
  const zonder = shootAlsItem(shoot, 'Bakkerij', new Map([['bram@voorbeeld.be', 'p-bram']]), new Map())
  assert.equal(zonder.lijst_id, null)
  const met = shootAlsItem({ ...shoot, ag_lijst_id: 'l1' }, 'Bakkerij', new Map([['bram@voorbeeld.be', 'p-bram']]), new Map())
  assert.equal(met.lijst_id, 'l1')
  assert.deepEqual(met.toegewezen, ['p-bram'])
  const ctx = {
    lijsten: { l1: { id: 'l1', space_id: 'sp', map_id: 'm1', naam: 'Contentkalender', kleur: null, client_id: null, prive: false, volgorde: 0, clickup_id: null } },
    mappen: { m1: { id: 'm1', space_id: 'sp', parent_id: null, naam: 'Bakkerij', kleur: '#123456', client_id: null, prive: false, volgorde: 0, clickup_id: null } },
    klantKleuren: {}, labels: {},
  }
  assert.equal(kleurVan(met, ctx as never, 'map'), '#123456')
})

console.log(`\n${n} tests geslaagd\n`)
