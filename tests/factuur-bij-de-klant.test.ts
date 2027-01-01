/**
 * Wat de klant al kreeg (per mail of via Peppol), verandert of verdwijnt nooit ongemerkt, ook niet zolang niemand het
 * als gefactureerd markeerde. En wat een collega net deed, wordt nooit overschreven.
 * Draaien: npx tsx --test tests/factuur-bij-de-klant.test.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { metKolommen, roep, type Db } from './hulp-factuurroutes'
import { test } from 'node:test'
import assert from 'node:assert/strict'
const { alVertrokken } = require('../lib/facturen/nummer-vertrokken') as typeof import('../lib/facturen/nummer-vertrokken')
const { maakWorkflowFactuur } = require('../lib/ngs/facturatie-server') as typeof import('../lib/ngs/facturatie-server')

const F = '11111111-1111-4111-8111-111111111111', R = '22222222-2222-4222-8222-222222222222', K = '33333333-3333-4333-8333-333333333333', K2 = '44444444-4444-4444-8444-444444444444', H = '77777777-7777-4777-8777-777777777777'
const NR = '2027-0020', TOEN = '2026-12-20T14:00:00.000000+00:00', JAN = `rec:${R}:2027-01`
const lijn = (id: string, d: Rij = {}): Rij => ({ id, invoice_id: F, recurring_id: null, volgnr: 1, artikel: 'Video', omschrijving: 'Video', aantal: 1, eenheid: 'stuk', prijs_excl: 100, btw_pct: 21, korting_pct: 0, korting_eur: 0, is_extra: false, classificatie: 'dienst', opmerking: null, ...d })
const mail = (item_id: string, d: Rij = {}): Rij => ({ id: `m-${item_id}`, item_id, invoice_id: item_id.startsWith('inv:') ? item_id.slice(4) : null, nummer: NR, status: 'verstuurd', created_at: TOEN, ...d })
const maandRij = (d: Rij = {}): Rij => ({ id: 'jan', recurring_id: R, month: '2027-01', status: 'te_versturen', invoice_id: null, verwijderd_op: null, billing_date: null, amount_excl: null, vat_pct: null, extern_factuurnummer: null, sent_at: null, cancelled_at: null, ...d })
const factuur = (id: string, d: Rij = {}): Rij => ({ id, client_id: K, contract_id: null, bedrijf: 'nextgenmedia', status: 'te_versturen', description: 'Video', amount_excl: 100, amount_incl: 121, vat_pct: 21, invoice_date: '2026-12-31', invoice_month: '2026-12', gebundeld_in: null, extern_factuurnummer: null, payment_term_days: 30, sent_at: null, cancelled_at: null, voorstel_sleutel: null, kind: 'client', ...d })

function wereld(o: Record<string, Rij[]> = {}): Db {
  const db = metKolommen(nepDatabank({
    invoices: [factuur(F)], invoice_lines: [lijn('a')], invoice_costs: [], invoice_cost_log: [], invoice_bijlagen: [], invoice_wijzigingen: [], factuur_links: [], factuur_peppol: [], revenue_entries: [], contracts: [],
    recurring_invoices: [{ id: R, client_id: K, contract_id: null, bedrijf: 'nextgenmedia', description: 'Hosting', amount_excl: 65, amount_incl: 78.65, vat_pct: 21, invoice_day: 'prev_last', start_month: '2026-10', end_month: '2027-12', active: true, deleted_at: null, revenue_id: null }],
    recurring_invoice_months: [], clients: [{ id: K, company_name: 'Klant A', btw_nummer: 'BE0403170701' }, { id: K2, company_name: 'Klant B', btw_nummer: 'BE0400378485' }], ngs_workflows: [],
    ...o,
  }))
  const from = db.from.bind(db)
  db.from = (tabel: string) => { const q = from(tabel); q.ilike = q.like; return q }
  return db
}
const planner = (db: Db, body: Rij) => roep(db, '/planner', 'POST', { body })
const reeks = (db: Db, body: Rij) => roep(db, '/recurring/[id]', 'PATCH', { id: R, body })
const bewaar = (db: Db, body: Rij) => roep(db, '/[id]', 'PATCH', { id: F, body })
const kosten = (db: Db, body: Rij) => roep(db, '/kosten', 'POST', { body })
/** Weigert dit, met het nummer in de uitleg, en verandert er niets? */
async function weigert(db: Db, wat: string, doe: () => Promise<{ status: number; body: any }>) {
  const toen = structuredClone(db.tabellen), r = await doe()
  assert.ok([400, 409].includes(r.status), `${wat}: ${r.status}`)
  assert.match(r.body.error, new RegExp(`als ${NR}`), wat)
  assert.deepEqual(db.tabellen, toen, wat)
}

test('een maand die al vertrok wordt geen andere factuur, en valt niet weg met haar reeks', async () => {
  const db = wereld({ factuur_links: [mail(JAN)] })
  const eigen = { action: 'aanmaken', client_id: K, description: 'Hosting', invoice_date: '2026-12-31', regels: [{ artikel: 'Hosting', omschrijving: 'Hosting', aantal: 1, prijs_excl: 500, btw_pct: 21 }], recurring_maand: { recurring_id: R, maand: '2027-01' } }
  await weigert(db, 'eigen factuur', () => roep(db, '', 'POST', { body: eigen }))
  await weigert(db, 'eigen bedrag', () => planner(db, { actie: 'bedrag', id: JAN, bedrag_excl: '80' }))
  await weigert(db, 'annuleren', () => planner(db, { actie: 'annuleer', id: JAN }))
  await weigert(db, 'deze maand weg', () => planner(db, { actie: 'verwijder', bereik: 'dit', id: JAN }))
  await weigert(db, 'vanaf november weg', () => planner(db, { actie: 'verwijder', bereik: 'toekomst', id: `rec:${R}:2026-11` }))
  await weigert(db, 'stopzetten', () => roep(db, '/recurring/[id]', 'DELETE', { id: R }))
  await weigert(db, 'definitief weg', () => roep(db, '/recurring/[id]', 'DELETE', { id: R, qs: '?definitief=1' }))
  await weigert(db, 'eindigt vroeger', () => reeks(db, { end_month: '2026-12' }))
  await weigert(db, 'start later', () => reeks(db, { start_month: '2027-02' }))
  // Wat de maand niet raakt, kan gewoon.
  assert.equal((await reeks(db, { start_month: '2026-11', end_month: '2027-06' })).status, 200)
  // Eerst markeren: dan houdt ze haar nummer, haar dag en haar bedrag, en mag de reeks stoppen.
  assert.equal((await planner(db, { actie: 'verstuurd', id: JAN, extern_nummer: NR })).status, 200)
  assert.equal((await roep(db, '/recurring/[id]', 'DELETE', { id: R })).status, 200)
  const jan = db.tabellen.recurring_invoice_months.find((m) => m.month === '2027-01')!
  assert.deepEqual([jan.status, jan.extern_factuurnummer, jan.sent_at, jan.amount_excl, db.tabellen.recurring_invoices[0].end_month], ['verstuurd', NR, TOEN, 65, '2027-01'])
})

test('een maand die vertrok en daarna toch een eigen factuur werd, blijft herkend', async () => {
  const db = wereld({ factuur_links: [mail(JAN)], recurring_invoice_months: [maandRij({ invoice_id: F })] })
  assert.deepEqual([...await alVertrokken(db as never, [F, H])], [[F, NR]])
  // Gemarkeerd: de dag waarop ze als maand vertrok.
  assert.equal((await planner(db, { actie: 'verstuurd', id: `inv:${F}`, extern_nummer: NR })).status, 200)
  assert.equal(db.tabellen.invoices[0].sent_at, TOEN)
})

test('dit item en de volgende verwijderen: een latere factuur die al vertrok, blijft staan', async () => {
  const db = wereld({ recurring_invoice_months: [maandRij({ invoice_id: F })], factuur_links: [mail(`inv:${F}`)] })
  const r = await planner(db, { actie: 'verwijder', bereik: 'toekomst', id: `rec:${R}:2026-12` })
  assert.deepEqual([r.status, r.body.verwijderdeItems, db.tabellen.invoices.length], [200, 0, 1])
  assert.match(r.body.waarschuwingen[0], /blijft staan\. Deze factuur vertrok al als 2027-0020/)
  await weigert(db, 'de factuur zelf weg', () => roep(db, '/[id]', 'DELETE', { id: F }))
  await weigert(db, 'de factuur annuleren', () => planner(db, { actie: 'annuleer', id: `inv:${F}` }))
  // Ook op gefactureerd blijft ze: de klant heeft ze, dus ze moet bewaard blijven. Enkel gemarkeerd (nooit vertrokken) mag nog weg.
  Object.assign(db.tabellen.invoices[0], { status: 'verstuurd' })
  await weigert(db, 'de gefactureerde factuur weg', () => roep(db, '/[id]', 'DELETE', { id: F, qs: '?gezien=verstuurd' }))
  db.tabellen.factuur_links = []
  assert.equal((await roep(db, '/[id]', 'DELETE', { id: F, qs: '?gezien=verstuurd' })).status, 200)
})

test('de inhoud van een factuur die al vertrok, verandert nooit; enkel gemarkeerd kan het vanuit een venster dat dat zegt', async () => {
  for (const [links, status] of [[[mail(`inv:${F}`)], 'te_versturen'], [[mail(`inv:${F}`)], 'verstuurd'], [[], 'verstuurd']] as const) {
    const db = wereld({ factuur_links: [...links], invoices: [factuur(F, { status, extern_factuurnummer: status === 'verstuurd' ? NR : null })] })
    const { regels, vertrokken } = (await roep(db, '/[id]', 'GET', { id: F })).body
    assert.equal(vertrokken, links.length ? NR : null)
    const km = { artikel: 'Kilometervergoeding', omschrijving: 'Kilometervergoeding', aantal: 160, eenheid: 'km', prijs_excl: 0.43, btw_pct: 21 }
    for (const [wat, body] of [['een regel erbij', { regels: [...regels, km] }], ['een andere prijs', { regels: [{ ...regels[0], prijs_excl: 150 }] }], ['een andere klant', { client_id: K2 }], ['andere btw', { vat_pct: 6 }]] as const) {
      await weigert(db, wat, () => bewaar(db, body))
    }
    // Referentie, notitie en datum mogen altijd, ook met dezelfde regels erbij; en wat enkel intern is ook.
    assert.equal((await bewaar(db, { regels: [{ ...regels[0], opmerking: 'intern' }], client_id: K, vat_pct: 21, note: 'nabellen', klant_referentie: 'PO 12' })).status, 200)
    if (links.length) { await weigert(db, 'ook vanuit Factuur bewerken', () => bewaar(db, { regels: [{ ...regels[0], prijs_excl: 150 }], al_vertrokken: true })); continue }
    assert.equal((await bewaar(db, { regels: [{ ...regels[0], prijs_excl: 150 }], al_vertrokken: true })).status, 200)
    assert.equal(db.tabellen.invoices[0].amount_excl, 150)
  }
  // Nog niet vertrokken: alles kan, zoals altijd. En is dat niet na te kijken, dan verandert er niets.
  const db = wereld(), { regels } = (await roep(db, '/[id]', 'GET', { id: F })).body
  assert.equal((await bewaar(db, { regels: [{ ...regels[0], prijs_excl: 150 }] })).status, 200)
  db.fout = (t) => (t === 'factuur_links' ? 'geen verbinding vrij' : undefined)
  assert.equal((await bewaar(db, { regels: [{ ...regels[0], prijs_excl: 175 }] })).status, 400)
  assert.equal(db.tabellen.invoices[0].amount_excl, 150)
})

test('markeren in het factuurvenster houdt het nummer en de dag waarop ze vertrok', async () => {
  const zet = async (db: Db, d: Rij = {}) => { assert.equal((await roep(db, '/[id]', 'POST', { id: F, body: { action: 'status', status: 'verstuurd', ...d } })).status, 200); const i = db.tabellen.invoices[0]; return [i.extern_factuurnummer, i.sent_at] }
  assert.deepEqual(await zet(wereld({ factuur_links: [mail(`inv:${F}`)] })), [NR, TOEN])
  assert.deepEqual(await zet(wereld({ factuur_links: [mail(JAN)], recurring_invoice_months: [maandRij({ invoice_id: F })] })), [NR, TOEN])
  assert.deepEqual(await zet(wereld({ factuur_links: [mail(`inv:${F}`)] }), { sent_at: '2026-12-22' }), [NR, '2026-12-22T12:00:00Z'])
  const [nummer, dag] = await zet(wereld())
  assert.equal(nummer, null); assert.ok(Date.now() - Date.parse(String(dag)) < 60_000)
})

test('Kosten en winst: wat de klant leest blijft, een kost of een interne opmerking kan altijd', async () => {
  for (const [ref, item] of [[{ invoice_id: F }, `inv:${F}`], [{ recurring_id: R, maand: '2027-01' }, JAN]] as const) {
    const eigen = 'recurring_id' in ref ? { invoice_id: null, recurring_id: R, artikel: 'Hosting', omschrijving: 'Hosting', prijs_excl: 65 } : {}
    const db = wereld({ factuur_links: [mail(item)], invoice_lines: [lijn('a', eigen)] })
    const l = db.tabellen.invoice_lines[0], zelfde = { line_id: 'a', omschrijving: l.omschrijving, aantal: '1', prijs_excl: String(l.prijs_excl), btw_pct: '21' }
    await weigert(db, 'lijn erbij', () => kosten(db, { ...ref, action: 'lijn_toevoegen', omschrijving: 'Extra', prijs_excl: '600' }))
    await weigert(db, 'andere prijs', () => kosten(db, { ...ref, action: 'lijn_wijzigen', ...zelfde, prijs_excl: '80' }))
    await weigert(db, 'lijn weg', () => kosten(db, { ...ref, action: 'lijn_verwijderen', line_id: 'a' }))
    assert.equal((await kosten(db, { ...ref, action: 'lijn_wijzigen', ...zelfde, classificatie: 'gemengd', opmerking: 'intern' })).status, 200)
    assert.equal(db.tabellen.invoice_lines[0].classificatie, 'gemengd')
    // Zonder verkoopprijs komt enkel de kost erbij, met de opmerking; een negatieve kost niet.
    assert.equal((await kosten(db, { ...ref, action: 'lijn_toevoegen', omschrijving: 'Drone', prijs_excl: '', kostprijs_excl: '-50' })).status, 400)
    assert.equal((await kosten(db, { ...ref, action: 'lijn_toevoegen', omschrijving: 'Drone', prijs_excl: '', kostprijs_excl: '50', opmerking: 'via Tom' })).status, 200)
    assert.deepEqual(db.tabellen.invoice_costs.map((k) => [k.omschrijving, k.kostprijs_excl, k.opmerking]), [['Drone', 50, 'via Tom']])
  }
  // Een artikel bij een reeks waarvan nog niets vertrok: kan, met de uitleg dat het bedrag van de reeks mee moet.
  const db = wereld({ invoice_lines: [lijn('a', { invoice_id: null, recurring_id: R, artikel: 'Hosting', omschrijving: 'Hosting', prijs_excl: 65 })] })
  const r = await kosten(db, { recurring_id: R, maand: '2027-01', action: 'lijn_toevoegen', omschrijving: 'Back-ups', prijs_excl: '15' })
  assert.equal(r.status, 200); assert.match(r.body.warning, /Zet in Reeks bewerken hetzelfde bedrag/)
})

test('een andere klant op een reeks: niet als er al maanden gefactureerd zijn', async () => {
  const gevallen: Record<string, Rij[]>[] = [{ factuur_links: [mail(JAN)] }, { recurring_invoice_months: [maandRij({ status: 'verstuurd', amount_excl: 65, vat_pct: 21, extern_factuurnummer: NR })] }]
  for (const o of gevallen) {
    const db = wereld(o), r = await reeks(db, { client_id: K2 })
    assert.equal(r.status, 409); assert.match(r.body.error, /al maanden gefactureerd/)
    assert.equal(db.tabellen.recurring_invoices[0].client_id, K)
    // Dezelfde klant meesturen (zoals het venster altijd doet) houdt niets tegen.
    assert.equal((await reeks(db, { client_id: K, verantwoordelijke: 'Marco Castermans' })).status, 200)
  }
  const db = wereld()
  assert.equal((await reeks(db, { client_id: K2 })).status, 200)
  assert.equal(db.tabellen.recurring_invoices[0].client_id, K2)
})

test('markeren terwijl een collega ze net samenvoegde, annuleerde of er een eigen factuur van maakte', async () => {
  const net = (db: Db, tabel: string, doe: () => void) => { let klaar = false; (db as any).voor = async (t: string, soort: string) => { if (!klaar && t === tabel && soort === 'update') { klaar = true; doe() } } }
  for (const anders of [{ status: 'geannuleerd', gebundeld_in: H }, { status: 'geannuleerd' }]) {
    const db = wereld()
    net(db, 'invoices', () => Object.assign(db.tabellen.invoices[0], anders))
    const r = await planner(db, { actie: 'verstuurd', id: `inv:${F}`, extern_nummer: '2027-0030' })
    assert.deepEqual([r.status, r.body.error, db.tabellen.invoices[0].status, db.tabellen.invoices[0].extern_factuurnummer], [409, 'Deze factuur is intussen aangepast. Open ze opnieuw.', 'geannuleerd', null])
  }
  const db = wereld({ recurring_invoice_months: [maandRij()] })
  net(db, 'recurring_invoice_months', () => Object.assign(db.tabellen.recurring_invoice_months[0], { invoice_id: F }))
  const r = await planner(db, { actie: 'verstuurd', id: JAN, extern_nummer: '2027-0030' })
  assert.equal(r.status, 409)
  assert.deepEqual(db.tabellen.recurring_invoice_months.map((m) => [m.status, m.extern_factuurnummer, m.invoice_id]), [['te_versturen', null, F]])
})

test('export voor de boekhouder: nooit een ander totaal dan de factuur zelf', async () => {
  const lees = async (db: Db) => {
    let tekst = ''
    const P = (globalThis as any).Response.prototype, json = P.json
    P.json = async function () { tekst = await this.text(); return {} }
    try { await roep(db, '/export', 'GET', { qs: '?van=2026-12-01&tot=2026-12-31' }) } finally { P.json = json }
    return tekst.trim().split('\n').slice(1).map((r) => r.trim())
  }
  const klaar = factuur(F, { status: 'verstuurd', extern_factuurnummer: NR, sent_at: TOEN })
  const goed = await lees(wereld({ invoices: [klaar], invoice_lines: [lijn('a', { prijs_excl: 60 }), lijn('b', { volgnr: 2, prijs_excl: 40 })] }))
  assert.equal(goed.length, 2)
  const scheef = await lees(wereld({ invoices: [klaar], invoice_lines: [lijn('a'), lijn('b', { volgnr: 2, prijs_excl: 600 })] }))
  assert.equal(scheef.length, 1)
  assert.match(scheef[0], /2027-0020.*;100;21;100;21;121|2027-0020.*100,00/)
})

test('de audit wordt nooit op twee facturen verrekend', async () => {
  const AUD = '66666666-6666-4666-8666-666666666666'
  const db = wereld({
    ngs_deals: [{ id: 'd1', client_id: K, audit_factuur_id: AUD, audit_prijs: 1040 }], ngs_projecten: [{ id: 'p1', client_id: K }], ngs_deal_notities: [], invoice_lines: [],
    ngs_workflows: [{ id: 'wA', deal_id: 'd1', project_id: 'p1', naam: 'Offertes opmaken', oplossing: null, prijs: 3000, factuur_id: F, verrekend_bedrag: 1040 }, { id: 'wB', deal_id: 'd1', project_id: 'p1', naam: 'Planning', oplossing: null, prijs: 4000, factuur_id: null, verrekend_bedrag: null }],
    invoices: [factuur(AUD, { status: 'verstuurd', amount_excl: 1040 }), factuur(F, { amount_excl: 1960 })],
  })
  assert.equal((await planner(db, { actie: 'annuleer', id: `inv:${F}` })).status, 200)
  // Geen andere workflow verrekende ze: terugzetten kan gewoon.
  assert.equal((await planner(db, { actie: 'heropen', id: `inv:${F}` })).status, 200)
  assert.equal((await planner(db, { actie: 'annuleer', id: `inv:${F}` })).status, 200)
  assert.equal((await maakWorkflowFactuur(db as never, 'wB', 'Test'))?.verrekend, 1040)
  for (const doe of [() => planner(db, { actie: 'heropen', id: `inv:${F}` }), () => roep(db, '/[id]', 'POST', { id: F, body: { action: 'status', status: 'te_versturen' } }), () => roep(db, '/[id]', 'POST', { id: F, body: { action: 'status', status: 'verstuurd' } })]) {
    const r = await doe()
    assert.deepEqual([r.status, r.body.error], [409, 'De audit is intussen verrekend op de factuur van Planning.'])
  }
  assert.equal(db.tabellen.invoices.find((i) => i.id === F)!.status, 'geannuleerd')
})
