// Shoots in de agenda: afvinken en wie erbij is, zoals bij een meeting (3 dec 2026).
// Uitvoeren: npx tsx tests/agenda-shoots-afvinken.test.ts
import assert from 'node:assert/strict'
import { shootAlsItem, type ShootRij } from '../lib/agenda/model'
import { teamOpShoot, statusNaVinken, type Betrokkene } from '../lib/shoots/model'

let n = 0
const test = (naam: string, fn: () => void) => { fn(); n++; console.log(`  ✓ ${naam}`) }
console.log('\nShoots in de agenda: afvinken en wie\n')

const rij = (x: Partial<ShootRij>): ShootRij => ({ id: 's1', client_id: 'k1', titel: null, shoot_date: '2026-12-11', start_time: '09:00', end_time: '12:00', location: null, status: 'gepland', betrokkenen: [], created_by: null, updated_at: '2026-12-01T10:00:00Z', ...x })
const perEmail = new Map([['bram@nextgenmedia.be', 'p-bram'], ['chiara@nextgenmedia.be', 'p-chiara']])
const perGebruiker = new Map([['u-marco', 'p-marco']])
const b = (naam: string, email: string, rol = ''): Betrokkene => ({ id: `id-${naam}`, naam, rol, email, telefoon: '' })
const team = new Set(['bram@nextgenmedia.be', 'chiara@nextgenmedia.be', 'marco@nextgenmedia.be'])

test('afvinken = afgerond, terug open = de status van daarvoor (concept of gepland)', () => {
  assert.equal(statusNaVinken(true), 'afgerond')
  assert.equal(statusNaVinken(false), 'gepland')
  assert.equal(statusNaVinken(false, 'concept'), 'concept')
  assert.equal(statusNaVinken(false, 'gepland'), 'gepland')
  // Nooit terug naar geannuleerd of afgerond via Ongedaan maken.
  assert.equal(statusNaVinken(false, 'geannuleerd'), 'gepland')
  assert.equal(statusNaVinken(false, 'afgerond'), 'gepland')
})

test('wie erbij is: teamleden erbij en eraf, de klant en anderen blijven altijd staan', () => {
  const huidig = [b('Bram Reinquin', 'bram@nextgenmedia.be', 'Zaakvoerder'), b('Els (klant)', 'els@klant.be', 'Contact'), b('Drone Piet', '', 'Freelancer')]
  const uit = teamOpShoot(huidig, [{ naam: 'Chiara Walmagh', rol: 'Content', email: 'Chiara@nextgenmedia.be', telefoon: '' }], team)
  assert.deepEqual(uit.map((x) => x.naam), ['Els (klant)', 'Drone Piet', 'Chiara Walmagh'])
  assert.equal(uit[2].email, 'chiara@nextgenmedia.be')
  // Wie er al stond, behoudt zijn gegevens (rol, telefoon).
  const zelfde = teamOpShoot(huidig, [{ naam: 'Bram', rol: '', email: 'bram@nextgenmedia.be', telefoon: '' }], team)
  assert.deepEqual(zelfde.find((x) => x.email === 'bram@nextgenmedia.be'), huidig[0])
  assert.equal(zelfde.length, 3)
  // Niemand gekozen: enkel het team gaat eraf.
  assert.deepEqual(teamOpShoot(huidig, [], team).map((x) => x.naam), ['Els (klant)', 'Drone Piet'])
  // Twee keer dezelfde = één.
  assert.equal(teamOpShoot([], [{ naam: 'C', rol: '', email: 'chiara@nextgenmedia.be', telefoon: '' }, { naam: 'C2', rol: '', email: 'chiara@nextgenmedia.be', telefoon: '' }], team).length, 1)
})

test('in de agenda: de maker telt mee tot iemand in de agenda koos wie erbij is', () => {
  const zonderKeuze = shootAlsItem(rij({ betrokkenen: [{ email: 'chiara@nextgenmedia.be' }], created_by: 'u-marco' }), '', perEmail, perGebruiker)
  assert.deepEqual(zonderKeuze.toegewezen, ['p-chiara', 'p-marco'], 'zoals vroeger')
  const gekozen = shootAlsItem(rij({ betrokkenen: [{ email: 'chiara@nextgenmedia.be' }], created_by: 'u-marco', wie_gekozen_op: '2026-12-03T10:00:00Z' }), '', perEmail, perGebruiker)
  assert.deepEqual(gekozen.toegewezen, ['p-chiara'])
  assert.equal(gekozen.eigenaar_id, 'p-marco', 'de maker blijft de eigenaar')
})

test('afgevinkt in de agenda: wanneer en door wie', () => {
  const i = shootAlsItem(rij({ status: 'afgerond', afgerond_op: '2026-12-11T13:00:00Z', afgerond_door: 'Bram Reinquin', updated_at: '2026-12-12T08:00:00Z' }), '', perEmail, perGebruiker)
  assert.equal(i.status, 'klaar')
  assert.equal(i.afgerond_op, '2026-12-11T13:00:00Z')
  assert.equal(i.afgerond_door, 'Bram Reinquin')
  // Afgerond gezet in de Shoot planner (zonder afgerond_op): het tijdstip van de laatste wijziging.
  const planner = shootAlsItem(rij({ status: 'afgerond' }), '', perEmail, perGebruiker)
  assert.equal(planner.afgerond_op, '2026-12-01T10:00:00Z')
  assert.equal(planner.afgerond_door, null)
  // Open: geen afgerond.
  const open = shootAlsItem(rij({ afgerond_op: '2026-12-11T13:00:00Z', afgerond_door: 'Bram' }), '', perEmail, perGebruiker)
  assert.equal(open.status, 'open')
  assert.equal(open.afgerond_op, null)
  assert.equal(open.afgerond_door, null)
})

console.log(`\n${n} tests geslaagd\n`)
