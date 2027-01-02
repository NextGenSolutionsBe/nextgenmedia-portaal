// Een afspraak uit de bellijst zoekt zelf de klant bij de lead. Wie aan één bedrijf vastzit, krijgt geen
// klant van het andere bedrijf op zijn nieuwe kaart in de Pipeline, wel de naam van de lead (review 25 dec 2026).
// Uitvoeren: npx tsx --test tests/bellijst-klant-koppelen.test.ts
import { stand, type Db, type Rij } from './hulp-pipeline-nep'
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { NextRequest } from 'next/server'

/* eslint-disable @typescript-eslint/no-require-imports */
const route = require('../app/api/admin/bellijsten/route') as typeof import('../app/api/admin/bellijsten/route')
const { magKlantZien } = require('../lib/bedrijven/afscherming-server') as typeof import('../lib/bedrijven/afscherming-server')

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [EIGEN, ANDER, NIEUW] = [1, 2, 3].map(id)
const [LIJST, LEAD, MEETING] = [11, 21, 31].map(id)
const S = 'nextgensolutions', MEDIA = 'nextgenmedia'
const SITE: Record<string, string> = { [EIGEN]: 'eigen.test', [ANDER]: 'ander.test', [NIEUW]: 'nieuw.test' }

const lead = (over: Rij = {}): Rij => ({
  id: LEAD, lijst_id: LIJST, naam: 'Zaak uit de lijst', bedrijf: S, website: SITE[ANDER], client_id: null, opdracht_id: null, meeting_id: null,
  afspraak_op: null, geen_interesse_op: null, gearchiveerd_op: null, verwijderd_op: null, terugbel_taak_id: null, gebeld_aantal: 0, ...over,
})
const basis = (): Db => ({
  staff_members: [{ id: 's1', auth_user_id: 'jonathan', active: true, bedrijven: [S] }, { id: 's2', auth_user_id: 'sofie', active: true, bedrijven: [] }],
  clients: [EIGEN, ANDER, NIEUW].map((k) => ({ id: k, company_name: `Klant ${SITE[k]}`, website_url: SITE[k], ngs_diensten: [], created_by: null })),
  // Alle twee al in uitvoering: een afspraak krijgt dus altijd een nieuwe kaart.
  opdrachten: [{ id: id(91), client_id: EIGEN, bedrijf: S, merk: S, status: 'bezig' }, { id: id(92), client_id: ANDER, bedrijf: MEDIA, merk: MEDIA, status: 'bezig' }],
  contracts: [], offertes: [], invoices: [], client_services: [], ngs_deals: [], opdracht_notities: [], abm_notities: [], bel_afspraak_aanvragen: [],
  abm_lijsten: [{ id: LIJST, naam: 'Mijn lijst', bedrijf: S, verwijderd_op: null }],
  abm_bedrijven: [lead()],
  klant_meetings: [{ id: MEETING, titel: 'Kennismaking', starts_at: '2027-01-12T09:00:00Z', project_id: null, client_id: null, bedrijf: S, created_by: 'jonathan', deelnemers: [], klant_ontvangers: [] }],
})

beforeEach(() => { stand.db = basis(); stand.ik = 'jonathan'; stand.staffLeesbaar = true; stand.faal = () => false })

/** De twee wegen naar dezelfde kaart: via een andere weg afgesproken, en na het inplannen van een meeting. */
const WEGEN = [
  { naam: 'afspraak via een andere weg', body: { actie: 'afspraak_andere_weg', id: LEAD, bedrijf: S } },
  { naam: 'afspraak met een meeting', body: { actie: 'afspraak', id: LEAD, bedrijf: S, meeting_id: MEETING } },
]
/** Zet de afspraak en geeft de nieuwe kaart en de lead terug. */
async function zet(body: Rij) {
  const r = await route.POST(new NextRequest('https://app.test/api/admin/bellijsten', { method: 'POST', body: JSON.stringify(body) }))
  assert.equal(r.status, 200, JSON.stringify(await r.clone().json()))
  const kaarten = stand.db.opdrachten.filter((o) => o.id !== id(91) && o.id !== id(92))
  assert.equal(kaarten.length, 1)
  const [l] = stand.db.abm_bedrijven
  assert.ok(l.afspraak_op)
  assert.equal(l.opdracht_id, kaarten[0].id)
  return { kaart: kaarten[0], lead: l }
}

for (const w of WEGEN) {
  test(`${w.naam}: vast aan één bedrijf krijgt geen klant van het andere bedrijf op de kaart`, async () => {
    const { kaart, lead: l } = await zet(w.body)
    assert.deepEqual([kaart.client_id, kaart.klant_vrij, kaart.merk], [null, 'Zaak uit de lijst', S])
    assert.equal(l.client_id, null)
    assert.equal(await magKlantZien('jonathan', ANDER), false)
  })

  test(`${w.naam}: een klant die al op de lead stond, komt ook niet mee, maar blijft op de lead staan`, async () => {
    stand.db.abm_bedrijven = [lead({ website: null, client_id: ANDER })]
    const { kaart, lead: l } = await zet(w.body)
    assert.deepEqual([kaart.client_id, kaart.klant_vrij], [null, 'Zaak uit de lijst'])
    assert.equal(l.client_id, ANDER)
    assert.equal(await magKlantZien('jonathan', ANDER), false)
  })

  test(`${w.naam}: een eigen klant of een klant zonder bedrijf komt mee zoals altijd`, async () => {
    for (const klant of [EIGEN, NIEUW]) {
      stand.db = basis()
      stand.db.abm_bedrijven = [lead({ website: SITE[klant] })]
      const { kaart, lead: l } = await zet(w.body)
      assert.deepEqual([kaart.client_id, kaart.klant_vrij, l.client_id], [klant, null, klant])
    }
  })

  test(`${w.naam}: wie bij beide bedrijven hoort en een zaakvoerder krijgen elke klant mee`, async () => {
    for (const ik of ['sofie', 'baas']) {
      stand.db = basis(); stand.ik = ik
      const { kaart, lead: l } = await zet(w.body)
      assert.deepEqual([kaart.client_id, kaart.klant_vrij, l.client_id], [ANDER, null, ANDER])
    }
  })
}

test('een klant die op de meeting staat, komt ook niet mee op de kaart', async () => {
  stand.db.abm_bedrijven = [lead({ website: null })]
  stand.db.klant_meetings[0].client_id = ANDER
  const { kaart, lead: l } = await zet(WEGEN[1].body)
  assert.deepEqual([kaart.client_id, kaart.klant_vrij, l.client_id], [null, 'Zaak uit de lijst', null])
  assert.equal(await magKlantZien('jonathan', ANDER), false)
})
