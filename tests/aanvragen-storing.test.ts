// Aanvragen terwijl de databank hapert: wissen gaat helemaal of niet, en een taak verliest nooit de persoon die ze doet.
// Uitvoeren: npx tsx --test tests/aanvragen-storing.test.ts
import { BRAM, KLANT, LIJST, MARCO, U, wereld, wieOp, type Db, type Rij } from './hulp-taken'
import { test } from 'node:test'
import assert from 'node:assert/strict'
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
const { stapClickup, teamActie, verwijderAanvraag } = require('../lib/aanvragen/server') as typeof import('../lib/aanvragen/server')
/* eslint-enable @typescript-eslint/no-require-imports */

const STORING = 'canceling statement due to statement timeout'
const AANVRAAG = U(200), TAAK = U(201), PB = U(210), PM = U(211)

/** Een aanvraag met een briefing en een offerte in de opslag, voor de expert Bram. */
function start(rij: Rij = {}): Db & { opslag: string[] } {
  const db = wereld({
    klant_aanvragen: [{ id: AANVRAAG, client_id: KLANT, soort: 'dienst', type: 'reel', type_label: 'Reel', wat: 'Drie reels', antwoorden: {}, voorkeursdagen: [], tijdstippen: [], status: 'in_behandeling', expert_id: PB, toegewezen_id: null, offerte_pad: 'offertes/a/offerte.pdf', clickup_status: 'wacht', ag_item_id: null, clickup_task_id: null, ...rij }],
    klant_aanvraag_bestanden: [{ id: U(202), aanvraag_id: AANVRAAG, pad: 'klant/briefing.pdf', bestandsnaam: 'briefing.pdf' }],
    personeel: [{ id: PB, voornaam: 'Bram', achternaam: 'Reinquin', email: null, auth_user_id: U(11), actief: true }, { id: PM, voornaam: 'Marco', achternaam: 'Castermans', email: null, auth_user_id: U(12), actief: true }],
    ag_items: rij.ag_item_id ? [{ id: TAAK, titel: 'Aanvraag', status: 'open', lijst_id: LIJST, verwijderd_op: null, beschrijving: null }] : [],
    ag_toegewezen: rij.ag_item_id ? [{ item_id: TAAK, persoon_id: BRAM }] : [],
  }) as Db & { opslag: string[] }
  // Deze nagebootste databank kent geen ilike (de lijst "Aanvragen" opzoeken op naam).
  const van = db.from.bind(db)
  db.from = (t: string) => { const q = van(t); q.ilike = (k: string, w: string) => q.like(k, w); return q }
  db.opslag = ['klant/briefing.pdf', 'offertes/a/offerte.pdf']
  ;(db as any).storage = { from: () => ({ remove: async (paden: string[]) => { db.opslag = db.opslag.filter((p) => !paden.includes(p)); return { data: null, error: null } } }) }
  return db
}

test('verwijderen: wordt het geweigerd of is iets niet te lezen, dan staat de aanvraag er nog met al haar bestanden', async () => {
  for (const [tabel, soort] of [['klant_aanvragen', 'select'], ['klant_aanvraag_bestanden', 'select'], ['klant_aanvragen', 'delete']]) {
    const db = start()
    db.fout = (t, s) => (t === tabel && s === soort ? STORING : undefined)
    await assert.rejects(verwijderAanvraag(db as never, AANVRAAG, 'Team'), /timeout/, `${tabel}.${soort}`)
    assert.deepEqual([db.tabellen.klant_aanvragen.length, db.tabellen.klant_aanvraag_bestanden.length, db.opslag.length], [1, 1, 2], `${tabel}.${soort}`)
  }
  const db = start()
  assert.deepEqual(await verwijderAanvraag(db as never, AANVRAAG, 'Team'), { titel: 'Reel' })
  assert.deepEqual([db.tabellen.klant_aanvragen.length, db.opslag.length], [0, 0])
  assert.equal(await verwijderAanvraag(db as never, AANVRAAG, 'Team'), null)
})

test('nieuwe taak: is niet te lezen voor wie ze is, dan komt er geen taak op niemand maar "fout", en opnieuw lukt', async () => {
  for (const tabel of ['personeel', 'ag_personen']) {
    const db = start()
    db.fout = (t, s) => (t === tabel && s === 'select' ? STORING : undefined)
    const a = await stapClickup(db as never, db.tabellen.klant_aanvragen[0] as never)
    assert.deepEqual([a.clickup_status, db.tabellen.ag_items.length], ['fout', 0], tabel)
    db.fout = null
    assert.equal((await stapClickup(db as never, a)).clickup_status, 'ok')
    assert.deepEqual([db.tabellen.ag_items.length, wieOp(db, db.tabellen.ag_items[0].id)], [1, ['Bram']], tabel)
  }
})

test('toewijzen: is het teamlid even niet te lezen, dan blijft de taak staan bij wie ze stond', async () => {
  for (const tabel of ['personeel', 'ag_personen']) {
    const db = start({ ag_item_id: TAAK, toegewezen_id: PM })
    db.fout = (t, s) => (t === tabel && s === 'select' ? STORING : undefined)
    await teamActie(db as never, db.tabellen.klant_aanvragen[0] as never, { actie: 'toewijzen', personeel_id: null }, 'Team')
    assert.deepEqual([db.tabellen.klant_aanvragen[0].toegewezen_id, wieOp(db, TAAK)], [null, ['Bram']], tabel)
  }
  const db = start({ ag_item_id: TAAK })
  await teamActie(db as never, db.tabellen.klant_aanvragen[0] as never, { actie: 'toewijzen', personeel_id: PM }, 'Team')
  assert.deepEqual(db.tabellen.ag_toegewezen.map((r) => r.persoon_id), [MARCO])
})
