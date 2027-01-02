import assert from 'node:assert/strict'
import { klantFout, klantOntbreekt, leesPipelineKeuze, ontbreektTekst } from '../lib/opdrachten-keuze'

// Pipeline bij elk contract en voorstel (21 dec 2026).
assert.deepEqual(leesPipelineKeuze('nieuw', null), { soort: 'nieuw' })
assert.deepEqual(leesPipelineKeuze('bestaand', '3f2b6c1e-0000-4000-8000-000000000001'), { soort: 'bestaand', opdrachtId: '3f2b6c1e-0000-4000-8000-000000000001' })
assert.equal(leesPipelineKeuze('bestaand', 'kapot'), null, 'bestaand zonder geldige kaart = geen keuze')
assert.equal(leesPipelineKeuze(null, null), null, 'niets meegegeven = de oude werking')
assert.equal(leesPipelineKeuze('iets', null), null)

const volledig = { naam: 'Bakkerij Peeters BV', btw: 'BE0403170701', straat: 'Markt 1', postcode: '3500', gemeente: 'Hasselt' }
assert.deepEqual(klantOntbreekt(volledig), [])
assert.deepEqual(klantOntbreekt(null), ['klant'])
assert.deepEqual(klantOntbreekt({ ...volledig, btw: null }), ['btw-nummer'])
assert.deepEqual(klantOntbreekt({ ...volledig, btw: 'BE0123456780' }), ['geldig btw-nummer'])
assert.deepEqual(klantOntbreekt({ ...volledig, postcode: ' ' }), ['adres'])
assert.deepEqual(klantOntbreekt({ naam: '', btw: '', straat: null, postcode: null, gemeente: null }), ['bedrijfsnaam', 'btw-nummer', 'adres'])
assert.equal(ontbreektTekst(['btw-nummer', 'adres']), 'btw-nummer en adres')
assert.equal(ontbreektTekst(['bedrijfsnaam', 'btw-nummer', 'adres']), 'bedrijfsnaam, btw-nummer en adres')
assert.equal(klantFout([]), null)
assert.match(klantFout(['klant'])!, /Kies de klant/)
assert.match(klantFout(['adres'])!, /Vul eerst adres van de klant aan/)
console.log('opdrachten-keuze: ok')
