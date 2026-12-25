/**
 * Een nieuwe maandelijkse reeks op de server: elk veld van een artikel blijft bewaard (ook korting en btw), het bedrag per
 * maand klopt met de artikelen, en dezelfde opslagactie geeft nooit een tweede reeks. Bijlagen gaan in twee stappen naar de
 * opslag. Uitvoeren: npx tsx --test tests/factuurreeks-aanmaken.test.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { nepDatabank } from './hulp-nepdatabank'
import { roep, type Db } from './hulp-factuurroutes'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nieuweRegel } from '../lib/facturen/regels'
import { reeksLijnen } from '../lib/facturatie/reeks'

const wereld = () => nepDatabank({ recurring_invoices: [], recurring_invoice_months: [], invoice_lines: [], invoice_costs: [], invoice_cost_log: [], revenue_entries: [], clients: [], contracts: [] })
const SLEUTEL = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const regels = [nieuweRegel({ artikel: 'Beheer', omschrijving: 'Beheer', aantal: 1, eenheid: 'maand', prijs_excl: 1000, btw_pct: 0, korting_pct: 10, is_extra: true }, 0)]
const body = (d: Record<string, unknown> = {}) => ({ action: 'recurring', aanmaak_sleutel: SLEUTEL, client_id: 'k1', start_month: '2027-01', end_month: null, description: 'Beheer', amount_excl: 900, vat_pct: 0, invoice_day: 'prev_last', klant_referentie: 'PO-7', lines: reeksLijnen(regels), ...d })
const maak = (db: Db, d?: Record<string, unknown>) => roep(db, '', 'POST', { body: body(d) })

test('korting, btw, eenheid, extra en bestelbon blijven bewaard; de notitie staat bij de eerste maand', async () => {
  const db = wereld()
  const r = await maak(db, { note: ' Eerst bellen ' })
  assert.deepEqual([r.status, r.body.warning], [200, null])
  const [reeks] = db.tabellen.recurring_invoices, [l] = db.tabellen.invoice_lines
  assert.deepEqual([reeks.amount_excl, reeks.vat_pct, reeks.amount_incl, reeks.klant_referentie], [900, 0, 900, 'PO-7'])
  assert.deepEqual([l.recurring_id, l.artikel, l.eenheid, l.prijs_excl, l.btw_pct, l.korting_pct, l.is_extra], [reeks.id, 'Beheer', 'maand', 1000, 0, 10, true])
  assert.deepEqual(db.tabellen.recurring_invoice_months.map((m) => [m.month, m.note, m.status]), [['2027-01', 'Eerst bellen', 'te_versturen']])
})

test('tellen de artikelen niet op tot het bedrag per maand, dan komt er geen reeks', async () => {
  const db = wereld()
  const r = await maak(db, { lines: [{ omschrijving: 'Beheer', aantal: 1, prijs_excl: 1000 }] })
  assert.equal(r.status, 400); assert.match(r.body.error, /1000\.00.*900\.00/)
  assert.deepEqual(db.tabellen.recurring_invoices, [])
  // Zonder artikelen (enkel een bedrag) kan nog altijd.
  assert.equal((await maak(db, { lines: undefined })).status, 200)
  // Zonder titel heet de reeks zoals haar eerste artikel, zoals een gewone factuur.
  await maak(db, { description: null, aanmaak_sleutel: undefined })
  assert.equal((db.tabellen.recurring_invoices as { description?: string }[]).at(-1)!.description, 'Beheer')
})

test('dezelfde opslagactie geeft dezelfde reeks, ook als twee verzoeken tegelijk komen', async () => {
  const db = wereld()
  const a = await maak(db), b = await maak(db)
  assert.deepEqual([b.body.id, b.body.al_opgeslagen, db.tabellen.recurring_invoices.length, db.tabellen.invoice_lines.length], [a.body.id, true, 1, 1])
  // Een ander venster (andere sleutel) of een oud scherm zonder sleutel maakt gewoon een nieuwe.
  await maak(db, { aanmaak_sleutel: 'ffffffff-bbbb-4ccc-8ddd-eeeeeeeeeeee' }); await maak(db, { aanmaak_sleutel: undefined })
  assert.equal(db.tabellen.recurring_invoices.length, 3)
  // De databank weigert de tweede (unieke sleutel) omdat een ander verzoek net voor was.
  const tegelijk = wereld()
  tegelijk.fout = (tabel, soort) => { if (tabel === 'recurring_invoices' && soort === 'insert') { tegelijk.fout = null; tegelijk.tabellen.recurring_invoices.push({ id: 'eerste', aanmaak_sleutel: `aanmaak:${SLEUTEL}` }); return 'duplicate key value violates unique constraint' } return undefined }
  const c = await maak(tegelijk)
  assert.deepEqual([c.status, c.body.id, tegelijk.tabellen.recurring_invoices.length], [200, 'eerste', 1])
})

test('een prijs met drie decimalen: de reeks komt er, met de prijs en het bedrag die op elke factuur staan', async () => {
  const db = wereld()
  // Het scherm toont 12 × 33,333 = 400,00; de factuur rekent met de bewaarde prijs van 33,33.
  const r = await maak(db, { amount_excl: 400, vat_pct: 21, lines: reeksLijnen([nieuweRegel({ artikel: 'Beheer', omschrijving: 'Beheer', aantal: 12, prijs_excl: 33.333 }, 21)]) })
  const [reeks] = db.tabellen.recurring_invoices, [l] = db.tabellen.invoice_lines
  assert.deepEqual([r.status, reeks?.amount_excl, reeks?.amount_incl, l?.aantal, l?.prijs_excl], [200, 399.96, 483.95, 12, 33.33])
  // Een echt verschil blijft geweigerd, met de juiste raad.
  const fout = await maak(wereld(), { amount_excl: 410, lines: reeksLijnen([nieuweRegel({ artikel: 'Beheer', omschrijving: 'Beheer', aantal: 12, prijs_excl: 33.333 }, 21)]) })
  assert.equal(fout.status, 400); assert.match(fout.body.error, /399\.96.*410\.00.*Kijk de aantallen, prijzen en kortingen na/)
})

test('een artikel zonder naam: de reeks komt er niet, en de server zegt wat er ontbreekt', async () => {
  const db = wereld()
  const r = await maak(db, { amount_excl: 1150, lines: [...reeksLijnen(regels), { artikel: '', omschrijving: ' ', aantal: 1, prijs_excl: 250 }] })
  assert.deepEqual([r.status, r.body.error, db.tabellen.recurring_invoices], [400, 'Geef elk artikel een naam.', []])
  // Een artikel zonder omschrijving telt mee in het bedrag en komt dus ook op de factuur; een lege regel niet.
  assert.equal((await maak(db, { amount_excl: 1150, lines: [...reeksLijnen(regels), { artikel: 'Extra', omschrijving: ' ', aantal: 1, prijs_excl: 250 }, { artikel: '', omschrijving: '', aantal: 1, prijs_excl: 0 }] })).status, 200)
  assert.deepEqual([db.tabellen.recurring_invoices[0].amount_excl, db.tabellen.invoice_lines.map((l) => [l.artikel, l.omschrijving])], [1150, [['Beheer', 'Beheer'], ['Extra', 'Extra']]])
})

test('twee keer tegelijk dezelfde factuur: ze krijgt haar regels maar één keer, en een mislukte opzoeking maakt geen tweede', async () => {
  const db = nepDatabank({ invoices: [], invoice_lines: [], invoice_wijzigingen: [], revenue_entries: [], clients: [], contracts: [] })
  const maakFactuur = () => roep(db, '', 'POST', { body: { action: 'aanmaken', aanmaak_sleutel: SLEUTEL, client_id: 'k1', invoice_date: '2027-01-31', description: 'Contentshoot', regels: [{ artikel: 'Shoot', aantal: 1, prijs_excl: 1200 }, { artikel: 'Montage', aantal: 1, prijs_excl: 600 }] } })
  // Het andere verzoek is net voor: de factuur en haar regels staan er al als dit verzoek ze wil bewaren.
  db.voor = (tabel, soort) => {
    if (tabel !== 'invoices' || soort !== 'insert') return
    db.voor = null
    db.tabellen.invoices.push({ id: 'eerste', voorstel_sleutel: `aanmaak:${SLEUTEL}`, status: 'te_versturen', invoice_date: '2027-01-31', amount_excl: 1800 })
    db.tabellen.invoice_lines.push({ id: 'l1', invoice_id: 'eerste', artikel: 'Shoot', prijs_excl: 1200 }, { id: 'l2', invoice_id: 'eerste', artikel: 'Montage', prijs_excl: 600 })
  }
  const r = await maakFactuur()
  assert.deepEqual([r.status, r.body.id, r.body.al_opgeslagen], [200, 'eerste', true])
  assert.deepEqual([db.tabellen.invoices.length, db.tabellen.invoice_lines.map((l) => l.artikel)], [1, ['Shoot', 'Montage']])
  for (const [tabel, doe] of [['invoices', maakFactuur], ['recurring_invoices', () => maak(db)]] as const) {
    db.fout = (t, soort) => (t === tabel && soort === 'select' ? 'geen verbinding vrij' : undefined)
    db.schrijf = []
    assert.equal((await doe()).status, 400, tabel)
    assert.deepEqual(db.schrijf, [], tabel)
  }
})

// ── Bijlagen ────────────────────────────────────────────────────────────────
const FACTUUR = '11111111-1111-4111-8111-111111111111', ANDER = '22222222-2222-4222-8222-222222222222'
function metOpslag() {
  const db: any = nepDatabank({ invoices: [{ id: FACTUUR }], invoice_bijlagen: [], invoice_wijzigingen: [] })
  const bestanden = new Map<string, number>(), weg: string[] = []
  db.storage = { from: () => ({
    createSignedUploadUrl: async () => ({ data: { token: 'T' }, error: null }),
    download: async (p: string) => (bestanden.has(p) ? { data: { size: bestanden.get(p) }, error: null } : { data: null, error: { message: 'weg' } }),
    remove: async (p: string[]) => { weg.push(...p); return { error: null } },
  }) }
  return { db: db as Db, bestanden, weg, stuur: (b: unknown) => roep(db, '/bijlagen', 'POST', { body: b }) }
}

test('een bijlage in twee stappen: het type volgt de extensie en hetzelfde bestand komt er maar één keer', async () => {
  const w = metOpslag()
  const l = await w.stuur({ link: true, invoice_id: FACTUUR, naam: 'Uren december.csv', grootte: 12_000_000 })
  assert.equal(l.status, 200); assert.equal(l.body.mime, 'text/csv')
  assert.match(l.body.pad, new RegExp(`^verkoopfacturen/bijlagen/${FACTUUR}/[0-9a-f-]{36}-Uren_december\\.csv$`))
  assert.equal(w.db.tabellen.invoice_bijlagen.length, 0)
  w.bestanden.set(l.body.pad, 12_000_000)
  const een = await w.stuur({ invoice_id: FACTUUR, pad: l.body.pad, naam: 'Uren december.csv', mime: '' }), twee = await w.stuur({ invoice_id: FACTUUR, pad: l.body.pad, naam: 'Uren december.csv' })
  assert.deepEqual([een.status, een.body.bijlage.grootte, een.body.bijlage.mime], [200, 12_000_000, 'text/csv'])
  assert.deepEqual([twee.status, twee.body.bijlage.id, w.db.tabellen.invoice_bijlagen.length], [200, een.body.bijlage.id, 1])
})

test('een pad van een andere factuur, een onbekende factuur, en een te groot of leeg bestand gaan niet door', async () => {
  const w = metOpslag(), uuid = '33333333-3333-4333-8333-333333333333', eigen = `verkoopfacturen/bijlagen/${FACTUUR}/${uuid}-a.pdf`
  for (const pad of [`verkoopfacturen/bijlagen/${ANDER}/${uuid}-a.pdf`, `verkoopfacturen/bijlagen/${FACTUUR}/../${ANDER}/${uuid}-a.pdf`, `verkoopfacturen/2027-0017.pdf`, `verkoopfacturen/bijlagen/${FACTUUR}/los.pdf`, null, 7]) {
    if (typeof pad === 'string') w.bestanden.set(pad, 10)
    assert.equal((await w.stuur({ invoice_id: FACTUUR, pad, naam: 'a.pdf' })).status, 400, String(pad))
  }
  assert.equal((await w.stuur({ link: true, invoice_id: ANDER, naam: 'a.pdf', grootte: 10 })).status, 404)
  assert.equal((await w.stuur({ link: true, invoice_id: FACTUUR, naam: 'a.pdf', grootte: 16 * 1024 * 1024 })).status, 413)
  assert.deepEqual(w.weg, [])
  for (const n of [0, 16 * 1024 * 1024]) { w.weg.length = 0; w.bestanden.set(eigen, n); assert.equal((await w.stuur({ invoice_id: FACTUUR, pad: eigen, naam: 'a.pdf' })).status, 400); assert.deepEqual(w.weg, [eigen]) }
  assert.equal(w.db.tabellen.invoice_bijlagen.length, 0)
})
