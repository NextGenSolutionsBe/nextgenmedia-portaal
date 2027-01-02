// Algemene contracten: aan een klant hangen, filteren op klant en verplaatsen naar een map (6 dec 2026).
// Uitvoeren: npx tsx tests/algemene-contracten-klant.test.ts
import assert from 'node:assert/strict'
import {
  controleerVelden, filter, klantVoorPartij, klantenInGebruik, naamSleutelAc, redenNietVerplaatsen,
  type AlgemeenContract, type Map,
} from '../lib/algemene-contracten/model'

let n = 0
const t = (naam: string, f: () => void) => { f(); n++; console.log(`ok ${n} - ${naam}`) }

const K1 = '11111111-1111-4111-8111-111111111111'
const K2 = '22222222-2222-4222-8222-222222222222'
const M1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const basis: AlgemeenContract = {
  id: 'c', map_id: null, titel: 'Contract', tegenpartij: null, tegenpartij_email: null, labels: [], notitie: null, begin_datum: null, eind_datum: null,
  bestand_naam: null, bestand_grootte: null, ons_nodig: false, ondertekenaar: null, ons_zone: null, ons_getekend_op: null, ons_getekend_door: null,
  partij_nodig: false, partij_zone: null, partij_getekend_op: null, partij_naam: null, partij_geopend_op: null, laatst_verstuurd_op: null,
  gearchiveerd_op: null, created_at: '2026-12-01T10:00:00Z', created_by: null, versie: 1, client_id: null,
}
const c = (x: Partial<AlgemeenContract>): AlgemeenContract => ({ ...basis, ...x })
const mappen: Map[] = [{ id: M1, naam: 'Klanten', volgorde: 1, parent_id: null }]

t('client_id: geldig, leeg of fout', () => {
  const a = controleerVelden({ titel: 'X', client_id: K1 })
  assert.ok('velden' in a && a.velden.client_id === K1)
  const b = controleerVelden({ client_id: '' }, true)
  assert.ok('velden' in b && b.velden.client_id === null)
  assert.ok('fout' in controleerVelden({ client_id: 'geen-uuid' }, true))
  // Niet meegestuurd = niet aanraken (ook bij een nieuw contract niets invullen).
  const d = controleerVelden({ titel: 'X' })
  assert.ok('velden' in d && !('client_id' in d.velden))
  const e = controleerVelden({ titel: 'Y' }, true)
  assert.ok('velden' in e && !('client_id' in e.velden))
})

t('filter op klant en zonder klant; zoeken vindt de klantnaam', () => {
  const lijst = [c({ id: 'a', client_id: K1 }), c({ id: 'b', client_id: K2 }), c({ id: 'z' })]
  assert.deepEqual(filter(lijst, { klant: K1 }, '2026-12-06').map((x) => x.id), ['a'])
  assert.deepEqual(filter(lijst, { klant: 'zonder' }, '2026-12-06').map((x) => x.id), ['z'])
  assert.deepEqual(filter(lijst, {}, '2026-12-06').map((x) => x.id), ['a', 'b', 'z'])
  const naam = (id: string | null | undefined) => (id === K2 ? 'Gemeente Voorbeeld' : null)
  assert.deepEqual(filter(lijst, { zoek: 'voorbeeld' }, '2026-12-06', undefined, naam).map((x) => x.id), ['b'])
})

t('klanten in gebruik: met hoe vaak, alfabetisch, archief apart', () => {
  const lijst = [c({ client_id: K1 }), c({ client_id: K1 }), c({ client_id: K2 }), c({ client_id: K2, gearchiveerd_op: '2026-12-02T00:00:00Z' })]
  const namen = [{ id: K1, naam: 'Zeta' }, { id: K2, naam: 'Alfa' }]
  assert.deepEqual(klantenInGebruik(lijst, namen), [{ id: K2, naam: 'Alfa', aantal: 1 }, { id: K1, naam: 'Zeta', aantal: 2 }])
  assert.deepEqual(klantenInGebruik(lijst, namen, true), [{ id: K2, naam: 'Alfa', aantal: 1 }])
})

t('klant voor de andere partij: enkel bij precies één naam, zonder rechtsvorm', () => {
  const klanten = [{ id: K1, company_name: 'Voorbeeld Motors BV' }, { id: K2, company_name: 'Gemeente Voorbeeld' }]
  assert.equal(klantVoorPartij('Voorbeeld Motors', klanten), K1)
  assert.equal(klantVoorPartij('voorbeeld motors bv.', klanten), K1)
  assert.equal(klantVoorPartij('Fonds Test vzw', klanten), null)
  assert.equal(klantVoorPartij('', klanten), null)
  // Twee klanten met dezelfde naam: geen voorstel (nooit gokken), tenzij één gearchiveerd is.
  assert.equal(klantVoorPartij('Peeters', [{ id: K1, company_name: 'Peeters BV' }, { id: K2, company_name: 'Peeters NV' }]), null)
  assert.equal(klantVoorPartij('Peeters', [{ id: K1, company_name: 'Peeters BV', archived_at: '2026-01-01' }, { id: K2, company_name: 'Peeters NV' }]), K2)
  assert.equal(naamSleutelAc('Één & Twee, BVBA'), 'een twee')
})

t('verplaatsen naar een map: bestaand, niet dezelfde, niet uit het archief', () => {
  assert.equal(redenNietVerplaatsen(c({}), M1, mappen), null)
  assert.equal(redenNietVerplaatsen(c({ map_id: M1 }), null, mappen), null)
  assert.match(redenNietVerplaatsen(c({ map_id: M1 }), M1, mappen) ?? '', /al in die map/)
  assert.match(redenNietVerplaatsen(c({}), 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', mappen) ?? '', /bestaat niet/)
  assert.match(redenNietVerplaatsen(c({ gearchiveerd_op: '2026-12-01T00:00:00Z' }), M1, mappen) ?? '', /gearchiveerd/)
})

console.log(`\n${n} tests geslaagd`)
