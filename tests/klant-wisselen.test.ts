/**
 * Een andere klant kiezen in een formulier: wat van de eerste klant kwam, mag niet blijven staan. Anders vertrekt de
 * uitnodiging of de offerte van klant B naar het adres van klant A.
 * Draaien: npx tsx --test tests/klant-wisselen.test.ts
 */
import { nepDatabank } from './hulp-nepdatabank'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { facturenBijVorigeKlant } from '../lib/contracten/klant-volgt'
import { metKlantInMeeting, type UitKlant } from '../lib/meetings/model'

const A: UitKlant = { gast: { naam: 'Tom', email: 'tom@a.test' }, titel: 'Meeting A' }
const B: UitKlant = { gast: { naam: 'Lien', email: 'lien@b.test' }, titel: 'Meeting B' }
const leeg = { genodigden: [{ naam: '', email: '' }], titel: '' }

test('de klant kiezen vult de genodigde en de titel in, zoals altijd', () => {
  assert.deepEqual(metKlantInMeeting(leeg, null, A), { genodigden: [A.gast], titel: 'Meeting A' })
  // Staat er al iemand of een titel, dan blijft dat.
  const eigen = { genodigden: [{ naam: 'Jef', email: 'jef@z.test' }], titel: 'Kennismaking' }
  assert.deepEqual(metKlantInMeeting(eigen, null, A), eigen)
})

test('de verkeerde klant verbeteren: genodigde en titel schuiven mee', () => {
  const bijA = metKlantInMeeting(leeg, null, A)
  assert.deepEqual(metKlantInMeeting(bijA, A, B), { genodigden: [B.gast], titel: 'Meeting B' })
  // Eerst loskoppelen, dan de juiste: hetzelfde.
  const los = metKlantInMeeting(bijA, A, null)
  assert.deepEqual(los, leeg)
  assert.deepEqual(metKlantInMeeting(los, null, B), { genodigden: [B.gast], titel: 'Meeting B' })
  // De naam bijgewerkt of het adres in hoofdletters: het blijft het adres van klant A.
  assert.deepEqual(metKlantInMeeting({ genodigden: [{ naam: 'Tom J.', email: ' TOM@a.test ' }], titel: 'Meeting A' }, A, B).genodigden, [B.gast])
})

test('wat iemand zelf toevoegde of typte, blijft staan', () => {
  const jef = { naam: 'Jef', email: 'jef@z.test' }
  const nu = { genodigden: [A.gast!, jef], titel: 'Kickoff' }
  assert.deepEqual(metKlantInMeeting(nu, A, B), { genodigden: [B.gast, jef], titel: 'Kickoff' })
  assert.deepEqual(metKlantInMeeting(nu, A, null), { genodigden: [jef], titel: 'Kickoff' })
  // Stond de nieuwe klant er al bij, dan niet twee keer.
  assert.deepEqual(metKlantInMeeting({ genodigden: [A.gast!, { ...B.gast! }], titel: '' }, A, B).genodigden, [B.gast])
})

test('een klant zonder e-mailadres: niet dat van de vorige', () => {
  const zonder: UitKlant = { gast: null, titel: 'Meeting C' }
  assert.deepEqual(metKlantInMeeting(metKlantInMeeting(leeg, null, A), A, zonder), { genodigden: [{ naam: '', email: '' }], titel: 'Meeting C' })
  // Een bestaande meeting: het venster vulde zelf niets in, dus er verandert niets aan wie uitgenodigd is.
  const bestaand = { genodigden: [A.gast!], titel: 'Meeting A' }
  assert.deepEqual(metKlantInMeeting(bestaand, null, B), bestaand)
})

test('een contract krijgt een andere klant: de app zegt welke facturen nog op de vorige staan, en raakt er geen aan', async () => {
  const f = (id: string, status: string | null, client_id: string | null, contract_id = 'c1') => ({ id, status, client_id, contract_id })
  const facturen = [f('1', 'te_versturen', 'a'), f('2', null, 'a'), f('3', 'verstuurd', 'a'), f('4', 'geannuleerd', 'a'), f('5', 'te_versturen', 'b'), f('6', 'te_versturen', 'a', 'c2')]
  const reeksen = [{ id: 'r1', client_id: 'a', contract_id: 'c1', deleted_at: null }, { id: 'r2', client_id: 'a', contract_id: 'c1', deleted_at: '2026-01-01' }]
  const db = nepDatabank({ invoices: facturen.map((x) => ({ ...x })), recurring_invoices: reeksen.map((x) => ({ ...x })) })
  assert.equal(await facturenBijVorigeKlant(db as never, 'c1', 'b'), '2 facturen bij Te factureren en 1 maandreeks van dit contract staan nog op de vorige klant. Pas de klant daar zelf aan.')
  assert.equal(await facturenBijVorigeKlant(db as never, 'c2', 'b'), '1 factuur bij Te factureren van dit contract staat nog op de vorige klant. Pas de klant daar zelf aan.')
  assert.equal(await facturenBijVorigeKlant(db as never, 'c2', 'a'), null)
  const kern = (rijen: Record<string, unknown>[]) => rijen.map((r) => [r.id, r.client_id])
  assert.deepEqual([kern(db.tabellen.invoices), kern(db.tabellen.recurring_invoices)], [kern(facturen), kern(reeksen)])
  // Niet te lezen: dan zelf laten nakijken, niet doen alsof alles klopt.
  db.fout = (t: string) => (t === 'invoices' ? 'timeout' : undefined)
  assert.match(String(await facturenBijVorigeKlant(db as never, 'c1', 'b')), /Kijk in Facturen na/)
})
