// De klantfiche en de klantapp terwijl de databank hapert: uren staan nooit bij een andere klant, een keuze wordt nooit
// over een leeg scherm heen bewaard en "teruggezet" is ook echt teruggezet. Uitvoeren: npx tsx --test tests/klantfiche-storing.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank } from './hulp-nepdatabank'
import Module from 'module'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const KLANT = ID(1), ANDER = ID(2), KAART = ID(3), PIPE = ID(4), CONTRACT = ID(5), STOP = ID(6)
const STORING = 'canceling statement due to statement timeout'

let bank: any, geboekt: string[] = []
const M = Module as any, vorige = M._load
const NEP: Record<string, any> = {
  '@/lib/supabase/server': { createAdminSupabaseClient: () => bank },
  '@/lib/agenda/app-taken-server': {},
  '@/lib/portal-auth': { requirePortalPermission: async () => ({ ok: true, session: { clientId: KLANT, userId: 'u', name: 'An', email: null } }), sessionCan: () => true, logPortalAction: async () => undefined },
  '@/lib/rate-limit': { rateLimit: async () => ({ allowed: true }) },
  '@/lib/meetings/klantboeking-server': {
    BoekingFout: class extends Error {}, controleerTeamlidKeuze: async () => undefined, klantappMeetings: async () => [], klantappMeeting: async () => null, klantappWeergave: (m: unknown) => m, meetingTeam: async () => [],
    boekKlantmeeting: async (_a: unknown, b: { bedrijf: string }) => { geboekt.push(b.bedrijf); return { id: 'm1', herhaald: false, startsAt: '2027-01-12T10:00:00Z', bevestigingVerstuurd: true } },
  },
}
M._load = function (req: string, parent: unknown, isMain: boolean) {
  return req in NEP ? NEP[req] : vorige.call(this, req, parent, isMain)
}
const { NextRequest } = require('next/server') as typeof import('next/server')
const { ngsDienstenVan, urenProjectenVan } = require('../lib/klanten/solutions-server') as typeof import('../lib/klanten/solutions-server')
const { geefGunst, gunsten, stopKlant, stopTerugzetten } = require('../lib/klanten/v3-server') as typeof import('../lib/klanten/v3-server')
const { stopperVan } = require('../lib/klanten/v3') as typeof import('../lib/klanten/v3')
const { leesWerking } = require('../lib/werking/instellingen') as typeof import('../lib/werking/instellingen')
const meetings = require('../app/api/portal/meetings/route') as typeof import('../app/api/portal/meetings/route')

const zet = (tabellen: Record<string, any[]>, mis?: string, tekst = STORING) => { bank = nepDatabank(tabellen); if (mis) bank.fout = (t: string, s: string) => (`${t}.${s}` === mis ? tekst : undefined) }
beforeEach(() => { geboekt = []; console.error = () => {} })

test('uren van een klant: is de Pipeline of het contract niet te lezen, dan een fout en nooit de uren van een ander', async () => {
  // Een onderaanneming: het project is van KLANT, het contract staat op naam van ANDER.
  const start = () => ({
    uitvoering_kaarten: [{ id: KAART, titel: 'App', klant_naam: null, client_id: null, opdracht_id: PIPE, contract_id: CONTRACT, uurtarief: 95, bedrijf: 'nextgensolutions', facturatie_soort: 'uren' }],
    opdrachten: [{ id: PIPE, client_id: KLANT, contract_id: CONTRACT }], contracts: [{ id: CONTRACT, client_id: ANDER }],
  })
  zet(start())
  assert.deepEqual([(await urenProjectenVan(bank, KLANT)).length, (await urenProjectenVan(bank, ANDER)).length], [1, 0])
  zet(start(), 'opdrachten.select')
  await assert.rejects(urenProjectenVan(bank, ANDER), /timeout/)
  zet(start(), 'uitvoering_kaarten.select')
  await assert.rejects(urenProjectenVan(bank, KLANT), /timeout/)
  const zonder = start(); zonder.opdrachten[0].client_id = null as any
  zet(zonder, 'contracts.select')
  await assert.rejects(urenProjectenVan(bank, ANDER), /timeout/)
})

test('AI software of opleiding: niet te lezen is geen leeg vinkje, een kolom die nog niet bestaat wel', async () => {
  const start = () => ({ clients: [{ id: KLANT, ngs_diensten: ['opleiding'] }] })
  zet(start())
  assert.deepEqual(await ngsDienstenVan(bank, KLANT), ['opleiding'])
  zet(start(), 'clients.select')
  await assert.rejects(ngsDienstenVan(bank, KLANT), /timeout/)
  zet(start(), 'clients.select', 'column clients.ngs_diensten does not exist')
  assert.deepEqual(await ngsDienstenVan(bank, KLANT), [])
})

const werking = { key: 'werking', value: { klanten: { stoppen_solutions: 'Sofie', gunsten_per_kwartaal: 1 } } }
test('klant stoppen: is niet te lezen wie dat mag, dan mag niemand het, en terugzetten zegt pas "ok" als het zo is', async () => {
  const wieAnders = stopperVan(leesWerking(null), 'nextgensolutions')
  const ik = (naam: string) => ({ naam, email: null, magNaam: naam })
  const stop = { tak: 'nextgensolutions', soort: 'gestopt', reden: 'Contract loopt af' }
  assert.notEqual(wieAnders, 'Sofie')
  zet({ app_settings: [werking], klant_stops: [] })
  await assert.rejects(stopKlant(bank, KLANT, stop, ik(wieAnders)), /Enkel Sofie/)
  zet({ app_settings: [werking], klant_stops: [] }, 'app_settings.select')
  await assert.rejects(stopKlant(bank, KLANT, stop, ik(wieAnders)), /timeout/)
  assert.equal(bank.tabellen.klant_stops.length, 0)

  zet({ app_settings: [werking], klant_stops: [{ id: STOP, client_id: KLANT, bedrijf: 'nextgensolutions', teruggezet_op: null }] }, 'klant_stops.update')
  await assert.rejects(stopTerugzetten(bank, KLANT, STOP, ik('Sofie')), /timeout/)
  bank.fout = null
  await stopTerugzetten(bank, KLANT, STOP, ik('Sofie'))
  assert.ok(bank.tabellen.klant_stops[0].teruggezet_op)
})

test('gunst geven: zijn de vorige gunsten of het maximum niet te lezen, dan wordt er niets genoteerd', async () => {
  const start = () => ({ app_settings: [werking], klant_gunsten: [{ id: ID(7), client_id: KLANT, wat: 'Extra reel', normaal_bedrag: 150, op: new Date().toISOString(), door: 'Team' }] })
  const gunst = { wat: 'Nog een reel', normaal_bedrag: 150 }
  zet(start())
  await assert.rejects(geefGunst(bank, KLANT, gunst, 'Team'), /kreeg dit kwartaal al een gunst/)
  for (const mis of ['klant_gunsten.select', 'app_settings.select']) {
    const t = start(); if (mis === 'app_settings.select') t.klant_gunsten = []
    zet(t, mis)
    await assert.rejects(geefGunst(bank, KLANT, gunst, 'Team'), /timeout/, mis)
    assert.equal(bank.tabellen.klant_gunsten.length, t.klant_gunsten.length, mis)
  }
  zet(start(), 'klant_gunsten.select', 'relation "klant_gunsten" does not exist')
  assert.deepEqual(await gunsten(bank, KLANT), [])
})

test('klantapp, meeting boeken: is de bedrijfsnaam niet te lezen, dan wordt er niets geboekt onder een andere naam', async () => {
  const boek = () => meetings.POST(new NextRequest('http://app.test/api/portal/meetings', { method: 'POST', body: JSON.stringify({ onderwerp: 'Kennismaken' }) }))
  const start = () => ({ clients: [{ id: KLANT, company_name: 'Bakkerij Voorbeeld', contact_name: 'An' }] })
  zet(start(), 'clients.select')
  assert.equal((await boek()).status, 500)
  assert.deepEqual(geboekt, [])
  // De lijst van meetings blijft gewoon staan.
  assert.equal((await meetings.GET()).status, 200)
  zet(start())
  assert.equal((await boek()).status, 200)
  assert.deepEqual(geboekt, ['Bakkerij Voorbeeld'])
})
