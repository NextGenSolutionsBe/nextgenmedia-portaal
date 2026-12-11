// Aankoopfacturen: welke stap per factuur (nakijken, klaar voor Clearfacts, zelf doen) en hoe ze verwerkt werd.
import assert from 'node:assert/strict'
import { VERWERK_STAPPEN, leesClearfacts, perStap, verwerkStap, verwerktRegel } from '../lib/aankoopfacturen/model'

const inst = leesClearfacts({ bv: { adres: 'aankoop-1044961303@carmansaccountants.clearfacts.be', aan: false } })
const basis = { entiteit: 'bv' as const, twijfel: false, lees_fout: null, leverancier_btw: 'IE6388047V', clearfacts_status: null, clearfacts_fout: null }

// ── Stap per factuur ──
assert.deepEqual(verwerkStap(basis, inst), { stap: 'versturen', reden: null }, 'BV met adres, buitenlandse leverancier: klaar voor Clearfacts')
assert.equal(verwerkStap({ ...basis, entiteit: null }, inst).stap, 'nakijken', 'zonder bedrijf: eerst nakijken')
assert.match(verwerkStap({ ...basis, entiteit: null }, inst).reden ?? '', /welk bedrijf/, 'zegt dat het bedrijf ontbreekt')
assert.equal(verwerkStap({ ...basis, twijfel: true }, inst).stap, 'nakijken', 'twijfel: eerst nakijken, ook met bedrijf en adres')
assert.equal(verwerkStap({ ...basis, twijfel: true, lees_fout: 'De pdf kon niet gelezen worden.' }, inst).reden, 'De pdf kon niet gelezen worden.', 'de reden van de lezing staat erbij')
assert.equal(verwerkStap({ ...basis, lees_fout: 'oude reden' }, inst).stap, 'versturen', 'nagekeken (twijfel weg): de oude reden houdt de factuur niet meer tegen')
assert.deepEqual(verwerkStap({ ...basis, entiteit: 'eenmanszaak' }, inst), { stap: 'zelf', reden: null }, 'eenmanszaak zonder Clearfacts-adres: zelf in Clearfacts zetten')
assert.match(verwerkStap({ ...basis, leverancier_btw: 'BE0403.170.701' }, inst).reden ?? '', /Peppol/, 'Belgische leverancier: kijk eerst of ze er al via Peppol in staat')
assert.equal(verwerkStap({ ...basis, leverancier_btw: 'BE0403.170.701' }, inst).stap, 'versturen', 'Belgische leverancier mag nog altijd met de knop')
assert.match(verwerkStap({ ...basis, clearfacts_status: 'fout', clearfacts_fout: 'time-out' }, inst).reden ?? '', /lukte niet: time-out/, 'mislukt doorsturen: zeg het')
assert.equal(verwerkStap({ ...basis, entiteit: 'bv' }, leesClearfacts(null)).stap, 'zelf', 'zonder enig adres: zelf doen')

// ── Groeperen ──
const lijst = [
  { ...basis, id: 'a' },
  { ...basis, id: 'b', entiteit: null },
  { ...basis, id: 'c', entiteit: 'eenmanszaak' as const },
  { ...basis, id: 'd' },
]
const groepen = perStap(lijst, inst)
assert.deepEqual(groepen.map((g) => g.stap), VERWERK_STAPPEN.map((s) => s.key), 'altijd de drie stappen, in vaste volgorde')
assert.deepEqual(groepen.map((g) => g.facturen.map((f) => f.id)), [['b'], ['a', 'd'], ['c']], 'elke factuur in haar stap, volgorde blijft')

// ── Hoe verwerkt ──
assert.deepEqual(
  verwerktRegel({ clearfacts_status: 'verstuurd', clearfacts_op: '2026-12-11T11:00:00Z', clearfacts_adres: 'x@y.clearfacts.be', verwerkt_op: '2026-12-11T11:00:01Z', verwerkt_door: 'Bram (doorgemaild naar Clearfacts)' }),
  { soort: 'clearfacts', wanneer: '2026-12-11T11:00:00Z', door: 'Bram' },
  'doorgemaild: wanneer en door wie, zonder het staartje',
)
assert.deepEqual(
  verwerktRegel({ clearfacts_status: null, clearfacts_op: null, clearfacts_adres: null, verwerkt_op: '2026-12-10T09:00:00Z', verwerkt_door: 'Bram' }),
  { soort: 'zelf', wanneer: '2026-12-10T09:00:00Z', door: 'Bram' },
  'zelf afgevinkt',
)
assert.equal(verwerktRegel({ clearfacts_status: 'verstuurd', clearfacts_op: null, clearfacts_adres: null, verwerkt_op: null, verwerkt_door: 'de app (doorgemaild naar Clearfacts)' }).door, 'de app', 'vanzelf doorgemaild')

console.log('aankoopfacturen-stap: alle tests geslaagd')
