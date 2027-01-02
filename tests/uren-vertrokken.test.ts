/**
 * Het maanditem met uren als de factuur al bij de klant is, of als iemand ze met de hand aanpaste:
 * wat al per mail of via Peppol vertrok verandert niet meer, en eigen regels, titel en btw blijven staan.
 * Draaien: npx tsx --test tests/uren-vertrokken.test.ts
 */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { metKolommen, roep, type Db } from './hulp-factuurroutes'
import { test } from 'node:test'
import assert from 'node:assert/strict'
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { syncUrenFacturen, laadTijd, wijzigUren, haalUrenWeg } = require('../lib/uitvoering/tijd-server') as typeof import('../lib/uitvoering/tijd-server')

const KAART = '11111111-1111-4111-8111-111111111111'
const U1 = 'bbbbbbbb-0000-4000-8000-000000000001', U2 = 'bbbbbbbb-0000-4000-8000-000000000002'
const maandNu = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' }).slice(0, 7)
const TOEN = '2026-01-05T10:00:00.000000+00:00'
const ik = { userId: 'u', email: null, naam: 'Jan Voorbeeld', zaakvoerder: true }
const uur = (id: string, minuten = 60): Rij => ({
  id, kaart_id: KAART, datum: `${maandNu}-01`, minuten, factuur_id: null, factureerbaar: true, bron: 'hand', user_id: 'u', wie_naam: 'Jan Voorbeeld', start_op: null, eind_op: null, verwijderd_op: null, created_at: `${maandNu}-01T10:00:00Z`,
})

/** Een project aan 100 per uur met één gewerkt uur; de app zette het maanditem zelf klaar. */
async function metItem() {
  const db = metKolommen(nepDatabank({
    uitvoering_kaarten: [{ id: KAART, titel: 'Software', klant_naam: 'Voorbeeld', bedrijf: 'nextgensolutions', client_id: 'k1', contract_id: 'c1', opdracht_id: null, wie: [], facturatie_soort: 'uren', uurtarief: 100, projectwaarde: null }],
    contracts: [{ id: 'c1', client_id: 'k1' }], clients: [{ id: 'k1' }],
    project_uren: [uur(U1)], invoices: [], project_facturen: [], invoice_lines: [], factuur_links: [], factuur_peppol: [],
  }))
  await sync(db)
  rust(db)
  db.schrijf = []
  return db
}
const sync = (db: Db) => syncUrenFacturen(db as never, KAART, 'Test')
const eerste = (db: Db) => db.tabellen.invoices[0]
const regels = (db: Db, id: string) => db.tabellen.invoice_lines.filter((l) => l.invoice_id === id)
const op = (db: Db, id: string) => db.tabellen.project_uren.find((u) => u.id === id)!.factuur_id
/** De laatste wijziging is een tijd geleden: de ronde moet niet op een collega wachten. */
const rust = (db: Db) => { for (const f of db.tabellen.invoices) f.updated_at = TOEN }

// ── Al bij de klant ──────────────────────────────────────────────────────────

for (const [tabel, status] of [['factuur_links', 'verstuurd'], ['factuur_links', 'bezig'], ['factuur_links', 'onzeker'], ['factuur_peppol', 'verstuurd'], ['factuur_peppol', 'bezig']] as const) {
  test(`al vertrokken (${tabel}, ${status}): die factuur blijft, een uur erbij gaat naar het volgende item`, async () => {
    const db = await metItem()
    const f = eerste(db), toen = { ...f }, lijnen = regels(db, f.id).map((l) => ({ ...l }))
    db.tabellen[tabel].push({ id: 'v1', invoice_id: f.id, item_id: `inv:${f.id}`, nummer: '2027-0020', status })
    db.tabellen.project_uren.push(uur(U2))
    await sync(db)
    assert.deepEqual(eerste(db), toen)
    assert.deepEqual(regels(db, f.id), lijnen)
    assert.equal(op(db, U1), f.id)
    const volgend = db.tabellen.invoices.find((x) => x.id !== f.id)!
    assert.equal(volgend.amount_excl, 100, 'enkel het nieuwe uur')
    assert.equal(op(db, U2), volgend.id)
    rust(db); db.schrijf = []
    await sync(db)
    assert.deepEqual(db.schrijf, [], 'daarna verandert er niets meer')
  })
}

test('een mislukte mail of verzending telt niet: het item volgt de uren gewoon', async () => {
  const db = await metItem()
  const f = eerste(db)
  db.tabellen.factuur_links.push({ id: 'v1', invoice_id: f.id, status: 'mislukt' }, { id: 'v2', invoice_id: 'andere-factuur', status: 'verstuurd' })
  db.tabellen.factuur_peppol.push({ id: 'v1', invoice_id: f.id, status: 'mislukt' })
  db.tabellen.project_uren.push(uur(U2))
  await sync(db)
  assert.equal(eerste(db).amount_excl, 200)
  assert.equal(op(db, U2), f.id)
  assert.equal(db.tabellen.invoices.length, 1)
})

for (const tabel of ['factuur_links', 'factuur_peppol']) {
  test(`lukt het lezen van ${tabel} niet, dan wordt er niets geschreven`, async () => {
    const db = await metItem()
    db.tabellen.project_uren.push(uur(U2))
    db.fout = (t, s) => (t === tabel && s === 'select' ? 'even niet bereikbaar' : undefined)
    await assert.rejects(sync(db), /even niet bereikbaar/)
    assert.deepEqual(db.schrijf, [])
    assert.equal(eerste(db).amount_excl, 100)
  })
}

test('uren op een factuur die al vertrok liggen vast, ook als hun factuur in een andere zit', async () => {
  const db = await metItem()
  const f = eerste(db)
  await wijzigUren(db as never, U1, { duur: '2u' }, ik)
  assert.equal(eerste(db).amount_excl, 200, 'nog niet verstuurd: aanpassen mag en de factuur volgt')
  rust(db)
  const dicht = async () => {
    await assert.rejects(wijzigUren(db as never, U1, { duur: '3u' }, ik), /liggen vast/)
    await assert.rejects(haalUrenWeg(db as never, U1, ik), /liggen vast/)
    assert.equal(db.tabellen.project_uren[0].minuten, 120)
    assert.equal((await laadTijd(db as never, KAART, ik)).uren[0].opFactuur, 'verstuurd')
  }
  db.tabellen.factuur_links.push({ id: 'v1', invoice_id: f.id, status: 'verstuurd' })
  await dicht()
  // Samengevoegd: wat telt is de factuur waar ze in zit.
  Object.assign(f, { status: 'geannuleerd', gebundeld_in: 'hoofd' })
  db.tabellen.invoices.push({ id: 'hoofd', status: 'te_versturen', cancelled_at: null, gebundeld_in: null, amount_excl: 500, updated_at: TOEN })
  db.tabellen.factuur_links[0].invoice_id = 'hoofd'
  await dicht()
  await wijzigUren(db as never, U1, { notitie: 'Knop hersteld' }, ik)
  assert.equal(db.tabellen.project_uren[0].notitie, 'Knop hersteld', 'een notitie mag altijd')
})

// ── Met de hand aangepast ────────────────────────────────────────────────────

/** "Factuur bewerken": laden zoals het venster, en bewaren. */
const laden = async (db: Db, id: string) => (await roep(db, '/[id]', 'GET', { id })).body as { factuur: Rij; regels: Rij[] }
const bewaar = (db: Db, id: string, body: unknown) => roep(db, '/[id]', 'PATCH', { id, body })

test('eigen regels met hetzelfde totaal blijven staan, ook als er daarna uren bijkomen', async () => {
  const db = await metItem()
  const f = eerste(db)
  const { regels: geladen } = await laden(db, f.id)
  const eigen = [{ ...geladen[0], id: null, artikel: 'Ontwikkeling chatbot, fase 1', omschrijving: 'Ontwikkeling chatbot, fase 1' }]
  assert.equal((await bewaar(db, f.id, { description: 'Ontwikkeling chatbot', regels: eigen, samengevoegde_regels: [] })).status, 200)
  rust(db)
  await sync(db)
  assert.deepEqual(regels(db, f.id).map((l) => l.artikel), ['Ontwikkeling chatbot, fase 1'])
  db.tabellen.project_uren.push(uur(U2))
  await sync(db)
  assert.deepEqual(regels(db, f.id).map((l) => l.artikel), ['Ontwikkeling chatbot, fase 1'])
  assert.deepEqual([eerste(db).description, eerste(db).amount_excl], ['Ontwikkeling chatbot', 100])
  const volgend = db.tabellen.invoices.find((x) => x.id !== f.id)!
  assert.deepEqual([op(db, U1), op(db, U2), volgend.amount_excl], [f.id, volgend.id, 100])
})

test('bewaren zonder iets aan de regels te veranderen: het item blijft de uren volgen', async () => {
  const db = await metItem()
  const f = eerste(db)
  const d = await laden(db, f.id)
  assert.equal((await bewaar(db, f.id, { description: d.factuur.description, note: 'even nagekeken', regels: d.regels, samengevoegde_regels: [] })).status, 200)
  rust(db)
  db.tabellen.project_uren.push(uur(U2))
  await sync(db)
  assert.deepEqual([db.tabellen.invoices.length, eerste(db).amount_excl, eerste(db).note], [1, 200, 'even nagekeken'])
})

test('kwamen er uren bij terwijl een venster open stond, dan bewaart het niets en blijven die uren op de factuur', async () => {
  const db = await metItem()
  const f = eerste(db)
  const d = await laden(db, f.id)
  db.tabellen.project_uren.push(uur(U2))
  await sync(db)
  const toen = structuredClone(db.tabellen)
  assert.equal((await bewaar(db, f.id, { description: 'Ontwikkeling chatbot', regels: d.regels, samengevoegde_regels: [], geladen_regels: [...d.regels, ...d.regels] })).status, 409)
  assert.deepEqual(db.tabellen, toen)
  assert.deepEqual([eerste(db).amount_excl, op(db, U1), op(db, U2)], [200, f.id, f.id])
  // Opnieuw geopend gaat het wel, en het item blijft de uren volgen.
  const nu = await laden(db, f.id)
  assert.equal((await bewaar(db, f.id, { description: nu.factuur.description, regels: nu.regels, samengevoegde_regels: [], geladen_regels: [...nu.regels, ...nu.regels] })).status, 200)
  rust(db)
  db.tabellen.project_uren.push({ ...uur(U2), id: 'bbbbbbbb-0000-4000-8000-000000000003' })
  await sync(db)
  assert.deepEqual([db.tabellen.invoices.length, eerste(db).amount_excl], [1, 300])
})

test('enkel de titel aangepast: de titel blijft, bedrag en regels volgen de uren', async () => {
  const db = await metItem()
  const f = eerste(db)
  const d = await laden(db, f.id)
  await bewaar(db, f.id, { description: 'Ontwikkeling chatbot', regels: d.regels })
  rust(db)
  db.tabellen.project_uren.push(uur(U2))
  await sync(db)
  assert.deepEqual([eerste(db).description, eerste(db).amount_excl, regels(db, f.id).map((l) => l.aantal)], ['Ontwikkeling chatbot', 200, [2]])
})

test('de eigen titel van de app volgt een nieuwe naam van het project', async () => {
  const db = await metItem()
  const oud = eerste(db).description as string
  assert.match(oud, /^Voorbeeld \(Software\): uren /)
  db.tabellen.uitvoering_kaarten[0].titel = 'Chatbot'
  db.tabellen.project_uren.push(uur(U2))
  await sync(db)
  assert.equal(eerste(db).description, oud.replace('Software', 'Chatbot'))
  assert.match(regels(db, eerste(db).id)[0].omschrijving, /^Voorbeeld \(Chatbot\): /)
})

test('btw op 0% gezet: ook met een uur erbij blijft het 0%, op de factuur en op de regels', async () => {
  for (const kop of [{}, { vat_pct: 21 }]) {
    const db = await metItem()
    const f = eerste(db)
    const d = await laden(db, f.id)
    // Zoals het venster (enkel de regels) en zoals de uitgebreide editor (het tarief van de kop gaat apart mee).
    await bewaar(db, f.id, { ...kop, regels: d.regels.map((r) => ({ ...r, btw_pct: 0 })) })
    assert.deepEqual([eerste(db).amount_excl, eerste(db).amount_incl], [100, 100])
    rust(db)
    db.tabellen.project_uren.push(uur(U2, 30))
    await sync(db)
    assert.deepEqual([eerste(db).amount_excl, eerste(db).amount_incl, regels(db, f.id).map((l) => l.btw_pct)], [150, 150, [0]])
    assert.equal(db.tabellen.invoices.length, 1)
  }
})

test('kilometers op het item: zolang ze erop staan blijft de app eraf, daarna volgt het weer de uren', async () => {
  const db = await metItem()
  const f = eerste(db)
  const km = { id: null, artikel: 'Kilometervergoeding', omschrijving: 'Verplaatsing', aantal: 100, eenheid: 'km', prijs_excl: 0.43, btw_pct: 21, is_extra: true, classificatie: 'doorgerekende_kost' }
  await bewaar(db, f.id, { regels: [...(await laden(db, f.id)).regels, km], km_ritten: null })
  rust(db)
  await sync(db)
  assert.deepEqual([eerste(db).amount_excl, regels(db, f.id).length], [143, 2])
  await bewaar(db, f.id, { regels: (await laden(db, f.id)).regels.filter((r) => r.eenheid !== 'km'), km_ritten: null })
  rust(db)
  db.tabellen.project_uren.push(uur(U2))
  await sync(db)
  assert.deepEqual([db.tabellen.invoices.length, eerste(db).amount_excl], [1, 200])
})

test('kan de app de regels van het item niet lezen, dan bewaart ze niets', async () => {
  const db = await metItem()
  const f = eerste(db), toen = { ...f }
  const d = await laden(db, f.id)
  db.fout = (t, s) => (t === 'invoice_lines' && s === 'select' ? 'even niet bereikbaar' : undefined)
  assert.equal((await bewaar(db, f.id, { description: 'Anders', regels: d.regels.map((r) => ({ ...r, artikel: 'Anders' })) })).status, 400)
  db.fout = null
  assert.deepEqual(eerste(db), toen)
  assert.deepEqual(db.schrijf, [])
})

test('een gewone factuur aanpassen raakt de maanditems met uren niet', async () => {
  const db = await metItem()
  const id = 'cccccccc-0000-4000-8000-000000000001'
  db.tabellen.invoices.push({ id, status: 'te_versturen', amount_excl: 100, amount_incl: 121, vat_pct: 21, voorstel_sleutel: null, client_id: 'k1', contract_id: null, invoice_date: '2026-12-31', updated_at: TOEN })
  db.tabellen.invoice_lines.push({ id: 'g1', invoice_id: id, volgnr: 1, artikel: 'Ontwerp', omschrijving: 'Ontwerp', aantal: 1, eenheid: 'stuk', prijs_excl: 100, btw_pct: 21 })
  const koppeling = JSON.stringify(db.tabellen.project_facturen)
  assert.equal((await bewaar(db, id, { regels: [{ artikel: 'Ander ontwerp', aantal: 2, prijs_excl: 50 }] })).status, 200)
  assert.equal(JSON.stringify(db.tabellen.project_facturen), koppeling)
  assert.ok(!db.schrijf.some((s) => s.startsWith('project_facturen')))
})

// ── Regels aangepast in Kosten en winst, op het contract of in de omzetrapportage ──

const U3 = 'bbbbbbbb-0000-4000-8000-000000000003', CONTRACT = 'dddddddd-0000-4000-8000-000000000001'

/** Het maanditem met twee regels (twee collega's op dezelfde dag), aan een contract. */
async function metTweeRegels() {
  const db = await metItem()
  db.tabellen.contracts[0].id = db.tabellen.uitvoering_kaarten[0].contract_id = eerste(db).contract_id = CONTRACT
  db.tabellen.project_uren.push({ ...uur(U2), wie_naam: 'Piet Voorbeeld' })
  await sync(db)
  assert.deepEqual([regels(db, eerste(db).id).length, eerste(db).amount_excl], [2, 200])
  rust(db)
  db.schrijf = []
  return db
}
/** Een lijn zoals het venster Kosten en winst ze opstuurt. */
const form = (l: Rij, anders: Rij = {}) => ({ line_id: l.id, omschrijving: l.omschrijving, aantal: String(l.aantal), prijs_excl: String(l.prijs_excl), btw_pct: String(l.btw_pct), classificatie: l.classificatie, opmerking: l.opmerking ?? '', kostprijs_excl: '', leverancier: '', ...anders })
const kosten = (db: Db, body: Rij) => roep(db, '/kosten', 'POST', { body: { invoice_id: eerste(db).id, ...body } })

const AANPASSINGEN: [string, (db: Db, l: Rij) => ReturnType<typeof roep>][] = [
  ['Kosten en winst, lijn toevoegen', (db, l) => kosten(db, { action: 'lijn_toevoegen', ...form(l, { line_id: undefined, omschrijving: 'Licentie', prijs_excl: '40', classificatie: 'doorgerekende_kost' }) })],
  ['Kosten en winst, lijn wijzigen', (db, l) => kosten(db, { action: 'lijn_wijzigen', ...form(l, { aantal: '2', prijs_excl: '50', classificatie: 'gemengd', opmerking: 'nagekeken' }) })],
  ['Kosten en winst, lijn verwijderen', (db, l) => kosten(db, { action: 'lijn_verwijderen', line_id: l.id })],
  ['contract, extra kost', (db, l) => roep(db, '/../contracts/[id]/facturatie', 'POST', { id: CONTRACT, body: { action: 'regel', line_id: l.id, is_extra: true } })],
  ['omzetrapportage, dienst', (db, l) => roep(db, '/../revenue/analyse', 'POST', { body: { actie: 'dienst', sleutel: `inv:${l.id}`, dienst: 'webdesign' } })],
]

for (const [wat, doe] of AANPASSINGEN) {
  test(`${wat}: de regels blijven zoals ze zijn, een uur erbij gaat naar het volgende item`, async () => {
    const db = await metTweeRegels()
    const f = eerste(db), voor = JSON.stringify(regels(db, f.id))
    const r = await doe(db, regels(db, f.id)[0])
    assert.equal(r.status, 200, JSON.stringify(r.body))
    rust(db)
    const toen = { ...f }, zoals = regels(db, f.id).map((l) => ({ ...l }))
    assert.notEqual(JSON.stringify(zoals), voor)
    await sync(db)
    assert.deepEqual([eerste(db), regels(db, f.id)], [toen, zoals], 'zonder nieuwe uren')
    db.tabellen.project_uren.push(uur(U3))
    await sync(db)
    assert.deepEqual([eerste(db), regels(db, f.id)], [toen, zoals], 'met een uur erbij')
    const volgend = db.tabellen.invoices.find((x) => x.id !== f.id)!
    assert.deepEqual([op(db, U1), op(db, U2), op(db, U3), volgend.amount_excl], [f.id, f.id, volgend.id, 100])
  })

  test(`${wat}: weet de app niet dat de regels zelf aangepast zijn, dan verandert er niets`, async () => {
    const db = await metTweeRegels()
    const f = eerste(db), toen = { ...f }, zoals = regels(db, f.id).map((l) => ({ ...l }))
    db.fout = (t, s) => (t === 'project_facturen' && s === 'update' ? 'even niet bereikbaar' : undefined)
    assert.equal((await doe(db, regels(db, f.id)[0])).status, 400)
    db.fout = null
    assert.deepEqual([eerste(db), regels(db, f.id)], [toen, zoals])
    assert.deepEqual(db.schrijf, [])
  })
}

test('een lijn openen en bewaren zonder iets te veranderen: het item blijft de uren volgen', async () => {
  const db = await metTweeRegels()
  const f = eerste(db)
  assert.equal((await kosten(db, { action: 'lijn_wijzigen', ...form(regels(db, f.id)[0]) })).status, 200)
  rust(db)
  db.tabellen.project_uren.push(uur(U3))
  await sync(db)
  assert.deepEqual([db.tabellen.invoices.length, eerste(db).amount_excl], [1, 300])
})

test('een regel naar een ander contract van de klant: die keuze blijft ook als er uren bijkomen', async () => {
  const db = await metTweeRegels()
  const ander = 'dddddddd-0000-4000-8000-000000000002'
  db.tabellen.contracts.push({ id: ander, client_id: 'k1' })
  const f = eerste(db), l = regels(db, f.id)[0]
  assert.equal((await roep(db, '/../contracts/[id]/facturatie', 'POST', { id: CONTRACT, body: { action: 'regel', line_id: l.id, contract_id: ander } })).status, 200)
  rust(db)
  db.tabellen.project_uren.push(uur(U3))
  await sync(db)
  assert.deepEqual(regels(db, f.id).map((x) => x.contract_id ?? null), [ander, null])
})
