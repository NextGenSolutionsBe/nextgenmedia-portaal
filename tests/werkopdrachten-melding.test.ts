// Een werkopdracht aanpassen: de medewerker leest enkel wat echt veranderde. De databank geeft een tijdstip en de opmaak van de
// briefing anders terug dan de app ze schreef (+00:00, andere volgorde): dat is geen wijziging.
// Uitvoeren: npx tsx --test tests/werkopdrachten-melding.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank } from './hulp-nepdatabank'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'

const meldingen: string[] = []
const M = Module as any, vorige = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (req === '@/lib/personeel/server') return { meld: async (_a: unknown, m: { tekst: string }) => { meldingen.push(m.tekst) } }
  return vorige.call(this, req, ...rest)
}
const { wijzig } = require('../lib/werkopdrachten/server') as typeof import('../lib/werkopdrachten/server')
const { controleerWerkopdracht } = require('../lib/werkopdrachten/model') as typeof import('../lib/werkopdrachten/model')
const { REF } = require('../lib/opvolging-label') as typeof import('../lib/opvolging-label')

const ID = '11111111-1111-4111-8111-111111111111', MENS = '22222222-2222-4222-8222-222222222222'
/** Zoals jsonb het teruggeeft: sleutels op lengte en dan alfabetisch. */
const BRIEFING = { type: 'doc', content: [{ type: 'paragraph', content: [{ text: 'Maak een logo.', type: 'text', marks: [{ type: 'bold' }] }] }] }
const na = async (invoer: Record<string, unknown>) => {
  meldingen.length = 0
  const db = nepDatabank({
    werkopdrachten: [{ id: ID, titel: 'Huisstijl', status: 'bezig', versie: 1, briefing: '**Maak een logo.**', briefing_json: BRIEFING, deadline_op: '2026-12-22T16:00:00+00:00', prioriteit: 'normaal', links: [], verwijderd_op: null }],
    werkopdracht_mensen: [{ id: 'm1', werkopdracht_id: ID, personeel_id: MENS, status: 'geaccepteerd' }], werkopdracht_events: [], personeel: [{ id: MENS, voornaam: 'Jan' }],
  })
  await wijzig(db as never, ID, invoer, { naam: 'Team', userId: 'u1', soort: 'team' } as never)
  return { tijdlijn: db.tabellen.werkopdracht_events.map((e) => e.tekst), meldingen: [...meldingen] }
}

test('enkel de interne notitie, de prioriteit of een link: geen melding en niets in de tijdlijn', async () => {
  for (const invoer of [{ interne_notitie: 'enkel voor ons' }, { prioriteit: 'hoog' }, { links: [{ titel: 'x', url: 'https://voorbeeld.test/a' }] }, { deadline_op: '2026-12-22T17:00:00+01:00' }]) {
    assert.deepEqual(await na(invoer), { tijdlijn: [], meldingen: [] }, JSON.stringify(invoer))
  }
})

test('een andere deadline of briefing: dat, en enkel dat, staat in de melding', async () => {
  assert.deepEqual(await na({ deadline_op: '2026-12-23T16:00:00Z' }), { tijdlijn: ['Aangepast: de deadline.'], meldingen: ['We pasten de deadline aan.'] })
  const anders = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Maak twee logo’s.' }] }] }
  assert.deepEqual(await na({ briefing_json: anders }), { tijdlijn: ['Aangepast: de briefing.'], meldingen: ['We pasten de briefing aan.'] })
  // Enkel de opmaak (vet weg) is ook een wijziging van de briefing.
  assert.deepEqual((await na({ briefing_json: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Maak een logo.' }] }] } })).tijdlijn, ['Aangepast: de briefing.'])
})

test('een deadline net na middernacht op de startdag ligt niet voor de start', () => {
  assert.equal(controleerWerkopdracht({ titel: 'Huisstijl', start_op: '2026-12-22', deadline_op: '2026-12-21T23:30:00Z' }).ok, true)
  assert.equal(controleerWerkopdracht({ titel: 'Huisstijl', start_op: '2026-12-22', deadline_op: '2026-12-21T22:30:00Z' }).ok, false)
})

test('een taak bij de maandelijkse klantcall hangt aan die maand', () => {
  for (const goed of [`contracten:${ID}`, `klantcall:${ID}:2026-12`]) assert.ok(REF.test(goed), goed)
  for (const fout of [`klantcall:${ID}:`, `klantcall:${ID}:2026-12-01`, 'klantcall:x:2026-12', `${ID}:2026-12`]) assert.ok(!REF.test(fout), fout)
})
