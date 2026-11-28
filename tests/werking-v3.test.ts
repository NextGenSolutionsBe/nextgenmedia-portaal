/**
 * Werking versie 3 (28 nov 2026): regels per fase.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { uitslag, grootteVan, beslisWijze, startStatus, statusLabel, OVERLEG_AGENDA } from '../lib/ritme/model'
import { leesWerking, DOMEINEN, eigenaarVanDomein } from '../lib/werking/instellingen'

test('fase 1: een grote beslissing met twee keer voor en één keer tegen is niet aangenomen', () => {
  assert.equal(uitslag([{ stem: 'voor' }, { stem: 'voor' }, { stem: 'tegen' }]), 'niet_aangenomen')
  assert.equal(uitslag([{ stem: 'voor' }, { stem: 'voor' }, { stem: 'voor' }]), 'aangenomen')
  assert.equal(uitslag([{ stem: 'voor' }, { stem: 'voor' }]), 'open')
  assert.equal(statusLabel('verworpen'), 'Niet aangenomen')
  assert.equal(statusLabel('niet_aangenomen'), 'Niet aangenomen')
})

test('fase 1: groot = boven de drempel, meerdere domeinen of zelf aangeduid', () => {
  assert.equal(grootteVan({ domein: 'media', bedrag: 500 }, 1000), 'klein')
  assert.equal(grootteVan({ domein: 'media', bedrag: 1000 }, 1000), 'klein', 'tot en met de drempel is klein')
  assert.equal(grootteVan({ domein: 'media', bedrag: 1000.01 }, 1000), 'groot')
  assert.equal(grootteVan({ domein: 'meerdere' }, 1000), 'groot')
  assert.equal(grootteVan({ domein: null }, 1000), 'groot')
  assert.equal(grootteVan({ domein: 'solutions', groot: true }, 1000), 'groot')
  assert.equal(beslisWijze('klein', 'Bram'), 'verantwoordelijke')
  assert.equal(beslisWijze('groot', 'Bram'), 'samen')
  assert.equal(startStatus('verantwoordelijke', true), 'aangenomen')
  assert.equal(startStatus('verantwoordelijke', false), 'open')
  assert.equal(startStatus('samen', true), 'open')
})

test('fase 1: domeinen met verantwoordelijke, Marketing erbij, drempel als instelling', () => {
  const w = leesWerking(null)
  assert.deepEqual(DOMEINEN.map((d) => d.key), ['solutions', 'media', 'financien_legal', 'marketing', 'interne_werking'])
  assert.equal(eigenaarVanDomein(w, 'media'), 'Bram')
  assert.equal(eigenaarVanDomein(w, 'marketing'), 'Chiara')
  assert.equal(eigenaarVanDomein(w, 'solutions'), 'Marco')
  assert.equal(w.beslissen.groot_vanaf, 1000)
  assert.equal(w.beslissen.groot_vanaf_bevestigd, false)
  assert.equal(leesWerking({ beslissen: { groot_vanaf: 2500, groot_vanaf_bevestigd: true } }).beslissen.groot_vanaf, 2500)
})

test('fase 1: weekoverleg eerst beloftes, KPI\'s en beslissingen; de rest optioneel', () => {
  assert.deepEqual(OVERLEG_AGENDA.filter((a) => !a.optioneel).map((a) => a.key), ['beloftes', 'scorecard', 'beslissingen'])
  assert.ok(OVERLEG_AGENDA.filter((a) => a.optioneel).length >= 4)
})
