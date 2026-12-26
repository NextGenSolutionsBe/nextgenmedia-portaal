// Dubbele kaarten in de Pipeline (23 dec 2026).
// Uitvoeren: npx tsx tests/opdrachten-dubbel.test.ts
import assert from 'node:assert/strict'
import {
  dienstenVoorDubbel, dubbelePerKaart, dubbelMelding, dubbelVoorNieuweKaart, isDubbelPaar, kaartVoorDocument,
  kiesBlijvende, samenvoegPatch, waaromNietSamen, zelfdeKlant, type DubbelKaart, type SamenKaart,
} from '../lib/opdrachten-dubbel'

let n = 0
const test = (naam: string, fn: () => void) => { fn(); n++; console.log(`  ✓ ${naam}`) }
console.log('\nPipeline — dubbele kaarten\n')

const k = (id: string, x: Partial<DubbelKaart>): DubbelKaart => ({ id, client_id: 'bartels', klant_naam: 'Metaalwerken Bartels', status: 'open', merk: 'nextgenmedia', diensten: [], titel: '', ...x })

// Zoals op 23 dec 2026: het contract maakte een kaart, en iemand maakte er met de hand nog een.
const contractKaart = k('contract', { titel: 'Social media & meta ads contract 2027', status: 'getekend', diensten: ['advertising', 'social_media'], contract_id: 'c-2027', contract_bedrijf: 'nextgenmedia', created_at: '2026-11-27T10:00:00Z' })
const handKaart = k('hand', { titel: 'Metaalwerken Bartels smm 2027', status: 'open', created_at: '2026-12-05T10:00:00Z' })
const lopend2026 = k('2026', { titel: 'Social Media Samenwerkingsovereenkomst Juli - December', status: 'bezig', diensten: ['social_media'], contract_id: 'c-2026' })

test('"smm" in de titel = sociale media', () => {
  assert.deepEqual(dienstenVoorDubbel(handKaart), ['social_media'])
})

test('Contractkaart en kaart met de hand voor dezelfde dienst = dubbel; een kaart in uitvoering niet', () => {
  assert.equal(isDubbelPaar(contractKaart, handKaart), true)
  assert.equal(isDubbelPaar(lopend2026, handKaart), false, 'social media 2026 loopt nog: 2027 is een nieuwe kaart')
  const m = dubbelePerKaart([contractKaart, handKaart, lopend2026])
  assert.deepEqual(m.get('hand'), ['contract'])
  assert.deepEqual(m.get('contract'), ['hand'])
  assert.equal(m.has('2026'), false)
})

test('Twee kaarten met elk een eigen contract zijn twee projecten', () => {
  const a = k('a', { titel: 'Bestickering camionette', status: 'contract_verstuurd', diensten: ['grafisch'], contract_id: 'c1' })
  const b = k('b', { titel: 'Etalage sticker winkel', status: 'contract_verstuurd', diensten: ['grafisch'], contract_id: 'c2' })
  assert.equal(isDubbelPaar(a, b), false)
})

test('Andere dienst, ander bedrijf of andere klant = niet dubbel', () => {
  const web = k('web', { titel: 'Website', diensten: ['webdesign'] })
  const soc = k('soc', { titel: 'Socials', diensten: ['social_media'] })
  assert.equal(isDubbelPaar(web, soc), false)
  const ngs = k('ngs', { titel: 'Automatisaties', merk: 'nextgensolutions', diensten: ['ngs'] })
  assert.equal(isDubbelPaar(handKaart, ngs), false)
  const ander = k('ander', { client_id: 'iemand', klant_naam: 'Bakkerij Peeters', titel: 'smm 2027' })
  assert.equal(isDubbelPaar(handKaart, ander), false)
})

test('Bij NextGenSolutions telt elke kaart als dezelfde dienst', () => {
  const a = k('a', { merk: 'nextgensolutions', titel: 'Bespreking NextGenSolutions' })
  const b = k('b', { merk: 'nextgensolutions', titel: 'Email/offerte flow', diensten: ['ngs'], status: 'voorstel_voorgelegd' })
  assert.equal(isDubbelPaar(a, b), true)
})

test('Het bedrijf van het contract gaat voor op een verkeerd bedrijf op de kaart', () => {
  const c = k('c', { client_id: 'yes', klant_naam: 'YES!talents', merk: 'nextgensolutions', diensten: ['ngs'], titel: 'Sociale media management 2027', status: 'contract_verstuurd', contract_id: 'c', contract_bedrijf: 'nextgenmedia' })
  const h = k('h', { client_id: 'yes', klant_naam: 'YES!talents', titel: 'Yes! Contract smm 2027' })
  assert.equal(isDubbelPaar(c, h), true)
})

test('Een prospect zonder dossier met dezelfde naam als de klant = dezelfde klant', () => {
  assert.equal(zelfdeKlant({ client_id: null, klant_vrij: 'Metaalwerken Bartels BV' }, { client_id: 'bartels', klant_naam: 'Metaalwerken Bartels' }), true)
  assert.equal(zelfdeKlant({ client_id: 'x', klant_naam: 'Bartels' }, { client_id: 'y', klant_naam: 'Bartels' }), false, 'twee dossiers = twee klanten')
})

test('Met de hand: dezelfde dienst of geen dienst bij een lopende kaart wordt geweigerd, een andere dienst mag', () => {
  const nieuw = { client_id: 'bartels', klant_naam: 'Metaalwerken Bartels', titel: 'Social media 2027', merk: 'nextgenmedia', diensten: ['social_media'] }
  assert.deepEqual(dubbelVoorNieuweKaart(nieuw, [contractKaart, lopend2026]).map((x) => x.id), ['contract'])
  assert.match(dubbelMelding(nieuw, contractKaart), /al een kaart voor sociale media: "Social media & meta ads contract 2027" \(Contract getekend\)/)
  const web = { ...nieuw, titel: 'Nieuwe website', diensten: ['webdesign'] }
  assert.deepEqual(dubbelVoorNieuweKaart(web, [contractKaart, lopend2026]), [])
  const zonder = { ...nieuw, titel: 'Opvolging', diensten: [] }
  assert.equal(dubbelVoorNieuweKaart(zonder, [contractKaart]).length, 1)
  assert.match(dubbelMelding(zonder, contractKaart), /Kies een andere dienst/)
  assert.deepEqual(dubbelVoorNieuweKaart(nieuw, [lopend2026]), [], 'enkel een kaart in uitvoering: vernieuwen mag')
})

test('Een contract komt op de kaart met de hand (ook als Kaart aanmaken gekozen werd)', () => {
  const contract = { client_id: 'bartels', klant_naam: 'Metaalwerken Bartels', bedrijf: 'nextgenmedia', diensten: ['social_media', 'advertising'] }
  assert.equal(kaartVoorDocument(contract, [handKaart, lopend2026], 'contract'), 'hand')
  const web = k('web', { titel: 'Website', diensten: ['webdesign'], created_at: '2026-12-10T10:00:00Z' })
  assert.equal(kaartVoorDocument(contract, [web], 'contract'), null, 'andere dienst: een nieuwe kaart')
  assert.equal(kaartVoorDocument(contract, [web, handKaart], 'contract'), 'hand')
  const ngs = k('ngs', { merk: 'nextgensolutions', diensten: ['ngs'] })
  assert.equal(kaartVoorDocument(contract, [ngs], 'contract'), null, 'een Media-contract nooit op een Solutions-kaart')
  assert.equal(kaartVoorDocument(contract, [contractKaart], 'contract'), null, 'een kaart met een contract krijgt geen tweede')
  const zonderDienst = { ...contract, diensten: [] }
  assert.equal(kaartVoorDocument(zonderDienst, [web], 'contract'), 'web', 'contract zonder herkenbare dienst: de lopende kaart')
  const precies = k('precies', { titel: 'Socials', diensten: ['social_media'], created_at: '2026-11-01T10:00:00Z' })
  assert.equal(kaartVoorDocument(contract, [handKaart, precies], 'contract'), 'precies', 'een kaart met precies die dienst gaat voor')
})

test('Een offerte enkel op een kaart in Afspraak of Voorstel gestuurd', () => {
  const offerte = { client_id: 'bartels', klant_naam: 'Metaalwerken Bartels', bedrijf: 'nextgenmedia', diensten: ['social_media'] }
  assert.equal(kaartVoorDocument(offerte, [handKaart], 'offerte'), 'hand')
  const aanvaard = k('aanvaard', { status: 'interesse', diensten: ['social_media'] })
  assert.equal(kaartVoorDocument(offerte, [aanvaard], 'offerte'), null)
})

test('Samenvoegen: de kaart met het contract blijft en neemt over wat bij haar leeg is', () => {
  const blijvend: SamenKaart = { ...contractKaart, bedrag_excl: null, verantwoordelijke: 'Bram', datum: '2026-11-27' }
  const weg: SamenKaart = { ...handKaart, bedrag_excl: 20148, omschrijving: 'Vernieuwing 2027', verantwoordelijke: 'Marco', datum: '2026-11-20', voorstel_door: 'Jonathan', voorstel_deadline: '2026-12-10' }
  assert.equal(waaromNietSamen(blijvend, weg), null)
  const { blijft, weg: w } = kiesBlijvende(weg, blijvend)
  assert.equal(blijft.id, 'contract')
  const p = samenvoegPatch(blijft, w)
  assert.equal(p.bedrag_excl, 20148)
  assert.equal(p.omschrijving, 'Vernieuwing 2027')
  assert.equal(p.verantwoordelijke, undefined, 'de verantwoordelijke van de blijvende kaart blijft')
  assert.equal(p.datum, '2026-11-20')
  assert.equal(p.voorstel_door, 'Jonathan')
  assert.equal(p.status, undefined, 'een kaart met contract volgt haar contract')
})

test('Samenvoegen zonder contract: de fase die het verst staat, de diensten samen, het bedrijf van het contract', () => {
  const a: SamenKaart = k('a', { status: 'open', diensten: ['social_media'], created_at: '2026-10-01T00:00:00Z' })
  const b: SamenKaart = k('b', { status: 'interesse', diensten: ['advertising'], created_at: '2026-11-01T00:00:00Z' })
  const { blijft, weg } = kiesBlijvende(a, b)
  assert.equal(blijft.id, 'b')
  const p = samenvoegPatch(blijft, weg)
  assert.deepEqual(p.diensten, ['advertising', 'social_media'])
  assert.equal(p.status, undefined)
  const p2 = samenvoegPatch(a, b)
  assert.equal(p2.status, 'interesse')
  const yes: SamenKaart = k('y', { merk: 'nextgensolutions', contract_id: 'c', contract_bedrijf: 'nextgenmedia', status: 'contract_verstuurd' })
  assert.equal(samenvoegPatch(yes, k('z', {})).merk, 'nextgenmedia')
})

test('YES!talents: de kaart met het Media-contract wordt helemaal Media, de dienst van Solutions gaat eraf', () => {
  const yes: SamenKaart = k('y', { titel: 'Yes! Talents - Sociale media management 2027', merk: 'nextgensolutions', bedrijf: 'nextgensolutions', diensten: ['ngs'], contract_id: 'c', contract_bedrijf: 'nextgenmedia', status: 'contract_verstuurd' })
  const p = samenvoegPatch(yes, k('z', { titel: 'Yes! Contract smm 2027' }))
  assert.equal(p.merk, 'nextgenmedia')
  assert.equal(p.bedrijf, 'nextgenmedia')
  assert.deepEqual(p.diensten, ['social_media'])
  // Een Media-kaart met een eigen dienst houdt die dienst.
  const media: SamenKaart = k('m', { merk: 'nextgenmedia', bedrijf: 'nextgenmedia', diensten: ['webdesign'], contract_id: 'c', contract_bedrijf: 'nextgenmedia', status: 'getekend' })
  assert.deepEqual(samenvoegPatch(media, k('z', {})), {})
})

test('Niet samen: twee contracten, andere klant, ander bedrijf', () => {
  assert.match(String(waaromNietSamen(contractKaart, lopend2026)), /eigen contract/)
  assert.match(String(waaromNietSamen(handKaart, k('x', { client_id: 'ander', klant_naam: 'Ander' }))), /andere klant/)
  assert.match(String(waaromNietSamen(handKaart, k('x', { merk: 'nextgensolutions' }))), /ander bedrijf/)
})

console.log(`\n${n} tests geslaagd\n`)
