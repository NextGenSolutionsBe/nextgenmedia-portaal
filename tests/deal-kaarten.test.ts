// Projecten = één overzicht (29 nov 2026): elke deal van NextGenSolutions heeft een kaart,
// die de fase van de Pipeline volgt (enkel vooruit), en het opvolglabel op de kaart.
//   npx tsx tests/deal-kaarten.test.ts
import assert from 'node:assert/strict'
import { statusVoorDealFase, nieuweStatus, nieuweKaart, kaartBijwerken, dealLabel, dealNaKaart, dealNotitie, type KaartStand, type DealVoorKaart } from '../lib/sales/deal-kaarten'
import { eersteOpenTaak, opvolgRegel, wanneerTekst } from '../lib/opdrachten-opvolgtaak'
import { kolomVan } from '../lib/opdrachten-kanban'

let n = 0
const test = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }
const NU = '2026-11-29T10:00:00.000Z'

const deal = (x: Partial<DealVoorKaart> = {}): DealVoorKaart => ({
  id: '11111111-1111-4111-8111-111111111111', bedrijf: 'Bakkerij Horten', contactpersoon: 'Jan', email: 'jan@horten.be', telefoon: null,
  titel: 'Website\nMet webshop', fase: 'afspraak', waarde_eenmalig: null, waarde_maandelijks: null, looptijd_maanden: null,
  bron: 'outbound', verantwoordelijke: 'Marco', verloren_reden: null, created_at: '2026-11-20T09:00:00Z', client_id: null, ...x,
})
const kaart = (x: Partial<KaartStand> = {}): KaartStand => ({
  id: 'k1', status: 'open', status_bron: 'handmatig', ngs_fase: null, ngs_waarde: null, bedrag_excl: null, client_id: null,
  verantwoordelijke: 'Marco', stop_reden: null, ...x,
})

test('fase van de deal → kolom op Projecten (zoals gevraagd)', () => {
  assert.equal(kolomVan(statusVoorDealFase('afspraak')), 'potentieel')
  assert.equal(kolomVan(statusVoorDealFase('voorstel')), 'offerte')
  assert.equal(kolomVan(statusVoorDealFase('opvolgen')), 'offerte')
  assert.equal(kolomVan(statusVoorDealFase('audit')), 'offerte')
  assert.equal(kolomVan(statusVoorDealFase('opvolgen_rapport')), 'offerte')
  assert.equal(kolomVan(statusVoorDealFase('won')), 'getekend')
  assert.equal(kolomVan(statusVoorDealFase('lost')), 'stopgezet')
})

test('nieuwe kaart: klant, titel, contact, bedrag, Solutions, verantwoordelijke en fase', () => {
  const r = nieuweKaart(deal({ fase: 'opvolgen', waarde_eenmalig: 950, waarde_maandelijks: 55, looptijd_maanden: 12 }), 'Marco', NU)
  assert.equal(r.klant_vrij, 'Bakkerij Horten')
  assert.equal(r.client_id, null)
  assert.equal(r.titel, 'Website')
  assert.match(String(r.omschrijving), /Met webshop/)
  assert.match(String(r.omschrijving), /Contact: Jan · jan@horten\.be/)
  assert.deepEqual(r.diensten, ['ngs'])
  assert.equal(r.merk, 'nextgensolutions')
  assert.equal(r.bedrijf, 'nextgensolutions')
  assert.equal(r.status, 'voorstel_voorgelegd')
  assert.equal(r.status_bron, 'ngs')
  assert.equal(r.bedrag_excl, 950 + 55 * 12)
  assert.equal(r.ngs_waarde, 950 + 55 * 12)
  assert.equal(r.ngs_fase, 'opvolgen')
  assert.equal(r.verantwoordelijke, 'Marco')
  assert.equal(r.bron, 'outbound')
})

test('nieuwe kaart: met klant geen vrije naam; zonder verantwoordelijke die van het domein, anders samen', () => {
  const metKlant = nieuweKaart(deal({ client_id: '22222222-2222-4222-8222-222222222222' }), 'Marco', NU)
  assert.equal(metKlant.klant_vrij, null)
  assert.equal(metKlant.client_id, '22222222-2222-4222-8222-222222222222')
  assert.equal(nieuweKaart(deal({ verantwoordelijke: null }), 'Bram', NU).verantwoordelijke, 'Bram')
  assert.equal(nieuweKaart(deal({ verantwoordelijke: null }), null, NU).verantwoordelijke, 'Gezamenlijke lead')
  assert.equal(nieuweKaart(deal({ titel: null }), 'Marco', NU).titel, 'Solutions-project')
  assert.equal(nieuweKaart(deal({ bron: 'iets raars' }), 'Marco', NU).bron, null)
})

test('nieuwe kaart Closed Lost: Verloren met de reden; Closed Won: Contract getekend', () => {
  const lost = nieuweKaart(deal({ fase: 'lost', verloren_reden: 'Te duur' }), 'Marco', NU)
  assert.equal(lost.status, 'geen_interesse')
  assert.equal(lost.stop_reden, 'Te duur')
  assert.equal(nieuweKaart(deal({ fase: 'won' }), 'Marco', NU).status, 'getekend')
})

test('enkel vooruit: wat al verder staat blijft staan', () => {
  assert.equal(nieuweStatus({ status: 'open', status_bron: 'handmatig' }, 'opvolgen'), 'voorstel_voorgelegd')
  assert.equal(nieuweStatus({ status: 'bezig', status_bron: 'handmatig' }, 'won'), null)
  assert.equal(nieuweStatus({ status: 'getekend', status_bron: 'automatisch' }, 'won'), null)
  assert.equal(nieuweStatus({ status: 'contract_verstuurd', status_bron: 'automatisch' }, 'opvolgen'), null)
  assert.equal(nieuweStatus({ status: 'interesse', status_bron: 'handmatig' }, 'voorstel'), null)
  assert.equal(nieuweStatus({ status: 'afgerond', status_bron: 'automatisch' }, 'won'), null)
})

test('Closed Lost: naar Verloren zolang er niets getekend is, nooit een getekend project', () => {
  assert.equal(nieuweStatus({ status: 'voorstel_voorgelegd', status_bron: 'ngs' }, 'lost'), 'geen_interesse')
  assert.equal(nieuweStatus({ status: 'contract_verstuurd', status_bron: 'automatisch' }, 'lost'), 'geen_interesse')
  assert.equal(nieuweStatus({ status: 'getekend', status_bron: 'automatisch' }, 'lost'), null)
  assert.equal(nieuweStatus({ status: 'bezig', status_bron: 'handmatig' }, 'lost'), null)
})

test('weer open na Closed Lost: enkel als de Pipeline de kaart op Verloren zette', () => {
  assert.equal(nieuweStatus({ status: 'geen_interesse', status_bron: 'ngs' }, 'opvolgen'), 'voorstel_voorgelegd')
  assert.equal(nieuweStatus({ status: 'geen_interesse', status_bron: 'handmatig' }, 'opvolgen'), null)
  assert.equal(nieuweStatus({ status: 'geannuleerd', status_bron: 'handmatig' }, 'won'), null)
})

test('bijwerken: de fase telt één keer, wie de kaart daarna zelf verplaatst wordt niet overschreven', () => {
  const eerst = kaartBijwerken(kaart({ status: 'open' }), deal({ fase: 'voorstel' }), NU)
  assert.equal(eerst.patch.status, 'voorstel_klaar')
  assert.equal(eerst.patch.ngs_fase, 'voorstel')
  assert.equal(eerst.naar, 'voorstel_klaar')
  // Iemand zette de kaart terug op Opvolging; de deal staat nog in Voorstel: niets.
  const daarna = kaartBijwerken(kaart({ status: 'open', ngs_fase: 'voorstel' }), deal({ fase: 'voorstel' }), NU)
  assert.deepEqual(daarna.patch, {})
  assert.equal(daarna.naar, null)
})

test('bijwerken: Audit en Opvolgen rapport blijven in Offerte gestuurd (enkel de fase op de kaart verandert)', () => {
  const b = kaartBijwerken(kaart({ status: 'voorstel_voorgelegd', ngs_fase: 'opvolgen' }), deal({ fase: 'audit' }), NU)
  assert.equal(b.patch.ngs_fase, 'audit')
  assert.equal(b.patch.status, undefined)
  assert.equal(b.naar, null)
})

test('bijwerken: het bedrag volgt de deal, een eigen bedrag op de kaart blijft', () => {
  const leeg = kaartBijwerken(kaart({ ngs_fase: 'afspraak' }), deal({ waarde_eenmalig: 1945 }), NU)
  assert.equal(leeg.patch.bedrag_excl, 1945)
  assert.equal(leeg.patch.ngs_waarde, 1945)
  const volgt = kaartBijwerken(kaart({ ngs_fase: 'afspraak', bedrag_excl: 1945, ngs_waarde: 1945 }), deal({ waarde_eenmalig: 2500 }), NU)
  assert.equal(volgt.patch.bedrag_excl, 2500)
  const eigen = kaartBijwerken(kaart({ ngs_fase: 'afspraak', bedrag_excl: 10420, ngs_waarde: null }), deal({ waarde_eenmalig: 500 }), NU)
  assert.equal(eigen.patch.bedrag_excl, undefined)
  const gelijk = kaartBijwerken(kaart({ ngs_fase: 'won', status: 'bezig', bedrag_excl: 1529, ngs_waarde: null }), deal({ fase: 'won', waarde_eenmalig: 749, waarde_maandelijks: 65, looptijd_maanden: 12 }), NU)
  assert.equal(gelijk.patch.bedrag_excl, undefined)
  assert.equal(gelijk.patch.ngs_waarde, 1529)
  const geenWaarde = kaartBijwerken(kaart({ ngs_fase: 'afspraak', bedrag_excl: 300, ngs_waarde: 300 }), deal(), NU)
  assert.equal(geenWaarde.patch.bedrag_excl, undefined)
})

test('bijwerken: klant en verantwoordelijke enkel aanvullen, nooit overschrijven', () => {
  const klant = '33333333-3333-4333-8333-333333333333'
  assert.equal(kaartBijwerken(kaart({ ngs_fase: 'won', status: 'bezig' }), deal({ fase: 'won', client_id: klant }), NU).patch.client_id, klant)
  assert.equal(kaartBijwerken(kaart({ ngs_fase: 'won', status: 'bezig', client_id: 'ander' }), deal({ fase: 'won', client_id: klant }), NU).patch.client_id, undefined)
  assert.equal(kaartBijwerken(kaart({ ngs_fase: 'afspraak', verantwoordelijke: null }), deal({ verantwoordelijke: 'Bram' }), NU).patch.verantwoordelijke, 'Bram')
  assert.equal(kaartBijwerken(kaart({ ngs_fase: 'afspraak', verantwoordelijke: 'Chiara' }), deal({ verantwoordelijke: 'Bram' }), NU).patch.verantwoordelijke, undefined)
})

test('label met de fase van de Pipeline', () => {
  assert.deepEqual(dealLabel('audit'), { fase: 'audit', label: 'Audit', kleur: 'blauw' })
  assert.equal(dealLabel('opvolgen_rapport')!.label, 'Opvolgen rapport')
  assert.equal(dealLabel('won')!.kleur, 'groen')
  assert.equal(dealLabel(null), null)
  assert.equal(dealNotitie('opvolgen', 'audit', null), 'Pipeline NextGenSolutions: Opvolgen voorstel → Audit.')
  assert.equal(dealNotitie('afspraak', 'voorstel', 'Offerte gestuurd'), 'Pipeline NextGenSolutions: Afspraak → Voorstel. Kaart naar Offerte gestuurd.')
})

test('kaart op Verloren zet een open deal op Closed Lost, niets anders', () => {
  assert.equal(dealNaKaart('geen_interesse', 'opvolgen'), 'lost')
  assert.equal(dealNaKaart('geannuleerd', 'audit'), 'lost')
  assert.equal(dealNaKaart('geen_interesse', 'won'), null)
  assert.equal(dealNaKaart('geen_interesse', 'lost'), null)
  assert.equal(dealNaKaart('bezig', 'opvolgen'), null)
})

test('opvolgtaak: de vroegste open taak, met datum en wie', () => {
  const t = eersteOpenTaak([
    { omschrijving: 'Bellen', deadline: '2026-12-03', wie: 'Bram Reinquin', af: false },
    { omschrijving: 'Opvolgen', deadline: '2026-11-30', wie: 'Marco Castermans', af: false },
    { omschrijving: 'Al gedaan', deadline: '2026-11-20', wie: 'Marco', af: true },
    { omschrijving: 'Zonder datum', deadline: null, wie: null, af: false },
  ])
  assert.deepEqual(t, { omschrijving: 'Opvolgen', deadline: '2026-11-30', wie: 'Marco', url: null })
  assert.equal(eersteOpenTaak([{ omschrijving: 'x', deadline: null, wie: null, af: true }]), null)
  assert.equal(eersteOpenTaak([{ omschrijving: '', deadline: null, wie: null, af: false }])!.omschrijving, 'Opvolgen')
})

test('opvolgregel: "Opvolgen morgen · Marco", te laat en vandaag duidelijk', () => {
  const V = '2026-11-29'
  assert.deepEqual(opvolgRegel({ omschrijving: 'Opvolgen', deadline: '2026-11-30', wie: 'Marco', url: null }, V), { tekst: 'Opvolgen morgen · Marco', telaat: false, vandaag: false })
  assert.deepEqual(opvolgRegel({ omschrijving: 'Bellen', deadline: '2026-11-29', wie: 'Bram', url: null }, V), { tekst: 'Bellen vandaag · Bram', telaat: false, vandaag: true })
  assert.deepEqual(opvolgRegel({ omschrijving: 'Opvolgen', deadline: '2026-11-27', wie: 'Marco', url: null }, V), { tekst: 'Opvolgen · 2 dagen te laat · Marco', telaat: true, vandaag: false })
  assert.equal(opvolgRegel({ omschrijving: 'Opvolgen', deadline: '2026-12-03', wie: null, url: null }, V).tekst, 'Opvolgen op do 3 dec')
  assert.equal(opvolgRegel({ omschrijving: 'Opvolgen', deadline: null, wie: 'Chiara', url: null }, V).tekst, 'Opvolgen · Chiara')
  assert.equal(wanneerTekst('2026-11-28', V).tekst, '1 dag te laat')
})

console.log(`\n${n} tests geslaagd`)
